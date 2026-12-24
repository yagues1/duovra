//! Propuestas de equipo del Líder: se leen, se comprueban contra los bots que existen y se aplican en un paso.
//!
//! El Líder de cada sala (ver `leader`) conversa en un proyecto oculto propio (`bot_team_drafts`): ni el Chat
//! ni la lista de bots lo ven. La propuesta es un bloque JSON al final de su respuesta. Es un dato: no cambia
//! nada hasta que el usuario pulsa «Aplicar», y entonces se vuelve a leer del mensaje guardado, no de la interfaz.

use anyhow::{anyhow, bail, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;

use super::{commands, home, leader, policy, protocol, rooms, settings, supervisor, Launch};
use crate::agents::Studio;
use crate::db::bots::{
    Bot, BotInput, BotLimits, BotModel, BotRoom, BotRoomConfigInput, TeamChange,
    DEFAULT_MAX_HANDOFFS, MAX_MAX_HANDOFFS, MIN_MAX_HANDOFFS, NEW_TEAM,
};
use crate::util::new_id;

/// Bloque de propuesta de las versiones anteriores. Se sigue leyendo en las conversaciones guardadas.
pub(super) const FENCE: &str = "```duovra-team";
const PAGE: i64 = 200;
const MAX_SOUL: usize = protocol::MAX_SOUL_INSTRUCTIONS_CHARS;
const MAX_SPECIALTY: usize = protocol::MAX_SOUL_ROLE_CHARS;

pub(super) const NO_TOOLS: &str = "The room Leader has no tools. Answer from the conversation.";
pub(super) const READ_ONLY_TOOLS: &str = "The room Leader has read-only access to the current run folder and shared room folders only. Writes, edits, commands, web, and paths outside those folders are not allowed.";

#[derive(Deserialize)]
struct WireBot {
    name: String,
    #[serde(default)]
    role: String,
    #[serde(default, alias = "unbiased", alias = "isolated", alias = "sin_sesgo", alias = "sinSesgo")]
    blind: bool,
    #[serde(default)]
    specialty: Option<String>,
    #[serde(default)]
    soul: Option<String>,
}

#[derive(Deserialize)]
struct Wire {
    name: String,
    #[serde(default)]
    context: Option<String>,
    #[serde(default)]
    mode: Option<String>,
    #[serde(default, alias = "collaboration")]
    dynamics: Option<String>,
    #[serde(default, alias = "maxHandoffs")]
    max_handoffs: Option<i64>,
    bots: Vec<WireBot>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct PlannedBot {
    /// `None`: se crea.
    id: Option<String>,
    name: String,
    support: bool,
    blind: bool,
    specialty: String,
    soul: String,
    avatar: Value,
    /// `create`, `update` (cambian sus instrucciones) o `keep`.
    action: &'static str,
}

/// Equipo cooperativo propuesto, ya comprobado contra los bots que existen.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct TeamPlan {
    name: String,
    context: String,
    mode: String,
    dynamics: String,
    max_handoffs: i64,
    bots: Vec<PlannedBot>,
    /// Miembros actuales que salen de la sala.
    leaving: Vec<String>,
}

fn clip(text: &str, max: usize) -> String {
    text.trim().chars().take(max).collect()
}

fn key(name: &str) -> String {
    name.trim().trim_start_matches('@').to_lowercase()
}

/// Mascota distinta de las que ya hay: el color y la forma menos usados.
fn avatar(taken: &[Value]) -> Value {
    let least = |field: &str, options: &[&str]| {
        let used = |option: &str| taken.iter().filter(|a| a[field] == option).count();
        let from = taken.len() % options.len();
        (0..options.len())
            .map(|i| options[(from + i) % options.len()])
            .min_by_key(|o| used(o))
            .unwrap_or_default()
            .to_owned()
    };
    json!({ "v": 1, "shape": least("shape", &commands::SHAPES), "color": least("color", &commands::COLORS), "detail": "none" })
}

/// Texto JSON de la propuesta de una respuesta: el `team` de un bloque `duovra-leader` con `propose_team`
/// o, en conversaciones anteriores, el bloque `duovra-team`. `Some("")` si la propuesta no se puede leer.
fn proposal(content: &str) -> Option<String> {
    if content.contains(leader::FENCE) && leader::decision(content) == leader::LeaderDecision::ProposeTeam {
        return Some(leader::block(content, leader::FENCE).map(|v| v["team"].clone()).filter(Value::is_object).map(|t| t.to_string()).unwrap_or_default());
    }
    let at = content.rfind(FENCE)?;
    let body = &content[at + FENCE.len()..];
    let body = body.split_once("\n```").map_or(body, |(inner, _)| inner);
    Some(body.trim().trim_end_matches('`').trim().to_owned())
}

/// Propuesta de una respuesta. `None` si no trae ninguna; error, con el motivo, si no se puede aplicar.
fn plan(content: &str, existing: &[Bot], room: Option<&BotRoom>) -> Result<Option<TeamPlan>> {
    let Some(body) = proposal(content) else { return Ok(None) };
    let wire: Wire = serde_json::from_str(&body).map_err(|_| anyhow!("La propuesta llegó incompleta."))?;
    // Solo secretos reales: un identificador, un nombre de archivo o «token: 4000» no invalidan la propuesta.
    let written = [Some(&wire.name), wire.context.as_ref(), wire.dynamics.as_ref()].into_iter().flatten();
    let of_bots = wire.bots.iter().flat_map(|b| [Some(&b.name), b.specialty.as_ref(), b.soul.as_ref()].into_iter().flatten());
    if written.chain(of_bots).any(|text| leader::redact_real_secrets(text) != *text) {
        bail!("La propuesta incluye algo que parece una clave o una contraseña.");
    }
    let in_room = |bot: &Bot| room.is_some_and(|r| r.member_ids.contains(&bot.id));
    let mut avatars: Vec<Value> = existing.iter().map(|b| b.avatar.clone()).collect();
    let mut bots: Vec<PlannedBot> = vec![];
    for wired in &wire.bots {
        let name = clip(wired.name.trim().trim_start_matches('@'), 40);
        if bots.iter().any(|b| key(&b.name) == key(&name)) {
            bail!("La propuesta repite el nombre de un bot.");
        }
        let role = wired.role.to_lowercase();
        let support = role.starts_with("support") || role.starts_with("apoyo");
        let given = |text: &Option<String>, max| text.as_deref().map(|t| clip(t, max)).filter(|t| !t.is_empty());
        let (specialty, soul) = (given(&wired.specialty, MAX_SPECIALTY), given(&wired.soul, MAX_SOUL));
        let same = |bot: &&Bot| key(&bot.name) == key(&name);
        match existing.iter().filter(same).find(|b| in_room(b)).or_else(|| existing.iter().find(same)) {
            Some(bot) => {
                let specialty = specialty.unwrap_or_else(|| bot.role.clone());
                let soul = soul.unwrap_or_else(|| bot.instructions.clone());
                let action = if specialty == bot.role && soul == bot.instructions { "keep" } else { "update" };
                bots.push(PlannedBot {
                    id: Some(bot.id.clone()),
                    name: bot.name.clone(),
                    support,
                    blind: wired.blind,
                    specialty,
                    soul,
                    avatar: bot.avatar.clone(),
                    action,
                });
            }
            None => {
                let Some(soul) = soul else { bail!("A la propuesta le faltan las instrucciones de {name}.") };
                let avatar = avatar(&avatars);
                avatars.push(avatar.clone());
                bots.push(PlannedBot {
                    id: None,
                    name,
                    support,
                    blind: wired.blind,
                    specialty: specialty.unwrap_or_default(),
                    soul,
                    avatar,
                    action: "create",
                });
            }
        }
    }

    let dynamics = wire.dynamics.as_deref().map(|d| clip(d, 2_000)).unwrap_or_default();
    let raw_mode = wire.mode.as_deref().map(|m| m.trim().to_ascii_lowercase());
    let mode = match raw_mode.as_deref() {
        Some("free" | "libre") => "free".to_owned(),
        Some("team" | "equipo" | "cooperative" | "cooperativo" | "workflow") => "team".to_owned(),
        Some(other) if !other.is_empty() => other.to_owned(),
        // Sin modo, un equipo con Líder: es lo que se crea al hablar con él.
        _ => room.map_or_else(|| "team".to_owned(), |r| r.mode.clone()),
    };

    let max_handoffs = wire
        .max_handoffs
        .unwrap_or_else(|| room.map(|r| r.max_handoffs).unwrap_or(DEFAULT_MAX_HANDOFFS))
        .clamp(MIN_MAX_HANDOFFS, MAX_MAX_HANDOFFS);

    let leaving = existing
        .iter()
        .filter(|b| in_room(b) && !bots.iter().any(|p| p.id.as_deref() == Some(b.id.as_str())))
        .map(|b| b.name.clone())
        .collect();

    let mut out = TeamPlan {
        name: wire.name,
        context: wire.context.unwrap_or_else(|| room.map(|r| r.description.clone()).unwrap_or_default()),
        mode,
        dynamics,
        max_handoffs,
        bots,
        leaving,
    };
    let checked = config(&out, &HashMap::new())?;
    out.name = checked.name;
    out.context = checked.description;
    out.dynamics = checked.dynamics;
    out.max_handoffs = checked.max_handoffs;
    Ok(Some(out))
}

/// Configuración de sala de un equipo. `ids`: identificador de cada bot nuevo, por nombre.
fn config(plan: &TeamPlan, ids: &HashMap<String, String>) -> Result<BotRoomConfigInput> {
    let id_of = |bot: &PlannedBot| {
        bot.id
            .clone()
            .or_else(|| ids.get(&key(&bot.name)).cloned())
            .unwrap_or_else(|| key(&bot.name))
    };
    rooms::clean_room_config(BotRoomConfigInput {
        name: plan.name.clone(),
        description: plan.context.clone(),
        member_ids: plan.bots.iter().map(id_of).collect(),
        support_ids: plan.bots.iter().filter(|b| b.support).map(id_of).collect(),
        blind_ids: plan.bots.iter().filter(|b| b.blind).map(id_of).collect(),
        folders: vec![],
        mode: plan.mode.clone(),
        leader: None,
        dynamics: plan.dynamics.clone(),
        max_handoffs: plan.max_handoffs,
        ..Default::default()
    })
}

/// Turno del Líder: sin escrituras ni comandos destructivos, con acceso de solo lectura al `run_dir`
/// del encargo y a las carpetas compartidas de la sala. Sus reglas y la situación viajan en cada turno.
pub(super) fn launch(studio: &Studio, conversation_id: &str) -> Result<Option<Launch>> {
    let Some(draft) = studio.db.team_draft_of_conversation(conversation_id)? else { return Ok(None) };
    let room = (draft != NEW_TEAM).then(|| studio.db.get_bot_room(&draft)).transpose()?;
    let mut read_dirs: Vec<String> = vec![];
    if let Some(r) = &room {
        // Carpeta del encargo activo (o del último encargo si ya cerró) para inspección en solo lectura.
        let run = studio
            .db
            .active_room_team_run(&r.id)?
            .or_else(|| studio.db.latest_room_team_run(&r.id).ok().flatten());
        if let Some(dir) = run.and_then(|run| run.run_dir).filter(|d| std::path::Path::new(d).is_dir()) {
            read_dirs.push(dir);
        }
        // Carpetas compartidas de la sala, siempre en solo lectura para el Líder.
        for folder in &r.folders {
            if let Ok(resolved) = commands::resolve(studio, folder) {
                if resolved.path == folder.path && !read_dirs.contains(&resolved.path) {
                    read_dirs.push(resolved.path);
                }
            }
        }
    }
    let now = leader::profile(studio, room.as_ref(), &read_dirs)?;
    let max_turns = super::claude_max_turns(studio, true);
    Ok(Some(Launch {
        bot_id: String::new(),
        revision: 0,
        permission_level: policy::ASK.to_owned(),
        work_dir: home::work(&commands::data_dir(studio)?, leader::WORK).to_string_lossy().into_owned(),
        protected_paths: super::protected_paths(studio)?,
        deny_commands: true,
        allow_files: false,
        is_team_turn: false,
        max_turns,
        write_dirs: vec![],
        read_dirs,
        profile: now.clone(),
        reminder: String::new(),
        context_from_seq: 0,
        assistant: Some(now),
    }))
}

/// Lo que ve la interfaz: la conversación sin los bloques y la última propuesta, comprobada ahora mismo.
pub fn state(studio: &Studio, room: Option<&str>) -> Result<Value> {
    let current = room.map(|id| studio.db.get_bot_room(id)).transpose()?;
    let Some(draft) = studio.db.team_draft(room.unwrap_or(NEW_TEAM))? else {
        return Ok(json!({ "messages": [], "live": null, "appliedMessageId": null }));
    };
    let messages = studio.db.leader_messages(&draft.conversation_id, PAGE)?;
    let latest = messages
        .iter()
        .rfind(|m| m.role == "assistant" && m.status == "done" && proposal(&m.content).is_some())
        .map(|m| m.id.clone());
    let existing = studio.db.list_bots()?;
    let shown: Vec<Value> = messages
        .iter()
        .map(|m| {
            let (plan, error) = if latest.as_ref() != Some(&m.id) {
                (None, None)
            } else {
                match plan(&m.content, &existing, current.as_ref()) {
                    Ok(plan) => (plan, None),
                    Err(err) => (None, Some(err.to_string())),
                }
            };
            let (content, action) = if m.role == "assistant" {
                (leader::visible(&m.content), Some(leader::decision(&m.content).key()))
            } else {
                (m.content.clone(), None)
            };
            json!({
                "id": m.id,
                "seq": m.seq,
                "role": m.role,
                "action": action,
                "content": content,
                "status": m.status,
                "error": m.error,
                "createdAt": m.created_at,
                "plan": plan,
                "planError": error
            })
        })
        .collect();
    let live = studio
        .run_in(&draft.conversation_id)
        .and_then(|id| studio.run(&id))
        .map(|run| json!({ "runId": run.id, "messageId": run.message_id, "items": run.live_items() }));
    Ok(json!({ "messages": shown, "live": live, "appliedMessageId": draft.applied_message_id }))
}

/// Mensaje al Líder de un equipo que todavía no existe (`room: None`) o de una sala.
pub fn send(studio: &Arc<Studio>, room: Option<&str>, text: &str, model: &BotModel) -> Result<()> {
    let text = text.trim();
    if text.is_empty() {
        bail!("El mensaje está vacío.");
    }
    let _gate = studio.bots.gate.lock();
    if let Some(id) = room {
        studio.db.get_bot_room(id)?;
    }
    leader::start_turn(studio, room.unwrap_or(NEW_TEAM), text, model)
}

pub async fn stop(studio: &Arc<Studio>, room: Option<&str>) -> Result<()> {
    leader::stop(studio, room.unwrap_or(NEW_TEAM)).await
}

/// «Empezar de cero»: borra lo hablado. El equipo no cambia.
pub fn reset(studio: &Studio, room: Option<&str>) -> Result<()> {
    let _gate = studio.bots.gate.lock();
    let Some(draft) = studio.db.team_draft(room.unwrap_or(NEW_TEAM))? else { return Ok(()) };
    if studio.run_in(&draft.conversation_id).is_some() {
        bail!("Detén al Líder antes de empezar de cero.");
    }
    studio.db.delete_project(&draft.project_id)
}

/// Aplica la propuesta de un mensaje: crea los bots que faltan con los ajustes predeterminados, cambia las
/// instrucciones de los que lo necesitan y deja la sala cooperativa lista. Devuelve la sala.
pub fn apply(studio: &Arc<Studio>, room: Option<&str>, message_id: &str, model: &BotModel) -> Result<String> {
    let _gate = studio.bots.gate.lock();
    let gone = || anyhow!("Esa propuesta ya no existe.");
    let draft = studio.db.team_draft(room.unwrap_or(NEW_TEAM))?.ok_or_else(gone)?;
    if draft.applied_message_id.as_deref() == Some(message_id) {
        bail!("Este equipo ya está aplicado.");
    }
    let message = studio.db.get_message(message_id)?;
    if message.conversation_id != draft.conversation_id || message.role != "assistant" || message.status != "done" {
        return Err(gone());
    }
    let current = room.map(|id| studio.db.get_bot_room(id)).transpose()?;
    if let Some(room) = &current {
        if commands::room_busy(studio, room)? || studio.db.active_room_team_run(&room.id)?.is_some() {
            bail!("Detén los bots activos en esta sala antes de cambiar el equipo.");
        }
    }
    let plan = plan(&message.content, &studio.db.list_bots()?, current.as_ref())?.ok_or_else(gone)?;

    let defaults = settings::load(&studio.db);
    let quota_stop_percent = if defaults.quota_stop_enabled { defaults.quota_stop_percent } else { 0 };
    // Los especialistas creados para un equipo arrancan con esfuerzo `medium` si no se especificó otro.
    let specialist_model = BotModel {
        effort: settings::default_team_specialist_effort(&model.agent, &model.model, model.effort.as_deref(), supervisor::known_models(studio, model).as_deref()),
        ..model.clone()
    };
    let mut created = vec![];
    for bot in plan.bots.iter().filter(|b| b.id.is_none()) {
        created.push((
            new_id(),
            commands::validate(
                studio,
                BotInput {
                    name: bot.name.clone(),
                    role: bot.specialty.clone(),
                    instructions: bot.soul.clone(),
                    avatar: bot.avatar.clone(),
                    permission_level: defaults.default_permission.clone(),
                    models: vec![specialist_model.clone()],
                    folders: vec![],
                    limits: BotLimits { quota_stop_percent, ..Default::default() },
                    fallback_mode: "ask".to_owned(),
                    capabilities: Default::default(),
                },
                |_| false,
            )?,
        ));
    }
    let ids = created.iter().map(|(id, input)| (key(&input.name), id.clone())).collect();
    let mut next = config(&plan, &ids)?;
    next.folders = current.as_ref().map(|r| r.folders.clone()).unwrap_or_default();
    // La sala conserva su Líder (modelo, apariencia y nombre). En un equipo nuevo sigue el modelo con el que
    // se ha hablado, salvo que sea el predeterminado, y guarda la mascota predeterminada del Líder.
    match &current {
        Some(room) => {
            next.leader = room.leader.clone();
            next.leader_appearance = room.leader_appearance.clone();
            next.leader_name = room.leader_name.clone();
        }
        None => {
            let same = model.agent == defaults.default_agent && model.model == defaults.default_model;
            next.leader = (!same && !model.model.trim().is_empty()).then(|| model.clone());
            next.leader_appearance = Some(json!({ "v": 1, "shape": "egg", "color": "indigo", "detail": "antenna" }));
            next.leader_name = None;
        }
    }
    let souls: Vec<_> = plan
        .bots
        .iter()
        .filter(|b| b.action == "update")
        .filter_map(|b| Some((b.id.clone()?, b.specialty.clone(), b.soul.clone())))
        .collect();

    let data = commands::data_dir(studio)?;
    let save = || -> Result<BotRoom> {
        let bots = created
            .iter()
            .map(|(id, input)| Ok((id.clone(), home::create(&data, id)?.to_string_lossy().into_owned(), input.clone())))
            .collect::<Result<Vec<_>>>()?;
        studio.db.apply_team(&TeamChange {
            draft_id: &draft.id,
            message_id,
            room_id: room,
            bots: &bots,
            souls: &souls,
            room: &next,
        })
    };
    let saved = save().inspect_err(|_| {
        for (id, _) in &created {
            let _ = home::remove(&data, id);
        }
    })?;
    for id in created.iter().map(|(id, _)| id).chain(souls.iter().map(|(id, ..)| id)) {
        studio.bots.changed(studio, id);
    }
    studio.bots.room_changed(studio, &saved.id);
    Ok(saved.id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{bots::tests::input, Db};

    fn bots() -> Vec<Bot> {
        let db = Db::open_memory().unwrap();
        ["Lía", "Nilo"]
            .iter()
            .map(|name| db.create_bot(name, &format!("C:/bots/{name}/work"), &input(name)).unwrap())
            .collect()
    }

    fn read(plan_json: &str) -> Result<TeamPlan> {
        plan(&format!("Así.\n```duovra-team\n{plan_json}\n```"), &bots(), None)
            .map(|p| p.expect("hay propuesta"))
    }

    #[test]
    fn la_propuesta_cooperativa_se_valida_con_las_reglas_de_la_sala() {
        assert!(plan("¿Cuál es el objetivo?", &bots(), None).unwrap().is_none());
        let ok = read(
            r#"{"name":"Equipo","mode":"team","dynamics":"Lía prepara, Uma revisa sin sesgo y devuelve si hay fallos.","max_handoffs":12,"bots":[{"name":"@lía"},{"name":"Nilo","role":"Apoyo"},{"name":"Uma","blind":true,"soul":"Revisa sin sesgo."}]}"#,
        )
        .unwrap();
        assert_eq!(ok.mode, "team");
        assert_eq!(ok.max_handoffs, 12);
        assert_eq!(
            ok.bots
                .iter()
                .map(|b| (b.name.as_str(), b.support, b.blind, b.action))
                .collect::<Vec<_>>(),
            [("Lía", false, false, "keep"), ("Nilo", true, false, "keep"), ("Uma", false, true, "create")]
        );

        let refused = |json: &str| read(json).unwrap_err().to_string();
        assert_eq!(refused(r#"{"name":"Equipo","bots":["#), "La propuesta llegó incompleta.");
        assert_eq!(refused(r#"{"name":"E","bots":[{"name":"Lía"},{"name":"lía"}]}"#), "La propuesta repite el nombre de un bot.");
        assert_eq!(refused(r#"{"name":"E","bots":[{"name":"Lía"},{"name":"Uma"}]}"#), "A la propuesta le faltan las instrucciones de Uma.");
        assert!(refused(r#"{"name":"E","mode":"team","bots":[{"name":"Lía","role":"support"},{"name":"Nilo","role":"apoyo"}]}"#).contains("bot principal"));
        // La propuesta del Líder llega dentro de su bloque de decisión, con el mismo formato.
        let led = plan(
            "Así.\n```duovra-leader\n{\"action\":\"propose_team\",\"team\":{\"name\":\"Mesa\",\"bots\":[{\"name\":\"Lía\"},{\"name\":\"Nilo\",\"role\":\"specialist\"}]}}\n```",
            &bots(),
            None,
        )
        .unwrap()
        .unwrap();
        assert_eq!((led.mode.as_str(), led.bots.len()), ("team", 2));
        assert_eq!(plan("Hola.\n```duovra-leader\n{\"action\":\"reply\"}\n```", &bots(), None).unwrap(), None);
        assert!(refused(r#"{"name":"E","bots":[{"name":"Lía"},{"name":"Uma","soul":"password: hunter2"}]}"#).contains("contraseña"));
        assert!(refused(r#"{"name":"E","context":"Usa sk-proj-AbCdEf1234567890XyZ","bots":[{"name":"Lía"},{"name":"Nilo"}]}"#).contains("contraseña"));
        // Identificadores, nombres de archivo y prosa técnica no son secretos.
        let soul = "Lee informe-2026-12-21-comparativa-final.md y la tarea 5e28d52b-09f0-41ee-ae9b-108902d1ce7e.\nLímite de token: 4000. Ordena por key: latencia.";
        let technical = json!({ "name": "E", "bots": [{ "name": "Lía" }, { "name": "Uma", "soul": soul }] });
        assert_eq!(read(&technical.to_string()).unwrap().bots[1].soul, soul);
    }

    #[test]
    fn cada_bot_nuevo_recibe_una_mascota_distinta() {
        let mut taken = vec![];
        for _ in 0..8 {
            let next = avatar(&taken);
            assert!(!taken.contains(&next), "{next}");
            taken.push(next);
        }
        assert_eq!(
            taken.iter().map(|a| a["color"].as_str().unwrap()).collect::<std::collections::HashSet<_>>().len(),
            8
        );
    }
}
