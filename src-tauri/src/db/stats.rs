//! Estadísticas a pantalla completa (1.0.20). Consultas de solo lectura sobre el esquema v2
//! (`run_insights`, `messages`, `conversations`, `projects`): no crean tablas ni índices y no
//! modifican `SCHEMA_VERSION`.
//!
//! El backend agrupa y filtra; el valor equivalente de API (tarifas por modelo) lo calcula la
//! interfaz con `src/lib/pricing.ts`, así que cada agregado lleva los tokens separados por tipo
//! (entrada fresca, lectura y escritura de caché, salida) y por proveedor y modelo.

use super::Db;
use anyhow::{bail, Result};
use rusqlite::{functions::FunctionFlags, params, Connection};
use serde::Deserialize;
use serde_json::{json, Value};

const DAY: i64 = 86_400_000;

/// Intervalo de la serie temporal: la interfaz lo agrupa después en horas, días, semanas o meses
/// locales con el desplazamiento horario de cada instante (un cambio de hora no mueve un turno de día).
const BUCKET: i64 = 15 * 60_000;

/// Filtros de la vista. `now` y `offset_ms` (desplazamiento local respecto a UTC) los aporta la
/// interfaz para que «Hoy» sea el día local; `since` y `previous_since` son esos mismos inicios
/// calculados por fecha local, correctos aunque el periodo cruce un cambio de hora.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatsFilter {
    pub range: String,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub project_id: Option<String>,
    /// `proveedor/modelo base`: reúne todas sus variantes (ver [`base_model`]).
    #[serde(default)]
    pub model: Option<String>,
    pub now: i64,
    #[serde(default)]
    pub offset_ms: i64,
    #[serde(default)]
    pub since: Option<i64>,
    #[serde(default)]
    pub previous_since: Option<i64>,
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

/// Ventana del filtro con los inicios por fecha local que envía la interfaz, si los trae.
fn window_of(filter: &StatsFilter) -> Result<Window> {
    let w = window(&filter.range, filter.now, filter.offset_ms)?;
    let (Some((computed, _)), Some(since)) = (w.previous, filter.since) else { return Ok(w) };
    if since > filter.now {
        bail!("El inicio del periodo es posterior a la fecha actual.");
    }
    let previous = filter.previous_since.unwrap_or(computed).min(since);
    Ok(Window { since, until: w.until, previous: Some((previous, (previous + w.until - since).min(since))) })
}

fn provider(filter: &StatsFilter) -> Result<Option<&str>> {
    match filter.provider.as_deref() {
        None | Some("all") => Ok(None),
        Some(p @ ("claude" | "codex" | "google")) => Ok(Some(p)),
        Some(other) => bail!("Proveedor no admitido: {other}"),
    }
}

/// Modelo base de un turno: el que agrupa, filtra y nombra Estadísticas (1.0.38).
///
/// - Un alias de Claude Code (`opus`, `default`) se cambia por el modelo que atendió el turno, que consta en
///   `run_insights.details`. `messages.model` solo recibe el real al terminar: un turno en marcha, o cortado al
///   cerrarse la aplicación, conserva el alias. Si tampoco consta ahí, el alias se queda como está.
/// - `haiku` siempre ha sido Haiku 5.5 desde que existe Duovra (misma regla que `src/lib/pricing.ts`).
/// - Se quitan la ventana (`[1m]`), la fecha (`-20260401`) y el esfuerzo (`-high`), que en Antigravity va en el
///   identificador. En Codex `-max` sí es parte del nombre del modelo.
fn base_model(agent: &str, model: &str, details: Option<&str>) -> String {
    let mut name = model.trim().to_ascii_lowercase();
    if agent == "claude" && !name.starts_with("claude-") {
        let details: Value = details.and_then(|d| serde_json::from_str(d).ok()).unwrap_or_default();
        let real = ["lastRequestModel", "sessionModel", "catalogResolved"].iter()
            .find_map(|key| details[*key].as_str().filter(|m| m.starts_with("claude-")));
        if let Some(real) = real { name = real.to_ascii_lowercase(); }
    }
    let mut base = name.split('[').next().unwrap_or_default();
    for effort in ["-minimal", "-low", "-medium", "-high", "-xhigh", "-max"] {
        if let Some(rest) = base.strip_suffix(effort).filter(|_| effort != "-max" || agent != "codex") {
            base = rest;
            break;
        }
    }
    if let Some((rest, date)) = base.rsplit_once('-') {
        if date.len() == 8 && date.starts_with("20") && date.bytes().all(|b| b.is_ascii_digit()) { base = rest; }
    }
    if agent == "claude" && base == "haiku" { "claude-haiku-5-5".into() } else { base.to_owned() }
}

/// Registra `base_model(proveedor, modelo, details)` para las consultas de este módulo. Repetirlo no tiene efecto.
fn register(conn: &Connection) -> Result<()> {
    conn.create_scalar_function("base_model", 3, FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC, |ctx| {
        let text = |i: usize| ctx.get::<Option<String>>(i);
        Ok(base_model(&text(0)?.unwrap_or_default(), &text(1)?.unwrap_or_default(), text(2)?.as_deref()))
    })?;
    Ok(())
}

/// Filtro de modelo reducido a su base, por si llega con una variante concreta.
fn model_filter(filter: &StatsFilter) -> Option<String> {
    let (agent, model) = filter.model.as_deref()?.split_once('/')?;
    Some(format!("{agent}/{}", base_model(agent, model, None)))
}

/// Parámetros comunes de las consultas del Chat (`?1`…`?5`).
#[derive(Clone, Copy)]
struct Scope<'a> {
    since: i64,
    until: i64,
    agent: Option<&'a str>,
    project: Option<&'a str>,
    model: Option<&'a str>,
}

/// Condición común (sin los bots, que no son actividad del Chat): turnos sin duplicar del intervalo, proveedor, proyecto y modelo.
const WHERE: &str = "r.duplicate=0 AND r.started_at>=?1 AND r.started_at<?2
    AND (?3 IS NULL OR m.agent=?3) AND (?4 IS NULL OR p.id=?4)
    AND (?5 IS NULL OR m.agent||'/'||base_model(m.agent,m.model,r.details)=?5)
    AND NOT EXISTS(SELECT 1 FROM hidden_projects b WHERE b.project_id=p.id)";
const FROM: &str = "FROM run_insights r
    JOIN messages m ON m.id=r.message_id
    JOIN conversations c ON c.id=r.conversation_id
    JOIN projects p ON p.id=c.project_id";
/// Tokens por tipo y número de turnos con dato (para no presentar huecos como cero).
const TOKENS: &str = "'fresh',coalesce(SUM(r.fresh),0),'freshCount',COUNT(r.fresh),
    'cacheRead',coalesce(SUM(r.cache_read),0),'cacheWrite',coalesce(SUM(r.cache_write),0),
    'cacheWrite5m',coalesce(SUM(json_extract(r.metrics,'$.cacheWrite5mInputTokens')),0),
    'output',coalesce(SUM(r.output),0),'outputCount',COUNT(r.output),
    'partial',COUNT(*) FILTER(WHERE r.partial=1 OR (r.input IS NOT NULL AND m.status<>'done')),
    'legacy',coalesce(SUM(r.legacy),0)";
const QUOTA: &str = "coalesce(json_extract(CASE WHEN json_valid(r.details) THEN r.details END,'$.usageLimitExceeded'),0)=1";

fn rows(conn: &Connection, sql: &str, s: Scope) -> Result<Vec<Value>> {
    let mut stmt = conn.prepare(sql)?;
    let out = stmt.query_map(params![s.since, s.until, s.agent, s.project, s.model], |r| r.get::<_, String>(0))?;
    out.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
}

/// KPIs que no dependen de tarifas: turnos, sesiones, fiabilidad y proveedor/modelo principal.
fn kpis(conn: &Connection, scope: Scope) -> Result<Value> {
    let sql = format!(
        "SELECT json_object(
           'turns',COUNT(*),
           'completed',COUNT(*) FILTER(WHERE m.status='done' AND NOT {QUOTA}),
           'finished',COUNT(*) FILTER(WHERE m.status IN ('done','failed','cancelled','interrupted')),
           'failed',COUNT(*) FILTER(WHERE m.status='failed'),
           'quota',COUNT(*) FILTER(WHERE {QUOTA}),
           'sessions',COUNT(DISTINCT c.id)) {FROM} WHERE {WHERE}"
    );
    let mut k = rows(conn, &sql, scope)?.pop().unwrap_or(json!({}));
    let turns = k["turns"].as_i64().unwrap_or(0);
    let sessions = k["sessions"].as_i64().unwrap_or(0);
    let finished = k["finished"].as_i64().unwrap_or(0);
    k["turnsPerSession"] = if sessions > 0 { json!(turns as f64 / sessions as f64) } else { Value::Null };
    k["reliability"] = if finished > 0 { json!(k["completed"].as_i64().unwrap_or(0) as f64 * 100.0 / finished as f64) } else { Value::Null };
    let top = format!(
        "SELECT json_object('agent',m.agent,'model',base_model(m.agent,m.model,r.details),'turns',COUNT(*)) {FROM} WHERE {WHERE}
         GROUP BY m.agent,base_model(m.agent,m.model,r.details) ORDER BY COUNT(*) DESC, m.agent, base_model(m.agent,m.model,r.details) LIMIT 1"
    );
    k["top"] = rows(conn, &top, scope)?.pop().unwrap_or(Value::Null);
    Ok(k)
}

/// Por proveedor y modelo base: turnos, éxito, duración media y tokens (el valor lo calcula la interfaz).
fn models(conn: &Connection, scope: Scope) -> Result<Vec<Value>> {
    let sql = format!(
        "SELECT json_object('agent',m.agent,'model',base_model(m.agent,m.model,r.details),
           'turns',COUNT(*),
           'completed',COUNT(*) FILTER(WHERE m.status='done' AND NOT {QUOTA}),
           'finished',COUNT(*) FILTER(WHERE m.status IN ('done','failed','cancelled','interrupted')),
           'durationMs',coalesce(SUM(r.observed_end-r.started_at) FILTER(WHERE r.observed_end>=r.started_at),0),
           'durationCount',COUNT(*) FILTER(WHERE r.observed_end>=r.started_at),
           {TOKENS}) {FROM} WHERE {WHERE}
         GROUP BY m.agent,base_model(m.agent,m.model,r.details) ORDER BY COUNT(*) DESC, m.agent, base_model(m.agent,m.model,r.details)"
    );
    let mut out = rows(conn, &sql, scope)?;
    out.iter_mut().for_each(|row| rates(row, "successRate"));
    Ok(out)
}

/// Añade el porcentaje de éxito (con el nombre dado) y la duración media, o `null` si no hay base.
fn rates(row: &mut Value, success: &str) {
    let n = |key: &str| row[key].as_i64().unwrap_or(0) as f64;
    let (finished, durations) = (n("finished"), n("durationCount"));
    let rate = if finished > 0.0 { json!(n("completed") * 100.0 / finished) } else { Value::Null };
    let average = if durations > 0.0 { json!(n("durationMs") / durations / 1000.0) } else { Value::Null };
    row[success] = rate;
    row["avgSeconds"] = average;
}

/// Turnos de Bots de todas las épocas (`turns`), los que cumplen el filtro (`f`) y sus entregables (`arts`).
///
/// Un turno de un bot es una fila de `bot_runs`; el Líder no tiene `bot_runs` porque no es un bot de la
/// lista, así que sus turnos son los mensajes de su conversación oculta (`bot_team_drafts`). El modelo es
/// el resuelto por el proveedor (`messages.model`): el bot puede tener guardado un alias (`haiku`, `default`).
///
/// Límite conocido: los tokens viven en `run_insights`, que se borra con el mensaje. Al eliminar una sala
/// sus turnos de bot se conservan sin tokens, y los del Líder desaparecen con su conversación.
///
/// Parámetros: `?1` y `?2` intervalo, `?3` proveedor, `?4` `proveedor/modelo`.
const BOT_TURNS: &str = "WITH turns AS (
    SELECT br.bot_id AS who, br.task_id AS task, br.message_id AS message, k.source AS source,
           CASE WHEN k.source LIKE 'room:%' THEN substr(k.source||':',6,instr(substr(k.source||':',6),':')-1) END AS room,
           CASE WHEN k.source LIKE 'room:%:team:%:turn:%'
                THEN substr(k.source,instr(k.source,':team:')+6,instr(k.source,':turn:')-instr(k.source,':team:')-6) END AS run,
           br.agent AS agent, base_model(br.agent,coalesce(nullif(m.model,''),br.model),r.details) AS model, br.outcome AS outcome, br.auto_denied AS denied,
           br.started_at AS started_at,
           CASE WHEN br.finished_at>=br.started_at THEN MAX(0,br.finished_at-br.started_at-br.waited_ms) END AS active_ms,
           r.input, r.fresh, r.cache_read, r.cache_write, json_extract(r.metrics,'$.cacheWrite5mInputTokens') AS cache_write_5m, r.output, r.partial, r.legacy
      FROM bot_runs br
      JOIN bot_tasks k ON k.id=br.task_id
      LEFT JOIN messages m ON m.id=br.message_id
      LEFT JOIN run_insights r ON r.message_id=br.message_id AND r.duplicate=0
    UNION ALL
    SELECT 'leader', NULL, m.id, 'leader', d.id, NULL, m.agent, base_model(m.agent,m.model,r.details),
           CASE WHEN m.status IN ('done','failed','cancelled','interrupted') THEN m.status END, 0, m.created_at,
           CASE WHEN r.observed_end>=r.started_at THEN r.observed_end-r.started_at END,
           r.input, r.fresh, r.cache_read, r.cache_write, json_extract(r.metrics,'$.cacheWrite5mInputTokens') AS cache_write_5m, r.output, r.partial, r.legacy
      FROM bot_team_drafts d
      JOIN conversations c ON c.project_id=d.project_id
      JOIN messages m ON m.conversation_id=c.id AND m.role='assistant' AND m.agent IS NOT NULL
      LEFT JOIN run_insights r ON r.message_id=m.id AND r.duplicate=0
  ), f AS (
    SELECT t.*, CASE WHEN t.room IS NULL THEN 'direct' WHEN t.room='new' THEN 'draft'
                     WHEN EXISTS(SELECT 1 FROM bot_rooms br WHERE br.id=t.room) THEN t.room ELSE 'deleted' END AS place,
           CASE WHEN t.source LIKE 'room:%:team:%' OR t.source LIKE 'room:%:workflow:%' THEN 'team'
                WHEN t.source LIKE 'schedule:%' THEN 'routine'
                WHEN t.source LIKE 'delegation:%' AND EXISTS(SELECT 1 FROM bot_delegations d WHERE d.id=substr(t.source,12)
                     AND d.source_message_id IS NULL AND d.room_id IS NULL AND d.return_to_me=0) THEN 'chat'
                WHEN t.source LIKE '%delegation:%' THEN 'delegation'
                WHEN t.source LIKE 'room:%' THEN 'room' ELSE 'chat' END AS origin
      FROM turns t
     WHERE t.started_at>=?1 AND t.started_at<?2 AND (?3 IS NULL OR t.agent=?3) AND (?4 IS NULL OR t.agent||'/'||t.model=?4)
  ), arts AS (
    SELECT DISTINCT a.bot_id AS who,
           CASE WHEN t.room IS NULL THEN 'direct' WHEN EXISTS(SELECT 1 FROM bot_rooms br WHERE br.id=t.room) THEN t.room ELSE 'deleted' END AS place,
           coalesce((SELECT 'run:'||tr.id FROM bot_room_team_runs tr WHERE tr.id=t.run AND tr.run_dir IS NOT NULL),a.bot_id)||'|'||a.path AS file
      FROM bot_turn_artifacts a
      JOIN turns t ON t.task=a.task_id AND (a.message_id IS NULL OR t.message=a.message_id)
     WHERE a.created_at>=?1 AND a.created_at<?2 AND (?3 IS NULL OR t.agent=?3) AND (?4 IS NULL OR t.agent||'/'||t.model=?4)
  )
";
/// Encargos de equipo del intervalo; con filtro de proveedor o modelo, solo aquellos en los que trabajó.
const BOT_TEAM_RUNS: &str = ", sel AS (
    SELECT tr.* FROM bot_room_team_runs tr
     WHERE tr.created_at>=?1 AND tr.created_at<?2 AND ((?3 IS NULL AND ?4 IS NULL) OR EXISTS(
       SELECT 1 FROM turns t WHERE (?3 IS NULL OR t.agent=?3) AND (?4 IS NULL OR t.agent||'/'||t.model=?4)
         AND (t.run=tr.id OR (t.who='leader' AND t.room=tr.room_id AND t.started_at>=tr.created_at
              AND t.started_at<=coalesce(tr.finished_at,?2)))))
  )
";
const BOT_TOKENS: &str = "'fresh',coalesce(SUM(fresh),0),'freshCount',COUNT(fresh),
    'cacheRead',coalesce(SUM(cache_read),0),'cacheWrite',coalesce(SUM(cache_write),0),'cacheWrite5m',coalesce(SUM(cache_write_5m),0),
    'output',coalesce(SUM(output),0),'outputCount',COUNT(output),
    'partial',COUNT(*) FILTER(WHERE partial=1 OR (input IS NOT NULL AND outcome IS NOT 'done')),
    'legacy',coalesce(SUM(legacy),0)";
/// Turnos, resultado, bloqueos de la guarda y tiempo sin esperas al usuario.
const BOT_ACTIVITY: &str = "'turns',COUNT(*),
    'completed',COUNT(*) FILTER(WHERE outcome='done'),
    'failed',COUNT(*) FILTER(WHERE outcome='failed'),
    'stopped',COUNT(*) FILTER(WHERE outcome IN ('cancelled','interrupted')),
    'finished',COUNT(outcome),
    'denied',coalesce(SUM(denied),0),
    'durationMs',coalesce(SUM(active_ms),0),'durationCount',COUNT(active_ms)";

struct BotStats<'a> {
    conn: &'a Connection,
    since: i64,
    until: i64,
    agent: Option<&'a str>,
    model: Option<&'a str>,
}

impl BotStats<'_> {
    /// Filas JSON de una consulta sobre `turns`, `f` y `arts`. Un error de SQL se propaga: nunca se disfraza de cero.
    fn rows(&self, sql: &str) -> Result<Vec<Value>> {
        let mut stmt = self.conn.prepare(&format!("{BOT_TURNS}{sql}"))?;
        let out = stmt.query_map(params![self.since, self.until, self.agent, self.model], |r| r.get::<_, String>(0))?;
        out.map(|r| Ok(serde_json::from_str(&r?)?)).collect()
    }

    fn one(&self, sql: &str) -> Result<Value> {
        Ok(self.rows(sql)?.pop().unwrap_or(Value::Null))
    }

    fn kpis(&self) -> Result<Value> {
        let mut k = self.one(&format!(
            "SELECT json_object({BOT_ACTIVITY},
               'leaderTurns',COUNT(*) FILTER(WHERE who='leader'),
               'activeBots',COUNT(DISTINCT CASE WHEN who<>'leader' THEN who END),
               'activeRooms',COUNT(DISTINCT CASE WHEN place NOT IN ('direct','draft') THEN room END),
               'tasks',COUNT(DISTINCT task),
               'artifacts',(SELECT COUNT(DISTINCT file) FROM arts)) FROM f"
        ))?;
        rates(&mut k, "reliability");
        Ok(k)
    }

    fn models(&self) -> Result<Vec<Value>> {
        let mut out = self.rows(&format!(
            "SELECT json_object('agent',agent,'model',model,{BOT_ACTIVITY},{BOT_TOKENS}) FROM f
             GROUP BY agent,model ORDER BY COUNT(*) DESC,agent,model"
        ))?;
        out.iter_mut().for_each(|row| rates(row, "successRate"));
        Ok(out)
    }

    /// Encargos de equipo: resultado, delegaciones del Líder y devoluciones (volver a encargar trabajo al mismo bot).
    fn team_runs(&self) -> Result<Value> {
        self.one(&format!(
            "{BOT_TEAM_RUNS} SELECT json_object('total',COUNT(*),
               'completed',COUNT(*) FILTER(WHERE state='done'),
               'paused',COUNT(*) FILTER(WHERE state='paused'),
               'stopped',COUNT(*) FILTER(WHERE state='stopped'),
               'failed',COUNT(*) FILTER(WHERE state='failed'),
               'running',COUNT(*) FILTER(WHERE state='running'),
               'dispatches',coalesce(SUM(handoff_count),0),
               'returns',(SELECT coalesce(SUM(n-1),0) FROM (
                  SELECT COUNT(*) AS n FROM sel s, json_each(CASE WHEN json_valid(s.turns_json) THEN s.turns_json ELSE '[]' END) t
                   WHERE json_extract(t.value,'$.action') IN ('dispatch','handoff') AND json_extract(t.value,'$.toBotId') IS NOT NULL
                   GROUP BY s.id,json_extract(t.value,'$.toBotId')))) FROM sel"
        ))
    }
}

impl Db {
    /// Vista completa de Estadísticas para el filtro dado (solo lectura).
    pub fn stats_overview(&self, filter: &StatsFilter) -> Result<Value> {
        let w = window_of(filter)?;
        let model = model_filter(filter);
        let scope = Scope {
            since: w.since,
            until: w.until,
            agent: provider(filter)?,
            project: filter.project_id.as_deref().filter(|p| !p.is_empty()),
            model: model.as_deref(),
        };
        let conn = self.conn.lock();
        register(&conn)?;

        let daily = rows(&conn, &format!(
            "SELECT json_object('at',(r.started_at/{BUCKET})*{BUCKET},'agent',m.agent,'model',base_model(m.agent,m.model,r.details),
               'turns',COUNT(*),'durationMs',coalesce(SUM(r.observed_end-r.started_at) FILTER(WHERE r.observed_end>=r.started_at),0),{TOKENS}) {FROM} WHERE {WHERE}
             GROUP BY r.started_at/{BUCKET},m.agent,base_model(m.agent,m.model,r.details) ORDER BY r.started_at/{BUCKET},m.agent,base_model(m.agent,m.model,r.details)"
        ), scope)?;
        // Modelos entre los que se puede elegir: los del periodo, sin aplicar el propio filtro de modelo.
        let available = rows(&conn, &format!(
            "SELECT json_object('agent',m.agent,'model',base_model(m.agent,m.model,r.details)) {FROM} WHERE {WHERE}
             GROUP BY m.agent,base_model(m.agent,m.model,r.details) ORDER BY m.agent,COUNT(*) DESC,base_model(m.agent,m.model,r.details)"
        ), Scope { model: None, ..scope })?;

        let projects = rows(&conn, &format!(
            "SELECT json_object('projectId',p.id,'project',p.name,'path',p.path,'turns',COUNT(*),'sessions',COUNT(DISTINCT c.id))
             {FROM} WHERE {WHERE} GROUP BY p.id ORDER BY COUNT(*) DESC, p.name"
        ), scope)?;
        let project_models = rows(&conn, &format!(
            "SELECT json_object('projectId',p.id,'agent',m.agent,'model',base_model(m.agent,m.model,r.details),'turns',COUNT(*),{TOKENS})
             {FROM} WHERE {WHERE} GROUP BY p.id,m.agent,base_model(m.agent,m.model,r.details)"
        ), scope)?;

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
        ), scope)?;

        let current = kpis(&conn, scope)?;
        let model_rows = models(&conn, scope)?;
        let (previous, previous_models) = match w.previous {
            Some((since, until)) => {
                let before = Scope { since, until, ..scope };
                (kpis(&conn, before)?, json!(models(&conn, before)?))
            }
            None => (Value::Null, Value::Null),
        };
        Ok(json!({
            "range": { "since": scope.since, "until": scope.until, "previousSince": w.previous.map(|p| p.0), "previousUntil": w.previous.map(|p| p.1) },
            "kpis": current,
            "previousKpis": previous,
            "models": model_rows,
            "previousModels": previous_models,
            "availableModels": available,
            "daily": daily,
            "projects": projects,
            "projectModels": project_models,
            "tools": tools,
        }))
    }

    /// Estadísticas aisladas de la sección Bots (1.0.35): miembros y Líder. Solo lectura; nunca contamina `stats_overview`.
    /// Un bot no pertenece a ningún proyecto del usuario: con el filtro de proyecto no hay actividad que mostrar.
    pub fn bots_stats_overview(&self, filter: &StatsFilter) -> Result<Value> {
        let w = window_of(filter)?;
        let by_project = filter.project_id.as_deref().is_some_and(|p| !p.is_empty());
        let conn = self.conn.lock();
        register(&conn)?;
        let base = model_filter(filter);
        let (agent, model) = (provider(filter)?, base.as_deref());
        let within = |since: i64, until: i64| {
            let (since, until) = if by_project { (0, 0) } else { (since, until) };
            BotStats { conn: &conn, since, until, agent, model }
        };
        let now = within(w.since, w.until);

        let daily = now.rows(&format!(
            "SELECT json_object('at',(started_at/{BUCKET})*{BUCKET},'agent',agent,'model',model,'turns',COUNT(*),
               'durationMs',coalesce(SUM(active_ms),0),{BOT_TOKENS}) FROM f
             GROUP BY started_at/{BUCKET},agent,model ORDER BY started_at/{BUCKET},agent,model"
        ))?;
        let available = BotStats { model: None, ..within(w.since, w.until) }.rows(
            "SELECT json_object('agent',agent,'model',model) FROM f GROUP BY agent,model ORDER BY agent,COUNT(*) DESC,model",
        )?;

        let mut bots = now.rows(&format!(
            "SELECT json_object('botId',f.who,'name',coalesce(b.name,''),'avatar',json(CASE WHEN json_valid(b.avatar) THEN b.avatar ELSE 'null' END),
               'lastUsedAt',MAX(f.started_at),'tasks',COUNT(DISTINCT f.task),
               'artifacts',(SELECT COUNT(DISTINCT a.file) FROM arts a WHERE a.who=f.who),{BOT_ACTIVITY})
             FROM f LEFT JOIN bots b ON b.id=f.who GROUP BY f.who ORDER BY COUNT(*) DESC,MAX(f.started_at) DESC,b.name"
        ))?;
        let mut rooms = now.rows(&format!(
            "{BOT_TEAM_RUNS} SELECT json_object('roomId',f.place,'name',coalesce(r.name,''),
               'lastUsedAt',MAX(f.started_at),'bots',COUNT(DISTINCT CASE WHEN f.who<>'leader' THEN f.who END),
               'teamRuns',(SELECT COUNT(*) FROM sel s WHERE s.room_id=f.place),
               'artifacts',(SELECT COUNT(DISTINCT a.file) FROM arts a WHERE a.place=f.place),{BOT_ACTIVITY})
             FROM f LEFT JOIN bot_rooms r ON r.id=f.place GROUP BY f.place ORDER BY COUNT(*) DESC,MAX(f.started_at) DESC,r.name"
        ))?;
        bots.iter_mut().chain(&mut rooms).for_each(|row| rates(row, "successRate"));
        let bot_models = now.rows(&format!(
            "SELECT json_object('botId',who,'agent',agent,'model',model,'turns',COUNT(*),{BOT_TOKENS}) FROM f GROUP BY who,agent,model"
        ))?;
        let room_models = now.rows(&format!(
            "SELECT json_object('roomId',place,'agent',agent,'model',model,'turns',COUNT(*),{BOT_TOKENS}) FROM f GROUP BY place,agent,model"
        ))?;

        // De dónde sale el trabajo: tareas con turnos en el periodo, según quién las creó.
        let origins = now.rows(
            "SELECT json_object('origin',f.origin,'tasks',COUNT(DISTINCT f.task),'turns',COUNT(*),
               'completed',COUNT(DISTINCT CASE WHEN k.state='done' THEN k.id END),
               'failed',COUNT(DISTINCT CASE WHEN k.state IN ('failed','review') THEN k.id END),
               'stopped',COUNT(DISTINCT CASE WHEN k.state='cancelled' THEN k.id END))
             FROM f JOIN bot_tasks k ON k.id=f.task GROUP BY f.origin ORDER BY COUNT(DISTINCT f.task) DESC,f.origin",
        )?;
        // Una mención puesta por el usuario en un chat individual se guarda como delegación sin mensaje de bot que la origine.
        const FROM_USER: &str = "(d.source_message_id IS NULL AND d.room_id IS NULL AND d.return_to_me=0)";
        const DELEGATION_IN: &str = "d.created_at>=?1 AND d.created_at<?2 AND ((?3 IS NULL AND ?4 IS NULL) OR EXISTS(
            SELECT 1 FROM turns t WHERE t.task=d.child_task_id AND (?3 IS NULL OR t.agent=?3) AND (?4 IS NULL OR t.agent||'/'||t.model=?4)))";
        let mentions = now.one(&format!(
            "SELECT json_object(
               'rooms',(SELECT COUNT(*) FROM bot_room_messages q WHERE q.sender_kind='user' AND q.created_at>=?1 AND q.created_at<?2
                  AND json_array_length(CASE WHEN json_valid(q.mentions_json) THEN q.mentions_json ELSE '[]' END)>0
                  AND ((?3 IS NULL AND ?4 IS NULL) OR EXISTS(SELECT 1 FROM turns t WHERE t.source='room:'||q.room_id
                     AND (?3 IS NULL OR t.agent=?3) AND (?4 IS NULL OR t.agent||'/'||t.model=?4) AND t.started_at>=q.created_at
                     AND t.started_at<coalesce((SELECT MIN(n.created_at) FROM bot_room_messages n
                        WHERE n.room_id=q.room_id AND n.sender_kind='user' AND n.created_at>q.created_at),?2)))),
               'chats',(SELECT COUNT(*) FROM bot_delegations d WHERE {FROM_USER} AND {DELEGATION_IN}))"
        ))?;
        let delegations = now.one(&format!(
            "SELECT json_object('total',COUNT(*),
               'completed',COUNT(*) FILTER(WHERE d.status='done'),
               'failed',COUNT(*) FILTER(WHERE d.status='failed'),
               'cancelled',COUNT(*) FILTER(WHERE d.status IN ('cancelled','rejected')),
               'pending',COUNT(*) FILTER(WHERE d.status IN ('pending_confirm','running')))
             FROM bot_delegations d WHERE NOT {FROM_USER} AND {DELEGATION_IN}"
        ))?;

        let (previous, previous_models, previous_runs) = match w.previous {
            Some((since, until)) => {
                let before = within(since, until);
                (before.kpis()?, json!(before.models()?), before.team_runs()?)
            }
            None => (Value::Null, Value::Null, Value::Null),
        };
        Ok(json!({
            "range": { "since": w.since, "until": w.until, "previousSince": w.previous.map(|p| p.0), "previousUntil": w.previous.map(|p| p.1) },
            "kpis": now.kpis()?,
            "previousKpis": previous,
            "models": now.models()?,
            "previousModels": previous_models,
            "availableModels": available,
            "daily": daily,
            "bots": bots,
            "botModels": bot_models,
            "rooms": rooms,
            "roomModels": room_models,
            "origins": origins,
            "teamRuns": now.team_runs()?,
            "previousTeamRuns": previous_runs,
            "mentions": mentions,
            "delegations": delegations,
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
        StatsFilter { range: range.into(), provider: provider.map(Into::into), project_id: project.map(Into::into), model: None, now: NOW, offset_ms: 0, since: None, previous_since: None }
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
        let haiku = v["models"].as_array().unwrap().iter().find(|m| m["model"] == "claude-haiku-5-5").unwrap();
        assert_eq!(haiku["turns"], 2);
        assert_eq!(haiku["successRate"].as_f64().unwrap(), 50.0);
        assert_eq!(haiku["avgSeconds"].as_f64().unwrap(), 4.0);
        assert_eq!(haiku["fresh"], 400);
        assert_eq!(haiku["cacheRead"], 600);
        let days: std::collections::BTreeSet<i64> = v["daily"].as_array().unwrap().iter().map(|d| d["at"].as_i64().unwrap()).collect();
        assert_eq!(days.into_iter().collect::<Vec<_>>(), vec![today() - DAY, today()]);
        // El tiempo de la serie suma lo mismo que el de los modelos.
        let time = |key: &str| v[key].as_array().unwrap().iter().map(|r| r["durationMs"].as_i64().unwrap()).sum::<i64>();
        assert!(time("daily") > 0);
        assert_eq!(time("daily"), time("models"));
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
        assert_eq!(bots["daily"].as_array().unwrap().iter().map(|r| r["durationMs"].as_i64().unwrap()).sum::<i64>(), 14_000);
        assert_eq!(bots["kpis"]["avgSeconds"], 7.0);
        assert_eq!(bots["kpis"]["artifacts"], 1);
        assert_eq!(bots["kpis"]["leaderTurns"], 0);
        assert_eq!(bots["bots"].as_array().unwrap().len(), 2);
        assert_eq!(bots["teamRuns"]["completed"], 1);
        assert_eq!(bots["delegations"]["completed"], 1);
        assert_eq!(find(&bots["origins"], "origin", "routine")["tasks"], 1);
        assert_eq!(find(&bots["origins"], "origin", "chat")["tasks"], 1);

        // 3) Codex no registró tokens: hay turno, pero ningún recuento con dato (no se inventan ceros).
        let codex_only = db.bots_stats_overview(&filter("today", Some("codex"), None)).unwrap();
        assert_eq!(codex_only["kpis"]["turns"], 1);
        assert_eq!(codex_only["models"][0]["freshCount"], 0);
        assert_eq!(codex_only["models"][0]["outputCount"], 0);
        // El filtro también rige en entregables y actividad: el archivo lo generó Claude.
        assert_eq!(codex_only["kpis"]["artifacts"], 0);
        assert_eq!(codex_only["delegations"]["total"], 0);
    }

    fn find<'a>(rows: &'a Value, key: &str, value: &str) -> &'a Value {
        rows.as_array().unwrap().iter().find(|r| r[key] == value).unwrap_or_else(|| panic!("falta {value} en {rows}"))
    }

    const USAGE: &str = r#"{"inputTokens":1000,"freshInputTokens":100,"cachedInputTokens":850,"cacheWriteInputTokens":50,"cacheWrite5mInputTokens":10,"outputTokens":40}"#;

    /// Sala en modo Equipo con un encargo: Líder → Lía, Líder → Nilo, Líder → Lía (devolución) y cierre.
    fn team_fixture() -> (Db, String, String) {
        let db = fixture();
        let lia = db.create_bot("ba", "C:/bots/ba/work", &crate::db::bots::tests::input("Lía")).unwrap();
        let nilo = db.create_bot("bb", "C:/bots/bb/work", &crate::db::bots::tests::input("Nilo")).unwrap();
        let room = db.create_bot_room("Mesa", &[lia.id.clone(), nilo.id.clone()]).unwrap();
        let leader = db.ensure_team_draft(&room.id, "C:/bots/asistente").unwrap().conversation_id;
        let run = db.create_room_team_run(&room.id, "Informe", &[], "leader", 10).unwrap();
        let turn = |i: i64, bot: &str, action: &str, to: Option<&str>| crate::db::bots::BotRoomTeamTurn {
            turn_index: i, bot_id: bot.into(), bot_name: bot.into(), from_bot_id: None, instruction: None, action: action.into(),
            to_bot_id: to.map(Into::into), content: String::new(), summary: None, artifacts: vec![], message_id: None, completed_at: 0,
        };
        let turns = [
            turn(0, "leader", "dispatch", Some("ba")), turn(1, "ba", "result", Some("leader")),
            turn(2, "leader", "dispatch", Some("bb")), turn(3, "bb", "result", Some("leader")),
            turn(4, "leader", "dispatch", Some("ba")), turn(5, "ba", "result", Some("leader")),
            turn(6, "leader", "complete", None),
        ];
        db.update_room_team_run(&run.id, "leader", None, None, 3, 10, &std::collections::HashMap::new(), &turns, "done", None, None, None).unwrap();
        db.set_room_team_run_dir(&run.id, "C:/bots/rooms/run").unwrap();
        let at = today() + 100_000;
        let member = |bot: &crate::db::bots::Bot, idx: i64, agent: &str, alias: &str, resolved: &str| {
            let conv = db.ensure_bot_room_conversation(&room.id, bot).unwrap();
            let task = db.add_bot_task_with_source(&bot.id, &format!("room:{}:team:{}:turn:{idx}", room.id, run.id), "x", &[]).unwrap();
            let (id, start) = (format!("bot-{idx}"), at + idx * 10_000);
            let conn = db.conn.lock();
            conn.execute("INSERT INTO messages(id,conversation_id,seq,role,agent,model,status,items,created_at) VALUES(?1,?2,?3,'assistant',?4,?5,'done','[]',?6)",
                params![id, conv, idx, agent, resolved, start]).unwrap();
            conn.execute("UPDATE run_insights SET metrics=?2,observed_end=?3 WHERE message_id=?1", params![id, USAGE, start + 5_000]).unwrap();
            conn.execute("INSERT INTO bot_runs(id,task_id,bot_id,message_id,turn,reason,agent,model,outcome,auto_denied,started_at,finished_at)
                VALUES(?1,?2,?3,?1,1,'start',?4,?5,'done',?6,?7,?8)", params![id, task.id, bot.id, agent, alias, i64::from(idx == 3), start, start + 5_000]).unwrap();
            conn.execute("INSERT INTO bot_turn_artifacts(id,bot_id,task_id,message_id,path,size,modified_at,created_at) VALUES(?1,?2,?3,?1,'informe.md',1,1,?4)",
                params![id, bot.id, task.id, start + 5_000]).unwrap();
            conn.execute("UPDATE bot_tasks SET state='done' WHERE id=?1", [&task.id]).unwrap();
        };
        member(&lia, 1, "claude", "default", "claude-opus-5-5");
        member(&nilo, 3, "codex", "gpt-6-luna", "gpt-6-luna");
        member(&lia, 5, "claude", "default", "claude-opus-5-5");
        {
            let conn = db.conn.lock();
            conn.execute("UPDATE bot_room_team_runs SET created_at=?1,finished_at=?2", params![at, at + 90_000]).unwrap();
            for idx in [0, 2, 4, 6] {
                let (id, start) = (format!("leader-{idx}"), at + idx * 10_000 + 1);
                conn.execute("INSERT INTO messages(id,conversation_id,seq,role,agent,model,status,items,created_at) VALUES(?1,?2,?3,'assistant','claude','claude-haiku-5-5','done','[]',?4)",
                    params![id, leader, idx, start]).unwrap();
                conn.execute("UPDATE run_insights SET metrics=?2,observed_end=?3 WHERE message_id=?1", params![id, USAGE, start + 2_000]).unwrap();
            }
        }
        (db, room.id, run.id)
    }

    #[test]
    fn el_lider_cuenta_en_bots_con_sus_tokens_y_nunca_en_el_chat() {
        let (db, room, _) = team_fixture();
        assert_eq!(db.stats_overview(&filter("today", None, None)).unwrap()["kpis"]["turns"], 3);
        let v = db.bots_stats_overview(&filter("today", None, None)).unwrap();
        assert_eq!(v["kpis"]["turns"], 7);
        assert_eq!(v["kpis"]["leaderTurns"], 4);
        assert_eq!(v["kpis"]["activeBots"], 2);
        assert_eq!(v["kpis"]["activeRooms"], 1);
        assert_eq!(v["kpis"]["denied"], 1);
        // 3 turnos de miembros de 5 s y 4 del Líder de 2 s.
        assert_eq!(v["kpis"]["durationMs"], 23_000);
        let leader = find(&v["bots"], "botId", "leader");
        assert_eq!((leader["turns"].as_i64(), leader["tasks"].as_i64()), (Some(4), Some(0)));
        let tokens = find(&v["botModels"], "botId", "leader");
        assert_eq!((tokens["fresh"].as_i64(), tokens["cacheRead"].as_i64(), tokens["cacheWrite"].as_i64(), tokens["output"].as_i64()), (Some(400), Some(3400), Some(200), Some(160)));
        assert_eq!(tokens["cacheWrite5m"], 40);
        // Los desgloses por bot, por sala y por modelo suman lo mismo que el total.
        for key in ["bots", "rooms", "models", "daily", "botModels", "roomModels"] {
            assert_eq!(v[key].as_array().unwrap().iter().map(|r| r["turns"].as_i64().unwrap()).sum::<i64>(), 7, "{key}");
        }
        assert_eq!(find(&v["rooms"], "roomId", &room)["teamRuns"], 1);
        assert_eq!(find(&v["origins"], "origin", "team")["tasks"], 3);
    }

    #[test]
    fn los_bots_se_agrupan_por_el_modelo_resuelto_y_no_por_su_alias() {
        let (db, ..) = team_fixture();
        let v = db.bots_stats_overview(&filter("today", None, None)).unwrap();
        let names: Vec<&str> = v["models"].as_array().unwrap().iter().map(|m| m["model"].as_str().unwrap()).collect();
        assert_eq!(names, ["claude-haiku-5-5", "claude-opus-5-5", "gpt-6-luna"]);
        assert_eq!(v["availableModels"].as_array().unwrap().len(), 3);
    }

    #[test]
    fn encargos_delegaciones_devoluciones_y_entregables_sin_duplicar() {
        let (db, room, _) = team_fixture();
        for (state, at) in [("paused", 200_000), ("stopped", 210_000), ("failed", 220_000)] {
            let run = db.create_room_team_run(&room, state, &[], "leader", 10).unwrap();
            db.conn.lock().execute("UPDATE bot_room_team_runs SET state=?2,created_at=?3 WHERE id=?1", params![run.id, state, today() + at]).unwrap();
        }
        let v = db.bots_stats_overview(&filter("today", None, None)).unwrap();
        let runs = &v["teamRuns"];
        for (key, n) in [("total", 4), ("completed", 1), ("paused", 1), ("stopped", 1), ("failed", 1), ("running", 0), ("dispatches", 3), ("returns", 1)] {
            assert_eq!(runs[key], n, "{key}");
        }
        // Tres versiones del mismo archivo en la carpeta compartida del encargo son un solo entregable.
        assert_eq!(v["kpis"]["artifacts"], 1);
        // Con filtro de proveedor solo cuentan los encargos en los que trabajó.
        let codex = db.bots_stats_overview(&filter("today", Some("codex"), None)).unwrap();
        assert_eq!((codex["teamRuns"]["total"].as_i64(), codex["kpis"]["turns"].as_i64()), (Some(1), Some(1)));
        assert_eq!(db.bots_stats_overview(&filter("today", Some("google"), None)).unwrap()["teamRuns"]["total"], 0);
    }

    #[test]
    fn menciones_directas_en_sala_y_en_chat_aparte_de_las_delegaciones() {
        let (db, room, _) = team_fixture();
        db.add_bot_room_message(&room, "user", None, None, "@Lía mira esto", &["ba".into()], &[]).unwrap();
        db.add_bot_room_message(&room, "user", None, None, "sigue", &[], &[]).unwrap();
        let parent = db.add_bot_task("ba", "hola", &[]).unwrap();
        let both = ["ba".to_owned(), "bb".to_owned()];
        db.create_bot_delegation("ba", "bb", &parent.id, None, 1, "@Nilo", &[], false, None, &both, "done").unwrap();
        db.create_bot_delegation("ba", "bb", &parent.id, None, 1, "ayuda", &[], true, None, &both, "done").unwrap();
        {
            let conn = db.conn.lock();
            conn.execute("UPDATE bot_room_messages SET created_at=?1", [today() + 1]).unwrap();
            conn.execute("UPDATE bot_delegations SET created_at=?1", [today() + 1]).unwrap();
        }
        let v = db.bots_stats_overview(&filter("today", None, None)).unwrap();
        assert_eq!(v["mentions"], json!({ "rooms": 1, "chats": 1 }));
        assert_eq!(v["delegations"]["total"], 1);
    }

    #[test]
    fn turnos_antiguos_sin_mensaje_y_salas_borradas_se_conservan_sin_tokens() {
        let (db, room, _) = team_fixture();
        db.delete_bot_room(&room).unwrap();
        let v = db.bots_stats_overview(&filter("today", None, None)).unwrap();
        // Al borrar la sala se va la conversación del Líder; los turnos de los miembros siguen, sin tokens.
        assert_eq!((v["kpis"]["turns"].as_i64(), v["kpis"]["leaderTurns"].as_i64()), (Some(3), Some(0)));
        assert_eq!(find(&v["rooms"], "roomId", "deleted")["turns"], 3);
        assert!(v["models"].as_array().unwrap().iter().all(|m| m["freshCount"] == 0 && m["outputCount"] == 0));
        assert_eq!(v["teamRuns"]["total"], 0);
    }

    #[test]
    fn el_modelo_base_no_lleva_esfuerzo_ventana_ni_fecha() {
        for (agent, model, base) in [
            ("google", "gemini-4-neon-high", "gemini-4-neon"), ("google", "gemini-4-neon-xhigh", "gemini-4-neon"), ("google", "gemini-4-neon", "gemini-4-neon"),
            ("google", "claude-opus-5-5-medium", "claude-opus-5-5"), ("google", "gemini-pro-orchestrator-neon", "gemini-pro-orchestrator-neon"),
            ("claude", "claude-opus-5-6[1m]", "claude-opus-5-6"), ("claude", "claude-haiku-5-5-20261001", "claude-haiku-5-5"), ("claude", "haiku", "claude-haiku-5-5"),
            ("codex", "gpt-5.1-codex-max", "gpt-5.1-codex-max"), ("codex", "gpt-6.2-sol", "gpt-6.2-sol"), ("claude", "", ""),
        ] {
            assert_eq!(base_model(agent, model, None), base, "{model}");
        }
        let details = |v: Value| base_model("claude", "opus", Some(&v.to_string()));
        assert_eq!(details(json!({ "lastRequestModel": "claude-opus-5-5", "catalogResolved": "claude-opus-5-6" })), "claude-opus-5-5");
        assert_eq!(details(json!({ "lastRequestModel": null, "catalogResolved": "claude-opus-5-6[1m]" })), "claude-opus-5-6");
        assert_eq!(details(json!({ "requestedModel": "opus" })), "opus", "sin rastro del modelo real no se inventa la versión");
        assert_eq!(base_model("claude", "default", Some("no es json")), "default");
    }

    #[test]
    fn agrupa_por_modelo_base_y_resuelve_los_alias_antes_de_sumar() {
        let db = fixture();
        {
            let conn = db.conn.lock();
            for (i, (agent, model, details)) in [
                ("google", "gemini-4-neon-high", "{}"), ("google", "gemini-4-neon-xhigh", "{}"),
                // Turno cortado al cerrarse la aplicación: el mensaje se quedó con el alias.
                ("claude", "opus", r#"{"lastRequestModel":"claude-opus-5-5"}"#), ("claude", "claude-opus-5-5", "{}"), ("claude", "opus", "{}"),
            ].into_iter().enumerate() {
                let (id, at) = (format!("x{i}"), today() + 50_000 + i as i64);
                conn.execute("INSERT INTO messages(id,conversation_id,seq,role,agent,model,status,items,created_at) VALUES(?1,'ca',?2,'assistant',?3,?4,'done','[]',?5)",
                    params![id, 100 + i as i64, agent, model, at]).unwrap();
                conn.execute("UPDATE run_insights SET metrics=?2,details=?3 WHERE message_id=?1", params![id, USAGE, details]).unwrap();
            }
        }
        let v = db.stats_overview(&filter("today", None, None)).unwrap();
        let neon = find(&v["models"], "model", "gemini-4-neon");
        assert_eq!((neon["turns"].as_i64(), neon["fresh"].as_i64(), neon["cacheWrite"].as_i64()), (Some(2), Some(200), Some(100)));
        assert_eq!(neon["cacheWrite5m"], 20);
        // Los turnos anteriores a la 1.0.38 no detallan la vigencia: cero a 5 min.
        assert_eq!(find(&v["models"], "agent", "codex")["cacheWrite5m"], 0);
        assert_eq!(find(&v["models"], "model", "claude-opus-5-5")["turns"], 2);
        assert_eq!(find(&v["models"], "model", "opus")["turns"], 1);
        assert_eq!(v["models"].as_array().unwrap().len(), 5);
        for key in ["models", "daily", "projectModels"] {
            assert_eq!(v[key].as_array().unwrap().iter().map(|r| r["turns"].as_i64().unwrap()).sum::<i64>(), 8, "{key}");
        }
        // El filtro reúne las variantes, venga con la base o con una de ellas.
        for model in ["google/gemini-4-neon", "google/gemini-4-neon-high"] {
            let one = db.stats_overview(&StatsFilter { model: Some(model.into()), ..filter("today", None, None) }).unwrap();
            assert_eq!(one["kpis"]["turns"], 2, "{model}");
        }
    }

    #[test]
    fn filtro_de_modelo_en_chat_y_bots_y_de_proyecto_en_bots() {
        let (db, ..) = team_fixture();
        let by_model = |model: &str| StatsFilter { model: Some(model.into()), ..filter("today", None, None) };
        let chat = db.stats_overview(&by_model("claude/haiku")).unwrap();
        assert_eq!(chat["kpis"]["turns"], 2);
        assert_eq!(chat["models"].as_array().unwrap().len(), 1);
        assert_eq!(chat["availableModels"].as_array().unwrap().len(), 2, "el selector conserva los demás modelos");
        // Mismo nombre con otro proveedor: no coincide.
        assert_eq!(db.stats_overview(&by_model("codex/haiku")).unwrap()["kpis"]["turns"], 0);
        let bots = db.bots_stats_overview(&by_model("claude/claude-opus-5-5")).unwrap();
        assert_eq!((bots["kpis"]["turns"].as_i64(), bots["kpis"]["leaderTurns"].as_i64()), (Some(2), Some(0)));
        // Un bot no pertenece a un proyecto del usuario: con ese filtro no hay nada que sumar al Chat.
        let project = db.bots_stats_overview(&filter("today", None, Some("pa"))).unwrap();
        assert_eq!((project["kpis"]["turns"].as_i64(), project["teamRuns"]["total"].as_i64()), (Some(0), Some(0)));
    }

    #[test]
    fn el_inicio_por_fecha_local_corrige_el_cambio_de_hora() {
        let (since, before) = (today() - 6 * DAY - 3_600_000, today() - 13 * DAY - 3_600_000);
        let f = StatsFilter { since: Some(since), previous_since: Some(before), ..filter("7d", None, None) };
        let w = window_of(&f).unwrap();
        assert_eq!((w.since, w.previous.unwrap().0), (since, before));
        assert!(w.previous.unwrap().1 <= w.since, "los periodos no se solapan");
        assert!(window_of(&StatsFilter { since: Some(NOW + 1), ..f }).is_err());
        assert_eq!(window_of(&StatsFilter { since: Some(5), ..filter("all", None, None) }).unwrap().since, 0);
    }
}
