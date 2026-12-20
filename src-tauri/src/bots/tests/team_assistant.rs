//! Asistente de equipos: conversar, proponer y aplicar. CLIs simuladas, ningún proveedor real.
use super::teams::{room_of, script, specialist, step, team, text};
use super::*;
use crate::db::bots::BotModel;

fn model() -> BotModel {
    BotModel { agent: "claude".into(), model: "haiku".into(), effort: Some("medium".into()), account_id: None }
}

fn proposal(text: &str, plan: &Value) -> Value {
    json!(format!("{text}\n\n```duovra-team\n{plan}\n```"))
}

/// Equipo de ejemplo: reutiliza a Lía, crea dos bots y deja un paso a ciegas.
fn research() -> Value {
    json!({
        "name": "Investigación", "context": "Informes breves con fuentes.",
        "bots": [
            { "name": "Lía", "role": "principal" },
            { "name": "Contraste", "role": "principal", "specialty": "Verificación", "soul": "Busca fallos sin conocer el resto." },
            { "name": "Tester", "role": "support", "specialty": "Pruebas técnicas", "soul": "Comprueba cálculos." },
        ],
        "steps": [
            { "bot": "Lía", "sees": "original_only", "note": "Redacta" },
            { "bot": "contraste", "sees": "original_only" },
            { "bot": "Lía", "sees": "selected_steps", "steps": [1, 2], "note": "Une las dos versiones" },
        ],
    })
}

/// Último mensaje del asistente, cuando ha terminado.
async fn answered(sim: &Sim, room: Option<&str>, n: usize) -> Value {
    sim.until("respuesta del asistente", WAIT, |s| {
        let state = assistant::state(&s.studio, room).unwrap();
        let all = state["messages"].as_array().unwrap().clone();
        let done = state["live"].is_null() && all.len() == n * 2 && all[n * 2 - 1]["status"] == "done";
        done.then(|| all[n * 2 - 1].clone())
    }).await
}

async fn talk(sim: &Sim, room: Option<&str>, said: &str, n: usize) -> Value {
    assistant::send(&sim.studio, room, said, &model()).unwrap();
    answered(sim, room, n).await
}

fn id_of(message: &Value) -> &str {
    message["id"].as_str().unwrap()
}

#[tokio::test]
async fn hablar_con_el_asistente_no_deja_rastro_en_el_chat_ni_usa_herramientas() {
    let sim = Sim::new("bot-assistant-hidden");
    let log = claude(&sim, "(turn) => { if (turn === 2) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); return 'palabrasecreta ¿qué necesitas?'; }");
    let lia = specialist(&sim, "Lía", "Redacción");
    assert_eq!(assistant::state(&sim.studio, None).unwrap()["messages"], json!([]));

    let reply = talk(&sim, None, "quiero un equipo para palabrasecreta", 1).await;
    assert_eq!((reply["content"].as_str(), &reply["plan"]), (Some("palabrasecreta ¿qué necesitas?"), &Value::Null));
    // Sabe qué bots existen y cómo proponer un equipo.
    let sent = text(&log, 1);
    assert!(sent.contains("Lía") && sent.contains("Redacción") && sent.contains("duovra-team"), "{sent}");
    assert!(sent.contains("quiero un equipo"));
    // No es un bot: no aparece en la lista ni ocupa el hilo de nadie.
    assert_eq!(sim.studio.db.list_bots().unwrap().len(), 1);
    assert!(sim.studio.db.get_bot(&lia).unwrap().conversation_id.is_none());

    // Con un turno vivo: cualquier herramienta se rechaza sin preguntar, y el Chat no lo cuenta como activo.
    let events = Events::new();
    assistant::send(&sim.studio, None, "sigue", &model()).unwrap();
    sim.until("segundo turno", WAIT, |_| (records(&log).len() == 2).then_some(())).await;
    let live = assistant::state(&sim.studio, None).unwrap()["live"].clone();
    let run = sim.studio.run(live["runId"].as_str().unwrap()).unwrap();
    // La interfaz conoce el turno desde el principio: el texto se sigue letra a letra.
    assert!(events.seen.lock().iter().any(|(ch, v)| *ch == "bot-event" && v["type"] == "assistantStarted"
        && v["roomId"].is_null() && v["runId"] == live["runId"] && v["messageId"] == live["messageId"]));
    for (tool, input) in [("Read", json!({ "file_path": "C:/x" })), ("Bash", json!({ "command": "ls" })), ("WebSearch", json!({})), ("mcp__x__y", json!({}))] {
        assert!(matches!(sim.studio.bots.decide_claude_tool(&run, tool, &input), ToolDecision::Deny { notice: None, .. }), "{tool}");
    }
    for method in ["item/commandExecution/requestApproval", "item/fileChange/requestApproval", MCP_REQUEST] {
        assert!(matches!(sim.studio.bots.decide_codex_request(&run, method, &json!({})), ToolDecision::Deny { notice: None, .. }), "{method}");
    }
    assert!(records(&log)[1]["hooks"]["PreToolUse"].is_array(), "Claude Code consulta cada herramienta");
    assert!(assistant::send(&sim.studio, None, "otra vez", &model()).is_err(), "un mensaje a la vez");
    assert!(assistant::reset(&sim.studio, None).is_err(), "con un turno vivo no se borra");
    assert_chat_sees_nothing(&sim.studio, Some(&sim.project), &["palabrasecreta"]);

    assistant::stop(&sim.studio, None).await.unwrap();
    sim.until("asistente detenido", WAIT, |s| assistant::state(&s.studio, None).unwrap()["live"].is_null().then_some(())).await;
    assistant::reset(&sim.studio, None).unwrap();
    assert_eq!(assistant::state(&sim.studio, None).unwrap()["messages"], json!([]));
    assert_chat_sees_nothing(&sim.studio, Some(&sim.project), &["palabrasecreta"]);
}

#[tokio::test]
async fn aplicar_un_equipo_crea_sus_bots_con_los_ajustes_predeterminados_y_deja_el_flujo_listo() {
    let sim = Sim::new("bot-assistant-apply");
    let mut cfg = settings::load(&sim.studio.db);
    cfg.default_permission = "ask".into();
    cfg.quota_stop_percent = 70;
    settings::save(&sim.studio.db, cfg).unwrap();
    claude(&sim, &script(&[proposal("Este es el equipo.", &research())]));
    let lia = specialist(&sim, "Lía", "Redacción");
    let before = sim.studio.db.get_bot(&lia).unwrap();

    let reply = talk(&sim, None, "un equipo de investigación", 1).await;
    assert_eq!(reply["content"], "Este es el equipo.", "el bloque no se enseña");
    let plan = &reply["plan"];
    let actions: Vec<_> = plan["bots"].as_array().unwrap().iter().map(|b| (b["name"].as_str().unwrap(), b["action"].as_str().unwrap(), b["support"].as_bool().unwrap())).collect();
    assert_eq!(actions, [("Lía", "keep", false), ("Contraste", "create", false), ("Tester", "create", true)]);
    assert_eq!(plan["bots"][0]["id"], lia.as_str());
    assert_eq!((plan["steps"].as_array().unwrap().len(), &plan["steps"][1]["bot"]), (3, &json!("Contraste")));
    assert!(sim.studio.db.list_bot_rooms().unwrap().is_empty() && sim.studio.db.list_bots().unwrap().len() == 1, "proponer no crea nada");

    let room = assistant::apply(&sim.studio, None, id_of(&reply), &model()).unwrap();

    let bots = sim.studio.db.list_bots().unwrap();
    let of = |name: &str| bots.iter().find(|b| b.name == name).unwrap();
    let (contraste, tester) = (of("Contraste"), of("Tester"));
    assert_eq!((contraste.role.as_str(), contraste.instructions.as_str()), ("Verificación", "Busca fallos sin conocer el resto."));
    assert_eq!((contraste.permission_level.as_str(), contraste.limits.quota_stop_percent, contraste.models.as_slice()), ("ask", 70, [model()].as_slice()));
    assert_ne!(contraste.avatar, tester.avatar);
    assert!(Path::new(&sim.studio.db.get_project(&tester.project_id).unwrap().path).join("entregas").is_dir());
    let kept = sim.studio.db.get_bot(&lia).unwrap();
    assert_eq!((kept.instructions, kept.profile_revision), (before.instructions, before.profile_revision), "reutilizar no lo cambia");

    let saved = sim.studio.db.get_bot_room(&room).unwrap();
    assert_eq!((saved.name.as_str(), saved.description.as_str(), saved.mode.as_str()), ("Investigación", "Informes breves con fuentes.", "workflow"));
    assert_eq!(saved.member_ids, [lia.clone(), contraste.id.clone(), tester.id.clone()]);
    assert_eq!(saved.support_ids, [tester.id.as_str()]);
    let steps: Vec<_> = saved.workflow.iter().map(|s| (s.bot_id.as_str(), s.visibility.as_str(), s.note.as_deref())).collect();
    assert_eq!(steps, [(lia.as_str(), "original_only", Some("Redacta")), (contraste.id.as_str(), "original_only", None),
        (lia.as_str(), "selected_steps", Some("Une las dos versiones"))]);
    assert_eq!(saved.workflow[2].selected_step_ids, [saved.workflow[0].id.clone(), saved.workflow[1].id.clone()]);

    // La conversación pasa a la sala nueva, marcada como aplicada, y la próxima sala empieza en blanco.
    let moved = assistant::state(&sim.studio, Some(&room)).unwrap();
    assert_eq!((moved["messages"][1]["id"].clone(), moved["appliedMessageId"].clone()), (reply["id"].clone(), reply["id"].clone()));
    assert_eq!(assistant::state(&sim.studio, None).unwrap()["messages"], json!([]));
    assert!(assistant::apply(&sim.studio, Some(&room), id_of(&reply), &model()).is_err(), "no se aplica dos veces");
    assert_chat_sees_nothing(&sim.studio, Some(&sim.project), &["investigación"]);
}

#[tokio::test]
async fn hablando_se_cambia_una_sala_existente_sin_perder_sus_carpetas() {
    let sim = Sim::new("bot-assistant-edit");
    let plan = json!({
        "name": "Equipo", "bots": [
            { "name": "Lía", "role": "principal", "soul": "Ahora escribe en voz activa." },
            { "name": "Tester", "role": "principal" },
            { "name": "Soporte", "role": "support", "specialty": "Soporte técnico", "soul": "Resuelve dudas técnicas." },
        ],
        "steps": [{ "bot": "Lía", "sees": "original_only" }, { "bot": "Tester", "sees": "original_only" }],
    });
    let log = claude(&sim, &script(&[proposal("Cambios listos.", &plan), json!("¿Algo más?")]));
    let (lia, tester, uma) = (specialist(&sim, "Lía", "Redacción"), specialist(&sim, "Tester", "Pruebas"), specialist(&sim, "Uma", "Cierre"));
    let shared = std::env::temp_dir().join(format!("duovra-team-{}", crate::util::new_id()));
    std::fs::create_dir_all(&shared).unwrap();
    let mut input = team(&[&lia, &tester, &uma], &[], vec![step(&lia, "original_only"), step(&tester, "previous_step")]);
    input.description = "Contexto de siempre".into();
    input.folders = vec![BotFolder { path: shared.to_string_lossy().into_owned(), access: "read".into() }];
    let room = room_of(&sim, input);

    let reply = talk(&sim, Some(&room), "añade un bot de apoyo técnico y haz que Tester vaya a ciegas", 1).await;

    // Recibe el equipo tal como está ahora, con las instrucciones enteras de cada miembro.
    let sent = text(&log, 1);
    assert!(sent.contains("previous_step") && sent.contains("Contexto de siempre") && sent.contains("Uma"), "{sent}");
    let plan = &reply["plan"];
    let actions: Vec<_> = plan["bots"].as_array().unwrap().iter().map(|b| b["action"].as_str().unwrap()).collect();
    assert_eq!((actions, &plan["leaving"]), (vec!["update", "keep", "create"], &json!(["Uma"])));

    assert_eq!(assistant::apply(&sim.studio, Some(&room), id_of(&reply), &model()).unwrap(), room);

    let saved = sim.studio.db.get_bot_room(&room).unwrap();
    assert_eq!((saved.description.as_str(), saved.folders.len(), saved.member_ids.len(), saved.support_ids.len()), ("Contexto de siempre", 1, 3, 1));
    assert_eq!(saved.workflow.iter().map(|s| s.visibility.as_str()).collect::<Vec<_>>(), ["original_only"; 2]);
    let updated = sim.studio.db.get_bot(&lia).unwrap();
    assert_eq!((updated.role.as_str(), updated.instructions.as_str(), updated.profile_revision), ("Redacción", "Ahora escribe en voz activa.", 2));
    assert!(sim.studio.db.get_bot(&uma).is_ok(), "quien sale de la sala sigue existiendo");

    let _ = std::fs::remove_dir_all(&shared);

    // La conversación sigue: el estado que recibe ya es el aplicado.
    talk(&sim, Some(&room), "gracias", 2).await;
    assert!(text(&log, 2).contains("Soporte") && text(&log, 2).contains("voz activa"));
    // Borrar la sala borra también lo hablado.
    sim.studio.db.delete_bot_room(&room).unwrap();
    assert!(!sim.studio.db.hidden_bot_ids().unwrap().1.iter().any(|c| sim.studio.db.list_messages(c).unwrap().iter().any(|m| m.content.contains("apoyo técnico"))));
    assert_chat_sees_nothing(&sim.studio, Some(&sim.project), &["ciegas"]);
}

#[tokio::test]
async fn una_propuesta_que_no_se_puede_aplicar_dice_por_que_y_no_toca_nada() {
    let sim = Sim::new("bot-assistant-invalid");
    let lonely = json!({ "name": "Solo", "bots": [{ "name": "Lía", "role": "principal" }] });
    claude(&sim, &script(&[proposal("Listo.", &lonely), proposal("Ahora sí.", &research())]));
    specialist(&sim, "Lía", "");

    let reply = talk(&sim, None, "un equipo", 1).await;
    assert!(reply["plan"].is_null() && reply["planError"].as_str().unwrap().contains("entre 2 y"), "{reply}");
    assert!(assistant::apply(&sim.studio, None, id_of(&reply), &model()).is_err());

    // Si algo falla al guardar, no queda un equipo a medias.
    let reply = talk(&sim, None, "corrígelo", 2).await;
    sim.studio.db.exec_for_tests("CREATE TRIGGER sin_salas BEFORE INSERT ON bot_room_members BEGIN SELECT RAISE(ABORT,'sin espacio'); END;").unwrap();
    assert!(assistant::apply(&sim.studio, None, id_of(&reply), &model()).is_err());
    assert_eq!((sim.studio.db.list_bots().unwrap().len(), sim.studio.db.list_bot_rooms().unwrap().len()), (1, 0));
    sim.studio.db.exec_for_tests("DROP TRIGGER sin_salas;").unwrap();
    assistant::apply(&sim.studio, None, id_of(&reply), &model()).unwrap();
}

#[tokio::test]
async fn no_se_cambia_un_equipo_que_esta_trabajando() {
    let sim = Sim::new("bot-assistant-busy");
    let plan = json!({ "name": "Equipo", "bots": [{ "name": "Lía" }, { "name": "Nilo" }] });
    let log = claude(&sim, &format!("(turn) => {{ if (turn === 2) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000); return {}; }}", proposal("Así.", &plan)));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], vec![step(&lia, "original_only")]));
    let reply = talk(&sim, Some(&room), "sin flujo", 1).await;
    rooms::send_message(&sim.studio, &room, "trabaja", &[], None, None).unwrap();
    sim.until("Lía trabajando", WAIT, |_| (records(&log).len() == 2).then_some(())).await;

    assert!(assistant::apply(&sim.studio, Some(&room), id_of(&reply), &model()).unwrap_err().to_string().contains("Detén"));
    assert_eq!(sim.studio.db.get_bot_room(&room).unwrap().mode, "workflow");

    rooms::stop_workflow(&sim.studio, &room).await.unwrap();
    sim.until("sala libre", WAIT, |s| (!s.studio.db.room_is_working(&room).unwrap() && !s.studio.bots.busy(&s.studio, &s.studio.db.get_bot(&lia).unwrap())).then_some(())).await;
    assistant::apply(&sim.studio, Some(&room), id_of(&reply), &model()).unwrap();
    assert_eq!(sim.studio.db.get_bot_room(&room).unwrap().mode, "free");
}
