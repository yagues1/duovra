//! Estadísticas a pantalla completa (1.0.20). Consultas de solo lectura sobre el esquema v2
//! (`run_insights`, `messages`, `conversations`, `projects`): no crean tablas ni índices y no
//! modifican `SCHEMA_VERSION`.
//!
//! El backend agrupa y filtra; el valor equivalente de API (tarifas por modelo) lo calcula la
//! interfaz con `src/lib/pricing.ts`, así que cada agregado lleva los tokens separados por tipo
//! (entrada fresca, lectura y escritura de caché, salida) y por proveedor y modelo.

use super::Db;
use anyhow::{bail, Result};
use rusqlite::{params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};

const DAY: i64 = 86_400_000;

/// Filtros de la vista. `now` y `offset_ms` (desplazamiento local respecto a UTC) los aporta la
/// interfaz para que «Hoy» y los días de la serie sean días locales.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatsFilter {
    pub range: String,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    pub now: i64,
    #[serde(default)]
    pub offset_ms: i64,
}

/// Intervalo `[since, until)` del periodo y del periodo anterior equivalente (ninguno en «Todo»).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Window {
    pub since: i64,
    pub until: i64,
    pub previous: Option<(i64, i64)>,
}

pub fn window(range: &str, now: i64, offset_ms: i64) -> Result<Window> {
    let today = (now + offset_ms).div_euclid(DAY) * DAY - offset_ms;
    let until = now + 1;
    let days = match range {
        "today" => 1,
        "7d" => 7,
        "30d" => 30,
        "all" => return Ok(Window { since: 0, until, previous: None }),
        other => bail!("Rango de estadísticas no admitido: {other}"),
    };
    let since = today - (days - 1) * DAY;
    // El periodo anterior dura lo mismo que el transcurrido del actual: «Hoy hasta ahora» frente a
    // «ayer hasta la misma hora», para que la variación no compare un día parcial con uno completo.
    let elapsed = until - since;
    Ok(Window { since, until, previous: Some((since - days * DAY, since - days * DAY + elapsed)) })
}

fn provider(filter: &StatsFilter) -> Result<Option<&str>> {
    match filter.provider.as_deref() {
        None | Some("all") => Ok(None),
        Some(p @ ("claude" | "codex" | "google")) => Ok(Some(p)),
        Some(other) => bail!("Proveedor no admitido: {other}"),
    }
}

/// Condición común (sin los bots, que no son actividad del Chat): turnos sin duplicar del intervalo, proveedor y proyecto.
const WHERE: &str = "r.duplicate=0 AND r.started_at>=?1 AND r.started_at<?2
    AND (?3 IS NULL OR m.agent=?3) AND (?4 IS NULL OR p.id=?4)
    AND NOT EXISTS(SELECT 1 FROM hidden_projects b WHERE b.project_id=p.id)";
const FROM: &str = "FROM run_insights r
    JOIN messages m ON m.id=r.message_id
    JOIN conversations c ON c.id=r.conversation_id
    JOIN projects p ON p.id=c.project_id";
/// Tokens por tipo y número de turnos con dato (para no presentar huecos como cero).
const TOKENS: &str = "'fresh',coalesce(SUM(r.fresh),0),'freshCount',COUNT(r.fresh),
    'cacheRead',coalesce(SUM(r.cache_read),0),'cacheWrite',coalesce(SUM(r.cache_write),0),
    'output',coalesce(SUM(r.output),0),'outputCount',COUNT(r.output),
    'partial',COUNT(*) FILTER(WHERE r.partial=1 OR (r.input IS NOT NULL AND m.status<>'done')),
    'legacy',coalesce(SUM(r.legacy),0)";
const QUOTA: &str = "coalesce(json_extract(CASE WHEN json_valid(r.details) THEN r.details END,'$.usageLimitExceeded'),0)=1";

fn rows(conn: &Connection, sql: &str, since: i64, until: i64, agent: Option<&str>, project: Option<&str>) -> Result<Vec<Value>> {
    let mut stmt = conn.prepare(sql)?;
    let out = stmt.query_map(params![since, until, agent, project], |r| r.get::<_, String>(0))?;
    out.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
}

/// KPIs que no dependen de tarifas: turnos, sesiones, fiabilidad y proveedor/modelo principal.
fn kpis(conn: &Connection, since: i64, until: i64, agent: Option<&str>, project: Option<&str>) -> Result<Value> {
    let sql = format!(
        "SELECT json_object(
           'turns',COUNT(*),
           'completed',COUNT(*) FILTER(WHERE m.status='done' AND NOT {QUOTA}),
           'finished',COUNT(*) FILTER(WHERE m.status IN ('done','failed','cancelled','interrupted')),
           'failed',COUNT(*) FILTER(WHERE m.status='failed'),
           'quota',COUNT(*) FILTER(WHERE {QUOTA}),
           'sessions',COUNT(DISTINCT c.id)) {FROM} WHERE {WHERE}"
    );
    let mut k = rows(conn, &sql, since, until, agent, project)?.pop().unwrap_or(json!({}));
    let turns = k["turns"].as_i64().unwrap_or(0);
    let sessions = k["sessions"].as_i64().unwrap_or(0);
    let finished = k["finished"].as_i64().unwrap_or(0);
    k["turnsPerSession"] = if sessions > 0 { json!(turns as f64 / sessions as f64) } else { Value::Null };
    k["reliability"] = if finished > 0 { json!(k["completed"].as_i64().unwrap_or(0) as f64 * 100.0 / finished as f64) } else { Value::Null };
    let top = format!(
        "SELECT json_object('agent',m.agent,'model',m.model,'turns',COUNT(*)) {FROM} WHERE {WHERE}
         GROUP BY m.agent,m.model ORDER BY COUNT(*) DESC, m.agent, m.model LIMIT 1"
    );
    k["top"] = rows(conn, &top, since, until, agent, project)?.pop().unwrap_or(Value::Null);
    Ok(k)
}

/// Por proveedor y modelo: turnos, éxito, duración media y tokens (el valor lo calcula la interfaz).
fn models(conn: &Connection, since: i64, until: i64, agent: Option<&str>, project: Option<&str>) -> Result<Vec<Value>> {
    let sql = format!(
        "SELECT json_object('agent',m.agent,'model',coalesce(m.model,''),
           'turns',COUNT(*),
           'completed',COUNT(*) FILTER(WHERE m.status='done' AND NOT {QUOTA}),
           'finished',COUNT(*) FILTER(WHERE m.status IN ('done','failed','cancelled','interrupted')),
           'durationMs',coalesce(SUM(r.observed_end-r.started_at) FILTER(WHERE r.observed_end>=r.started_at),0),
           'durationCount',COUNT(*) FILTER(WHERE r.observed_end>=r.started_at),
           {TOKENS}) {FROM} WHERE {WHERE}
         GROUP BY m.agent,m.model ORDER BY COUNT(*) DESC, m.agent, m.model"
    );
    let mut out = rows(conn, &sql, since, until, agent, project)?;
    for row in &mut out {
        let finished = row["finished"].as_i64().unwrap_or(0);
        let durations = row["durationCount"].as_i64().unwrap_or(0);
        row["successRate"] = if finished > 0 { json!(row["completed"].as_i64().unwrap_or(0) as f64 * 100.0 / finished as f64) } else { Value::Null };
        row["avgSeconds"] = if durations > 0 { json!(row["durationMs"].as_i64().unwrap_or(0) as f64 / durations as f64 / 1000.0) } else { Value::Null };
    }
    Ok(out)
}

impl Db {
    /// Vista completa de Estadísticas para el filtro dado (solo lectura).
    pub fn stats_overview(&self, filter: &StatsFilter) -> Result<Value> {
        let w = window(&filter.range, filter.now, filter.offset_ms)?;
        let agent = provider(filter)?;
        let project = filter.project_id.as_deref().filter(|p| !p.is_empty());
        let conn = self.conn.lock();
        let (since, until) = (w.since, w.until);

        // Serie diaria en días locales: el desplazamiento viaja como quinto parámetro.
        let daily: Vec<Value> = {
            let mut stmt = conn.prepare(&format!(
                "SELECT json_object('day',((r.started_at+?5)/{DAY})*{DAY}-?5,'agent',m.agent,'model',coalesce(m.model,''),
                   'turns',COUNT(*),{TOKENS}) {FROM} WHERE {WHERE}
                 GROUP BY (r.started_at+?5)/{DAY},m.agent,m.model ORDER BY 1"
            ))?;
            let out = stmt.query_map(params![since, until, agent, project, filter.offset_ms], |r| r.get::<_, String>(0))?;
            out.map(|r| Ok(serde_json::from_str(&r?)?)).collect::<Result<_>>()?
        };

        let projects = rows(&conn, &format!(
            "SELECT json_object('projectId',p.id,'project',p.name,'path',p.path,'turns',COUNT(*),'sessions',COUNT(DISTINCT c.id))
             {FROM} WHERE {WHERE} GROUP BY p.id ORDER BY COUNT(*) DESC, p.name"
        ), since, until, agent, project)?;
        let project_models = rows(&conn, &format!(
            "SELECT json_object('projectId',p.id,'agent',m.agent,'model',coalesce(m.model,''),'turns',COUNT(*),{TOKENS})
             {FROM} WHERE {WHERE} GROUP BY p.id,m.agent,m.model"
        ), since, until, agent, project)?;

        // Herramientas ejecutadas: elementos reales guardados en cada turno, por categoría.
        let tools = rows(&conn, &format!(
            "SELECT json_object('category',category,'count',COUNT(*)) FROM (
               SELECT CASE
                 WHEN json_extract(i.value,'$.id')='orchestrator-executor' THEN 'orchestrator'
                 WHEN json_extract(i.value,'$.kind')='command' THEN 'terminal'
                 WHEN json_extract(i.value,'$.kind')='file_change' THEN 'edit'
                 WHEN json_extract(i.value,'$.kind')='web_search' THEN 'web'
                 WHEN json_extract(i.value,'$.kind')='plan' THEN 'plan'
                 WHEN json_extract(i.value,'$.kind')='tool' THEN CASE
                   WHEN json_extract(i.value,'$.tool') IN ('Read','NotebookRead') THEN 'read'
                   WHEN json_extract(i.value,'$.tool') IN ('Grep','Glob','LS','ToolSearch') THEN 'search'
                   WHEN json_extract(i.value,'$.tool') IN ('WebFetch','WebSearch') THEN 'web'
                   WHEN json_extract(i.value,'$.tool') IN ('Edit','Write','MultiEdit','NotebookEdit') THEN 'edit'
                   WHEN json_extract(i.value,'$.tool') IN ('Bash','PowerShell') THEN 'terminal'
                   WHEN json_extract(i.value,'$.tool') IN ('Task','Agent') THEN 'subagent'
                   WHEN json_extract(i.value,'$.tool')='TodoWrite' THEN 'plan'
                   ELSE 'other' END
               END AS category
               {FROM}, json_each(CASE WHEN json_valid(m.items) THEN m.items ELSE '[]' END) i
               WHERE {WHERE}
             ) WHERE category IS NOT NULL GROUP BY category ORDER BY COUNT(*) DESC, category"
        ), since, until, agent, project)?;

        let current = kpis(&conn, since, until, agent, project)?;
        let model_rows = models(&conn, since, until, agent, project)?;
        let (previous, previous_models) = match w.previous {
            Some((ps, pu)) => (kpis(&conn, ps, pu, agent, project)?, json!(models(&conn, ps, pu, agent, project)?)),
            None => (Value::Null, Value::Null),
        };
        Ok(json!({
            "range": { "since": since, "until": until, "previousSince": w.previous.map(|p| p.0), "previousUntil": w.previous.map(|p| p.1) },
            "kpis": current,
            "previousKpis": previous,
            "models": model_rows,
            "previousModels": previous_models,
            "daily": daily,
            "projects": projects,
            "projectModels": project_models,
            "tools": tools,
        }))
    }

    /// Estadísticas aisladas de la sección Bots (1.0.35). Solo lectura; nunca contamina `stats_overview`.
    pub fn bots_stats_overview(&self, filter: &StatsFilter) -> Result<Value> {
        let w = window(&filter.range, filter.now, filter.offset_ms)?;
        let agent = provider(filter)?;
        let conn = self.conn.lock();
        let (since, until) = (w.since, w.until);

        let bot_kpis = |s: i64, u: i64| -> Result<Value> {
            let mut k: Value = conn
                .query_row(
                    "SELECT json_object(
                       'turns', COUNT(*),
                       'completed', COUNT(*) FILTER(WHERE br.outcome='done'),
                       'failed', COUNT(*) FILTER(WHERE br.outcome='failed'),
                       'stopped', COUNT(*) FILTER(WHERE br.outcome IN ('cancelled','interrupted')),
                       'finished', COUNT(*) FILTER(WHERE br.outcome IN ('done','failed','cancelled','interrupted')),
                       'durationMs', coalesce(SUM(MAX(0, br.finished_at - br.started_at - br.waited_ms)) FILTER(WHERE br.finished_at IS NOT NULL AND br.finished_at>=br.started_at), 0),
                       'durationCount', COUNT(*) FILTER(WHERE br.finished_at IS NOT NULL AND br.finished_at>=br.started_at),
                       'activeBots', COUNT(DISTINCT br.bot_id),
                       'tasks', COUNT(DISTINCT br.task_id)
                     )
                     FROM bot_runs br
                     WHERE br.started_at>=?1 AND br.started_at<?2 AND (?3 IS NULL OR br.agent=?3)",
                    params![s, u, agent],
                    |r| r.get::<_, String>(0),
                )
                .ok()
                .and_then(|raw| serde_json::from_str(&raw).ok())
                .unwrap_or_else(|| json!({}));

            let finished = k["finished"].as_i64().unwrap_or(0);
            let completed = k["completed"].as_i64().unwrap_or(0);
            let dur_ms = k["durationMs"].as_i64().unwrap_or(0);
            let dur_count = k["durationCount"].as_i64().unwrap_or(0);
            k["reliability"] = if finished > 0 {
                json!(completed as f64 * 100.0 / finished as f64)
            } else {
                Value::Null
            };
            k["avgSeconds"] = if dur_count > 0 {
                json!(dur_ms as f64 / dur_count as f64 / 1000.0)
            } else {
                Value::Null
            };

            let messages: i64 = conn.query_row(
                "SELECT COUNT(*) FROM messages m
                 JOIN conversations c ON c.id=m.conversation_id
                 JOIN bots b ON b.project_id=c.project_id
                 WHERE m.created_at>=?1 AND m.created_at<?2
                   AND (?3 IS NULL OR m.agent=?3)",
                params![s, u, agent],
                |r| r.get(0),
            )?;
            let artifacts: i64 = conn.query_row(
                "SELECT COUNT(*) FROM bot_turn_artifacts a
                 WHERE a.created_at>=?1 AND a.created_at<?2
                   AND (?3 IS NULL OR EXISTS(SELECT 1 FROM bot_runs br WHERE br.task_id=a.task_id AND br.agent=?3))",
                params![s, u, agent],
                |r| r.get(0),
            )?;
            let tasks_done: i64 = conn.query_row(
                "SELECT COUNT(DISTINCT t.id) FROM bot_tasks t
                 JOIN bot_runs br ON br.task_id=t.id
                 WHERE br.started_at>=?1 AND br.started_at<?2 AND (?3 IS NULL OR br.agent=?3) AND t.state='done'",
                params![s, u, agent],
                |r| r.get(0),
            )?;
            let tasks_failed: i64 = conn.query_row(
                "SELECT COUNT(DISTINCT t.id) FROM bot_tasks t
                 JOIN bot_runs br ON br.task_id=t.id
                 WHERE br.started_at>=?1 AND br.started_at<?2 AND (?3 IS NULL OR br.agent=?3) AND t.state IN ('failed','review')",
                params![s, u, agent],
                |r| r.get(0),
            )?;
            let tasks_stopped: i64 = conn.query_row(
                "SELECT COUNT(DISTINCT t.id) FROM bot_tasks t
                 JOIN bot_runs br ON br.task_id=t.id
                 WHERE br.started_at>=?1 AND br.started_at<?2 AND (?3 IS NULL OR br.agent=?3) AND t.state='cancelled'",
                params![s, u, agent],
                |r| r.get(0),
            )?;
            k["messages"] = json!(messages);
            k["artifacts"] = json!(artifacts);
            k["tasksCompleted"] = json!(tasks_done);
            k["tasksFailed"] = json!(tasks_failed);
            k["tasksStopped"] = json!(tasks_stopped);
            Ok(k)
        };

        let bot_models = |s: i64, u: i64| -> Result<Vec<Value>> {
            let sql = format!(
                "SELECT json_object(
                   'agent', br.agent,
                   'model', coalesce(br.model, ''),
                   'turns', COUNT(*),
                   'completed', COUNT(*) FILTER(WHERE br.outcome='done'),
                   'finished', COUNT(*) FILTER(WHERE br.outcome IN ('done','failed','cancelled','interrupted')),
                   'durationMs', coalesce(SUM(MAX(0, br.finished_at - br.started_at - br.waited_ms)) FILTER(WHERE br.finished_at IS NOT NULL AND br.finished_at>=br.started_at), 0),
                   'durationCount', COUNT(*) FILTER(WHERE br.finished_at IS NOT NULL AND br.finished_at>=br.started_at),
                   'fresh', coalesce(SUM(r.fresh), 0),
                   'freshCount', COUNT(r.fresh),
                   'cacheRead', coalesce(SUM(r.cache_read), 0),
                   'cacheWrite', coalesce(SUM(r.cache_write), 0),
                   'output', coalesce(SUM(r.output), 0),
                   'outputCount', COUNT(r.output),
                   'partial', COUNT(*) FILTER(WHERE r.partial=1),
                   'legacy', coalesce(SUM(r.legacy), 0)
                 )
                 FROM bot_runs br
                 LEFT JOIN run_insights r ON r.message_id=br.message_id AND r.duplicate=0
                 WHERE br.started_at>=?1 AND br.started_at<?2 AND (?3 IS NULL OR br.agent=?3)
                 GROUP BY br.agent, br.model
                 ORDER BY COUNT(*) DESC, br.agent, br.model"
            );
            let mut stmt = conn.prepare(&sql)?;
            let mut out: Vec<Value> = stmt
                .query_map(params![s, u, agent], |r| r.get::<_, String>(0))?
                .map(|r| Ok(serde_json::from_str(&r?)?))
                .collect::<Result<_>>()?;
            for row in &mut out {
                let finished = row["finished"].as_i64().unwrap_or(0);
                let durations = row["durationCount"].as_i64().unwrap_or(0);
                row["successRate"] = if finished > 0 {
                    json!(row["completed"].as_i64().unwrap_or(0) as f64 * 100.0 / finished as f64)
                } else {
                    Value::Null
                };
                row["avgSeconds"] = if durations > 0 {
                    json!(row["durationMs"].as_i64().unwrap_or(0) as f64 / durations as f64 / 1000.0)
                } else {
                    Value::Null
                };
            }
            Ok(out)
        };

        let daily: Vec<Value> = {
            let mut stmt = conn.prepare(&format!(
                "SELECT json_object(
                   'day', ((br.started_at+?4)/{DAY})*{DAY}-?4,
                   'agent', br.agent,
                   'model', coalesce(br.model, ''),
                   'turns', COUNT(*),
                   'fresh', coalesce(SUM(r.fresh), 0),
                   'freshCount', COUNT(r.fresh),
                   'cacheRead', coalesce(SUM(r.cache_read), 0),
                   'cacheWrite', coalesce(SUM(r.cache_write), 0),
                   'output', coalesce(SUM(r.output), 0),
                   'outputCount', COUNT(r.output),
                   'partial', COUNT(*) FILTER(WHERE r.partial=1),
                   'legacy', coalesce(SUM(r.legacy), 0)
                 )
                 FROM bot_runs br
                 LEFT JOIN run_insights r ON r.message_id=br.message_id AND r.duplicate=0
                 WHERE br.started_at>=?1 AND br.started_at<?2 AND (?3 IS NULL OR br.agent=?3)
                 GROUP BY (br.started_at+?4)/{DAY}, br.agent, br.model
                 ORDER BY 1"
            ))?;
            let out = stmt.query_map(params![since, until, agent, filter.offset_ms], |r| r.get::<_, String>(0))?;
            out.map(|r| Ok(serde_json::from_str(&r?)?)).collect::<Result<_>>()?
        };

        let bots: Vec<Value> = {
            let mut stmt = conn.prepare(
                "SELECT b.id, b.name, b.avatar,
                        COUNT(br.id) AS turns,
                        COUNT(br.id) FILTER(WHERE br.outcome='done') AS completed,
                        COUNT(br.id) FILTER(WHERE br.outcome='failed') AS failed,
                        COUNT(br.id) FILTER(WHERE br.outcome IN ('cancelled','interrupted')) AS stopped,
                        coalesce(SUM(MAX(0, br.finished_at - br.started_at - br.waited_ms)) FILTER(WHERE br.finished_at IS NOT NULL AND br.finished_at>=br.started_at), 0) AS duration_ms,
                        COUNT(br.id) FILTER(WHERE br.finished_at IS NOT NULL AND br.finished_at>=br.started_at) AS duration_count,
                        MAX(br.started_at) AS last_used_at,
                        (SELECT COUNT(*) FROM bot_turn_artifacts a WHERE a.bot_id=b.id AND a.created_at>=?1 AND a.created_at<?2) AS artifacts
                 FROM bots b
                 JOIN bot_runs br ON br.bot_id=b.id
                 WHERE br.started_at>=?1 AND br.started_at<?2 AND (?3 IS NULL OR br.agent=?3)
                 GROUP BY b.id
                 ORDER BY turns DESC, last_used_at DESC, b.name",
            )?;
            let rows_it = stmt.query_map(params![since, until, agent], |r| {
                let id: String = r.get(0)?;
                let name: String = r.get(1)?;
                let avatar_raw: String = r.get(2)?;
                let turns: i64 = r.get(3)?;
                let completed: i64 = r.get(4)?;
                let failed: i64 = r.get(5)?;
                let stopped: i64 = r.get(6)?;
                let duration_ms: i64 = r.get(7)?;
                let duration_count: i64 = r.get(8)?;
                let last_used_at: Option<i64> = r.get(9)?;
                let artifacts: i64 = r.get(10)?;
                let avatar: Value = serde_json::from_str(&avatar_raw).unwrap_or(Value::Null);
                let avg_seconds = if duration_count > 0 {
                    json!(duration_ms as f64 / duration_count as f64 / 1000.0)
                } else {
                    Value::Null
                };
                Ok(json!({
                    "botId": id,
                    "name": name,
                    "avatar": avatar,
                    "turns": turns,
                    "completed": completed,
                    "failed": failed,
                    "stopped": stopped,
                    "durationMs": duration_ms,
                    "avgSeconds": avg_seconds,
                    "artifacts": artifacts,
                    "lastUsedAt": last_used_at,
                }))
            })?;
            rows_it.collect::<rusqlite::Result<Vec<_>>>()?
        };

        let room_messages: i64 = conn.query_row(
            "SELECT COUNT(*) FROM bot_room_messages WHERE created_at>=?1 AND created_at<?2",
            params![since, until],
            |r| r.get(0),
        )?;
        let active_rooms: i64 = conn.query_row(
            "SELECT COUNT(DISTINCT room_id) FROM bot_room_messages WHERE created_at>=?1 AND created_at<?2",
            params![since, until],
            |r| r.get(0),
        )?;
        let team_runs: Value = conn
            .query_row(
                "SELECT json_object(
                   'total', COUNT(*),
                   'completed', COUNT(*) FILTER(WHERE state='done'),
                   'stopped', COUNT(*) FILTER(WHERE state='stopped'),
                   'failed', COUNT(*) FILTER(WHERE state='failed'),
                   'running', COUNT(*) FILTER(WHERE state IN ('running','paused'))
                 ) FROM bot_room_team_runs WHERE created_at>=?1 AND created_at<?2",
                params![since, until],
                |r| r.get::<_, String>(0),
            )
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_else(|| json!({ "total": 0, "completed": 0, "stopped": 0, "failed": 0, "running": 0 }));
        let delegations: Value = conn
            .query_row(
                "SELECT json_object(
                   'total', COUNT(*),
                   'completed', COUNT(*) FILTER(WHERE status='done'),
                   'failed', COUNT(*) FILTER(WHERE status='failed'),
                   'cancelled', COUNT(*) FILTER(WHERE status IN ('cancelled','rejected')),
                   'pending', COUNT(*) FILTER(WHERE status IN ('pending_confirm','running'))
                 ) FROM bot_delegations WHERE created_at>=?1 AND created_at<?2",
                params![since, until],
                |r| r.get::<_, String>(0),
            )
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_else(|| json!({ "total": 0, "completed": 0, "failed": 0, "cancelled": 0, "pending": 0 }));
        let enabled_routines: i64 = conn.query_row(
            "SELECT COUNT(*) FROM bot_routines WHERE enabled=1",
            [],
            |r| r.get(0),
        )?;
        let routine_runs: i64 = conn.query_row(
            "SELECT COUNT(*) FROM bot_tasks WHERE source LIKE 'schedule:%' AND created_at>=?1 AND created_at<?2",
            params![since, until],
            |r| r.get(0),
        )?;

        let current = bot_kpis(since, until)?;
        let model_rows = bot_models(since, until)?;
        let has_token_metrics = model_rows.iter().any(|m| {
            m["freshCount"].as_i64().unwrap_or(0) > 0 || m["outputCount"].as_i64().unwrap_or(0) > 0
        });
        let (previous, previous_models) = match w.previous {
            Some((ps, pu)) => (bot_kpis(ps, pu)?, json!(bot_models(ps, pu)?)),
            None => (Value::Null, Value::Null),
        };

        Ok(json!({
            "range": { "since": since, "until": until, "previousSince": w.previous.map(|p| p.0), "previousUntil": w.previous.map(|p| p.1) },
            "kpis": current,
            "previousKpis": previous,
            "models": model_rows,
            "previousModels": previous_models,
            "daily": daily,
            "bots": bots,
            "hasTokenMetrics": has_token_metrics,
            "activity": {
                "activeRooms": active_rooms,
                "roomMessages": room_messages,
                "teamRuns": team_runs,
                "workflows": team_runs,
                "delegations": delegations,
                "routines": { "enabled": enabled_routines, "runs": routine_runs },
            },
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_765_000_000_000; // instante fijo
    fn today() -> i64 { NOW.div_euclid(DAY) * DAY }

    fn fixture() -> Db {
        let db = Db::open_memory().unwrap();
        db.create_project("pa", "Alfa", "C:/qa/alfa").unwrap();
        db.create_project("pb", "Beta", "C:/qa/beta").unwrap();
        db.create_conversation("ca", "pa", Some("A")).unwrap();
        db.create_conversation("cb", "pb", Some("B")).unwrap();
        let conn = db.conn.lock();
        let mut seq = 0;
        let mut add = |cid: &str, agent: &str, model: &str, status: &str, at: i64, metrics: &str, items: &str, details: &str| {
            seq += 1;
            let id = format!("m{seq}");
            conn.execute(
                "INSERT INTO messages(id,conversation_id,seq,role,agent,model,status,items,created_at,completed_at)
                 VALUES(?1,?2,?3,'assistant',?4,?5,?6,?7,?8,?9)",
                params![id, cid, seq, agent, model, status, items, at, at + 4_000],
            ).unwrap();
            conn.execute("UPDATE run_insights SET metrics=?2,details=?3,observed_end=?4 WHERE message_id=?1",
                params![id, metrics, details, at + 4_000]).unwrap();
        };
        let tokens = r#"{"inputTokens":1000,"freshInputTokens":400,"cachedInputTokens":600,"outputTokens":100}"#;
        let tools = r#"[{"id":"t1","kind":"command"},{"id":"t2","kind":"tool","tool":"Read"},{"id":"t3","kind":"file_change"},{"id":"orchestrator-executor","kind":"notice"}]"#;
        // Hoy: dos de Claude en Alfa (una agotó la cuota), una de Codex en Beta.
        add("ca", "claude", "haiku", "done", today() + 1_000, tokens, tools, "{}");
        add("ca", "claude", "haiku", "failed", today() + 2_000, "{}", "[]", r#"{"usageLimitExceeded":true}"#);
        add("cb", "codex", "gpt-6-luna", "done", today() + 3_000, tokens, r#"[{"id":"x","kind":"command"}]"#, "{}");
        // Ayer: una de Google en Beta (periodo anterior de «Hoy»).
        add("cb", "google", "gemini-4-neon-high", "done", today() - DAY + 1_000, tokens, "[]", "{}");
        drop(conn);
        db
    }

    fn filter(range: &str, provider: Option<&str>, project: Option<&str>) -> StatsFilter {
        StatsFilter { range: range.into(), provider: provider.map(Into::into), project_id: project.map(Into::into), now: NOW, offset_ms: 0 }
    }

    #[test]
    fn ventanas_y_periodo_anterior_equivalente() {
        let w = window("today", NOW, 0).unwrap();
        assert_eq!(w.since, today());
        let (ps, pu) = w.previous.unwrap();
        assert_eq!(ps, today() - DAY);
        assert_eq!(pu - ps, w.until - w.since);
        let w7 = window("7d", NOW, 0).unwrap();
        assert_eq!(w7.since, today() - 6 * DAY);
        assert_eq!(w7.previous.unwrap().0, today() - 13 * DAY);
        assert!(window("all", NOW, 0).unwrap().previous.is_none());
        assert!(window("90d", NOW, 0).is_err());
        // Un desplazamiento local mueve el inicio del día.
        assert_eq!(window("today", NOW, 3_600_000).unwrap().since, (NOW + 3_600_000).div_euclid(DAY) * DAY - 3_600_000);
    }

    #[test]
    fn kpis_fiabilidad_y_periodo_anterior() {
        let db = fixture();
        let v = db.stats_overview(&filter("today", None, None)).unwrap();
        assert_eq!(v["kpis"]["turns"], 3);
        assert_eq!(v["kpis"]["sessions"], 2);
        assert_eq!(v["kpis"]["quota"], 1);
        // 2 completados sin fallo ni cuota de 3 terminados.
        let reliability = v["kpis"]["reliability"].as_f64().unwrap();
        assert!((reliability - 200.0 / 3.0).abs() < 1e-9);
        assert_eq!(v["kpis"]["top"]["agent"], "claude");
        assert_eq!(v["previousKpis"]["turns"], 1);
        assert_eq!(v["previousModels"][0]["agent"], "google");
    }

    #[test]
    fn filtra_por_proveedor_y_proyecto() {
        let db = fixture();
        let codex = db.stats_overview(&filter("today", Some("codex"), None)).unwrap();
        assert_eq!(codex["kpis"]["turns"], 1);
        assert_eq!(codex["models"].as_array().unwrap().len(), 1);
        let alfa = db.stats_overview(&filter("all", None, Some("pa"))).unwrap();
        assert_eq!(alfa["kpis"]["turns"], 2);
        assert_eq!(alfa["projects"].as_array().unwrap().len(), 1);
        assert_eq!(alfa["projects"][0]["project"], "Alfa");
        assert!(alfa["previousKpis"].is_null());
        assert!(db.stats_overview(&filter("today", Some("gemini"), None)).is_err());
    }

    #[test]
    fn modelos_serie_diaria_y_herramientas() {
        let db = fixture();
        let v = db.stats_overview(&filter("7d", None, None)).unwrap();
        let haiku = v["models"].as_array().unwrap().iter().find(|m| m["model"] == "haiku").unwrap();
        assert_eq!(haiku["turns"], 2);
        assert_eq!(haiku["successRate"].as_f64().unwrap(), 50.0);
        assert_eq!(haiku["avgSeconds"].as_f64().unwrap(), 4.0);
        assert_eq!(haiku["fresh"], 400);
        assert_eq!(haiku["cacheRead"], 600);
        let days: std::collections::BTreeSet<i64> = v["daily"].as_array().unwrap().iter().map(|d| d["day"].as_i64().unwrap()).collect();
        assert_eq!(days.into_iter().collect::<Vec<_>>(), vec![today() - DAY, today()]);
        let tools: std::collections::HashMap<String, i64> = v["tools"].as_array().unwrap().iter()
            .map(|t| (t["category"].as_str().unwrap().to_owned(), t["count"].as_i64().unwrap())).collect();
        assert_eq!(tools["terminal"], 2);
        assert_eq!(tools["read"], 1);
        assert_eq!(tools["edit"], 1);
        assert_eq!(tools["orchestrator"], 1);
        assert_eq!(v["projectModels"].as_array().unwrap().len(), 3);
    }

    #[test]
    fn no_cambia_la_version_del_esquema() {
        let db = fixture();
        db.stats_overview(&filter("30d", None, None)).unwrap();
        let version: i64 = db.conn.lock().pragma_query_value(None, "user_version", |r| r.get(0)).unwrap();
        assert_eq!(version, crate::db::SCHEMA_VERSION);
        assert_eq!(crate::db::SCHEMA_VERSION, 2);
    }

    #[test]
    fn estadisticas_de_bots_aisladas_sin_contaminar_chat() {
        let db = fixture();
        let bot_a = db.create_bot("ba", "C:/bots/ba/work", &crate::db::bots::tests::input("Lía")).unwrap();
        let bot_b = db.create_bot("bb", "C:/bots/bb/work", &crate::db::bots::tests::input("Nilo")).unwrap();
        let conv_a = db.ensure_bot_conversation(&bot_a).unwrap();

        let t1 = db.add_bot_task(&bot_a.id, "Analiza informe", &[]).unwrap();
        let t2 = db.add_bot_task_with_source(&bot_b.id, "schedule:r1", "Rutina diaria", &[]).unwrap();
        let conn = db.conn.lock();
        // Mensajes y runs de bots hoy (uno completado con tokens, otro fallido sin tokens).
        conn.execute(
            "INSERT INTO messages(id,conversation_id,seq,role,agent,model,status,items,created_at,completed_at)
             VALUES('bm1',?1,1,'assistant','claude','haiku','done','[]',?2,?3)",
            params![conv_a, today() + 5_000, today() + 15_000],
        ).unwrap();
        conn.execute(
            "UPDATE run_insights SET metrics=?1,observed_end=?2 WHERE message_id='bm1'",
            params![r#"{"inputTokens":500,"freshInputTokens":300,"cachedInputTokens":200,"outputTokens":80}"#, today() + 15_000],
        ).unwrap();
        conn.execute(
            "INSERT INTO bot_runs(id,task_id,bot_id,message_id,turn,reason,agent,model,outcome,had_effects,auto_denied,waited_ms,started_at,finished_at)
             VALUES('br1',?1,?2,'bm1',1,'start','claude','haiku','done',1,0,2000,?3,?4)",
            params![t1.id, bot_a.id, today() + 5_000, today() + 15_000],
        ).unwrap();
        conn.execute(
            "INSERT INTO bot_runs(id,task_id,bot_id,message_id,turn,reason,agent,model,outcome,failure,had_effects,auto_denied,waited_ms,started_at,finished_at)
             VALUES('br2',?1,?2,NULL,1,'start','codex','gpt-6-luna','failed','network',0,0,0,?3,?4)",
            params![t2.id, bot_b.id, today() + 20_000, today() + 26_000],
        ).unwrap();
        conn.execute(
            "INSERT INTO bot_turn_artifacts(id,bot_id,task_id,message_id,path,size,modified_at,created_at)
             VALUES('art1',?1,?2,'bm1','entregas/resumen.md',120,?3,?3)",
            params![bot_a.id, t1.id, today() + 15_000],
        ).unwrap();
        drop(conn);

        // Sala + encargo cooperativo + delegación + rutina en el mismo periodo.
        let room = db.create_bot_room("Mesa", &[bot_a.id.clone(), bot_b.id.clone()]).unwrap();
        db.add_bot_room_message(&room.id, "user", None, None, "Hola", &[], &[]).unwrap();
        let tr = db.create_room_team_run(&room.id, "Plan", &[], &bot_a.id, 10).unwrap();
        db.update_room_team_run(&tr.id, &bot_a.id, None, None, 0, 10, &std::collections::HashMap::new(), &[], "done", None, None, None).unwrap();
        db.create_bot_delegation(&bot_a.id, &bot_b.id, &t1.id, Some(&room.id), 1, "Revisa", &[], true, None, &[bot_a.id.clone(), bot_b.id.clone()], "done").unwrap();
        db.create_bot_routine(&bot_b.id, &crate::db::bots::BotRoutineInput {
            name: "Mañana".into(), prompt: "Resumen".into(), kind: "daily".into(),
            schedule_time: Some("09:00".into()), interval_minutes: None, watch_target: None, enabled: true,
        }, None, None).unwrap();

        // Ajustamos timestamps de sala/encargo/delegación/rutina a `today() + 10_000` para el filtro fijo `NOW`.
        {
            let conn = db.conn.lock();
            conn.execute("UPDATE bot_room_messages SET created_at=?1", [today() + 10_000]).unwrap();
            conn.execute("UPDATE bot_room_team_runs SET created_at=?1, finished_at=?1", [today() + 10_000]).unwrap();
            conn.execute("UPDATE bot_delegations SET created_at=?1, finished_at=?1", [today() + 10_000]).unwrap();
            conn.execute("UPDATE bot_tasks SET created_at=?1 WHERE id=?2", params![today() + 10_000, t2.id]).unwrap();
        }

        // 1) Chat NO se contamina: sigue viendo exactamente sus 3 turnos de hoy.
        let chat = db.stats_overview(&filter("today", None, None)).unwrap();
        assert_eq!(chat["kpis"]["turns"], 3);

        // 2) Bots ve únicamente sus 2 turnos, tiempo real sin esperas (8s + 6s = 14s), 1 artefacto, 2 bots y actividad.
        let bots = db.bots_stats_overview(&filter("today", None, None)).unwrap();
        assert_eq!(bots["kpis"]["turns"], 2);
        assert_eq!(bots["kpis"]["completed"], 1);
        assert_eq!(bots["kpis"]["failed"], 1);
        assert_eq!(bots["kpis"]["durationMs"], 14_000);
        assert_eq!(bots["kpis"]["avgSeconds"], 7.0);
        assert_eq!(bots["kpis"]["artifacts"], 1);
        assert_eq!(bots["kpis"]["messages"], 1);
        assert_eq!(bots["hasTokenMetrics"], true);
        assert_eq!(bots["bots"].as_array().unwrap().len(), 2);
        assert_eq!(bots["activity"]["roomMessages"], 1);
        assert_eq!(bots["activity"]["teamRuns"]["completed"], 1);
        assert_eq!(bots["activity"]["workflows"]["completed"], 1);
        assert_eq!(bots["activity"]["delegations"]["completed"], 1);
        assert_eq!(bots["activity"]["routines"]["enabled"], 1);
        assert_eq!(bots["activity"]["routines"]["runs"], 1);

        // 3) Si filtramos solo por Codex (sin métricas de tokens), `hasTokenMetrics` es false (no inventa ceros).
        let codex_only = db.bots_stats_overview(&filter("today", Some("codex"), None)).unwrap();
        assert_eq!(codex_only["kpis"]["turns"], 1);
        assert_eq!(codex_only["hasTokenMetrics"], false);
    }
}
