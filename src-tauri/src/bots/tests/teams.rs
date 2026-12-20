//! Equipos: roles de la sala y consultas entre compañeros sin aprobación.
use super::*;
use crate::db::bots::{BotRoomConfigInput, BotRoomWorkflowRun, BotRoomWorkflowStep};

/// Respuesta simulada que pide ayuda a `target`.
fn ask(text: &str, target: &str, brief: &str) -> Value {
    let block = json!({ "status": "done", "summary": text, "delegate": { "target_bot": target, "brief": brief } });
    json!(format!("{text}\n```duovra-bot\n{block}\n```"))
}

fn says(text: &str) -> Value {
    json!(format!("{text}{}", close("done")))
}

/// Respuestas por turno, en orden. Una que sobre repite la última.
pub(super) fn script(replies: &[Value]) -> String {
    format!("(turn) => {list}[Math.min(turn, {n}) - 1]", list = json!(replies), n = replies.len())
}

/// Como `script`, pero el turno `stuck` no termina hasta que lo detienen.
fn script_stuck(replies: &[Value], stuck: usize) -> String {
    format!("(turn) => {{ if (turn === {stuck}) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); return {}[turn - 1]; }}", json!(replies))
}

pub(super) fn step(bot: &str, visibility: &str) -> BotRoomWorkflowStep {
    BotRoomWorkflowStep { id: crate::util::new_id(), bot_id: bot.into(), visibility: visibility.into(), selected_step_ids: vec![], note: None }
}

pub(super) fn team(principals: &[&str], support: &[&str], workflow: Vec<BotRoomWorkflowStep>) -> BotRoomConfigInput {
    let ids = |list: &[&str]| list.iter().map(|b| b.to_string()).collect::<Vec<_>>();
    BotRoomConfigInput {
        name: "Equipo".into(),
        member_ids: [ids(principals), ids(support)].concat(),
        support_ids: ids(support),
        mode: if workflow.is_empty() { "free" } else { "workflow" }.into(),
        workflow,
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

async fn consult(sim: &Sim, room: &str, status: &str) -> BotDelegation {
    sim.until(&format!("consulta en {status}"), WAIT, |s| {
        s.studio.db.list_room_delegations(room).unwrap().pop().filter(|d| d.status == status)
    }).await
}

async fn workflow_in(sim: &Sim, room: &str, state: &str) -> BotRoomWorkflowRun {
    let wf = ended_workflow(sim, room).await;
    assert_eq!(wf.state, state, "{wf:?}");
    wf
}

#[test]
fn una_sala_valida_sus_roles_y_los_conserva() {
    let sim = Sim::new("bot-team-roles");
    let (lia, nilo, uma) = (specialist(&sim, "Lía", "Redacción"), specialist(&sim, "Nilo", "Código"), specialist(&sim, "Uma", "Pruebas"));
    let check = |input| rooms::validate_room_config(&sim.studio, input, |_| true);
    let refused = |input| check(input).unwrap_err().to_string();

    assert!(refused(team(&[], &[&lia, &nilo], vec![])).contains("bot principal"));
    assert!(refused(team(&[&lia], &[&nilo], vec![step(&nilo, "original_only")])).contains("apoyo"));
    // Un rol de alguien que no está en la sala no se guarda.
    let mut stale = team(&[&lia, &nilo], &[], vec![]);
    stale.support_ids = vec![uma.clone(), nilo.clone(), nilo.clone()];
    assert_eq!(check(stale).unwrap().support_ids, [nilo.as_str()]);

    // El formulario de «Nueva sala» también reparte los papeles.
    let made = rooms::create(&sim.studio, " Mesa ", &[lia.clone(), nilo.clone()], vec![nilo.clone()]).unwrap();
    assert_eq!((made.name.as_str(), made.support_ids.as_slice(), made.mode.as_str()), ("Mesa", [nilo.clone()].as_slice(), "free"));
    assert!(rooms::create(&sim.studio, "Mesa", &[lia.clone(), nilo.clone()], vec![lia.clone(), nilo.clone()]).is_err());

    let room = room_of(&sim, team(&[&lia, &nilo], &[&uma], vec![step(&lia, "original_only")]));
    let saved = sim.studio.db.get_bot_room(&room).unwrap();
    assert_eq!((saved.member_ids.len(), saved.support_ids.as_slice()), (3, [uma.clone()].as_slice()));
    // Cambiar solo el nombre y los miembros, como hace la interfaz de 1.0.35, respeta los roles.
    let renamed = sim.studio.db.update_bot_room(&room, "Otro nombre", &[lia.clone(), uma.clone()]).unwrap();
    assert_eq!(renamed.support_ids, [uma.as_str()]);
}

#[tokio::test]
async fn un_paso_consulta_al_bot_de_apoyo_sin_aprobacion_y_sigue_con_su_respuesta() {
    let sim = Sim::new("bot-team-consult");
    let log = claude(&sim, &script(&[
        says("Contexto SECRETO_PASO_1."),
        ask("Necesito comprobarlo con Tester.", "Tester", "Comprueba el cálculo 2+2"),
        says("Comprobado: RESULTADO_CUATRO."),
        says("Informe final con el cálculo comprobado."),
        says("Todo revisado."),
    ]));
    let (lia, nilo, uma, tester) = (specialist(&sim, "Lía", "Redacción"), specialist(&sim, "Nilo", "Análisis"),
        specialist(&sim, "Uma", "Cierre"), specialist(&sim, "Tester", "Pruebas técnicas"));
    let events = Events::new();
    let room = room_of(&sim, team(&[&lia, &nilo, &uma], &[&tester],
        vec![step(&lia, "original_only"), step(&nilo, "original_only"), step(&uma, "previous_step")]));

    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None, None).unwrap();

    // Tres pasos, cinco turnos: el de apoyo no ocupa paso y el paso 2 espera su respuesta antes de avanzar.
    let wf = workflow_in(&sim, &room, "done").await;
    assert_eq!(wf.step_outputs.iter().map(|o| o.content.as_str()).collect::<Vec<_>>(),
        ["Contexto SECRETO_PASO_1.", "Informe final con el cálculo comprobado.", "Todo revisado."]);
    assert_eq!(records(&log).len(), 5);
    // La consulta no pide permiso aunque los bots estén en «Confirmar siempre».
    let del = consult(&sim, &room, "done").await;
    assert_eq!((del.from_bot_id.as_str(), del.to_bot_id.as_str(), del.depth), (nilo.as_str(), tester.as_str(), 1));
    assert_eq!(del.answer.as_deref(), Some("Comprobado: RESULTADO_CUATRO."));
    assert_eq!(Some(del.parent_task_id.as_str()), sim.studio.db.list_bot_tasks(&nilo, 5).unwrap().last().map(|t| t.id.as_str()));
    assert!(!events.seen.lock().iter().any(|(_, v)| v["type"] == "delegation_proposed" && v["roomId"] == room.as_str()));
    // La interfaz sabe que es una consulta interna: no avisa al usuario cuando termina.
    assert!(events.seen.lock().iter().any(|(_, v)| v["type"] == "delegation_finished" && v["delegationId"] == del.id.as_str() && v["returnToMe"] == true));
    // La sala solo enseña lo que entrega cada paso: la consulta se ve dentro del paso.
    assert_eq!(bot_says(&sim, &room).iter().map(|(name, _)| name.as_str()).collect::<Vec<_>>(), ["Lía", "Nilo", "Uma"]);

    // Cada bot sabe a quién puede pedir ayuda y en qué es bueno.
    assert!(text(&log, 2).contains("Tester (support): Pruebas técnicas") && text(&log, 2).contains("Uma: Cierre"), "{}", text(&log, 2));
    // El consultado recibe el encargo de quien pregunta, no lo que este no podía ver.
    let asked = text(&log, 3);
    assert!(asked.contains("Comprueba el cálculo 2+2") && asked.contains("Nilo") && asked.contains("Prepara el informe"), "{asked}");
    assert!(!asked.contains("SECRETO_PASO_1"), "un paso a ciegas sigue siéndolo a través del consultado: {asked}");
    let answered = text(&log, 4);
    assert!(answered.contains("RESULTADO_CUATRO") && answered.contains("Tester"), "{answered}");
    // El paso siguiente recibe el resultado final del paso, no la petición de ayuda.
    assert!(text(&log, 5).contains("Informe final") && !text(&log, 5).contains("Necesito comprobarlo"));
}

#[tokio::test]
async fn las_consultas_respetan_la_profundidad_los_ciclos_y_no_repiten_companero() {
    let sim = Sim::new("bot-team-guards");
    let mut cfg = settings::load(&sim.studio.db);
    cfg.max_delegation_depth = 2;
    settings::save(&sim.studio.db, cfg).unwrap();
    let log = claude(&sim, &script(&[
        ask("Pregunto a Nilo.", "Nilo", "uno"),
        ask("Pregunto a Uma.", "Uma", "dos"),
        // Uma no puede volver a Lía (ciclo) ni a nadie más (profundidad 3).
        ask("Vuelvo a Lía.", "Lía", "ciclo"),
        says("Nilo: ya está."),
        // Lía ya consultó a Nilo en esta tarea: no se lo puede volver a pedir.
        ask("Cierro yo.", "Nilo", "otra vez"),
    ]));
    let (lia, nilo, uma) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""), specialist(&sim, "Uma", ""));
    let room = room_of(&sim, team(&[&lia], &[&nilo, &uma], vec![]));

    rooms::send_message(&sim.studio, &room, "Resuélvelo", &[], None, None).unwrap();

    settled(&sim, &lia, "done").await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(records(&log).len(), 5);
    let depths: Vec<i64> = sim.studio.db.list_room_delegations(&room).unwrap().iter().map(|d| d.depth).collect();
    assert_eq!(depths, [1, 2]);
    assert_eq!(bot_says(&sim, &room), [("Lía".to_owned(), "Cierro yo.".to_owned())]);
    assert!(text(&log, 4).contains("Vuelvo a Lía."), "la respuesta de Uma llega a Nilo");
    assert!(text(&log, 5).contains("Nilo: ya está."));
}

#[tokio::test]
async fn si_el_consultado_no_puede_ayudar_el_paso_termina_sin_el() {
    let sim = Sim::new("bot-team-unavailable");
    let log = claude(&sim, &script(&[ask("Pregunto a Tester.", "Tester", "comprueba"), says("Termino sin la comprobación.")]));
    let (lia, nilo, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""), specialist(&sim, "Tester", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[&tester], vec![step(&lia, "original_only"), step(&nilo, "original_only")]));
    let work = sim.studio.db.get_project(&sim.studio.db.get_bot(&tester).unwrap().project_id).unwrap().path;
    std::fs::remove_dir_all(&work).unwrap();

    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None, None).unwrap();

    workflow_in(&sim, &room, "done").await;
    let del = consult(&sim, &room, "failed").await;
    assert!(del.result_summary.is_some_and(|s| s.contains("no existe")));
    assert!(text(&log, 2).contains("Tester") && text(&log, 2).contains("no ha podido"), "{}", text(&log, 2));
    // El de apoyo queda libre: nadie tiene que cerrar su error para seguir.
    assert!(sim.studio.db.active_bot_task(&tester).unwrap().is_none());
}

#[tokio::test]
async fn si_el_consultado_se_queda_sin_limite_el_paso_no_espera_al_usuario() {
    let sim = Sim::new("bot-team-day-limit");
    let log = claude(&sim, &script(&[ask("Pregunto a Tester.", "Tester", "comprueba"), says("Termino sin la comprobación.")]));
    let lia = specialist(&sim, "Lía", "");
    let nilo = specialist(&sim, "Nilo", "");
    let tester = bot(&sim, |i| { i.name = "Tester".into(); i.models.truncate(1); i.limits.max_turns_per_day = 1; });
    sim.studio.db.exec_for_tests(&format!(
        "INSERT INTO bot_tasks(id,bot_id,prompt,state,position,created_at) VALUES('antes','{tester}','x','done',1,0);
         INSERT INTO bot_runs(id,task_id,bot_id,turn,reason,agent,model,outcome,started_at,finished_at)
         VALUES('r','antes','{tester}',1,'start','claude','haiku','done',{now},{now});", now = crate::util::now_ms())).unwrap();
    let room = room_of(&sim, team(&[&lia, &nilo], &[&tester], vec![step(&lia, "original_only")]));

    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None, None).unwrap();

    workflow_in(&sim, &room, "done").await;
    consult(&sim, &room, "failed").await;
    assert_eq!(records(&log).len(), 2);
    assert!(sim.studio.db.active_bot_task(&tester).unwrap().is_none());
}

#[tokio::test]
async fn detener_el_flujo_detiene_tambien_la_consulta_en_curso() {
    let sim = Sim::new("bot-team-stop");
    let log = claude(&sim, &script_stuck(&[ask("Pregunto a Tester.", "Tester", "comprueba"), says("tarde")], 2));
    let (lia, nilo, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""), specialist(&sim, "Tester", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[&tester], vec![step(&lia, "original_only"), step(&nilo, "original_only")]));
    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None, None).unwrap();
    sim.until("Tester trabajando", WAIT, |_| (records(&log).len() == 2).then_some(())).await;
    // Mientras espera la respuesta, el paso sigue en marcha con su tarea abierta.
    let waiting = sim.studio.db.active_bot_task(&lia).unwrap().unwrap();
    assert_eq!((waiting.state.as_str(), sim.studio.db.active_room_workflow_run(&room).unwrap().unwrap().active_task_id), ("running", Some(waiting.id)));

    rooms::stop_workflow(&sim.studio, &room).await.unwrap();

    workflow_in(&sim, &room, "stopped").await;
    settled(&sim, &tester, "cancelled").await;
    settled(&sim, &lia, "cancelled").await;
    consult(&sim, &room, "cancelled").await;
    tokio::time::sleep(Duration::from_millis(200)).await;
    assert_eq!(records(&log).len(), 2, "nadie continúa después de detener");
}

#[tokio::test]
async fn detener_solo_al_consultado_devuelve_el_turno_a_quien_pregunto() {
    let sim = Sim::new("bot-team-stop-child");
    let log = claude(&sim, &script_stuck(&[ask("Pregunto a Tester.", "Tester", "comprueba"), says("tarde"), says("Sigo sin Tester.")], 2));
    let (lia, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Tester", ""));
    let room = room_of(&sim, team(&[&lia], &[&tester], vec![step(&lia, "original_only")]));
    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None, None).unwrap();
    sim.until("Tester trabajando", WAIT, |_| (records(&log).len() == 2).then_some(())).await;

    supervisor::stop(&sim.studio, &tester).await.unwrap();

    let wf = workflow_in(&sim, &room, "done").await;
    assert_eq!(wf.step_outputs[0].content, "Sigo sin Tester.");
}

#[tokio::test]
async fn una_consulta_en_cola_que_se_quita_o_cuyo_bot_se_elimina_no_deja_el_paso_esperando() {
    for delete in [false, true] {
        let sim = Sim::new(if delete { "bot-team-deleted" } else { "bot-team-unqueued" });
        // Turno 1: Tester ocupado en su hilo. Turno 2: Lía le pregunta y la consulta queda en cola.
        let log = claude(&sim, &script_stuck(&[says("tarde"), ask("Pregunto a Tester.", "Tester", "comprueba"), says("Sigo sin Tester.")], 1));
        let (lia, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Tester", ""));
        let room = room_of(&sim, team(&[&lia], &[&tester], vec![step(&lia, "original_only")]));
        supervisor::send(&sim.studio, &tester, "algo largo", &[]).unwrap();
        sim.until("Tester ocupado", WAIT, |_| (records(&log).len() == 1).then_some(())).await;
        rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None, None).unwrap();
        let del = consult(&sim, &room, "running").await;

        if delete {
            assert!(commands::delete(&sim.studio, &tester, false).is_err(), "con un turno vivo no se elimina");
            // Se detiene su turno sin dejar que empiece la consulta y se elimina el bot.
            sim.studio.db.set_setting(supervisor::GLOBAL_PAUSE_SETTING, &json!(true)).unwrap();
            supervisor::stop(&sim.studio, &tester).await.unwrap();
            sim.until("Tester libre", WAIT, |s| (!s.studio.bots.busy(&s.studio, &s.studio.db.get_bot(&tester).unwrap())).then_some(())).await;
            sim.studio.db.set_setting(supervisor::GLOBAL_PAUSE_SETTING, &json!(false)).unwrap();
            commands::delete(&sim.studio, &tester, false).unwrap();
        } else {
            supervisor::close(&sim.studio, &del.child_task_id.unwrap()).unwrap();
        }

        let wf = workflow_in(&sim, &room, "done").await;
        assert_eq!(wf.step_outputs[0].content, "Sigo sin Tester.");
    }
}

#[tokio::test]
async fn ni_detener_todo_ni_la_pausa_global_dejan_a_nadie_siguiendo_a_medias() {
    for pause in [false, true] {
        let sim = Sim::new(if pause { "bot-team-pause-all" } else { "bot-team-stop-all" });
        let log = claude(&sim, &script_stuck(&[ask("Pregunto a Tester.", "Tester", "comprueba"), says("tarde")], 2));
        let (lia, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Tester", ""));
        let room = room_of(&sim, team(&[&lia], &[&tester], vec![step(&lia, "original_only")]));
        rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None, None).unwrap();
        sim.until("Tester trabajando", WAIT, |_| (records(&log).len() == 2).then_some(())).await;

        if pause { supervisor::set_global_pause(&sim.studio, true).await } else { supervisor::stop_all(&sim.studio).await }.unwrap();

        settled(&sim, &tester, "cancelled").await;
        settled(&sim, &lia, "cancelled").await;
        consult(&sim, &room, "cancelled").await;
        assert!(sim.studio.db.active_room_workflow_run(&room).unwrap().is_none_or(|w| w.state == "paused"));
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(records(&log).len(), 2, "pausa={pause}: nadie continúa después");
    }
}

#[tokio::test]
async fn los_archivos_del_consultado_llegan_a_quien_pregunto() {
    let sim = Sim::new("bot-team-files");
    let log = claude(&sim, &format!("(turn) => {{ if (turn === 2) appendFileSync('entregas/calculo.md', 'cuatro'); return {}[turn - 1]; }}",
        json!([ask("Pregunto a Tester.", "Tester", "calcula"), says("Te lo dejo en un archivo."), says("Recibido.")])));
    let (lia, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Tester", ""));
    let room = room_of(&sim, team(&[&lia], &[&tester], vec![step(&lia, "original_only")]));
    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None, None).unwrap();

    assert_eq!(workflow_in(&sim, &room, "done").await.step_outputs[0].content, "Recibido.");
    assert!(text(&log, 3).contains("calculo.md"), "{}", text(&log, 3));
    let work = sim.studio.db.get_project(&sim.studio.db.get_bot(&lia).unwrap().project_id).unwrap().path;
    let received = home::list(work.as_ref());
    assert!(received.iter().any(|f| f["path"].as_str().is_some_and(|p| p.starts_with("recibidos/") && p.ends_with("calculo.md"))), "{received:?}");
}

#[tokio::test]
async fn con_un_solo_bot_a_la_vez_la_consulta_no_se_bloquea_esperando_hueco() {
    let sim = Sim::new("bot-team-one-slot");
    sim.studio.db.set_setting("bots.maxConcurrent", &json!(1)).unwrap();
    claude(&sim, &script(&[ask("Pregunto a Tester.", "Tester", "comprueba"), says("Correcto."), says("Hecho con ayuda.")]));
    let (lia, tester) = (specialist(&sim, "Lía", ""), specialist(&sim, "Tester", ""));
    let room = room_of(&sim, team(&[&lia], &[&tester], vec![step(&lia, "original_only")]));
    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None, None).unwrap();
    assert_eq!(workflow_in(&sim, &room, "done").await.step_outputs[0].content, "Hecho con ayuda.");
}

#[tokio::test]
async fn dos_bots_que_se_consultan_desde_salas_distintas_no_se_esperan_para_siempre() {
    let sim = Sim::new("bot-team-deadlock");
    // Cada bot pregunta al otro en su primer turno y contesta en los demás.
    let log = sim.marker("claude.ndjson");
    claude(&sim, &format!("(turn) => turn === 1 ? {} : turn === 2 ? {} : {}", ask("Pregunto a Nilo.", "Nilo", "uno"), ask("Pregunto a Lía.", "Lía", "dos"), says("Listo.")));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let (one, two) = (room_of(&sim, team(&[&lia], &[&nilo], vec![])), room_of(&sim, team(&[&nilo], &[&lia], vec![])));
    rooms::send_message(&sim.studio, &one, "a", &[], None, None).unwrap();
    sim.until("primer turno", WAIT, |_| (!records(&log).is_empty()).then_some(())).await;
    rooms::send_message(&sim.studio, &two, "b", &[], None, None).unwrap();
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
    let relay = json!(format!("Esto es para Nilo.\n```duovra-bot\n{}\n```",
        json!({ "status": "done", "delegate": { "target_bot": "Nilo", "brief": "hazlo tú", "return_to_me": false } })));
    claude(&sim, &script(&[ask("Pregunto a Nilo.", "Nilo", "¿cuánto?"), says("Cuarenta."), says("Nilo dice que cuarenta."), relay, says("Hecho por Nilo.")]));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], vec![]));
    let said = |n: usize| { let room = room.clone(); sim.until("respuestas", WAIT, move |s| Some(bot_says(s, &room)).filter(|m| m.len() == n)) };
    let pair = |name: &str, text: &str| (name.to_owned(), text.to_owned());

    rooms::send_message(&sim.studio, &room, "@Lía ¿cuánto cuesta?", &[], None, None).unwrap();
    assert_eq!(said(1).await, [pair("Lía", "Nilo dice que cuarenta.")]);

    rooms::send_message(&sim.studio, &room, "@Lía que lo haga Nilo", &[], None, None).unwrap();
    assert_eq!(said(3).await[1..], [pair("Lía", "Esto es para Nilo."), pair("Nilo", "Hecho por Nilo.")]);
}

#[tokio::test]
async fn un_bot_que_no_puede_delegar_no_consulta_ni_conoce_al_equipo() {
    let sim = Sim::new("bot-team-no-delegate");
    let log = claude(&sim, &script(&[ask("Lo intento.", "Tester", "comprueba")]));
    let lia = bot(&sim, |i| { i.models.truncate(1); i.capabilities.can_delegate = false; });
    let tester = specialist(&sim, "Tester", "Pruebas");
    let room = room_of(&sim, team(&[&lia], &[&tester], vec![step(&lia, "original_only")]));
    rooms::send_message(&sim.studio, &room, "Prepara el informe", &[], None, None).unwrap();
    assert_eq!(workflow_in(&sim, &room, "done").await.step_outputs[0].content, "Lo intento.");
    assert!(sim.studio.db.list_room_delegations(&room).unwrap().is_empty());
    assert!(!text(&log, 1).contains("Tester (support)"));
}
