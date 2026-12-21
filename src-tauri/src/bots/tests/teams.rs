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
    let renamed = sim.studio.db.update_bot_room(&room, "Otro nombre", &[lia.clone(), uma.clone()]).unwrap();
    assert_eq!((renamed.support_ids.as_slice(), renamed.leader), ([uma.clone()].as_slice(), Some(leader_model())));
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
    // Juez («Sin sesgo») solo recibe el encargo y la instrucción: ni el trabajo de Comparador ni el contexto del Líder.
    let juez_prompt = text(&log, 4);
    assert!(juez_prompt.contains("Compara proveedores cloud") && juez_prompt.contains("Revisa la comparativa con criterio propio."));
    assert!(!juez_prompt.contains("Borrador v1") && !juez_prompt.contains("CONTEXTO_DEL_LIDER"), "{juez_prompt}");
    // Comparador vuelve a trabajar sabiendo que corrige tras la revisión de Juez; Informante ve el trabajo del equipo.
    assert!(text(&log, 6).contains("returned for fixes after Juez's review") && text(&log, 6).contains("Corrige los costes"), "{}", text(&log, 6));
    assert!(text(&log, 10).contains("Borrador v2") && text(&log, 10).contains("Aprobado."));
    // En la sala hablan los miembros y el Líder, sin bloques de decisión.
    assert_eq!(bot_says(&sim, &room).iter().map(|(name, _)| name.as_str()).collect::<Vec<_>>(), ["Comparador", "Juez", "Comparador", "Juez", "Informante"]);
    let said = leader_said(&sim, &room);
    assert_eq!((said.len(), said.last().map(String::as_str)), (6, Some("Entrega final: GCP gana en latencia y AWS en coste.")));
    assert!(said.iter().all(|s| !s.contains("duovra-leader")));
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
        lead("Ahora Nilo.", json!({ "action": "dispatch", "to_bot": "Nilo", "instruction": "Comprueba los números de forma independiente.", "context": "Lía dijo SECRETO_TURNO_1" })),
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
    assert_eq!(bot_says(&sim, &room).iter().map(|(name, _)| name.as_str()).collect::<Vec<_>>(), ["Lía", "Nilo"]);

    // Nilo («Sin sesgo») no ve el trabajo de Lía ni el contexto del Líder, ni se lo filtra a Tester al consultarlo.
    assert!(!text(&log, 4).contains("SECRETO_TURNO_1"), "Sin sesgo no ve turnos previos: {}", text(&log, 4));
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
            supervisor::stop(&sim.studio, &tester).await.unwrap();
            sim.until("Tester libre", WAIT, |s| (!s.studio.bots.busy(&s.studio, &s.studio.db.get_bot(&tester).unwrap())).then_some(())).await;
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

    assert_eq!(team_run_in(&sim, &room, "done").await.turns[1].content, "Recibido.");
    assert!(text(&log, 4).contains("calculo.md"), "{}", text(&log, 4));
    let work = sim.studio.db.get_project(&sim.studio.db.get_bot(&lia).unwrap().project_id).unwrap().path;
    let received = home::list(work.as_ref());
    assert!(received.iter().any(|f| f["path"].as_str().is_some_and(|p| p.starts_with("recibidos/") && p.ends_with("calculo.md"))), "{received:?}");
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

    team_run_in(&sim, &room, "done").await;
    assert!(text(&log, 3).contains("tabla.md"), "el Líder sabe qué archivos hay: {}", text(&log, 3));
    assert!(text(&log, 4).contains("tabla.md"), "{}", text(&log, 4));
    let work = sim.studio.db.get_project(&sim.studio.db.get_bot(&nilo).unwrap().project_id).unwrap().path;
    assert!(home::list(work.as_ref()).iter().any(|f| f["path"].as_str().is_some_and(|p| p.starts_with("recibidos/") && p.ends_with("tabla.md"))));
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
