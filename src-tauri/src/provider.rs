//! Registro central de proveedores. Sustituye las comprobaciones binarias
//! (`agent == "codex"` / «si no, Claude») por un `match` exhaustivo: añadir un
//! proveedor obliga al compilador a revisar cada despacho, y un proveedor sin
//! adaptador nunca cae por omisión en la CLI de otro.

use anyhow::{anyhow, Result};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Provider {
    Claude,
    Codex,
    Google,
}

impl Provider {
    #[cfg(test)]
    pub const ALL: [Provider; 3] = [Provider::Claude, Provider::Codex, Provider::Google];

    pub fn parse(id: &str) -> Option<Provider> {
        match id {
            "claude" => Some(Provider::Claude),
            "codex" => Some(Provider::Codex),
            "google" => Some(Provider::Google),
            _ => None,
        }
    }

    pub const fn id(self) -> &'static str {
        match self {
            Provider::Claude => "claude",
            Provider::Codex => "codex",
            Provider::Google => "google",
        }
    }

    pub const fn label(self) -> &'static str {
        match self {
            Provider::Claude => "Claude Code",
            Provider::Codex => "Codex",
            Provider::Google => "Google",
        }
    }

    /// Nombre del ejecutable de la CLI oficial.
    pub const fn binary(self) -> &'static str {
        match self {
            Provider::Claude => "claude",
            Provider::Codex => "codex",
            Provider::Google => "agy",
        }
    }

    /// `true` si Duovra ya puede ejecutar turnos con este proveedor. Los tres tienen adaptador
    /// desde 1.0.19 (Google con Antigravity CLI `agy`).
    pub const fn has_adapter(self) -> bool {
        match self {
            Provider::Claude | Provider::Codex | Provider::Google => true,
        }
    }

    /// Posición estable para tablas indexadas por proveedor (p. ej. cerrojos).
    pub const fn index(self) -> usize {
        match self {
            Provider::Claude => 0,
            Provider::Codex => 1,
            Provider::Google => 2,
        }
    }

    /// Resuelve un proveedor ejecutable: error explícito si es desconocido o aún sin adaptador.
    pub fn runnable(id: &str) -> Result<Provider> {
        let provider = Provider::parse(id).ok_or_else(|| anyhow!("Agente desconocido: {id}"))?;
        if provider.has_adapter() {
            Ok(provider)
        } else {
            Err(anyhow!("{} todavía no tiene adaptador en esta versión.", provider.label()))
        }
    }
}

/// Identificadores de los proveedores con adaptador (los únicos que aceptan turnos, cuentas y sesiones).
pub const RUNNABLE_IDS: [&str; 3] = [Provider::Claude.id(), Provider::Codex.id(), Provider::Google.id()];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_and_id_roundtrip_for_every_provider() {
        for p in Provider::ALL {
            assert_eq!(Provider::parse(p.id()), Some(p));
            assert_eq!(Provider::ALL[p.index()], p);
        }
        assert_eq!(Provider::parse("gemini"), None);
    }

    #[test]
    fn google_has_its_own_binary_and_runs_with_its_adapter() {
        assert_eq!(Provider::Google.binary(), "agy");
        assert_eq!(Provider::runnable("google").unwrap(), Provider::Google);
        assert!(Provider::runnable("otro").is_err());
        assert_eq!(Provider::runnable("codex").unwrap(), Provider::Codex);
    }

    #[test]
    fn runnable_ids_match_providers_with_adapter() {
        let expected: Vec<&str> = Provider::ALL.iter().filter(|p| p.has_adapter()).map(|p| p.id()).collect();
        assert_eq!(expected, RUNNABLE_IDS.to_vec());
    }
}
