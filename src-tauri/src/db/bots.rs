//! Bots: compañeros persistentes con encargo, memoria, carpeta y límites propios.
//!
//! Cada bot se apoya en un proyecto y una única conversación ocultos: reutiliza mensajes, sesiones,
//! memoria y contexto compartido sin que el Chat los vea (ver `docs/bots-architecture.md`). Aquí solo
//! vive la persistencia; las decisiones están en `crate::bots`.

use anyhow::{anyhow, bail, Result};
use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

use super::Db;
use crate::util::{new_id, now_ms};

pub const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  conversation_id TEXT UNIQUE REFERENCES conversations(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  profile_revision INTEGER NOT NULL DEFAULT 1,
  avatar TEXT NOT NULL,
  permission_level TEXT NOT NULL DEFAULT 'workspace' CHECK(permission_level IN ('ask','workspace','autonomous')),
  state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused')),
  max_turns_per_task INTEGER NOT NULL DEFAULT 0 CHECK(max_turns_per_task BETWEEN 0 AND 30),
  max_turns_per_day INTEGER NOT NULL DEFAULT 0 CHECK(max_turns_per_day BETWEEN 0 AND 500),
  max_task_minutes INTEGER NOT NULL DEFAULT 0 CHECK(max_task_minutes BETWEEN 0 AND 240),
  quota_stop_percent INTEGER NOT NULL DEFAULT 85 CHECK(quota_stop_percent = 0 OR quota_stop_percent BETWEEN 10 AND 100),
  fallback_mode TEXT NOT NULL DEFAULT 'ask' CHECK(fallback_mode IN ('off','ask','auto')),
  context_from_seq INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_models (
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 3),
  agent TEXT NOT NULL CHECK(agent IN ('claude','codex','google')),
  model TEXT NOT NULL,
  effort TEXT,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  PRIMARY KEY (bot_id, position)
);
CREATE TABLE IF NOT EXISTS bot_folders (
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  access TEXT NOT NULL DEFAULT 'read' CHECK(access IN ('read','write')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (bot_id, path)
);
CREATE TABLE IF NOT EXISTS bot_tasks (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'user',
  prompt TEXT NOT NULL,
  attachments TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK(state IN ('queued','running','waiting','review','done','failed','cancelled')),
  wait_reason TEXT CHECK(wait_reason IN ('permission','question','fallback','quota','limit','day','retry')),
  resume_at INTEGER,
  model_position INTEGER NOT NULL DEFAULT 0,
  position INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  summary TEXT,
  error TEXT,
  grants INTEGER NOT NULL DEFAULT 1,
  grant_turn INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_bot_tasks_queue ON bot_tasks(bot_id, state, position);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_tasks_active ON bot_tasks(bot_id) WHERE state IN ('running','waiting','review');
CREATE TABLE IF NOT EXISTS bot_runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES bot_tasks(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  turn INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('start','continue','retry','fallback','answer')),
  agent TEXT NOT NULL,
  model TEXT NOT NULL,
  outcome TEXT CHECK(outcome IN ('done','failed','cancelled','interrupted')),
  failure TEXT CHECK(failure IN ('quota','overloaded','auth','network','model','permission','other')),
  had_effects INTEGER NOT NULL DEFAULT 0,
  auto_denied INTEGER NOT NULL DEFAULT 0,
  waited_ms INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  UNIQUE (task_id, turn)
);
CREATE INDEX IF NOT EXISTS idx_bot_runs_day ON bot_runs(bot_id, started_at);
CREATE INDEX IF NOT EXISTS idx_bot_runs_message ON bot_runs(message_id);
CREATE TABLE IF NOT EXISTS bot_profile_deliveries (
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  agent TEXT NOT NULL,
  session_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (bot_id, agent, session_id)
);
CREATE TABLE IF NOT EXISTS bot_capabilities (
  bot_id TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
  files INTEGER NOT NULL DEFAULT 1,
  git INTEGER NOT NULL DEFAULT 1,
  commands INTEGER NOT NULL DEFAULT 1,
  auto_memory INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_routines (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('daily','weekdays','interval','watch')),
  schedule_time TEXT,
  interval_minutes INTEGER,
  watch_target TEXT,
  watch_fingerprint TEXT,
  enabled INTEGER NOT NULL DEFAULT 0,
  next_run_at INTEGER,
  last_run_at INTEGER,
  last_status TEXT,
  last_error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bot_routines_bot ON bot_routines(bot_id, enabled);
CREATE TABLE IF NOT EXISTS bot_routine_proposals (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('daily','weekdays','interval','watch')),
  schedule_time TEXT,
  interval_minutes INTEGER,
  watch_target TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','dismissed')),
  routine_id TEXT REFERENCES bot_routines(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bot_proposals_bot ON bot_routine_proposals(bot_id, status);
CREATE TABLE IF NOT EXISTS bot_turn_artifacts (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL REFERENCES bot_tasks(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  path TEXT NOT NULL,
  size INTEGER NOT NULL DEFAULT 0,
  modified_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bot_artifacts_task ON bot_turn_artifacts(task_id);
CREATE INDEX IF NOT EXISTS idx_bot_artifacts_bot ON bot_turn_artifacts(bot_id, created_at DESC);
CREATE TABLE IF NOT EXISTS bot_soul_updates (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  prev_role TEXT NOT NULL DEFAULT '',
  prev_instructions TEXT NOT NULL DEFAULT '',
  next_role TEXT NOT NULL DEFAULT '',
  next_instructions TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_delegation_settings (
  bot_id TEXT PRIMARY KEY REFERENCES bots(id) ON DELETE CASCADE,
  can_delegate INTEGER NOT NULL DEFAULT 1,
  delegation_mode TEXT NOT NULL DEFAULT 'confirm' CHECK(delegation_mode IN ('confirm','auto')),
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS bot_rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  mode TEXT NOT NULL DEFAULT 'free' CHECK(mode IN ('free','team')),
  dynamics TEXT NOT NULL DEFAULT '',
  max_handoffs INTEGER NOT NULL DEFAULT 10 CHECK(max_handoffs BETWEEN 2 AND 20),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  leader_json TEXT
);
CREATE TABLE IF NOT EXISTS bot_room_folders (
  room_id TEXT NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  access TEXT NOT NULL DEFAULT 'read' CHECK(access IN ('read','write')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (room_id, path)
);
CREATE TABLE IF NOT EXISTS bot_room_team_runs (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  prompt TEXT NOT NULL,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  current_bot_id TEXT NOT NULL,
  previous_bot_id TEXT,
  current_instruction TEXT,
  handoff_count INTEGER NOT NULL DEFAULT 0,
  max_handoffs INTEGER NOT NULL DEFAULT 10,
  bot_attempts_json TEXT NOT NULL DEFAULT '{}',
  turns_json TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'running'
    CHECK(state IN ('running','paused','done','stopped','failed')),
  pause_reason TEXT,
  pause_detail TEXT,
  error TEXT,
  active_task_id TEXT REFERENCES bot_tasks(id) ON DELETE SET NULL,
  run_dir TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_bot_room_team_runs_room ON bot_room_team_runs(room_id, created_at DESC);
CREATE TABLE IF NOT EXISTS bot_room_members (
  room_id TEXT NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  added_at INTEGER NOT NULL,
  role TEXT NOT NULL DEFAULT 'principal' CHECK(role IN ('principal','support')),
  blind INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (room_id, bot_id)
);
CREATE INDEX IF NOT EXISTS idx_bot_room_members_bot ON bot_room_members(bot_id);
CREATE TABLE IF NOT EXISTS bot_room_conversations (
  room_id TEXT NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL UNIQUE REFERENCES conversations(id) ON DELETE CASCADE,
  PRIMARY KEY (room_id, bot_id)
);
CREATE TABLE IF NOT EXISTS bot_room_messages (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
  sender_kind TEXT NOT NULL CHECK(sender_kind IN ('user','bot','system')),
  bot_id TEXT REFERENCES bots(id) ON DELETE SET NULL,
  task_id TEXT REFERENCES bot_tasks(id) ON DELETE SET NULL,
  content TEXT NOT NULL,
  mentions_json TEXT NOT NULL DEFAULT '[]',
  artifacts_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_bot_room_messages_room ON bot_room_messages(room_id, created_at);
CREATE TABLE IF NOT EXISTS bot_delegations (
  id TEXT PRIMARY KEY,
  from_bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  to_bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  parent_task_id TEXT NOT NULL REFERENCES bot_tasks(id) ON DELETE CASCADE,
  child_task_id TEXT REFERENCES bot_tasks(id) ON DELETE SET NULL,
  room_id TEXT REFERENCES bot_rooms(id) ON DELETE SET NULL,
  depth INTEGER NOT NULL DEFAULT 1,
  brief TEXT NOT NULL,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  copied_files_json TEXT NOT NULL DEFAULT '[]',
  return_to_me INTEGER NOT NULL DEFAULT 1,
  source_message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  origin_chain_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'pending_confirm'
    CHECK(status IN ('pending_confirm','running','done','failed','cancelled','rejected')),
  result_summary TEXT,
  result_artifacts_json TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  finished_at INTEGER,
  answer TEXT
);
CREATE INDEX IF NOT EXISTS idx_bot_delegations_from ON bot_delegations(from_bot_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bot_delegations_to ON bot_delegations(to_bot_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bot_delegations_parent ON bot_delegations(parent_task_id);
CREATE INDEX IF NOT EXISTS idx_bot_delegations_child ON bot_delegations(child_task_id);
CREATE INDEX IF NOT EXISTS idx_bot_delegations_room ON bot_delegations(room_id, created_at);
CREATE TABLE IF NOT EXISTS bot_team_drafts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  conversation_id TEXT UNIQUE REFERENCES conversations(id) ON DELETE SET NULL,
  applied_message_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE VIEW IF NOT EXISTS hidden_projects AS
  SELECT project_id FROM bots UNION ALL SELECT project_id FROM bot_team_drafts;
"#;

/// Identificador del borrador del Líder que todavía no tiene sala.
pub const NEW_TEAM: &str = "new";

/// Las primeras versiones exigían al menos un turno y un minuto. `0` es «sin límite», así que la tabla se
/// rehace con los datos que tenga y todos los bots pasan a no tener límite de turnos ni de minutos.
/// Se llama antes de activar las claves foráneas: si no, borrar la tabla antigua vaciaría las que dependen de ella.
pub(super) fn lift_turn_limits(conn: &mut Connection) -> Result<()> {
    let old: Option<String> = conn.query_row("SELECT sql FROM sqlite_master WHERE type='table' AND name='bots'", [], |r| r.get(0)).optional()?;
    if !old.is_some_and(|sql| sql.contains("max_turns_per_task BETWEEN 1 AND")) {
        return Ok(());
    }
    let table = SCHEMA.split(';').next().unwrap_or_default().replacen("IF NOT EXISTS bots (", "bots_next (", 1);
    conn.pragma_update(None, "foreign_keys", false)?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    tx.execute_batch(&format!(
        "DROP VIEW IF EXISTS hidden_projects;
         {table};
         INSERT INTO bots_next SELECT * FROM bots;
         UPDATE bots_next SET max_turns_per_task=0,max_turns_per_day=0,max_task_minutes=0;
         DROP TABLE bots;
         ALTER TABLE bots_next RENAME TO bots;"
    ))?;
    tx.commit()?;
    Ok(())
}

pub const DEFAULT_MAX_HANDOFFS: i64 = 10;
pub const MIN_MAX_HANDOFFS: i64 = 2;
pub const MAX_MAX_HANDOFFS: i64 = 20;

fn default_max_handoffs() -> i64 {
    DEFAULT_MAX_HANDOFFS
}

fn has_column(conn: &Connection, table: &str, col: &str) -> Result<bool> {
    let mut st = conn.prepare(&format!("PRAGMA table_info({table})"))?;
    let names = st.query_map([], |r| r.get::<_, String>(1))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(names.iter().any(|n| n == col))
}

/// ¿Tiene `bot_rooms` un esquema anterior al del modo Equipo? Entonces `migrate_cooperative_rooms` la rehace.
pub(super) fn rooms_need_rebuild(conn: &Connection) -> Result<bool> {
    let sql: Option<String> = conn
        .query_row("SELECT sql FROM sqlite_master WHERE type='table' AND name='bot_rooms'", [], |r| r.get(0))
        .optional()?;
    let Some(sql) = sql else { return Ok(false) };
    Ok(sql.contains("'workflow'")
        || has_column(conn, "bot_rooms", "entry_bot_id")?
        || has_column(conn, "bot_rooms", "workflow_json")?
        || !has_column(conn, "bot_rooms", "dynamics")?
        || !has_column(conn, "bot_rooms", "max_handoffs")?)
}

/// Migra salas existentes (1.0.34 / 1.0.35 / versiones previas con columnas heredadas) al esquema
/// limpio de salas en modo Equipo (`team`), conservando contexto, miembros, carpetas y Líder.
/// Se llama antes de activar las claves foráneas para reconstruir `bot_rooms` sin tocar las tablas hijas.
pub(super) fn migrate_cooperative_rooms(conn: &mut Connection) -> Result<()> {
    if !rooms_need_rebuild(conn)? {
        return Ok(());
    }

    let has = has_column;
    let has_desc = has(conn, "bot_rooms", "description")?;
    let has_mode = has(conn, "bot_rooms", "mode")?;
    let has_dyn = has(conn, "bot_rooms", "dynamics")?;
    let has_max = has(conn, "bot_rooms", "max_handoffs")?;
    let has_leader = has(conn, "bot_rooms", "leader_json")?;

    let select_sql = format!(
        "SELECT id, name, {}, {}, {}, {}, created_at, updated_at, {} FROM bot_rooms",
        if has_desc { "description" } else { "''" },
        if has_mode { "mode" } else { "'free'" },
        if has_dyn { "dynamics" } else { "''" },
        if has_max { "max_handoffs" } else { "10" },
        if has_leader { "leader_json" } else { "NULL" },
    );
    #[allow(clippy::type_complexity)]
    let rows: Vec<(String, String, String, String, String, i64, i64, i64, Option<String>)> = {
        let mut st = conn.prepare(&select_sql)?;
        let iter = st.query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
                r.get(8)?,
            ))
        })?;
        iter.collect::<rusqlite::Result<Vec<_>>>()?
    };

    let has_members_table: bool = conn.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='bot_room_members')",
        [],
        |r| r.get(0),
    )?;
    if has_members_table {
        if !has(conn, "bot_room_members", "role")? {
            conn.execute_batch("ALTER TABLE bot_room_members ADD COLUMN role TEXT NOT NULL DEFAULT 'principal' CHECK(role IN ('principal','support'));")?;
        }
        if !has(conn, "bot_room_members", "blind")? {
            conn.execute_batch("ALTER TABLE bot_room_members ADD COLUMN blind INTEGER NOT NULL DEFAULT 0;")?;
        }
    }

    conn.pragma_update(None, "foreign_keys", false)?;
    let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
    tx.execute_batch(
        "CREATE TABLE bot_rooms_next (
           id TEXT PRIMARY KEY,
           name TEXT NOT NULL,
           description TEXT NOT NULL DEFAULT '',
           mode TEXT NOT NULL DEFAULT 'free' CHECK(mode IN ('free','team')),
           dynamics TEXT NOT NULL DEFAULT '',
           max_handoffs INTEGER NOT NULL DEFAULT 10 CHECK(max_handoffs BETWEEN 2 AND 20),
           created_at INTEGER NOT NULL,
           updated_at INTEGER NOT NULL,
           leader_json TEXT
         );",
    )?;
    for (id, name, desc, old_mode, dynamics, old_max, created_at, updated_at, leader_json) in rows {
        let new_mode: &'static str = if matches!(old_mode.as_str(), "workflow" | "team") { "team" } else { "free" };
        let max_handoffs = if (MIN_MAX_HANDOFFS..=MAX_MAX_HANDOFFS).contains(&old_max) { old_max } else { DEFAULT_MAX_HANDOFFS };
        tx.execute(
            "INSERT INTO bot_rooms_next(id,name,description,mode,dynamics,max_handoffs,created_at,updated_at,leader_json)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
            params![id, name, desc, new_mode, dynamics, max_handoffs, created_at, updated_at, leader_json],
        )?;
    }
    tx.execute_batch("DROP TABLE bot_rooms; ALTER TABLE bot_rooms_next RENAME TO bot_rooms;")?;
    tx.commit()?;
    Ok(())
}

/// Migraciones aditivas de Bots (1.0.35–1.0.36): extiende columnas faltantes sin perder datos.
pub(super) fn migrate(conn: &Connection) -> Result<()> {
    let has = |table: &str, col: &str| -> Result<bool> {
        let mut st = conn.prepare(&format!("PRAGMA table_info({table})"))?;
        let names = st.query_map([], |r| r.get::<_, String>(1))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(names.iter().any(|n| n == col))
    };
    let has_table = |table: &str| -> Result<bool> {
        Ok(conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?1)",
            [table],
            |r| r.get(0),
        )?)
    };
    if has_table("bot_room_members")? {
        if !has("bot_room_members", "role")? {
            conn.execute_batch("ALTER TABLE bot_room_members ADD COLUMN role TEXT NOT NULL DEFAULT 'principal' CHECK(role IN ('principal','support'));")?;
        }
        if !has("bot_room_members", "blind")? {
            conn.execute_batch("ALTER TABLE bot_room_members ADD COLUMN blind INTEGER NOT NULL DEFAULT 0;")?;
        }
    }
    if has_table("bot_delegations")? && !has("bot_delegations", "answer")? {
        conn.execute_batch("ALTER TABLE bot_delegations ADD COLUMN answer TEXT;")?;
    }
    // 1.0.36 · Líder fijo por sala: modelo propio o, sin él (`NULL`), el predeterminado de Bots.
    if has_table("bot_rooms")? && !has("bot_rooms", "leader_json")? {
        conn.execute_batch("ALTER TABLE bot_rooms ADD COLUMN leader_json TEXT;")?;
    }
    if has_table("bot_room_team_runs")? {
        if has("bot_room_team_runs", "pair_counts_json")? && !has("bot_room_team_runs", "bot_attempts_json")? {
            conn.execute_batch("ALTER TABLE bot_room_team_runs RENAME COLUMN pair_counts_json TO bot_attempts_json;")?;
        }
        if !has("bot_room_team_runs", "run_dir")? {
            conn.execute_batch("ALTER TABLE bot_room_team_runs ADD COLUMN run_dir TEXT;")?;
        }
    }
    Ok(())
}

const ACTIVE: &str = "('running','waiting','review')";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotModel {
    pub agent: String,
    pub model: String,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub account_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotFolder {
    pub path: String,
    pub access: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
/// `0` significa sin límite en cualquiera de ellos.
pub struct BotLimits {
    pub max_turns_per_task: i64,
    pub max_turns_per_day: i64,
    pub max_task_minutes: i64,
    pub quota_stop_percent: i64,
}

impl Default for BotLimits {
    fn default() -> Self {
        BotLimits { max_turns_per_task: 0, max_turns_per_day: 0, max_task_minutes: 0, quota_stop_percent: 85 }
    }
}

fn default_true() -> bool {
    true
}

fn default_delegation_mode() -> String {
    "confirm".to_owned()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotCapabilities {
    #[serde(default = "default_true")]
    pub files: bool,
    #[serde(default = "default_true")]
    pub git: bool,
    #[serde(default = "default_true")]
    pub commands: bool,
    #[serde(default = "default_true")]
    pub auto_memory: bool,
    #[serde(default = "default_true")]
    pub can_delegate: bool,
    #[serde(default = "default_delegation_mode")]
    pub delegation_mode: String,
}

impl Default for BotCapabilities {
    fn default() -> Self {
        BotCapabilities {
            files: true,
            git: true,
            commands: true,
            auto_memory: true,
            can_delegate: true,
            delegation_mode: "confirm".to_owned(),
        }
    }
}

/// Lo que el usuario edita. Se valida en `crate::bots` antes de guardarse.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotInput {
    pub name: String,
    #[serde(default)]
    pub role: String,
    #[serde(default)]
    pub instructions: String,
    pub avatar: Value,
    pub permission_level: String,
    pub models: Vec<BotModel>,
    #[serde(default)]
    pub folders: Vec<BotFolder>,
    #[serde(default)]
    pub limits: BotLimits,
    pub fallback_mode: String,
    #[serde(default)]
    pub capabilities: BotCapabilities,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Bot {
    pub id: String,
    pub project_id: String,
    pub conversation_id: Option<String>,
    pub name: String,
    pub role: String,
    pub instructions: String,
    pub profile_revision: i64,
    pub avatar: Value,
    pub permission_level: String,
    pub limits: BotLimits,
    pub fallback_mode: String,
    pub capabilities: BotCapabilities,
    pub context_from_seq: i64,
    pub models: Vec<BotModel>,
    pub folders: Vec<BotFolder>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BotTask {
    pub id: String,
    pub bot_id: String,
    pub source: String,
    pub prompt: String,
    pub attachments: Vec<String>,
    pub state: String,
    pub wait_reason: Option<String>,
    pub resume_at: Option<i64>,
    pub model_position: i64,
    pub revision: i64,
    pub summary: Option<String>,
    pub error: Option<String>,
    pub grants: i64,
    /// Turnos ya usados al empezar el tramo vigente.
    pub grant_turn: i64,
    pub created_at: i64,
    pub started_at: Option<i64>,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRoutineInput {
    pub name: String,
    pub prompt: String,
    pub kind: String,
    #[serde(default)]
    pub schedule_time: Option<String>,
    #[serde(default)]
    pub interval_minutes: Option<i64>,
    #[serde(default)]
    pub watch_target: Option<String>,
    #[serde(default)]
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRoutine {
    pub id: String,
    pub bot_id: String,
    pub name: String,
    pub prompt: String,
    pub kind: String,
    pub schedule_time: Option<String>,
    pub interval_minutes: Option<i64>,
    pub watch_target: Option<String>,
    pub watch_fingerprint: Option<String>,
    pub enabled: bool,
    pub next_run_at: Option<i64>,
    pub last_run_at: Option<i64>,
    pub last_status: Option<String>,
    pub last_error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRoutineProposal {
    pub id: String,
    pub bot_id: String,
    pub message_id: String,
    pub name: String,
    pub prompt: String,
    pub kind: String,
    pub schedule_time: Option<String>,
    pub interval_minutes: Option<i64>,
    pub watch_target: Option<String>,
    pub status: String,
    pub routine_id: Option<String>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotTurnArtifact {
    pub id: String,
    pub bot_id: String,
    pub task_id: String,
    pub message_id: Option<String>,
    pub path: String,
    pub size: i64,
    pub modified_at: i64,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotSoulUpdate {
    pub message_id: String,
    pub bot_id: String,
    pub prev_role: String,
    pub prev_instructions: String,
    pub next_role: String,
    pub next_instructions: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotDelegationArtifact {
    pub path: String,
    pub size: i64,
    pub modified_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotDelegation {
    pub id: String,
    pub from_bot_id: String,
    pub to_bot_id: String,
    pub parent_task_id: String,
    pub child_task_id: Option<String>,
    pub room_id: Option<String>,
    pub depth: i64,
    pub brief: String,
    pub attachments: Vec<String>,
    pub copied_files: Vec<String>,
    pub return_to_me: bool,
    pub source_message_id: Option<String>,
    pub origin_chain: Vec<String>,
    pub status: String,
    pub result_summary: Option<String>,
    pub result_artifacts: Vec<BotDelegationArtifact>,
    /// Respuesta completa que recibió quien preguntó en una sala.
    pub answer: Option<String>,
    /// Terminó preguntando al usuario en la sala, no con el encargo hecho.
    pub asked_user: bool,
    pub created_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRoomArtifact {
    pub bot_id: String,
    pub path: String,
    pub size: i64,
    pub modified_at: i64,
    /// Encargo en cuya carpeta compartida está, si no es la del bot.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRoomMessage {
    pub id: String,
    pub room_id: String,
    pub sender_kind: String,
    pub bot_id: Option<String>,
    pub task_id: Option<String>,
    pub content: String,
    pub mentions: Vec<String>,
    pub artifacts: Vec<BotRoomArtifact>,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRoomMessageSummary {
    pub sender_kind: String,
    pub bot_id: Option<String>,
    pub content: String,
    pub created_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRoomTeamTurn {
    pub turn_index: i64,
    pub bot_id: String,
    pub bot_name: String,
    #[serde(default)]
    pub from_bot_id: Option<String>,
    #[serde(default)]
    pub instruction: Option<String>,
    /// `handoff` | `complete` | `paused`
    pub action: String,
    #[serde(default)]
    pub to_bot_id: Option<String>,
    pub content: String,
    #[serde(default)]
    pub summary: Option<String>,
    #[serde(default)]
    pub artifacts: Vec<BotRoomArtifact>,
    #[serde(default)]
    pub message_id: Option<String>,
    pub completed_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRoomTeamRun {
    pub id: String,
    pub room_id: String,
    pub prompt: String,
    pub attachments: Vec<String>,
    pub current_bot_id: String,
    pub previous_bot_id: Option<String>,
    pub current_instruction: Option<String>,
    pub handoff_count: i64,
    pub max_handoffs: i64,
    pub bot_attempts: HashMap<String, i64>,
    pub turns: Vec<BotRoomTeamTurn>,
    pub state: String,
    pub pause_reason: Option<String>,
    pub pause_detail: Option<String>,
    /// Por qué falló, si falló.
    pub error: Option<String>,
    pub active_task_id: Option<String>,
    /// Carpeta compartida limpia del encargo (`rooms/<room_id>/runs/<run_id>`).
    #[serde(default)]
    pub run_dir: Option<String>,
    pub created_at: i64,
    pub finished_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRoomConfigInput {
    pub name: String,
    pub member_ids: Vec<String>,
    /// Miembros de apoyo: ayudan cuando un compañero los consulta. Los demás son principales.
    #[serde(default)]
    pub support_ids: Vec<String>,
    /// Miembros sin sesgo: reciben solo el encargo original y la petición concreta sin historial previo.
    #[serde(default)]
    pub blind_ids: Vec<String>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub folders: Vec<BotFolder>,
    #[serde(default = "default_room_mode")]
    pub mode: String,
    /// Modelo del Líder de la sala. `None`: el predeterminado de `Ajustes → Bots`.
    #[serde(default)]
    pub leader: Option<BotModel>,
    /// Aspecto visual `<Buddy>` del Líder guardado en `leader_json.appearance`. `None`: aspecto determinista.
    #[serde(default)]
    pub leader_appearance: Option<Value>,
    /// Nombre visible opcional del Líder guardado en `leader_json.name` (por defecto `Líder`).
    #[serde(default)]
    pub leader_name: Option<String>,
    #[serde(default)]
    pub dynamics: String,
    #[serde(default = "default_max_handoffs")]
    pub max_handoffs: i64,
}

impl Default for BotRoomConfigInput {
    fn default() -> Self {
        BotRoomConfigInput {
            name: String::new(),
            member_ids: vec![],
            support_ids: vec![],
            blind_ids: vec![],
            description: String::new(),
            folders: vec![],
            mode: default_room_mode(),
            leader: None,
            leader_appearance: None,
            leader_name: None,
            dynamics: String::new(),
            max_handoffs: DEFAULT_MAX_HANDOFFS,
        }
    }
}

/// Conversación con el Líder de equipo: de una sala o, con `NEW_TEAM`, de la que se va a crear.
#[derive(Debug, Clone)]
pub struct TeamDraft {
    pub id: String,
    pub project_id: String,
    pub conversation_id: String,
    pub applied_message_id: Option<String>,
}

/// Lo que cambia al aplicar un equipo. Se guarda todo o nada.
pub struct TeamChange<'a> {
    pub draft_id: &'a str,
    pub message_id: &'a str,
    /// `None`: la sala es nueva.
    pub room_id: Option<&'a str>,
    /// Bots nuevos: identificador, carpeta de trabajo y perfil.
    pub bots: &'a [(String, String, BotInput)],
    /// Especialidad e instrucciones de bots que ya existían.
    pub souls: &'a [(String, String, String)],
    pub room: &'a BotRoomConfigInput,
}

fn default_room_mode() -> String {
    "free".to_owned()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRoom {
    pub id: String,
    pub name: String,
    pub description: String,
    pub mode: String,
    /// Modelo propio del Líder. `None`: hereda el predeterminado de `Ajustes → Bots`.
    pub leader: Option<BotModel>,
    /// Apariencia `<Buddy>` persistida del Líder (`leader_json.appearance`). `None`: aspecto por defecto.
    pub leader_appearance: Option<Value>,
    /// Nombre visible opcional del Líder (`leader_json.name`). `None`: `Líder`.
    pub leader_name: Option<String>,
    pub dynamics: String,
    pub max_handoffs: i64,
    pub folders: Vec<BotFolder>,
    pub member_ids: Vec<String>,
    pub support_ids: Vec<String>,
    pub blind_ids: Vec<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub last_message: Option<BotRoomMessageSummary>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BotRun {
    pub id: String,
    pub task_id: String,
    pub bot_id: String,
    pub message_id: Option<String>,
    pub turn: i64,
    pub reason: String,
    pub agent: String,
    pub model: String,
    pub outcome: Option<String>,
    pub failure: Option<String>,
    pub had_effects: bool,
    /// Acciones que Duovra rechazó sola en el nivel «Autónomo».
    pub auto_denied: i64,
    pub waited_ms: i64,
    pub started_at: i64,
    pub finished_at: Option<i64>,
}

/// Resultado de un turno, ya clasificado.
#[derive(Debug, Clone, Default)]
pub struct RunClose<'a> {
    pub outcome: &'a str,
    pub failure: Option<&'a str>,
    pub had_effects: bool,
    pub auto_denied: i64,
    pub waited_ms: i64,
}

/// Cambio de estado de una tarea. Motivo, renovación y error se reemplazan; el resumen se conserva.
#[derive(Debug, Clone, Default)]
pub struct TaskChange<'a> {
    pub state: &'a str,
    pub wait_reason: Option<&'a str>,
    pub resume_at: Option<i64>,
    pub summary: Option<&'a str>,
    pub error: Option<&'a str>,
}

fn map_bot(r: &Row) -> rusqlite::Result<Bot> {
    Ok(Bot {
        id: r.get("id")?,
        project_id: r.get("project_id")?,
        conversation_id: r.get("conversation_id")?,
        name: r.get("name")?,
        role: r.get("role")?,
        instructions: r.get("instructions")?,
        profile_revision: r.get("profile_revision")?,
        avatar: super::json_col(r, "avatar")?,
        permission_level: r.get("permission_level")?,
        limits: BotLimits {
            max_turns_per_task: r.get("max_turns_per_task")?,
            max_turns_per_day: r.get("max_turns_per_day")?,
            max_task_minutes: r.get("max_task_minutes")?,
            quota_stop_percent: r.get("quota_stop_percent")?,
        },
        fallback_mode: r.get("fallback_mode")?,
        capabilities: BotCapabilities::default(),
        context_from_seq: r.get("context_from_seq")?,
        models: vec![],
        folders: vec![],
        created_at: r.get("created_at")?,
        updated_at: r.get("updated_at")?,
    })
}

fn map_task(r: &Row) -> rusqlite::Result<BotTask> {
    Ok(BotTask {
        id: r.get("id")?,
        bot_id: r.get("bot_id")?,
        source: r.get("source")?,
        prompt: r.get("prompt")?,
        attachments: serde_json::from_value(super::json_col(r, "attachments")?).unwrap_or_default(),
        state: r.get("state")?,
        wait_reason: r.get("wait_reason")?,
        resume_at: r.get("resume_at")?,
        model_position: r.get("model_position")?,
        revision: r.get("revision")?,
        summary: r.get("summary")?,
        error: r.get("error")?,
        grants: r.get("grants")?,
        grant_turn: r.get("grant_turn")?,
        created_at: r.get("created_at")?,
        started_at: r.get("started_at")?,
        finished_at: r.get("finished_at")?,
    })
}

fn map_run(r: &Row) -> rusqlite::Result<BotRun> {
    Ok(BotRun {
        id: r.get("id")?,
        task_id: r.get("task_id")?,
        bot_id: r.get("bot_id")?,
        message_id: r.get("message_id")?,
        turn: r.get("turn")?,
        reason: r.get("reason")?,
        agent: r.get("agent")?,
        model: r.get("model")?,
        outcome: r.get("outcome")?,
        failure: r.get("failure")?,
        had_effects: r.get("had_effects")?,
        auto_denied: r.get("auto_denied")?,
        waited_ms: r.get("waited_ms")?,
        started_at: r.get("started_at")?,
        finished_at: r.get("finished_at")?,
    })
}

fn map_routine(r: &Row) -> rusqlite::Result<BotRoutine> {
    Ok(BotRoutine {
        id: r.get("id")?,
        bot_id: r.get("bot_id")?,
        name: r.get("name")?,
        prompt: r.get("prompt")?,
        kind: r.get("kind")?,
        schedule_time: r.get("schedule_time")?,
        interval_minutes: r.get("interval_minutes")?,
        watch_target: r.get("watch_target")?,
        watch_fingerprint: r.get("watch_fingerprint")?,
        enabled: r.get::<_, i64>("enabled")? != 0,
        next_run_at: r.get("next_run_at")?,
        last_run_at: r.get("last_run_at")?,
        last_status: r.get("last_status")?,
        last_error: r.get("last_error")?,
        created_at: r.get("created_at")?,
        updated_at: r.get("updated_at")?,
    })
}

fn map_proposal(r: &Row) -> rusqlite::Result<BotRoutineProposal> {
    Ok(BotRoutineProposal {
        id: r.get("id")?,
        bot_id: r.get("bot_id")?,
        message_id: r.get("message_id")?,
        name: r.get("name")?,
        prompt: r.get("prompt")?,
        kind: r.get("kind")?,
        schedule_time: r.get("schedule_time")?,
        interval_minutes: r.get("interval_minutes")?,
        watch_target: r.get("watch_target")?,
        status: r.get("status")?,
        routine_id: r.get("routine_id")?,
        created_at: r.get("created_at")?,
    })
}

fn map_artifact(r: &Row) -> rusqlite::Result<BotTurnArtifact> {
    Ok(BotTurnArtifact {
        id: r.get("id")?,
        bot_id: r.get("bot_id")?,
        task_id: r.get("task_id")?,
        message_id: r.get("message_id")?,
        path: r.get("path")?,
        size: r.get("size")?,
        modified_at: r.get("modified_at")?,
        created_at: r.get("created_at")?,
    })
}

fn map_soul_update(r: &Row) -> rusqlite::Result<BotSoulUpdate> {
    Ok(BotSoulUpdate {
        message_id: r.get("message_id")?,
        bot_id: r.get("bot_id")?,
        prev_role: r.get("prev_role")?,
        prev_instructions: r.get("prev_instructions")?,
        next_role: r.get("next_role")?,
        next_instructions: r.get("next_instructions")?,
        created_at: r.get("created_at")?,
    })
}

/// La tarea hija de una sala que acaba preguntando se cierra conservando el motivo `question`.
const DELEGATIONS: &str = "SELECT *, EXISTS(SELECT 1 FROM bot_tasks t WHERE t.id=child_task_id AND t.state='done' AND t.wait_reason='question') AS asked_user FROM bot_delegations";

fn map_delegation(r: &Row) -> rusqlite::Result<BotDelegation> {
    Ok(BotDelegation {
        id: r.get("id")?,
        from_bot_id: r.get("from_bot_id")?,
        to_bot_id: r.get("to_bot_id")?,
        parent_task_id: r.get("parent_task_id")?,
        child_task_id: r.get("child_task_id")?,
        room_id: r.get("room_id")?,
        depth: r.get("depth")?,
        brief: r.get("brief")?,
        attachments: serde_json::from_value(super::json_col(r, "attachments_json")?).unwrap_or_default(),
        copied_files: serde_json::from_value(super::json_col(r, "copied_files_json")?).unwrap_or_default(),
        return_to_me: r.get::<_, i64>("return_to_me")? != 0,
        source_message_id: r.get("source_message_id")?,
        origin_chain: serde_json::from_value(super::json_col(r, "origin_chain_json")?).unwrap_or_default(),
        status: r.get("status")?,
        result_summary: r.get("result_summary")?,
        result_artifacts: serde_json::from_value(super::json_col(r, "result_artifacts_json")?).unwrap_or_default(),
        answer: r.get("answer")?,
        asked_user: r.get("asked_user")?,
        created_at: r.get("created_at")?,
        finished_at: r.get("finished_at")?,
    })
}

fn map_room_message(r: &Row) -> rusqlite::Result<BotRoomMessage> {
    Ok(BotRoomMessage {
        id: r.get("id")?,
        room_id: r.get("room_id")?,
        sender_kind: r.get("sender_kind")?,
        bot_id: r.get("bot_id")?,
        task_id: r.get("task_id")?,
        content: r.get("content")?,
        mentions: serde_json::from_value(super::json_col(r, "mentions_json")?).unwrap_or_default(),
        artifacts: serde_json::from_value(super::json_col(r, "artifacts_json")?).unwrap_or_default(),
        created_at: r.get("created_at")?,
    })
}

fn map_team_run(r: &Row) -> rusqlite::Result<BotRoomTeamRun> {
    Ok(BotRoomTeamRun {
        id: r.get("id")?,
        room_id: r.get("room_id")?,
        prompt: r.get("prompt")?,
        attachments: serde_json::from_value(super::json_col(r, "attachments_json")?).unwrap_or_default(),
        current_bot_id: r.get("current_bot_id")?,
        previous_bot_id: r.get("previous_bot_id")?,
        current_instruction: r.get("current_instruction")?,
        handoff_count: r.get("handoff_count")?,
        max_handoffs: r.get("max_handoffs")?,
        bot_attempts: serde_json::from_value(super::json_col(r, "bot_attempts_json")?).unwrap_or_default(),
        turns: serde_json::from_value(super::json_col(r, "turns_json")?).unwrap_or_default(),
        state: r.get("state")?,
        pause_reason: r.get("pause_reason")?,
        pause_detail: r.get("pause_detail")?,
        error: r.get("error")?,
        active_task_id: r.get("active_task_id")?,
        run_dir: r.get("run_dir")?,
        created_at: r.get("created_at")?,
        finished_at: r.get("finished_at")?,
    })
}

fn parse_leader_json(raw: Option<String>) -> (Option<BotModel>, Option<Value>, Option<String>) {
    let Some(raw) = raw else { return (None, None, None) };
    let Ok(val) = serde_json::from_str::<Value>(&raw) else { return (None, None, None) };
    let model = val
        .get("agent")
        .and_then(Value::as_str)
        .zip(val.get("model").and_then(Value::as_str))
        .filter(|(_, m)| !m.trim().is_empty())
        .map(|(agent, model)| BotModel {
            agent: agent.to_owned(),
            model: model.to_owned(),
            effort: val.get("effort").and_then(Value::as_str).map(str::to_owned),
            account_id: val.get("accountId").and_then(Value::as_str).map(str::to_owned),
        });
    let appearance = val.get("appearance").filter(|v| v.is_object()).cloned();
    let name = val
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    (model, appearance, name)
}

fn latest_visible_leader_message(c: &Connection, room_id: &str) -> rusqlite::Result<Option<BotRoomMessageSummary>> {
    let mut stmt = c.prepare_cached(
        "SELECT m.content, COALESCE(m.completed_at, m.created_at) AS at
         FROM bot_team_drafts d
         JOIN messages m ON m.conversation_id = d.conversation_id
         WHERE d.id = ?1 AND m.role = 'assistant' AND m.status = 'done'
         ORDER BY m.seq DESC
         LIMIT 30",
    )?;
    let rows = stmt
        .query_map([room_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    for (raw, at) in rows {
        let decision = crate::bots::leader::decision(&raw);
        if matches!(decision, crate::bots::leader::LeaderDecision::Dispatch { .. }) {
            continue;
        }
        let visible = crate::bots::leader::visible(&raw);
        let text = visible.trim();
        let preview = if !text.is_empty() {
            text.to_owned()
        } else if decision == crate::bots::leader::LeaderDecision::ProposeTeam {
            "Propuesta de equipo".to_owned()
        } else {
            continue;
        };
        return Ok(Some(BotRoomMessageSummary {
            sender_kind: "leader".to_owned(),
            bot_id: Some(crate::bots::leader::LEADER.to_owned()),
            content: preview,
            created_at: at,
        }));
    }
    Ok(None)
}

#[allow(clippy::too_many_arguments)]
fn complete_room(
    c: &Connection,
    id: String,
    name: String,
    description: String,
    mode: String,
    leader_json: Option<String>,
    dynamics: String,
    max_handoffs: i64,
    created_at: i64,
    updated_at: i64,
) -> rusqlite::Result<BotRoom> {
    let members = c
        .prepare_cached("SELECT bot_id,role='support',blind<>0 FROM bot_room_members WHERE room_id=?1 ORDER BY added_at, rowid")?
        .query_map([&id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, bool>(1)?, r.get::<_, bool>(2)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let support_ids: Vec<String> = members.iter().filter(|(_, support, _)| *support).map(|(id, _, _)| id.clone()).collect();
    let blind_ids: Vec<String> = members.iter().filter(|(_, _, blind)| *blind).map(|(id, _, _)| id.clone()).collect();
    let member_ids: Vec<String> = members.into_iter().map(|(id, _, _)| id).collect();
    let folders = c
        .prepare_cached("SELECT path,access FROM bot_room_folders WHERE room_id=?1 ORDER BY rowid")?
        .query_map([&id], |r| Ok(BotFolder { path: r.get(0)?, access: r.get(1)? }))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let room_msg = c
        .prepare_cached("SELECT sender_kind,bot_id,content,created_at FROM bot_room_messages WHERE room_id=?1 ORDER BY created_at DESC, rowid DESC LIMIT 1")?
        .query_row([&id], |r| {
            Ok(BotRoomMessageSummary {
                sender_kind: r.get(0)?,
                bot_id: r.get(1)?,
                content: r.get(2)?,
                created_at: r.get(3)?,
            })
        })
        .optional()?;
    let leader_msg = latest_visible_leader_message(c, &id)?;
    let last_message = match (room_msg, leader_msg) {
        (Some(r), Some(l)) => if l.created_at >= r.created_at { Some(l) } else { Some(r) },
        (r, l) => r.or(l),
    };
    let (leader, leader_appearance, leader_name) = parse_leader_json(leader_json);
    Ok(BotRoom {
        id,
        name,
        description,
        mode: if mode == "team" { "team".to_owned() } else { "free".to_owned() },
        leader,
        leader_appearance,
        leader_name,
        dynamics,
        max_handoffs: max_handoffs.clamp(MIN_MAX_HANDOFFS, MAX_MAX_HANDOFFS),
        folders,
        member_ids,
        support_ids,
        blind_ids,
        created_at,
        updated_at,
        last_message,
    })
}

fn complete(c: &Connection, mut bot: Bot) -> rusqlite::Result<Bot> {
    bot.models = c
        .prepare_cached("SELECT agent,model,effort,account_id FROM bot_models WHERE bot_id=?1 ORDER BY position")?
        .query_map([&bot.id], |r| Ok(BotModel { agent: r.get(0)?, model: r.get(1)?, effort: r.get(2)?, account_id: r.get(3)? }))?
        .collect::<rusqlite::Result<_>>()?;
    bot.folders = c
        .prepare_cached("SELECT path,access FROM bot_folders WHERE bot_id=?1 ORDER BY rowid")?
        .query_map([&bot.id], |r| Ok(BotFolder { path: r.get(0)?, access: r.get(1)? }))?
        .collect::<rusqlite::Result<_>>()?;
    let (can_delegate, delegation_mode) = c
        .prepare_cached("SELECT can_delegate,delegation_mode FROM bot_delegation_settings WHERE bot_id=?1")?
        .query_row([&bot.id], |r| Ok((r.get::<_, i64>(0)? != 0, r.get::<_, String>(1)?)))
        .optional()?
        .unwrap_or_else(|| (true, "confirm".to_owned()));
    bot.capabilities = c
        .prepare_cached("SELECT files,git,commands,auto_memory FROM bot_capabilities WHERE bot_id=?1")?
        .query_row([&bot.id], |r| {
            Ok(BotCapabilities {
                files: r.get::<_, i64>(0)? != 0,
                git: r.get::<_, i64>(1)? != 0,
                commands: r.get::<_, i64>(2)? != 0,
                auto_memory: r.get::<_, i64>(3)? != 0,
                can_delegate,
                delegation_mode: delegation_mode.clone(),
            })
        })
        .optional()?
        .unwrap_or_else(|| BotCapabilities {
            can_delegate,
            delegation_mode,
            ..BotCapabilities::default()
        });
    Ok(bot)
}

fn write_parts(c: &Connection, id: &str, input: &BotInput) -> rusqlite::Result<()> {
    c.execute("DELETE FROM bot_models WHERE bot_id=?1", [id])?;
    for (position, m) in input.models.iter().enumerate() {
        c.execute(
            "INSERT INTO bot_models(bot_id,position,agent,model,effort,account_id) VALUES(?1,?2,?3,?4,?5,?6)",
            params![id, position as i64, m.agent, m.model, m.effort, m.account_id],
        )?;
    }
    c.execute("DELETE FROM bot_folders WHERE bot_id=?1", [id])?;
    for f in &input.folders {
        c.execute("INSERT INTO bot_folders(bot_id,path,access,created_at) VALUES(?1,?2,?3,?4)", params![id, f.path, f.access, now_ms()])?;
    }
    let now = now_ms();
    c.execute(
        "INSERT INTO bot_capabilities(bot_id,files,git,commands,auto_memory,updated_at) VALUES(?1,?2,?3,?4,?5,?6)
         ON CONFLICT(bot_id) DO UPDATE SET files=excluded.files,git=excluded.git,commands=excluded.commands,auto_memory=excluded.auto_memory,updated_at=excluded.updated_at",
        params![
            id,
            input.capabilities.files as i64,
            input.capabilities.git as i64,
            input.capabilities.commands as i64,
            input.capabilities.auto_memory as i64,
            now
        ],
    )?;
    let mode = if input.capabilities.delegation_mode == "auto" { "auto" } else { "confirm" };
    c.execute(
        "INSERT INTO bot_delegation_settings(bot_id,can_delegate,delegation_mode,updated_at) VALUES(?1,?2,?3,?4)
         ON CONFLICT(bot_id) DO UPDATE SET can_delegate=excluded.can_delegate,delegation_mode=excluded.delegation_mode,updated_at=excluded.updated_at",
        params![id, input.capabilities.can_delegate as i64, mode, now],
    )?;
    Ok(())
}

/// Bot nuevo y su proyecto oculto.
fn insert_bot(c: &Connection, id: &str, work: &str, input: &BotInput, now: i64) -> rusqlite::Result<()> {
    let project = new_id();
    c.execute(
        "INSERT INTO projects(id,name,path,created_at,updated_at) VALUES(?1,?2,?3,?4,?4)",
        params![project, input.name, work, now],
    )?;
    c.execute(
        "INSERT INTO bots(id,project_id,name,role,instructions,avatar,permission_level,max_turns_per_task,max_turns_per_day,
           max_task_minutes,quota_stop_percent,fallback_mode,position,created_at,updated_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,(SELECT COALESCE(MAX(position),0)+1 FROM bots),?13,?13)",
        params![id, project, input.name, input.role, input.instructions, input.avatar.to_string(), input.permission_level,
            input.limits.max_turns_per_task, input.limits.max_turns_per_day, input.limits.max_task_minutes,
            input.limits.quota_stop_percent, input.fallback_mode, now],
    )?;
    write_parts(c, id, input)
}

fn write_soul(c: &Connection, id: &str, role: &str, instructions: &str) -> rusqlite::Result<usize> {
    c.execute(
        "UPDATE bots SET role=?2,instructions=?3,profile_revision=profile_revision+1,updated_at=?4 WHERE id=?1",
        params![id, role, instructions, now_ms()],
    )
}

fn room_mode(input: &BotRoomConfigInput) -> &'static str {
    if input.mode == "team" { "team" } else { "free" }
}

fn leader_json(input: &BotRoomConfigInput) -> Option<String> {
    let mut map = serde_json::Map::new();
    if let Some(m) = input.leader.as_ref().filter(|m| !m.model.trim().is_empty()) {
        map.insert("agent".into(), json!(m.agent));
        map.insert("model".into(), json!(m.model));
        if let Some(effort) = &m.effort {
            map.insert("effort".into(), json!(effort));
        }
        if let Some(account_id) = &m.account_id {
            map.insert("accountId".into(), json!(account_id));
        }
    }
    if let Some(appearance) = input.leader_appearance.as_ref().filter(|v| v.is_object()) {
        map.insert("appearance".into(), appearance.clone());
    }
    if let Some(name) = input.leader_name.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        map.insert("name".into(), json!(name));
    }
    if map.is_empty() {
        None
    } else {
        Some(Value::Object(map).to_string())
    }
}

fn insert_room(c: &Connection, id: &str, input: &BotRoomConfigInput) -> Result<()> {
    let now = now_ms();
    let max_handoffs = input.max_handoffs.clamp(MIN_MAX_HANDOFFS, MAX_MAX_HANDOFFS);
    c.execute(
        "INSERT INTO bot_rooms(id,name,description,mode,leader_json,dynamics,max_handoffs,created_at,updated_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?8)",
        params![id, input.name, input.description, room_mode(input), leader_json(input), input.dynamics, max_handoffs, now],
    )?;
    Ok(write_room_parts(c, id, input, now)?)
}

fn update_room(c: &Connection, id: &str, input: &BotRoomConfigInput) -> Result<()> {
    let now = now_ms();
    let max_handoffs = input.max_handoffs.clamp(MIN_MAX_HANDOFFS, MAX_MAX_HANDOFFS);
    let changed = c.execute(
        "UPDATE bot_rooms SET name=?2,description=?3,mode=?4,leader_json=?5,dynamics=?6,max_handoffs=?7,updated_at=?8 WHERE id=?1",
        params![id, input.name, input.description, room_mode(input), leader_json(input), input.dynamics, max_handoffs, now],
    )?;
    anyhow::ensure!(changed == 1, "La sala ya no existe.");
    Ok(write_room_parts(c, id, input, now)?)
}

/// Miembros, con su rol y aislamiento sin sesgo, y carpetas de una sala.
fn write_room_parts(c: &Connection, room_id: &str, input: &BotRoomConfigInput, now: i64) -> rusqlite::Result<()> {
    c.execute("DELETE FROM bot_room_members WHERE room_id=?1", [room_id])?;
    for (idx, bot_id) in input.member_ids.iter().enumerate() {
        let role = if input.support_ids.contains(bot_id) { "support" } else { "principal" };
        let blind = input.blind_ids.contains(bot_id) as i64;
        c.execute(
            "INSERT INTO bot_room_members(room_id,bot_id,added_at,role,blind) VALUES(?1,?2,?3,?4,?5)",
            params![room_id, bot_id, now + idx as i64, role, blind],
        )?;
    }
    c.execute("DELETE FROM bot_room_folders WHERE room_id=?1", [room_id])?;
    for folder in &input.folders {
        c.execute(
            "INSERT INTO bot_room_folders(room_id,path,access,created_at) VALUES(?1,?2,?3,?4)",
            params![room_id, folder.path, folder.access, now],
        )?;
    }
    Ok(())
}

impl Db {
    /// Crea el bot y su proyecto oculto. La conversación nace con el primer mensaje o recuerdo.
    pub fn create_bot(&self, id: &str, work: &str, input: &BotInput) -> Result<Bot> {
        {
            let mut c = self.conn.lock();
            let tx = c.transaction()?;
            insert_bot(&tx, id, work, input, now_ms())?;
            tx.commit()?;
        }
        self.get_bot(id)
    }

    /// La revisión del perfil solo sube si cambia lo que el agente recibe.
    pub fn update_bot(&self, id: &str, input: &BotInput) -> Result<Bot> {
        let old = self.get_bot(id)?;
        let told = old.name != input.name || old.role != input.role || old.instructions != input.instructions
            || old.permission_level != input.permission_level || old.folders != input.folders
            || old.capabilities != input.capabilities;
        {
            let mut c = self.conn.lock();
            let tx = c.transaction()?;
            tx.execute(
                "UPDATE bots SET name=?2,role=?3,instructions=?4,avatar=?5,permission_level=?6,max_turns_per_task=?7,max_turns_per_day=?8,
                   max_task_minutes=?9,quota_stop_percent=?10,fallback_mode=?11,profile_revision=profile_revision+?12,updated_at=?13 WHERE id=?1",
                params![id, input.name, input.role, input.instructions, input.avatar.to_string(), input.permission_level,
                    input.limits.max_turns_per_task, input.limits.max_turns_per_day, input.limits.max_task_minutes,
                    input.limits.quota_stop_percent, input.fallback_mode, told as i64, now_ms()],
            )?;
            write_parts(&tx, id, input)?;
            tx.execute("UPDATE projects SET name=?2 WHERE id=?1", params![old.project_id, input.name])?;
            // Una tarea a medias con un respaldo que ya no existe vuelve al modelo principal.
            tx.execute("UPDATE bot_tasks SET model_position=0 WHERE bot_id=?1 AND model_position>=?2", params![id, input.models.len() as i64])?;
            tx.commit()?;
        }
        self.get_bot(id)
    }

    pub fn get_bot(&self, id: &str) -> Result<Bot> {
        let c = self.conn.lock();
        let bot = c.query_row("SELECT * FROM bots WHERE id=?1", [id], map_bot).optional()?.ok_or_else(|| anyhow!("El bot ya no existe."))?;
        Ok(complete(&c, bot)?)
    }

    pub fn bot_of_conversation(&self, conversation_id: &str) -> Result<Option<Bot>> {
        let c = self.conn.lock();
        match c
            .query_row(
                "SELECT b.* FROM bots b JOIN conversations c ON c.project_id=b.project_id WHERE c.id=?1",
                [conversation_id],
                map_bot,
            )
            .optional()?
        {
            Some(bot) => Ok(Some(complete(&c, bot)?)),
            None => Ok(None),
        }
    }

    pub fn list_bots(&self) -> Result<Vec<Bot>> {
        let c = self.conn.lock();
        let bots = c.prepare("SELECT * FROM bots ORDER BY position")?.query_map([], map_bot)?.collect::<rusqlite::Result<Vec<_>>>()?;
        bots.into_iter().map(|b| Ok(complete(&c, b)?)).collect()
    }

    /// Proyectos y conversaciones que el Chat no debe mostrar nunca.
    pub fn hidden_bot_ids(&self) -> Result<(HashSet<String>, HashSet<String>)> {
        let c = self.conn.lock();
        let read = |sql: &str| -> rusqlite::Result<HashSet<String>> { c.prepare(sql)?.query_map([], |r| r.get(0))?.collect() };
        Ok((read("SELECT project_id FROM hidden_projects")?, read("SELECT c.id FROM conversations c JOIN hidden_projects h ON h.project_id=c.project_id")?))
    }

    /// Conversación permanente del bot; se crea aquí la primera vez.
    pub fn ensure_bot_conversation(&self, bot: &Bot) -> Result<String> {
        if let Some(id) = &bot.conversation_id {
            return Ok(id.clone());
        }
        let id = new_id();
        self.create_conversation_in(&id, &bot.project_id, Some(&bot.name), None)?;
        // La memoria de un bot no depende del ajuste global de contexto compartido del Chat.
        self.set_context_prefs(&id, &json!({ "mode": "auto" }))?;
        self.conn.lock().execute("UPDATE bots SET conversation_id=?2 WHERE id=?1", params![bot.id, id])?;
        Ok(id)
    }

    /// Conversación aislada del bot dentro de una sala: nunca se mezcla con su chat 1-a-1.
    pub fn ensure_bot_room_conversation(&self, room_id: &str, bot: &Bot) -> Result<String> {
        if let Some(id) = self
            .conn
            .lock()
            .query_row(
                "SELECT conversation_id FROM bot_room_conversations WHERE room_id=?1 AND bot_id=?2",
                params![room_id, bot.id],
                |r| r.get::<_, String>(0),
            )
            .optional()?
        {
            return Ok(id);
        }
        let id = new_id();
        self.create_conversation_in(&id, &bot.project_id, Some(&format!("Sala · {}", bot.name)), None)?;
        self.set_context_prefs(&id, &json!({ "mode": "off" }))?;
        self.conn.lock().execute(
            "INSERT INTO bot_room_conversations(room_id,bot_id,conversation_id) VALUES(?1,?2,?3)",
            params![room_id, bot.id, id],
        )?;
        Ok(id)
    }

    pub fn bot_room_conversation_ids(&self, bot_id: &str) -> Result<Vec<String>> {
        let c = self.conn.lock();
        let rows = c
            .prepare("SELECT conversation_id FROM bot_room_conversations WHERE bot_id=?1")?
            .query_map([bot_id], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(rows)
    }

    pub fn room_of_conversation(&self, conversation_id: &str) -> Result<Option<String>> {
        Ok(self
            .conn
            .lock()
            .query_row(
                "SELECT room_id FROM bot_room_conversations WHERE conversation_id=?1",
                [conversation_id],
                |r| r.get(0),
            )
            .optional()?)
    }

    /// Olvida las sesiones nativas de proveedor en una conversación (p. ej. al iniciar un turno
    /// aislado en modo Equipo para garantizar aislamiento anti-sesgo).
    pub fn clear_conversation_sessions(&self, conversation_id: &str, bot_id: &str) -> Result<()> {
        let mut c = self.conn.lock();
        let tx = c.transaction()?;
        tx.execute("DELETE FROM provider_sessions WHERE conversation_id=?1", [conversation_id])?;
        tx.execute("DELETE FROM bot_profile_deliveries WHERE bot_id=?1", [bot_id])?;
        tx.commit()?;
        Ok(())
    }

    /// Actualiza el SOUL (especialidad e instrucciones) tras el onboarding o un ajuste conversacional.
    /// No toca permisos, modelos, carpetas ni límites.
    pub fn update_bot_soul(&self, id: &str, role: Option<&str>, instructions: Option<&str>) -> Result<bool> {
        let old = self.get_bot(id)?;
        let next_role = role.unwrap_or(&old.role);
        let next_instructions = instructions.unwrap_or(&old.instructions);
        if next_role == old.role && next_instructions == old.instructions {
            return Ok(false);
        }
        write_soul(&self.conn.lock(), id, next_role, next_instructions)?;
        Ok(true)
    }

    /// «Empezar de cero»: el historial visible y la memoria siguen; el agente deja de recibir lo anterior.
    pub fn reset_bot_context(&self, bot: &Bot) -> Result<()> {
        let Some(conversation) = &bot.conversation_id else { return Ok(()) };
        let mut c = self.conn.lock();
        let tx = c.transaction()?;
        tx.execute("DELETE FROM provider_sessions WHERE conversation_id=?1", [conversation])?;
        tx.execute("DELETE FROM bot_profile_deliveries WHERE bot_id=?1", [&bot.id])?;
        tx.execute(
            "UPDATE bots SET context_from_seq=(SELECT COALESCE(MAX(seq),0) FROM messages WHERE conversation_id=?2) WHERE id=?1",
            params![bot.id, conversation],
        )?;
        tx.commit()?;
        Ok(())
    }

    // ---------- Tareas ----------

    pub fn add_bot_task(&self, bot_id: &str, prompt: &str, attachments: &[String]) -> Result<BotTask> {
        self.add_bot_task_with_source(bot_id, "user", prompt, attachments)
    }

    pub fn add_bot_task_with_source(&self, bot_id: &str, source: &str, prompt: &str, attachments: &[String]) -> Result<BotTask> {
        let id = new_id();
        self.conn.lock().execute(
            "INSERT INTO bot_tasks(id,bot_id,source,prompt,attachments,position,created_at)
             VALUES(?1,?2,?3,?4,?5,(SELECT COALESCE(MAX(position),0)+1 FROM bot_tasks WHERE bot_id=?2),?6)",
            params![id, bot_id, source, prompt, json!(attachments).to_string(), now_ms()],
        )?;
        self.get_bot_task(&id)
    }

    /// Comprueba si ya existe una tarea pendiente/activa con ese origen (p. ej. una rutina).
    pub fn has_pending_bot_task_source(&self, bot_id: &str, source: &str) -> Result<bool> {
        Ok(self.conn.lock().query_row(
            "SELECT EXISTS(SELECT 1 FROM bot_tasks WHERE bot_id=?1 AND source=?2 AND state IN ('queued','running','waiting','review'))",
            params![bot_id, source], |r| r.get(0),
        )?)
    }

    pub fn get_bot_task(&self, id: &str) -> Result<BotTask> {
        self.conn.lock().query_row("SELECT * FROM bot_tasks WHERE id=?1", [id], map_task).optional()?
            .ok_or_else(|| anyhow!("La tarea ya no existe."))
    }

    /// Tarea en curso, esperando o en revisión. Como mucho una por bot (índice único).
    pub fn active_bot_task(&self, bot_id: &str) -> Result<Option<BotTask>> {
        Ok(self.conn.lock().query_row(&format!("SELECT * FROM bot_tasks WHERE bot_id=?1 AND state IN {ACTIVE}"), [bot_id], map_task).optional()?)
    }

    pub fn next_bot_task(&self, bot_id: &str) -> Result<Option<BotTask>> {
        Ok(self.conn.lock().query_row(
            "SELECT * FROM bot_tasks WHERE bot_id=?1 AND state='queued' ORDER BY position LIMIT 1", [bot_id], map_task,
        ).optional()?)
    }

    /// Todas las pendientes y las últimas terminadas, de la más antigua a la más reciente.
    pub fn list_bot_tasks(&self, bot_id: &str, finished: i64) -> Result<Vec<BotTask>> {
        let c = self.conn.lock();
        let rows = c.prepare(
            "SELECT * FROM bot_tasks WHERE bot_id=?1 AND (state NOT IN ('done','failed','cancelled') OR id IN (
               SELECT id FROM bot_tasks WHERE bot_id=?1 AND state IN ('done','failed','cancelled') ORDER BY position DESC LIMIT ?2))
             ORDER BY position",
        )?.query_map(params![bot_id, finished], map_task)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Empieza una tarea encolada. `false` si otra llamada se adelantó o ya no está en cola.
    pub fn begin_bot_task(&self, task: &BotTask) -> Result<bool> {
        Ok(self.conn.lock().execute(
            "UPDATE bot_tasks SET state='running',started_at=?3,revision=revision+1 WHERE id=?1 AND revision=?2 AND state='queued'",
            params![task.id, task.revision, now_ms()],
        )? == 1)
    }

    /// Cambia el estado de una tarea sin terminar. Comparar la revisión evita pisar otra decisión.
    pub fn change_bot_task(&self, task: &BotTask, change: &TaskChange) -> Result<bool> {
        let ended = matches!(change.state, "done" | "failed" | "cancelled");
        Ok(self.conn.lock().execute(
            "UPDATE bot_tasks SET state=?3,wait_reason=?4,resume_at=?5,summary=COALESCE(?6,summary),error=?7,finished_at=?8,revision=revision+1
             WHERE id=?1 AND revision=?2 AND state NOT IN ('done','failed','cancelled')",
            params![task.id, task.revision, change.state, change.wait_reason, change.resume_at, change.summary, change.error, ended.then(now_ms)],
        )? == 1)
    }

    /// Vuelve a dejar para revisar una tarea recién terminada cuya respuesta no se pudo entregar.
    pub fn reopen_bot_task_for_review(&self, id: &str, error: &str) -> Result<()> {
        self.conn.lock().execute(
            "UPDATE bot_tasks SET state='review',wait_reason=NULL,error=?2,finished_at=NULL,revision=revision+1 WHERE id=?1 AND state='done'",
            [id, error],
        )?;
        Ok(())
    }

    /// Espera de un permiso o una pregunta dentro de un turno vivo (`None`: ya no espera).
    pub fn mark_bot_task_waiting(&self, bot_id: &str, reason: Option<&str>) -> Result<()> {
        let c = self.conn.lock();
        match reason {
            Some(reason) => c.execute(
                "UPDATE bot_tasks SET state='waiting',wait_reason=?2,revision=revision+1 WHERE bot_id=?1 AND state='running'",
                params![bot_id, reason],
            )?,
            None => c.execute(
                "UPDATE bot_tasks SET state='running',wait_reason=NULL,revision=revision+1
                 WHERE bot_id=?1 AND state='waiting' AND wait_reason IN ('permission','question')
                   AND EXISTS(SELECT 1 FROM bot_runs r WHERE r.task_id=bot_tasks.id AND r.finished_at IS NULL)", [bot_id],
            )?,
        };
        Ok(())
    }

    /// «Continuar»: otro tramo de turnos y minutos para esta tarea, sin cambiar los límites del bot.
    pub fn grant_bot_task(&self, id: &str) -> Result<()> {
        self.conn.lock().execute(
            "UPDATE bot_tasks SET grants=grants+1,grant_turn=(SELECT COALESCE(MAX(turn),0) FROM bot_runs WHERE task_id=?1),revision=revision+1 WHERE id=?1",
            [id],
        )?;
        Ok(())
    }

    pub fn set_bot_task_model(&self, id: &str, position: i64) -> Result<()> {
        self.conn.lock().execute("UPDATE bot_tasks SET model_position=?2,revision=revision+1 WHERE id=?1", params![id, position])?;
        Ok(())
    }

    // ---------- Turnos ----------

    pub fn open_bot_run(&self, task: &BotTask, message_id: &str, reason: &str, model: &BotModel) -> Result<()> {
        self.conn.lock().execute(
            "INSERT INTO bot_runs(id,task_id,bot_id,message_id,turn,reason,agent,model,started_at)
             VALUES(?1,?2,?3,?4,(SELECT COALESCE(MAX(turn),0)+1 FROM bot_runs WHERE task_id=?2),?5,?6,?7,?8)",
            params![new_id(), task.id, task.bot_id, message_id, reason, model.agent, model.model, now_ms()],
        )?;
        Ok(())
    }

    /// Cierra el turno de un mensaje. `None` si ya estaba cerrado.
    pub fn close_bot_run(&self, message_id: &str, close: &RunClose) -> Result<Option<BotRun>> {
        let c = self.conn.lock();
        let changed = c.execute(
            "UPDATE bot_runs SET outcome=?2,failure=?3,had_effects=?4,auto_denied=?5,waited_ms=?6,finished_at=?7
             WHERE message_id=?1 AND finished_at IS NULL",
            params![message_id, close.outcome, close.failure, close.had_effects, close.auto_denied, close.waited_ms, now_ms()],
        )?;
        if changed == 0 {
            return Ok(None);
        }
        Ok(c.query_row("SELECT * FROM bot_runs WHERE message_id=?1", [message_id], map_run).optional()?)
    }

    /// Tarea a la que pertenece el turno de un mensaje.
    pub fn bot_task_of_message(&self, message_id: &str) -> Result<Option<BotTask>> {
        Ok(self.conn.lock().query_row(
            "SELECT t.* FROM bot_tasks t JOIN bot_runs r ON r.task_id=t.id WHERE r.message_id=?1", [message_id], map_task,
        ).optional()?)
    }

    pub fn list_bot_runs(&self, task_id: &str) -> Result<Vec<BotRun>> {
        let c = self.conn.lock();
        let rows = c.prepare("SELECT * FROM bot_runs WHERE task_id=?1 ORDER BY turn")?
            .query_map([task_id], map_run)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Últimos turnos hechos en una sala, del más antiguo al más reciente: tarea, bot, mensaje y elementos.
    pub fn room_turns(&self, room_id: &str, limit: i64) -> Result<Vec<(String, String, String, Value)>> {
        let c = self.conn.lock();
        let mut rows = c.prepare(
            "SELECT r.task_id,r.bot_id,m.id,m.items FROM bot_room_conversations rc
               JOIN messages m ON m.conversation_id=rc.conversation_id
               JOIN bot_runs r ON r.message_id=m.id
             WHERE rc.room_id=?1 ORDER BY r.started_at DESC, r.rowid DESC LIMIT ?2",
        )?.query_map(params![room_id, limit], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, super::json_col(r, "items")?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.reverse();
        Ok(rows)
    }

    /// Turnos del bot desde un momento dado, para situar cada mensaje en su tarea.
    pub fn bot_runs_since(&self, bot_id: &str, since: i64) -> Result<Vec<BotRun>> {
        let c = self.conn.lock();
        let rows = c.prepare("SELECT * FROM bot_runs WHERE bot_id=?1 AND started_at>=?2 ORDER BY started_at,turn")?
            .query_map(params![bot_id, since], map_run)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    /// Turnos iniciados hoy (hora local del equipo).
    pub fn bot_turns_today(&self, bot_id: &str) -> Result<i64> {
        Ok(self.conn.lock().query_row(
            "SELECT COUNT(*) FROM bot_runs WHERE bot_id=?1
               AND started_at >= CAST(strftime('%s','now','localtime','start of day','utc') AS INTEGER)*1000",
            [bot_id], |r| r.get(0),
        )?)
    }

    /// Bots ocupando un turno ahora mismo. Los que esperan al usuario o a un compañero no cuentan.
    pub fn busy_bots(&self) -> Result<i64> {
        Ok(self.conn.lock().query_row(
            "SELECT COUNT(*) FROM bot_tasks t WHERE state='running' AND NOT EXISTS(
               SELECT 1 FROM bot_delegations d WHERE d.parent_task_id=t.id AND d.status='running' AND d.room_id IS NOT NULL)",
            [], |r| r.get(0),
        )?)
    }

    /// Al abrir Duovra nada continúa solo: lo que estaba a medias queda para revisar. Se aplica entero o no se
    /// aplica: un cierre a mitad de la recuperación dejaría tareas y encargos que no concuerdan.
    pub(super) fn recover_bots(&self) -> Result<()> {
        let mut conn = self.conn.lock();
        let c = conn.transaction()?;
        c.execute(
            "UPDATE bot_tasks SET state='review',wait_reason=NULL,resume_at=NULL,revision=revision+1,
               error='Duovra se cerró durante esta tarea. Revisa lo que hizo antes de continuar.'
             WHERE state='running' OR (state='waiting' AND (wait_reason='retry' OR EXISTS(
               SELECT 1 FROM bot_runs r WHERE r.task_id=bot_tasks.id AND r.finished_at IS NULL)))", [],
        )?;
        c.execute("UPDATE bot_runs SET outcome='interrupted',had_effects=1,finished_at=?1 WHERE finished_at IS NULL", [now_ms()])?;
        // Quien preguntó a un compañero en una sala ya no lo espera: al reintentar su tarea decidirá si vuelve a pedir ayuda.
        c.execute(
            "UPDATE bot_tasks SET state='cancelled',error=NULL,finished_at=?1,revision=revision+1
             WHERE state IN ('queued','review') AND id IN (
               SELECT d.child_task_id FROM bot_delegations d JOIN bot_tasks p ON p.id=d.parent_task_id
               WHERE d.status='running' AND d.room_id IS NOT NULL AND p.state='review')", [now_ms()],
        )?;
        c.execute("UPDATE bot_delegations SET status='cancelled',finished_at=?1 WHERE status='running' AND room_id IS NOT NULL
             AND child_task_id IN (SELECT id FROM bot_tasks WHERE state='cancelled')", [now_ms()])?;
        // Restos de cuando un bot se pausaba y una pregunta dejaba la tarea en espera: ya no hay botón que los saque de ahí.
        c.execute("UPDATE bots SET state='active' WHERE state<>'active'", [])?;
        c.execute(
            "UPDATE bot_tasks SET state=CASE WHEN state='review' THEN 'cancelled' ELSE 'done' END,finished_at=?1,revision=revision+1
             WHERE error IS NULL AND (state='review' OR (state='waiting' AND wait_reason='question'))", [now_ms()],
        )?;
        c.execute("UPDATE bot_tasks SET state='review',wait_reason=NULL,revision=revision+1 WHERE state='waiting' AND wait_reason='question'", [])?;
        c.execute(
            "UPDATE bot_room_team_runs SET state='stopped',pause_reason='interrupted',finished_at=?1
             WHERE state='running' OR (state='paused' AND pause_reason='permission')",
            [now_ms()],
        )?;
        // Un turno que se quedó en la cola de un encargo ya cerrado no debe empezar solo.
        c.execute(
            "UPDATE bot_tasks SET state='cancelled',finished_at=?1,revision=revision+1
             WHERE state='queued' AND source LIKE 'room:%:team:%:turn:%' AND NOT EXISTS(
               SELECT 1 FROM bot_room_team_runs r WHERE r.state IN ('running','paused')
                 AND bot_tasks.source LIKE 'room:'||r.room_id||':team:'||r.id||':turn:%')",
            [now_ms()],
        )?;
        c.commit()?;
        Ok(())
    }

    // ---------- Perfil, hilo y memoria ----------

    pub fn bot_profile_delivered(&self, bot_id: &str, agent: &str, session_id: &str) -> Result<Option<i64>> {
        Ok(self.conn.lock().query_row(
            "SELECT revision FROM bot_profile_deliveries WHERE bot_id=?1 AND agent=?2 AND session_id=?3",
            params![bot_id, agent, session_id], |r| r.get(0),
        ).optional()?)
    }

    /// `None` olvida la entrega: tras una compactación, el perfil se vuelve a enviar.
    pub fn record_bot_profile(&self, bot_id: &str, agent: &str, session_id: &str, revision: Option<i64>) -> Result<()> {
        let c = self.conn.lock();
        match revision {
            Some(revision) => c.execute(
                "INSERT INTO bot_profile_deliveries(bot_id,agent,session_id,revision,updated_at) VALUES(?1,?2,?3,?4,?5)
                 ON CONFLICT(bot_id,agent,session_id) DO UPDATE SET revision=excluded.revision,updated_at=excluded.updated_at",
                params![bot_id, agent, session_id, revision, now_ms()],
            )?,
            None => c.execute(
                "DELETE FROM bot_profile_deliveries WHERE bot_id=?1 AND agent=?2 AND session_id=?3", params![bot_id, agent, session_id],
            )?,
        };
        Ok(())
    }

    /// Página de mensajes, del más antiguo al más reciente, anterior a `before` si se indica.
    pub fn bot_messages(&self, conversation_id: &str, before: Option<i64>, limit: i64) -> Result<Vec<super::Message>> {
        let c = self.conn.lock();
        let mut rows = c.prepare(
            "SELECT * FROM messages WHERE conversation_id=?1 AND (?2 IS NULL OR seq<?2) ORDER BY seq DESC LIMIT ?3",
        )?.query_map(params![conversation_id, before, limit], super::map_message)?.collect::<rusqlite::Result<Vec<_>>>()?;
        rows.reverse();
        Ok(rows)
    }

    /// Mensajes visibles de la conversación del Líder, excluyendo prompts internos (`<duovra...`)
    /// antes de aplicar el límite de paginación.
    pub fn leader_messages(&self, conversation_id: &str, limit: i64) -> Result<Vec<super::Message>> {
        let c = self.conn.lock();
        let mut rows = c.prepare(
            "SELECT * FROM messages
             WHERE conversation_id=?1
               AND NOT (role='user' AND ltrim(content) LIKE '<duovra%')
             ORDER BY seq DESC
             LIMIT ?2",
        )?.query_map(params![conversation_id, limit], super::map_message)?.collect::<rusqlite::Result<Vec<_>>>()?;
        rows.reverse();
        Ok(rows)
    }

    /// Mensajes reales del usuario en el contexto activo del bot (para reforzar el SOUL si sigue vacío).
    pub fn bot_user_message_count(&self, bot: &Bot) -> Result<i64> {
        let Some(conv) = bot.conversation_id.as_deref() else {
            return Ok(0);
        };
        let count: i64 = self.conn.lock().query_row(
            "SELECT COUNT(*) FROM messages WHERE conversation_id=?1 AND role='user' AND seq>?2",
            params![conv, bot.context_from_seq],
            |r| r.get(0),
        )?;
        Ok(count)
    }

    /// Retira un recuerdo de este bot, nunca de otra conversación.
    pub fn delete_bot_memory(&self, conversation_id: &str, id: &str, in_flight: bool) -> Result<()> {
        if self.get_memory(id)?.conversation_id != conversation_id {
            bail!("El recuerdo no pertenece a este bot.");
        }
        self.delete_memory_keeping(id, in_flight)
    }

    /// Desfase local actual en milisegundos respecto a UTC, calculado por SQLite.
    pub fn local_offset_ms(&self) -> i64 {
        self.conn.lock().query_row(
            "SELECT (CAST(strftime('%s','now','localtime') AS INTEGER) - CAST(strftime('%s','now') AS INTEGER)) * 1000",
            [],
            |r| r.get(0),
        ).unwrap_or(0)
    }

    // ---------- Rutinas, propuestas, artefactos y cambios de SOUL ----------

    pub fn create_bot_routine(&self, bot_id: &str, input: &BotRoutineInput, next_run_at: Option<i64>, watch_fingerprint: Option<&str>) -> Result<BotRoutine> {
        let id = new_id();
        let now = now_ms();
        self.conn.lock().execute(
            "INSERT INTO bot_routines(id,bot_id,name,prompt,kind,schedule_time,interval_minutes,watch_target,watch_fingerprint,enabled,next_run_at,created_at,updated_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?12)",
            params![id, bot_id, input.name, input.prompt, input.kind, input.schedule_time, input.interval_minutes, input.watch_target, watch_fingerprint, input.enabled as i64, next_run_at, now],
        )?;
        self.get_bot_routine(&id)
    }

    pub fn get_bot_routine(&self, id: &str) -> Result<BotRoutine> {
        self.conn.lock().query_row("SELECT * FROM bot_routines WHERE id=?1", [id], map_routine).optional()?
            .ok_or_else(|| anyhow!("La rutina ya no existe."))
    }

    pub fn list_bot_routines(&self, bot_id: &str) -> Result<Vec<BotRoutine>> {
        let c = self.conn.lock();
        let rows = c.prepare("SELECT * FROM bot_routines WHERE bot_id=?1 ORDER BY created_at")?
            .query_map([bot_id], map_routine)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn list_enabled_bot_routines(&self) -> Result<Vec<BotRoutine>> {
        let c = self.conn.lock();
        let rows = c.prepare("SELECT * FROM bot_routines WHERE enabled=1 ORDER BY created_at")?
            .query_map([], map_routine)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn update_bot_routine(&self, id: &str, input: &BotRoutineInput, next_run_at: Option<i64>, watch_fingerprint: Option<&str>) -> Result<BotRoutine> {
        let changed = self.conn.lock().execute(
            "UPDATE bot_routines SET name=?2,prompt=?3,kind=?4,schedule_time=?5,interval_minutes=?6,watch_target=?7,watch_fingerprint=COALESCE(?8,watch_fingerprint),enabled=?9,next_run_at=?10,updated_at=?11 WHERE id=?1",
            params![id, input.name, input.prompt, input.kind, input.schedule_time, input.interval_minutes, input.watch_target, watch_fingerprint, input.enabled as i64, next_run_at, now_ms()],
        )?;
        anyhow::ensure!(changed == 1, "La rutina ya no existe.");
        self.get_bot_routine(id)
    }

    pub fn set_bot_routine_enabled(&self, id: &str, enabled: bool, next_run_at: Option<i64>, watch_fingerprint: Option<&str>) -> Result<BotRoutine> {
        let changed = self.conn.lock().execute(
            "UPDATE bot_routines SET enabled=?2,next_run_at=?3,watch_fingerprint=COALESCE(?4,watch_fingerprint),updated_at=?5 WHERE id=?1",
            params![id, enabled as i64, next_run_at, watch_fingerprint, now_ms()],
        )?;
        anyhow::ensure!(changed == 1, "La rutina ya no existe.");
        self.get_bot_routine(id)
    }

    pub fn record_bot_routine_eval(
        &self,
        id: &str,
        next_run_at: Option<i64>,
        last_run_at: Option<i64>,
        watch_fingerprint: Option<&str>,
        last_status: Option<&str>,
        last_error: Option<&str>,
    ) -> Result<()> {
        self.conn.lock().execute(
            "UPDATE bot_routines SET next_run_at=?2,last_run_at=COALESCE(?3,last_run_at),watch_fingerprint=COALESCE(?4,watch_fingerprint),last_status=?5,last_error=?6,updated_at=?7 WHERE id=?1",
            params![id, next_run_at, last_run_at, watch_fingerprint, last_status, last_error, now_ms()],
        )?;
        Ok(())
    }

    pub fn delete_bot_routine(&self, id: &str) -> Result<String> {
        let routine = self.get_bot_routine(id)?;
        self.conn.lock().execute("DELETE FROM bot_routines WHERE id=?1", [id])?;
        Ok(routine.bot_id)
    }

    pub fn create_bot_routine_proposal(
        &self,
        bot_id: &str,
        message_id: &str,
        name: &str,
        prompt: &str,
        kind: &str,
        schedule_time: Option<&str>,
        interval_minutes: Option<i64>,
        watch_target: Option<&str>,
    ) -> Result<BotRoutineProposal> {
        let id = new_id();
        self.conn.lock().execute(
            "INSERT INTO bot_routine_proposals(id,bot_id,message_id,name,prompt,kind,schedule_time,interval_minutes,watch_target,status,created_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,'pending',?10)",
            params![id, bot_id, message_id, name, prompt, kind, schedule_time, interval_minutes, watch_target, now_ms()],
        )?;
        self.get_bot_routine_proposal(&id)
    }

    pub fn get_bot_routine_proposal(&self, id: &str) -> Result<BotRoutineProposal> {
        self.conn.lock().query_row("SELECT * FROM bot_routine_proposals WHERE id=?1", [id], map_proposal).optional()?
            .ok_or_else(|| anyhow!("La propuesta de rutina ya no existe."))
    }

    pub fn list_bot_routine_proposals(&self, bot_id: &str) -> Result<Vec<BotRoutineProposal>> {
        let c = self.conn.lock();
        let rows = c.prepare("SELECT * FROM bot_routine_proposals WHERE bot_id=?1 ORDER BY created_at")?
            .query_map([bot_id], map_proposal)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn mark_bot_routine_proposal(&self, id: &str, status: &str, routine_id: Option<&str>) -> Result<()> {
        self.conn.lock().execute(
            "UPDATE bot_routine_proposals SET status=?2,routine_id=?3 WHERE id=?1",
            params![id, status, routine_id],
        )?;
        Ok(())
    }

    pub fn record_bot_turn_artifacts(
        &self,
        bot_id: &str,
        task_id: &str,
        message_id: Option<&str>,
        files: &[(String, u64, i64)],
    ) -> Result<()> {
        if files.is_empty() {
            return Ok(());
        }
        let now = now_ms();
        let mut c = self.conn.lock();
        let tx = c.transaction()?;
        for (path, size, modified_at) in files {
            tx.execute(
                "DELETE FROM bot_turn_artifacts WHERE task_id=?1 AND path=?2",
                params![task_id, path],
            )?;
            tx.execute(
                "INSERT INTO bot_turn_artifacts(id,bot_id,task_id,message_id,path,size,modified_at,created_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8)",
                params![new_id(), bot_id, task_id, message_id, path, *size as i64, *modified_at, now],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_bot_turn_artifacts(&self, bot_id: &str) -> Result<Vec<BotTurnArtifact>> {
        let c = self.conn.lock();
        let rows = c.prepare("SELECT * FROM bot_turn_artifacts WHERE bot_id=?1 ORDER BY created_at DESC LIMIT 200")?
            .query_map([bot_id], map_artifact)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn list_bot_turn_artifacts_for_task(&self, task_id: &str) -> Result<Vec<BotTurnArtifact>> {
        let c = self.conn.lock();
        let rows = c.prepare("SELECT * FROM bot_turn_artifacts WHERE task_id=?1 ORDER BY created_at ASC")?
            .query_map([task_id], map_artifact)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn list_bot_soul_updates(&self, bot_id: &str) -> Result<Vec<BotSoulUpdate>> {
        let c = self.conn.lock();
        let rows = c.prepare("SELECT * FROM bot_soul_updates WHERE bot_id=?1 ORDER BY created_at DESC LIMIT 100")?
            .query_map([bot_id], map_soul_update)?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    // ---------- Delegaciones entre bots (Bloque 3) ----------

    #[allow(clippy::too_many_arguments)]
    pub fn create_bot_delegation(
        &self,
        from_bot_id: &str,
        to_bot_id: &str,
        parent_task_id: &str,
        room_id: Option<&str>,
        depth: i64,
        brief: &str,
        attachments: &[String],
        return_to_me: bool,
        source_message_id: Option<&str>,
        origin_chain: &[String],
        status: &str,
    ) -> Result<BotDelegation> {
        let id = new_id();
        let now = now_ms();
        self.conn.lock().execute(
            "INSERT INTO bot_delegations(id,from_bot_id,to_bot_id,parent_task_id,room_id,depth,brief,attachments_json,copied_files_json,return_to_me,source_message_id,origin_chain_json,status,result_artifacts_json,created_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,'[]',?9,?10,?11,?12,'[]',?13)",
            params![
                id,
                from_bot_id,
                to_bot_id,
                parent_task_id,
                room_id,
                depth,
                brief,
                json!(attachments).to_string(),
                return_to_me as i64,
                source_message_id,
                json!(origin_chain).to_string(),
                status,
                now
            ],
        )?;
        self.get_bot_delegation(&id)
    }

    pub fn get_bot_delegation(&self, id: &str) -> Result<BotDelegation> {
        self.conn
            .lock()
            .query_row(&format!("{DELEGATIONS} WHERE id=?1"), [id], map_delegation)
            .optional()?
            .ok_or_else(|| anyhow!("La delegación ya no existe."))
    }

    pub fn delegation_by_child_task(&self, child_task_id: &str) -> Result<Option<BotDelegation>> {
        Ok(self
            .conn
            .lock()
            .query_row(&format!("{DELEGATIONS} WHERE child_task_id=?1"), [child_task_id], map_delegation)
            .optional()?)
    }

    /// Ayuda que pidió una tarea a otros bots, en orden.
    pub fn delegations_of_task(&self, parent_task_id: &str) -> Result<Vec<BotDelegation>> {
        let c = self.conn.lock();
        let rows = c
            .prepare_cached(&format!("{DELEGATIONS} WHERE parent_task_id=?1 ORDER BY created_at, rowid"))?
            .query_map([parent_task_id], map_delegation)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn set_delegation_answer(&self, id: &str, answer: &str) -> Result<()> {
        self.conn.lock().execute("UPDATE bot_delegations SET answer=?2 WHERE id=?1", params![id, answer])?;
        Ok(())
    }

    /// ¿Alguna tarea de esta sala está en marcha o a punto de empezar?
    pub fn room_is_working(&self, room_id: &str) -> Result<bool> {
        Ok(self.conn.lock().query_row(
            "SELECT EXISTS(SELECT 1 FROM bot_tasks WHERE state IN ('queued','running') AND (source='room:'||?1 OR source LIKE 'room:'||?1||':%'))",
            [room_id], |r| r.get(0),
        )?)
    }

    pub fn list_bot_delegations(&self, bot_id: &str) -> Result<Vec<BotDelegation>> {
        let c = self.conn.lock();
        let rows = c
            .prepare(&format!("{DELEGATIONS} WHERE from_bot_id=?1 OR to_bot_id=?1 ORDER BY created_at DESC LIMIT 100"))?
            .query_map([bot_id], map_delegation)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn list_room_delegations(&self, room_id: &str) -> Result<Vec<BotDelegation>> {
        let c = self.conn.lock();
        let rows = c
            .prepare(&format!("{DELEGATIONS} WHERE room_id=?1 ORDER BY created_at ASC LIMIT 200"))?
            .query_map([room_id], map_delegation)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(rows)
    }

    pub fn mark_bot_delegation_running(&self, id: &str, child_task_id: &str, copied_files: &[String]) -> Result<BotDelegation> {
        self.conn.lock().execute(
            "UPDATE bot_delegations SET status='running',child_task_id=?2,copied_files_json=?3,result_summary=NULL,finished_at=NULL WHERE id=?1",
            params![id, child_task_id, json!(copied_files).to_string()],
        )?;
        self.get_bot_delegation(id)
    }

    pub fn finish_bot_delegation(
        &self,
        id: &str,
        status: &str,
        result_summary: Option<&str>,
        result_artifacts: &[BotDelegationArtifact],
    ) -> Result<BotDelegation> {
        self.conn.lock().execute(
            "UPDATE bot_delegations SET status=?2,result_summary=?3,result_artifacts_json=?4,finished_at=?5 WHERE id=?1",
            params![id, status, result_summary, json!(result_artifacts).to_string(), now_ms()],
        )?;
        self.get_bot_delegation(id)
    }

    // ---------- Salas Multi-Bot (Bloque 3) ----------

    #[cfg(test)]
    pub fn create_bot_room(&self, name: &str, member_ids: &[String]) -> Result<BotRoom> {
        self.create_bot_room_with_config(&BotRoomConfigInput {
            name: name.to_owned(),
            member_ids: member_ids.to_vec(),
            ..Default::default()
        })
    }

    pub fn create_bot_room_with_config(&self, input: &BotRoomConfigInput) -> Result<BotRoom> {
        let id = new_id();
        {
            let mut c = self.conn.lock();
            let tx = c.transaction()?;
            insert_room(&tx, &id, input)?;
            tx.commit()?;
        }
        self.get_bot_room(&id)
    }

    pub fn get_bot_room(&self, room_id: &str) -> Result<BotRoom> {
        let c = self.conn.lock();
        #[allow(clippy::type_complexity)]
        let (id, name, desc, mode, leader_json, dynamics, max_h, created_at, updated_at): (String, String, String, String, Option<String>, String, i64, i64, i64) = c
            .query_row(
                "SELECT id,name,description,mode,leader_json,dynamics,max_handoffs,created_at,updated_at FROM bot_rooms WHERE id=?1",
                [room_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?)),
            )
            .optional()?
            .ok_or_else(|| anyhow!("La sala ya no existe."))?;
        Ok(complete_room(&c, id, name, desc, mode, leader_json, dynamics, max_h, created_at, updated_at)?)
    }

    pub fn list_bot_rooms(&self) -> Result<Vec<BotRoom>> {
        let c = self.conn.lock();
        #[allow(clippy::type_complexity)]
        let rows: Vec<(String, String, String, String, Option<String>, String, i64, i64, i64)> = c
            .prepare("SELECT id,name,description,mode,leader_json,dynamics,max_handoffs,created_at,updated_at FROM bot_rooms ORDER BY updated_at DESC, created_at DESC")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?)))?
            .collect::<rusqlite::Result<_>>()?;
        rows.into_iter()
            .map(|(id, name, desc, mode, leader_json, dynamics, max_h, ca, ua)| Ok(complete_room(&c, id, name, desc, mode, leader_json, dynamics, max_h, ca, ua)?))
            .collect()
    }

    pub fn update_bot_room_config(&self, room_id: &str, input: &BotRoomConfigInput) -> Result<BotRoom> {
        {
            let mut c = self.conn.lock();
            let tx = c.transaction()?;
            update_room(&tx, room_id, input)?;
            tx.commit()?;
        }
        self.get_bot_room(room_id)
    }

    pub fn touch_bot_room(&self, room_id: &str) -> Result<()> {
        self.conn.lock().execute("UPDATE bot_rooms SET updated_at=?2 WHERE id=?1", params![room_id, now_ms()])?;
        Ok(())
    }

    // ---------- Líder de equipo (1.0.36) ----------

    pub fn team_draft(&self, id: &str) -> Result<Option<TeamDraft>> {
        Ok(self.conn.lock().query_row(
            "SELECT id,project_id,conversation_id,applied_message_id FROM bot_team_drafts WHERE id=?1 AND conversation_id IS NOT NULL", [id],
            |r| Ok(TeamDraft { id: r.get(0)?, project_id: r.get(1)?, conversation_id: r.get(2)?, applied_message_id: r.get(3)? }),
        ).optional()?)
    }

    pub fn team_draft_of_conversation(&self, conversation_id: &str) -> Result<Option<String>> {
        Ok(self.conn.lock().query_row("SELECT id FROM bot_team_drafts WHERE conversation_id=?1", [conversation_id], |r| r.get(0)).optional()?)
    }

    /// Conversación del Líder; se crea con el primer mensaje. El borrador existe antes que ella: el Chat
    /// no llega a verla ni un instante.
    pub fn ensure_team_draft(&self, id: &str, work: &str) -> Result<TeamDraft> {
        if let Some(draft) = self.team_draft(id)? {
            return Ok(draft);
        }
        let (project, conversation, now) = (new_id(), new_id(), now_ms());
        {
            let mut c = self.conn.lock();
            let tx = c.transaction()?;
            tx.execute("DELETE FROM projects WHERE id IN (SELECT project_id FROM bot_team_drafts WHERE id=?1)", [id])?;
            tx.execute("INSERT INTO projects(id,name,path,created_at,updated_at) VALUES(?1,'Líder de equipo',?2,?3,?3)", params![project, work, now])?;
            tx.execute("INSERT INTO bot_team_drafts(id,project_id,created_at) VALUES(?1,?2,?3)", params![id, project, now])?;
            tx.commit()?;
        }
        self.create_conversation_in(&conversation, &project, None, None)?;
        self.set_context_prefs(&conversation, &json!({ "mode": "auto" }))?;
        self.conn.lock().execute("UPDATE bot_team_drafts SET conversation_id=?2 WHERE id=?1", params![id, conversation])?;
        self.team_draft(id)?.ok_or_else(|| anyhow!("No se pudo abrir el Líder del equipo."))
    }

    /// Crea y ajusta los bots, guarda la sala y deja la conversación en ella. Todo o nada.
    pub fn apply_team(&self, change: &TeamChange) -> Result<BotRoom> {
        let room_id = change.room_id.map_or_else(new_id, str::to_owned);
        {
            let mut c = self.conn.lock();
            let tx = c.transaction()?;
            for (id, work, input) in change.bots {
                insert_bot(&tx, id, work, input, now_ms())?;
            }
            for (id, role, instructions) in change.souls {
                anyhow::ensure!(write_soul(&tx, id, role, instructions)? == 1, "El bot ya no existe.");
            }
            match change.room_id {
                Some(id) => update_room(&tx, id, change.room)?,
                None => insert_room(&tx, &room_id, change.room)?,
            }
            tx.execute("UPDATE bot_team_drafts SET id=?2,applied_message_id=?3 WHERE id=?1", params![change.draft_id, room_id, change.message_id])?;
            tx.commit()?;
        }
        self.get_bot_room(&room_id)
    }

    // ---------- Ejecuciones cooperativas en Sala (1.0.36) ----------

    pub fn create_room_team_run(
        &self,
        room_id: &str,
        prompt: &str,
        attachments: &[String],
        first_bot_id: &str,
        max_handoffs: i64,
    ) -> Result<BotRoomTeamRun> {
        let id = new_id();
        let now = now_ms();
        self.conn.lock().execute(
            "INSERT INTO bot_room_team_runs(id,room_id,prompt,attachments_json,current_bot_id,handoff_count,max_handoffs,bot_attempts_json,turns_json,state,created_at)
             VALUES(?1,?2,?3,?4,?5,0,?6,'{}','[]','running',?7)",
            params![id, room_id, prompt, json!(attachments).to_string(), first_bot_id, max_handoffs, now],
        )?;
        self.get_room_team_run(&id)
    }

    pub fn set_room_team_run_dir(&self, run_id: &str, run_dir: &str) -> Result<()> {
        self.conn.lock().execute(
            "UPDATE bot_room_team_runs SET run_dir=?2 WHERE id=?1",
            params![run_id, run_dir],
        )?;
        Ok(())
    }

    pub fn get_room_team_run(&self, run_id: &str) -> Result<BotRoomTeamRun> {
        self.conn
            .lock()
            .query_row("SELECT * FROM bot_room_team_runs WHERE id=?1", [run_id], map_team_run)
            .optional()?
            .ok_or_else(|| anyhow!("El encargo del equipo ya no existe."))
    }

    pub fn active_room_team_run(&self, room_id: &str) -> Result<Option<BotRoomTeamRun>> {
        Ok(self
            .conn
            .lock()
            .query_row(
                "SELECT * FROM bot_room_team_runs WHERE room_id=?1 AND state IN ('running','paused') ORDER BY created_at DESC LIMIT 1",
                [room_id],
                map_team_run,
            )
            .optional()?)
    }

    pub fn latest_room_team_run(&self, room_id: &str) -> Result<Option<BotRoomTeamRun>> {
        Ok(self
            .conn
            .lock()
            .query_row(
                "SELECT * FROM bot_room_team_runs WHERE room_id=?1 ORDER BY created_at DESC LIMIT 1",
                [room_id],
                map_team_run,
            )
            .optional()?)
    }

    /// Encargos recientes de la sala, del más antiguo al más reciente.
    pub fn list_room_team_runs(&self, room_id: &str, limit: i64) -> Result<Vec<BotRoomTeamRun>> {
        let c = self.conn.lock();
        let mut rows = c
            .prepare("SELECT * FROM bot_room_team_runs WHERE room_id=?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2")?
            .query_map(params![room_id, limit], map_team_run)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.reverse();
        Ok(rows)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_room_team_run(
        &self,
        run_id: &str,
        current_bot_id: &str,
        previous_bot_id: Option<&str>,
        current_instruction: Option<&str>,
        handoff_count: i64,
        max_handoffs: i64,
        bot_attempts: &HashMap<String, i64>,
        turns: &[BotRoomTeamTurn],
        state: &str,
        pause_reason: Option<&str>,
        pause_detail: Option<&str>,
        active_task_id: Option<&str>,
    ) -> Result<BotRoomTeamRun> {
        let ended = matches!(state, "done" | "stopped" | "failed");
        self.conn.lock().execute(
            "UPDATE bot_room_team_runs
             SET current_bot_id=?2,previous_bot_id=?3,current_instruction=?4,handoff_count=?5,max_handoffs=?6,
                 bot_attempts_json=?7,turns_json=?8,state=?9,pause_reason=?10,pause_detail=?11,active_task_id=?12,finished_at=?13,error=NULL
             WHERE id=?1",
            params![
                run_id,
                current_bot_id,
                previous_bot_id,
                current_instruction,
                handoff_count,
                max_handoffs,
                json!(bot_attempts).to_string(),
                json!(turns).to_string(),
                state,
                pause_reason,
                pause_detail,
                active_task_id,
                ended.then(now_ms),
            ],
        )?;
        self.get_room_team_run(run_id)
    }

    /// Da por fallido un encargo de equipo abierto, conservando los turnos ya hechos. `false` si ya había terminado.
    pub fn fail_room_team_run(&self, run_id: &str, error: &str) -> Result<bool> {
        Ok(self.conn.lock().execute(
            "UPDATE bot_room_team_runs SET state='failed',pause_reason='error',error=?2,active_task_id=NULL,finished_at=?3
             WHERE id=?1 AND state IN ('running','paused')",
            params![run_id, error, now_ms()],
        )? == 1)
    }

    /// Borra un encargo en el que no llegó a trabajar ningún miembro: era solo una conversación con el Líder.
    pub fn delete_room_team_run(&self, run_id: &str) -> Result<()> {
        self.conn.lock().execute("DELETE FROM bot_room_team_runs WHERE id=?1", [run_id])?;
        Ok(())
    }

    pub fn set_room_team_run_attachments(&self, run_id: &str, attachments: &[String]) -> Result<()> {
        self.conn.lock().execute(
            "UPDATE bot_room_team_runs SET attachments_json=?2 WHERE id=?1",
            params![run_id, json!(attachments).to_string()],
        )?;
        Ok(())
    }

    pub fn delete_bot_room(&self, room_id: &str) -> Result<()> {
        let mut c = self.conn.lock();
        let tx = c.transaction()?;
        let conv_ids: Vec<String> = tx
            .prepare("SELECT conversation_id FROM bot_room_conversations WHERE room_id=?1")?
            .query_map([room_id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        tx.execute("DELETE FROM bot_rooms WHERE id=?1", [room_id])?;
        tx.execute("DELETE FROM projects WHERE id IN (SELECT project_id FROM bot_team_drafts WHERE id=?1)", [room_id])?;
        for cid in conv_ids {
            tx.execute("DELETE FROM conversations WHERE id=?1", [cid])?;
        }
        tx.commit()?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn add_bot_room_message(
        &self,
        room_id: &str,
        sender_kind: &str,
        bot_id: Option<&str>,
        task_id: Option<&str>,
        content: &str,
        mentions: &[String],
        artifacts: &[BotRoomArtifact],
    ) -> Result<BotRoomMessage> {
        let id = new_id();
        let now = now_ms();
        {
            let mut c = self.conn.lock();
            let tx = c.transaction()?;
            tx.execute(
                "INSERT INTO bot_room_messages(id,room_id,sender_kind,bot_id,task_id,content,mentions_json,artifacts_json,created_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",
                params![id, room_id, sender_kind, bot_id, task_id, content, json!(mentions).to_string(), json!(artifacts).to_string(), now],
            )?;
            tx.execute("UPDATE bot_rooms SET updated_at=?2 WHERE id=?1", params![room_id, now])?;
            tx.commit()?;
        }
        let c = self.conn.lock();
        Ok(c.query_row("SELECT * FROM bot_room_messages WHERE id=?1", [&id], map_room_message)?)
    }

    pub fn delete_bot_room_message(&self, id: &str) -> Result<()> {
        self.conn.lock().execute("DELETE FROM bot_room_messages WHERE id=?1", [id])?;
        Ok(())
    }

    pub fn list_bot_room_messages(&self, room_id: &str, limit: i64) -> Result<Vec<BotRoomMessage>> {
        let c = self.conn.lock();
        let mut rows = c
            .prepare("SELECT * FROM bot_room_messages WHERE room_id=?1 ORDER BY created_at DESC, rowid DESC LIMIT ?2")?
            .query_map(params![room_id, limit], map_room_message)?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        rows.reverse();
        Ok(rows)
    }

    pub fn record_bot_soul_update(
        &self,
        message_id: &str,
        bot_id: &str,
        prev_role: &str,
        prev_instructions: &str,
        next_role: &str,
        next_instructions: &str,
    ) -> Result<()> {
        self.conn.lock().execute(
            "INSERT OR REPLACE INTO bot_soul_updates(message_id,bot_id,prev_role,prev_instructions,next_role,next_instructions,created_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7)",
            params![message_id, bot_id, prev_role, prev_instructions, next_role, next_instructions, now_ms()],
        )?;
        Ok(())
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) fn input(name: &str) -> BotInput {
        serde_json::from_value(json!({
            "name": name, "role": "Prueba", "avatar": { "v": 1, "shape": "circle", "color": "jade", "detail": "none" },
            "permissionLevel": "workspace", "fallbackMode": "ask",
            "models": [{ "agent": "claude", "model": "haiku" }, { "agent": "codex", "model": "gpt-6-luna" }],
        })).unwrap()
    }

    #[test]
    fn solo_una_tarea_activa_por_bot_y_la_cola_respeta_el_orden() {
        let db = Db::open_memory().unwrap();
        let bot = db.create_bot("b", "C:/bots/b/work", &input("Lía")).unwrap();
        assert_eq!((bot.models.len(), bot.limits.clone()), (2, BotLimits::default()));
        let first = db.add_bot_task("b", "uno", &[]).unwrap();
        let second = db.add_bot_task("b", "dos", &[]).unwrap();
        assert_eq!(db.next_bot_task("b").unwrap().unwrap().id, first.id);
        assert!(db.begin_bot_task(&first).unwrap());
        assert!(!db.begin_bot_task(&first).unwrap(), "una revisión antigua no vuelve a empezar");
        assert!(db.begin_bot_task(&second).is_err(), "el índice único impide dos activas");
        let active = db.active_bot_task("b").unwrap().unwrap();
        assert!(!db.change_bot_task(&first, &TaskChange { state: "done", ..Default::default() }).unwrap());
        assert!(db.change_bot_task(&active, &TaskChange { state: "done", summary: Some("ok"), ..Default::default() }).unwrap());
        assert!(db.begin_bot_task(&second).unwrap());
    }

    #[test]
    fn el_perfil_solo_cambia_de_revision_si_cambia_lo_que_recibe_el_agente() {
        let db = Db::open_memory().unwrap();
        db.create_bot("b", "C:/bots/b/work", &input("Lía")).unwrap();
        let mut next = input("Lía");
        next.limits.max_turns_per_task = 9;
        assert_eq!(db.update_bot("b", &next).unwrap().profile_revision, 1);
        next.instructions = "Cita siempre la fuente".into();
        assert_eq!(db.update_bot("b", &next).unwrap().profile_revision, 2);
    }

    #[test]
    fn al_reabrir_lo_que_estaba_a_medias_queda_en_revision_y_nada_continua_solo() {
        let dir = std::env::temp_dir().join(format!("duovra-bots-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        {
            let db = Db::open(&path).unwrap();
            for id in ["a", "b"] {
                db.create_bot(id, &format!("C:/bots/{id}/work"), &input(id)).unwrap();
                let task = db.add_bot_task(id, "uno", &[]).unwrap();
                db.begin_bot_task(&task).unwrap();
            }
            let limit = db.active_bot_task("b").unwrap().unwrap();
            db.change_bot_task(&limit, &TaskChange { state: "waiting", wait_reason: Some("limit"), ..Default::default() }).unwrap();
        }
        let db = Db::open(&path).unwrap();
        assert_eq!(db.active_bot_task("a").unwrap().unwrap().state, "review");
        // La espera por límite conserva su botón «Continuar» tras reiniciar.
        assert_eq!(db.active_bot_task("b").unwrap().unwrap().wait_reason.as_deref(), Some("limit"));
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn al_reabrir_un_encargo_de_equipo_que_esperaba_permiso_no_se_queda_en_pausa_para_siempre() {
        let dir = std::env::temp_dir().join(format!("duovra-team-reopen-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let state = |db: &Db, room: &str| db.latest_room_team_run(room).unwrap().map(|w| (w.state, w.pause_reason)).unwrap();
        let rooms: Vec<String> = {
            let db = Db::open(&path).unwrap();
            let bots: Vec<String> = ["a", "b"].iter().map(|id| db.create_bot(id, &format!("C:/bots/{id}/work"), &input(id)).unwrap().id).collect();
            ["permission", "question"].iter().map(|reason| {
                let room = db.create_bot_room(reason, &bots).unwrap().id;
                let run = db.create_room_team_run(&room, "encargo", &[], &bots[0], 10).unwrap();
                db.update_room_team_run(&run.id, &bots[0], None, None, 0, 10, &HashMap::new(), &[], "paused", Some(reason), None, None).unwrap();
                room
            }).collect()
        };
        let db = Db::open(&path).unwrap();
        // El permiso murió con el turno; la pregunta se puede responder igual.
        assert_eq!(state(&db, &rooms[0]), ("stopped".into(), Some("interrupted".into())));
        assert_eq!(state(&db, &rooms[1]), ("paused".into(), Some("question".into())));
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn al_reabrir_quien_esperaba_a_un_companero_puede_reintentar_y_la_consulta_no_sigue_sola() {
        let dir = std::env::temp_dir().join(format!("duovra-consult-reopen-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let (del, child) = {
            let db = Db::open(&path).unwrap();
            let bots: Vec<String> = ["a", "b"].iter().map(|id| db.create_bot(id, &format!("C:/bots/{id}/work"), &input(id)).unwrap().id).collect();
            let room = db.create_bot_room("Sala", &bots).unwrap().id;
            let asks = db.add_bot_task_with_source("a", &format!("room:{room}"), "uno", &[]).unwrap();
            db.begin_bot_task(&asks).unwrap();
            let del = db.create_bot_delegation("a", "b", &asks.id, Some(&room), 1, "ayuda", &[], true, None, &[], "pending_confirm").unwrap();
            let child = db.add_bot_task_with_source("b", &format!("room:{room}:delegation:{}", del.id), "dos", &[]).unwrap();
            db.mark_bot_delegation_running(&del.id, &child.id, &[]).unwrap();
            (del.id, child.id)
        };
        let db = Db::open(&path).unwrap();
        assert_eq!(db.active_bot_task("a").unwrap().unwrap().state, "review");
        assert_eq!((db.get_bot_task(&child).unwrap().state, db.get_bot_delegation(&del).unwrap().status), ("cancelled".into(), "cancelled".into()));
        assert!(db.next_bot_task("b").unwrap().is_none());
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn una_base_con_limites_de_turnos_pasa_a_ilimitados_sin_perder_nada_de_los_bots() {
        let dir = std::env::temp_dir().join(format!("duovra-limits-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        {
            let db = Db::open(&path).unwrap();
            let mut quota = input("a");
            quota.limits.quota_stop_percent = 70;
            for id in ["a", "b", "c"] {
                db.create_bot(id, &format!("C:/bots/{id}/work"), &quota).unwrap();
                let task = db.add_bot_task(id, "uno", &[]).unwrap();
                db.begin_bot_task(&task).unwrap();
            }
            // Como las dejaba la versión anterior: una pregunta en espera, una tarea detenida y otra con error.
            let wait = |id: &str, change: TaskChange| db.change_bot_task(&db.active_bot_task(id).unwrap().unwrap(), &change).unwrap();
            wait("a", TaskChange { state: "waiting", wait_reason: Some("question"), ..Default::default() });
            wait("b", TaskChange { state: "review", ..Default::default() });
            wait("c", TaskChange { state: "waiting", wait_reason: Some("question"), error: Some("Falló"), ..Default::default() });
            let old = SCHEMA.split(';').next().unwrap()
                .replace("DEFAULT 0 CHECK(max_turns_per_task BETWEEN 0", "DEFAULT 6 CHECK(max_turns_per_task BETWEEN 1")
                .replace("BETWEEN 0 AND 500", "BETWEEN 1 AND 500").replace("BETWEEN 0 AND 240", "BETWEEN 1 AND 240")
                .replace("IF NOT EXISTS bots (", "bots_old (");
            db.exec_for_tests(&format!("PRAGMA foreign_keys=OFF;
                DROP VIEW IF EXISTS hidden_projects;
                UPDATE bots SET max_turns_per_task=6,max_turns_per_day=40,max_task_minutes=30,state='paused';
                {old}; INSERT INTO bots_old SELECT * FROM bots; DROP TABLE bots; ALTER TABLE bots_old RENAME TO bots;")).unwrap();
        }
        for pass in 0..2 {
            let db = Db::open(&path).unwrap();
            let bot = db.get_bot("a").unwrap();
            assert_eq!(bot.limits, BotLimits { quota_stop_percent: 70, ..Default::default() }, "pasada {pass}");
            assert_eq!((bot.models.len(), db.list_bots().unwrap().len()), (2, 3));
            let paused: i64 = db.conn.lock().query_row("SELECT COUNT(*) FROM bots WHERE state<>'active'", [], |r| r.get(0)).unwrap();
            assert_eq!(paused, 0);
            let state = |id: &str| db.list_bot_tasks(id, 5).unwrap().pop().unwrap().state;
            assert_eq!((state("a"), state("b"), state("c")), ("done".into(), "cancelled".into(), "review".into()));
            let broken = db.conn.lock().prepare("PRAGMA foreign_key_check").unwrap().exists([]).unwrap();
            assert!(!broken && db.add_bot_task("nadie", "x", &[]).is_err(), "las claves foráneas siguen activas");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn una_base_anterior_se_respalda_antes_de_anadir_los_bots_y_conserva_sus_datos() {
        let dir = std::env::temp_dir().join(format!("duovra-prebots-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let backup = path.with_extension("pre-bots.sqlite3.bak");
        {
            let db = Db::open(&path).unwrap();
            db.create_project("p", "Mío", "C:/mio").unwrap();
            db.exec_for_tests("DROP TABLE bot_delegations; DROP TABLE bot_room_team_runs; DROP TABLE bot_room_folders; DROP TABLE bot_room_messages; DROP TABLE bot_room_conversations; DROP TABLE bot_room_members; DROP TABLE bot_rooms; DROP TABLE bot_delegation_settings; DROP TABLE bot_soul_updates; DROP TABLE bot_turn_artifacts; DROP TABLE bot_routine_proposals;
                DROP TABLE bot_routines; DROP TABLE bot_capabilities; DROP TABLE bot_profile_deliveries; DROP TABLE bot_runs; DROP TABLE bot_tasks;
                DROP TABLE bot_folders; DROP TABLE bot_models; DROP TABLE bots;").unwrap();
        }
        assert!(!backup.exists(), "una base nueva no genera respaldo");
        let db = Db::open(&path).unwrap();
        assert!(backup.exists());
        assert_eq!(db.list_projects().unwrap().len(), 1);
        assert!(db.list_bots().unwrap().is_empty());
        let old = Connection::open(&backup).unwrap();
        assert!(old.prepare("SELECT 1 FROM bots").is_err(), "el respaldo conserva el esquema anterior");
        drop((old, db));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn migracion_retrocompatible_desde_salas_workflow_de_1_0_35_a_modo_equipo() {
        let dir = std::env::temp_dir().join(format!("duovra-mig-wf-1035-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let (wf_room, free_room);
        {
            let db = Db::open(&path).unwrap();
            for (id, name) in [("a", "Comparador"), ("b", "Juez"), ("c", "Tester")] {
                db.create_bot(id, &format!("C:/bots/{id}/work"), &input(name)).unwrap();
            }
            let r1 = db.create_bot_room("Comité", &["a".into(), "b".into(), "c".into()]).unwrap();
            let r2 = db.create_bot_room("Mesa libre", &["a".into(), "b".into()]).unwrap();
            wf_room = r1.id.clone();
            free_room = r2.id.clone();
            db.add_bot_room_message(&wf_room, "user", None, None, "Mensaje previo", &[], &[]).unwrap();
            // Simula exactamente el esquema antiguo con CHECK(mode IN ('free','workflow')) y workflow_json.
            let old_wf = json!([
                { "id": "s1", "botId": "a", "visibility": "original_only", "selectedStepIds": [], "note": "Prepara borrador" },
                { "id": "s2", "botId": "b", "visibility": "original_only", "selectedStepIds": [], "note": "Revisa sin sesgo" }
            ])
            .to_string();
            db.exec_for_tests(&format!(
                "PRAGMA foreign_keys=OFF;
                 DROP TABLE bot_room_team_runs;
                 CREATE TABLE bot_rooms_old (
                   id TEXT PRIMARY KEY,
                   name TEXT NOT NULL,
                   description TEXT NOT NULL DEFAULT '',
                   mode TEXT NOT NULL DEFAULT 'free' CHECK(mode IN ('free','workflow')),
                   workflow_json TEXT NOT NULL DEFAULT '[]',
                   created_at INTEGER NOT NULL,
                   updated_at INTEGER NOT NULL
                 );
                 INSERT INTO bot_rooms_old VALUES ('{wf_room}', 'Comité', 'Contexto del comité', 'workflow', '{old_wf}', 100, 200);
                 INSERT INTO bot_rooms_old VALUES ('{free_room}', 'Mesa libre', 'Charla libre', 'free', '[]', 100, 200);
                 DROP TABLE bot_rooms;
                 ALTER TABLE bot_rooms_old RENAME TO bot_rooms;
                 CREATE TABLE members_1035 (room_id TEXT NOT NULL REFERENCES bot_rooms(id) ON DELETE CASCADE,
                   bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE, added_at INTEGER NOT NULL, PRIMARY KEY (room_id, bot_id));
                 INSERT INTO members_1035 SELECT room_id,bot_id,added_at FROM bot_room_members;
                 DROP TABLE bot_room_members;
                 ALTER TABLE members_1035 RENAME TO bot_room_members;
                 ALTER TABLE bot_delegations DROP COLUMN answer;"
            ))
            .unwrap();
        }
        assert!(!pre_1036(&path).exists(), "una base al día no genera respaldo");
        for pass in 0..2 {
            let db = Db::open(&path).unwrap();
            assert_eq!(old_rooms(&path, "workflow_json"), 2, "el respaldo conserva las salas y su esquema de 1.0.35");
            let migrated = db.get_bot_room(&wf_room).unwrap();
            assert_eq!(migrated.mode, "team", "pasada {pass}: workflow migra a team");
            assert_eq!(migrated.description, "Contexto del comité");
            assert_eq!(migrated.member_ids, vec!["a", "b", "c"]);
            assert_eq!(migrated.support_ids, Vec::<String>::new());
            assert_eq!(migrated.leader, None, "el Líder se activa solo con el modelo predeterminado");
            assert_eq!(migrated.max_handoffs, DEFAULT_MAX_HANDOFFS);
            assert_eq!(db.list_bot_room_messages(&wf_room, 10).unwrap().len(), 1);
            let cols: Vec<String> = {
                let c = db.conn.lock();
                let mut st = c.prepare("PRAGMA table_info(bot_rooms)").unwrap();
                st.query_map([], |r| r.get::<_, String>(1)).unwrap().collect::<rusqlite::Result<Vec<_>>>().unwrap()
            };
            assert!(!cols.contains(&"workflow_json".to_owned()) && !cols.contains(&"entry_bot_id".to_owned()), "{cols:?}");

            let free = db.get_bot_room(&free_room).unwrap();
            assert_eq!(free.mode, "free");
            assert_eq!(free.description, "Charla libre");
            let broken = db.conn.lock().prepare("PRAGMA foreign_key_check").unwrap().exists([]).unwrap();
            assert!(!broken, "las claves foráneas siguen válidas tras migrar");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn una_sala_de_equipo_con_bot_de_entrada_pasa_al_lider_sin_perder_nada() {
        let dir = std::env::temp_dir().join(format!("duovra-mig-leader-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let room_id;
        {
            let db = Db::open(&path).unwrap();
            for (id, name) in [("a", "Comparador"), ("b", "Juez"), ("c", "Tester")] {
                db.create_bot(id, &format!("C:/bots/{id}/work"), &input(name)).unwrap();
            }
            let room = db
                .create_bot_room_with_config(&BotRoomConfigInput {
                    name: "Comité".into(),
                    description: "Contexto del comité".into(),
                    member_ids: vec!["a".into(), "b".into(), "c".into()],
                    support_ids: vec!["c".into()],
                    blind_ids: vec!["b".into()],
                    folders: vec![BotFolder { path: "C:/proyecto/docs".into(), access: "read".into() }],
                    mode: "team".into(),
                    leader: None,
                    dynamics: "Comparador prepara, Juez revisa.".into(),
                    max_handoffs: 14,
                    ..Default::default()
                })
                .unwrap();
            room_id = room.id;
            let run = db.create_room_team_run(&room_id, "Encargo previo", &[], "a", 14).unwrap();
            db.exec_for_tests(&format!(
                "UPDATE bot_room_team_runs SET state='done' WHERE id='{}';
                 ALTER TABLE bot_rooms ADD COLUMN entry_bot_id TEXT;
                 UPDATE bot_rooms SET entry_bot_id='a' WHERE id='{room_id}';
                 ALTER TABLE bot_rooms DROP COLUMN leader_json;
                 ALTER TABLE bot_room_team_runs RENAME COLUMN bot_attempts_json TO pair_counts_json;
                 ALTER TABLE bot_room_team_runs DROP COLUMN run_dir;",
                run.id
            ))
            .unwrap();
        }
        for pass in 0..2 {
            let db = Db::open(&path).unwrap();
            let room = db.get_bot_room(&room_id).unwrap();
            assert_eq!((room.mode.as_str(), room.leader.clone()), ("team", None), "pasada {pass}: el Líder hereda el modelo predeterminado");
            assert_eq!((room.member_ids.len(), room.support_ids.as_slice(), room.blind_ids.as_slice()), (3, ["c".to_owned()].as_slice(), ["b".to_owned()].as_slice()));
            assert_eq!((room.description.as_str(), room.dynamics.as_str(), room.max_handoffs, room.folders.len()), ("Contexto del comité", "Comparador prepara, Juez revisa.", 14, 1));
            let latest = db.latest_room_team_run(&room_id).unwrap().unwrap();
            assert_eq!(latest.prompt, "Encargo previo", "el historial de encargos se conserva");
            assert_eq!(latest.run_dir, None);
            let cols: Vec<String> = {
                let c = db.conn.lock();
                let mut st = c.prepare("PRAGMA table_info(bot_rooms)").unwrap();
                st.query_map([], |r| r.get::<_, String>(1)).unwrap().collect::<rusqlite::Result<Vec<_>>>().unwrap()
            };
            assert!(!cols.contains(&"entry_bot_id".to_owned()), "entry_bot_id se elimina en la migración limpia: {cols:?}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn indices_de_1_0_36_se_crean_en_bases_existentes_y_se_usan() {
        const INDEXES: [&str; 3] = ["idx_msg_running", "idx_bot_artifacts_bot", "idx_bot_delegations_room"];
        let dir = std::env::temp_dir().join(format!("duovra-idx-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        {
            // Las tablas son las de 1.0.34 y 1.0.35, que no tenían estos índices.
            let db = Db::open(&path).unwrap();
            db.exec_for_tests(&INDEXES.map(|i| format!("DROP INDEX {i};")).concat()).unwrap();
        }
        let db = Db::open(&path).unwrap();
        let c = db.conn.lock();
        let plan = |sql: &str| c.prepare(&format!("EXPLAIN QUERY PLAN {sql}")).unwrap()
            .query_map([], |r| r.get::<_, String>(3)).unwrap().collect::<rusqlite::Result<Vec<_>>>().unwrap().join(" | ");
        for (index, sql) in [
            (INDEXES[0], "SELECT conversation_id, 'restart', id FROM messages WHERE status='running'".to_owned()),
            (INDEXES[0], "UPDATE messages SET status='interrupted' WHERE status='running'".to_owned()),
            (INDEXES[1], "SELECT * FROM bot_turn_artifacts WHERE bot_id='b' ORDER BY created_at DESC LIMIT 200".to_owned()),
            (INDEXES[2], format!("{DELEGATIONS} WHERE room_id='r' ORDER BY created_at ASC LIMIT 200")),
        ] {
            let steps = plan(&sql);
            assert!(steps.contains(index), "{sql}: {steps}");
            assert!(!steps.contains("TEMP B-TREE"), "{sql}: {steps}");
        }
        drop(c);
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn migracion_limpia_desde_esquema_1_0_34_conserva_salas_y_anade_modo_equipo() {
        let dir = std::env::temp_dir().join(format!("duovra-mig-1034-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let room_id;
        {
            let db = Db::open(&path).unwrap();
            let a = db.create_bot("a", "C:/bots/a/work", &input("Lía")).unwrap();
            let b = db.create_bot("b", "C:/bots/b/work", &input("Nilo")).unwrap();
            let room = db.create_bot_room("Mesa 1.0.34", &[a.id.clone(), b.id.clone()]).unwrap();
            room_id = room.id.clone();
            db.add_bot_room_message(&room_id, "user", None, None, "Hola mesa", &[], &[]).unwrap();
            // Simula exactamente el esquema de 1.0.34 (bot_rooms sin description/mode ni tablas nuevas).
            db.exec_for_tests(
                "PRAGMA foreign_keys=OFF;
                 DROP TABLE bot_room_team_runs;
                 DROP TABLE bot_room_folders;
                 CREATE TABLE bot_rooms_1034 (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
                 INSERT INTO bot_rooms_1034 SELECT id, name, created_at, updated_at FROM bot_rooms;
                 DROP TABLE bot_rooms;
                 ALTER TABLE bot_rooms_1034 RENAME TO bot_rooms;",
            )
            .unwrap();
        }
        assert!(!pre_1036(&path).exists(), "una base al día no genera respaldo");
        // Reabrir migra de forma aditiva y retrocompatible sin perder la sala ni sus mensajes.
        let db = Db::open(&path).unwrap();
        assert_eq!(old_rooms(&path, "name"), 1);
        assert!(Connection::open(pre_1036(&path)).unwrap().prepare("SELECT mode FROM bot_rooms").is_err(), "el respaldo conserva el esquema de 1.0.34");
        let migrated = db.get_bot_room(&room_id).unwrap();
        assert_eq!(migrated.name, "Mesa 1.0.34");
        assert_eq!(migrated.mode, "free");
        assert_eq!(migrated.description, "");
        assert!(migrated.folders.is_empty());
        assert_eq!(migrated.max_handoffs, DEFAULT_MAX_HANDOFFS);
        assert_eq!(db.list_bot_room_messages(&room_id, 10).unwrap().len(), 1);
        let version: i64 = db.conn.lock().pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(version, crate::db::SCHEMA_VERSION);
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn leader_json_guarda_apariencia_nombre_y_modelo_y_last_message_incluye_lider() {
        let db = Db::open_memory().unwrap();
        let a = db.create_bot("a", "C:/bots/a/work", &input("Lía")).unwrap();
        let b = db.create_bot("b", "C:/bots/b/work", &input("Nilo")).unwrap();
        let appearance = json!({ "v": 1, "shape": "wave", "color": "lagoon", "detail": "cheeks" });

        // 1) Guarda apariencia y nombre en leader_json incluso heredando el modelo predeterminado (`leader: None`).
        let room = db
            .create_bot_room_with_config(&BotRoomConfigInput {
                name: "Comité".into(),
                member_ids: vec![a.id.clone(), b.id.clone()],
                mode: "team".into(),
                leader: None,
                leader_appearance: Some(appearance.clone()),
                leader_name: Some("Estratega".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(room.leader, None);
        assert_eq!(room.leader_appearance, Some(appearance.clone()));
        assert_eq!(room.leader_name.as_deref(), Some("Estratega"));

        // 2) También persiste junto con un modelo propio y sigue leyendo filas legadas sin appearance/name.
        let model = BotModel { agent: "claude".into(), model: "haiku".into(), effort: Some("medium".into()), account_id: None };
        let updated = db
            .update_bot_room_config(&room.id, &BotRoomConfigInput {
                name: "Comité".into(),
                member_ids: vec![a.id.clone(), b.id.clone()],
                mode: "team".into(),
                leader: Some(model.clone()),
                leader_appearance: Some(appearance.clone()),
                leader_name: Some("Capitán".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(updated.leader, Some(model.clone()));
        assert_eq!(updated.leader_appearance, Some(appearance));
        assert_eq!(updated.leader_name.as_deref(), Some("Capitán"));

        // Simula una fila legada de 1.0.35/1.0.36 sin appearance ni name en leader_json.
        db.exec_for_tests(&format!(
            "UPDATE bot_rooms SET leader_json='{{\"agent\":\"claude\",\"model\":\"haiku\",\"effort\":\"medium\"}}' WHERE id='{}'",
            room.id
        )).unwrap();
        let legacy = db.get_bot_room(&room.id).unwrap();
        assert_eq!(legacy.leader, Some(model));
        assert_eq!(legacy.leader_appearance, None);
        assert_eq!(legacy.leader_name, None);

        // 3) `list_bot_rooms().last_message` refleja la última respuesta visible del Líder e ignora `dispatch`.
        db.add_bot_room_message(&room.id, "user", None, None, "Analiza estas opciones", &[], &[]).unwrap();
        let draft = db.ensure_team_draft(&room.id, "C:/bots/asistente/work").unwrap();
        db.insert_message(
            &new_id(),
            &draft.conversation_id,
            "assistant",
            Some("claude"),
            Some("haiku"),
            None,
            "Se lo paso a Lía.\n```duovra-leader\n{\"action\":\"dispatch\",\"to_bot\":\"Lía\",\"instruction\":\"analiza\"}\n```",
            "done",
            &json!({}),
            &json!([]),
        ).unwrap();
        // Un `dispatch` intermedio NO reemplaza el último mensaje visible en la barra lateral.
        let rooms_during = db.list_bot_rooms().unwrap();
        assert_eq!(rooms_during[0].last_message.as_ref().map(|m| (m.sender_kind.as_str(), m.content.as_str())), Some(("user", "Analiza estas opciones")));

        // La entrega final (`complete`) del Líder SÍ pasa a ser el `last_message` real de la sala.
        db.insert_message(
            &new_id(),
            &draft.conversation_id,
            "assistant",
            Some("claude"),
            Some("haiku"),
            None,
            "Veredicto final listo.\n```duovra-leader\n{\"action\":\"complete\"}\n```",
            "done",
            &json!({}),
            &json!([]),
        ).unwrap();
        let rooms_after = db.list_bot_rooms().unwrap();
        let last = rooms_after[0].last_message.as_ref().expect("last_message del Líder");
        assert_eq!(last.sender_kind, "leader");
        assert_eq!(last.bot_id.as_deref(), Some("leader"));
        assert_eq!(last.content, "Veredicto final listo.");
    }

    fn pre_1036(path: &std::path::Path) -> std::path::PathBuf {
        path.with_extension("pre-1.0.36.sqlite3.bak")
    }

    /// Salas del respaldo previo a 1.0.36, leyendo una columna de su esquema antiguo.
    fn old_rooms(path: &std::path::Path, column: &str) -> usize {
        let old = Connection::open(pre_1036(path)).unwrap();
        let mut st = old.prepare(&format!("SELECT {column} FROM bot_rooms")).expect("respaldo con el esquema anterior");
        let rows = st.query_map([], |r| r.get::<_, String>(0)).unwrap().count();
        rows
    }

    #[test]
    fn al_reabrir_se_cancelan_los_turnos_de_equipo_en_cola_de_un_encargo_ya_cerrado() {
        let dir = std::env::temp_dir().join(format!("duovra-team-orphans-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let (orphan, gone, own) = {
            let db = Db::open(&path).unwrap();
            let bots: Vec<String> = ["a", "b"].iter().map(|id| db.create_bot(id, &format!("C:/bots/{id}/work"), &input(id)).unwrap().id).collect();
            let room = db.create_bot_room("Mesa", &bots).unwrap().id;
            let run = db.create_room_team_run(&room, "encargo", &[], "a", 10).unwrap().id;
            let add = |source: &str| db.add_bot_task_with_source("a", source, "x", &[]).unwrap().id;
            (add(&format!("room:{room}:team:{run}:turn:1")), add(&format!("room:{room}:team:borrado:turn:0")), add("user"))
        };
        let db = Db::open(&path).unwrap();
        for id in [&orphan, &gone] {
            let task = db.get_bot_task(id).unwrap();
            assert_eq!((task.state.as_str(), task.finished_at.is_some()), ("cancelled", true));
        }
        assert_eq!(db.next_bot_task("a").unwrap().unwrap().id, own, "lo que el usuario dejó en cola sigue ahí");
        drop(db);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn si_la_recuperacion_falla_a_medias_no_cambia_nada() {
        let dir = std::env::temp_dir().join(format!("duovra-recover-tx-{}", new_id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("studio.sqlite3");
        let state = || Connection::open(&path).unwrap().query_row("SELECT state FROM bot_tasks", [], |r| r.get::<_, String>(0)).unwrap();
        {
            let db = Db::open(&path).unwrap();
            let bots: Vec<String> = ["a", "b"].iter().map(|id| db.create_bot(id, &format!("C:/bots/{id}/work"), &input(id)).unwrap().id).collect();
            let task = db.add_bot_task("a", "uno", &[]).unwrap();
            db.begin_bot_task(&task).unwrap();
            let room = db.create_bot_room("Mesa", &bots).unwrap().id;
            db.create_room_team_run(&room, "encargo", &[], "a", 10).unwrap();
            db.exec_for_tests("CREATE TRIGGER sin_cierre BEFORE UPDATE OF state ON bot_room_team_runs BEGIN SELECT RAISE(ABORT, 'disco lleno'); END;").unwrap();
        }
        assert!(Db::open(&path).is_err());
        assert_eq!(state(), "running", "la recuperación se aplica entera o no se aplica");
        Connection::open(&path).unwrap().execute_batch("DROP TRIGGER sin_cierre;").unwrap();
        drop(Db::open(&path).unwrap());
        assert_eq!(state(), "review");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
