//! Proyección local, indexada por mensaje asistente. La cola y Steer conservan
//! sus propias tablas y solo el despacho crea un mensaje asistente.

use super::Db;
use anyhow::Result;
use rusqlite::{params, Connection, OptionalExtension};
use serde::Deserialize;
use serde_json::{json, Value};

pub(super) fn migrate(conn: &Connection) -> Result<()> {
    if conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))? < 1 {
        conn.execute_batch(
            "CREATE TABLE run_insights (
               message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
               conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
               started_at INTEGER NOT NULL,
               details TEXT NOT NULL DEFAULT '{}',
               metrics TEXT NOT NULL DEFAULT '{}',
               provider_key TEXT UNIQUE,
               duplicate INTEGER NOT NULL DEFAULT 0,
               observed_end INTEGER,
               legacy INTEGER NOT NULL DEFAULT 0,
               input INTEGER GENERATED ALWAYS AS (json_extract(metrics,'$.inputTokens')) STORED,
               fresh INTEGER GENERATED ALWAYS AS (json_extract(metrics,'$.freshInputTokens')) STORED,
               cache_read INTEGER GENERATED ALWAYS AS (json_extract(metrics,'$.cachedInputTokens')) STORED,
               cache_write INTEGER GENERATED ALWAYS AS (json_extract(metrics,'$.cacheWriteInputTokens')) STORED,
               output INTEGER GENERATED ALWAYS AS (json_extract(metrics,'$.outputTokens')) STORED,
               cost_estimated REAL GENERATED ALWAYS AS (CASE WHEN json_extract(metrics,'$.costKind')='estimate' THEN json_extract(metrics,'$.costUsd') END) STORED,
               cost_reported REAL GENERATED ALWAYS AS (CASE WHEN json_extract(metrics,'$.costKind')='reported' THEN json_extract(metrics,'$.costUsd') END) STORED,
               partial INTEGER GENERATED ALWAYS AS (coalesce(json_extract(metrics,'$.partial'),0)) STORED
             );
             CREATE INDEX run_insights_time ON run_insights(started_at);
             CREATE INDEX run_insights_conversation ON run_insights(conversation_id,started_at);
             CREATE TABLE insight_claude_requests (
               session_id TEXT NOT NULL, request_id TEXT NOT NULL,
               message_id TEXT NOT NULL REFERENCES run_insights(message_id) ON DELETE CASCADE,
               PRIMARY KEY(session_id,request_id)
             );
             CREATE INDEX insight_claude_requests_message ON insight_claude_requests(message_id);
             INSERT OR IGNORE INTO run_insights(message_id,conversation_id,started_at,legacy,observed_end)
               SELECT id,conversation_id,created_at,1,
                      CASE WHEN status IN ('done','failed','cancelled') THEN completed_at END
               FROM messages WHERE role='assistant' AND agent IN ('claude','codex','google');
             CREATE TRIGGER run_insights_insert AFTER INSERT ON messages
               WHEN NEW.role='assistant' AND NEW.agent IN ('claude','codex','google')
             BEGIN
               INSERT OR IGNORE INTO run_insights(message_id,conversation_id,started_at)
               VALUES(NEW.id,NEW.conversation_id,NEW.created_at);
             END;
             PRAGMA user_version = 1;",
        )?;
    }
    ensure_google_insights(conn)?;
    recalculate_google_delta_usage(conn)?;
    Ok(())
}

const GOOGLE_DELTA_MIGRATION_KEY: &str = "migrations.googleDeltaUsageV1";

fn non_neg_num(v: &Value) -> Option<i64> {
    v.as_i64().filter(|n| *n >= 0)
}

/// Migración idempotente (marcada en `settings`, sin subir `SCHEMA_VERSION`) que sanea las filas
/// multi-turno previas de Google donde `agy` informó totales acumulados de sesión en lugar del delta
/// de cada turno. Actualiza `run_insights.metrics` (y sus columnas generadas) y `messages.usage`.
fn recalculate_google_delta_usage(conn: &Connection) -> Result<()> {
    let done: Option<String> = conn
        .query_row("SELECT value FROM settings WHERE key=?1", [GOOGLE_DELTA_MIGRATION_KEY], |r| r.get(0))
        .optional()?;
    if done.as_deref() == Some("true") {
        return Ok(());
    }
    let has_google: bool = conn
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM messages WHERE role = 'assistant' AND agent = 'google')",
            [],
            |r| r.get(0),
        )?;
    if !has_google {
        return Ok(());
    }
    conn.execute_batch("SAVEPOINT google_delta_usage_v1;")?;
    let outcome = (|| -> Result<()> {
        let mut stmt = conn.prepare(
            "SELECT m.id, m.conversation_id, m.usage, COALESCE(r.metrics, '{}')
             FROM messages m
             LEFT JOIN run_insights r ON r.message_id = m.id
             WHERE m.role = 'assistant' AND m.agent = 'google'
             ORDER BY m.conversation_id ASC, m.seq ASC",
        )?;
        let rows: Vec<(String, String, String, String)> = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        drop(stmt);

        let mut prev_by_session: std::collections::HashMap<(String, String), Value> = std::collections::HashMap::new();
        for (msg_id, conv_id, raw_msg_usage, raw_insight_metrics) in rows {
            let parsed_insight = serde_json::from_str::<Value>(&raw_insight_metrics)
                .ok()
                .filter(|v| v.as_object().is_some_and(|o| !o.is_empty()));
            let parsed_msg = serde_json::from_str::<Value>(&raw_msg_usage)
                .ok()
                .filter(|v| v.as_object().is_some_and(|o| !o.is_empty()));
            let Some(mut metrics) = parsed_insight.or(parsed_msg) else { continue };
            let Some(sid) = metrics["sessionId"].as_str().filter(|s| !s.is_empty()).map(str::to_owned) else {
                continue;
            };
            if non_neg_num(&metrics["inputTokens"]).is_none() {
                continue;
            }
            let key = (conv_id, sid);
            // Fila ya migrada o creada con contabilidad delta: actualiza la línea base sin volver a restar.
            if metrics["sessionTotal"].is_object() {
                prev_by_session.insert(key, metrics["sessionTotal"].clone());
                continue;
            }
            // Corrige filas heredadas donde `cache_is_additive` restó `cache_read` de `input_tokens` frescos.
            if let Some(prev) = prev_by_session.get(&key) {
                repair_legacy_inclusive_agy_row(&mut metrics, prev);
            }
            let prev = prev_by_session.get(&key).cloned();
            let _ = crate::agents::google::apply_session_delta(&mut metrics, prev.as_ref());
            prev_by_session.insert(key, metrics["sessionTotal"].clone());
            let encoded = metrics.to_string();
            conn.execute("UPDATE run_insights SET metrics=?2 WHERE message_id=?1", params![msg_id, encoded])?;
            conn.execute("UPDATE messages SET usage=?2 WHERE id=?1", params![msg_id, encoded])?;
        }
        conn.execute(
            "INSERT OR REPLACE INTO settings(key, value) VALUES(?1, 'true')",
            [GOOGLE_DELTA_MIGRATION_KEY],
        )?;
        Ok(())
    })();
    match outcome {
        Ok(()) => {
            conn.execute_batch("RELEASE SAVEPOINT google_delta_usage_v1;")?;
            Ok(())
        }
        Err(err) => {
            let _ = conn.execute_batch("ROLLBACK TO SAVEPOINT google_delta_usage_v1; RELEASE SAVEPOINT google_delta_usage_v1;");
            Err(err)
        }
    }
}

/// Si una fila pre-1.0.39 tiene `turns`/`input`/`output` crecientes pero `freshInputTokens` menor que
/// el turno previo porque `cache_is_additive` restó `cachedInputTokens` de unos `input_tokens` ya
/// frescos, reconstruye su total acumulado real antes de calcular el delta.
fn repair_legacy_inclusive_agy_row(metrics: &mut Value, prev: &Value) {
    let num = |v: &Value, k: &str| non_neg_num(&v[k]);
    let (Some(cur_in), Some(cur_fresh), Some(cur_cached)) = (
        num(metrics, "inputTokens"),
        num(metrics, "freshInputTokens"),
        num(metrics, "cachedInputTokens"),
    ) else { return };
    let cur_write = num(metrics, "cacheWriteInputTokens").unwrap_or(0);
    let (Some(prev_in), Some(prev_fresh)) = (num(prev, "inputTokens"), num(prev, "freshInputTokens")) else {
        return;
    };
    let prev_cached = num(prev, "cachedInputTokens").unwrap_or(0);
    let turns_ok = match (num(metrics, "turns"), num(prev, "turns")) {
        (Some(c), Some(p)) => c >= p,
        _ => true,
    };
    let out_ok = match (num(metrics, "outputTokens"), num(prev, "outputTokens")) {
        (Some(c), Some(p)) => c >= p,
        _ => true,
    };
    if turns_ok
        && out_ok
        && cur_in >= prev_in
        && cur_cached > prev_cached
        && cur_fresh < prev_fresh
        && cur_in >= prev_fresh
        && cur_fresh.saturating_add(cur_cached).saturating_add(cur_write) == cur_in
    {
        if let Some(full_input) = cur_in.checked_add(cur_cached).and_then(|v| v.checked_add(cur_write)) {
            metrics["freshInputTokens"] = json!(cur_in);
            metrics["inputTokens"] = json!(full_input);
            if let Some(out) = num(metrics, "outputTokens") {
                if let Some(comp) = full_input.checked_add(out) {
                    let prev_tot = num(metrics, "totalTokens").unwrap_or(0);
                    metrics["totalTokens"] = json!(prev_tot.max(comp));
                }
            }
        }
    }
}

/// Actualiza bases existentes (sin subir `SCHEMA_VERSION`) para que el trigger `run_insights_insert`
/// incluya `google` y recupera los turnos de Google previos que quedaron sin fila en `run_insights`.
fn ensure_google_insights(conn: &Connection) -> Result<()> {
    let sql: Option<String> = conn.query_row(
        "SELECT sql FROM sqlite_schema WHERE type='trigger' AND name='run_insights_insert'",
        [], |r| r.get(0),
    ).optional()?;
    if sql.as_deref().is_none_or(|s| !s.contains("'google'")) {
        conn.execute_batch(
            "DROP TRIGGER IF EXISTS run_insights_insert;
             CREATE TRIGGER run_insights_insert AFTER INSERT ON messages
               WHEN NEW.role='assistant' AND NEW.agent IN ('claude','codex','google')
             BEGIN
               INSERT OR IGNORE INTO run_insights(message_id,conversation_id,started_at)
               VALUES(NEW.id,NEW.conversation_id,NEW.created_at);
             END;",
        )?;
    }
    conn.execute_batch(
        "INSERT OR IGNORE INTO run_insights(message_id,conversation_id,started_at,metrics,observed_end)
         SELECT id,conversation_id,created_at,
                CASE WHEN json_valid(usage) AND json_extract(usage,'$.accountingVersion')=1 THEN usage ELSE '{}' END,
                CASE WHEN status IN ('done','failed','cancelled','interrupted') THEN completed_at END
         FROM messages
         WHERE role='assistant' AND agent='google'
           AND NOT EXISTS (SELECT 1 FROM run_insights r WHERE r.message_id=messages.id);",
    )?;
    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageScope {
    pub conversation_id: Option<String>,
    pub project_id: Option<String>,
    pub days: Option<i64>,
}

/// Serie temporal de Estadísticas: intervalos de `bucket_ms` desde `since` (ms), alineados a la
/// hora local con `offset_ms` (desplazamiento de la zona horaria respecto a UTC).
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineScope {
    pub since: i64,
    pub bucket_ms: i64,
    pub offset_ms: i64,
}

impl Db {
    /// Guarda solo el último plan de cada `source`: cada aviso trae la lista entera y conservar todas las
    /// revisiones hacía crecer la fila sin límite. Las filas anteriores con varias revisiones se siguen leyendo.
    pub fn record_plan(&self, id: &str, snapshot: &Value) -> Result<bool> {
        let mut snapshot = snapshot.clone();
        super::artifacts::scrub(&mut snapshot);
        for task in snapshot["tasks"].as_array_mut().into_iter().flatten().filter_map(Value::as_object_mut) {
            // La interfaz muestra siempre el título: repetirlo como descripción solo duplica el texto.
            if task.get("description").is_some_and(|d| task.get("title") == Some(d)) {
                task.remove("description");
            }
        }
        let conn = self.conn.lock();
        let Some(saved) = conn.query_row(
            "SELECT details->'$.plans' FROM run_insights
             WHERE message_id=?1 AND EXISTS(SELECT 1 FROM messages WHERE id=?1 AND status='running')",
            [id], |r| r.get::<_, Option<String>>(0),
        ).optional()? else { return Ok(false) };
        let saved: Vec<Value> = saved.map(|raw| serde_json::from_str(&raw)).transpose()?.unwrap_or_default();
        let source = snapshot["source"].clone();
        if let Some(last) = saved.iter().rfind(|plan| plan["source"] == source) {
            let mut last = last.clone();
            if let Some(plan) = last.as_object_mut() { plan.remove("receivedAt"); }
            if last == snapshot { return Ok(false); }
        }
        snapshot["receivedAt"] = json!(crate::util::now_ms());
        let mut plans: Vec<Value> = saved.into_iter().filter(|plan| plan["source"] != source).collect();
        plans.push(snapshot);
        Ok(conn.execute(
            "UPDATE run_insights SET details=json_set(details,'$.plans',json(?2)) WHERE message_id=?1",
            params![id, Value::Array(plans).to_string()],
        )? != 0)
    }

    pub fn patch_insights(&self, id: &str, patch: &Value) -> Result<bool> {
        let mut patch = patch.clone();
        super::artifacts::scrub(&mut patch);
        Ok(self.conn.lock().execute(
            // `MATERIALIZED`: el parche se calcula una vez, no al comparar y otra vez al guardar.
            "WITH patched AS MATERIALIZED (
               SELECT message_id AS id, json_patch(details,?2) AS details FROM run_insights
               WHERE message_id=?1 AND EXISTS(SELECT 1 FROM messages WHERE id=?1 AND status='running'))
             UPDATE run_insights SET details=patched.details FROM patched
             WHERE message_id=patched.id AND run_insights.details<>patched.details",
            params![id, patch.to_string()],
        )? != 0)
    }

    // Una identidad nativa ya asociada a otro mensaje nunca vuelve a aportar métricas.
    pub fn bind_insights(&self, id: &str, key: &str) -> Result<bool> {
        let conn = self.conn.lock();
        let owner: Option<String> = conn.query_row(
            "SELECT message_id FROM run_insights WHERE provider_key=?1", [key], |r| r.get(0),
        ).optional()?;
        if let Some(owner) = owner {
            if owner != id {
                conn.execute("UPDATE run_insights SET duplicate=1,metrics='{}' WHERE message_id=?1", [id])?;
                return Ok(false);
            }
            return Ok(true);
        }
        Ok(conn.execute("UPDATE run_insights SET provider_key=?2 WHERE message_id=?1 AND provider_key IS NULL", params![id, key])? != 0)
    }

    pub fn claim_claude_request(&self, message: &str, session: &str, id: &str) -> Result<bool> {
        Ok(self.conn.lock().execute(
            "INSERT OR IGNORE INTO insight_claude_requests(session_id,request_id,message_id) VALUES(?1,?2,?3)",
            params![session,id,message],
        )? != 0)
    }

    pub fn checkpoint_metrics(&self, id: &str, usage: &Value) -> Result<bool> {
        Ok(self.conn.lock().execute(
            "UPDATE run_insights SET metrics=?2
             WHERE message_id=?1 AND metrics<>?2
               AND EXISTS(SELECT 1 FROM messages WHERE id=?1 AND status='running')",
            params![id, usage.to_string()],
        )? != 0)
    }

    pub fn previous_metrics(&self, id: &str, agent: &str) -> Result<Option<Value>> {
        let conn = self.conn.lock();
        let previous: Option<(String, String, String)> = conn.query_row(
            "SELECT r.metrics,m.usage,m.status FROM messages current
             JOIN messages m ON m.conversation_id=current.conversation_id AND m.seq<current.seq
             JOIN run_insights r ON r.message_id=m.id
             WHERE current.id=?1 AND m.agent=?2 AND m.role='assistant'
             ORDER BY m.seq DESC LIMIT 1",
            params![id, agent], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)),
        ).optional()?;
        Ok(previous.and_then(|(metrics, legacy, status)| {
            let mut v: Value = serde_json::from_str(&metrics).ok()?;
            if v.as_object()?.is_empty() {
                v = serde_json::from_str(&legacy).ok()?;
            }
            if v.is_object() {
                v["previousStatus"] = json!(status);
            }
            Some(v)
        }))
    }

    pub fn run_insights(&self, id: &str) -> Result<Option<Value>> {
        let row: Option<(String, String, bool)> = self.conn.lock().query_row(
            "SELECT details,metrics,legacy FROM run_insights WHERE message_id=?1",
            [id], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?)),
        ).optional()?;
        row.map(|(details, metrics, legacy)| -> Result<Value> {
            Ok(json!({
                "details": serde_json::from_str::<Value>(&details)?,
                "metrics": serde_json::from_str::<Value>(&metrics)?,
                "legacy": legacy,
            }))
        }).transpose()
    }

    pub fn insights_usage(&self, scope: &UsageScope, now: i64) -> Result<Vec<Value>> {
        let since = scope.days.filter(|n| matches!(n, 1 | 7 | 30)).map_or(0, |d| now - d * 86_400_000);
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT json_object(
              'agent',m.agent,'model',m.model,'projectId',p.id,'project',p.name,
              'conversationId',c.id,'conversation',c.title,
              'runs',COUNT(*),'completed',COUNT(*) FILTER(WHERE m.status='done'),
              'failed',COUNT(*) FILTER(WHERE m.status='failed'),
              'cancelled',COUNT(*) FILTER(WHERE m.status='cancelled'),
              'interrupted',COUNT(*) FILTER(WHERE m.status='interrupted'),
              'running',COUNT(*) FILTER(WHERE m.status='running'),
              'legacy',SUM(r.legacy),
              'partial',COUNT(*) FILTER(WHERE r.partial=1 OR (r.input IS NOT NULL AND m.status<>'done')),
              'durationMs',SUM(r.observed_end-r.started_at),'durationCount',COUNT(r.observed_end),
              'inputTokens',SUM(r.input),'inputCount',COUNT(r.input),
              'freshInputTokens',SUM(r.fresh),'freshCount',COUNT(r.fresh),
              'cachedInputTokens',SUM(r.cache_read),'cacheReadCount',COUNT(r.cache_read),
              'cacheWriteInputTokens',SUM(r.cache_write),'cacheWriteCount',COUNT(r.cache_write),
              'outputTokens',SUM(r.output),'outputCount',COUNT(r.output),
              'reportedUsd',SUM(r.cost_reported),'reportedCount',COUNT(r.cost_reported),
              'estimatedUsd',SUM(r.cost_estimated),'estimatedCount',COUNT(r.cost_estimated)
            ) FROM run_insights r
              JOIN messages m ON m.id=r.message_id
              JOIN conversations c ON c.id=r.conversation_id
              JOIN projects p ON p.id=c.project_id
            WHERE r.duplicate=0 AND r.started_at>=?1 AND (?2 IS NULL OR c.id=?2) AND (?3 IS NULL OR p.id=?3)
              AND NOT EXISTS(SELECT 1 FROM hidden_projects b WHERE b.project_id=p.id)
            GROUP BY p.id,c.id,m.agent,m.model
            ORDER BY COUNT(*) DESC,p.name,c.title,m.agent,m.model",
        )?;
        let rows = stmt.query_map(params![since, scope.conversation_id, scope.project_id], |r| r.get::<_, String>(0))?;
        rows.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
    }
}

impl Db {
    /// Turnos, tiempo, tokens y coste por intervalo y agente, de todos los proyectos. Solo suma lo
    /// registrado: cada medida lleva su número de turnos con dato para no presentar huecos como cero.
    pub fn insights_timeline(&self, scope: &TimelineScope) -> Result<Vec<Value>> {
        // DUO-AUD-0061: la interfaz pide intervalos UTC de 15 minutos y los agrupa en su zona local.
        let bucket = scope.bucket_ms.clamp(900_000, 31 * 86_400_000);
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT json_object(
              'bucket',((r.started_at+?3)/?2)*?2-?3,'agent',m.agent,
              'runs',COUNT(*),'completed',COUNT(*) FILTER(WHERE m.status='done'),
              'failed',COUNT(*) FILTER(WHERE m.status='failed'),
              'durationMs',SUM(r.observed_end-r.started_at),'durationCount',COUNT(r.observed_end),
              'inputTokens',SUM(r.input),'inputCount',COUNT(r.input),
              'freshInputTokens',SUM(r.fresh),'freshCount',COUNT(r.fresh),
              'cachedInputTokens',SUM(r.cache_read),'cacheReadCount',COUNT(r.cache_read),
              'cacheWriteInputTokens',SUM(r.cache_write),'cacheWriteCount',COUNT(r.cache_write),
              'outputTokens',SUM(r.output),'outputCount',COUNT(r.output),
              'reportedUsd',SUM(r.cost_reported),'reportedCount',COUNT(r.cost_reported),
              'estimatedUsd',SUM(r.cost_estimated),'estimatedCount',COUNT(r.cost_estimated)
            ) FROM run_insights r JOIN messages m ON m.id=r.message_id JOIN conversations c ON c.id=r.conversation_id
            WHERE r.duplicate=0 AND r.started_at>=?1
              AND NOT EXISTS(SELECT 1 FROM hidden_projects b WHERE b.project_id=c.project_id)
            GROUP BY (r.started_at+?3)/?2, m.agent
            ORDER BY (r.started_at+?3)/?2, m.agent",
        )?;
        let rows = stmt.query_map(params![scope.since.max(0), bucket, scope.offset_ms], |r| r.get::<_, String>(0))?;
        rows.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::SendRequest;

    #[test]
    fn migracion_preserva_historial_y_proyeccion_no_duplica_identidades() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::db::SCHEMA).unwrap();
        conn.execute_batch(crate::db::queue::SCHEMA).unwrap();
        // El fixture construye Db manualmente: incluye las tablas que init_schema crea al abrir.
        conn.execute_batch(crate::db::artifacts::SCHEMA).unwrap();
        conn.execute_batch(crate::db::bots::SCHEMA).unwrap();
        conn.execute_batch(
            "INSERT INTO projects VALUES('p','Proyecto','C:/qa',1,1);
             INSERT INTO conversations(id,project_id,title,created_at,updated_at) VALUES('c','p','Conversación',1,1);
             INSERT INTO messages(id,conversation_id,seq,role,agent,model,status,content,usage,created_at,completed_at)
             VALUES('old','c',1,'assistant','claude','m','done','Historial','{\"inputTokens\":156000}',1,10);
             INSERT INTO usage_log(conversation_id,agent,model,input_tokens,output_tokens,created_at)
             VALUES('c','claude','m',156000,90,10);",
        ).unwrap();
        crate::db::migrate(&conn).unwrap();
        crate::db::migrate(&conn).unwrap();
        let db = Db { dir: None, _owner: None, conn: parking_lot::Mutex::new(conn), pending_result_owner: "test".into() };
        assert_eq!(db.get_message("old").unwrap().content, "Historial");
        assert_eq!(db.usage_summary(0).unwrap()[0].input_tokens, 156000);
        assert_eq!(db.run_insights("old").unwrap().unwrap()["legacy"], true);

        let request = SendRequest {
            conversation_id: "c".into(), agent: "codex".into(), model: "m2".into(), effort: None,
            text: "Seguir".into(), attachments: vec![], speed: None, permissions: None, purpose: None, work_mode: None, approved_plan: None, review: None, provider_command: false, ahead_of_queue: false, interrupted: None,
        };
        let start = || db.start_messages(&request, None, &Value::Null, &[]).unwrap().unwrap().1.id;
        let id = start();
        let plan = json!({"source":"codex","tasks":[{"title":"A","status":"pending"}]});
        assert!(db.record_plan(&id, &plan).unwrap());
        assert!(!db.record_plan(&id, &plan).unwrap());
        let stored = db.run_insights(&id).unwrap().unwrap();
        let revisions = stored["details"]["plans"].as_array().unwrap();
        assert_eq!(revisions.len(), 1);
        assert!(revisions[0]["receivedAt"].as_i64().unwrap() > 0);
        assert!(db.bind_insights(&id, "native-turn").unwrap());
        assert!(db.bind_insights(&id, "native-turn").unwrap());
        let usage = json!({"accountingVersion":1,"inputTokens":500,"outputTokens":70,"cachedInputTokens":320});
        assert!(db.checkpoint_metrics(&id, &usage).unwrap());
        assert!(!db.checkpoint_metrics(&id, &usage).unwrap());
        db.finish_run("c", &id, None, "Listo", &json!([]), "done", None, &usage, None).unwrap();
        let replayed = start();
        assert!(!db.bind_insights(&replayed, "native-turn").unwrap());
        db.finish_run("c", &replayed, None, "Repetido", &json!([]), "done", None, &usage, None).unwrap();
        let rows = db.insights_usage(&UsageScope { conversation_id: Some("c".into()), project_id: None, days: None }, 100).unwrap();
        let codex = rows.iter().find(|r| r["agent"] == "codex").unwrap();
        assert_eq!(codex["runs"], 1);
        assert_eq!(codex["inputTokens"], 500);
        assert!(codex["estimatedUsd"].is_null());
        let legacy = rows.iter().find(|r| r["agent"] == "claude").unwrap();
        assert_eq!(legacy["legacy"], 1);
        assert!(legacy["inputTokens"].is_null());
        let timeline = db.insights_timeline(&TimelineScope { since: 0, bucket_ms: 86_400_000, offset_ms: 0 }).unwrap();
        let codex: Vec<_> = timeline.iter().filter(|r| r["agent"] == "codex").collect();
        assert_eq!(codex.len(), 1);
        assert_eq!(codex[0]["runs"], 1);
        assert_eq!(codex[0]["outputTokens"], 70);
        assert_eq!(codex[0]["bucket"].as_i64().unwrap() % 86_400_000, 0);
        // DUO-AUD-0061: la interfaz pide intervalos UTC de 15 minutos; un valor menor se acota a 15 min.
        for bucket in [900_000, 60_000] {
            let quarter = db.insights_timeline(&TimelineScope { since: 0, bucket_ms: bucket, offset_ms: 0 }).unwrap();
            let codex: Vec<_> = quarter.iter().filter(|r| r["agent"] == "codex").collect();
            assert_eq!(codex.len(), 1);
            assert_eq!(codex[0]["runs"], 1);
            assert_eq!(codex[0]["bucket"].as_i64().unwrap() % 900_000, 0);
        }
    }

    #[test]
    fn plan_conserva_solo_el_ultimo_por_fuente_y_lee_filas_antiguas() {
        let db = Db::open_memory().unwrap();
        db.create_project("p", "Planes", "C:/qa").unwrap();
        db.create_conversation("c", "p", None).unwrap();
        for id in ["m", "old"] {
            db.insert_message(id, "c", "assistant", Some("claude"), None, None, "", "running", &Value::Null, &json!([])).unwrap();
        }
        let plans = |id: &str| db.run_insights(id).unwrap().unwrap()["details"]["plans"].as_array().cloned().unwrap_or_default();
        let plan = |source: &str, status: &str| json!({ "source": source, "explanation": null, "tasks": [
            { "id": "1", "title": "Mismo texto", "description": "Mismo texto", "status": status },
            { "id": "2", "title": "Título", "description": "Detalle propio", "status": "pending" },
        ] });
        assert!(db.patch_insights("m", &json!({ "sessionId": "s" })).unwrap());
        for status in ["pending", "running", "completed"] {
            assert!(db.record_plan("m", &plan("A", status)).unwrap());
        }
        assert!(db.record_plan("m", &plan("B", "running")).unwrap());
        assert!(!db.record_plan("m", &plan("A", "completed")).unwrap(), "un plan idéntico no reescribe la fila");
        let saved = plans("m");
        assert_eq!(saved.iter().map(|p| p["source"].as_str().unwrap()).collect::<Vec<_>>(), ["A", "B"]);
        assert_eq!(saved[0]["tasks"][0], json!({ "id": "1", "title": "Mismo texto", "status": "completed" }));
        assert_eq!(saved[0]["tasks"][1]["description"], "Detalle propio");
        // Un parche posterior respeta los planes; el repetido no escribe.
        assert!(db.patch_insights("m", &json!({ "compacted": true, "sessionId": null })).unwrap());
        assert!(!db.patch_insights("m", &json!({ "compacted": true })).unwrap());
        let details = db.run_insights("m").unwrap().unwrap()["details"].clone();
        assert_eq!((details["compacted"].clone(), details.get("sessionId")), (json!(true), None));
        assert_eq!(plans("m"), saved);

        // Fila de una versión anterior: varias revisiones por fuente y descripciones repetidas.
        let mut legacy = Vec::new();
        for (source, status, at) in [("A", "pending", 1), ("B", "pending", 2), ("A", "running", 3)] {
            let mut p = plan(source, status);
            p["receivedAt"] = json!(at);
            legacy.push(p);
        }
        db.conn.lock().execute("UPDATE run_insights SET details=?1 WHERE message_id='old'", [json!({ "plans": legacy }).to_string()]).unwrap();
        assert_eq!(plans("old"), legacy, "se lee tal como se guardó");
        assert!(db.record_plan("old", &plan("A", "completed")).unwrap());
        let updated = plans("old");
        assert_eq!(updated.len(), 2);
        assert_eq!(updated[0], legacy[1], "la otra fuente queda intacta");
        assert_eq!(updated[1]["tasks"][0]["status"], "completed");

        // Terminado el turno, ni planes ni parches cambian su ficha.
        db.conn.lock().execute("UPDATE messages SET status='done'", []).unwrap();
        assert!(!db.record_plan("m", &plan("A", "pending")).unwrap());
        assert!(!db.patch_insights("m", &json!({ "compacted": false })).unwrap());
        assert_eq!(plans("m"), saved);
    }

    #[test]
    fn google_se_registra_en_run_insights_y_se_recuperan_turnos_previos() {
        let db = Db::open_memory().unwrap();
        let p = db.create_project("p-google", "Proyecto Google", "C:/qa").unwrap();
        let c = db.create_conversation("c-google", &p.id, Some("Google")).unwrap();
        let req = SendRequest {
            conversation_id: c.id.clone(), agent: "google".into(), model: "gemini-4-neon-high".into(), effort: Some("high".into()),
            text: "Hola".into(), attachments: vec![], speed: None, permissions: None, purpose: None, work_mode: None,
            approved_plan: None, review: None, provider_command: false, ahead_of_queue: false, interrupted: None,
        };
        let (_u, asst) = db.start_messages(&req, None, &Value::Null, &[]).unwrap().unwrap();
        let result = json!({
            "conversation_id": "g-sess-1", "status": "SUCCESS", "duration_seconds": 2.0, "num_turns": 1,
            "usage": { "input_tokens": 400, "cache_read_tokens": 800, "output_tokens": 90, "thinking_tokens": 15, "total_tokens": 1290 }
        });
        let usage = crate::agents::google::usage_metrics_for(&result, Some("g-sess-1"), Some("gemini-4-neon-high"), None);
        assert!(db.checkpoint_metrics(&asst.id, &usage).unwrap());
        db.finish_run(&c.id, &asst.id, None, "Listo", &json!([]), "done", None, &usage, None).unwrap();

        let rows = db.insights_usage(&UsageScope { conversation_id: Some(c.id.clone()), project_id: None, days: None }, i64::MAX).unwrap();
        let g = rows.iter().find(|r| r["agent"] == "google").expect("fila de Google en insights_usage");
        assert_eq!(g["runs"], 1);
        assert_eq!(g["inputTokens"], 1200);
        assert_eq!(g["freshInputTokens"], 400);
        assert_eq!(g["cachedInputTokens"], 800);
        assert_eq!(g["cacheWriteInputTokens"], 0);
        assert_eq!(g["outputTokens"], 90);
        assert_eq!(g["partial"], 0);

        let timeline = db.insights_timeline(&TimelineScope { since: 0, bucket_ms: 86_400_000, offset_ms: 0 }).unwrap();
        let tg = timeline.iter().find(|r| r["agent"] == "google").expect("fila de Google en insights_timeline");
        assert_eq!(tg["freshInputTokens"], 400);
        assert_eq!(tg["cachedInputTokens"], 800);
        assert_eq!(tg["outputTokens"], 90);

        // Simula una base de datos 1.0.19 previa con user_version = 2 y trigger sin 'google' + turno ya guardado.
        {
            let conn = db.conn.lock();
            conn.execute_batch(
                "DROP TRIGGER run_insights_insert;
                 CREATE TRIGGER run_insights_insert AFTER INSERT ON messages
                   WHEN NEW.role='assistant' AND NEW.agent IN ('claude','codex')
                 BEGIN
                   INSERT INTO run_insights(message_id,conversation_id,started_at)
                   VALUES(NEW.id,NEW.conversation_id,NEW.created_at);
                 END;
                 DELETE FROM run_insights WHERE message_id = (SELECT id FROM messages WHERE agent='google' LIMIT 1);
                 PRAGMA user_version = 2;"
            ).unwrap();
            crate::db::migrate(&conn).unwrap();
            assert_eq!(conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0)).unwrap(), 2);
        }
        let recovered = db.insights_usage(&UsageScope { conversation_id: Some(c.id), project_id: None, days: None }, i64::MAX).unwrap();
        let rg = recovered.iter().find(|r| r["agent"] == "google").expect("turno previo recuperado");
        assert_eq!(rg["freshInputTokens"], 400);
        assert_eq!(rg["outputTokens"], 90);
    }

    #[test]
    fn migracion_google_delta_sanea_turnos_acumulados_y_es_idempotente() {
        let db = Db::open_memory().unwrap();
        let p = db.create_project("p-gdelta", "Proyecto Google Delta", "C:/qa").unwrap();
        let c = db.create_conversation("c-gdelta", &p.id, Some("Google Multi")).unwrap();
        // Inserta 3 turnos heredados (pre-1.0.39, sin `sessionTotal`) con acumulados de la misma sesión,
        // más un 4.º turno tras reinicio de sesión. El turno 2 simula además la resta indebida de caché antigua.
        let rows = [
            ("g1", 1, json!({"accountingVersion":1,"source":"google","sessionId":"s1","inputTokens":15000,"freshInputTokens":15000,"cachedInputTokens":0,"cacheWriteInputTokens":0,"outputTokens":200,"reasoningTokens":20,"totalTokens":15200,"turns":1,"partial":false})),
            ("g2", 2, json!({"accountingVersion":1,"source":"google","sessionId":"s1","inputTokens":18000,"freshInputTokens":4000,"cachedInputTokens":14000,"cacheWriteInputTokens":0,"outputTokens":500,"reasoningTokens":60,"totalTokens":18500,"turns":2,"partial":false})),
            ("g3", 3, json!({"accountingVersion":1,"source":"google","sessionId":"s1","inputTokens":56000,"freshInputTokens":21000,"cachedInputTokens":35000,"cacheWriteInputTokens":0,"outputTokens":900,"reasoningTokens":110,"totalTokens":56900,"turns":3,"partial":false})),
            ("g4", 4, json!({"accountingVersion":1,"source":"google","sessionId":"s1","inputTokens":3000,"freshInputTokens":3000,"cachedInputTokens":0,"cacheWriteInputTokens":0,"outputTokens":100,"reasoningTokens":10,"totalTokens":3100,"turns":1,"partial":false})),
        ];
        {
            let conn = db.conn.lock();
            conn.execute("DELETE FROM settings WHERE key=?1", [GOOGLE_DELTA_MIGRATION_KEY]).unwrap();
            for (id, seq, usage) in &rows {
                let encoded = usage.to_string();
                conn.execute(
                    "INSERT INTO messages(id,conversation_id,seq,role,agent,model,status,content,usage,created_at,completed_at)
                     VALUES(?1,?2,?3,'assistant','google','gemini-4-neon','done','ok',?4,?3,?3)",
                    params![id, c.id, seq, encoded],
                ).unwrap();
                conn.execute(
                    "UPDATE run_insights SET metrics=?2, observed_end=?3 WHERE message_id=?1",
                    params![id, encoded, seq],
                ).unwrap();
            }
            // Ejecuta la migración dos veces: debe ser idempotente y conservar SCHEMA_VERSION = 2.
            crate::db::migrate(&conn).unwrap();
            let flag: String = conn.query_row("SELECT value FROM settings WHERE key=?1", [GOOGLE_DELTA_MIGRATION_KEY], |r| r.get(0)).unwrap();
            assert_eq!(flag, "true");
            assert_eq!(conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0)).unwrap(), 2);
            crate::db::migrate(&conn).unwrap();
        }
        let m1 = db.get_message("g1").unwrap().usage;
        let m2 = db.get_message("g2").unwrap().usage;
        let m3 = db.get_message("g3").unwrap().usage;
        let m4 = db.get_message("g4").unwrap().usage;
        assert_eq!((m1["inputTokens"].as_i64(), m1["freshInputTokens"].as_i64(), m1["outputTokens"].as_i64()), (Some(15_000), Some(15_000), Some(200)));
        assert_eq!((m2["inputTokens"].as_i64(), m2["freshInputTokens"].as_i64(), m2["cachedInputTokens"].as_i64(), m2["outputTokens"].as_i64()), (Some(17_000), Some(3_000), Some(14_000), Some(300)));
        assert_eq!((m3["inputTokens"].as_i64(), m3["freshInputTokens"].as_i64(), m3["cachedInputTokens"].as_i64(), m3["outputTokens"].as_i64()), (Some(24_000), Some(3_000), Some(21_000), Some(400)));
        assert_eq!((m4["inputTokens"].as_i64(), m4["freshInputTokens"].as_i64(), m4["outputTokens"].as_i64()), (Some(3_000), Some(3_000), Some(100)));
        // Suma total de Estadísticas = sesión 1 (56 000 entrada, 900 salida) + sesión reiniciada (3 000, 100).
        let summary = db.insights_usage(&UsageScope { conversation_id: Some(c.id), project_id: None, days: None }, i64::MAX).unwrap();
        let g = summary.iter().find(|r| r["agent"] == "google").unwrap();
        assert_eq!(g["inputTokens"], 59_000);
        assert_eq!(g["freshInputTokens"], 24_000);
        assert_eq!(g["cachedInputTokens"], 35_000);
        assert_eq!(g["outputTokens"], 1_000);
        // Incluso si se borra la marca de `settings`, la presencia de `sessionTotal` impide volver a restar.
        {
            let conn = db.conn.lock();
            conn.execute("DELETE FROM settings WHERE key=?1", [GOOGLE_DELTA_MIGRATION_KEY]).unwrap();
            crate::db::migrate(&conn).unwrap();
        }
        assert_eq!(db.get_message("g3").unwrap().usage["inputTokens"], 24_000);
    }
}
