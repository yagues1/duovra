//! 1.0.36 · Bloque 2: ningún fallo deja una sala atrapada, pierde lo que escribió el usuario ni se calla.
//! CLIs simuladas y fallos provocados en disco o en SQLite; ningún proveedor real.
use super::teams::{deliver, dispatch, lead, room_of, script, specialist, team, team_run_in, text};
use super::*;

fn said_by_user(sim: &Sim, room: &str) -> Vec<String> {
    sim.studio.db.list_bot_room_messages(room, 50).unwrap().into_iter()
        .filter(|m| m.sender_kind == "user").map(|m| m.content).collect()
}

fn notices(sim: &Sim, room: &str) -> Vec<String> {
    sim.studio.db.list_bot_room_messages(room, 50).unwrap().into_iter()
        .filter(|m| m.sender_kind == "system").map(|m| m.content).collect()
}

/// Archivo que adjunta el usuario, fuera de las carpetas de los bots.
fn attachment(sim: &Sim, name: &str) -> String {
    let path = sim.dir.join(name);
    std::fs::write(&path, "contenido").unwrap();
    path.to_string_lossy().into_owned()
}

fn missing(sim: &Sim) -> String {
    sim.dir.join("no-existe.md").to_string_lossy().into_owned()
}

fn work_of(sim: &Sim, bot: &str) -> PathBuf {
    sim.studio.db.get_project(&sim.studio.db.get_bot(bot).unwrap().project_id).unwrap().path.into()
}

fn send(sim: &Sim, room: &str, text: &str, files: &[String]) -> anyhow::Result<()> {
    rooms::send_message(&sim.studio, room, text, files, None).map(|_| ())
}

async fn leader_free(sim: &Sim, room: &str) {
    sim.until("sala libre", WAIT, |s| {
        (!leader::busy(&s.studio, room) && s.studio.db.active_room_team_run(room).unwrap().is_none()).then_some(())
    }).await;
}

fn asks(text: &str) -> Value {
    json!(format!("{text}{}", close("blocked")))
}

fn says(text: &str) -> Value {
    json!(format!("{text}{}", close("done")))
}

#[tokio::test]
async fn si_falla_la_carpeta_o_un_adjunto_la_sala_queda_libre_y_reintentar_no_duplica_el_mensaje() {
    let sim = Sim::new("bot-send-fails");
    let log = claude(&sim, &script(&[deliver("Listo.")]));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], true));
    let good = attachment(&sim, "nota.md");
    let untouched = |why: &str| {
        assert!(sim.studio.db.latest_room_team_run(&room).unwrap().is_none(), "{why}: queda un encargo abierto");
        assert!(said_by_user(&sim, &room).is_empty(), "{why}: el mensaje se guardó y reintentar lo duplicaría");
        let runs = sim.dir.join("rooms").join(&room).join("runs");
        assert_eq!(std::fs::read_dir(runs).map_or(0, |d| d.count()), 0, "{why}: queda una carpeta huérfana");
    };

    // La carpeta del encargo no se puede crear: en su lugar hay un archivo.
    let folder = sim.dir.join("rooms");
    std::fs::write(&folder, "x").unwrap();
    assert!(send(&sim, &room, "Prepara el plan", &[]).is_err());
    std::fs::remove_file(&folder).unwrap();
    untouched("carpeta");

    // Un adjunto ya no existe.
    let err = send(&sim, &room, "Prepara el plan", &[good.clone(), missing(&sim)]).unwrap_err().to_string();
    assert!(err.contains("no-existe.md"), "{err}");
    untouched("adjunto");

    // El encargo no se puede guardar.
    sim.studio.db.exec_for_tests("CREATE TEMP TRIGGER sin_encargo BEFORE UPDATE OF current_instruction ON bot_room_team_runs BEGIN SELECT RAISE(ABORT, 'disco lleno'); END;").unwrap();
    assert!(send(&sim, &room, "Prepara el plan", std::slice::from_ref(&good)).is_err());
    sim.studio.db.exec_for_tests("DROP TRIGGER sin_encargo;").unwrap();
    untouched("guardado");
    assert!(records(&log).is_empty());

    send(&sim, &room, "Prepara el plan", &[good]).unwrap();
    leader_free(&sim, &room).await;
    assert_eq!((said_by_user(&sim, &room), records(&log).len()), (vec!["Prepara el plan".to_owned()], 1));
}

#[tokio::test]
async fn si_falla_la_respuesta_a_una_pregunta_el_encargo_sigue_esperando_sin_duplicarla() {
    let sim = Sim::new("bot-answer-fails");
    let log = claude(&sim, &script(&[dispatch("Lía", "Evalúa la caché."), asks("¿Coste o latencia?"), says("Hecho."), deliver("Entregado.")]));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], true));
    send(&sim, &room, "Evalúa migrar la caché", &[]).unwrap();
    team_run_in(&sim, &room, "paused").await;
    settled(&sim, &lia, "done").await;
    let good = attachment(&sim, "datos.md");
    let still_waiting = || {
        let run = sim.studio.db.active_room_team_run(&room).unwrap().unwrap();
        assert_eq!((run.state.as_str(), run.pause_reason.as_deref(), run.turns.len()), ("paused", Some("question"), 2));
        assert!(run.attachments.is_empty(), "{:?}", run.attachments);
        let inbox = Path::new(run.run_dir.as_deref().unwrap()).join("recibidos");
        assert_eq!(std::fs::read_dir(inbox).unwrap().count(), 0, "no quedan copias a medias");
        assert_eq!(said_by_user(&sim, &room).len(), 1);
    };

    assert!(send(&sim, &room, "Latencia", &[good.clone(), missing(&sim)]).is_err());
    still_waiting();
    sim.studio.db.exec_for_tests("CREATE TEMP TRIGGER sin_respuesta BEFORE UPDATE OF turns_json ON bot_room_team_runs WHEN NEW.turns_json LIKE '%user_answer%' BEGIN SELECT RAISE(ABORT, 'disco lleno'); END;").unwrap();
    assert!(send(&sim, &room, "Latencia", std::slice::from_ref(&good)).is_err());
    sim.studio.db.exec_for_tests("DROP TRIGGER sin_respuesta;").unwrap();
    still_waiting();
    assert!(Path::new(&good).is_file(), "el archivo del usuario no se toca");

    send(&sim, &room, "Latencia", &[good]).unwrap();
    team_run_in(&sim, &room, "done").await;
    assert_eq!(said_by_user(&sim, &room), ["Evalúa migrar la caché", "Latencia"]);
    assert!(text(&log, 3).contains("datos.md"));
}

#[tokio::test]
async fn en_modo_libre_un_adjunto_que_falla_se_dice_y_los_demas_llegan_a_cada_bot() {
    let sim = Sim::new("bot-free-attachments");
    let log = claude(&sim, &always(&format!("Visto.{}", close("done"))));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], false));
    let good = attachment(&sim, "nota.md");

    let err = send(&sim, &room, "@todos mirad esto", &[good.clone(), missing(&sim)]).unwrap_err().to_string();
    assert!(err.contains("no-existe.md"), "{err}");
    assert!(said_by_user(&sim, &room).is_empty());
    for id in [&lia, &nilo] {
        assert!(sim.studio.db.list_bot_tasks(id, 5).unwrap().is_empty());
        assert_eq!(std::fs::read_dir(work_of(&sim, id).join("recibidos")).unwrap().count(), 0, "no quedan copias a medias");
    }

    // El segundo bot trabaja más tarde: su copia no depende de que el original siga en su sitio.
    send(&sim, &room, "@todos mirad esto", std::slice::from_ref(&good)).unwrap();
    std::fs::remove_file(&good).unwrap();
    settled(&sim, &nilo, "done").await;
    assert!((1..=2).all(|turn| text(&log, turn).contains("recibidos/nota.md")), "{:?}", records(&log));
    assert!(work_of(&sim, &nilo).join("recibidos/nota.md").is_file());
}

#[tokio::test]
async fn si_el_turno_no_arranca_la_tarea_no_se_queda_en_marcha() {
    let sim = Sim::new("bot-turn-start-fails");
    claude(&sim, &script(&[dispatch("Lía", "informe")]));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], true));
    sim.studio.db.exec_for_tests("DELETE FROM bot_models;").unwrap();

    supervisor::send(&sim.studio, &nilo, "a solas", &[]).unwrap();
    let task = settled(&sim, &nilo, "review").await;
    assert!(task.error.as_deref().is_some_and(|e| e.contains("no tiene modelo")), "{:?}", task.error);
    // Reintentar tampoco la deja en marcha, y el motivo llega a quien pulsa.
    assert!(supervisor::proceed(&sim.studio, &nilo).unwrap_err().to_string().contains("no tiene modelo"));
    settled(&sim, &nilo, "review").await;

    // En un encargo de equipo, además, el encargo falla con el motivo.
    send(&sim, &room, "Prepara el informe", &[]).unwrap();
    let run = team_run_in(&sim, &room, "failed").await;
    assert!(run.error.as_deref().is_some_and(|e| e.contains("no tiene modelo")), "{:?}", run.error);
    settled(&sim, &lia, "review").await;
}

#[tokio::test]
async fn si_la_respuesta_no_se_guarda_en_la_sala_el_error_se_ve_y_la_cola_sigue() {
    let sim = Sim::new("bot-room-publish-fails");
    claude(&sim, &always(&format!("Mi respuesta.{}", close("done"))));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], false));
    sim.studio.db.exec_for_tests(&format!("CREATE TEMP TRIGGER sin_mensaje BEFORE INSERT ON bot_room_messages WHEN NEW.bot_id='{lia}' BEGIN SELECT RAISE(ABORT, 'disco lleno'); END;")).unwrap();

    send(&sim, &room, "@todos ¿qué opináis?", &[]).unwrap();

    let task = settled(&sim, &lia, "review").await;
    let error = task.error.unwrap();
    assert!(error.starts_with("No se pudo guardar la respuesta en la sala.") && error.contains("disco lleno"), "{error}");
    settled(&sim, &nilo, "done").await;
    let spoke: Vec<_> = sim.studio.db.list_bot_room_messages(&room, 10).unwrap().into_iter().filter_map(|m| m.bot_id).collect();
    assert_eq!(spoke, [nilo]);
}

#[tokio::test]
async fn un_companero_se_encuentra_sin_tildes_ni_mayusculas_y_solo_entre_los_de_la_sala() {
    let sim = Sim::new("bot-find-teammate");
    let asked = json!({ "status": "done", "delegate": { "target_bot": "alvaro ñandu", "brief": "Comprueba el cálculo", "return_to_me": true } });
    let asked = json!(format!("Le pregunto.\n```duovra-bot\n{asked}\n```"));
    claude(&sim, &script(&[asked, says("Es correcto."), says("Confirmado.")]));
    let outside = specialist(&sim, "Álvaro Ñandú", "");
    let (lia, inside) = (specialist(&sim, "Lía", ""), specialist(&sim, "ÁLVARO ÑANDÚ", ""));
    let room = room_of(&sim, team(&[&lia, &inside], &[], false));

    send(&sim, &room, "@Lía calcula", &[]).unwrap();

    let del = sim.until("consulta resuelta", WAIT, |s| s.studio.db.list_room_delegations(&room).unwrap().pop().filter(|d| d.status == "done")).await;
    assert_eq!(del.to_bot_id, inside);
    assert!(sim.studio.db.list_bot_tasks(&outside, 5).unwrap().is_empty());
}

#[tokio::test]
async fn con_la_pausa_global_la_respuesta_y_sus_adjuntos_esperan_y_llegan_al_reanudar() {
    let sim = Sim::new("bot-answer-while-paused");
    let log = claude(&sim, &script(&[dispatch("Lía", "Evalúa la caché."), asks("¿Coste o latencia?"), says("Hecho."), deliver("Entregado.")]));
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    let room = room_of(&sim, team(&[&lia, &nilo], &[], true));
    send(&sim, &room, "Evalúa migrar la caché", &[]).unwrap();
    team_run_in(&sim, &room, "paused").await;
    settled(&sim, &lia, "done").await;

    supervisor::set_global_pause(&sim.studio, true).await.unwrap();
    send(&sim, &room, "Prioriza latencia", &[attachment(&sim, "datos.md")]).unwrap();
    let waiting = sim.studio.db.active_room_team_run(&room).unwrap().unwrap();
    assert_eq!((waiting.state.as_str(), waiting.pause_reason.as_deref()), ("paused", Some("paused")));
    assert_eq!(records(&log).len(), 2);

    supervisor::set_global_pause(&sim.studio, false).await.unwrap();
    team_run_in(&sim, &room, "done").await;
    let resumed = text(&log, 3);
    assert!(resumed.contains("The user replied to your question") && resumed.contains("Prioriza latencia") && resumed.contains("recibidos/datos.md"), "{resumed}");
    assert_eq!(said_by_user(&sim, &room), ["Evalúa migrar la caché", "Prioriza latencia"]);
}

#[tokio::test]
async fn un_encargo_mal_formado_del_lider_pausa_con_aviso_en_vez_de_darse_por_hecho() {
    let broken = [
        lead("Se lo paso a Lía.", json!({ "action": "dispatch", "to_bot": "Lía" })),
        lead("Se lo paso.", json!({ "action": "dispatch", "instruction": "Haz el informe" })),
        json!("Se lo paso a Lía.\n```duovra-leader\n{\"action\":\"dispatch\",\"to_bot\":\"Lía\",\"instruction\":\"Haz el \n```"),
    ];
    for (i, reply) in broken.iter().enumerate() {
        let sim = Sim::new(&format!("bot-leader-malformed-{i}"));
        let log = claude(&sim, &script(&[reply.clone(), deliver("Lo resolví yo.")]));
        let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
        let room = room_of(&sim, team(&[&lia, &nilo], &[], true));

        send(&sim, &room, "Prepara el informe", &[]).unwrap();

        let run = sim.until("encargo en pausa", WAIT, |s| s.studio.db.active_room_team_run(&room).unwrap().filter(|r| r.state == "paused")).await;
        assert_eq!(run.pause_reason.as_deref(), Some("invalid_target"), "caso {i}");
        assert!(notices(&sim, &room).iter().any(|n| n.contains("llegó incompleto")), "caso {i}: {:?}", notices(&sim, &room));
        assert!(sim.studio.db.list_bot_tasks(&lia, 5).unwrap().is_empty());

        // Contestar en la sala devuelve la palabra al Líder.
        sim.until("Líder libre", WAIT, |s| (!leader::busy(&s.studio, &room)).then_some(())).await;
        send(&sim, &room, "Inténtalo otra vez", &[]).unwrap();
        leader_free(&sim, &room).await;
        assert_eq!(records(&log).len(), 2);
    }
}

#[test]
fn la_guarda_protege_las_cuentas_adicionales_y_todas_las_copias_de_la_base() {
    let sim = Sim::new("bot-guard-accounts");
    let id = specialist(&sim, "Lía", "");
    let (work_claude, work_codex) = (sim.dir.join("cuentas/claude"), sim.dir.join("cuentas/codex"));
    for (account, agent, dir) in [("c1", "claude", &work_claude), ("c2", "codex", &work_codex)] {
        std::fs::create_dir_all(dir).unwrap();
        sim.studio.db.add_account(account, agent, account, Some(&dir.to_string_lossy())).unwrap();
    }
    let conversation = sim.studio.db.ensure_bot_conversation(&sim.studio.db.get_bot(&id).unwrap()).unwrap();
    sim.studio.bots.register(&conversation);
    let protected = launch(&sim.studio, &conversation, "claude").unwrap().unwrap().protected_paths;
    let reads = |path: PathBuf| policy::catastrophic_claude_tool("Read", &json!({ "file_path": path }), &protected);
    let cats = |path: PathBuf| policy::is_catastrophic_command(&format!("cat \"{}\"", path.display()), &protected);

    let backups = ["pre-0.6.0", "pre-1.0.0", "pre-1.0.12", "pre-bots", "pre-1.0.36"].map(|v| sim.dir.join(format!("studio.{v}.sqlite3.bak")));
    for path in backups.into_iter().chain([work_claude.join(".credentials.json"), work_codex.join("auth.json")]) {
        assert!(reads(path.clone()) && cats(path.clone()), "sin proteger: {}", path.display());
        let rules = policy::claude_catastrophic_deny_rules(&protected).join("\n").to_lowercase();
        let file = path.file_name().unwrap().to_string_lossy().to_lowercase();
        assert!(rules.contains(&format!("{file})")), "sin regla para {file}");
    }
    // El resto de la carpeta de la cuenta la usa la propia CLI (salidas largas, skills…).
    assert!(!reads(work_claude.join("projects/p/tool-results/1.txt")));
}

#[test]
fn si_la_carpeta_no_se_puede_borrar_el_bot_ya_eliminado_no_da_error() {
    let sim = Sim::new("bot-delete-folder");
    let (lia, nilo) = (specialist(&sim, "Lía", ""), specialist(&sim, "Nilo", ""));
    // En el sitio de la carpeta hay un archivo: no se reconoce como la del bot y no se toca.
    let folder = sim.dir.join("bots").join(&lia);
    std::fs::remove_dir_all(&folder).unwrap();
    std::fs::write(&folder, "ajeno").unwrap();

    assert!(!commands::delete(&sim.studio, &lia, true).unwrap(), "se avisa de que la carpeta sigue ahí");
    assert!(sim.studio.db.get_bot(&lia).is_err());
    assert!(folder.is_file());

    assert!(commands::delete(&sim.studio, &nilo, true).unwrap());
    assert!(!sim.dir.join("bots").join(&nilo).exists());
}

#[test]
fn envios_a_la_vez_con_adjuntos_del_mismo_nombre_no_se_pisan_ni_dejan_copias_sueltas() {
    let sim = Sim::new("bot-parallel-sends");
    claude(&sim, &always("listo"));
    let id = specialist(&sim, "Lía", "");
    sim.studio.db.set_setting(supervisor::GLOBAL_PAUSE_SETTING, &json!(true)).unwrap();
    assert!(supervisor::global_paused(&sim.studio));
    let files: Vec<String> = (0..8).map(|n| {
        let dir = sim.dir.join(format!("origen-{n}"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("nota.md"), n.to_string()).unwrap();
        dir.join("nota.md").to_string_lossy().into_owned()
    }).collect();
    std::thread::scope(|scope| {
        for (n, file) in files.iter().enumerate() {
            let (studio, id) = (&sim.studio, &id);
            scope.spawn(move || supervisor::send_files(studio, id, &n.to_string(), std::slice::from_ref(file)).unwrap());
        }
    });
    let tasks = sim.studio.db.list_bot_tasks(&id, 20).unwrap();
    assert_eq!(tasks.len(), 8);
    for task in tasks {
        assert_eq!(std::fs::read_to_string(&task.attachments[0]).unwrap(), task.prompt, "cada tarea lleva su archivo");
    }

    // Un envío que no se guarda retira su copia.
    let inbox = work_of(&sim, &id).join("recibidos");
    sim.studio.db.exec_for_tests("CREATE TEMP TRIGGER sin_tarea BEFORE INSERT ON bot_tasks BEGIN SELECT RAISE(ABORT, 'disco lleno'); END;").unwrap();
    assert!(supervisor::send_files(&sim.studio, &id, "x", &files[..1]).is_err());
    sim.studio.db.exec_for_tests("DROP TRIGGER sin_tarea;").unwrap();
    assert_eq!(std::fs::read_dir(inbox).unwrap().count(), 8);
}

#[test]
fn un_envio_que_llega_tras_eliminar_el_bot_no_recrea_su_carpeta() {
    let sim = Sim::new("bot-send-after-delete");
    let id = specialist(&sim, "Lía", "");
    let good = attachment(&sim, "nota.md");
    assert!(commands::delete(&sim.studio, &id, true).unwrap());
    assert!(supervisor::send_files(&sim.studio, &id, "hola", &[good]).is_err());
    assert!(!sim.dir.join("bots").join(&id).exists());
}

#[tokio::test]
async fn los_comandos_con_disco_corren_fuera_del_hilo_que_los_llama_y_conservan_su_error() {
    let sim = Sim::new("bot-off-main");
    let here = std::thread::current().id();
    let there = commands::off_main(&sim.studio, |_| Ok(std::thread::current().id())).await.unwrap();
    assert_ne!(here, there);
    let gone = commands::off_main(&sim.studio, |studio| commands::delete(studio, "no-existe", true)).await.unwrap_err();
    assert_eq!(gone, "El bot ya no existe.");
}

#[test]
fn editar_un_campo_no_pisa_el_soul_que_el_bot_acaba_de_aprender() {
    let sim = Sim::new("bot-partial-update");
    let id = specialist(&sim, "Lía", "SOUL inicial");
    let mut learned = input("Lía");
    learned.instructions = "SOUL aprendido".into();
    learned.capabilities.commands = false;
    sim.studio.db.update_bot(&id, &learned).unwrap();
    let edit = |changes: Value| commands::update(&sim.studio, &id, changes.as_object().unwrap().clone(), |_| false);

    edit(json!({ "name": "Lía 2" })).unwrap();
    let bot = sim.studio.db.get_bot(&id).unwrap();
    assert_eq!((bot.name.as_str(), bot.instructions.as_str(), bot.capabilities.commands), ("Lía 2", "SOUL aprendido", false));
    assert_eq!(bot.models, learned.models);

    // Lo que se cambia se sigue validando entero.
    assert!(edit(json!({ "name": "  " })).is_err());
    assert!(edit(json!({ "folders": [{ "path": sim.dir.to_string_lossy(), "access": "write" }] })).is_err(), "una carpeta sin elegir en el selector");
    assert_eq!(sim.studio.db.get_bot(&id).unwrap().name, "Lía 2");
}
