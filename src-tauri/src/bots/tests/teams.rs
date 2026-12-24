//! Salas en modo Equipo con Líder fijo: menciones directas, encargos del Líder y vuelta de cada resultado,
//! aislamiento «Sin sesgo», topes anti-bucle y consultas a los bots de apoyo. CLIs simuladas, ningún proveedor real.
use super::*;
use crate::db::bots::{BotModel, BotRoomConfigInput, BotRoomTeamRun};

/// Modelo del Líder en las pruebas (CLI simulada).
pub(super) fn leader_model() -> BotModel {
    BotModel { agent: "claude".into(), model: "haiku".into(), effort: Some("medium".into()), account_id: None }
}

/// Respuesta simulada que pide ayuda (`consult`) a `target` sin soltar el turno.
fn ask(text: &str, target: &str, brief: &str) -> Value {
    let block = json!({ "status": "done", "summary": text, "consult": { "to_bot": target, "instruction": brief } });
    json!(format!("{text}\n```duovra-bot\n{block}\n```"))
}

fn says(text: &str) -> Value {
    json!(format!("{text}{}", close("done")))
}

/// Turno del Líder con su decisión.
pub(super) fn lead(text: &str, decision: Value) -> Value {
    json!(format!("{text}\n```duovra-leader\n{decision}\n```"))
}

/// El Líder encarga `instruction` a `to`.
pub(super) fn dispatch(to: &str, instruction: &str) -> Value {
    lead(&format!("Se lo encargo a {to}."), json!({ "action": "dispatch", "to_bot": to, "instruction": instruction }))
}

/// El Líder entrega el resultado final.
pub(super) fn deliver(text: &str) -> Value {
    lead(text, json!({ "action": "complete" }))
}

/// Respuestas por turno, en orden. Una que sobre repite la última.
pub(super) fn script(replies: &[Value]) -> String {
    format!("(turn) => {list}[Math.min(turn, {n}) - 1]", list = json!(replies), n = replies.len())
}

/// Como `script`, pero el turno `stuck` no termina hasta que lo detienen.
fn script_stuck(replies: &[Value], stuck: usize) -> String {
    format!("(turn) => {{ if (turn === {stuck}) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); return {}[turn - 1]; }}", json!(replies))
}

pub(super) fn team(principals: &[&str], support: &[&str], cooperative: bool) -> BotRoomConfigInput {
    let ids = |list: &[&str]| list.iter().map(|b| b.to_string()).collect::<Vec<_>>();
    BotRoomConfigInput {
        name: "Equipo".into(),
        member_ids: [ids(principals), ids(support)].concat(),
        support_ids: ids(support),
        mode: if cooperative { "team" } else { "free" }.into(),
        leader: cooperative.then(leader_model),
        ..Default::default()
    }
}

pub(super) fn room_of(sim: &Sim, input: BotRoomConfigInput) -> String {
    let valid = rooms::validate_room_config(&sim.studio, input, |_| true).unwrap();
    sim.studio.db.create_bot_room_with_config(&valid).unwrap().id
}

pub(super) fn specialist(sim: &Sim, name: &str, role: &str) -> String {
    bot(sim, |i| { i.name = name.into(); i.role = role.into(); i.models.truncate(1); })
}

fn bot_says(sim: &Sim, room: &str) -> Vec<(String, String)> {
    sim.studio.db.list_bot_room_messages(room, 50).unwrap().into_iter()
        .filter_map(|m| Some((sim.studio.db.get_bot(&m.bot_id?).unwrap().name, m.content))).collect()
}

pub(super) fn text(log: &Path, turn: usize) -> String {
    records(log)[turn - 1]["text"].as_str().unwrap().to_owned()
}

fn is_leader(log: &Path, turn: usize) -> bool {
    text(log, turn).contains("duovra-leader")
}

/// Quién trabajó en cada turno del encargo y qué hizo.
fn steps(run: &BotRoomTeamRun) -> Vec<(&str, &str)> {
    run.turns.iter().map(|t| (t.bot_name.as_str(), t.action.as_str())).collect()
}

/// Lo que ha dicho el Líder en la sala.
fn leader_said(sim: &Sim, room: &str) -> Vec<String> {
    let thread = commands::room_thread(&sim.studio, room).unwrap();
    thread["leader"]["messages"].as_array().unwrap().iter()
        .filter(|m| m["role"] == "assistant").map(|m| m["content"].as_str().unwrap().to_owned()).collect()
}

async fn consult(sim: &Sim, room: &str, status: &str) -> BotDelegation {
    sim.until(&format!("consulta en {status}"), WAIT, |s| {
        s.studio.db.list_room_delegations(room).unwrap().pop().filter(|d| d.status == status)
    }).await
}

pub(super) async fn team_run_in(sim: &Sim, room: &str, state: &str) -> BotRoomTeamRun {
    let run = ended_team_run(sim, room).await;
    assert_eq!(run.state, state, "{run:?}");
    run
}

async fn leader_idle(sim: &Sim, room: &str) {
    sim.until("Líder libre", WAIT, |s| (!rooms_leader_busy(s, room)).then_some(())).await;
}

fn rooms_leader_busy(sim: &Sim, room: &str) -> bool {
    super::super::leader::busy(&sim.studio, room)
}

#[test]
fn una_sala_valida_sus_roles_aislamiento_lider_y_limite_y_los_conserva() {
    let sim = Sim::new("bot-team-roles");
    let (lia, nilo, uma) = (specialist(&sim, "Lía", "Redacción"), specialist(&sim, "Nilo", "Código"), specialist(&sim, "Uma", "Pruebas"));
    let check = |input| rooms::validate_room_config(&sim.studio, input, |_| true);
    let refused = |input| check(input).unwrap_err().to_string();

    assert!(refused(team(&[], &[&lia, &nilo], false)).contains("bot principal"));
    let mut bad_max = team(&[&lia, &nilo], &[], true);
    bad_max.max_handoffs = 25;
    assert!(refused(bad_max).contains("entre 2 y 20"));
    let mut bad_agent = team(&[&lia, &nilo], &[], true);
    bad_agent.leader = Some(BotModel { agent: "otro".into(), ..leader_model() });
    assert!(check(bad_agent).is_err(), "el Líder solo trabaja con Claude Code o Codex");
    // Sin modelo, el Líder hereda el predeterminado de Ajustes → Bots.
    let mut inherit = team(&[&lia, &nilo], &[], true);
    inherit.leader = Some(BotModel { model: "  ".into(), ..leader_model() });
    assert_eq!(check(inherit).unwrap().leader, None);

    // Un rol o «Sin sesgo» de alguien que no está en la sala no se guarda.
    let mut stale = team(&[&lia, &nilo], &[], false);
    stale.support_ids = vec![uma.clone(), nilo.clone(), nilo.clone()];
    stale.blind_ids = vec![uma.clone(), lia.clone()];
    let cleaned = check(stale).unwrap();
    assert_eq!(cleaned.support_ids, [nilo.as_str()]);
    assert_eq!(cleaned.blind_ids, [lia.as_str()]);

    let made = rooms::create(&sim.studio, " Mesa ", &[lia.clone(), nilo.clone()], vec![nilo.clone()]).unwrap();
    assert_eq!((made.name.as_str(), made.support_ids.as_slice(), made.mode.as_str()), ("Mesa", [nilo.clone()].as_slice(), "free"));
    assert!(rooms::create(&sim.studio, "Mesa", &[lia.clone(), nilo.clone()], vec![lia.clone(), nilo.clone()]).is_err());

    let mut cfg = team(&[&lia, &nilo], &[&uma], true);
    cfg.blind_ids = vec![nilo.clone()];
    cfg.dynamics = "Lía abre, Nilo revisa sin sesgo.".into();
    cfg.max_handoffs = 12;
    let room = room_of(&sim, cfg);
    let saved = sim.studio.db.get_bot_room(&room).unwrap();
    assert_eq!((saved.member_ids.len(), saved.support_ids.as_slice(), saved.blind_ids.as_slice(), saved.max_handoffs),
        (3, [uma.clone()].as_slice(), [nilo.clone()].as_slice(), 12));
    assert_eq!(saved.leader, Some(leader_model()));
    let mut renamed_cfg = team(&[&lia, &uma], &[&uma], true);
    renamed_cfg.name = "Otro nombre".into();
    let renamed = sim.studio.db.update_bot_room_config(&room, &check(renamed_cfg).unwrap()).unwrap();
    assert_eq!((renamed.name.as_str(), renamed.support_ids.as_slice(), renamed.leader), ("Otro nombre", [uma.clone()].as_slice(), Some(leader_model())));
}

#[tokio::test]
async fn en_una_sala_de_equipo_la_mencion_directa_responde_sin_pasar_por_el_lider() {
    let sim = Sim::new("bot-team-mention");
    let log = claude(&sim, &always(&format!("Revisado.{}", close("done"))));
    let (comp, juez) = (specialist(&sim, "Comparador", ""), specialist(&sim, "Juez Norte", "Revisión"));
    let room = room_of(&sim, team(&[&comp, &juez], &[], true));

    for (n, said) in ["@Juez Norte revisa esto", "@JUEZ  NORTE otra vez", "@juez norte, y ahora tú"].iter().enumerate() {
        rooms::send_message(&sim.studio, &room, said, &[], None).unwrap();
        sim.until("respuesta de Juez", WAIT, |s| (bot_says(s, &room).len() == n + 1).then_some(())).await;
        settled(&sim, &juez, "done").await;
    }
    // El bot elegido en el selector también responde directamente.
    rooms::send_message(&sim.studio, &room, "y esto", &[], Some(&juez)).unwrap();
    sim.until("respuesta de Juez", WAIT, |s| (bot_says(s, &room).len() == 4).then_some(())).await;

    assert_eq!(bot_says(&sim, &room).iter().map(|(name, _)| name.as_str()).collect::<Vec<_>>(), ["Juez Norte"; 4]);
    assert_eq!(records(&log).len(), 4);
    assert!((1..=4).all(|n| !is_leader(&log, n)), "el Líder no interviene");
    assert!(sim.studio.db.latest_room_team_run(&room).unwrap().is_none(), "ni se abre un encargo de equipo");
    assert!(sim.studio.db.list_bot_tasks(&comp, 5).unwrap().is_empty());
    let users = sim.studio.db.list_bot_room_messages(&room, 50).unwrap().into_iter().filter(|m| m.sender_kind == "user").collect::<Vec<_>>();
    assert_eq!(users[0].mentions, [juez.as_str()]);
}

#[tokio::test]
async fn el_lider_coordina_el_ciclo_completo_y_cada_resultado_vuelve_a_el() {
    let sim = Sim::new("bot-team-leader-cycle");
    let events = Events::new();
    // Usuario → Líder → Comparador → Líder → Juez (rechaza) → Líder → Comparador (corrige) → Líder → Juez (aprueba)
    // → Líder → Informante → Líder (entrega final).
    let log = claude(&sim, &script(&[
        dispatch("Comparador", "Compara AWS, Azure y GCP en coste y latencia."),
        says("Borrador v1: tabla comparativa."),
        lead("Que lo revise Juez.", json!({ "action": "dispatch", "to_bot": "Juez", "instruction": "Revisa la comparativa con criterio propio.", "context": "CONTEXTO_DEL_LIDER" })),
        says("Rechazado: faltan los costes de salida de datos."),
        dispatch("Comparador", "Corrige los costes de salida de datos que señala Juez."),
        says("Borrador v2 con costes de salida."),
        dispatch("Juez", "Revisa de nuevo la comparativa corregida."),
        says("Aprobado."),
        dispatch("Informante", "Redacta el informe final para el usuario."),
        says("Informe: GCP gana en latencia."),
        deliver("Entrega final: GCP gana en latencia y AWS en coste."),
    ]));
    let (comp, juez, informante) = (
        specialist(&sim, "Comparador", "Comparativa"),
        specialist(&sim, "Juez", "Revisión crítica"),
        specialist(&sim, "Informante", "Informe final"),
    );
    let mut cfg = team(&[&comp, &juez, &informante], &[], true);
    cfg.blind_ids = vec![juez.clone()];
    cfg.dynamics = "Comparador compara, Juez revisa sin sesgo, Informante redacta.".into();
    let room = room_of(&sim, cfg);

    rooms::send_message(&sim.studio, &room, "Compara proveedores cloud", &[], None).unwrap();

    let run = team_run_in(&sim, &room, "done").await;
    assert_eq!(steps(&run), [
        ("Líder", "dispatch"), ("Comparador", "result"),
        ("Líder", "dispatch"), ("Juez", "result"),
        ("Líder", "dispatch"), ("Comparador", "result"),
        ("Líder", "dispatch"), ("Juez", "result"),
        ("Líder", "dispatch"), ("Informante", "result"),
        ("Líder", "complete"),
    ]);
    assert_eq!((run.handoff_count, records(&log).len()), (5, 11));
    assert!([1, 3, 5, 7, 9, 11].into_iter().all(|n| is_leader(&log, n)) && ![2, 4, 6, 8, 10].into_iter().any(|n| is_leader(&log, n)));
    // Cada resultado vuelve al Líder, que decide el siguiente paso.
    assert!(text(&log, 3).contains("<duovra_team_result from=\"Comparador\">") && text(&log, 3).contains("Borrador v1"));
    assert!(text(&log, 5).contains("faltan los costes de salida"));
    assert!(text(&log, 1).contains("Compara proveedores cloud") && text(&log, 1).contains("Juez (specialist, unbiased"), "{}", text(&log, 1));
    // Juez («Sin sesgo») recibe el encargo, la instrucción y el contexto explícito del Líder, pero NUNCA el turno de Comparador.
    let juez_prompt = text(&log, 4);
    assert!(juez_prompt.contains("Compara proveedores cloud") && juez_prompt.contains("Revisa la comparativa con criterio propio."));
    assert!(juez_prompt.contains("CONTEXTO_DEL_LIDER"), "el contexto preparado por el Líder no se descarta silenciosamente: {juez_prompt}");
    assert!(!juez_prompt.contains("Borrador v1"), "{juez_prompt}");
    // Comparador vuelve a trabajar sabiendo que corrige tras la revisión de Juez; Informante ve el resumen breve de rondas previas.
    assert!(text(&log, 6).contains("returned for fixes after Juez's review") && text(&log, 6).contains("Corrige los costes"), "{}", text(&log, 6));
    assert!(text(&log, 10).contains("Borrador v2") && text(&log, 10).contains("Aprobado."));
    // Los turnos intermedios de especialistas NO ensucian `bot_room_messages` (viven en `teamRuns`).
    assert!(bot_says(&sim, &room).is_empty(), "los turnos intermedios no se insertan como mensajes públicos");
    let thread = commands::room_thread(&sim.studio, &room).unwrap();
    assert_eq!(thread["teamRuns"].as_array().unwrap().len(), 1);
    // El hilo principal muestra solo la entrega final del Líder (sin los 5 mensajes intermedios `dispatch`).
    let said = leader_said(&sim, &room);
    assert_eq!(said, ["Entrega final: GCP gana en latencia y AWS en coste."]);
    assert!(said.iter().all(|s| !s.contains("duovra-leader")));
    let rooms = sim.studio.db.list_bot_rooms().unwrap();
    let listed = rooms.iter().find(|r| r.id == room).unwrap();
    assert_eq!(
        listed.last_message.as_ref().map(|m| (m.sender_kind.as_str(), m.content.as_str())),
        Some(("leader", "Entrega final: GCP gana en latencia y AWS en coste.")),
        "lastMessage en la barra lateral refleja la respuesta final del Líder"
    );
    let handoffs = events.seen.lock().iter().filter(|(_, v)| v["type"] == "team_run_handoff" && v["roomId"] == room.as_str() && v["fromBotId"] == "leader").count();
    assert_eq!(handoffs, 5);
    for id in [&comp, &juez, &informante] {
        assert!(sim.studio.db.active_bot_task(id).unwrap().is_none());
    }
    leader_idle(&sim, &room).await;
}

#[tokio::test]
async fn hablar_con_el_lider_sin_encargar_nada_no_abre_un_encargo() {
    let sim = Sim::new("bot-team-leader-talk");
    let log = claude(&sim, &always("Puedo coordinar a Lía y Nilo. ¿Qué necesitas?"));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], true));

    rooms::send_message(&sim.studio, &room, "¿Qué sabe hacer este equipo?", &[], None).unwrap();

    sim.until("respuesta del Líder", WAIT, |s| (leader_said(s, &room) == ["Puedo coordinar a Lía y Nilo. ¿Qué necesitas?"]).then_some(())).await;
    leader_idle(&sim, &room).await;
    sim.until("sin encargo", WAIT, |s| s.studio.db.latest_room_team_run(&room).unwrap().is_none().then_some(())).await;
    assert_eq!(records(&log).len(), 1);
    assert_eq!(leader_said(&sim, &room), ["Puedo coordinar a Lía y Nilo. ¿Qué necesitas?"]);
    // Lo que escribió el usuario se ve una sola vez, en la sala.
    let thread = commands::room_thread(&sim.studio, &room).unwrap();
    assert!(thread["leader"]["messages"].as_array().unwrap().iter().all(|m| m["role"] == "assistant"));
}

#[tokio::test]
async fn una_sala_migrada_sin_lider_propio_usa_el_modelo_predeterminado() {
    let sim = Sim::new("bot-team-leader-default");
    let log = claude(&sim, &always("Hola, soy el Líder."));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let mut cfg = team(&[&lia, &nilo], &[], true);
    cfg.leader = None;
    let room = room_of(&sim, cfg);
    let mut defaults = settings::load(&sim.studio.db);
    defaults.default_model = String::new();
    settings::save(&sim.studio.db, defaults.clone()).unwrap();

    let refused = rooms::send_message(&sim.studio, &room, "hola", &[], None).unwrap_err().to_string();
    assert!(refused.contains("Elige el modelo del Líder"), "{refused}");
    assert!(sim.studio.db.list_bot_room_messages(&room, 10).unwrap().is_empty(), "el mensaje no se pierde a medias");

    (defaults.default_agent, defaults.default_model) = ("claude".into(), "haiku".into());
    settings::save(&sim.studio.db, defaults).unwrap();
    rooms::send_message(&sim.studio, &room, "hola", &[], None).unwrap();
    sim.until("respuesta del Líder", WAIT, |s| (leader_said(s, &room) == ["Hola, soy el Líder."]).then_some(())).await;
    assert_eq!(records(&log).len(), 1);
}

#[tokio::test]
async fn tope_de_tres_encargos_al_mismo_bot_limite_global_y_destino_inexistente_pausan_limpiamente() {
    // 1) El Líder encarga por cuarta vez trabajo al mismo bot: pausa y el usuario decide cómo seguir.
    {
        let sim = Sim::new("bot-team-retry-limit");
        let log = claude(&sim, &script(&[
            dispatch("Comparador", "versión 1"), says("v1"),
            dispatch("Comparador", "versión 2"), says("v2"),
            dispatch("Comparador", "versión 3"), says("v3"),
            dispatch("Comparador", "versión 4"),
            deliver("Cierro con la versión 3."),
        ]));
        let (comp, juez) = (specialist(&sim, "Comparador", ""), specialist(&sim, "Juez", ""));
        let room = room_of(&sim, team(&[&comp, &juez], &[], true));

        rooms::send_message(&sim.studio, &room, "Mejora el plan", &[], None).unwrap();

        let paused = team_run_in(&sim, &room, "paused").await;
        assert_eq!((paused.pause_reason.as_deref(), paused.handoff_count, records(&log).len()), (Some("retry_limit"), 3, 7));
        assert_eq!(steps(&paused).last(), Some(&("Líder", "paused")));
        assert!(sim.studio.db.active_bot_task(&comp).unwrap().is_none());
        let sys: Vec<_> = sim.studio.db.list_bot_room_messages(&room, 50).unwrap().into_iter().filter(|m| m.sender_kind == "system").collect();
        assert!(sys.last().is_some_and(|m| m.content.contains("3 veces") && m.content.contains("Comparador")), "{sys:?}");

        // Responder en la sala devuelve la palabra al Líder, que cierra el encargo.
        leader_idle(&sim, &room).await;
        rooms::send_message(&sim.studio, &room, "Cierra con la versión actual", &[], None).unwrap();
        let done = team_run_in(&sim, &room, "done").await;
        assert_eq!((steps(&done).last(), records(&log).len()), (Some(&("Líder", "complete")), 8));
        assert!(text(&log, 8).contains("Cierra con la versión actual"));
    }

    // 2) Límite global de encargos (max_handoffs = 2): el tercero pausa limpiamente y Detener lo cierra.
    {
        let sim = Sim::new("bot-team-global-cap");
        claude(&sim, &script(&[dispatch("Nilo", "paso 1"), says("hecho 1"), dispatch("Uma", "paso 2"), says("hecho 2"), dispatch("Lía", "paso 3")]));
        let (lia, nilo, uma) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""), specialist(&sim, "Uma", ""));
        let mut cfg = team(&[&lia, &nilo, &uma], &[], true);
        cfg.max_handoffs = 2;
        let room = room_of(&sim, cfg);

        rooms::send_message(&sim.studio, &room, "Encargo corto", &[], None).unwrap();

        let paused = team_run_in(&sim, &room, "paused").await;
        assert_eq!((paused.pause_reason.as_deref(), paused.handoff_count), (Some("handoff_limit"), 2));
        assert!(paused.pause_detail.as_deref().is_some_and(|d| d.contains("límite de 2 delegaciones")));
        for id in [&lia, &nilo, &uma] {
            assert!(sim.studio.db.active_bot_task(id).unwrap().is_none());
        }
        leader_idle(&sim, &room).await;
        rooms::stop_team_run(&sim.studio, &room).await.unwrap();
        assert_eq!(sim.studio.db.latest_room_team_run(&room).unwrap().unwrap().state, "stopped");
    }

    // 3) El Líder nombra a alguien que no está en la sala: pausa sin que nadie trabaje.
    {
        let sim = Sim::new("bot-team-invalid-target");
        claude(&sim, &script(&[dispatch("Lía", "abre"), says("abierto"), dispatch("Fantasma", "sigue tú")]));
        let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
        let room = room_of(&sim, team(&[&lia, &nilo], &[], true));

        rooms::send_message(&sim.studio, &room, "Prueba", &[], None).unwrap();

        let paused = team_run_in(&sim, &room, "paused").await;
        assert_eq!(paused.pause_reason.as_deref(), Some("invalid_target"));
        assert!(paused.pause_detail.as_deref().is_some_and(|d| d.contains("«Fantasma»")));
        assert!(sim.studio.db.list_bot_tasks(&nilo, 5).unwrap().is_empty());
    }
}

#[tokio::test]
async fn un_especialista_consulta_al_bot_de_apoyo_y_su_resultado_vuelve_al_lider() {
    let sim = Sim::new("bot-team-consult");
    let log = claude(&sim, &script(&[
        dispatch("Lía", "Redacta el informe."),
        says("Contexto SECRETO_TURNO_1."),
        lead("Ahora Nilo.", json!({ "action": "dispatch", "to_bot": "Nilo", "instruction": "Comprueba los números de forma independiente.", "context": "CRITERIO_OBJETIVO_LIDER" })),
        ask("Necesito comprobarlo con Tester.", "Tester", "Comprueba el cálculo 2+2"),
        says("Comprobado: RESULTADO_CUATRO."),
        says("Informe final con el cálculo comprobado."),
        deliver("Todo revisado."),
    ]));
    let (lia, nilo, tester) = (specialist(&sim, "Lía", "Redacción"), specialist(&sim, "Nilo", "Análisis"), specialist(&sim, "Tester", "Pruebas técnicas"));
    let events = Events::new();
    let mut cfg = team(&[&lia, &nilo], &[&tester], true);
    cfg.blind_ids = vec![nilo.clone()];
    let room = room_of(&sim, cfg);

    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None).unwrap();

    let run = team_run_in(&sim, &room, "done").await;
    assert_eq!(steps(&run), [("Líder", "dispatch"), ("Lía", "result"), ("Líder", "dispatch"), ("Nilo", "result"), ("Líder", "complete")]);
    assert_eq!(run.turns[3].content, "Informe final con el cálculo comprobado.");
    assert_eq!(records(&log).len(), 7);
    let del = consult(&sim, &room, "done").await;
    assert_eq!((del.from_bot_id.as_str(), del.to_bot_id.as_str(), del.depth), (nilo.as_str(), tester.as_str(), 1));
    assert_eq!(del.answer.as_deref(), Some("Comprobado: RESULTADO_CUATRO."));
    assert!(!events.seen.lock().iter().any(|(_, v)| v["type"] == "delegation_proposed" && v["roomId"] == room.as_str()));
    assert!(bot_says(&sim, &room).is_empty(), "los turnos intermedios de especialistas no se publican en bot_room_messages");

    // Nilo («Sin sesgo») no ve el trabajo de Lía, sí recibe el contexto objetivo del Líder, y consultar no rompe el aislamiento.
    assert!(!text(&log, 4).contains("SECRETO_TURNO_1"), "Sin sesgo no ve turnos previos: {}", text(&log, 4));
    assert!(text(&log, 4).contains("CRITERIO_OBJETIVO_LIDER"), "Sin sesgo conserva el contexto del Líder: {}", text(&log, 4));
    let asked = text(&log, 5);
    assert!(asked.contains("Comprueba el cálculo 2+2") && asked.contains("Nilo") && asked.contains("Prepara el informe"), "{asked}");
    assert!(!asked.contains("SECRETO_TURNO_1"), "consultar no rompe el aislamiento: {asked}");
    assert!(text(&log, 6).contains("RESULTADO_CUATRO") && text(&log, 6).contains("Tester"));
    assert!(text(&log, 7).contains("Informe final") && !text(&log, 7).contains("Necesito comprobarlo"));
}

#[tokio::test]
async fn las_consultas_respetan_la_profundidad_los_ciclos_y_no_repiten_companero() {
    let sim = Sim::new("bot-team-guards");
    let mut cfg = settings::load(&sim.studio.db);
    cfg.max_delegation_depth = 2;
    settings::save(&sim.studio.db, cfg).unwrap();
    let ask_free = |text: &str, target: &str, brief: &str| {
        let block = json!({ "status": "done", "summary": text, "delegate": { "target_bot": target, "brief": brief } });
        json!(format!("{text}\n```duovra-bot\n{block}\n```"))
    };
    let log = claude(&sim, &script(&[
        ask_free("Pregunto a Nilo.", "Nilo", "uno"),
        ask_free("Pregunto a Uma.", "Uma", "dos"),
        ask_free("Vuelvo a Lía.", "Lía", "ciclo"),
        says("Nilo: ya está."),
        ask_free("Cierro yo.", "Nilo", "otra vez"),
    ]));
    let (lia, nilo, uma) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""), specialist(&sim, "Uma", ""));
    let room = room_of(&sim, team(&[&lia], &[&nilo, &uma], false));

    rooms::send_message(&sim.studio, &room, "Resuélvelo", &[], None).unwrap();

    settled(&sim, &lia, "done").await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(records(&log).len(), 5);
    let depths: Vec<i64> = sim.studio.db.list_room_delegations(&room).unwrap().iter().map(|d| d.depth).collect();
    assert_eq!(depths, [1, 2]);
    assert_eq!(bot_says(&sim, &room), [("Lía".to_owned(), "Cierro yo.".to_owned())]);
    assert!(text(&log, 4).contains("Vuelvo a Lía."));
    assert!(text(&log, 5).contains("Nilo: ya está."));
}

#[tokio::test]
async fn si_el_consultado_no_puede_ayudar_el_turno_termina_sin_el() {
    let sim = Sim::new("bot-team-unavailable");
    let log = claude(&sim, &script(&[dispatch("Lía", "informe"), ask("Pregunto a Tester.", "Tester", "comprueba"), says("Termino sin la comprobación."), deliver("Listo.")]));
    let (lia, nilo, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""), specialist(&sim, "Tester", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[&tester], true));
    let work = sim.studio.db.get_project(&sim.studio.db.get_bot(&tester).unwrap().project_id).unwrap().path;
    std::fs::remove_dir_all(&work).unwrap();

    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None).unwrap();

    team_run_in(&sim, &room, "done").await;
    let del = consult(&sim, &room, "failed").await;
    assert!(del.result_summary.is_some_and(|s| s.contains("no existe")));
    assert!(text(&log, 3).contains("Tester") && text(&log, 3).contains("no ha podido"), "{}", text(&log, 3));
    assert!(sim.studio.db.active_bot_task(&tester).unwrap().is_none());
}

#[tokio::test]
async fn si_el_consultado_se_queda_sin_limite_el_turno_no_espera_al_usuario() {
    let sim = Sim::new("bot-team-day-limit");
    let log = claude(&sim, &script(&[dispatch("Lía", "informe"), ask("Pregunto a Tester.", "Tester", "comprueba"), says("Termino sin la comprobación."), deliver("Listo.")]));
    let lia = specialist(&sim, "Lía", "");
    let nilo = specialist(&sim, "Nilo", "");
    let tester = bot(&sim, |i| { i.name = "Tester".into(); i.models.truncate(1); i.limits.max_turns_per_day = 1; });
    sim.studio.db.exec_for_tests(&format!(
        "INSERT INTO bot_tasks(id,bot_id,prompt,state,position,created_at) VALUES('antes','{tester}','x','done',1,0);
         INSERT INTO bot_runs(id,task_id,bot_id,turn,reason,agent,model,outcome,started_at,finished_at)
         VALUES('r','antes','{tester}',1,'start','claude','haiku','done',{now},{now});", now = crate::util::now_ms())).unwrap();
    let room = room_of(&sim, team(&[&lia, &nilo], &[&tester], true));

    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None).unwrap();

    team_run_in(&sim, &room, "done").await;
    consult(&sim, &room, "failed").await;
    assert_eq!(records(&log).len(), 4);
    assert!(sim.studio.db.active_bot_task(&tester).unwrap().is_none());
}

#[tokio::test]
async fn detener_el_encargo_detiene_tambien_la_consulta_en_curso() {
    let sim = Sim::new("bot-team-stop");
    let log = claude(&sim, &script_stuck(&[dispatch("Lía", "informe"), ask("Pregunto a Tester.", "Tester", "comprueba"), says("tarde")], 3));
    let (lia, nilo, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""), specialist(&sim, "Tester", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[&tester], true));
    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None).unwrap();
    sim.until("Tester trabajando", WAIT, |_| (records(&log).len() == 3).then_some(())).await;
    let waiting = sim.studio.db.active_bot_task(&lia).unwrap().unwrap();
    assert_eq!((waiting.state.as_str(), sim.studio.db.active_room_team_run(&room).unwrap().unwrap().active_task_id), ("running", Some(waiting.id)));

    rooms::stop_team_run(&sim.studio, &room).await.unwrap();

    team_run_in(&sim, &room, "stopped").await;
    settled(&sim, &tester, "cancelled").await;
    settled(&sim, &lia, "cancelled").await;
    consult(&sim, &room, "cancelled").await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(records(&log).len(), 3, "nadie continúa después de detener");
}

#[tokio::test]
async fn detener_al_lider_mientras_decide_cierra_el_encargo() {
    let sim = Sim::new("bot-team-stop-leader");
    let log = claude(&sim, &script_stuck(&[dispatch("Lía", "informe"), says("hecho"), says("nunca")], 3));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], true));
    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None).unwrap();
    sim.until("Líder decidiendo", WAIT, |_| (records(&log).len() == 3).then_some(())).await;
    assert!(rooms_leader_busy(&sim, &room));

    rooms::stop_team_run(&sim.studio, &room).await.unwrap();

    let run = team_run_in(&sim, &room, "stopped").await;
    assert_eq!(steps(&run), [("Líder", "dispatch"), ("Lía", "result")]);
    leader_idle(&sim, &room).await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!((records(&log).len(), sim.studio.db.latest_room_team_run(&room).unwrap().unwrap().state.as_str()), (3, "stopped"));
}

#[tokio::test]
async fn detener_solo_al_consultado_devuelve_el_turno_a_quien_pregunto() {
    let sim = Sim::new("bot-team-stop-child");
    let log = claude(&sim, &script_stuck(&[dispatch("Lía", "informe"), ask("Pregunto a Tester.", "Tester", "comprueba"), says("tarde"), says("Sigo sin Tester."), deliver("Listo.")], 3));
    let (lia, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Tester", ""));
    let room = room_of(&sim, team(&[&lia], &[&tester], true));
    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None).unwrap();
    sim.until("Tester trabajando", WAIT, |_| (records(&log).len() == 3).then_some(())).await;

    supervisor::stop(&sim.studio, &tester).await.unwrap();

    let run = team_run_in(&sim, &room, "done").await;
    assert_eq!(run.turns[1].content, "Sigo sin Tester.");
}

#[tokio::test]
async fn una_consulta_en_cola_que_se_quita_o_cuyo_bot_se_elimina_no_deja_el_turno_esperando() {
    for delete in [false, true] {
        let sim = Sim::new(if delete { "bot-team-deleted" } else { "bot-team-unqueued" });
        let log = claude(&sim, &script_stuck(&[says("tarde"), dispatch("Lía", "informe"), ask("Pregunto a Tester.", "Tester", "comprueba"), says("Sigo sin Tester."), deliver("Listo.")], 1));
        let (lia, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Tester", ""));
        let room = room_of(&sim, team(&[&lia], &[&tester], true));
        supervisor::send(&sim.studio, &tester, "algo largo", &[]).unwrap();
        sim.until("Tester ocupado", WAIT, |_| (records(&log).len() == 1).then_some(())).await;
        rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None).unwrap();
        let del = consult(&sim, &room, "running").await;

        if delete {
            assert!(commands::delete(&sim.studio, &tester, false).is_err(), "con un turno vivo no se elimina");
            sim.studio.db.set_setting(supervisor::GLOBAL_PAUSE_SETTING, &json!(true)).unwrap();
            let stopped = sim.studio.db.active_bot_task(&tester).unwrap().unwrap();
            supervisor::stop(&sim.studio, &tester).await.unwrap();
            // El turno deja de estar vivo antes de cerrarse, y su cierre vuelve a despachar: si llegara ya sin
            // pausa, empezaría la consulta en cola. Con `gate` tomado, el turno cerrado indica que ya despachó.
            sim.until("turno de Tester cerrado", WAIT, |s| {
                let _gate = s.studio.bots.gate.lock();
                s.studio.db.list_bot_runs(&stopped.id).unwrap().iter().all(|r| r.finished_at.is_some()).then_some(())
            }).await;
            sim.studio.db.set_setting(supervisor::GLOBAL_PAUSE_SETTING, &json!(false)).unwrap();
            commands::delete(&sim.studio, &tester, false).unwrap();
        } else {
            supervisor::close(&sim.studio, &del.child_task_id.unwrap()).unwrap();
        }

        let run = team_run_in(&sim, &room, "done").await;
        assert_eq!(run.turns[1].content, "Sigo sin Tester.");
    }
}

#[tokio::test]
async fn ni_detener_todo_ni_la_pausa_global_dejan_a_nadie_siguiendo_a_medias() {
    for pause in [false, true] {
        let sim = Sim::new(if pause { "bot-team-pause-all" } else { "bot-team-stop-all" });
        let log = claude(&sim, &script_stuck(&[dispatch("Lía", "informe"), ask("Pregunto a Tester.", "Tester", "comprueba"), says("tarde")], 3));
        let (lia, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Tester", ""));
        let room = room_of(&sim, team(&[&lia], &[&tester], true));
        rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None).unwrap();
        sim.until("Tester trabajando", WAIT, |_| (records(&log).len() == 3).then_some(())).await;

        if pause { supervisor::set_global_pause(&sim.studio, true).await } else { supervisor::stop_all(&sim.studio).await }.unwrap();

        settled(&sim, &tester, "cancelled").await;
        settled(&sim, &lia, "cancelled").await;
        consult(&sim, &room, "cancelled").await;
        assert!(sim.studio.db.active_room_team_run(&room).unwrap().is_none_or(|w| w.state == "paused"));
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(records(&log).len(), 3, "pausa={pause}: nadie continúa después");
    }
}

#[tokio::test]
async fn los_archivos_del_consultado_llegan_a_quien_pregunto() {
    let sim = Sim::new("bot-team-files");
    let log = claude(&sim, &format!("(turn) => {{ if (turn === 3) appendFileSync('entregas/calculo.md', 'cuatro'); return {}[turn - 1]; }}",
        json!([dispatch("Lía", "informe"), ask("Pregunto a Tester.", "Tester", "calcula"), says("Te lo dejo en un archivo."), says("Recibido."), deliver("Listo.")])));
    let (lia, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Tester", ""));
    let room = room_of(&sim, team(&[&lia], &[&tester], true));
    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None).unwrap();

    let run = team_run_in(&sim, &room, "done").await;
    assert_eq!(run.turns[1].content, "Recibido.");
    assert!(text(&log, 4).contains("calculo.md"), "{}", text(&log, 4));
    // En modo Equipo el archivo vive directamente en `run_dir` sin contaminar `bots/<id>/work/`.
    let run_dir = PathBuf::from(run.run_dir.expect("run_dir creado"));
    assert_eq!(std::fs::read_to_string(run_dir.join("entregas/calculo.md")).unwrap(), "cuatro");
    let lia_work = sim.studio.db.get_project(&sim.studio.db.get_bot(&lia).unwrap().project_id).unwrap().path;
    assert!(home::list(lia_work.as_ref()).is_empty(), "bots/<id>/work no se contamina");
}

#[tokio::test]
async fn los_archivos_que_pasa_el_lider_llegan_al_siguiente_miembro() {
    let sim = Sim::new("bot-team-leader-files");
    let log = claude(&sim, &format!("(turn) => {{ if (turn === 2) appendFileSync('entregas/tabla.md', 'datos'); return {}[turn - 1]; }}",
        json!([
            dispatch("Lía", "Haz la tabla."),
            says("Tabla en entregas/tabla.md."),
            lead("Que la revise Nilo.", json!({ "action": "dispatch", "to_bot": "Nilo", "instruction": "Revisa la tabla.", "files": [{ "from": "Lía", "path": "entregas/tabla.md" }] })),
            says("Revisada."),
            deliver("Listo."),
        ])));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], true));
    rooms::send_message(&sim.studio, &room, "Prepara la tabla", &[], None).unwrap();

    let run = team_run_in(&sim, &room, "done").await;
    assert!(text(&log, 3).contains("tabla.md"), "el Líder sabe qué archivos hay: {}", text(&log, 3));
    assert!(text(&log, 4).contains("tabla.md"), "{}", text(&log, 4));
    let run_dir = PathBuf::from(run.run_dir.expect("run_dir creado"));
    assert_eq!(std::fs::read_to_string(run_dir.join("entregas/tabla.md")).unwrap(), "datos");
    // Ambos especialistas trabajaron en el mismo `run_dir` y ninguno ensució `bots/<id>/work/`.
    assert_eq!(records(&log)[1]["cwd"].as_str().unwrap().to_lowercase(), run_dir.to_string_lossy().to_lowercase());
    assert_eq!(records(&log)[3]["cwd"].as_str().unwrap().to_lowercase(), run_dir.to_string_lossy().to_lowercase());
    let nilo_work = sim.studio.db.get_project(&sim.studio.db.get_bot(&nilo).unwrap().project_id).unwrap().path;
    assert!(home::list(nilo_work.as_ref()).is_empty(), "no se hacen copias en bots/<id>/work/");
}

#[tokio::test]
async fn con_un_solo_bot_a_la_vez_la_consulta_no_se_bloquea_esperando_hueco() {
    let sim = Sim::new("bot-team-one-slot");
    sim.studio.db.set_setting("bots.maxConcurrent", &json!(1)).unwrap();
    claude(&sim, &script(&[dispatch("Lía", "informe"), ask("Pregunto a Tester.", "Tester", "comprueba"), says("Correcto."), says("Hecho con ayuda."), deliver("Listo.")]));
    let (lia, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Tester", ""));
    let room = room_of(&sim, team(&[&lia], &[&tester], true));
    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None).unwrap();
    assert_eq!(team_run_in(&sim, &room, "done").await.turns[1].content, "Hecho con ayuda.");
}

#[tokio::test]
async fn dos_bots_que_se_consultan_desde_salas_distintas_no_se_esperan_para_siempre() {
    let sim = Sim::new("bot-team-deadlock");
    let log = sim.marker("claude.ndjson");
    let ask_free = |text: &str, target: &str, brief: &str| {
        let block = json!({ "status": "done", "summary": text, "delegate": { "target_bot": target, "brief": brief } });
        json!(format!("{text}\n```duovra-bot\n{block}\n```"))
    };
    claude(&sim, &format!("(turn) => turn === 1 ? {} : turn === 2 ? {} : {}", ask_free("Pregunto a Nilo.", "Nilo", "uno"), ask_free("Pregunto a Lía.", "Lía", "dos"), says("Listo.")));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let (one, two) = (room_of(&sim, team(&[&lia], &[&nilo], false)), room_of(&sim, team(&[&nilo], &[&lia], false)));
    rooms::send_message(&sim.studio, &one, "a", &[], None).unwrap();
    sim.until("primer turno", WAIT, |_| (!records(&log).is_empty()).then_some(())).await;
    rooms::send_message(&sim.studio, &two, "b", &[], None).unwrap();
    for room in [&one, &two] {
        sim.until("respuesta en la sala", WAIT, |s| (!bot_says(s, room).is_empty()).then_some(())).await;
    }
    for bot in [&lia, &nilo] {
        sim.until("bot libre", WAIT, |s| s.studio.db.active_bot_task(bot).unwrap().is_none().then_some(())).await;
    }
}

#[tokio::test]
async fn en_modo_libre_responde_quien_pregunto_y_pasar_el_relevo_sigue_publicando_al_otro() {
    let sim = Sim::new("bot-team-free");
    let ask_free = |text: &str, target: &str, brief: &str| {
        let block = json!({ "status": "done", "summary": text, "delegate": { "target_bot": target, "brief": brief } });
        json!(format!("{text}\n```duovra-bot\n{block}\n```"))
    };
    let relay = json!(format!("Esto es para Nilo.\n```duovra-bot\n{}\n```",
        json!({ "status": "done", "delegate": { "target_bot": "Nilo", "brief": "hazlo tú", "return_to_me": false } })));
    claude(&sim, &script(&[ask_free("Pregunto a Nilo.", "Nilo", "¿cuánto?"), says("Cuarenta."), says("Nilo dice que cuarenta."), relay, says("Hecho por Nilo.")]));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], false));
    let said = |n: usize| { let room = room.clone(); sim.until("respuestas", WAIT, move |s| Some(bot_says(s, &room)).filter(|m| m.len() == n)) };
    let pair = |name: &str, text: &str| (name.to_owned(), text.to_owned());

    rooms::send_message(&sim.studio, &room, "@Lía ¿cuánto cuesta?", &[], None).unwrap();
    assert_eq!(said(1).await, [pair("Lía", "Nilo dice que cuarenta.")]);

    rooms::send_message(&sim.studio, &room, "@Lía que lo haga Nilo", &[], None).unwrap();
    assert_eq!(said(3).await[1..], [pair("Lía", "Esto es para Nilo."), pair("Nilo", "Hecho por Nilo.")]);
}

#[tokio::test]
async fn un_bot_que_no_puede_delegar_no_consulta_ni_conoce_al_equipo() {
    let sim = Sim::new("bot-team-no-delegate");
    let log = claude(&sim, &script(&[dispatch("Bot", "informe"), ask("Lo intento.", "Tester", "comprueba"), deliver("Listo.")]));
    let lia = bot(&sim, |i| { i.name = "Bot".into(); i.models.truncate(1); i.capabilities.can_delegate = false; });
    let tester = specialist(&sim, "Tester", "Pruebas");
    let room = room_of(&sim, team(&[&lia], &[&tester], true));
    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None).unwrap();
    assert_eq!(team_run_in(&sim, &room, "done").await.turns[1].content, "Lo intento.");
    assert!(sim.studio.db.list_room_delegations(&room).unwrap().is_empty());
    assert!(!text(&log, 2).contains("consult a support teammate"));
}

// ---------- Verificación del Bloque A ----------

#[tokio::test]
async fn bloque_a_1_carpeta_compartida_run_dir_lider_solo_lectura_y_sin_contaminacion() {
    let sim = Sim::new("bot-block-a-rundir");
    let shared_folder = std::env::temp_dir().join(format!("duovra-shared-{}", crate::util::new_id()));
    let outside_folder = std::env::temp_dir().join(format!("duovra-outside-{}", crate::util::new_id()));
    std::fs::create_dir_all(&shared_folder).unwrap();
    std::fs::create_dir_all(&outside_folder).unwrap();
    let shared_doc = shared_folder.join("spec.md");
    let outside_doc = outside_folder.join("privado.txt");
    std::fs::write(&shared_doc, "# Spec").unwrap();
    std::fs::write(&outside_doc, "secreto").unwrap();

    // Run 1:
    // Turno 1 (Líder): despacha a Bot A.
    // Turno 2 (Bot A): crea `v6.md` (>15 KB) directamente en `run_dir`.
    // Turno 3 (Líder): se pausa bloqueado para inspeccionar permisos en vivo y luego despacha a Bot B.
    // Turno 4 (Bot B): lee `v6.md` directamente desde su `cwd` (`run_dir`) y confirma su tamaño.
    // Turno 5 (Líder): cierra Run 1.
    // Run 2:
    // Turno 6 (Líder): despacha a Bot A.
    // Turno 7 (Bot A): comprueba que `v6.md` de Run 1 NO existe en Run 2.
    // Turno 8 (Líder): cierra Run 2.
    let replies = json!([
        dispatch("BotA", "Redacta v6.md de más de 15 KB."),
        says("He guardado v6.md en la carpeta del encargo."),
        lead("Paso a BotB tras comprobar v6.md.", json!({ "action": "dispatch", "to_bot": "BotB", "instruction": "Verifica v6.md.", "files": ["v6.md"] })),
        says("v6.md verificado."),
        deliver("Entrega 1 cerrada con v6.md."),
        dispatch("BotA", "Empieza encargo limpio."),
        says("Carpeta limpia."),
        deliver("Entrega 2 cerrada."),
    ]);
    let flag_file = sim.marker("release-leader.flag");
    let bot_b_check = sim.marker("bot-b-read.txt");
    let run2_check = sim.marker("run2-clean.txt");
    let log = claude(&sim, &format!(
        r#"(turn) => {{
            if (turn === 2) {{
                const big = 'LINEA_DE_DATOS_V6 '.repeat(1000) + 'MARCA_FINAL_V6';
                appendFileSync('v6.md', big);
            }}
            if (turn === 3) {{
                // Espera a que el test compruebe los permisos del Líder sobre run_dir.
                const until = Date.now() + 15000;
                while (Date.now() < until) {{
                    try {{ readFileSync({flag}); break; }} catch {{ Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50); }}
                }}
            }}
            if (turn === 4) {{
                const content = readFileSync('v6.md', 'utf8');
                appendFileSync({bot_b_check}, String(content.length) + ':' + content.includes('MARCA_FINAL_V6'));
            }}
            if (turn === 7) {{
                let leaked = false;
                try {{ readFileSync('v6.md', 'utf8'); leaked = true; }} catch {{}}
                appendFileSync({run2_check}, String(leaked));
            }}
            return {replies}[turn - 1];
        }}"#,
        flag = json!(flag_file),
        bot_b_check = json!(bot_b_check),
        run2_check = json!(run2_check),
        replies = replies,
    ));

    let (bot_a, bot_b) = (specialist(&sim, "BotA", "Autor"), specialist(&sim, "BotB", "Revisor"));
    let mut cfg = team(&[&bot_a, &bot_b], &[], true);
    cfg.folders = vec![BotFolder { path: shared_folder.to_string_lossy().into_owned(), access: "write".into() }];
    let room = room_of(&sim, cfg);

    rooms::send_message(&sim.studio, &room, "Prepara informe v6", &[], None).unwrap();

    // Espera a que el Líder esté en su turno 3 (justo tras crear `v6.md` Bot A).
    sim.until("Líder en turno 3", WAIT, |_| (records(&log).len() == 3).then_some(())).await;
    let draft = sim.studio.db.team_draft(&room).unwrap().unwrap();
    let leader_run_id = sim.studio.run_in(&draft.conversation_id).unwrap();
    let leader_run = sim.studio.run(&leader_run_id).unwrap();
    let active = sim.studio.db.active_room_team_run(&room).unwrap().unwrap();
    let run1_dir = PathBuf::from(active.run_dir.clone().expect("run1 tiene run_dir"));
    let v6_path = run1_dir.join("v6.md");
    assert!(std::fs::metadata(&v6_path).unwrap().len() > 15_000, "v6.md supera 15 KB");

    // 1) El Líder tiene acceso de SOLO LECTURA a `run_dir` y a las carpetas compartidas de la sala.
    assert_eq!(
        sim.studio.bots.decide_claude_tool(&leader_run, "Read", &json!({ "file_path": v6_path.to_string_lossy() })),
        ToolDecision::Allow,
        "Líder puede leer v6.md en run_dir"
    );
    assert_eq!(
        sim.studio.bots.decide_claude_tool(&leader_run, "Read", &json!({ "file_path": shared_doc.to_string_lossy() })),
        ToolDecision::Allow,
        "Líder puede leer carpetas compartidas de la sala"
    );
    assert_eq!(
        sim.studio.bots.decide_claude_tool(&leader_run, "Glob", &json!({ "path": run1_dir.to_string_lossy(), "pattern": "*.md" })),
        ToolDecision::Allow,
    );
    // Escrituras, comandos y lecturas fuera de run_dir/carpetas de sala quedan bloqueadas.
    for (tool, input) in [
        ("Write", json!({ "file_path": v6_path.to_string_lossy(), "content": "x" })),
        ("Edit", json!({ "file_path": shared_doc.to_string_lossy(), "old_string": "a", "new_string": "b" })),
        ("Bash", json!({ "command": "rm -rf ." })),
        ("Read", json!({ "file_path": outside_doc.to_string_lossy() })),
        ("Read", json!({ "file_path": format!("{}/../otro.txt", run1_dir.to_string_lossy()) })),
        ("WebSearch", json!({ "query": "test" })),
    ] {
        assert!(
            matches!(sim.studio.bots.decide_claude_tool(&leader_run, tool, &input), ToolDecision::Deny { .. }),
            "Líder NO debe poder usar {tool} con {input}"
        );
    }
    // Codex: solo lectura permitida en run_dir; escrituras/comandos destructivos bloqueados.
    let ps_read = format!(r#"powershell -NoProfile -Command "Get-Content '{}'""#, v6_path.to_string_lossy());
    assert_eq!(
        sim.studio.bots.decide_codex_request(&leader_run, "item/commandExecution/requestApproval", &json!({ "command": ps_read })),
        ToolDecision::Allow,
        "Líder en Codex puede leer v6.md en solo lectura"
    );
    let ps_outside = format!(r#"powershell -NoProfile -Command "Get-Content '{}'""#, outside_doc.to_string_lossy());
    assert!(matches!(
        sim.studio.bots.decide_codex_request(&leader_run, "item/commandExecution/requestApproval", &json!({ "command": ps_outside })),
        ToolDecision::Deny { .. }
    ));
    let ps_write = format!(r#"powershell -NoProfile -Command "Set-Content '{}' 'hack'""#, v6_path.to_string_lossy());
    assert!(matches!(
        sim.studio.bots.decide_codex_request(&leader_run, "item/commandExecution/requestApproval", &json!({ "command": ps_write })),
        ToolDecision::Deny { .. }
    ));
    assert!(matches!(
        sim.studio.bots.decide_codex_request(&leader_run, "item/fileChange/requestApproval", &json!({ "changes": [{ "path": v6_path.to_string_lossy() }] })),
        ToolDecision::Deny { .. }
    ));

    // Libera al Líder para que continúe con Bot B y cierre Run 1.
    std::fs::write(&flag_file, "go").unwrap();
    let run1 = team_run_in(&sim, &room, "done").await;
    leader_idle(&sim, &room).await;

    // Bot B leyó `v6.md` (>15 KB) directamente en `run_dir`.
    let read_result = std::fs::read_to_string(&bot_b_check).unwrap();
    let (len_str, has_mark) = read_result.split_once(':').unwrap();
    assert!(len_str.parse::<usize>().unwrap() > 15_000 && has_mark == "true", "{read_result}");
    // Ningún `bots/<id>/work/` se contaminó con `v6.md`.
    for id in [&bot_a, &bot_b] {
        let w = sim.studio.db.get_project(&sim.studio.db.get_bot(id).unwrap().project_id).unwrap().path;
        assert!(home::list(w.as_ref()).is_empty(), "work de {id} no debe contaminarse");
    }

    // Run 2: nueva petición en la misma sala usa su propio `run_dir` limpio, sin `v6.md` de Run 1.
    rooms::send_message(&sim.studio, &room, "Segundo encargo limpio", &[], None).unwrap();
    let run2 = team_run_in(&sim, &room, "done").await;
    leader_idle(&sim, &room).await;
    assert_ne!(run1.run_dir, run2.run_dir);
    assert_eq!(std::fs::read_to_string(&run2_check).unwrap(), "false", "Run 2 no ve archivos de Run 1");

    let _ = std::fs::remove_dir_all(&shared_folder);
    let _ = std::fs::remove_dir_all(&outside_folder);
}

#[tokio::test]
async fn bloque_a_2_cero_truncado_silencioso_y_guardado_en_run_dir_si_excede_umbral() {
    let sim = Sim::new("bot-block-a-no-truncation");
    let long_instruction = format!("{} FIN_INSTRUCCION_3000", "requisito tecnico detallado ".repeat(115));
    assert!(long_instruction.chars().count() > 2_500);
    let long_context = format!("{} FIN_CONTEXTO_7000", "decision verificada de tabla ".repeat(260));
    assert!(long_context.chars().count() > 7_000);
    let response_10k = format!("{} FIN_RESPUESTA_10KB", "fila comparativa F1 F2 F3 F4 F5 F6 ".repeat(300));
    assert!(response_10k.chars().count() > 9_000 && response_10k.chars().count() < rooms::MAX_RESULT_FOR_LEADER);
    let response_26k = format!("{} FIN_RESPUESTA_26KB", "analisis extenso bloque completo ".repeat(820));
    assert!(response_26k.chars().count() > rooms::MAX_RESULT_FOR_LEADER);

    let log = claude(&sim, &script(&[
        lead("Encargo detallado.", json!({ "action": "dispatch", "to_bot": "Autor", "instruction": long_instruction, "context": long_context })),
        says(&response_10k),
        dispatch("Revisor", "Revisa el resultado de 10 KB."),
        says(&response_26k),
        deliver("Entrega final completa."),
    ]));
    let (autor, revisor) = (specialist(&sim, "Autor", "Redacción"), specialist(&sim, "Revisor", "Auditoría"));
    let room = room_of(&sim, team(&[&autor, &revisor], &[], true));

    rooms::send_message(&sim.studio, &room, "Analiza F1-F6 sin recortes", &[], None).unwrap();
    let run = team_run_in(&sim, &room, "done").await;
    leader_idle(&sim, &room).await;

    // 1) Instrucción >2.500 chars y contexto >7.000 chars llegan íntegros sin truncado silencioso.
    let autor_prompt = text(&log, 2);
    assert!(autor_prompt.contains("FIN_INSTRUCCION_3000"), "instrucción >2.500 chars íntegra");
    assert!(autor_prompt.contains("FIN_CONTEXTO_7000"), "contexto >7.000 chars íntegro");
    assert!(!autor_prompt.contains("[truncado:"));

    // 2) Respuesta >9.000 chars (<24.000) llega íntegra al Líder sin truncado.
    let leader_after_10k = text(&log, 3);
    assert!(leader_after_10k.contains("FIN_RESPUESTA_10KB"), "respuesta >9.000 chars íntegra para el Líder");
    assert!(!leader_after_10k.contains("[truncado:"));

    // 3) El prompt del siguiente especialista NO vuelca los 4.000 chars crudos de Autor (se mantiene compacto).
    let revisor_prompt = text(&log, 4);
    assert!(!revisor_prompt.contains("FIN_RESPUESTA_10KB"), "no inyecta el turno completo de 10 KB al siguiente especialista");
    assert!(revisor_prompt.len() < 6_000, "el prompt del especialista se mantiene ligero ({} bytes)", revisor_prompt.len());

    // 4) Respuesta >24.000 chars se recorta limpio con aviso explícito y se guarda íntegra en `run_dir/<turno>-<bot>.md`.
    let leader_after_26k = text(&log, 5);
    assert!(leader_after_26k.contains("[truncado:"), "aviso explícito al superar MAX_RESULT_FOR_LEADER");
    assert!(leader_after_26k.contains("revisor.md"), "indica la ruta del archivo completo: {leader_after_26k}");
    let run_dir = PathBuf::from(run.run_dir.expect("run_dir"));
    let saved_file = std::fs::read_dir(&run_dir)
        .unwrap()
        .flatten()
        .map(|e| e.path())
        .find(|p| p.file_name().and_then(|n| n.to_str()).is_some_and(|n| n.ends_with("-revisor.md")))
        .expect("archivo <turno>-revisor.md guardado en run_dir");
    let full_saved = std::fs::read_to_string(&saved_file).unwrap();
    assert!(full_saved.contains("FIN_RESPUESTA_26KB"), "el archivo en run_dir conserva la respuesta íntegra");
}

#[tokio::test]
async fn bloque_a_3_especialista_en_equipo_sin_prompt_contradictorio_y_lider_ligero_en_encargo_activo() {
    let sim = Sim::new("bot-block-a-clean-prompts");
    let log = claude(&sim, &script(&[
        dispatch("Autor", "Haz el borrador."),
        says("Borrador listo."),
        deliver("Terminado."),
    ]));
    let (autor, juez, externo) = (
        specialist(&sim, "Autor", "Redacción"),
        specialist(&sim, "Juez", "Revisión"),
        specialist(&sim, "ExternoAjeno", "Otro departamento"),
    );
    let _ = externo;
    let room = room_of(&sim, team(&[&autor, &juez], &[], true));

    rooms::send_message(&sim.studio, &room, "Prepara documento", &[], None).unwrap();
    team_run_in(&sim, &room, "done").await;
    leader_idle(&sim, &room).await;

    // Turno 1 del Líder (antes del primer dispatch): incluye modo diseño con recomendación de preguntar por carpetas locales.
    let leader_turn1 = text(&log, 1);
    assert!(leader_turn1.contains("Shared Folders"), "en diseño recomienda preguntar por carpetas locales");
    assert!(leader_turn1.contains("ExternoAjeno"));

    // Turno 2 (Autor, especialista en sala sin Apoyo): CERO `Teammates available for delegation`, CERO `delegate`, CERO `consult`.
    let autor_prompt = text(&log, 2);
    assert!(!autor_prompt.contains("Teammates available for delegation"), "{autor_prompt}");
    assert!(!autor_prompt.contains("\"delegate\""), "{autor_prompt}");
    assert!(!autor_prompt.contains("\"consult\""), "{autor_prompt}");
    assert!(!autor_prompt.contains("propose_routine"), "{autor_prompt}");

    // Turno 3 (Líder durante encargo activo): omite bloque DESIGN (`propose_team`) y los bots externos.
    let leader_active = text(&log, 3);
    assert!(!leader_active.contains("Team design (for \"propose_team\")"), "omite DESIGN durante encargo activo");
    assert!(!leader_active.contains("ExternoAjeno"), "omite bots externos durante encargo activo");
}

#[tokio::test]
async fn bloque_a_4_y_5_sin_sesgo_y_respuesta_usuario_a_especialista_pausado() {
    let sim = Sim::new("bot-block-a-blind-qa");
    // Cuenta temporal aislada para verificar `--resume` real en disco sin tocar `~/.claude`.
    let claude_cfg = sim.studio.db.data_dir().unwrap().join("mock-claude-cfg");
    let projects_dir = claude_cfg.join("projects").join("p");
    std::fs::create_dir_all(&projects_dir).unwrap();
    let acc_id = crate::util::new_id();
    sim.studio.db.exec_for_tests(&format!(
        "INSERT INTO accounts(id,agent,label,config_dir,created_at) VALUES('{acc_id}','claude','Test','{}',0)",
        claude_cfg.to_string_lossy().replace('\'', "''")
    )).unwrap();
    sim.studio.db.set_setting("accounts.active.claude", &json!(acc_id)).unwrap();

    let log = sim.marker("claude.ndjson");
    let replies = json!([
        dispatch("Comparador", "Haz comparativa."),
        says("OPINION_SESGADA_DE_COMPARADOR"),
        lead(
            "Paso a Juez.",
            json!({
                "action": "dispatch",
                "to_bot": "Juez",
                "instruction": "Evalúa si cumple los requisitos.",
                "context": "CRITERIO_OBJETIVO_DEL_LIDER: latencia < 50ms"
            }),
        ),
        format!("¿Prefieres priorizar latencia o coste?{}", close("blocked")),
        says("Veredicto final aplicando prioridad en coste."),
        deliver("Encargo cerrado tras aclaración del usuario."),
    ]);
    sim.agent("claude", &format!(r#"{CLAUDE_PRELUDE}
import {{ appendFileSync, readFileSync }} from 'node:fs';
import {{ join }} from 'node:path';
import {{ createInterface }} from 'node:readline';
const LOG = {log};
const REPLIES = {replies};
const PROJ = {proj};
createInterface({{ input: process.stdin }}).on('line', async (line) => {{
  const m = JSON.parse(line);
  if (m.type !== 'user') return;
  appendFileSync(LOG, JSON.stringify({{ argv: process.argv.slice(2), cwd: process.cwd(), text: m.message.content[0].text }}) + '\n');
  const turn = readFileSync(LOG, 'utf8').trim().split('\n').length;
  const resumeIdx = process.argv.indexOf('--resume');
  const sid = resumeIdx >= 0 ? process.argv[resumeIdx + 1] : `11111111-1111-1111-1111-00000000000${{turn}}`;
  writeFileSync(join(PROJ, sid + '.jsonl'), '{{"type":"system"}}\n');
  init(sid); start('m-' + turn); block(0); delta(0, REPLIES[Math.min(turn, REPLIES.length) - 1]);
  await sleep(50);
  result(sid);
  process.exit(0);
}});
"#, log = json!(log), replies = replies, proj = json!(projects_dir)));

    let (comp, juez) = (specialist(&sim, "Comparador", "Comparativa"), specialist(&sim, "Juez", "Auditoría"));
    // Añade una memoria privada a Juez: en modo «Sin sesgo» no debe inyectarse.
    let juez_bot = sim.studio.db.get_bot(&juez).unwrap();
    let juez_conv = sim.studio.db.ensure_bot_conversation(&juez_bot).unwrap();
    sim.studio.db.save_memory(&crate::db::memory::MemoryInput {
        id: None,
        conversation_id: juez_conv,
        content: "MEMORIA_PRIVADA_DEL_JUEZ".into(),
        category: "note".into(),
        priority: 1,
        origin: None,
        source_messages: vec![],
    }).unwrap();

    let mut cfg = team(&[&comp, &juez], &[], true);
    cfg.blind_ids = vec![juez.clone()];
    let room = room_of(&sim, cfg);

    rooms::send_message(&sim.studio, &room, "Evalúa arquitectura", &[], None).unwrap();

    // Juez pausa preguntando al usuario.
    let paused = team_run_in(&sim, &room, "paused").await;
    assert_eq!(paused.pause_reason.as_deref(), Some("question"));
    assert_eq!(paused.current_bot_id, juez);
    assert!(paused.turns.iter().any(|t| t.action == "question" && t.bot_id == juez && t.content.contains("latencia o coste")));

    // Verifica aislamiento «Sin sesgo» en turno 4 (Juez):
    let juez_initial = text(&log, 4);
    assert!(!juez_initial.contains("MEMORIA_PRIVADA_DEL_JUEZ"), "Sin sesgo no recibe memorias previas");
    assert!(!juez_initial.contains("OPINION_SESGADA_DE_COMPARADOR"), "Sin sesgo no ve turnos de otros bots");
    assert!(juez_initial.contains("Evalúa arquitectura"), "conserva encargo original");
    assert!(juez_initial.contains("CRITERIO_OBJETIVO_DEL_LIDER"), "conserva contexto del Líder");

    // El usuario responde a la pregunta de Juez.
    rooms::send_message(&sim.studio, &room, "Prioriza coste por debajo de 100 EUR/mes.", &[], None).unwrap();
    let done = team_run_in(&sim, &room, "done").await;
    leader_idle(&sim, &room).await;

    // 1) `user_answer` se registró en `run.turns`.
    assert!(done.turns.iter().any(|t| t.action == "user_answer" && t.content.contains("Prioriza coste por debajo de 100 EUR/mes.")));

    // 2) Juez continuó en su MISMA sesión (`--resume`) sin re-inyectar todo el prompt inicial.
    let juez_resume_rec = &records(&log)[4];
    let argv: Vec<&str> = juez_resume_rec["argv"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    assert!(argv.contains(&"--resume"), "Sin sesgo NO borra la sesión en user_answer: {argv:?}");
    let juez_resume_text = text(&log, 5);
    assert!(juez_resume_text.contains("Prioriza coste por debajo de 100 EUR/mes."));
    assert!(!juez_resume_text.contains("<duovra_room_team"), "no re-inyecta el prompt completo en user_answer: {juez_resume_text}");
    assert!(!juez_resume_text.contains("<duovra_bot_profile"), "no re-inyecta el perfil en sesión reanudada: {juez_resume_text}");

    // 3) El Líder recibe explícitamente la pregunta y la respuesta del usuario en su siguiente turno.
    let leader_after_qa = text(&log, 6);
    assert!(leader_after_qa.contains("Prioriza coste por debajo de 100 EUR/mes."), "el Líder ve la respuesta del usuario: {leader_after_qa}");
    assert!(leader_after_qa.contains("latencia o coste"), "el Líder ve la pregunta hecha por el especialista: {leader_after_qa}");
}

#[tokio::test]
async fn bloque_a_6_room_thread_devuelve_team_runs_sin_perder_mensajes_del_lider_tras_mas_de_30_turnos() {
    let sim = Sim::new("bot-block-a-history");
    let log = claude(&sim, &script(&[
        dispatch("Lía", "Encargo 1"),
        says("Resultado 1."),
        deliver("VEREDICTO_ENCARGO_1"),
        dispatch("Lía", "Encargo 2"),
        says("Resultado 2."),
        deliver("VEREDICTO_ENCARGO_2"),
    ]));
    let (lia, nilo) = (specialist(&sim, "Lía", "Análisis"), specialist(&sim, "Nilo", "Revisión"));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], true));

    // Encargo 1
    rooms::send_message(&sim.studio, &room, "Primer encargo", &[], None).unwrap();
    let run1 = team_run_in(&sim, &room, "done").await;
    leader_idle(&sim, &room).await;

    // Inserta >35 pares internos `<duovra_team_result>` + respuesta del Líder en la conversación del Líder
    // (antes esto expulsaba VEREDICTO_ENCARGO_1 del límite PAGE = 60).
    let draft = sim.studio.db.team_draft(&room).unwrap().unwrap();
    for i in 0..36 {
        sim.studio
            .db
            .insert_message(
                &crate::util::new_id(),
                &draft.conversation_id,
                "user",
                None,
                None,
                None,
                &format!("<duovra_team_result from=\"Lía\">turno interno {i}</duovra_team_result>"),
                "done",
                &json!({}),
                &json!([]),
            )
            .unwrap();
        sim.studio
            .db
            .insert_message(
                &crate::util::new_id(),
                &draft.conversation_id,
                "assistant",
                Some("claude"),
                Some("haiku"),
                None,
                &format!("Despacho interno {i}.\n```duovra-leader\n{{\"action\":\"dispatch\",\"to_bot\":\"Lía\",\"instruction\":\"paso {i}\"}}\n```"),
                "done",
                &json!({}),
                &json!([]),
            )
            .unwrap();
    }

    // Encargo 2
    rooms::send_message(&sim.studio, &room, "Segundo encargo", &[], None).unwrap();
    let run2 = team_run_in(&sim, &room, "done").await;
    leader_idle(&sim, &room).await;
    assert_eq!(records(&log).len(), 6);

    let thread = commands::room_thread(&sim.studio, &room).unwrap();
    let team_runs = thread["teamRuns"].as_array().unwrap();
    assert_eq!(team_runs.len(), 2, "room_thread devuelve todos los encargos recientes de la sala");
    assert_eq!(team_runs[0]["id"], run1.id.as_str());
    assert_eq!(team_runs[1]["id"], run2.id.as_str());

    let leader_msgs = thread["leader"]["messages"].as_array().unwrap();
    assert!(
        leader_msgs.iter().any(|m| m["content"].as_str().is_some_and(|c| c.contains("VEREDICTO_ENCARGO_1"))),
        "VEREDICTO_ENCARGO_1 no desaparece tras >30 turnos internos (mensajes: {})",
        leader_msgs.len()
    );
    assert!(
        leader_msgs.iter().any(|m| m["content"].as_str().is_some_and(|c| c.contains("VEREDICTO_ENCARGO_2"))),
        "VEREDICTO_ENCARGO_2 presente"
    );
    assert!(
        !leader_msgs.iter().any(|m| m["content"].as_str().is_some_and(|c| c.trim_start().starts_with("<duovra"))),
        "no aparecen mensajes internos <duovra_team_result> en el hilo visible del Líder"
    );
    assert!(
        !leader_msgs.iter().any(|m| m["content"].as_str().is_some_and(|c| c.contains("Despacho interno"))),
        "no aparecen mensajes intermedios de coordinación (dispatch) en el hilo principal"
    );
    assert!(bot_says(&sim, &room).is_empty(), "los turnos intermedios no llenan bot_room_messages");
}

#[tokio::test]
async fn bloque_b_room_thread_filtra_cabeceras_vacias_y_adjunta_archivos_a_la_entrega_final() {
    let sim = Sim::new("bot-block-b-minimal-thread");
    // Turno 1 (Líder): dispatch SIN texto visible (cabecera vacía).
    // Turno 2 (Autor): crea `entregas/veredicto.md` en `run_dir`.
    // Turno 3 (Líder): entrega final (`complete`).
    let replies = json!([
        json!("```duovra-leader\n{\"action\":\"dispatch\",\"to_bot\":\"Autor\",\"instruction\":\"Crea veredicto.md\"}\n```"),
        says("Informe guardado en entregas/veredicto.md."),
        deliver("Veredicto final: ver `entregas/veredicto.md`."),
    ]);
    claude(&sim, &format!(
        "(turn) => {{ if (turn === 2) appendFileSync('entregas/veredicto.md', '# Veredicto\\n\\nListo.'); return {replies}[turn - 1]; }}"
    ));
    let (autor, juez) = (specialist(&sim, "Autor", "Redacción"), specialist(&sim, "Juez", "Revisión"));
    let mut cfg = team(&[&autor, &juez], &[], true);
    cfg.leader_appearance = Some(json!({ "v": 1, "shape": "clover", "color": "plum", "detail": "tuft" }));
    cfg.leader_name = Some("Director".into());
    let room = room_of(&sim, cfg);

    rooms::send_message(&sim.studio, &room, "Prepara el veredicto", &[], None).unwrap();
    let run = team_run_in(&sim, &room, "done").await;
    leader_idle(&sim, &room).await;

    // Inserta una respuesta vacía del Líder (como SEQ 04 sin contenido ni plan) para verificar que se filtra.
    let draft = sim.studio.db.team_draft(&room).unwrap().unwrap();
    sim.studio.db.insert_message(
        &crate::util::new_id(),
        &draft.conversation_id,
        "assistant",
        Some("claude"),
        Some("haiku"),
        None,
        "   \n```duovra-leader\n{\"action\":\"reply\"}\n```",
        "done",
        &json!({}),
        &json!([]),
    ).unwrap();

    let thread = commands::room_thread(&sim.studio, &room).unwrap();
    assert_eq!(thread["room"]["leaderName"], "Director");
    assert_eq!(thread["room"]["leaderAppearance"]["shape"], "clover");

    let leader_msgs = thread["leader"]["messages"].as_array().unwrap();
    assert_eq!(leader_msgs.len(), 1, "solo aparece la entrega final real, sin dispatch ni cabeceras vacías: {leader_msgs:?}");
    let delivery = &leader_msgs[0];
    assert_eq!(delivery["action"], "complete");
    assert_eq!(delivery["content"], "Veredicto final: ver `entregas/veredicto.md`.");
    assert_eq!(delivery["runId"], run.id.as_str());
    let arts = delivery["artifacts"].as_array().expect("entrega incluye chips de archivos entregados");
    assert_eq!(arts.len(), 1);
    assert_eq!(arts[0]["path"], "entregas/veredicto.md");

    // Verificar lectura segura del archivo en `run_dir`.
    let safe_dir = home::verify_room_run_dir(&sim.studio.db.data_dir().unwrap(), &room, &run.id).unwrap();
    let read = home::read_artifact(&safe_dir, "entregas/veredicto.md").unwrap();
    assert!(read["content"].as_str().unwrap().contains("# Veredicto"));
}

#[tokio::test]
async fn bloque_c_room_files_lista_entregables_reales_de_run_dir_y_artefactos_con_autor_y_encargo() {
    let sim = Sim::new("bot-block-c-room-files");
    let replies = json!([
        dispatch("Autor", "Genera entregas/informe.md y un anexo.txt"),
        says("He dejado el informe en entregas/informe.md."),
        deliver("Entrega completada."),
    ]);
    claude(&sim, &format!(
        "(turn) => {{ if (turn === 2) {{ appendFileSync('entregas/informe.md', '# Informe 2026\\n\\nDetalle.'); appendFileSync('anexo.txt', 'Datos de apoyo'); }} return {replies}[turn - 1]; }}"
    ));
    let (autor, revisor) = (specialist(&sim, "Autor", "Redacción"), specialist(&sim, "Revisor", "Control"));
    let room = room_of(&sim, team(&[&autor, &revisor], &[], true));

    // Estado vacío antes de que existan entregables.
    assert!(commands::room_files(&sim.studio, &room).unwrap().is_empty());

    rooms::send_message(&sim.studio, &room, "Analiza el mercado 2026", &[], None).unwrap();
    let run = team_run_in(&sim, &room, "done").await;
    leader_idle(&sim, &room).await;

    // En modo Equipo los turnos intermedios NO se publican en `bot_room_messages`.
    assert!(bot_says(&sim, &room).is_empty());

    // Añadimos un archivo en `recibidos/` y un volcado interno `dispatch-*.md` para confirmar que se filtran.
    let run_dir = home::verify_room_run_dir(&sim.studio.db.data_dir().unwrap(), &room, &run.id).unwrap();
    std::fs::write(run_dir.join("recibidos/entrada-usuario.txt"), "adjunto del usuario").unwrap();
    std::fs::write(run_dir.join("dispatch-01-autor-instruction.md"), "volcado interno").unwrap();

    // También probamos convivencia con un artefacto de mención directa en `bot_room_messages`.
    sim.studio
        .db
        .add_bot_room_message(
            &room,
            "bot",
            Some(&revisor),
            None,
            "Nota directa.",
            &[],
            &[crate::db::bots::BotRoomArtifact {
                bot_id: revisor.clone(),
                path: "entregas/nota-directa.md".into(),
                size: 64,
                modified_at: crate::util::now_ms() - 10_000,
                run_id: None,
            }],
        )
        .unwrap();

    let files = commands::room_files(&sim.studio, &room).unwrap();
    let paths: Vec<&str> = files.iter().map(|f| f.path.as_str()).collect();
    assert!(paths.contains(&"entregas/informe.md"), "debe incluir entregable de run_dir: {files:?}");
    assert!(paths.contains(&"anexo.txt"), "debe incluir archivo real en run_dir: {files:?}");
    assert!(paths.contains(&"entregas/nota-directa.md"), "debe incluir artefactos de mensajes de sala: {files:?}");
    assert!(!paths.iter().any(|p| p.starts_with("recibidos/")), "recibidos/ no es un entregable: {paths:?}");
    assert!(!paths.contains(&"dispatch-01-autor-instruction.md"), "volcados internos no se listan: {paths:?}");

    let informe = files.iter().find(|f| f.path == "entregas/informe.md").unwrap();
    assert_eq!(informe.bot_id.as_deref(), Some(autor.as_str()));
    assert_eq!(informe.bot_name.as_deref(), Some("Autor"));
    assert_eq!(informe.run_id.as_deref(), Some(run.id.as_str()));
    assert_eq!(informe.run_prompt.as_deref(), Some("Analiza el mercado 2026"));

    let directa = files.iter().find(|f| f.path == "entregas/nota-directa.md").unwrap();
    assert_eq!(directa.bot_id.as_deref(), Some(revisor.as_str()));
    assert_eq!(directa.bot_name.as_deref(), Some("Revisor"));
    assert_eq!(directa.run_id, None);

    // Lectura segura del entregable en `run_dir` tal como hace `ArtifactViewer`.
    let read = home::read_artifact(&run_dir, &informe.path).unwrap();
    assert!(read["content"].as_str().unwrap().contains("# Informe 2026"));
}

#[test]
fn bloque_c_actualizar_nombre_y_apariencia_del_lider_persiste_y_valida() {
    let sim = Sim::new("bot-block-c-leader-identity");
    let (lia, nilo) = (specialist(&sim, "Lía", "Análisis"), specialist(&sim, "Nilo", "Revisión"));
    let room_id = room_of(&sim, team(&[&lia, &nilo], &[], true));

    let initial = sim.studio.db.get_bot_room(&room_id).unwrap();
    assert_eq!(initial.leader_name, None);
    assert_eq!(initial.leader_appearance, None);

    let mut cfg = team(&[&lia, &nilo], &[], true);
    cfg.leader_name = Some("  Directora  ".into());
    cfg.leader_appearance = Some(json!({ "shape": "wave", "color": "lagoon", "detail": "cheeks" }));
    let valid = rooms::validate_room_config(&sim.studio, cfg, |_| true).unwrap();
    let updated = sim.studio.db.update_bot_room_config(&room_id, &valid).unwrap();
    assert_eq!(updated.leader_name.as_deref(), Some("Directora"));
    assert_eq!(
        updated.leader_appearance,
        Some(json!({ "v": 1, "shape": "wave", "color": "lagoon", "detail": "cheeks" }))
    );

    let thread = commands::room_thread(&sim.studio, &room_id).unwrap();
    assert_eq!(thread["room"]["leaderName"], "Directora");
    assert_eq!(thread["room"]["leaderAppearance"]["shape"], "wave");
    assert_eq!(thread["room"]["leaderAppearance"]["color"], "lagoon");

    // Borrar el nombre (espacios) vuelve al predeterminado (`None`) manteniendo la apariencia.
    let mut clear_name = team(&[&lia, &nilo], &[], true);
    clear_name.leader_name = Some("   ".into());
    clear_name.leader_appearance = updated.leader_appearance.clone();
    let valid_clear = rooms::validate_room_config(&sim.studio, clear_name, |_| true).unwrap();
    let cleared = sim.studio.db.update_bot_room_config(&room_id, &valid_clear).unwrap();
    assert_eq!(cleared.leader_name, None);
    assert_eq!(cleared.leader_appearance, updated.leader_appearance);

    // Una apariencia inválida es rechazada en validación.
    let mut bad_avatar = team(&[&lia, &nilo], &[], true);
    bad_avatar.leader_appearance = Some(json!({ "shape": "hexagon", "color": "lagoon", "detail": "none" }));
    assert!(rooms::validate_room_config(&sim.studio, bad_avatar, |_| true).is_err());
}

fn out_of_quota() -> Value {
    json!({ "subtype": "error_during_execution", "errors": ["Claude AI usage limit reached"] })
}

fn five_hours(sim: &Sim, used: i64, resets_at: i64) {
    sim.studio.db.set_setting("quota.claude", &json!({ "default": { "windows": { "five_hour": { "usedPercent": used, "resetsAt": resets_at } } } })).unwrap();
}

async fn paused_for(sim: &Sim, room: &str, reason: &str) -> BotRoomTeamRun {
    let run = sim.until(&format!("encargo en pausa por {reason}"), WAIT, |s| {
        s.studio.db.active_room_team_run(room).unwrap().filter(|r| r.state == "paused" && r.pause_reason.as_deref() == Some(reason))
    }).await;
    leader_idle(sim, room).await;
    run
}

#[tokio::test]
async fn sin_cuota_el_encargo_espera_sin_repetir_avisos_ni_bloquear_menciones_ni_perder_el_resultado() {
    let sim = Sim::new("bot-team-quota");
    let log = claude(&sim, &script(&[
        dispatch("Nilo", "Escribe el informe."),
        out_of_quota(),
        says("Hola, soy Uma."),
        says("INFORME_LISTO"),
        out_of_quota(),
        deliver("Aquí tienes el informe."),
    ]));
    let (nilo, uma) = (specialist(&sim, "Nilo", "Redacción"), specialist(&sim, "Uma", "Pruebas"));
    let room = room_of(&sim, team(&[&nilo, &uma], &[], true));
    let later = crate::util::now_ms() / 1000 + 3_600;
    let notices = |s: &Sim| s.studio.db.list_bot_room_messages(&room, 50).unwrap().into_iter().filter(|m| m.sender_kind == "system").count();

    // La lectura guardada aún no refleja el agotamiento: su hora sería de otra cosa.
    five_hours(&sim, 40, later);
    rooms::send_message(&sim.studio, &room, "quiero un informe", &[], None).unwrap();
    let run = paused_for(&sim, &room, "quota").await;
    let task = settled(&sim, &nilo, "waiting").await;
    assert_eq!((task.wait_reason.as_deref(), task.resume_at, run.pause_detail.as_deref()), (Some("quota"), None, None));
    assert_eq!(notices(&sim), 1);

    // Continuar sin cuota vuelve a esperar sin gastar un turno ni repetir el aviso; ahora sí se sabe la hora.
    five_hours(&sim, 100, later);
    supervisor::proceed(&sim.studio, &nilo).unwrap();
    paused_for(&sim, &room, "quota").await;
    assert_eq!(settled(&sim, &nilo, "waiting").await.resume_at, Some(later * 1000));
    assert_eq!((notices(&sim), records(&log).len()), (1, 2));

    // El encargo en pausa no deja sin respuesta a quien se menciona.
    five_hours(&sim, 10, later);
    rooms::send_message(&sim.studio, &room, "@Uma saluda", &[], None).unwrap();
    sim.until("respuesta de Uma", WAIT, |s| (bot_says(s, &room).len() == 1).then_some(())).await;
    settled(&sim, &uma, "done").await;

    // Con cuota, Nilo entrega; el Líder se queda sin ella antes de leer el resultado.
    supervisor::proceed(&sim.studio, &nilo).unwrap();
    let run = sim.until("Líder sin cuota", WAIT, |s| {
        s.studio.db.active_room_team_run(&room).unwrap().filter(|r| r.state == "paused" && r.current_bot_id == "leader")
    }).await;
    assert_eq!((run.pause_reason.as_deref(), run.bot_attempts.get(&nilo)), (Some("quota"), Some(&1)));
    leader_idle(&sim, &room).await;
    rooms::send_message(&sim.studio, &room, "sigue", &[], None).unwrap();
    let run = team_run_in(&sim, &room, "done").await;
    assert_eq!(run.bot_attempts.get(&nilo), Some(&1), "quedarse sin cuota no renueva los intentos");
    assert!(text(&log, 6).contains("INFORME_LISTO"), "el Líder recibe el resultado que no llegó a leer: {}", text(&log, 6));
}

#[tokio::test]
async fn el_lider_que_agota_sus_pasos_espera_al_usuario_sin_perder_el_encargo() {
    let sim = Sim::new("bot-team-leader-steps");
    let log = claude(&sim, &script(&[dispatch("Nilo", "Escribe el informe."), says("INFORME_LISTO"), super::step_cap(), deliver("Listo.")]));
    let (nilo, uma) = (specialist(&sim, "Nilo", "Redacción"), specialist(&sim, "Uma", "Pruebas"));
    let room = room_of(&sim, team(&[&nilo, &uma], &[], true));
    rooms::send_message(&sim.studio, &room, "quiero un informe", &[], None).unwrap();
    paused_for(&sim, &room, "retry_limit").await;
    rooms::send_message(&sim.studio, &room, "sigue", &[], None).unwrap();
    team_run_in(&sim, &room, "done").await;
    assert_eq!(records(&log).len(), 4);
}
