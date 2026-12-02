# Duovra 1.0.12 - Stability & Quality

Base publicada: v1.0.11 / 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e. Worktree Duovra-1.0.12, rama feat/duovra-1.0.12. Sin commits ni publicación.

Fuente original: docs/auditoria-integral-1.0.11.md; SHA256 4BC4F4C6E1DAC8B67E0D43534617946FB58362C349E544B11214EFCC8EE8F512. Evidencias originales en 1.0.11, output/qa/perf-stage-b y output/qa/visual-stage-c.

Fases responsables: 1. Seguridad / QA / privacidad; 2. Persistencia y recuperación; 3. Motor de agentes; 4. Estabilidad funcional; 5. Rendimiento; 6. Interfaz y accesibilidad; 7. Validación integral. Las dependencias son iniciales y se precisan durante cada fase.

Estados: Pendiente; En corrección; Corregida, pendiente de validación; Corregida y validada; Bloqueada; Descartada con justificación.

## Matriz de las 87 incidencias confirmadas

| ID | Gravedad | Categoría / descripción | Fase | Dependencias | Estado | Solución | Archivos | Regresión | Evidencia | Validación pendiente |
|---|---|---|---|---|---|---|---|---|---|---|
| DUO-AUD-0001 | P1 | Persistencia y recuperación - Tras restaurar, no se pueden crear nuevas copias ni restaurar otra copia | 2 | Por concretar | Corregida y validada | Recrear metadatos exclusivamente en snapshot; no modificar origen. | backup.rs | backup::tests::restaurar_y_volver_a_crear_y_restaurar_copias | cargo test --lib 165/165 (27/11, relevo) | Restauración nativa en perfil sintético (F7). |
| DUO-AUD-0002 | P2 | Persistencia y recuperación - La copia restaurada puede diferir de la que el usuario confirmó | 2 | Por concretar | Corregida y validada | Identidad SHA-256 del archivo inspeccionado y copia staged. | backup.rs; Cargo.toml; Cargo.lock | backup::tests::confirma_el_contenido_exacto_aunque_los_recuentos_coincidan; rechaza_copias_truncadas_o_alteradas | cargo test 165/165 | - |
| DUO-AUD-0003 | P2 | Persistencia y recuperación - El diálogo afirma que las cuentas no cambian, pero restaura la selección y las rutas de cuentas | 2 | 0007 (F1) | Corregida y validada | Confirmación distingue credenciales externas de cuentas y rutas restauradas. | backups.ts; backups.test.ts; i18n/en.ts | src/lib/backups.test.ts | Vitest 298/298 | - |
| DUO-AUD-0004 | P1 | Persistencia y recuperación - Pérdida del seguimiento de una restauración interrumpida | 2 | Por concretar | Corregida y validada | Journal durable antes de renombrar, reconciliación y rollback. | backup.rs; db.rs | backup::tests::reinicio_entre_instalacion_y_apertura_reconcilia_o_revierte; aplica_la_copia_en_el_siguiente_arranque; wal_shm_y_diario_huerfanos_no_alteran_la_restauracion | cargo test 165/165 | Interrupción nativa real (F7). |
| DUO-AUD-0005 | P2 | Motor de agentes - Retirar un recuerdo durante su primera entrega pierde el aviso de retirada | 3 | Por concretar | Corregida y validada | memory_in_flight: si un turno en curso lleva el recuerdo, la eliminación conserva la retirada. | db/memory.rs; agents/shared_context.rs; commands.rs | db::memory::tests::retirar_durante_la_primera_entrega_conserva_el_aviso | cargo test 165/165 | - |
| DUO-AUD-0006 | P2 | Persistencia y recuperación - Una bifurcación con contexto personalizado pierde la selección histórica | 2 | Por concretar | Corregida y validada | Remapeo de la selección personalizada al bifurcar. | db/sessions.rs | db::sessions::tests::remapea_seleccion_personalizada_al_corte | cargo test 165/165 | - |
| DUO-AUD-0007 | P1 | Seguridad / QA / privacidad - El envío directo puede usar una cuenta distinta de la seleccionada en la interfaz | 1 | 0003 (F2), 0067/0073 (F3) | Corregida y validada | Identidad explícita de cuenta en envío, cola, catálogo, cuota, login y compactación. | store.ts; ipc.ts; commands.rs; agents/* | accountSelection.test.ts; agents::queue::target_tests (2); db::tests::seleccion_de_cuenta_corrupta_no_se_convierte_en_predeterminada | Vitest 298/298; cargo test 165/165 | Recorrido nativo A/B con perfiles sintéticos (F7). |
| DUO-AUD-0008 | P2 | Persistencia y recuperación - El cierre puede continuar aunque no se hayan guardado los adjuntos del borrador | 2 | Por concretar | Corregida y validada | Cola de escritura de adjuntos, retención y reintento; flush espera la última revisión. | store.ts; composerSelection.test.ts | composerSelection.test.ts (adjuntos pendientes) | Vitest 298/298 | - |
| DUO-AUD-0009 | P1 | Persistencia y recuperación - Un fallo al guardar el resultado elimina la única copia viva de la respuesta en Duovra | 2 | Por concretar | Corregida y validada | Resultado pendiente conservado, reintento SQL sin reejecutar, diario de emergencia ligado a la generación SQLite. | agents/mod.rs; db/pending_result.rs; db/queue.rs; store.ts; Messages.tsx | db::pending_result::tests (4); diagnostico_saneado_se_persiste_sin_valor_en_mensaje_y_cola | cargo test 165/165; Vitest 298/298 | Fallo simultáneo SQL+diario no garantizado (documentado). |
| DUO-AUD-0010 | P2 | Motor de agentes - La recuperación de un turno Codex completado no reconcilia el cursor de contexto | 3 | Por concretar | Corregida y validada | reconcile_queued avanza el cursor a la respuesta recuperada solo si la sesión registrada es el mismo hilo y cuenta; no confirma entregas no acreditadas. | agents/queue.rs | agents::sim_tests::la_recuperacion_de_un_turno_codex_completado_avanza_el_cursor_de_la_misma_sesion (App Server simulado que se cierra tras aceptar el turno; segunda vida con thread/read completado) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | El cierre de Duovra antes del cierre de la entrega se reproduce fijando el cursor previo al turno (el resto es ejecución real). |
| DUO-AUD-0011 | P2 | Persistencia y recuperación - El checkpoint de streaming no se ejecuta cada 1,5 segundos si dejan de llegar eventos | 2 | Por concretar | Corregida y validada | Checkpoint periódico 1,5 s, dirty flag y snapshots ordenados. | agents/mod.rs | agents::sim_tests::checkpoint_periodico_guarda_el_progreso_durante_el_silencio_del_proveedor (Studio real, CLI simulada que calla 6 s tras un delta no guardado) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Ninguna. |
| DUO-AUD-0012 | P2 | Persistencia y recuperación - Restaurar un objetivo completado permite tener dos objetivos activos | 2 | Por concretar | Corregida y validada | Unicidad de objetivo activo al restaurar. | db/memory.rs | db::memory::goal_tests::objetivo_unico_editable_y_completable | cargo test 165/165 | - |
| DUO-AUD-0013 | P1 | Motor de agentes - Un inicio de turno Codex sin respuesta se cierra como rechazo aunque pudo ser aceptado | 3 | Por concretar | Corregida y validada | request_outcome distingue Rejected/NotSent/Uncertain; si turn/started ya llegó el turno sigue; un resultado incierto queda «uncertain», sin reenvío (la cola queda en revisión). | agents/codex.rs; i18n/backend.ts | codex::tests::un_error_de_transporte_no_se_confunde_con_un_rechazo | cargo test 165/165 | Simulador App Server con respuesta tardía (F7). |
| DUO-AUD-0014 | P2 | Motor de agentes - El temporizador de una compactación Codex puede cerrar otra posterior | 3 | Por concretar | Corregida y validada | Generación por operación en temporizador, completado y fallo; el temporizador de A no modifica B (código de Codex revisado). | agents/codex.rs; agents/shared_context.rs; state/context.ts; state/store.ts | agents::sim_tests::el_temporizador_de_una_compactacion_codex_no_cierra_la_siguiente (App Server simulado; plazo de confirmación de 2 s en pruebas, 600 s en producción) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Ninguna. |
| DUO-AUD-0015 | P2 | Seguridad / QA / privacidad - Exportar con adjuntos puede sobrescribir archivos previos sin confirmación específica | 1 | 0058 (F2) | Corregida y validada | Carpeta exclusiva y create_new; rollback de adjuntos propios. | export.rs | export::tests::exportacion_con_adjuntos_no_sobrescribe_y_revierte_si_falla_documento (aserción de enlaces adaptada a la codificación de 0058) | cargo test 165/165 | Selector nativo (F7). |
| DUO-AUD-0017 | P2 | Motor de agentes - El lector de Claude puede procesar eventos después del cierre de su Run | 3 | Por concretar | Corregida y validada | El lector se aborta al vencer los 5 s y deja de procesar si el Run cerró; set_session ignora Runs cerrados. | agents/claude.rs; agents/mod.rs | agents::sim_tests::un_descendiente_que_retiene_stdout_no_procesa_eventos_tras_cerrar_el_run (descendiente desacoplado que conserva stdout y escribe a los 8 s) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Ninguna. |
| DUO-AUD-0018 | P2 | Motor de agentes - Un timeout al transferir un plan deja la decisión irreversible sin iniciar el nuevo turno | 3 | Por concretar | Corregida y validada | Si el agente no se detiene a tiempo, el plan vuelve a «interrupted» (accionable) sin iniciar turno. | agents/interact.rs; i18n/backend.ts | agents::sim_tests::un_plan_cuyo_agente_no_se_detiene_vuelve_a_ser_accionable_sin_iniciar_turno (plazo de traspaso de 3 s en pruebas, 20 s en producción) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Ninguna. |
| DUO-AUD-0019 | P2 | Motor de agentes - La reconstrucción de una sesión puede omitir el texto exacto del plan aprobado | 3 | Por concretar | Corregida y validada | plan_texts: la alternativa de sesión nueva siempre lleva el plan aprobado; la reanudación solo si no lo conoce. | agents/interact.rs; agents/mod.rs; agents/shared_context.rs | interact::tests::el_plan_viaja_solo_si_la_sesion_no_lo_conoce (ampliada) | cargo test 165/165 | - |
| DUO-AUD-0020 | P2 | Persistencia y recuperación - Importar Claude descarta mensajes normales que empiezan por un signo menor que | 2 | Por concretar | Corregida y validada | Filtro solo de envoltorios locales conocidos. | importer.rs | importer::tests::conserva_prompts_con_marcado_y_excluye_envoltorios_locales | cargo test 165/165 | - |
| DUO-AUD-0021 | P2 | Motor de agentes - Descartar una pregunta puede retirar su canal antes de que se guarde la decisión | 3 | Por concretar | Corregida y validada | dismiss_question serializado con approval_io; transición antes de retirar el canal; fallo de transporte → interrupted. | agents/interact.rs | agents::sim_tests::responder_y_descartar_a_la_vez_solo_resuelve_una_vez_la_pregunta (respuesta y descarte concurrentes; una única control_response) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Fallo de transporte con canal cerrado durante la respuesta: cubierto solo por revisión. |
| DUO-AUD-0022 | P2 | Persistencia y recuperación - La compactación activa no forma parte de las barreras de eliminación o restauración | 2 | Por concretar | Corregida y validada | La compactación activa forma parte de la reserva de mutación del espacio (reserve_workspace_mutation) y de kick_queue (código de Codex revisado). | agents/mod.rs; agents/queue.rs; commands.rs | agents::sim_tests::una_compactacion_activa_bloquea_la_reserva_del_espacio (compactación Codex simulada en curso) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Ninguna. |
| DUO-AUD-0023 | P2 | Motor de agentes - Claude pierde texto definitivo si recibió solamente parte de los eventos de streaming | 3 | Por concretar | Corregida y validada | El mensaje assistant definitivo sustituye el bloque transmitido cuyo parcial es prefijo y añade bloques sin content_block_start; sin duplicados. | agents/claude.rs | claude::tests::el_texto_definitivo_sustituye_al_parcial_y_recupera_bloques_sin_inicio (emparejamiento) | cargo test 165/165 | Fixture stream-json completo con Studio (no hay arnés de Studio en pruebas). |
| DUO-AUD-0024 | P2 | Motor de agentes - Una paginación repetida de model/list deja bloqueadas consultas de catálogo y captura de cola | 3 | Por concretar | Corregida y validada | Máximo 32 páginas, detección de cursor repetido/ciclo y deduplicación por id. | agents/codex.rs; i18n/backend.ts | codex::tests::la_paginacion_de_modelos_detecta_ciclos_y_tiene_limite | cargo test 165/165 | - |
| DUO-AUD-0025 | P3 | Motor de agentes - Claude presenta ausencia de información de comandos como incompatibilidad confirmada | 3 | Por concretar | Corregida y validada | parse_init conserva null si commands no es lista; capacidades quedan unknown. | agents/claude.rs | claude::tests::comandos_ausentes_no_se_presentan_como_incompatibles (parse_init → claude_capabilities) | cargo test 165/165 | - |
| DUO-AUD-0026 | P2 | Persistencia y recuperación - La comprobación de eliminación de worktree no reserva el espacio frente a nuevas ejecuciones | 2 | 0027/0034/0080 (F2) | Corregida y validada | Reserva por proyecto que sobrevive a las consultas Git; los envíos comprueban ensure_workspace_available. | agents/mod.rs; commands.rs | agents::sim_tests::la_reserva_del_espacio_excluye_envios_y_un_envio_activo_impide_reservar | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Ninguna. |
| DUO-AUD-0027 | P1 | Persistencia y recuperación - Reparar un worktree puede redirigir conversaciones a otro worktree del mismo repositorio | 2 | 0026/0034/0035/0080 (F2) | Corregida y validada | repair exige enlace .git, directorio administrativo del repositorio, backlink a la ruta original y rama registrada; ruta ajena rechazada. | worktrees.rs; db/worktrees.rs; commands.rs | worktrees::tests::ciclo_real_de_worktrees_con_git (rechaza otro worktree y el principal) | cargo test 165/165 (Git real en carpeta temporal) | - |
| DUO-AUD-0028 | P2 | Estabilidad funcional - Live Preview puede iniciar dos servidores y perder el control del primero | 4 | Por concretar | Corregida y validada | Reserva atómica del espacio antes de crear el proceso; una segunda solicitud se rechaza; la reserva fallida se libera solo si es la propia. | live_preview/server.rs | Estática | live_preview::server::tests::servidor_propio_reserva_revision_descendientes_y_parada ejecutada en Windows con cmd, ping y Job Object reales: 2/2 y suite 184/184 (28/11, output/qa/managed/preflight-20261128-105933-955-session.json) | Ninguna (proceso real en la prueba Rust). |
| DUO-AUD-0029 | P2 | Motor de agentes - Un evento de plan duplicado puede ocultar la tarjeta que realmente admite decisiones | 3 | Por concretar | Corregida y validada | Interacción idempotente por ejecución, elemento y contenido (no nativa); una revisión real sí crea versión. | db/interactions.rs | db::interactions::tests::versiones_de_plan_y_sustitucion (corregida: antes afirmaba el defecto) | cargo test 165/165 | - |
| DUO-AUD-0030 | P3 | Seguridad / QA / privacidad - La prueba de integración de steering acepta un historial no confirmado como éxito | 1 | 0047/0082 (F1), 0013 (F3) | Corregida y validada | Correlación de steering con mensaje padre y acuse accepted. | phase7-integration{,-helpers}.mjs | protocol-oracles.test.mjs; phase7-integration-helpers.test.mjs | node --test 4/4 y 7/7 | Integración nativa aislada (bloqueada por recursos). |
| DUO-AUD-0031 | P3 | Estabilidad funcional - Actualizaciones simultáneas de cuota Claude pueden perder instantáneas de otra cuenta | 4 | Por concretar | Corregida y validada | merge_setting_entry: lectura y escritura bajo un único bloqueo y orden por receivedAt. | db.rs; agents/claude.rs | db::tests::cuotas_de_cuentas_distintas_no_se_pisan_y_una_antigua_no_sustituye | cargo test 168/168 | - |
| DUO-AUD-0032 | P3 | Estabilidad funcional - Una lectura atrasada del historial puede devolver una interacción resuelta al estado pendiente en la interfaz | 4 | Por concretar | Corregida y validada | Interacciones recibidas por evento durante una lectura no se sustituyen por la instantánea. | state/store.ts | queueEvents.test.ts (lectura atrasada) | Vitest 5/5 | - |
| DUO-AUD-0033 | P2 | Seguridad / QA / privacidad - Una notificación de Windows puede contener texto del primer prompt pese a la garantía de privacidad | 1 | 0039 (F2); tap nativo (F7) | Corregida y validada | Avisos fijos ES/EN sin títulos ni prompts. | notify.rs; nativeNotices.ts; store.ts | notify::tests (4) | cargo test 165/165 | Tap de notificación Windows (F7). |
| DUO-AUD-0034 | P2 | Persistencia y recuperación - Creación Git exitosa seguida de fallo SQLite deja un worktree sin registrar | 2 | Por concretar | Corregida y validada | Éxito Git + fallo SQLite: error explícito que conserva carpeta y rama y orienta a Importar worktree. | commands.rs | agents::sim_tests::un_fallo_sqlite_tras_crear_el_worktree_conserva_carpeta_y_rama_y_se_puede_importar (Git real; fallo SQLite inyectado con TEMP TRIGGER; recuperación con Importar) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Ninguna. |
| DUO-AUD-0035 | P3 | Persistencia y recuperación - Reactivar una ruta conserva el origen de un worktree anterior | 2 | Por concretar | Corregida y validada | Reactivar una ruta actualiza managed y base_ref; comparación de rutas normalizada. | db/worktrees.rs | db::worktrees::tests::conversaciones_por_espacio_y_retirada_sin_perder_historial (ampliada) | cargo test 165/165 | - |
| DUO-AUD-0036 | P2 | Estabilidad funcional - Preparar integración puede insertar el borrador en otra conversación | 4 | Por concretar | Corregida y validada | Destino fijado tras cada espera; se cancela si cambió la conversación y nunca se inyecta fuera del worktree. | worktrees/worktreeActions.ts; i18n/en.ts | worktrees/prepareIntegration.test.ts (3) | Vitest 3/3 | - |
| DUO-AUD-0037 | P3 | Interfaz y accesibilidad - El explorador conserva una lista obsoleta durante la actualización y no anuncia la carga | 6 | Por concretar | Corregida y validada | Lista anterior marcada aria-busy/data-stale y anuncio «Actualizando carpeta…» en la raíz. | panel/WorkspaceViews.tsx; styles/panel.css; i18n/en.ts | Recorrido nativo: lista con data-stale atenuada (opacity 0,62) en WebView2 | Recinto nativo `native-smoke-passed` 7/7 en WebView2 158.0.4370.45 vía puente CDP de QA (Build `preflight-20261128-132234-389` acreditado; Run `output/qa/native-isolated/preflight-20261128-132434-737-session.json`; Job Object 27 procesos, 0 activos; captura `…-settings.png`) | El anuncio «Actualizando carpeta…» con una promesa diferida solo está cubierto por revisión. |
| DUO-AUD-0038 | P2 | Estabilidad funcional - La parada de Live Preview devuelve éxito aunque taskkill falle | 4 | Por concretar | Corregida y validada | stop termina el Job Object del servidor y devuelve error si falla; taskkill (respaldo) comprueba el código de salida. | live_preview/server.rs; i18n/backend.ts | live_preview::server::tests::un_fallo_al_terminar_el_grupo_se_devuelve_como_error_y_el_servidor_sigue_controlado (TerminateJobObject rechazado por un handle sin JOB_OBJECT_TERMINATE) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Ninguna. |
| DUO-AUD-0039 | P2 | Persistencia y recuperación - El cierre nativo de ventana omite el vaciado de borradores | 2 | Por concretar | Corregida y validada | Intercepción del cierre nativo, espera de flush y rechazo en error. | App.tsx; windowClose.ts; WindowControls.tsx; capabilities/default.json | windowClose.test.ts | Vitest 298/298 | Cierre nativo real (F7). |
| DUO-AUD-0040 | P2 | Estabilidad funcional - La comprobación automática de actualizaciones puede preceder a la hidratación de la preferencia | 4 | Por concretar | Corregida y validada | Comprobación automática solo con ajustes hidratados sin bootError; revalidación al ejecutar. | distribution/Distribution.tsx | distribution/autoCheck.test.ts (2) | Vitest 2/2 | Temporizador montado (sin jsdom). |
| DUO-AUD-0041 | P2 | Estabilidad funcional - Eliminar un espacio deja su servidor de Live Preview activo y sin acceso desde Workbench | 4 | Por concretar | Corregida y validada | Eliminar un proyecto o retirar un worktree con su servidor de Live Preview en marcha se rechaza con un mensaje claro; nunca se detiene sin decisión del usuario. | commands.rs; live_preview/server.rs; i18n/backend.ts | Estática | live_preview::server::tests::servidor_propio_reserva_revision_descendientes_y_parada ejecutada en Windows con cmd, ping y Job Object reales: 2/2 y suite 184/184 (28/11, output/qa/managed/preflight-20261128-105933-955-session.json) | Ninguna (proceso real en la prueba Rust). |
| DUO-AUD-0042 | P3 | Estabilidad funcional - Activity Center acepta respuestas antiguas de colas e insights dentro del mismo montaje | 4 | Por concretar | Corregida y validada | ResponseOrder monótono para queue_overview e insights por messageId. | ActivityCenter.tsx; lib/requestEpoch.ts | requestEpoch.test.ts (ResponseOrder) | Vitest 4/4; tsc 0 | - |
| DUO-AUD-0043 | P3 | Interfaz y accesibilidad - Controles segmentados con semántica de radio sin navegación de teclado ni nombre de grupo | 6 | Por concretar | Corregida y validada | Patrón radio: tabindex itinerante, flechas/Inicio/Fin seleccionan, nombre de grupo por Field (aria-labelledby) o label propio. | ui/Controls.tsx; AgentCapabilities.tsx; UsageDashboard.tsx; i18n/en.ts | src/components/ui/segmented.test.ts (3) + recorrido nativo: 6 grupos de radio con nombre accesible y un único punto de tabulación; flechas cambian selección y foco | Recinto nativo `native-smoke-passed` 7/7 en WebView2 158.0.4370.45 vía puente CDP de QA (Build `preflight-20261128-132234-389` acreditado; Run `output/qa/native-isolated/preflight-20261128-132434-737-session.json`; Job Object 27 procesos, 0 activos; captura `…-settings.png`) | Ninguna. |
| DUO-AUD-0044 | P3 | Rendimiento - El empaquetado conserva directorios de preparación completos tras éxito o fallo | 5 | Por concretar | Corregida y validada | El staging propio se elimina al salir (éxito o error); DUOVRA_KEEP_STAGE=1 lo conserva ante fallo para diagnóstico. | scripts/release/build-windows.mjs | Empaquetado real, fallido y correcto | 0 directorios release-stage-* tras ambos (28/11) | - |
| DUO-AUD-0045 | P3 | Estabilidad funcional - La salida del servidor Live Preview deja de actualizarse al saturar el búfer circular | 4 | Por concretar | Corregida y validada | Revisión monótona de salida (revision) en backend y resumen; el panel consulta y desplaza por revisión. | live_preview/server.rs; live_preview/mod.rs; lib/livePreview.ts; PreviewTools.tsx | Estática | live_preview::server::tests::servidor_propio_reserva_revision_descendientes_y_parada ejecutada en Windows con cmd, ping y Job Object reales: 2/2 y suite 184/184 (28/11, output/qa/managed/preflight-20261128-105933-955-session.json) | Ninguna (proceso real en la prueba Rust). |
| DUO-AUD-0046 | P3 | Estabilidad funcional - Confirmaciones concurrentes de inicio de servidor sustituyen una solicitud sin resolverla | 4 | Por concretar | Corregida y validada | Guard de inicio por espacio en ServerPane y gestor de diálogos que resuelve como cancelada la solicitud sustituida. | PreviewTools.tsx; ui/Dialog.tsx | ui/dialogQueue.test.ts | Vitest 300/300 | - |
| DUO-AUD-0047 | P2 | Seguridad / QA / privacidad - QA de microanimaciones modifica la instancia antes de comprobar su aislamiento | 1 | 0082 (F1); QA nativo (F7) | Corregida y validada | Lanzador y feature nativos dedicados, identidad/nonce/PID, prueba previa a ventana, SQLite y perfiles sintéticos, fixtures stdio, guardia por IPC y rechazo sin fallback; se conservan guardias de 35 scripts históricos. | scripts/qa/native-isolated/*; scripts/qa/native-qa-blocked.mjs; scripts/qa/visual-stage-c/*; src-tauri/{Cargo.toml,src/qa_isolation.rs,src/lib.rs,src/detect.rs,src/util.rs,src/distribution.rs,src/commands.rs,src/agents/queue.rs} | scripts/qa/native-isolated/{launch.mjs,bridge.mjs,bridge.test.mjs,contract.mjs,provider-oracle.mjs}; qa_isolation::tests::el_puente_cdp_solo_admite_la_lista_cerrada; contract.test.mjs (política de hilo, arranque en frío) | Recinto nativo `native-smoke-passed` 7/7 en WebView2 158.0.4370.45 vía puente CDP de QA (Build `preflight-20261128-132234-389` acreditado; Run `output/qa/native-isolated/preflight-20261128-132434-737-session.json`; Job Object 27 procesos, 0 activos; captura `…-settings.png`) | Las 35 rutas QA históricas siguen bloqueadas preventivamente (no migradas al lanzador): no es un defecto de producto. |
| DUO-AUD-0048 | P3 | Estabilidad funcional - El visor conserva contenido obsoleto si una modificación mantiene tamaño y fecha | 4 | Por concretar | Corregida y validada | La revisión incluye un resumen del contenido leído (≤ 1 MiB). | workspace.rs | workspace::tests::directorios_archivos_y_limites (mismo tamaño y fecha, contenido distinto) | cargo test 168/168 | - |
| DUO-AUD-0049 | P3 | Interfaz y accesibilidad - El menú de proyectos puede dejar acciones fuera de la ventana sin scroll | 6 | Por concretar | Corregida y validada | Popover limitado a 100vh-16px con desplazamiento interno vertical; el foco por teclado desplaza la opción a la vista. | styles/controls.css | Recorrido nativo: max-height = 100vh − 16 px y overflow-y auto calculados en WebView2 | Recinto nativo `native-smoke-passed` 7/7 en WebView2 158.0.4370.45 vía puente CDP de QA (Build `preflight-20261128-132234-389` acreditado; Run `output/qa/native-isolated/preflight-20261128-132434-737-session.json`; Job Object 27 procesos, 0 activos; captura `…-settings.png`) | Fixture de 20/30/60 proyectos a 760×520 no ejecutado (el recinto no permite crear proyectos). |
| DUO-AUD-0050 | P3 | Rendimiento - Las WebViews desacopladas permiten superar el máximo documentado de tres | 5 | Por concretar | Corregida y validada (simulación de la decisión) | Si solo quedan vistas desacopladas, no se crea otra: error explicativo; nunca se expulsa una ventana visible. | live_preview/mod.rs; i18n/backend.ts | live_preview::tests::el_limite_de_vistas_nunca_expulsa_ventanas_desacopladas (decisión `evictions`, la misma que usa `create`) | Rust 204/204 (output/qa/managed/preflight-20261128-163326-631-session.json) | Complementaria, no bloqueante: cuatro vistas reales con WebView2 (el recinto aislado no admite servidores ni vistas de Live Preview). |
| DUO-AUD-0051 | P2 | Estabilidad funcional - Un servidor descendiente puede quedar sin control al terminar el shell principal | 4 | Por concretar | Corregida y validada | Job Object por servidor: Detener termina el árbol completo; el servidor sigue «en ejecución» mientras queden descendientes vivos. Sin job no se inicia. | live_preview/server.rs | Estática | live_preview::server::tests::servidor_propio_reserva_revision_descendientes_y_parada ejecutada en Windows con cmd, ping y Job Object reales: 2/2 y suite 184/184 (28/11, output/qa/managed/preflight-20261128-105933-955-session.json) | Ninguna (proceso real en la prueba Rust). |
| DUO-AUD-0052 | P2 | Persistencia y recuperación - La acción de proyecto «Nueva conversación» hereda el worktree activo | 2 | Por concretar | Corregida y validada | Acciones de proyecto pasan raíz explícita. | ProjectsView.tsx; Sidebar.tsx | Recorrido DOM «Nueva conversación del proyecto con un worktree activo (0052)» (visual-stage-c/audit-session.mjs) | audit-finished 17/17 (output/qa/visual-stage-c/run-20261128-181428-232): desde w1/c4, create_conversation con worktreeId null y conversación activa en la raíz; captura project-new-conversation-root.png | - |
| DUO-AUD-0053 | P3 | Interfaz y accesibilidad - Textos propios de la interfaz permanecen en español con el idioma inglés | 6 | Por concretar | Corregida y validada | tr() en los textos citados (ProjectsView, VisualViewer, ExpandedVisual, WidgetViewer, WidgetData, UpdateScreen, WorkspaceViews, diff.ts, BackgroundControls, ErrorBoundary, widgetText, Composer, QueueTray, Distribution) y claves EN. | citados; i18n/en.ts; i18n.test.ts | i18n.test.ts: nombres accesibles/títulos literales sin traducir | Vitest i18n en verde (claves, parámetros, huérfanas y atributos) | Texto JSX libre fuera de atributos sigue sin comprobación automática. |
| DUO-AUD-0054 | P3 | Estabilidad funcional - El parser de diff confunde contenido añadido/eliminado con cabeceras | 4 | Por concretar | Corregida y validada | Parser con estado de hunk: consume los recuentos de la cabecera; +++/--- de contenido no son cabeceras. | lib/diff.ts | diff.test.ts (3 nuevos) | Vitest 7/7 | - |
| DUO-AUD-0055 | P2 | Motor de agentes - Una imagen de Claude puede figurar como adjunta sin llegar al agente | 3 | Por concretar | Corregida y validada | Imágenes preparadas antes de iniciar Claude: archivo regular, tamaño previo, lectura acotada; fallo explícito y turno no enviado. | agents/claude.rs; i18n/backend.ts | claude::tests::una_imagen_que_no_se_puede_preparar_produce_un_error_explicito | cargo test 165/165 | - |
| DUO-AUD-0056 | P2 | Seguridad / QA / privacidad - El importador permite seleccionar resultados obsoletos de otra consulta o cuenta | 1 | 0007 (F1), 0016 (hipótesis), 0057 (F2) | Corregida y validada | Épocas de consulta y preview, reinicio de selección. | SessionDialogs.tsx; requestEpoch.ts | requestEpoch.test.ts | Vitest 298/298; tsc 0 (se eliminó un import sin uso) | - |
| DUO-AUD-0057 | P3 | Persistencia y recuperación - Importar más de 50 sesiones omite las restantes sin resultado | 2 | Por concretar | Corregida y validada | Límite visible 50; backend devuelve fallo para toda omisión. | importer.rs; SessionDialogs.tsx Reparto extraído a `import_batch` (sin cambio de comportamiento). | importer::tests::lote_de_51_sesiones_informa_la_omitida | cargo test 185/185 (28/11, preflight-20261128-111644-698) | Ninguna. |
| DUO-AUD-0058 | P3 | Persistencia y recuperación - Enlaces exportados a adjuntos con porcentajes literales apuntan a otro nombre | 2 | Por concretar | Corregida y validada | Codificación UTF-8 por segmento de URL. | export.rs | export::tests::enlaces_relativos_conservan_porcentajes_y_unicode | cargo test 165/165 | - |
| DUO-AUD-0059 | P3 | Seguridad / QA / privacidad - Estado de autenticación atrasado puede etiquetar la cuenta recién seleccionada | 1 | 0007 (F1), 0089 (regresión de F1) | Corregida y validada | Autenticación, catálogo, capacidades y cuota correlacionados. | SettingsView.tsx; requestEpoch.ts; ipc.ts; store.ts; commands.rs | requestEpoch.test.ts; accountSelection.test.ts (se corrigió un tipo en la prueba) | Vitest 298/298; tsc 0 | - |
| DUO-AUD-0060 | P3 | Estabilidad funcional - Un fallo al limpiar la captura bloquea indefinidamente el reintento de un reporte rechazado | 4 | Por concretar | Corregida y validada en producción (29/11) | releaseClaim libera la reserva aunque falle el borrado de la captura (clave determinista por ID). | services/bug-reports/worker.ts | report.test.ts (rechazo 422 + fallo R2 + reintento) | Vitest 7/7; producción 29/11: versión `97f86d14` al 100 % | Contraste local 28/11 noche: `output/qa/reports-0060/check.mjs` (base 502→409, 1.0.12 502→201, SQLite real). Producción: 405/400/415, reporte sintético 201 (#7) y reenvío 200 con el mismo número; incidencia sintética cerrada. Rollback `aa52f627…` disponible, no usado. `output/qa/reports-0060/production-20261129.json`. |
| DUO-AUD-0061 | P3 | Estabilidad funcional - Las estadísticas diarias asignan turnos históricos al día incorrecto al cambiar el horario | 4 | Por concretar | Corregida y validada | Intervalos UTC de 15 min agrupados en hora/día/semana/mes locales por instante; inicio del periodo en hora local; sin Math.min(...filas). | lib/stats.ts; src-tauri/src/db/insights.rs | stats.test.ts (primavera, otoño, hora repetida, 150 000 filas); db::insights::tests::migracion_preserva_historial_y_proyeccion_no_duplica_identidades (cubeta 900 000 ms y acotación de 60 000 ms) | Vitest 6/6; cargo test 185/185 (28/11, preflight-20261128-111644-698) | Ninguna. |
| DUO-AUD-0062 | P3 | Estabilidad funcional - El parser de estado Git deforma nombres renombrados y en conflicto | 4 | Por concretar | Corregida y validada | parse_status por tipo de registro: 1, 2 (con ruta previa consumida) y u; rutas con espacios. | worktrees.rs | worktrees::tests::estado_git_con_renombrados_y_conflictos_con_espacios | cargo test 168/168 | - |
| DUO-AUD-0063 | P3 | Rendimiento - El límite de salida del wrapper Git puede bloquear una consulta hasta su timeout | 5 | Por concretar | Corregida y validada | Lectura con límite+1; si un canal lo supera, Git se detiene en el acto y se devuelve error; errores de lectura propagados. | worktrees.rs; i18n/backend.ts | worktrees::tests::una_salida_de_git_que_supera_el_limite_falla_sin_esperar_al_timeout (blob real de 4 MiB + 64 KiB) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Ninguna. |
| DUO-AUD-0064 | P3 | Estabilidad funcional - El tamaño del worktree puede mostrarse como completo tras omitir archivos inaccesibles | 4 | Por concretar | Corregida y validada | Cálculo parcial también por errores de lectura; raíz ausente es error. | worktrees.rs; i18n/backend.ts | worktrees::tests::tamano_de_una_raiz_ausente_no_se_presenta_como_completo | cargo test 168/168 | Carpeta sin permisos (no se modifican ACL). |
| DUO-AUD-0065 | P2 | Interfaz y accesibilidad - La paleta de comandos puede lanzar TypeError al buscar títulos Unicode | 6 | Por concretar | Corregida y validada | Minúsculas alineadas por carácter (lowerAligned) para texto y consulta; isBoundary tolera fin de texto. | src/lib/fuzzy.ts | src/lib/fuzzy.test.ts (5) | Vitest 5/5; suite completa en verde | Paleta montada en WebView2 (F7, opcional). |
| DUO-AUD-0066 | P2 | Seguridad / QA / privacidad - Revisión Codex marca permisos nuevos como aplicados sin transmitirlos | 1 | 0007 (F1), 0013/0067 (F3) | Corregida y validada | Review no acredita políticas no transmitidas; permisos congelados al aceptar. | agents/{codex,mod,queue,interact}.rs | review_nunca_acredita_una_politica_no_transmitida; permisos_validos_solo_para_su_proveedor | cargo test 165/165 | Protocolo integrado simulado (F7). |
| DUO-AUD-0067 | P3 | Motor de agentes - Informe de capacidades antiguo puede contaminar una entrada de catálogo más nueva | 3 | 0007/0066 (F1) | Corregida y validada | El informe solo se guarda en su misma generación; el frontend descarta un informe anterior a la generación anunciada durante la carga. | agents/capabilities.rs; state/store.ts | state/capabilityGeneration.test.ts | Vitest 300/300; cargo test 168/168 | - |
| DUO-AUD-0068 | P3 | Persistencia y recuperación - La eliminación de proyectos conserva historiales y estados huérfanos en Zustand | 2 | Por concretar | Corregida y validada | Purga del estado de proyectos eliminados; eventos de conversaciones inexistentes se descartan. | state/store.ts | queueEvents.test.ts (adaptada y nuevo caso de descarte) | Vitest 298/298 | - |
| DUO-AUD-0069 | P2 | Estabilidad funcional - Envío de comandos y cambios de plan borra texto escrito mientras espera la confirmación | 4 | Por concretar | Corregida y validada | draftStillIs: comando y cambios de plan solo vacían el borrador si sigue siendo el enviado. | Composer.tsx; state/store.ts | composerSelection.test.ts (draftStillIs) | Vitest 9/9 | Recorrido DOM (sin jsdom). |
| DUO-AUD-0070 | P3 | Motor de agentes - Normalizar preguntas y opciones modifica las claves y respuestas del protocolo | 3 | Por concretar | Corregida y validada | Claves y valores nativos literales (key/value) separados de la presentación; ambigüedades rechazadas; compatibilidad con interacciones históricas. | agents/interact.rs; i18n/backend.ts | interact::tests::la_respuesta_conserva_claves_y_valores_nativos_literales | cargo test 165/165 | - |
| DUO-AUD-0071 | P3 | Validación integral - La regresión portable espera una pausa que el contrato vigente prohíbe crear | 7 | 0047/0082 (F1) | Corregida y validada | La aserción espera cola vacía y sin pausa tras cancelación directa (contrato 1.0.9). | scripts/qa/execution-queue-webview.mjs | Paso nativo «0071: cancelación directa sin cola no deja pausa» (aserción corregida ejecutada en el recinto) | native-smoke-passed 9/9 (output/qa/native-isolated/preflight-20261128-171923-078-session.json): estado cancelled, pausa null, 0 encargos, turn/interrupt recibido | - |
| DUO-AUD-0072 | P2 | Motor de agentes - La compactación automática pierde parte del reenvío de memoria configurado | 3 | Por concretar | Corregida y validada | DeliveryTrack.compacted: tras compactar con reenvío activo, lo entregado en ese turno no se registra como conocido. | agents/shared_context.rs | agents::sim_tests::una_compactacion_automatica_en_el_turno_deja_pendiente_lo_entregado_antes (con conversación de control sin compactación) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Ninguna. |
| DUO-AUD-0073 | P3 | Motor de agentes - Catálogo del editor de cola corresponde a cuenta activa y no al destino seleccionado | 3 | 0007 (F1), 0067 (F3) | Corregida y validada | useTargetCatalog consulta agent_models con la cuenta de destino elegida; respuesta de otra combinación descartada. | hooks/useAgentCatalog.ts; composer/QueueTray.tsx | Recorrido DOM «Editor de cola: catálogo de la cuenta de destino y respuesta tardía descartada (0073)» | audit-finished 17/17 (output/qa/visual-stage-c/run-20261128-181428-232): agent_models consultado con qa-codex-b; la respuesta retenida de la cuenta A no sustituye el catálogo de B; captura queue-editor-account-b.png | - |
| DUO-AUD-0074 | P2 | Estabilidad funcional - QueueEditor descarta ediciones posteriores al inicio del guardado | 4 | Por concretar | Corregida y validada | Revisión local de la edición: si cambia durante el guardado, el editor no se cierra y avisa. | composer/QueueTray.tsx; i18n/en.ts | Recorrido DOM «Editor de cola: edición durante el guardado (0074)» | audit-finished 17/17 (output/qa/visual-stage-c/run-20261128-181428-232): editor abierto con la v2, guardada la v1, aviso mostrado y segundo guardado con la v2; captura queue-editor-saving-edit.png | - |
| DUO-AUD-0075 | P3 | Persistencia y recuperación - Lectura antigua de recuerdos sustituye modificaciones posteriores en interfaz | 2 | Por concretar | Corregida y validada | Coalescencia de lecturas e invalidación por escritura confirmada. | state/context.ts | Vitest (pruebas de contexto) | Vitest 298/298 | - |
| DUO-AUD-0076 | P3 | Rendimiento - Caché de atlas ASCII conserva indefinidamente configuraciones de escala | 5 | Por concretar | Corregida y validada | Caché LRU de 8 atlas; retirar solo suelta la referencia. | lib/field/host.ts | lib/field/atlasCache.test.ts (2) | Vitest 298/298 | Medición de memoria GPU/RAM real (F5). |
| DUO-AUD-0077 | P3 | Interfaz y accesibilidad - Zoom asíncrono omite el último ajuste o queda confirmado fuera de orden | 6 | Por concretar | Corregida y validada | createZoomController: zoom aplicado y solicitado separados, peticiones serializadas y coalescidas, fallo conserva el aplicado. | hooks/usePreferences.ts | src/hooks/zoomController.test.ts (4) | Vitest 4/4 | Zoom nativo WebView2 (F7). |
| DUO-AUD-0078 | P3 | Estabilidad funcional - Conteo de archivos consultados confunde conjuntos de rutas con archivos distintos | 4 | Por concretar | Corregida y validada | Cada ruta leída cuenta una vez; sin ruta, la operación cuenta como un archivo. | lib/turnActivity.ts | turnActivity.test.ts (multiacción, inversión, solapamiento) | Vitest 8/8 | - |
| DUO-AUD-0079 | P3 | Rendimiento - Salida incremental de comandos sin cota en el estado frontend | 5 | Por concretar | Corregida y validada | capLiveOutput (200 000 → 150 000, sin partir pares sustitutos) en store y cola RAF; el texto de respuesta no se acota. | lib/liveOutput.ts; state/store.ts; lib/events.ts | liveOutput.test.ts (4) | Vitest 4/4 | Medición de memoria con salida larga real (F5/F7). |
| DUO-AUD-0080 | P2 | Persistencia y recuperación - Retirada combinada puede eliminar la carpeta y devolver error dejando el registro activo | 2 | Por concretar | Corregida y validada | Comprobación de rama antes de mutar, resultado parcial explícito (directoryRemoved/branchRemoved/warning) y retiro coherente. | commands.rs; ipc.ts; WorktreeDialogs.tsx | agents::sim_tests::retirar_con_una_rama_que_dejo_de_ser_borrable_no_modifica_nada (Git real: commit sin integrar tras la comprobación; retirada parcial) | Rust 198/198 con artefacto acreditado (`rust-compile` preflight-20261128-122324-608 → `rust-run` preflight-20261128-122418-062; Job Object 389 procesos, 0 activos; sin TEMP residual) | Cambio de rama exactamente entre removal_check y delete_branch: no reproducible sin inyección en Git. |
| DUO-AUD-0081 | P3 | Validación integral - QA de insights exige un selector de turno retirado de Workbench | 7 | 0047 (F1) | Corregida y validada | Sin selector «Turno»: se verifica el último turno y la omisión de la vista de Codex se informa explícitamente. | scripts/qa/agent-insights-webview.mjs | Paso nativo «0081: Workbench sin selector de turno» (conversación creada y enviada desde la interfaz) | native-smoke-passed 9/9 (output/qa/native-isolated/preflight-20261128-171923-078-session.json): Actividad «Completado», 0 selectores de turno; captura -workbench.png | - |
| DUO-AUD-0082 | P3 | Seguridad / QA / privacidad - La sonda QA de control Codex marca éxito sin exigir rechazo ni estado final | 1 | 0047/0030 (F1) | Corregida y validada | Oráculos verifican rechazo RPC, correlación y estados terminales. | protocol-oracles.mjs; control-codex-protocol.mjs; planning-claude-protocol.mjs | protocol-oracles.test.mjs | node --test 4/4 | Protocolos completos bajo aislamiento acreditado. |
| DUO-AUD-0083 | P2 | Seguridad / QA / privacidad - Redacción incompleta de valores de credenciales en diagnósticos de proveedores | 1 | 0009 (F2), 0066 (F1) | Corregida y validada | Redacción previa a persistencia/eventos, incluidos compactación, catálogo, IPC y avisos. | agents/*; commands.rs | diagnosticos_redactan_valores_contextuales_y_multilinea; diagnostico_saneado_se_persiste_sin_valor_en_mensaje_y_cola; compactacion_sanea_error_antes_del_registro_y_evento; diagnostico_conserva_el_original_sin_credenciales | cargo test 165/165 | Formatos de secreto sin contexto no garantizados (documentado). |
| DUO-AUD-0084 | P2 | Seguridad / QA / privacidad - El registro de seguridad y observación CDP puede fallar sin que se rechace la vista | 1 | 0028/0038/0041/0051 (F4), 0085 (F5) | Corregida y validada | Registro de seguridad confirmado antes de navegar; falla cerrado. | live_preview/{cdp,mod}.rs | live_preview::cdp::tests::only_confirmed_registration_succeeds | cargo test 165/165 | WebView2 con inyección de fallos (F7). |
| DUO-AUD-0085 | P3 | Rendimiento - El inspector retiene referencias remotas de CDP al navegar entre elementos | 5 | 0084 (F1) | Corregida y validada (simulador CDP) | select_relative libera todas las referencias remotas creadas, también en error. | live_preview/mod.rs | live_preview::tests::navegar_por_el_inspector_libera_todas_las_referencias_remotas (éxito y cuatro caminos de error) | Rust 204/204 (output/qa/managed/preflight-20261128-163326-631-session.json) | Complementaria, no bloqueante: contabilidad de objetos remotos en WebView2 real. |
| DUO-AUD-0086 | P3 | Interfaz y accesibilidad - El estilo del contador de Activity Center se aplica también al contador de operaciones del turno | 6 | Por concretar | Corregida y validada | Contador del turno con clase propia .turn-op-count; .activity-count reservado a la insignia. | TurnActivity.tsx; conversation.css | Recorrido nativo: .turn-op-count sin fondo de insignia; .activity-count conserva el suyo (estilos calculados) | Recinto nativo `native-smoke-passed` 7/7 en WebView2 158.0.4370.45 vía puente CDP de QA (Build `preflight-20261128-132234-389` acreditado; Run `output/qa/native-isolated/preflight-20261128-132434-737-session.json`; Job Object 27 procesos, 0 activos; captura `…-settings.png`) | Ninguna. |
| DUO-AUD-0087 | P2 | Seguridad / QA / privacidad - El HTML del inspector puede adjuntar valores de campos pese al saneamiento anunciado | 1 | 0084 (F1); WebView2 (F7) | Corregida y validada | Saneamiento estructural del DOM y barrera parse5; imagen solo por acción explícita. | inspector.js; livePreview{,Sanitize}.ts; PreviewTools.tsx | inspector.test.mjs (1); livePreview.test.ts | node --test 1/1; Vitest 298/298 | WebView2; texto libre/píxeles no anonimizados (documentado). |
| DUO-AUD-0088 | P3 | Rendimiento - Cálculo síncrono LCS de diffs cercanos al límite | 5 | Por concretar | Corregida y validada | Líneas internadas como enteros, prefijo común sin tabla y caché LRU de 24 resultados; resultado idéntico al de v1.0.11. | lib/diff.ts | lib/diffEquivalence.test.ts (80 fixtures aleatorios + casos límite) | Vitest 298/298; micro-benchmark de componente en output/qa/stability-perf/diff-0088-bench-20261127.json (mediana 1.900 líneas: 327 → 45 ms en el mismo proceso, con carga concurrente) | Traza del renderer sin carga concurrente. |

## Hipótesis separada

DUO-AUD-0016: importación nativa diferida. Pendiente de confirmar; F2 responsable con dependencia F1. No cuenta en las 87.

## Fase 1: resultado de la ejecución

12 asignadas: 11 con cambios pendientes de validación integral y 1 bloqueada (0047). 75 pendientes de otras fases. 0/87 certificadas como corregidas y validadas.

Pruebas ejecutadas: arnes web 13/13 grupos Node; recursos 13/13 PowerShell; contratos QA 4/4 Node; helpers integracion 7/7 Node; inspector DOM 1/1 Node. Guardia nativa historica 2/2 Node. Total 40 comprobaciones/grupos, todos satisfactorios. No son pruebas integradas ni de proveedores. git diff --check exit 0 (avisos de normalizacion LF/CRLF). node --check de launch.mjs, planning-claude-protocol.mjs, control-codex-protocol.mjs y phase7-integration.mjs: 4/4, exit 0. Ultima repeticion de 13 grupos del arnes, exit 0. No equivale a typecheck.

Bloqueos: RAM observada 989 MiB y despues 918 MiB, por debajo de Light (1024 MiB), anterior paginacion 25809 Pages/sec. Ultima muestra: 1201 MiB, 4539 Pages/sec y 81 % de compromiso; no se inicia Vite, Chromium ni Tauri. TypeScript, Vitest y cargo pendientes; rustc no encontrado en PATH durante la comprobacion del worker. No se instalan dependencias ni duplican targets. No se modifican umbrales.

Limites: bloqueo preventivo de las rutas QA historicas, sin excepcion; alternativa web exclusivamente mock y aun no ejecutada en navegador. No se ha acreditado un entorno nativo independiente. Las pruebas de red y limpieza en navegador quedan pendientes. Redaccion de diagnosticos no garantiza secretos sin contexto. No se examina historial previo. El inspector no anonimiza texto libre o pixeles; la captura explicita puede contener datos visibles.

Cambios adicionales: el error de compactacion sin saneamiento se trata como ampliacion de 0083; la correccion del tag anotado, control de perfil light, fixture de cola, comprobacion de origen y cierre se tratan como ampliacion de 0047. No se asigna nuevo ID separado a la misma causa.

Version de paquete, identidad de distribucion, claves y actualizador permanecen como en la base publicada hasta F7. F2 no iniciada. Antes de F2: revisar cambios F1, ejecutar TS/Vitest/Rust en entorno seguro y confirmar estrategia de QA nativa. No declarar la fase cerrada mientras persista el bloqueo.

## Archivos de esta ejecucion

61 modificados y 24 nuevos sin seguimiento; ninguno confirmado en Git.

- Modificado: `docs/live-preview.md`
- Modificado: `scripts/qa/activity-webview.mjs`
- Modificado: `scripts/qa/agent-capabilities-webview.mjs`
- Modificado: `scripts/qa/background-webview.mjs`
- Modificado: `scripts/qa/beta2-webview.mjs`
- Modificado: `scripts/qa/composer-motion.mjs`
- Modificado: `scripts/qa/context-engine-webview.mjs`
- Modificado: `scripts/qa/context-settings-webview.mjs`
- Modificado: `scripts/qa/control-claude-protocol.mjs`
- Modificado: `scripts/qa/control-codex-protocol.mjs`
- Modificado: `scripts/qa/control-webview.mjs`
- Modificado: `scripts/qa/execution-queue-steer-real.mjs`
- Modificado: `scripts/qa/execution-queue-webview.mjs`
- Modificado: `scripts/qa/instructions-claude-protocol.mjs`
- Modificado: `scripts/qa/instructions-codex-protocol.mjs`
- Modificado: `scripts/qa/mascot-states.mjs`
- Modificado: `scripts/qa/notification-tap.mjs`
- Modificado: `scripts/qa/pattern-review.mjs`
- Modificado: `scripts/qa/pattern-webview.mjs`
- Modificado: `scripts/qa/personal-beta-lifecycle.mjs`
- Modificado: `scripts/qa/phase6-visual-corrections.mjs`
- Modificado: `scripts/qa/phase7-integration-helpers.mjs`
- Modificado: `scripts/qa/phase7-integration.mjs`
- Modificado: `scripts/qa/planning-claude-protocol.mjs`
- Modificado: `scripts/qa/planning-codex-protocol.mjs`
- Modificado: `scripts/qa/planning-real-claude.mjs`
- Modificado: `scripts/qa/planning-restart-check.mjs`
- Modificado: `scripts/qa/planning-shots.mjs`
- Modificado: `scripts/qa/planning-webview.mjs`
- Modificado: `scripts/qa/rc1-lifecycle.mjs`
- Modificado: `scripts/qa/session-manager-webview.mjs`
- Modificado: `scripts/qa/studio-persistencia.mjs`
- Modificado: `scripts/qa/studio.mjs`
- Modificado: `scripts/qa/update-flow-lifecycle.mjs`
- Modificado: `scripts/qa/visual-webview.mjs`
- Modificado: `scripts/qa/webview.mjs`
- Modificado: `scripts/qa/workbench.mjs`
- Modificado: `src-tauri/src/agents/capabilities.rs`
- Modificado: `src-tauri/src/agents/claude.rs`
- Modificado: `src-tauri/src/agents/codex.rs`
- Modificado: `src-tauri/src/agents/interact.rs`
- Modificado: `src-tauri/src/agents/mod.rs`
- Modificado: `src-tauri/src/agents/queue.rs`
- Modificado: `src-tauri/src/agents/shared_context.rs`
- Modificado: `src-tauri/src/commands.rs`
- Modificado: `src-tauri/src/export.rs`
- Modificado: `src-tauri/src/live_preview/cdp.rs`
- Modificado: `src-tauri/src/live_preview/inspector.js`
- Modificado: `src-tauri/src/live_preview/mod.rs`
- Modificado: `src-tauri/src/notify.rs`
- Modificado: `src/components/livepreview/PreviewTools.tsx`
- Modificado: `src/components/sessions/SessionDialogs.tsx`
- Modificado: `src/components/settings/SettingsView.tsx`
- Modificado: `src/i18n/backend.ts`
- Modificado: `src/i18n/en.ts`
- Modificado: `src/lib/ipc.ts`
- Modificado: `src/lib/livePreview.test.ts`
- Modificado: `src/lib/livePreview.ts`
- Modificado: `src/lib/nativeNotices.ts`
- Modificado: `src/state/livePreview.ts`
- Modificado: `src/state/store.ts`
- Nuevo: `docs/auditoria-integral-1.0.11.md`
- Nuevo: `docs/stability-1.0.12.md`
- Nuevo: `scripts/qa/native-qa-blocked.mjs`
- Nuevo: `scripts/qa/native-qa-blocked.test.mjs`
- Nuevo: `scripts/qa/protocol-oracles.mjs`
- Nuevo: `scripts/qa/protocol-oracles.test.mjs`
- Nuevo: `scripts/qa/visual-stage-c/README.md`
- Nuevo: `scripts/qa/visual-stage-c/audit-session.mjs`
- Nuevo: `scripts/qa/visual-stage-c/capture.mjs`
- Nuevo: `scripts/qa/visual-stage-c/fixture-state.mjs`
- Nuevo: `scripts/qa/visual-stage-c/isolation.mjs`
- Nuevo: `scripts/qa/visual-stage-c/launch.mjs`
- Nuevo: `scripts/qa/visual-stage-c/launch.ps1`
- Nuevo: `scripts/qa/visual-stage-c/monitor.ps1`
- Nuevo: `scripts/qa/visual-stage-c/overlay.mjs`
- Nuevo: `scripts/qa/visual-stage-c/progression.mjs`
- Nuevo: `scripts/qa/visual-stage-c/regressions.mjs`
- Nuevo: `scripts/qa/visual-stage-c/resources.ps1`
- Nuevo: `scripts/qa/visual-stage-c/resources.test.ps1`
- Nuevo: `src-tauri/src/live_preview/inspector.test.mjs`
- Nuevo: `src/lib/livePreviewSanitize.ts`
- Nuevo: `src/lib/requestEpoch.test.ts`
- Nuevo: `src/lib/requestEpoch.ts`
- Nuevo: `src/state/accountSelection.test.ts`

Espacio medido antes de la ultima actualizacion documental: 506 archivos, 6.709.208 bytes de contenido (aprox. 6,40 MiB). No es espacio fisico asignado: Git comparte objetos. Disco libre C: 35.740.758.016 bytes; antes 35.771.981.824 bytes; la diferencia global incluye actividad ajena y no se atribuye al worktree. Sin copia de node_modules/target.

## Intento de cierre técnico F1 — 27/11/2026

### Evidencias incrementales posteriores (no equivalen a cierre)

* Contrato Node de aislamiento actualizado: 4/4 tras incorporar activación previa al bootstrap y rutas efectivas de ejecutable, Node y SQLite. Pruebas sintéticas, no WebView2.
* Código real TS con transporte fixture: 7/8 en primera ejecución; dos traducciones huérfanas eliminadas y comprobación afectada repetida con éxito (1/1). En total ocho comprobaciones satisfechas en ejecuciones distintas. 155 archivos de producción, 1809 claves, parámetros conservados. Incluye persistencia fallida, selección explícita, catálogo tardío, RequestEpoch, saneamiento parse5 y privacidad de avisos.
* TypeScript parcial: 17 archivos sin errores de sintaxis/transpilación; comprobación dirigida de TS2304/2552 para 0089 sin resolución de módulos. No es typecheck completo ni Vitest.
* 0047: token independiente del nonce, espera antes de montar App, bloqueo IPC previo a activación y denegación explícita de ventanas adicionales mediante NewWindowResponse::Deny. Esta última modificación aún no está compilada ni probada nativamente.
* 0007: JSON malformado de selección persistida ya no se convierte en null; eliminación de cuenta exige lectura válida. Regresión Rust incorporada, no ejecutada.
* Rust aislado: scripts/qa/phase1-rust-light.ps1, dos regresiones de extracción satisfactorias y generación de metadatos superada; dos intentos previos fallaron por delimitadores del arnés, el siguiente por enlazado GCC (diagnóstico incompleto). Última ejecución abortó con código 2 y 707,38 MiB disponibles; no se ejecutaron las aserciones Rust. No se rebajan protecciones. Evidencias en output/qa/phase1-rust-light.
* Se conserva el preflight oficial bloqueado de 18:53 UTC. Sin nueva ejecución pesada ni acreditación nativa. Revisor independiente no pudo arrancar.


Estado: **no cerrada**. Se conserva la matriz de las 87 incidencias confirmadas: 11 correcciones pendientes de validación, 0047 bloqueada y 75 pendientes de sus fases. La hipótesis 0016 permanece aparte. No se inicia F2. La revisión independiente no pudo arrancar por indisponibilidad/cambio del modelo o esfuerzo en el selector; no se cuenta como revisión efectuada.

### Integración adicional y nueva incidencia

| ID nuevo | Gravedad | Hallazgo y corrección | Estado | Archivo / regresión / evidencia |
|---|---|---|---|---|
| DUO-AUD-0089 | P1 | Regresión introducida durante F1: reload/setReload estaban en el componente Agents en lugar de AccountCard, que los utiliza. Declaración trasladada al componente correcto. | Corregida y validada | SettingsView.tsx; tsc --noEmit 0 errores y Vitest 300/300 (relevo 27/11). Recorrido visual de error de persistencia pendiente (F7). No sumada al universo original de 87. |

La revisión de las doce incidencias no sustituye la ejecución de sus regresiones. Para 0007/0059 se refuerzan los contratos de cuenta explícita y se añaden casos de selección malformada, eliminación de cuenta activa y respuesta de catálogo obsoleta. Para 0066 se conserva el rechazo de política de review no acreditada y se congela la política efectiva en nuevas operaciones, sin sustituir permisos expresamente aceptados. Un encargo histórico sin permisos explícitos sigue resolviendo los ajustes al despacharse; no se inventa una política histórica. Para 0083 se incorporan al saneamiento errores de catálogo, IPC y avisos de bifurcación/reanudación. Para 0084 se explicita la propiedad del controlador COM capturado. Para 0015, 0030, 0033, 0056, 0082 y 0087 se conservan las correcciones y regresiones acumuladas; no se declaran verificadas más allá de su evidencia previa.

### Acreditación nativa de 0047

Se añade una alternativa efectiva al simple bloqueo histórico: feature qa-isolation, configuración de Tauri dedicada y lanzador propio scripts/qa/native-isolated/launch.ps1 con modos Preflight, Build y Run. El backend rechaza identidad/feature incorrectos, exige raíz nueva y perfiles sintéticos, verifica SQLite/proyecto/cuentas/fixtures antes de crear la ventana, escribe prueba con nonce y PID, y verifica la frontera antes del despacho IPC. La resolución de CLI en QA usa exclusivamente fixtures stdio locales y entorno reducido, sin CLI ni perfil personal como alternativa. El lanzador comprueba procedencia del ejecutable, fuente, ventana/origen/identidad y prueba, y exige sonda de rechazo CSP antes de mutaciones de la prueba. Distribución, login externo y operaciones que escapan del recinto quedan bloqueados exclusivamente en QA. La configuración de producción y sus funciones legítimas no se sustituyen por ese perfil.

El smoke previsto prueba bootstrap, distribución deshabilitada, cambio A/B de cuenta, cuenta inexistente y envío sintético con permisos explícitos. No acredita todavía todo Live Preview, exportaciones mediante selector nativo, notificaciones Windows ni los 35 scripts históricos. Estos conservan sus guardias hasta que se adapten al recinto. El contrato no es una garantía de cortafuegos del sistema operativo ni de defensa frente a un atacante con acceso a los mismos archivos del proceso. Son pendientes la compilación del feature, la creación efectiva del perfil WebView2, el rechazo real de conexiones, la ausencia de escrituras fuera de la raíz, el aislamiento de procesos, las rutas adversas y la limpieza nativa. No se declara que 0047 esté resuelta.

### Validaciones y recursos

- Evidencia previa: 40/40 comprobaciones ligeras registradas en la entrega anterior; no repetidas automáticamente. Las relacionadas con código modificado deberán revalidarse selectivamente.
- Nueva prueba: node --test scripts/qa/native-isolated/contract.test.mjs, 3/3 (357 ms), contrato inicial: entorno reducido, identidad/rutas/nonce/PID y rechazo de ventana incorrecta antes del IPC mutante. Se hicieron ajustes posteriores a las comillas de argumentos de red y a las comprobaciones nativas de entorno; el resultado corresponde a la revisión inicial, no a una repetición de la última.
- git diff --check: código 0 en revisión final de fuentes; advertencias de conversión LF/CRLF de scripts existentes.
- Preflight real: output/qa/native-isolated/preflight-20261127-185320-541.json. Primera muestra 18:53:18 UTC: 416 MiB de RAM disponibles, 16520/19518 MiB comprometidos (84 %), 5917 páginas/s y 1182 lecturas/s; rechazo ram-below-1536, código 2. No se inició app, build ni proveedor. Muestra posterior: 807 MiB disponibles, aún por debajo incluso de Light. Sin reducir umbrales.
- TypeScript, Vitest, Rust e internacionalización: **no ejecutados en este intento**, bloqueados por recursos; no son fallos de pruebas. Se verificó coincidencia SHA-256 del package-lock.json con el worktree 1.0.11 (BAD901C2198F4A59E9C815D334F88C1435FD11613D1F13A8321C03C594C11C72), dependencias existentes allí y toolchain Rust instalado (fuera de PATH). No se copiaron dependencias, no se creó junction ni target. La coincidencia del lockfile permite planificar reutilización, no acredita aún la resolución efectiva de módulos ni la compilación.
- Antes de la actualización de esta sección: 505 archivos de contenido medido, 6.706.599 bytes (~6,40 MiB); 66 modificados y 30 nuevos según Git. Disco C libre 33,03 GiB. La suma no mide espacio físico asignado y excluye evidencias ignoradas/objetos compartidos. No se atribuyen variaciones globales del disco al worktree.
- HEAD sigue en 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e, rama feat/duovra-1.0.12. SHA-256 del informe original comprobado: 4BC4F4C6E1DAC8B67E0D43534617946FB58362C349E544B11214EFCC8EE8F512.

### Privacidad y orden de validación restante

Se distingue saneamiento estructural (valores de formularios, atributos/URL sensibles y contenido oculto del inspector; barrera adicional parse5) de anonimización. No se garantiza anonimizar texto libre, formatos de credenciales desconocidos, nombres/rutas visibles o píxeles de captura. Una captura se adjunta por acción explícita. Se conserva información diagnóstica útil y no se cambia historial preexistente.

Con recursos suficientes y sin procesos pesados simultáneos: TypeScript, Vitest dirigido, Rust dirigido, contrato Node actualizado; después preflight nativo, build y smoke del recinto. No ejecutar modelos reales. La autorización posterior permite continuar las fases independientes sin aprobación intermedia; las dependencias y validaciones bloqueadas siguen abiertas.

## Continuación autónoma — F1 y comienzo F2

- F1: supervisor Windows Job Object compartido por ambos lanzadores; creación suspendida, asignación antes de reanudar, contabilidad final y scratch propio. El resultado permanece provisional hasta comprobar liberación y correlación del PID; ninguna ejecución nativa acreditada todavía. Comprobación de fixture/página antes de cada interacción web y aborto por aislamiento. 10/10 contratos Node nativos, 14/14 regresiones web, comprobaciones de sintaxis y git diff --check (sesión 96500, código 0). No se han ejecutado navegadores ni compilado C#.
- Recursos: 763 MiB disponibles; compromiso 86 % y posteriormente 81 %, paginación 1011 y 293 páginas/s. Por debajo de Light y del límite de compromiso. No se rebajan umbrales ni se lanzan procesos pesados.
- F2: primeras correcciones 0001/0002/0003/0004/0008/0039/0052. Se utiliza ring 0.17 ya presente en Cargo.lock como dependencia directa para SHA-256, sin actualizar la versión. Journal cubre reinicios de proceso; falta verificar comportamiento nativo y fallos de almacenamiento. Se conserva evidencia histórica. Próximo bloque: 0009/0011 y otras incidencias de persistencia; revisar regresiones y ejecutar las ligeras viables.
- F2: 0009/0011/0020/0057/0058: cambios añadidos. Regresiones Node de código real con transporte fixture 11/11 (sesión 85589), incluido resultado sin guardar, cierre y adjuntos; catálogo i18n 1814 claves; transpilación 32 archivos, git diff --check (sesión 27297). El diario de emergencia Rust se añadió después de estas pruebas y todavía no se ha ejecutado. Nuevo preflight de recursos: 784 MiB, compromiso 81 %, 151 páginas/s. Sin arranque nativo ni compilación. Continuar con 0006, 0012, 0022, worktrees y purga de estado; investigar efectos de las correcciones en F3.

## Reconciliación tras revisión y compactación

- 0047: identidad del proceso supervisor persistida antes del control de recursos; rechazo preventivo conserva código 2 únicamente con contabilidad Job Object válida, un solo proceso y limpieza acreditada. Evidencia acumulada: 11/11 contratos Node (35276), 14/14 regresiones web, sintaxis y diff check. Ejecución Windows integrada pendiente; no se certifica aislamiento dinámico.
- 0009: journal ligado a generación SQLite renovada antes de finalizar restauración; reconciliación de resultados confirmados, pendientes y obsoletos; limpieza residual tras DELETE. Se conservan generaciones anteriores y archivos sin propietario fuera de recuperación activa, sin aplicar datos de identidad no acreditada. Fallo de unlink confirmado no impide arranque. Se corrigió además la propagación de metadatos inválidos en mensajes terminales y se reforzó el test de DELETE recreando explícitamente el residual. Regresiones Rust escritas, todavía no compiladas ni ejecutadas. Quedan por revisar barreras de reinicio, identidad de ejecución y retención de generaciones. Si fallan simultáneamente SQL y escritura del journal, no se garantiza recuperación tras cierre forzado.
- Cambios acumulados pendientes de validación: 0006 (remapeo de fork), 0012 (unicidad de objetivos), 0022/0026 (reservas de ciclo de vida), 0027 (identidad de reparación), 0034/0035/0080 (registro y retirada de worktrees), 0068 (purga frontend). No se certifican por mera presencia en diff.
- Próximas acciones: revisar contratos anteriores y 0075; abordar 0013/0014/0005/0010 y después fases 4–7. Última muestra histórica 502 MiB, 88 % comprometido, 18569 páginas/s; no autoriza pruebas pesadas. Auditoría histórica intacta.

### Continuación: 0075 y 0014
- 0075: coalescencia de lecturas, invalidación por escritura confirmada, caché parcial recuperable y reconciliación de importación sin repetir escritura. Sesión 5645: 3/3 pruebas dirigidas (incluidas 1815 claves i18n); revisión posterior sin hallazgos. Validación visual pendiente.
- 0014 (P2 original; P1 de integración): generación compartida entre reserva global, Claude, Codex y eventos TS; terminal condicionado al propietario, publicación serializada y filtro de turnos cerrados. Reinicio conserva servidores con compactación pendiente. Se aplica invalidación conservadora de entregas en unknown si está habilitado resendAfterCompaction. Aún pendientes reconciliación tardía, recuperación explícita segura, regresiones y compilación Rust. No se certifica el cierre.
- Sesión 96997: diff check 0; 955 MiB disponibles, 77 % comprometido, 31 páginas/s. Por debajo del umbral Light; no autoriza arranque pesado. No se han invocado proveedores reales.

### Persistencia de entregas y compatibilidad de esquema
- 0014 / identidad de entregas: restricción UNIQUE con account_key generada, distingue NULL de cualquier cuenta explícita; migración de la tabla en la transacción de init_schema sin inferir identidad histórica; UPSERT e invalidación delimitados por cuenta. Regresiones Rust incorporadas para cuentas coincidentes e idempotencia de la migración; aún no ejecutadas.
- SCHEMA_VERSION=2 compartida por inicialización y restauración; comprobación de versiones futuras antes de migrar y respaldo pre-1.0.12 para bases normales v1. Pruebas históricas Rust y QA adaptadas para distinguir versión de origen y destino. La comprobación dinámica sigue pendiente.
- Reversión: **no basta reinstalar v1.0.11**. Su binario no rechaza al abrir directamente una base v2 y su UPSERT de entregas es incompatible. Con Duovra cerrada, preservar primero la base v2 y restaurar el respaldo premigración coherente mediante el procedimiento de recuperación; no mezclar sus archivos WAL/SHM ni journals con otra generación.

## Relevo Claude Code — 27/11/2026 (continuación de las siete fases)

Worktree `Duovra-1.0.12`, rama `feat/duovra-1.0.12`, HEAD `9b03151` sin commits nuevos. Se conservan todas las correcciones de Codex; ninguna se revirtió. Sin llamadas a proveedores, sin push ni publicación.

### Cómo se ejecutaron las validaciones (protección del equipo)

- `node_modules` del worktree es una **junction de solo lectura** a `../Duovra-1.0.11/node_modules` (lockfile idéntico, SHA-256 `BAD901C2…`). No se instaló nada. Retirar la junction (no su destino) con `cmd /c rmdir node_modules` antes de cualquier `npm ci`.
- Rust con target propio `src-tauri/target` (ignorado por Git), `-j 2`, `nice`, `--offline` y `CARGO_PROFILE_DEV_DEBUG=0`; registro del 1.0.11 sin tocar. Primera compilación completa: 24 min 38 s. Logs: `output/qa/stability-rust/{check,test,test2,test3,test4,test5}.log`.
- Vitest con un único worker (`--maxWorkers=1 --no-file-parallelism`) y `--max-old-space-size` ≤ 1000 MiB. Ejecuciones secuenciales, nunca dos compilaciones pesadas a la vez.

### Resultados efectivos (última ejecución)

| Comprobación | Resultado |
|---|---|
| `tsc --noEmit` | 0 errores (al inicio del relevo: 7 errores en el trabajo previo, corregidos) |
| Vitest completo | 59/59 archivos, 300/300 pruebas (al inicio: 49 archivos, 3 fallos en `queueEvents.test.ts`) |
| `cargo check --tests` | sin errores; 1 aviso previo de v1.0.11 (`active_goal` sin uso) |
| `cargo check --features qa-isolation` | sin errores |
| `cargo test --lib` | 168/168 (al inicio no compilaba: 4 inicializadores de prueba sin `pending_result_owner`; después 1 prueba de exportación desalineada con 0058) |
| Contratos Node del arnés | native-isolated 11/11, protocol-oracles 4/4, native-qa-blocked 2/2, inspector 1/1, activity-qa-helpers 6/6, phase7-integration-helpers 7/7, visual-stage-c 14/14 regresiones, resources.test.ps1 4/4 |
| IPC | 103 comandos invocados desde `ipc.ts`, `livePreview.ts` y `distribution.ts`, todos registrados en `generate_handler!` |
| `git diff --check v1.0.11` | sin errores (solo avisos LF/CRLF) |
| `cargo clippy` | no disponible (componente no instalado; no se instala) |
| Build de producción (`vite build`, `tauri build`) | **no ejecutado**: 610 MiB libres y compromiso 17,8/21,6 GiB; riesgo de paginación como en auditorías previas |

### Incidencias atendidas en este relevo

- Regresiones del trabajo previo corregidas: `RunEvent` sin `generation` (0014, impedía compilar TS), import sin uso (0056), tipo de prueba (0059), `queueEvents.test.ts` desalineada con el descarte de eventos de conversaciones inexistentes (0068), inicializadores `Db` en pruebas Rust (0009), aserción de enlaces sin codificar (0015/0058), `codex_server` implícito sin uso retirado (0007).
- Nuevas correcciones: 0005, 0010, 0013, 0017, 0018, 0019, 0021, 0023, 0024, 0025, 0028, 0029, 0031, 0032, 0036, 0037, 0038, 0040, 0041, 0042, 0043, 0044, 0045, 0046, 0048, 0049, 0050, 0051, 0053, 0054, 0055, 0060, 0061, 0062, 0063, 0064, 0065, 0067, 0069, 0070, 0071, 0072, 0073, 0074, 0076, 0077, 0078, 0079, 0081, 0085, 0086, 0088.
- Reconciliadas con el código y sus pruebas (implementación de Codex): 0001–0004, 0006–0009, 0011, 0012, 0014, 0015, 0020, 0022, 0026, 0027, 0030, 0033–0035, 0039, 0052, 0056–0059, 0066, 0068, 0075, 0080, 0082–0084, 0087, 0089.
- Matriz final: **54 corregidas y validadas, 33 corregidas pendientes de validación, 0 pendientes, 1 bloqueada (0047)**, más 0089 (regresión de F1) validada. «Validada» significa prueba automatizada ejecutada y superada; no equivale a QA nativa en WebView2.
- Sin incidencias nuevas fuera de las ya registradas: los defectos encontrados al compilar eran regresiones del propio trabajo de estabilidad y se documentan en las filas de su incidencia.

### Rendimiento (solo lo medido)

- 0088, componente aislado en el mismo proceso Node y mismas entradas, 9 pares por tamaño, ~10 % de líneas cambiadas, con `cargo` compilando en paralelo (cifras absolutas infladas): mediana 1.900 líneas 327,35 → 45,07 ms; 1.000 líneas 174,76 → 13,13 ms; 100 líneas 4,21 → 2,05 ms. Resultado idéntico al algoritmo de v1.0.11 (80 fixtures aleatorios). Evidencia: `output/qa/stability-perf/diff-0088-bench-20261127.json`. No es una medición de la aplicación ni del renderer.
- 0076, 0079: cotas estructurales verificadas por prueba (8 atlas; 200 000 → 150 000 unidades). Sin medición de RAM/GPU.
- No se han repetido las mediciones nativas de la Etapa B (bloqueadas por recursos). No se declara ningún porcentaje de mejora de la aplicación.

### Compatibilidad y migración

- `SCHEMA_VERSION=2`, migración de `memory_deliveries` con aislamiento por cuenta y respaldo premigración conservados; cubiertos por `db::tests::migracion_publica_1_0_10_conserva_perfil_e_idempotencia`, `migracion_context_engine_conserva_sesiones_y_conversaciones`, `migracion_fallida_revierte_columnas_y_tablas_nuevas`, `db::memory::tests::migracion_entregas_historicas_conserva_cuenta_y_es_idempotente`, `db::insights::tests::migracion_preserva_historial_y_proyeccion_no_duplica_identidades` y las pruebas de `backup` (168/168).
- Volver a 1.0.11 exige restaurar el respaldo premigración (ver sección anterior); queda reflejado en las notas de versión.
- Las interacciones de preguntas guardadas antes de 1.0.12 (sin `key`/`value`) siguen respondiéndose (prueba en `interact::tests`).

### Preparación de versión (sin publicar)

- Manifiestos a 1.0.12: `package.json`, `package-lock.json` (raíz), `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` (paquete `duovra`), `src-tauri/tauri.conf.json`. Identidad, clave pública del actualizador, firma y canal sin cambios.
- Notas ES/EN en `CHANGELOG.md` (`## 1.0.12`, extraíble por `build-windows.mjs`).
- Documentación actualizada: `docs/live-preview.md` (job por servidor, límite de vistas), `docs/distribution.md` (`DUOVRA_KEEP_STAGE`).
- El Worker de reportes (`services/bug-reports/worker.ts`, 0060) solo cambia en el repositorio: **no se ha desplegado** (no autorizado).

### Bloqueos acreditados y validaciones pendientes

1. **0047 y QA nativa** (WebView2, recinto `native-isolated`, 35 scripts históricos, tap de notificaciones, Live Preview real): preflight exige ≥ 1536 MiB libres; última muestra 610 MiB. No se rebajan umbrales.
2. **Build de producción y empaquetado**: no ejecutados por memoria.
3. **Validación visual** (0037, 0043, 0049, 0074, 0086 y capturas de Etapa C): sin entorno DOM en el proyecto (no hay jsdom) y sin WebView2; la lógica extraíble está cubierta por pruebas.
4. Correcciones Rust dependientes de `Studio`/`CodexServer`/procesos (0010, 0011, 0014, 0017, 0018, 0021, 0022, 0026, 0028, 0034, 0038, 0041, 0050, 0051, 0063, 0072, 0080, 0085): compilan y no rompen pruebas, pero carecen de arnés para simular el proveedor o el proceso; requieren simuladores en QA nativa.
5. DUO-AUD-0016 sigue como hipótesis: confirmarla exige sesiones nativas reales.

### Próxima actuación concreta

Con ≥ 1536 MiB libres y sin otras cargas: `scripts/qa/native-isolated/launch.ps1 -Mode Preflight`, luego `-Mode Build` y `-Mode Run` (smoke), después `vite build` y `npm run build:windows -- --unsigned`; repetir las capturas de Etapa C para 0037/0043/0049/0086 y la medición nativa de reposo. No ejecutar modelos reales.

### Validaciones con RAM disponible — 27-28/11/2026

| Paso | Resultado | Evidencia |
|---|---|---|
| Preflight del recinto nativo | Superado (≈2,8 GB libres, 62 % de compromiso, sin paginación) | `output/qa/native-isolated/preflight-20261127-225915-452.json`, `…230038-860.json` |
| Build supervisado (1.º intento) | Bloqueado por el preflight del lanzador: pico `severe-paging` (11.737 páginas/s) | `…225951-136.json` |
| Build supervisado (2.º intento) | Abortado por el monitor con `commit-growth` durante `tsc && vite build` (+≈600 MiB sobre la línea base, 2.090 MiB aún libres). **Limpieza acreditada**: Job Object asignado, 28 procesos contabilizados, terminación correcta, 0 activos, scratch retirado | `…230120-605-session.json`, `…-session.json.job.json`, `…-session-resources.jsonl` |
| `vite build` de producción | Correcto en 5,65 s (salida en carpeta temporal fuera del repositorio). Solo avisos de tamaño de chunk y una importación dinámica ineficaz ya existentes | consola |
| Empaquetado sin firmar (`build-windows.mjs --unsigned`) | Correcto: instalador NSIS 1.0.12 (5,43 MiB) y ZIP portátil; `SHA256SUMS.txt` verificado (2/2 OK); `build.json` versión 1.0.12, identificador sin cambios. El primer intento falló solo en el ZIP porque, lanzado desde Git Bash, `tar.exe` resolvió al GNU tar de Git; desde PowerShell usa `C:\WINDOWS\system32\tar.exe` | `output/distribution/Duovra-1.0.12-unsigned/`, `output/qa/stability-rust/package-unsigned{,2}.log` |
| 0044 en ejecución real | Validada: tras el fallo y tras el éxito no queda ningún `output/release-stage-*` | `ls output/release-stage-*` → 0 |
| Notas para el build firmado | Extraíbles (`## 1.0.12`, 5.481 caracteres, mismo algoritmo que `build-windows.mjs`) | comprobación Node |

Estado de DUO-AUD-0044: **Corregida y validada**. DUO-AUD-0047 sigue **Bloqueada**, ahora con evidencia real de que el supervisor aborta y limpia correctamente, pero sin build acreditado ni smoke.

### Nueva incidencia

| ID nuevo | Gravedad | Hallazgo | Estado | Archivo / evidencia |
|---|---|---|---|---|
| DUO-AUD-0090 | P3 | QA / arnés: el modo `Build` de `scripts/qa/native-isolated/launch.ps1` se supervisa con la misma guarda `commit-growth` que la sesión de la aplicación (≥ 512 MiB o ≥ 5 puntos de compromiso sobre la línea base, `visual-stage-c/resources.ps1:43`). Cualquier compilación (`tsc` + `vite build` + `cargo build --release`) supera ese crecimiento aunque queden > 2 GiB libres, así que el build acreditado que exige `Run` no puede completarse nunca en este equipo. | Corregida y validada (28/11) | Política Build absoluta (ver sección de Telemetry y relevo 28/11); originalmente: no se había modificado el umbral: relajarlo para el modo Build requiere autorización expresa (regla de no debilitar protecciones). Alternativa propuesta: para Build, guardas absolutas (RAM libre mínima y paginación sostenida) en lugar de crecimiento relativo, manteniendo `commit-growth` para la sesión de la aplicación. Evidencia `…230120-605-session*.json`. |

### Próxima actuación concreta (actualizada)

Decidir la política de supervisión del modo Build (DUO-AUD-0090). Con la decisión tomada: `launch.ps1 -Mode Build` y `-Mode Run` para el smoke de 0047; después capturas de Etapa C (0037/0043/0049/0086) y medición nativa de reposo. El instalador sin firmar de 1.0.12 está disponible para revisión manual; no se publica.

## Integración de Telemetry & Analytics — 28/11/2026

La autorización posterior sustituye la decisión pendiente de DUO-AUD-0090. Se han diferenciado Build, Run, pruebas aisladas y Light: el suelo físico crítico de Build/aisladas/Light es 384 MiB y Run es 512 MiB; se combinan margen comprometido, paginación, tendencia, consumo propio y respuesta de contadores. No se eliminan Job Object, aislamiento ni comprobación de limpieza. Una muestra real con 583 MiB disponibles, 17.005/19.518 MiB comprometidos, 22 páginas/s y 9.956 MiB disponibles en el archivo de paginación fue admitida por la nueva política. La comprobación aislada no equivale a un build acreditado.

Resultados ejecutados de la integración:

| Comprobación | Resultado |
| --- | --- |
| TypeScript | 0 errores |
| Vitest, secuencial | 303/303 (60 archivos; incluye 3 regresiones de telemetría y consentimiento) |
| Contrato nativo | 11/11 |
| Monitor por fase | 3/3 |
| Política de recursos | 39 comprobaciones (incluye las dos regresiones del pico de lectura real) |
| Regresiones visual-stage-c | 14/14 |
| API Analytics, SQLite en memoria, JWT y HTTP sintéticos | 12/12 |
| Modelo del dashboard | 10/10 |
| Build estático dashboard | 10 archivos runtime generados |
| Smoke dashboard Edge aislado (390×844) | correcto: navegación, filtros, comparación, percentiles, ES/EN, caché vacía y logout sintético |
| git diff --check | 0; avisos CRLF previos |
| Rust, módulo Analytics aislado | compilación/enlace con dependencias existentes; binario no ejecutado por error de cargador Windows 0xC0000139 |
| Rust integrado, metadata de crate de pruebas con dependencias existentes | compilación de tipos correcta (rustc --emit=metadata); no equivale a enlace/ejecución |

La nueva telemetría se conserva en una SQLite independiente. La aplicación de distribución permanece desactivada por defecto; no se ha desplegado infraestructura ni enviado tráfico real. Documentación: `docs/telemetry-analytics.md`, `docs/privacy.md`. Las métricas de RAM/CPU disponibles son del backend propio; WebView/agentes quedan sin dato, no como cero.

DUO-AUD-0090: **corregida y validada mediante regresiones de política**, con acreditación del build completo aún pendiente. DUO-AUD-0047: **pendiente de acreditación nativa**, no se cambia su estado por pruebas de contrato. Las regresiones Rust anteriores, recorridos nativos y mediciones de impacto real continúan pendientes hasta obtener una ejecución efectiva. Los artefactos anteriores a Analytics no representan el código actual y no se consideran candidatos finales.

### Nuevas sesiones reales de compilación aislada

- `preflight-20261128-000244-174-session.json`: preflight admitido desde 1.169 MiB, detención durante Vite por una lectura de página aislada de 3.927/s, 1.222 MiB físicos disponibles, 84% comprometido y cero escrituras de página. Job Object: 36 procesos contabilizados, 0 activos; limpieza completa.
- Se ajustó solo Build para evaluar una ráfaga de lectura con margen mediante persistencia, sin eliminar el paro instantáneo por agotamiento físico/compromiso o paginación grave acompañada de escrituras. Run conserva sus protecciones.
- `preflight-20261128-000435-906-session.json`: segundo preflight admitido; TypeScript y Vite completos (5,93 s de Vite). Rust empezó a reconstruir todas las dependencias de la caché aislada. Se canceló deliberadamente solo el hijo Tauri para priorizar la caché de distribución existente; no fue un bloqueo acreditado por RAM. Job Object: 166 procesos contabilizados, 0 activos; limpieza completa. El recinto no produjo ejecutable acreditado ni ejecutó los recorridos WebView2.

- Empaquetado de distribución: `node scripts/release/build-windows.mjs --unsigned`, CARGO_BUILD_JOBS=1 y CARGO_NET_OFFLINE=true. Vite correcto (6,58 s); la caché de release permitió llegar directamente a la compilación de duovra. Se detuvo exclusivamente el rustc propio (PID 3800, hijo de Cargo 1704) ante dos mediciones de compromiso al 90%, 697 y 623 MiB físicos disponibles; último margen comprometido 1.909 MiB. Exit 1 tras cancelación deliberada de compilador, no error de código acreditado. No se produjo nuevo NSIS/ZIP ni nuevos checksums; los anteriores se conservan y no representan Analytics. La misión no acredita aún release final ni prueba nativa.

## Relevo Claude Code — 28/11/2026 (recuperación integral)

Sin commits, push ni publicación; sin llamadas a proveedores. Todas las ejecuciones con prioridad baja, un trabajo de compilación y supervisión de recursos.

### Estado recuperado y verificado

- La implementación de Telemetry & Analytics de Codex estaba completa en cliente Rust (`telemetry.rs`, 8 pruebas), IPC/React (`lib/telemetry.ts`, `TelemetryPrivacy.tsx`), Worker/D1 (`services/analytics`) y dashboard PWA. Contratos cliente/servidor coherentes (mismas 15 métricas, claves cerradas, histogramas de 9 cubetas, 82 días vivos, lote ≤ 100 filas / 32 KiB).
- Las pruebas Rust integradas nunca se habían ejecutado tras Analytics: las cinco sesiones gestionadas de Codex quedaron en `blocked-resource`.

### Arnés QA reparado

| Problema encontrado | Corrección | Regresión / evidencia |
|---|---|---|
| `rust-cached-tests.ps1` reproducía una línea de `rustc` copiada de `output/qa/stability-rust/test6.log` con hashes fijos (`duovra_lib-cc043c53…`, `OUT_DIR duovra-15ce64…`); cualquier cambio de dependencias la invalidaba. | Usa `cargo test --lib --no-run --locked --message-format=json-render-diagnostics` con el enlazador autocontenido GNU y `CARGO_PROFILE_DEV_DEBUG=0` (misma caché que la suite), localiza el ejecutable por JSON y lo copia como `duovra_lib-tests.exe`. | `rust-compile` → `rust-compile-passed` (`preflight-20261128-105850-499`, `…111518-522`). |
| La procedencia (`sourceProof`) abarcaba todo el repositorio: editar documentación invalidaba el artefacto. | Ámbito `src-tauri/` (sin `target/`) más el propio runner. | `rust-artifact.test.mjs` 4/4: nueva prueba de artefacto alterado, obsoleto, ausente y de esquema distinto. |
| `rust-run` fallaba 7 pruebas (copias, SQLite, Git) por superar MAX_PATH con el scratch de sesión como TEMP (falso negativo; reproducido: TEMP de 126 caracteres 6/18 fallos, TEMP normal 18/18). | TEMP corto propio de la sesión (`%LOCALAPPDATA%\Temp\dqa-…`), techo Git en él y limpieza acreditada (`short-temp` en `cleanup`). | `rust-run` → `task-passed`, 185/185, sin `dqa-*` residuales. |
| Build nativo abortado por `build-sustained-paging` con 23–40 k páginas/s, 0 escrituras y > 1,3 GiB libres (lectura de archivos mapeados al arrancar la CLI de Tauri). | Pages/s alto solo califica si la RAM física es < 1.024 MiB. | `resources.test.ps1` 51/51 (muestras reales de `preflight-20261128-102825-913`). |
| Build nativo abortado por `build-ram-exhaustion-trend` al arrancar `tsc` (982 MiB y 5 GiB de margen comprometido). | Residuo de la tendencia: 768 MiB (2× el suelo crítico), coherente con el abandono autorizado del requisito de 1,5 GiB. | Caso real `build-tsc-start-real`; `build-trend` sigue detectando el agotamiento. |
| `launch.mjs` (Build) abortaba por una caída instantánea de `freemem()` < 384 MiB. | Mismo watchdog que el arnés gestionado (`managed-watchdog.mjs`: < 256 MiB inmediato, < 384 MiB sostenido 5 s, sin muestra 30 s). Run conserva su suelo estricto de 512 MiB. | `managed-watchdog.test.mjs` 8/8. |
| El recinto compilaba en release una caché aislada vacía (Codex no llegó a enlazar) y sin el enlazador GNU autocontenido. | Build QA en perfil debug sobre la caché incremental del worktree, mismo enlazador que `scripts/tauri.mjs`; el binario acreditado se copia a `output/qa/native-isolated/bin/` para que ninguna compilación posterior lo sustituya. | `build-passed` en ~2 min (`preflight-20261128-103444-215`, `…104651-707`, `…105232-088`). |
| El entorno del recinto omitía `ProgramData`. | Se hereda (ruta de sistema, no personal). | `contract.test.mjs` 12/12. |

### Nueva incidencia corregida

| ID | Gravedad | Hallazgo | Estado | Evidencia |
|---|---|---|---|---|
| DUO-AUD-0091 | P2 | Live Preview (preexistente en v1.0.11): `cmd /D /S /C` recibía el comando con el escapado `\"` de las reglas de argumentos de Windows, que `cmd` no interpreta. Cualquier comando con comillas se corrompía; `start "" …` dejaba el shell colgado. Detectado porque la prueba de 0051 nunca había llegado a ejecutarse y fallaba. | Corregida y validada | `server.rs`: `raw_arg` con el comando entre comillas exteriores en Windows. Reproducción previa con Node (sin `windowsVerbatimArguments` la salida es `\"a b\"` y el shell no termina). Regresión `echo "a b" & echo fin` en `servidor_propio_reserva_revision_descendientes_y_parada`; suite 185/185. |

Sin nuevas incidencias de producto aparte de 0091. Los demás fallos encontrados eran del arnés y están en la tabla anterior.

### Ejecutado en este relevo

| Comprobación | Resultado |
|---|---|
| TypeScript `tsc --noEmit` | 0 errores |
| Vitest secuencial | 60 archivos, 304/304 |
| Rust `cargo test --lib` (arnés gestionado, artefacto acreditado) | 185/185 (incluye 8 de telemetría, 0091 y 0057); se eliminaron los 2 avisos nuevos de telemetría (import sin uso y `fetch_update` obsoleto) |
| Node: Worker Analytics (SQLite en memoria, JWT, HTTP) | 12/12 |
| Node: modelo del dashboard | 12/12 |
| Node: contratos del arnés | native-isolated 12/12, monitor por fase 3/3, rust-artifact 4/4, managed-watchdog 8/8, protocol-oracles 4/4, native-qa-blocked 2/2, system-tar 4/4, inspector 1/1 |
| PowerShell: política de recursos | 51/51 |
| Recinto nativo: Build | `build-passed` (Job Object con 0 procesos activos al cerrar) |
| Recinto nativo: Run | El backend acredita identidad, SQLite, perfiles y políticas antes de crear la ventana (check `backend acredita antes de crear ventana` superado en ejecución real). Los recorridos WebView2 no se completan: ver bloqueo 0047. |
| Empaquetado sin firmar (tarea gestionada `release`) | `task-passed` (`preflight-20261128-110700-055`): NSIS 5,48 MiB y ZIP portátil; `SHA256SUMS.txt` 2/2 OK; `build.json` 1.0.12, `dev.duovra.studio.beta`; sin `release-stage-*`. El primer intento se detuvo legítimamente por `severe-paging` (730 MiB con escrituras) después del NSIS; no se relajó esa guarda. El binario no contiene endpoint de telemetría. |
| Etapa C web (Chrome + fixtures) | 2 intentos: el primero paró por `severe-paging` al arrancar Vite/Chromium en frío; el segundo capturó `initial-operational.png` y `composer-expanded.png` (`run-20261128-111407-534`) y observó el escenario del compositor antes de parar por `sustained-paging` (perfil runtime sin relajar). Las fuentes no se sirven porque `node_modules` es una junction a 1.0.11 fuera de `server.fs.allow`: artefacto del entorno, no del producto. |

### Bloqueo de DUO-AUD-0047 (diagnóstico)

El binario QA arranca, acredita el aislamiento y crea WebView2 158.0.4370.45 con `--remote-debugging-port`, pero el runtime embebido no abre el puerto DevTools (no hay `DevToolsActivePort` ni escucha en `netstat`). Descartado: entorno (probado con entorno completo), `--remote-debugging-address` (probado sin él) y políticas de Edge (no existen). Edge 158 y Chrome 158 con los mismos argumentos sí lo abren. Hipótesis: restricción del runtime WebView2 158 sobre la depuración remota solicitada desde `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS`. Alternativas no implementadas (requieren decisión): obtener CDP desde el host en la build QA (`CallDevToolsProtocolMethod`) o fijar un runtime WebView2 de versión fija para QA. Se mantiene **Bloqueada**.

### Pendiente real tras este relevo

- 25 incidencias corregidas pendientes de validación dinámica: dependen de simuladores de `CodexServer`/`Studio`/procesos (0010, 0011, 0014, 0017, 0018, 0021, 0022, 0026, 0034, 0038, 0072, 0080, 0085), de recorridos DOM/WebView2 (0037, 0043, 0049, 0050, 0052, 0073, 0074, 0086), del arnés nativo (0071, 0081), de un fixture de salida masiva (0063) o del despliegue del Worker de reportes, no autorizado (0060).
- Mediciones nativas de rendimiento con Analytics activado (A/B): no realizadas; no se declara ninguna cifra.
- Dashboard: no desplegado; iPhone/PWA real y Cloudflare Access real sin verificar.

### Paquete sin firmar

El paquete de `output/distribution/Duovra-1.0.12-unsigned` (28/11, 12:11, `preflight-20261128-110700-055`) incluye 0091, la limpieza de avisos de telemetría y todo el código anterior; no incluye la extracción de `import_batch` (0057), que no cambia el comportamiento. Dos reintentos posteriores (`…112008-589`, `…112102-550`) se detuvieron por `severe-paging` con el equipo ya por debajo de 750 MiB antes de compilar (presión ajena a la tarea); no se relajó la guarda. Regenerar con `scripts/qa/managed-task.ps1 -Task release` cuando haya margen antes de cualquier distribución.

## Cierre integral — 28/11/2026 (tarde, Claude Code)

Misión continua autorizada: 0047, validaciones pendientes, Etapa C, Telemetry y empaquetado. Sin commits, push, firma, publicación ni despliegues; sin llamadas a proveedores ni consumo de cuota (todos los «agentes» son simuladores Node generados por cada prueba).

### Arnés de simulación de `Studio` (nuevo)

`src-tauri/src/agents/sim_tests.rs` construye un `Studio` auténtico: `AppHandle` real de Tauri 2.12 (`Builder::any_thread()`, sin ventanas, un único `App` por proceso de pruebas), SQLite en carpeta temporal y CLIs simuladas (lanzador `.cmd` → `node <script>.mjs`) registradas en `agents.<agente>.path`. Los simuladores hablan el protocolo real (stream-json de Claude Code, JSON-RPC por líneas de Codex App Server) y registran lo que reciben para las aserciones. Cambios mínimos de testabilidad, sin efecto en producción:

- `lib.rs`: `context()` expone el contexto generado (se reutiliza, no se incrusta dos veces).
- `interact.rs`: `PLAN_HANDOFF_TIMEOUT` (20 s; 3 s solo con `cfg(test)`).
- `codex.rs`: `COMPACTION_CONFIRM_TIMEOUT` (600 s; 2 s solo con `cfg(test)`).
- `commands.rs`: el cuerpo de `worktree_create`, `worktree_import` y `worktree_remove` pasa a `create_worktree`, `import_worktree` y `remove_worktree` (mismo comportamiento; los comandos IPC solo delegan).
- `db.rs`: `exec_for_tests` (`cfg(test)`) para inyectar fallos con `TEMP TRIGGER`.
- `live_preview/server.rs`: `ServerJob::without_terminate_right` (`cfg(test)`), copia del handle sin `JOB_OBJECT_TERMINATE` para que Windows rechace de verdad la terminación.

Hallazgo durante la prueba de 0017: en Windows, libuv asigna los hijos no `detached` a un Job que los termina con el padre. Sin `detached`, el «descendiente que retiene stdout» moría con el simulador y el cierre rápido no demostraba el límite de 5 s (la primera versión de la prueba pasaba por ese motivo). Con `detached: true` el descendiente sobrevive, escribe por la tubería heredada a los 8 s (reproducido también fuera de Rust) y la prueba acredita el cierre por el límite.

### Incidencias validadas en esta ejecución

| ID | Prueba | Qué acredita |
|---|---|---|
| 0010 | `la_recuperacion_de_un_turno_codex_completado_avanza_el_cursor_de_la_misma_sesion` | El App Server se cierra tras aceptar el turno: encargo en «review» con hilo y turno; con el cursor previo al turno (estado de un cierre antes del `settle`), la reconciliación recupera el texto, avanza el cursor de la misma sesión y no reenvía el turno; con otra sesión registrada no lo mueve. |
| 0011 | `checkpoint_periodico_guarda_el_progreso_durante_el_silencio_del_proveedor` | Delta no guardado + 6 s de silencio: llega a SQLite en < 4 s con el turno aún en curso. |
| 0014 | `el_temporizador_de_una_compactacion_codex_no_cierra_la_siguiente` | El temporizador de A vence con B en curso y no la cierra; B termina «completed» con la confirmación de Codex. |
| 0017 | `un_descendiente_que_retiene_stdout_no_procesa_eventos_tras_cerrar_el_run` | Cierre «failed» en < 8 s pese al descendiente vivo; su sesión y texto tardíos no cambian la sesión registrada ni el mensaje; el Run queda desregistrado. |
| 0018 | `un_plan_cuyo_agente_no_se_detiene_vuelve_a_ser_accionable_sin_iniciar_turno` | Claude ignora la interrupción: error explícito, plan «interrupted», ningún turno nuevo, `deny` enviado; tras terminar, la misma decisión inicia el turno. |
| 0021 | `responder_y_descartar_a_la_vez_solo_resuelve_una_vez_la_pregunta` | Respuesta y descarte concurrentes: gana exactamente una, una única `control_response`, estado coherente y segunda decisión rechazada. |
| 0022 | `una_compactacion_activa_bloquea_la_reserva_del_espacio` | La reserva de mutación se rechaza durante la compactación y se concede al terminar; con la reserva tomada no empieza otra compactación. |
| 0026 | `la_reserva_del_espacio_excluye_envios_y_un_envio_activo_impide_reservar` | Con la reserva, el envío se rechaza sin dejar mensajes; con un turno activo, la reserva se rechaza. |
| 0034 | `un_fallo_sqlite_tras_crear_el_worktree_conserva_carpeta_y_rama_y_se_puede_importar` | Git real + fallo SQLite inyectado: error que orienta a Importar, carpeta y rama conservadas, sin registro a medias, reserva liberada e importación correcta. |
| 0038 | `un_fallo_al_terminar_el_grupo_se_devuelve_como_error_y_el_servidor_sigue_controlado` | `TerminateJobObject` rechazado por el sistema: Detener devuelve error, el servidor sigue «en ejecución» y el reintento lo detiene. |
| 0063 | `una_salida_de_git_que_supera_el_limite_falla_sin_esperar_al_timeout` (ya existía) | Blob real de 4 MiB + 64 KiB: error inmediato; ejecutada en las suites de 185 y 197 pruebas. |
| 0072 | `una_compactacion_automatica_en_el_turno_deja_pendiente_lo_entregado_antes` | Con conversación de control: sin compactación el objetivo queda entregado; con `compact_boundary` no, y el siguiente plan lo reenvía. |
| 0080 | `retirar_con_una_rama_que_dejo_de_ser_borrable_no_modifica_nada` | Commit sin integrar tras la comprobación: la retirada combinada se rechaza sin borrar la carpeta ni retirar el registro; la retirada solo de carpeta informa `directoryRemoved`/`branchRemoved`/`retired`. |

Evidencia: `rust-compile` `output/qa/managed/preflight-20261128-122324-608-session.json` y `rust-run` `…122418-062-session.json` (198/198, `task-passed`, Job Object con 389 procesos contabilizados y 0 activos, TEMP corto retirado, sin simuladores huérfanos). La ejecución intermedia de 197/197 (`…120621-328`) acreditó las demás antes de añadir 0010.

### DUO-AUD-0047: desbloqueo del recinto nativo

Hipótesis registradas (sin repetir experimentos ya negativos):

| # | Hipótesis | Prueba | Resultado |
|---|---|---|---|
| H1 | wry fija `AdditionalBrowserArguments` y WebView2 158 deja de aplicar la variable de entorno | Argumentos pasados por la API (`additional_browser_args`, conservando los predeterminados de wry) | **Refutada**: Run `preflight-20261128-123735-276` sigue sin puerto tras 60 s. |
| — | Diagnóstico dirigido | Binario QA acreditado con el mismo contrato; línea de comandos real de `msedgewebview2.exe`, `Get-NetTCPConnection` y búsqueda de `DevToolsActivePort` | El proceso browser **recibe** `--remote-debugging-port=<p> --remote-debugging-address=127.0.0.1`, pero no hay socket en escucha ni `DevToolsActivePort`. |
| H2 | `AreDevToolsEnabled=false` también desactiva el servidor remoto | Lectura de tauri-runtime-wry 2.12.5: en perfil debug `with_devtools(unwrap_or(true))` | **No aplica**: el build QA es debug, con DevTools activadas. |
| H3 | Endurecimiento de WebView2 ≥ 150 para anfitriones elevados (ignora variables y HKCU) | `whoami /groups`: integridad media `S-1-16-8192`; además los argumentos ya van por la API | **No aplica**. |

Fuentes consultadas: [WebView2Feedback #5645](https://github.com/MicrosoftEdge/WebView2Feedback/issues/5645), [WebView2Feedback #5640](https://github.com/MicrosoftEdge/WebView2Feedback/issues/5640), [Microsoft Learn — Chrome DevTools MCP con WebView2](https://learn.microsoft.com/en-us/microsoft-edge/web-ai/devtools-mcp-server). Se descartó la directiva de registro `AdditionalBrowserArguments` (HKCU/HKLM) porque modifica la configuración del sistema y el runtime fijo porque exige descargar y mantener otra versión: ninguna era necesaria.

**Solución adoptada (integrada solo en la compilación QA):** puente CDP propio sobre la API oficial `ICoreWebView2::CallDevToolsProtocolMethod` (`qa_isolation::start_bridge`, reutilizando `live_preview::cdp::call`).

- Solo existe con el feature `qa-isolation`; la release no lo compila (comprobado en el binario de distribución, ver «Paquete definitivo»).
- Escucha únicamente en `127.0.0.1`, en el puerto efímero que asigna el lanzador; una sola conexión por sesión, autenticada con el token de activación (que nunca se expone a la página); lista cerrada de métodos (`Runtime.evaluate`, `Input.dispatchKeyEvent`, `Page.captureScreenshot`, `Page.getLayoutMetrics`).
- Se retiran `--remote-debugging-port/--remote-debugging-address` de los argumentos acreditados: el recinto ya no abre depuración remota.
- Cliente: `scripts/qa/native-isolated/bridge.mjs` (interfaz mínima compatible con los recorridos). Regresiones: `bridge.test.mjs` (handshake, token erróneo, errores de método, excepción de página, cierre) y `qa_isolation::tests::el_puente_cdp_solo_admite_la_lista_cerrada`.

Correcciones del arnés que solo afloraron al ejecutar por primera vez los recorridos:

- Arranque en frío de WebView2 (11.459 páginas/s, 0 escrituras, 1.655 MiB libres) detenía el Run por un pico instantáneo. Durante 30 s tras crear el proceso, un aviso de paginación **sin escrituras**, con ≥ 1.024 MiB y margen comprometido ≥ 1.536 MiB se registra sin abortar (`contract.mjs::startupBurst`); el monitor sigue informando con `-Continue` (solo Run nativo) y el lanzador decide. Cualquier escritura, presión real u otro motivo detienen la sesión. Regresión en `contract.test.mjs`.
- El oráculo de proveedor buscaba la política de sandbox solo en `turn/start`; Duovra la fija en `thread/start` y solo la repite si cambia (`prepare_turn_policy`, comportamiento correcto). El fixture registra ahora la política del hilo y el oráculo la acepta de cualquiera de los dos puntos, exigiendo que coincida.
- Los pasos «0022/0026» y «Live Preview» del recorrido invocaban `delete_project` y `live_preview_server_start`, que el contrato aislado deniega por diseño. No se amplía la superficie: el paso comprueba ahora que se deniegan y que el proyecto sintético sigue intacto; su funcionalidad está validada con procesos reales en Rust.

Resultado: Build `output/qa/native-isolated/preflight-20261128-132234-389-session.json` (`build-passed`) y Run `…132434-737-session.json` **`native-smoke-passed`, 7/7**: backend acredita antes de la ventana; identidad nativa, bloqueo de red externa (violación CSP acreditada) y activación previa a `bootstrap`; `bootstrap` aislado (fixture, 1 proyecto, 4 cuentas); cuenta explícita y cambio persistido; turno real al fixture con política `readOnly`/`never` y cuenta `codex-b`; denegación de operaciones fuera del contrato; interfaz real (6 grupos de radio con nombre accesible y un único punto de tabulación, flechas que cambian selección y foco, reglas CSS de 0049/0086/0037). Job Object: 27 procesos, 0 activos; puerto liberado. Captura `…-settings.png`: el intento de guardar la densidad se rechaza con «QA: ajuste no autorizado» (aislamiento, no defecto).

### Etapa C visual (perfil Light)

- Tipografías: `fsAllowList` (`visual-stage-c/isolation.mjs`) añade a `server.fs.allow` solo la carpeta `files` real de los tres paquetes `@fontsource-variable` importados, con comprobación de estructura y tipo; nunca `node_modules` completo ni el destino de la junction. Regresión nueva en `regressions.mjs` (15/15).
- Dos selectores de la auditoría, escritos sin haberse ejecutado nunca, no correspondían al producto: el modo rápido deshabilitado (correcto: con un modelo sin modo rápido está deshabilitado y lo explica) y las visualizaciones estáticas, que se muestran como código con «Vista previa» a petición y se abren en Workbench. La auditoría comprueba ahora la explicación del control deshabilitado y pulsa «Vista previa».
- Ejecución `output/qa/visual-stage-c/run-20261128-134259-461`: **`audit-finished`, 14/14 escenarios observados**, 0 errores de página, sonda de red externa bloqueada, Job Object con 0 procesos activos, Vite y navegador cerrados. Capturas revisadas: menú con 60 proyectos dentro de la ventana con desplazamiento interno (0049), vista previa HTML en Workbench, estado de error en inglés con acciones de recuperación, ajustes ES/EN. Sin regresiones observadas. Las capturas del recinto web no sustituyen la validación nativa (hecha aparte, arriba).

### Política de recursos (cambios mínimos y razonados)

- `rust-run` usa el perfil Build, como `rust-tests`: ejecuta el mismo binario de pruebas, con E/S de archivos, SQLite y Git (las lecturas de archivos detenían el perfil Run, pensado para la aplicación interactiva). El monitor autoriza `rust-run` en ese perfil.
- Build sostenido: con < 1.024 MiB, Pages/s ≥ 10.000 solo cuenta si hay escrituras de página. Sesiones reales `113457-944` y `114408-775` (rustc leyendo rlibs, 15-55 k páginas/s, 0 escrituras, > 2,7 GiB de margen comprometido) eran lecturas de archivos. La regresión `build-high-pages-tight-ram` (variante sintética sin escrituras a ~1 GiB) pasa a llamarse `build-high-pages-mapped-reads-near-1GiB` y espera `$null`; se añaden 4 casos (dos reales sin escrituras, el mismo con escrituras sostenidas y la RAM < 768 MiB), que siguen deteniendo. `resources.test.ps1`: **55/55**.
- Se conservan el suelo crítico, el agotamiento, las escrituras de página, la paginación con presión, la tendencia y el perfil estricto de Run. Varios intentos se detuvieron legítimamente (p. ej. 736 MiB con 2.993 lecturas duras/s) y se reintentaron solo con margen estable (espera de dos muestras ≥ 1,3-1,5 GiB libres, sin bucles ciegos).

### Telemetry & Analytics

- Contrato extremo a extremo cliente Rust ↔ Worker real ↔ SQL de D1 (SQLite en memoria) por loopback: ver `docs/telemetry-analytics.md`.
- Medición A/B del cliente (`telemetry::e2e_tests::medicion_ab_del_cliente_de_telemetria`, `rust-run -Filter`, sesión `output/qa/managed/preflight-20261128-133037-986-session.json`, datos en `output/qa/telemetry-ab/ab-20261128.json`):

| Métrica (60 s por fase, 5 eventos/s) | Analytics off | Analytics on |
|---|---|---|
| CPU del proceso | 15,6 ms (0,03 % de un núcleo) | 500 ms (0,83 % de un núcleo) |
| Conjunto de trabajo al final | 28,3 MiB | 32,0 MiB (+0,5 MiB durante la fase) |
| Almacenamiento | 0 B | 20 KiB (SQLite) |
| Actividad de red en segundo plano | 0 envíos | 12 POST, 12 lotes aceptados |
| Latencia de `ready` | — | 25 ms |

Metodología y límites: mismo proceso de pruebas y orden fijo (off y después on); la memoria inicial de la fase off incluye el arranque del runtime de pruebas; el envío se fuerza cada 5 s (producción: 15 min), así que la CPU y la red de la fase on son una cota superior; la recepción corre en otro proceso (no contabilizada); una sola repetición; mide el componente cliente, no la aplicación completa (WebView y agentes no participan). No se miden aplicación nativa completa ni arranque del ejecutable con Analytics activado, porque la compilación QA fuerza Analytics desactivado y la de distribución no incrusta endpoint.

### Resumen de validación final

| Comprobación | Resultado |
|---|---|
| Rust (`rust-compile` + `rust-run`, artefacto acreditado) | **199/199** (+1 medición `#[ignore]`), `output/qa/managed/preflight-20261128-132619-902` → `…132815-208` |
| Vitest secuencial | 60 archivos, **304/304** |
| TypeScript | **0** errores |
| Worker Analytics | **12/12** |
| Modelo del dashboard | **12/12** |
| Contratos del arnés (Node) | native-isolated: contract 14, monitor-phase 3, bridge 3; rust-artifact 4; managed-watchdog 8; protocol-oracles 4; native-qa-blocked 2; activity-qa-helpers 6; phase7-integration-helpers 7; system-tar 4; inspector 1 — **56/56**; visual-stage-c **15/15** |
| Política de recursos | **55/55** |
| Recinto nativo WebView2 | `native-smoke-passed` 7/7 |
| Etapa C Light | `audit-finished` 14/14 |
| `git diff --check` | exit 0 (solo avisos LF/CRLF) |

### Paquete definitivo sin firmar

`scripts/qa/managed-task.ps1 -Task release` → `task-passed` (`output/qa/managed/preflight-20261128-134442-663-session.json`; Job Object 77 procesos, 0 activos; sin `release-stage-*`).

| Comprobación | Resultado |
|---|---|
| Versión | 1.0.12 en `build.json`, en el recurso del ejecutable y en el instalador NSIS; identificador `dev.duovra.studio.beta` |
| Integridad | `SHA256SUMS.txt` 2/2 OK; ZIP extraíble; instalador NSIS reconocido; ambos `NotSigned` (no se firma) |
| Procedencia | `output/qa/release-provenance-1.0.12.json`: hash de 357 archivos fuente (src, src-tauri sin target, manifiestos, configuración, scripts/release, CHANGELOG), `sourceDigest` `43049ff2ec2696849e9b56ad04f1e37008eb32af2ef165a4ed5752e8ae282a36`, setup `3ae2713e…`, ZIP `85d1401e…`. Ningún archivo fuente es posterior al paquete. `build.json` solo registra commit base y «modified». |
| Endpoints de telemetría | Ausentes (`STUDIO_TELEMETRY_ENDPOINT`, workers.dev, cloudflareaccess: 0 coincidencias en el binario) |
| Mecanismos QA | Ausentes el puente CDP, `remote-debugging`, rutas `/__qa/`, el arnés de simulación y `exec_for_tests`. Quedan 5 cadenas inertes del guardián: nombres `DUOVRA_ISOLATED_QA_*` (la release se niega a arrancar si los recibe), el identificador QA y el marcador de la rama QA, inalcanzable sin el feature `qa-isolation`. |
| Instalación, desinstalación, arranque y conservación de datos al actualizar | **No ejecutadas.** El equipo tiene instalada `Duovra Studio Beta` con el mismo identificador y datos reales en `%APPDATA%\dev.duovra.studio.beta`; instalar o arrancar la release la sobrescribiría o migraría el perfil real al esquema 2. Windows Sandbox no está instalado y activarlo requiere administrador y reinicio (cambio de sistema no autorizado). Requiere un entorno desechable (Windows Sandbox o máquina virtual). |

El CHANGELOG no se modifica en este cierre: no hay cambios visibles nuevos respecto a sus notas y editarlo alteraría la procedencia del paquete.

### Estado final de la matriz

**79/87 corregidas y validadas** con ejecución real (más 0089, 0090 y 0091, validadas), **0 bloqueadas** y 8 corregidas pendientes de validación:

| ID | Tipo de pendiente | Motivo concreto |
|---|---|---|
| 0060 | Despliegue externo (no autorizado) | Worker de reportes; la lógica está cubierta por `report.test.ts`, pero falta su despliegue. **No es un defecto local.** |
| 0050 | Local, recorrido nativo | Requiere abrir cuatro vistas de Live Preview; el contrato aislado no permite servidores ni orígenes externos. Necesita un fixture de origen local permitido en el recinto. |
| 0085 | Local, recorrido nativo | Contabilidad de objetos remotos del inspector en una vista de Live Preview (misma limitación que 0050). |
| 0052 | Local, recorrido DOM | «Nueva conversación» desde el menú de proyecto con un worktree activo; el recinto tiene un solo proyecto sin worktrees. |
| 0073 | Local, recorrido DOM | Editor de cola con dos cuentas de destino. |
| 0074 | Local, recorrido DOM | Edición en curso durante el guardado del editor de cola. |
| 0071, 0081 | Local, arnés histórico | Los scripts `execution-queue-webview.mjs` y `agent-insights-webview.mjs` siguen bloqueados preventivamente hasta migrarlos al lanzador aislado (ya desbloqueado). |

Las siete pendientes locales son recorridos adicionales dentro del recinto nativo, que ya funciona; ninguna tiene un defecto conocido. DUO-AUD-0016 sigue como hipótesis.


## Relevo de cierre — 28/11/2026 (noche, Claude Code)

Continuación autorizada del cierre local, sin commits, push, firma, publicación, despliegues ni proveedores reales. Estado de partida recuperado de este registro y de `output/qa`: 79/87 validadas, 0060 externa y siete recorridos locales pendientes (0050, 0052, 0071, 0073, 0074, 0081, 0085).

### Cambios de este relevo

| Área | Cambio | Tipo |
|---|---|---|
| Puente CDP QA (`qa_isolation.rs`) | Lectura de líneas acotada (4 KiB para autenticarse, 1 MiB por petición) en lugar de `BufRead::lines()` sin límite; plazo de 5 s para autenticarse (una conexión muda ya no bloquea el puente); token comparado en tiempo constante; parámetros admitidos por método (`Runtime.evaluate` rechaza `includeCommandLineAPI`, que daba acceso a `copy()` sobre el portapapeles del sistema, y elegir contexto; la captura rechaza `clip` y `captureBeyondViewport`; teclado solo `keyDown`/`keyUp`/`rawKeyDown`/`char`); el puente termina y libera el puerto cuando se cierra su única sesión. El bucle pasa a `serve_bridge` para probarlo con TCP real. | Defecto real del arnés QA (no afecta a distribución) |
| Tolerancia de arranque WebView2 (`native-isolated/contract.mjs`, `launch.mjs`) | El monitor solo devuelve el primer motivo de `Get-StagePressure`: un `severe-paging` tolerado podía ocultar en la misma muestra contadores bloqueados (> 10 s, fallo del supervisor), compromiso ≥ 90 % o archivo de paginación agotado, y un `sustained-paging` podía deberse a escrituras de la muestra anterior. `startupBurst` vuelve a comprobar la muestra actual y las previas de la ventana. | Defecto real del arnés QA |
| Live Preview (`live_preview/mod.rs`) | Sin cambio de comportamiento: la decisión de expulsión (0050) pasa a `evictions` y la navegación del inspector (0085) a `relative_backend`, genérica sobre la llamada CDP, para ejecutarlas con un simulador. | Testabilidad |
| Recinto nativo | Pasos nuevos 0071 (cancelación directa sin cola: sin pausa ni encargos; el fixture recibe `turn/interrupt`) y 0081 (Workbench del último turno sin selector «Turno»). | Validación |
| Recinto web (Etapa C) | Cuenta sintética `qa-codex-b`, catálogo propio por cuenta, retenciones controladas de `agent_models` y `edit_queued_message` y registro acotado de llamadas. Recorridos 0073 (catálogo de la cuenta de destino y respuesta tardía descartada), 0074 (edición durante el guardado) y 0052 («Nueva conversación» del proyecto con un worktree activo). | Validación |
| Analytics | Medición nueva `telemetry::e2e_tests::medicion_costes_unitarios_de_telemetria` (`#[ignore]`): reposo con el intervalo de producción, evento aislado, ráfaga de 5 y ciclo de envío completo. | Medición |
| Documentación | `docs/qa/installer-validation-1.0.12.md`: bloqueo acreditado y procedimiento de la prueba del instalador. | — |

Regresiones nuevas: Rust `qa_isolation::tests::{el_puente_cdp_valida_los_parametros_de_cada_metodo, el_puente_cdp_limita_lineas_y_compara_el_token, el_puente_cdp_autentica_y_sirve_una_sola_sesion}` y `live_preview::tests::{el_limite_de_vistas_nunca_expulsa_ventanas_desacopladas, navegar_por_el_inspector_libera_todas_las_referencias_remotas}`; Node `contract.test.mjs` (7 aserciones nuevas de tolerancia) y `regressions.mjs` (grupo «recorridos F7»).

### Ejecuciones de este relevo (sobre el código final)

| Comprobación | Resultado | Evidencia |
|---|---|---|
| Rust (`rust-compile` + `rust-run`, artefacto acreditado) | **204/204** (199 previas + 5 nuevas), 2 mediciones `#[ignore]`; Job Object 559 procesos, 0 activos; TEMP corto retirado | `output/qa/managed/preflight-20261128-163105-595-session.json` → `…163326-631-session.json` |
| Medición de costes de Analytics | 20/20 lotes aceptados | `output/qa/managed/preflight-20261128-164047-862-session.json`, `output/qa/telemetry-ab/costs-20261128.json` |
| Recinto nativo WebView2 (Build + Run) | **`native-smoke-passed` 9/9** (7 anteriores + 0071 + 0081); 3 ráfagas de arranque toleradas con la regla corregida; Job Object 31 procesos, 0 activos; puerto del puente liberado | Build `output/qa/native-isolated/preflight-20261128-171622-495-session.json`; Run `…171923-078-session.json` (+ `-settings.png`, `-workbench.png`) |
| Worker Analytics / modelo del dashboard | **12/12** / **12/12** | `node --test services/analytics/worker.test.mjs`, `…/dashboard/model.test.mjs` |
| Contratos Node del arnés | **56/56** | los 11 archivos `*.test.mjs` de `scripts/qa`, `scripts/release` e inspector |
| Política de recursos | **66/66** (55 + 11 del perfil Light) | `scripts/qa/visual-stage-c/resources.test.ps1` |
| Regresiones Etapa C (Node) | **16/16** (15 + «recorridos F7») | `node scripts/qa/visual-stage-c/regressions.mjs` |

Intentos intermedios del recinto nativo conservados como evidencia: `…165844-947` (8/9; la conversación creada por IPC no existía en la interfaz) y `…170904-448` (8/9; Ctrl+N reutiliza correctamente el chat provisional vacío, así que la conversación se localiza ahora por el marcador del mensaje). No eran defectos del producto, sino del paso nuevo, que se corrigió antes del Run final.

Vitest (304/304) y TypeScript (0 errores) del cierre anterior siguen correspondiendo al código: este relevo no modifica `src/`.

### Auditoría del puente CDP

| Garantía | Estado |
|---|---|
| Exclusión de producción | `start_bridge` y `BRIDGE_METHODS` solo existen con el feature `qa-isolation`; el resto, solo con `cfg(test)` o el feature. Las variables `DUOVRA_ISOLATED_QA_*` no lo reactivan: `prepare` aborta si la identidad no es la QA y `production()` excluye esas variables. Comprobación en el binario de distribución: ver «Paquete» más abajo. |
| Autenticación, loopback, una sesión | Solo `127.0.0.1`; primera línea con el token; conexiones mudas cerradas a los 5 s; una segunda conexión nunca se sirve. |
| Métodos y parámetros | Lista cerrada de 4 métodos y de parámetros por método. |
| Tamaño y duración | 4 KiB / 1 MiB por línea; cada llamada CDP mantiene el límite de 20 s de `cdp::call`. |
| Secretos | El token se entrega a la página una sola vez, para `qa_activate`, cuando el puente ya está servido: no permite otra sesión. Los fixtures reciben un entorno limpio (`env_clear`). La frase anterior «el token nunca se expone a la página» era inexacta y queda corregida. |
| Alcance de `Runtime.evaluate` | Contexto principal de la interfaz propia (`tauri.localhost`); cualquier IPC que haga pasa por el contrato aislado (`authorize`), con perfil, SQLite, cuentas y ejecutables sintéticos; red externa bloqueada por CSP, proxy y resolución. Sin API de línea de comandos no hay `copy()`, `queryObjects` ni utilidades de consola. |
| Limpieza | Job Object sobre el proceso QA; el puente libera su puerto al terminar su sesión y el lanzador comprueba el puerto liberado. |

### Política de recursos

Se conservan el comportamiento adaptativo y todos los suelos. La tolerancia de 30 s (solo Run nativo, con `-Continue`) ya no puede silenciar agotamiento de RAM (< 1.024 MiB), compromiso crítico o ≥ 90 %, paginación con escrituras en cualquier muestra de la ventana, presión fuera de la ventana, fallos del supervisor (contadores > 10 s, monitor terminado o muestra inválida) ni incumplimientos del aislamiento (no pasan por el monitor). Ejecutados en este relevo: `resources.test.ps1` 66/66 y `contract.test.mjs` 14/14.

Ejecuciones detenidas legítimamente por el monitor (no son defectos):

- Etapa C `run-20261128-152044-884`: `ram-exhaustion-trend` (Vite + Chromium llegaron a 1.524 MiB propios y quedaron 405 MiB); 5 escenarios observados antes del corte.
- `rust-compile` `preflight-20261128-152655-869`: `build-ram-below-384` (rustc 1.219 MiB, 368 MiB libres).
- Preflight de Etapa C `preflight-20261128-151952-616`: ráfaga de 33.727 páginas/s sin escrituras (el perfil web es estricto a propósito; el reintento siguiente pasó el preflight).

Después, el equipo se mantuvo con 1,0-1,7 GiB disponibles durante más de 40 minutos (aplicaciones del usuario abiertas, incluido un juego), por debajo de lo que necesita rustc para la crate de pruebas. No se cerró ninguna aplicación del usuario. Rust y el recinto nativo se completaron más tarde, en cuanto hubo margen.

**Ajuste del perfil web Light en ejecución (a petición del usuario).** La auditoría web `run-20261128-180145-038` se detuvo en el arranque por `severe-paging` con 11.203 páginas/s y **0 escrituras** (716 MiB): lecturas de módulos mapeados de Vite/Chromium. En `resources.ps1`, solo para el perfil `light` en modo `runtime`, la paginación grave, la sostenida y la tendencia de RAM ya no detienen si en las muestras implicadas no hay escrituras de página y quedan ≥ 512 MiB. Siguen deteniendo: suelo de 384 MiB, compromiso crítico, cualquier escritura de página, RAM < 512 MiB, contadores lentos, CPU con presión y el aislamiento. El preflight y el perfil estándar no cambian. `resources.test.ps1`: **66/66** (11 casos nuevos, incluidos los reales).

El reintento inmediato `run-20261128-180329-299` se detuvo correctamente: el equipo partía de ~800 MiB con el 85 % de compromiso y, al crecer Vite + Chromium a 1.133 MiB, Windows empezó a **escribir páginas** (49 escrituras/s, 15.588 páginas/s, compromiso 90 %, 640 MiB). Es agotamiento real, y la regla que lo detiene se conserva a propósito.

### Telemetry: qué contiene la distribución

«Ausencia de endpoints de telemetría» es correcto, pero no significa ausencia de código: el módulo **está compilado** en la release (consentimiento, cola local y envío). Sin `STUDIO_TELEMETRY_ENDPOINT` en tiempo de compilación (el empaquetador lo elimina del entorno), `endpoint()` devuelve `None`, la instancia queda «no disponible», no se inicia el temporizador de envío, el hilo del worker queda bloqueado en su cola sin trabajo, no se genera identificador y no se puede aceptar. Lo inerte es la implementación, no su presencia.

### Analytics: interpretación de la medición A/B

La medición A/B (15,6 ms frente a 500 ms de CPU en 60 s) es una **carga acelerada**: 5 eventos por segundo (300 en total) y un envío forzado cada 5 s (12 POST), frente a 15 minutos en producción. Según el código:

- Cada ráfaga se agrupa en una transacción SQLite (`record_batch`, hasta 64 eventos) con `synchronous=FULL`, `journal_mode=DELETE` y `secure_delete=ON`: unas 60 transacciones durables en la fase activa.
- Cada ciclo de envío hace un latido, dos muestras de RAM/CPU del backend, el lote (con purga) y el acuse: unas 5 escrituras más el POST; 12 ciclos.
- Total: unas 120 transacciones durables por minuto, del orden de 4 ms de CPU por transacción incluida la E/S del sistema. El coste lo domina la durabilidad, no la serialización (lotes ≤ 32 KiB).

En uso normal los eventos dependen de acciones del usuario (envíos, vistas, errores) y el ciclo de envío ocurre cada 15 minutos; sin actividad no hay trabajo (el worker espera en su cola).

Medición de costes unitarios (`rust-run -Filter telemetry::e2e_tests::medicion_costes_unitarios_de_telemetria`, sesión `output/qa/managed/preflight-20261128-164047-862-session.json`, datos en `output/qa/telemetry-ab/costs-20261128.json`; CPU del proceso de pruebas, una repetición, resolución de `GetProcessTimes` de 15,6 ms, por eso se promedian 200/100/20 operaciones):

| Operación | CPU medida |
|---|---|
| Reposo con consentimiento, 30 s con el intervalo de producción | 0 ms (ningún cuanto de 15,6 ms) |
| Evento aislado (una transacción durable) | 5,4 ms |
| Ráfaga de 5 eventos (una transacción agrupada) | 6,2 ms |
| Ciclo de envío completo (latido, muestras, lote, POST loopback, acuse) | 25,8 ms; 20/20 lotes aceptados |
| Ida y vuelta por la cola del worker (descontada) | 0,08 ms |
| Almacenamiento local | 20 KiB |

Contraste con la A/B: 60 ráfagas × 6,2 ms + 12 ciclos × 25,8 ms ≈ 0,68 s, del mismo orden que los 0,5 s medidos. Extrapolación con supuestos explícitos (no medidos): una hora con 60 eventos aislados y 4 ciclos de envío ≈ 60 × 5,4 + 4 × 25,8 ≈ 0,43 s de CPU por hora (≈ 0,012 % de un núcleo); con 600 eventos/hora, ≈ 3,3 s/hora (≈ 0,09 %). La RAM adicional medida es ≈ 0,5 MiB. Arranque: `ready` tardó 25 ms en la A/B (una transacción); no se mide la aplicación nativa completa porque la compilación QA fuerza Analytics desactivado y la de distribución no incrusta endpoint. No se optimiza: el coste lo marca la durabilidad por evento real (`synchronous=FULL`), y reducir fsync o diferir escrituras cambiaría la persistencia y la integridad que exige el contrato; el reposo no genera actividad.

### Estado al cerrar este relevo

**83/87 corregidas y validadas** con ejecución real (79 anteriores + 0071 y 0081 en el recinto nativo + 0050 y 0085 con su lógica ejecutada en Rust, sin recorrido WebView2 complementario), **0 bloqueadas por defecto conocido**, y 4 pendientes:

| ID | Estado | Motivo |
|---|---|---|
| 0052, 0073, 0074 | Corregidas; recorrido DOM implementado y probado en aislamiento (`regressions.mjs` 16/16), **sin ejecutar en navegador** | La auditoría web necesita ~1,1-1,5 GiB propios; con las aplicaciones del usuario abiertas el equipo estuvo en 0,8-1,7 GiB disponibles y el último intento provocó escrituras de página reales (detenido). Ejecutar: `scripts/qa/visual-stage-c/launch.ps1 -Audit -Scene inicio -Projects 3 -Size 1366x768 -Lang es -Light` con ≥ 2 GiB disponibles. |
| 0060 | Corregida, validación externa | Despliegue del Worker de reportes, no autorizado. |

### Paquete

El paquete `output/distribution/Duovra-1.0.12-unsigned` (sourceDigest `43049ff2…`) **ya no corresponde al código**: este relevo modificó `src-tauri/src/qa_isolation.rs`, `src-tauri/src/live_preview/mod.rs` y `src-tauri/src/telemetry/e2e_tests.rs`, incluidos en el alcance de procedencia. En la distribución, el primero no se compila (salvo constantes de prueba) y el segundo es una extracción sin cambio de comportamiento, pero no se modifica el alcance para hacer coincidir un paquete obsoleto: hay que regenerarlo con `scripts/qa/managed-task.ps1 -Task release` (compilación release con LTO, la más pesada; requiere margen de RAM) y repetir las comprobaciones de versión, hashes, procedencia, endpoints y mecanismos QA.

## Cierre final — 28/11/2026 (noche)

A petición del usuario se dejó de esperar a umbrales de RAM que el equipo no alcanza con sus aplicaciones abiertas: las tareas se lanzan y el monitor decide.

### Perfil web Light (ampliado a petición del usuario)

En `resources.ps1`, solo para `light` en `runtime`: la paginación grave o sostenida, la tendencia de RAM, la tendencia de compromiso (si queda ≥ 1.024 MiB de margen) y el crecimiento propio ya no detienen mientras haya ≥ 384 MiB y < 1.000 escrituras de página/s, porque es Windows liberando memoria de otras aplicaciones. Siguen deteniendo: suelo de 384 MiB, compromiso crítico (≥ 95 % o margen < 768 MiB), escrituras intensas sostenidas (≥ 500/s en tres muestras, `sustained-page-writes`), escrituras ≥ 1.000/s con paginación grave, contadores lentos, CPU con presión y el aislamiento. Preflight, perfil estándar, perfil build y recinto nativo no cambian (las compilaciones se detuvieron antes por los suelos físicos, que se conservan). `resources.test.ps1`: **70/70**, con los casos reales de este relevo.

### Defecto nuevo encontrado por la auditoría visual

Con la interfaz en inglés, el aviso «Encargo actualizado» aparecía en español (también «Mensaje encolado» y el error de liberar una copia de fondo). Venía de 1.0.11 y es de la misma familia que 0077. Corregido con `tr()` y su traducción en `en.ts`; regresión `src/i18n/i18n.test.ts` «no deja avisos literales sin traducir». La captura final muestra «Task updated».

### Validación final (sobre el código definitivo)

| Comprobación | Resultado | Evidencia |
|---|---|---|
| Rust | **204/204** (+2 mediciones) | `output/qa/managed/preflight-20261128-163326-631-session.json` (sin cambios en `src-tauri` después) |
| Vitest (secuencial) | **305/305**, 60 archivos | `npx vitest run --no-file-parallelism` |
| TypeScript | **0** errores | `npx tsc --noEmit` y el build nativo |
| Recinto nativo WebView2 | **`native-smoke-passed` 9/9** | Build `output/qa/native-isolated/preflight-20261128-181603-447-session.json`, Run `…181754-104-session.json` |
| Etapa C Light | **`audit-finished` 17/17** (14 + 0073, 0074, 0052), 0 errores de página, red externa bloqueada, limpieza completa | `output/qa/visual-stage-c/run-20261128-181428-232` |
| Worker / dashboard | 12/12 / 12/12 | `node --test` |
| Contratos Node / Etapa C | 56/56 / 16/16 | — |
| Política de recursos | 70/70 | `resources.test.ps1` |
| `git diff --check` | sin errores (solo avisos LF/CRLF) | — |

Ejecuciones intermedias conservadas: auditoría web `run-20261128-180857-130` (17/17, antes de la corrección de i18n) y `…180145-038`, `…180329-299`, `…180733-095` (detenidas por el monitor antes del ajuste).

### Paquete definitivo sin firmar

`scripts/qa/managed-task.ps1 -Task release` → `task-passed` (`output/qa/managed/preflight-20261128-181844-510-session.json`; Job Object 82 procesos, 0 activos; sin `release-stage-*`).

| Comprobación | Resultado |
|---|---|
| Artefactos | `output/distribution/Duovra-1.0.12-unsigned/Duovra-1.0.12-windows-x64-setup.exe` (5.757.282 B, SHA-256 `790d809fa320a7a7980f8bc51320ba7274a39d23c5e94e39371fde02b025aace`) y `Duovra-1.0.12-windows-x64-portable.zip` (6.792.911 B, `e3c7f8ccfe123db532d9adfb3df80c98cec954ddb97dbc2a32fd46dab25f8346`) |
| Versión e identidad | 1.0.12 en `build.json` y en el recurso del ejecutable; `dev.duovra.studio.beta`; `NotSigned` |
| Integridad | `SHA256SUMS.txt` coincide; ZIP extraíble; su `duovra.exe` es idéntico al compilado |
| Procedencia | `output/qa/release-provenance-1.0.12.json`, regenerado con `scripts/qa/release-provenance.mjs` (mismo alcance de 357 archivos y mismo algoritmo que el anterior: SHA-256 de `ruta\0hash\n` ordenado). `sourceDigest` `85e04a92502dd908029063108d50b2efafb881baba916f996694a4bf91afed71`. Diferencias con el anterior: exactamente los 7 archivos modificados en este relevo; ninguno añadido ni retirado; ningún archivo fuente posterior al paquete. |
| Endpoints y QA | 0 coincidencias de `STUDIO_TELEMETRY_ENDPOINT`, `workers.dev`, `cloudflareaccess`, `api/v1/ingest`, `qa-cdp-bridge`, `remote-debugging`, `/__qa/`, `exec_for_tests`, `includeCommandLineAPI` ni mensajes del puente. Cadenas inertes del guardián: nombres `DUOVRA_ISOLATED_QA_*` (la release se niega a arrancar con ellos), el identificador QA y el error de `qa_attestation` fuera del recinto. |
| Instalación, actualización y desinstalación | **No ejecutadas** (ver `docs/qa/installer-validation-1.0.12.md`). |

### Estado final de la matriz

**86/87 corregidas y validadas** con ejecución real (0050 y 0085 con su lógica ejecutada en Rust; su recorrido WebView2 es complementario y no bloqueante). **Pendiente: 0060**, que necesita desplegar el Worker de reportes (no autorizado; su lógica está cubierta por `report.test.ts`). Sin incidencias bloqueadas por un defecto conocido. DUO-AUD-0016 sigue como hipótesis.

## Validación del instalador en Windows Sandbox — 28/11/2026 (noche, Claude Code)

Con Windows Sandbox habilitado por el usuario. Detalle, tablas y reproducción: [qa/installer-validation-1.0.12.md](qa/installer-validation-1.0.12.md). Evidencias: `output/qa/sandbox/` (`out-790d809f/` paquete anterior, `out/` candidato). Nada se ejecutó en el Windows anfitrión.

### Resultado

Instalación limpia (silenciosa e interactiva), actualización desde 1.0.10 (modo actualizador `/P /R /UPDATE`) y desde 1.0.11 (`/S`) con datos sintéticos, migración al esquema 2, respaldo premigración, `memory_deliveries`, aislamiento de cuentas, rollback seguro e inseguro, copia y restauración `.duovra`, bases futura y dañada, desinstalación con y sin borrado de datos, instalación con la aplicación abierta y ZIP portátil: **todo correcto**, con 0 filas perdidas o duplicadas en cada transición. Hechos relevantes para la publicación:

- 1.0.10 y 1.0.11 **abren sin avisar** una base de esquema 2, y 1.0.11 deja entonces de registrar entregas de memoria. El rollback exige restaurar el respaldo (procedimiento validado).
- 1.0.12 no rehace un `studio.pre-1.0.12.sqlite3.bak` existente: hay que mover el perfil, no copiar el respaldo dentro de él.
- Sin endpoint, el aviso de privacidad **se muestra** y «Continuar sin estadísticas» guarda `disabled` sin identificador. Decisión de producto pendiente (ver plan de publicación).
- El ZIP no aísla datos: comparte perfil con el instalado.

### Defectos nuevos

| Defecto | Causa | Corrección | Regresión |
| --- | --- | --- | --- |
| Aviso de privacidad en la esquina superior izquierda (primer arranque tras instalar o actualizar) | El reset de Tailwind anula el `margin: auto` del `<dialog>` modal | `m-auto` (y `mt-3` para el texto) en `TelemetryPrivacy.tsx` | `src/components/ui/dialogPlacement.test.ts` |
| Captura de Live Preview no centrada (desde 1.0.9) | Misma causa, encontrada por la regresión anterior | `margin: auto` en `.lp-capture-dialog` | La misma |
| Arnés QA: tras la orden de parada del monitor, cargo y rustc siguieron 6-9 minutos sin vigilancia (sesiones `194851-715`, `200042-692`) | libuv solo termina al hijo directo; cargo cuelga de la CLI de Tauri, sigue escribiendo en las tuberías heredadas y retiene `managed-task.mjs`, de modo que el Job Object no se cierra | `process.exit(process.exitCode)` tras persistir la evidencia | `scripts/qa/managed-task-exit.test.mjs` (reproduce la retención: 15 s frente a 2 s). Verificado en real: parada a las 20:14:39 y Job con 0 procesos a las 20:14:40 |

### Validación ejecutada en este relevo

| Comprobación | Resultado |
| --- | --- |
| Vitest | **317/317** (305 + 12 de colocación de diálogos), 61 archivos |
| TypeScript | 0 errores |
| Contratos Node del arnés | **59/59** (56 + 3) |
| Worker / dashboard Analytics | 12/12 / 12/12 |
| Regresiones Etapa C / política de recursos | 16/16 / **70/70** (sin cambios de umbrales) |
| DUO-AUD-0060 en local | `output/qa/reports-0060/check.mjs`: Worker base y 1.0.12 sobre SQLite real con `schema.sql`, D1 y R2, 20 casos. Base: 502 → 409 indefinido; 1.0.12: 502 → 201. Casos ambiguos e idempotencia, sin cambios |
| Rust | No se repite: este relevo no modifica `src-tauri` (204/204 del cierre anterior siguen vigentes) |

### Paquete

El paquete `output/distribution/Duovra-1.0.12-unsigned` (`790d809f` / `e3c7f8cc`, sourceDigest `85e04a92`) **ya no corresponde al código**: cambian `TelemetryPrivacy.tsx`, `live-preview.css` y `CHANGELOG.md`, y se añade `dialogPlacement.test.ts`. Se conservan como evidencia `output/qa/sandbox/in/v1012-790d809f/` y `output/qa/release-provenance-1.0.12-85e04a92.json`.

Regeneración con `managed-task.ps1 -Task release`: siete intentos detenidos por el monitor con causas reales y sin relajar ninguna protección. Sesiones `194851-715` y `201219-780` a `211401-766`: paginación grave o sostenida y compromiso sostenido; 420-750 MiB libres, margen de compromiso de 1,36-1,5 GiB o 2.365 lecturas duras por segundo, con unos 2 GiB propios de rustc con LTO; sesión `200042-692`: presión de compromiso sostenida. El equipo partía de 14,3-16,4 GiB comprometidos de 18,5 por las aplicaciones abiertas del usuario. Esa misma mañana pasó desde 14,0 GiB. No se cerró ninguna aplicación del usuario; solo se cerró el servidor de TypeScript de esta propia sesión.

Candidato validado en Sandbox: `src-tauri/target/release/bundle/nsis/Duovra_1.0.12_x64-setup.exe` (`fae50123…9d83`), de la compilación que terminó sin vigilancia. Incrusta el frontend actual (148/148 recursos con hash), pero **no es un paquete definitivo**. Pendiente: `scripts/qa/managed-task.ps1 -Task release` con más RAM libre y después `node scripts/qa/release-provenance.mjs <sesión> --write`. Para publicar no hace falta: el paquete publicable lo compila la CI firmada.

### Estado final de la matriz

Sin cambios: **86/87 corregidas y validadas**, 0060 corregida y contrastada en local (base frente a corrección sobre SQLite real), pendiente solo del despliegue autorizado del Worker. Los dos defectos visuales y el del arnés se descubrieron y corrigieron en este relevo, fuera de la numeración de la auditoría.

## Cierre de la preparación del lanzamiento — 28/11/2026 (noche, relevo Claude Code)

Analytics forma parte del lanzamiento público de 1.0.12 (no se aplaza). Orden definitivo A–E en [release-1.0.12-plan.md](historico/release-1.0.12-plan.md).

| Bloque | Cambio | Evidencia |
| --- | --- | --- |
| Aviso de consentimiento | Rediseño compacto («Ayúdanos a mejorar Duovra»), lima de marca `--brand-lime` en «Aceptar», gris secundario en «Continuar sin estadísticas», política resumida dentro del aviso, foco inicial sin preselección, Escape solo descarta en la sesión. Detalle en [telemetry-analytics.md](telemetry-analytics.md#aviso-de-consentimiento-1012). | QA visual 107/107 `output/qa/telemetry-notice/2026-11-28T22-23-01/` |
| Aparición única | Solo con Analytics configurado y decisión pendiente. Sin servicio no se guarda ninguna decisión (`Telemetry::set_consent`). | Rust `unconfigured_service_records_no_fictitious_decision`, `explicit_decisions_survive_restart_and_service_outage`; Vitest `telemetry.test.ts` (+7) y `telemetryNotice.test.ts` (+7) |
| Configuración de producción | `scripts/release/production-endpoints.mjs`; la build firmada exige el endpoint de Analytics; `release.yml` lo comprueba antes de compilar; `ci.yml` y `release.yml` ejecutan los contratos de Analytics. | `production-endpoints.test.mjs` 3/3 |
| DUO-AUD-0060 | Producción leída con Wrangler (solo lectura): versión activa `aa52f627…`, D1 `f1279f8f…`, sin R2. `services/bug-reports/wrangler.jsonc` privado preparado; `--dry-run` con bindings idénticos. Pendiente de autorización para desplegar. | `output/qa/reports-0060/dry-run` |
| Integración de `main` | `public/main` sigue en `04f0281` (solo documentación de 1.0.11). Fusión simulada sin conflictos. Sin ejecutar. | — |

**Resultados de este relevo** (sobre el código actual; sustituyen a los anteriores donde difieren):

| Suite | Resultado | Evidencia |
| --- | --- | --- |
| Rust (`rust-compile` + `rust-run`) | **206/206**, 2 mediciones `#[ignore]` | `output/qa/managed/preflight-20261128-222714-406-session.json` → `…222835-081-session.json`. Un primer intento (`…222441-254`) lo detuvo el monitor por paginación grave (657 MiB libres) mientras se ejecutaba en paralelo `npx wrangler`; se repitió sin solapamiento. |
| Vitest | **331/331** (317 + 14) | `npx vitest run` |
| TypeScript | 0 errores | `npx tsc --noEmit` |
| Node: Worker Analytics, dashboard y endpoints | **27/27** (12 + 12 + 3) | `node --test …` |
| QA visual del aviso | **107/107** | `output/qa/telemetry-notice/2026-11-28T22-23-01/results.json` |

Sin cambios ni repetición: política de recursos 70/70, recinto nativo 9/9, Etapa C y evidencias de Windows Sandbox (el aviso nuevo **no** se ha validado en Sandbox; queda para los artefactos firmados, fase E). Estado de las incidencias: 86/87 validadas; DUO-AUD-0060 validada en local y pendiente de despliegue y validación en producción (fase B).

**Paquetes.** El paquete local sin firmar (`790d809f`) y el candidato validado en Sandbox (`fae50123`) quedan **desactualizados** por los cambios de este relevo en `src/` y `src-tauri/src/telemetry.rs`. No se regeneran en local (8 GB de RAM; siete paradas previas por presión real): los artefactos finales los genera la CI firmada.

## Cambio de modelo de telemetría — 29/11/2026

Cambio de requisitos autorizado por el responsable: recopilación automática de las métricas con un aviso informativo único **en la medida en que exista base jurídica**; se mantiene el consentimiento para lo que lo requiera. Detalle técnico y revisión jurídica por métrica en [telemetry-analytics.md](telemetry-analytics.md#modelo-de-recopilación-por-régimen-cambio-de-requisitos-29112026). Las 15 métricas, agregaciones, histogramas, dashboard, PWA, Worker, D1, Access, deduplicación, reintentos, límites, retención y validación se conservan sin cambios; no se amplían las categorías de datos.

| Bloque | Cambio |
| --- | --- |
| Cliente Rust (`src-tauri/src/telemetry.rs`) | Régimen por métrica (`Metrics`, `AUTOMATIC_ELIGIBLE`, `STUDIO_TELEMETRY_AUTOMATIC` con fallo cerrado), tablas `automatic` y `session`, aviso informativo registrado aparte del consentimiento (`telemetry_acknowledge_notice`), oposición con marcador (`telemetry_set_objection`), rechazo previo conservado como oposición, identificador único por perfil y rotación a 390 días, estado `service`/`mode`/`notice`/`automatic`. |
| Frontend | `src/lib/telemetry.ts` (estado normalizado y compatible, `telemetryCollecting`, `acknowledgeTelemetryNotice`, `setTelemetryObjection`), `TelemetryPrivacy.tsx` (modo informativo con un único «Continuar» de ancho completo; Ajustes con información completa y oposición), `telemetry-notice.css`, 50 textos EN nuevos. |
| Release | `services/analytics/legal-basis.json`, `scripts/release/telemetry-regime.mjs` (+ prueba), `build-windows.mjs` (régimen solo en la build firmada, heredado descartado), pasos en `release.yml` y `ci.yml`. |
| Documentación | `privacy.md` ES/EN 1.1, `telemetry-analytics.md`, `release-1.0.12-plan.md`, `qa/installer-validation-1.0.12.md`. |

**Resultados sobre el código nuevo** (sustituyen a los anteriores en las suites afectadas):

| Suite | Resultado | Evidencia |
| --- | --- | --- |
| TypeScript | 0 errores | `npx tsc --noEmit -p .` |
| Vitest | **344/344** (331 + 13); una expectativa ajustada por el cambio autorizado (`<PolicyDetails />` ahora recibe el régimen) | `npx vitest run` |
| Node: Worker, dashboard, endpoints y régimen | **33/33** (12 + 12 + 3 + 6) | `node --test …` |
| QA visual del aviso | **182/182** (107 + 75 del modo informativo) | `output/qa/telemetry-notice/2026-11-29T00-41-12/results.json` |
| Rust | **No ejecutada.** `rust-compile` detenido cuatro veces por la guarda de recursos antes de terminar la compilación (sin errores de compilación registrados hasta la parada): `build-ram-below-384`, `severe-paging` (dos) y `build-sustained-commit-pressure` (445 MiB libres, 94 % de compromiso por las aplicaciones abiertas). No se relajó la guarda ni se cerró ninguna aplicación. Pendiente: `rust-compile` + `rust-run` con margen de RAM, incluidas las 10 pruebas nuevas del régimen. | `output/qa/managed/preflight-20261128-230619-240`, `…231317-431`, `20261129-004317-746`, `…004722-567` (`-session.json` y `-resources.jsonl`) |

Sin repetir (el cambio no los afecta): política de recursos 70/70, Etapa C, recinto nativo, Sandbox e instalador. Estado de las incidencias sin cambios: 86/87 validadas; DUO-AUD-0060 validada en local, pendiente de despliegue. Los resultados Rust 206/206 anteriores **no** acreditan este código.

### Cierre técnico — 29/11/2026 (continuación)

- **Rust:** un quinto intento (`preflight-20261129-005050-002`, `severe-paging`, 643 MiB libres y 92 % de compromiso) y un sexto (`preflight-20261129-005319-974`, `severe-paging`, 518 MiB libres) se detuvieron igualmente por la guarda; no se añadió ningún umbral ni se relajó ninguna protección. La validación queda preparada en GitHub Actions: `ci.yml` ejecuta la suite completa y un paso dedicado `cargo test --lib telemetry::` en `windows-2025`, sin secretos; requiere autorizar commit y push.
- **Contratos Node:** 36/36 (33 + 3 del nuevo `scripts/release/analytics-config.test.mjs`), también añadido a `ci.yml` y `release.yml`.
- **Sin cambios de interfaz ni de cliente** en esta continuación: Vitest 344/344, TypeScript y QA visual 182/182 siguen siendo los resultados sobre el código actual (no se repitieron).
- **DUO-AUD-0060:** el `--dry-run` del 28/11 (23:31) es posterior al último cambio de `services/bug-reports/worker.ts` (27/11; SHA-256 `bf70fe06b1559643…`); sigue vigente y no se repitió.
- Guía de puesta en producción: [production-setup-1.0.12.md](production-setup-1.0.12.md).

### Validación Rust local completada — 29/11/2026 (séptimo intento)

Autorizado por el responsable: liberar memoria cerrando aplicaciones prescindibles antes de compilar. **No se modificó la guarda de recursos** ni ningún umbral; la política de recursos 70/70 sigue intacta.

**Liberación de recursos** (evidencia en `output/qa/resource-release/`: `before.json`, `after.json`, `closed-apps.json`, `closed-node.json`):

| Medida | Antes | Después |
| --- | --- | --- |
| RAM física libre | 1.009 MiB | 2.083 MiB |
| Memoria comprometida | 16.454 / 18.481 MiB (89 %) | 11.554 / 18.481 MiB (63 %) |

- Cerrados: Steam (cierre propio con `-shutdown`), Configuración (cierre normal); Roblox, Epic Games Launcher y servicios EOS, Spotify (Game Bar), Razer Synapse, Edge en segundo plano (sin ventanas) y Lenovo Service Bridge, terminados por PID verificado tras ignorar la petición normal (no tenían ventanas ni pidieron confirmación): 29 procesos, ≈1,3 GiB privados.
- Servidores TypeScript (tsserver) y MCP de Playwright de **otras** sesiones de Claude Code, identificados por su cadena de procesos: 17 procesos, ≈2,2 GiB privados. Se conservaron Claude, esta sesión y sus herramientas, la aplicación de Codex, Defender y los servicios del sistema.
- No se detuvo `vmmemCmZygote` (≈0,8 GiB, contenedor de Windows Sandbox gestionado por `CmService`): requiere administrador y modificar un servicio.
- Sin procesos residuales de Cargo, rustc, Vite ni Duovra antes de compilar.

**Resultados:**

| Tarea | Resultado | Recursos | Evidencia |
| --- | --- | --- | --- |
| `rust-compile` (incremental, `CARGO_BUILD_JOBS=1`, offline, sin `cargo clean` ni cambios en `Cargo.lock`) | `rust-compile-passed`; `Finished test profile` en 59,13 s (104 s supervisado). Sin errores; un aviso preexistente (`qa_isolation::Session::bridge_port` sin leer). Job Object: 39 procesos, 0 activos | mín. 742 MiB libres, compromiso máx. 13.582 MiB (73 %), 0 escrituras de página | `output/qa/managed/preflight-20261129-010029-445-session.json` |
| `rust-run` (artefacto acreditado, sin recompilar) | `task-passed`: **216 superadas, 0 fallidas, 2 ignoradas** (`medicion_ab_del_cliente_de_telemetria`, `medicion_costes_unitarios_de_telemetria`), 96 s. Job Object: 559 procesos, 0 activos; TEMP corto retirado; scratch de sesión retirado | mín. 2.054 MiB libres, compromiso máx. 63 %, 0 escrituras de página | `output/qa/managed/preflight-20261129-010220-999-session.json` |

Procedencia del ejecutable: `duovra_lib-tests.exe` SHA-256 `f23edc693bf2d0ad90a63c09dc37ce9af18705a9561f3296e64e9cce20137982`, rama `feat/duovra-1.0.12`, HEAD `9b03151`, `sourceHash` `573f14ae…d29e`, configuración `cargo-test-no-run-single-job-v2`, producido por la sesión `preflight-20261129-010029-445`.

Las 10 pruebas nuevas del régimen, todas `ok`: `automatic_set_fails_closed_and_keeps_the_fifteen_metrics`, `informative_notice_is_never_recorded_as_consent`, `objection_stops_collection_and_clears_local_data`, `material_change_reinforms_once_and_pauses_automatic_collection`, `hybrid_regimes_share_one_identifier`, `automatic_identifier_rotates_after_its_lifetime_without_counting_an_installation`, `automatic_regime_end_to_end_once_per_profile`, `previous_refusal_is_kept_as_objection_not_as_new_authorization`, `unconfigured_service_shows_no_informative_notice`, `consent_only_build_rejects_notice_and_objection`. Siguen pasando las anteriores de persistencia, reintentos, deduplicación, sin conexión, caídas del servicio y `https_only_and_debug_excluded`.

No hubo correcciones de código: no se repitieron Vitest (344/344), TypeScript, QA visual (182/182) ni contratos Node (36/36). `git diff --check` sin errores. Sin procesos huérfanos ni directorios `dqa-*` al terminar. **Rust queda validado en local sobre el código actual**; la CI de `ci.yml` se conserva como comprobación adicional.

## Despliegue de reportes y Analytics — 29/11/2026 (Claude Code, autorizado)

**DUO-AUD-0060: validada en producción.** `duovra-bug-reports` versión `97f86d14-eb77-47c9-8bcb-f29172faa17c` subida sin tráfico, probada en su URL de versión (GET 405, `POST {}` 400, `text/plain` 415) y promovida al 100 %. En producción: mismas respuestas; reporte sintético identificable `[QA sintetico] DUO-AUD-0060…` → 201 con incidencia #7; reenvío del mismo UUID → 200 con #7; fila en D1 con `issue_number=7`; incidencia cerrada como «not planned». Mismo contrato y ruta que 1.0.10/1.0.11. La rama del fallo de borrado no se provoca en producción (acreditada en local). Rollback `aa52f627…` verificado como versión anterior y no necesario. Estado de la auditoría: **87/87 corregidas y validadas**.

**Analytics: infraestructura desplegada con la recepción cerrada.** Detalle en [telemetry-analytics.md](telemetry-analytics.md#despliegue-de-producción-29112026). Validación: Node 45/45 (Worker 13, Google 5, modelo 12, config 6, endpoints 3, régimen 6), smoke del panel en Edge 1/1, recepción sintética en un entorno QA aislado en Cloudflare 16/16 y agregación sobre esos datos 9/9 (`output/qa/analytics-deploy-1012/`); el entorno QA se borró. No se recompiló Rust: el cliente no cambia (el endpoint se incrusta en la build firmada).

## Analytics v2 — anonimización desde el origen (29/11/2026, tarde, Claude Code)

Decisión del responsable que sustituye la aceptación obligatoria. Detalle técnico y jurídico en [telemetry-analytics.md](telemetry-analytics.md); política en borrador v2 en [privacy.md](privacy.md). Las 87/87 incidencias de Stability & Quality y sus evidencias no cambian.

- Cliente sin identificadores (instalación, usuario, sesión, equipo); agregados diarios con histogramas; solo días cerrados; instalaciones activas por contribución local limitada (1/día, 1/mes); lotes `automatic`/`optional` separados; UUID aleatorio por lote solo para deduplicar (≤ 8 días en el equipo, 10 en el servidor); migración de perfiles v1 que conserva rechazos.
- Worker/D1: contrato v2 que rechaza v1 y campos identificativos; totales sumados al recibir; recibos de 10 días; umbral de publicación de 3; sin consulta horaria. Producción migrada (D1 vacía comprobada antes) y desplegada con la recepción cerrada.
- Aviso: dos opciones del mismo tamaño y estilo; sin «Continuar» como consentimiento; Escape solo oculta en la sesión; el rechazo no se repite.
- Publicación: la build firmada solo incrusta el endpoint con los cuatro requisitos generales cumplidos; hoy queda inerte.
- Validación: Node 45/45, smoke del panel en Edge, Vitest 346/346, tsc 0, QA visual 258/258 (`output/qa/telemetry-notice/2026-11-29T15-21-02/`), Rust en GitHub Actions (ver PR #24).
- Seguridad: corregidas 6 alertas de CodeQL (expresión de hostnames sin escapar en `analytics-config.mjs` y comparaciones de URL por subcadena en pruebas y QA).


## Cierre de 1.0.12: privacidad, web y apertura de Analytics (29/11/2026)

| Comprobación | Resultado | Evidencia |
| --- | --- | --- |
| Web sin Vercel Analytics ni Speed Insights | Dependencias y componentes eliminados. Web Analytics desactivado en el proyecto de Vercel. 0 peticiones a otros orígenes en `/` y `/privacidad` (Playwright) | `duovra-web-prototype` 67fcc31 |
| Web en Cloudflare Pages | `duovra.pages.dev`: `/`, `/en`, `/privacidad` y `/en/privacy` 200; `/nope` 404; cabeceras de seguridad. `qa:release` correcta en ES/EN | 70f1731, 99796bf, dbc3c85 |
| Dirección anterior | `duovra.vercel.app` → 308 a `duovra.pages.dev` con la ruta conservada | curl |
| Política publicada | v2.1 completa en ES/EN; la app abre la URL según el idioma | `legal-basis.json` (`privacyPolicyPublished`) |
| QA sintética: recepción | 17/17. 202; reintento idéntico y reordenado sin duplicar; 409; 400 (campo identificativo, día futuro, métrica optativa en lote automático, histograma con valor); 415; 413; 405; 404 de estadísticas en la ingestión; ráfaga de 30 → 7 × 202 y 23 × 429 | `output/qa/analytics-synthetic/ingest-phase.log` |
| QA sintética: agregación, deduplicación, umbral y API | 15/15. Recibos 12/12 sin contenido ni emisor; sumas, ámbitos y activas día/mes; histogramas; 403 sin sesión o con firma alterada; umbral 3; sin UUID, correos ni hashes | `verify.json` |
| Visualización del panel | Sesión sintética en el panel de QA. Activas 3, aperturas 10, arranque ≈ 875,5 ms, RAM ≈ 384,5 MiB, CPU ≈ 3,5 %, coherentes con las cubetas enviadas. Corregido un texto heredado de v1 («filtro de 24 horas») | `qa-dashboard*.png` |
| Apertura en producción | `--check-split --open` válido; `INGEST_ENABLED=true`; ingestión 400 ante un lote inválido (antes 503), 405 a GET; panel 403 sin sesión; D1 de producción 0/0/0 (sin datos sintéticos) | curl, wrangler |
| Contratos y suites | Node 46/46 (incluida la apertura explícita), TypeScript 0, Vitest 346/346 | local |

No verificado aquí: descargas de GitHub en el panel de QA («No disponible» por el cupo anónimo de la API, conocido). Sin `GITHUB_TOKEN` no hay cifra.

## Publicación (29/11/2026)

Release v1.0.12 publicada como *latest* (205361b). Validación de los artefactos firmados en Windows Sandbox y actualización real desde 1.0.11 por el canal público: correctas. Dos escenarios no concluyentes, no contabilizados. Detalle: [release-1.0.12-publication.md](historico/release-1.0.12-publication.md).
