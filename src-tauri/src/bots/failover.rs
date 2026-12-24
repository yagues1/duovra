//! Qué hacer cuando un turno falla: reintentar, pasar a otro modelo, preguntar o parar.

use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Failure {
    /// `certain`: lo dijo el proveedor en un campo propio, no se dedujo del texto del error.
    Quota { certain: bool },
    Overloaded,
    Auth,
    Network,
    Model,
    Permission,
    /// El turno agotó los pasos que Duovra le concede: no es un error, queda trabajo por hacer.
    StepCap,
    Other,
}

impl Failure {
    pub fn key(self) -> &'static str {
        match self {
            Failure::Quota { .. } => "quota",
            Failure::Overloaded => "overloaded",
            Failure::Auth => "auth",
            Failure::Network => "network",
            Failure::Model => "model",
            Failure::Permission => "permission",
            Failure::StepCap | Failure::Other => "other",
        }
    }
}

pub fn classify(error: &str, quota_signal: bool) -> Failure {
    if quota_signal {
        return Failure::Quota { certain: true };
    }
    if error == super::STEP_CAP_REACHED {
        return Failure::StepCap;
    }
    // El diagnóstico de Duovra antepone una frase en español al detalle original: se miran los dos.
    let text = error.to_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| text.contains(w));
    if has(&["overloaded", " 529", " 503", "service unavailable", "internal server error", "at capacity"]) {
        Failure::Overloaded
    } else if crate::agents::is_quota_error_text(error) || has(&["límite de uso"]) {
        Failure::Quota { certain: false }
    } else if has(&["not logged in", "unauthorized", "authentication", "invalid api key", "login required", "run /login", "sesión del proveedor"]) {
        Failure::Auth
    } else if has(&["model_not_found", "invalid_model", "model not found", "model is not available", "unsupported model", "does not have access to model", "no admite el modelo"]) {
        Failure::Model
    } else if has(&["connection", "network", "dns", "timed out", "offline", "econnrefused", "econnreset", "no pudo conectarse"]) {
        Failure::Network
    } else if has(&["permission denied", "denegó el permiso", "quedó bloqueada por los permisos"]) {
        Failure::Permission
    } else {
        Failure::Other
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Step {
    /// Un único reintento pasados unos segundos.
    Retry,
    /// Pasar solo al siguiente modelo.
    Switch,
    /// Ofrecer al usuario el siguiente modelo.
    Offer,
    /// Esperar a que se renueve la cuota.
    WaitQuota,
    /// Pausa por límite: sigue cuando el usuario lo decida.
    Limit,
    /// Parar y dejar la tarea para revisar.
    Review,
}

/// `had_effects`: el turno ya editó o ejecutó algo, así que repetirlo en otro modelo podría duplicarlo.
pub fn decide(failure: Failure, had_effects: bool, retried: bool, has_next: bool, mode: &str) -> Step {
    let quota = matches!(failure, Failure::Quota { .. });
    match failure {
        Failure::Overloaded | Failure::Network if !retried => return Step::Retry,
        Failure::StepCap => return Step::Limit,
        Failure::Quota { .. } | Failure::Model | Failure::Overloaded => {}
        _ => return Step::Review,
    }
    let uncertain = matches!(failure, Failure::Quota { certain: false });
    match mode {
        "auto" if has_next && !had_effects && !uncertain => Step::Switch,
        "auto" | "ask" if has_next => Step::Offer,
        _ if quota => Step::WaitQuota,
        _ => Step::Review,
    }
}

/// ¿El turno hizo algo más que leer, pensar y responder? Ante un elemento desconocido, sí.
pub fn had_effects(items: &Value) -> bool {
    items.as_array().into_iter().flatten().any(|item| {
        if item["status"] == "declined" {
            return false;
        }
        match item["kind"].as_str().unwrap_or_default() {
            "text" | "reasoning" | "notice" | "plan" | "plan_proposal" | "question" | "web_search" | "diff" => false,
            "tool" => !matches!(item["tool"].as_str().unwrap_or_default(), "Read" | "NotebookRead" | "Grep" | "Glob" | "LS" | "ToolSearch"),
            _ => true,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn la_cuota_solo_cambia_de_modelo_sola_con_senal_clara_y_sin_efectos() {
        let sure = Failure::Quota { certain: true };
        assert_eq!(decide(sure, false, false, true, "auto"), Step::Switch);
        assert_eq!(decide(sure, true, false, true, "auto"), Step::Offer, "ya había hecho algo");
        assert_eq!(decide(Failure::Quota { certain: false }, false, false, true, "auto"), Step::Offer, "deducido del texto");
        assert_eq!(decide(sure, false, false, true, "ask"), Step::Offer);
        assert_eq!(decide(sure, false, false, true, "off"), Step::WaitQuota);
        assert_eq!(decide(sure, false, false, false, "auto"), Step::WaitQuota);
    }

    #[test]
    fn la_red_y_la_sobrecarga_reintentan_una_vez_y_lo_demas_se_detiene() {
        assert_eq!(decide(Failure::Network, false, false, true, "auto"), Step::Retry);
        assert_eq!(decide(Failure::Network, false, true, true, "auto"), Step::Review, "otro proveedor tampoco tendría red");
        assert_eq!(decide(Failure::Overloaded, false, true, true, "auto"), Step::Switch);
        for failure in [Failure::Auth, Failure::Permission, Failure::Other] {
            assert_eq!(decide(failure, false, false, true, "auto"), Step::Review);
        }
        assert_eq!(decide(Failure::Model, false, false, false, "auto"), Step::Review);
    }

    #[test]
    fn se_reconocen_los_errores_que_muestra_duovra() {
        assert_eq!(classify("", true), Failure::Quota { certain: true });
        assert_eq!(classify("HTTP 429: usage limit", false), Failure::Quota { certain: false });
        assert_eq!(classify("El proveedor no pudo conectarse.\n\nDetalle del proveedor: ECONNRESET", false), Failure::Network);
        assert_eq!(classify("API Error: Overloaded", false), Failure::Overloaded);
        assert_eq!(classify("Please run /login", false), Failure::Auth);
        assert_eq!(classify("algo raro", false), Failure::Other);
        assert_eq!(classify(crate::bots::STEP_CAP_REACHED, false), Failure::StepCap);
        assert_eq!(decide(Failure::StepCap, true, false, true, "auto"), Step::Limit, "otro modelo no lo arregla");
    }

    #[test]
    fn leer_no_es_un_efecto_y_lo_rechazado_tampoco() {
        let read = json!([{ "kind": "text" }, { "kind": "tool", "tool": "Read" }, { "kind": "command", "status": "declined" }]);
        assert!(!had_effects(&read));
        for item in [json!({ "kind": "file_change" }), json!({ "kind": "command" }), json!({ "kind": "tool", "tool": "Task" }), json!({ "kind": "nuevo" })] {
            assert!(had_effects(&json!([item])));
        }
    }
}
