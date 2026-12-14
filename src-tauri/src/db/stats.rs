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
    AND NOT EXISTS(SELECT 1 FROM bots b WHERE b.project_id=p.id)";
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
}
