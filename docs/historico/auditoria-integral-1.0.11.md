# Duovra 1.0.11 — Auditoría integral continua (Etapa A)

## 1. Resumen ejecutivo
Auditoría iniciada el 27/11/2026. Exclusivamente detección y documentación. Primera pasada de código completada; Etapa A cerrada (véase §18). Ochenta y seis incidencias confirmadas, treinta y dos con comprobación dinámica aislada de componentes o mecanismos; una hipótesis pendiente. Iteraciones 3–5: planes y preguntas, eventos tardíos, streaming y capacidades, importación, worktrees, Live Preview, Activity Center, cuotas, notificaciones y cobertura QA.

## 2. Commit y entorno auditado
- Referencia: tag local `v1.0.11`, commit `9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e`.
- Worktree `Duovra-1.0.11`, rama `docs/release-1.0.11-published`, HEAD inicial `efd867b7d4107e3bf203272c5fb968a8fd23466d`, limpio antes de iniciar. Diferencias frente al tag: solo tres documentos (distribution, release-validation y release-web-plan); diff de src, src-tauri, scripts, services, .github y manifiestos npm vacío.
- El directorio principal corresponde a otra rama y contiene cambios ajenos; se conserva intacto.
- Windows, Node v22.15.0; node_modules/vitest existente. Espacio inicial C: 37 256 167 424 bytes, G: 35 393 355 776 bytes. Sin instalaciones ni nuevos targets.
- Arquitectura: Tauri 2 / WebView2, React 19, TypeScript, Zustand, Vite, SQLite rusqlite bundled, Tokio. IPC invoke y eventos run-event; adaptadores Claude stream-json y Codex App Server JSON-RPC por stdio; persistencia y contexto compartido; selección manual. Servicio separado de informes de errores (worker y esquema SQL).
- Fuentes del inventario: git ls-tree -r --name-only v1.0.11, docs/architecture.md, AGENTS.md, package.json, Cargo.toml. Evidencia histórica de publicación en docs/release-1.0.11-validation.md:65-80; no se revalidó externamente en esta iteración.

- Verificación de referencia reiterada en iteración 4: tag resuelve 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e; HEAD efd867b7d4107e3bf203272c5fb968a8fd23466d, merge-base --is-ancestor exit 0. Solo tres documentos modificados frente al tag (distribution.md, release-1.0.11-validation.md, release-1.0.11-web-plan.md); diff funcional vacío. La documentación de HEAD puede ser posterior y se distingue del código publicado.

## 3. Estadísticas acumuladas
- 475 archivos versionados inventariados; revisión inicial íntegra de backup.rs, backups.ts y backups.test.ts, ampliada a archivos de proyectos, preferencias, visualizaciones y widgets (véase registro); numerosos recorridos transversales parciales. No se calcula un porcentaje de líneas auditadas. El inventario no equivale a cobertura.
- Confirmados: P0: 0; P1: 6; P2: 42; P3: 38; P4: 0. Total: 86. Pendientes: 1 (0016); descartados: 0 incidencias numeradas. Categorías sin duplicados: backup/restore 3 (0001,0002,0004); cuentas/aislamiento 3 (0003,0007,0059); memoria/objetivos/contexto y sesiones 6 (0005,0006,0010,0012,0072,0075); borradores/mensajes/streaming 7 (0008,0009,0011,0023,0069,0074,0079); transporte/compactación/procesos 4 (0013,0014,0017,0022); exportación 2 (0015,0058); planes/interacciones 6 (0018,0019,0021,0029,0032,0070); importación 3 (0020,0056,0057); capacidades 4 (0024,0025,0067,0073); proyectos/worktrees 10 (0026,0027,0034,0035,0036,0052,0062,0063,0064,0080); Live Preview 9 (0028,0038,0041,0045,0050,0051,0084,0085,0087); Activity Center y actividad de turno 3 (0042,0078,0086); Workbench/diffs 3 (0037,0048,0054); cierre nativo 1 (0039); QA 5 (0030,0047,0071,0081,0082); cuotas 1 (0031); privacidad de notificaciones 1 (0033); distribución/reportes 3 (0040,0044,0060); accesibilidad 2 (0043,0049); diálogos/concurrencia 1 (0046); internacionalización 1 (0053); adjuntos 1 (0055); estadísticas/fechas 1 (0061); navegación/búsqueda 1 (0065); permisos/revisión 1 (0066); persistencia/ciclo de vida frontend 1 (0068). rendimiento gráfico 1 (0076); preferencias/escalado 1 (0077); privacidad de diagnósticos 1 (0083). Confirmados por código 86, treinta y dos con comprobación dinámica aislada de componentes o mecanismos (0001,0004,0005,0006,0012,0017,0027,0029,0031,0032,0045,0046,0052,0054,0058,0059,0060,0061,0062,0065,0066,0067,0069,0072,0073,0074,0075,0076,0077,0078,0079,0082); reproducción integral 0.
- Pasada integral única en curso (decisión actualizada del usuario): integrar lógica funcional, concurrencia, persistencia, seguridad, interfaz/accesibilidad, rendimiento estructural, integración, QA/distribución y contrastación crítica. Sustituye las diez pasadas generales inicialmente planteadas. Al completar efectivamente todos los módulos relevantes, consolidar resumen, estadísticas, matriz, pendientes dinámicos y escenarios prioritarios de rendimiento e interfaz; finalizar el bucle. No iniciar esas auditorías específicas ni otra pasada hasta recibir instrucciones posteriores.

## 4. Matriz de cobertura histórica (actualización nominal en §18)
Cada grupo corresponde a rutas disjuntas del árbol del tag. Los recuentos incluyen pruebas y recursos del grupo; binarios, imágenes, lockfiles y otros generados se inventarían, pero no se revisan manualmente línea por línea. Estado I = inventariado, R = revisión parcial, C = revisión de código inicial completada (no implica reproducción o cobertura de todas las perspectivas). Se registran archivos concretos y límites debajo de la matriz.

| Grupo | Archivos | Estado | Funciones / alcance |
|---|---:|---|---|
| src (raíz) | 2 | R | App: arranque, efectos, idioma y reducción de movimiento |
| src/assets | 1 | I | Recursos gráficos |
| src/components/activity | 1 | R | ActivityCenter.tsx completo revisado, proyección de runs/colas/insights, navegación, progreso y suscripciones; validación visual real diferida |
| src/components/chat | 9 | R | Messages e Interactions; ChatView, ConversationSearch y TurnActivity recorridos de búsqueda/scroll/revelado; DOM pendiente |
| src/components/composer | 11 | R | QueueTray, GoalCapsule, envío/adjuntos, PermissionMenu, ReviewPopover, ModelPicker, EffortMenu, ComposerSuggestions y primaryAction recorridos; visual/combos pendientes |
| src/components/context | 3 | R | ContextDialogs/MemoryManager, ContextIndicator y MessageMenu: persistencia, compactación y consultas; visual/combos pendientes |
| src/components/distribution | 4 | R | Actualizador, reportes y transporte nativo revisados; plugin upstream y QA real pendientes |
| src/components/livepreview | 5 | R | PreviewTools: inicio/parada de servidores; inspector y ventana independiente pendientes |
| src/components/mascot | 8 | C | Motor completo, host, estados y pruebas leídos; visual/medición nativas pendientes |
| src/components/panel | 5 | R | WorkbenchTabs, distribución, foco, FileView y caché de resaltado recorridos; archivos/diffs parcialmente revisados |
| src/components/projects | 1 | C | ProjectsView revisada; integración y QA visual pendientes |
| src/components/sessions | 3 | R | SessionDialogs: bifurcar, exportar, importar y archivadas; IPC y DB de importación; dinámica pendiente |
| src/components/settings | 6 | R | BackupCard, cuota Claude, cuentas, preferencias de notificación/fondos y AgentCapabilities; resto parcial |
| src/components/shell | 6 | R | WindowControls: cierre y flush; resto pendiente |
| src/components/sidebar | 2 | R | Navegación, acciones de proyecto/worktree, accesibilidad parcial |
| src/components/ui | 9 | R | Controles segmentados, confirmación, popovers y foco; CommandPalette/acciones/búsqueda revisados |
| src/components/visual | 5 | R | Renderizado y visor HTML/SVG/Mermaid; validación nativa pendiente |
| src/components/widgets | 9 | R | Contrato, sesión, controles y render; QA nativa pendiente |
| src/components/worktrees | 2 | R | Ambos archivos revisados estáticamente; creación, importación, retirada, reparación, status e integración, fallo parcial 0080; comprobación Windows real diferida |
| src/dev | 1 | C | mockTauri.ts completo; transporte y alcance de persistencia revisados; no ejecutado en nativo |
| src/hooks | 6 | R | Preferencias, apariencia, layout, catálogo y useActivity; pruebas de interacción nativa pendientes |
| src/i18n | 4 | R | Catálogo, cambio de idioma y límites de prueba |
| src/lib | 88 | R | backups.ts y backups.test.ts revisados; IPC parcial; resto pendiente |
| src/state | 11 | R | store.ts: persistencia, cuentas, cola, cierre, interacciones y notificaciones; activityCenter.ts revisado completo; context.ts: memoria/objetivos; restante pendiente |
| src/styles | 21 | R | Graphite Glass, controles, menús y adaptación parcial |
| src/test | 4 | R | aud001-repro y effectCleanup leídos; locale y fixture restantes |
| src-tauri/src (raíz) | 14 | R | backup.rs y notify.rs revisados; detect.rs y util.rs leídos completos; db.rs, lib.rs, commands.rs, importer.rs, export.rs, workspace.rs parciales |
| src-tauri/src/agents | 10 | R | mod/queue/context/shared_context: persistencia y entrega parciales; codex/claude: inicio, transporte, compactación y eventos parciales; capabilities.rs leído completo, interacciones parciales; insights.rs y proyección de tareas/subagentes leídos |
| src-tauri/src/db | 10 | R | DDL de los nueve módulos/raíz y migraciones de columnas comprobadas en SQLite; recorridos de cola, memoria, sesiones, interacciones, insights parciales; operaciones de worktrees parciales; prompts/instructions históricos, background_images e insights revisados |
| src-tauri/src/live_preview | 4 | R | server.rs: ciclo de vida/recursos; mod.rs: inicio/cierre; CDP y navegación pendientes |
| src-tauri (resto) | 26 | R | Manifiestos, capabilities, build.rs y manifiesto Windows revisados; Cargo.lock contrastado por estructura y origen; recursos binarios inventariados |
| scripts (raíz) | 5 | C | tauri, brand, cargo-env, link-skills y personal-beta-config; ejecución no autorizada |
| scripts/qa | 78 | R | Configuraciones QA JSON completas, protocolos planificación/instrucciones/control y mock revisados; helpers fases 6–7 y execution-queue contrastados; scripts visuales, históricos y portables residuales pendientes según relación nominal |
| scripts/release | 2 | C | Empaquetado, firma, inventario/licencias y staging revisados; artefactos reales no probados |
| services/bug-reports | 3 | C | Worker, esquema, configuración y consumidor revisados; ejecución aislada con mocks, no servicio real |
| .github (raíz) | 2 | I | Funding y PR template |
| .github/ISSUE_TEMPLATE | 3 | I | Reportes |
| .github/workflows | 2 | C | CI y release revisados; entorno remoto no validado |
| raíz | 15 | R | package.json, package-lock.json, tsconfig.json, vite.config.ts, index.html y .gitignore revisados; textos legales/documentación no equivalen a código |
| assets | 12 | I | Marca y referencias |
| public | 16 | I | Fondos y licencias |
| docs | 46 | R | Arquitectura, contratos de visualizaciones/worktrees y QA parciales |
| **Total** | **475** | **I/R/C** | Inventario completo; revisión inicial en curso |

### Registro de archivos y recorridos
Inventario inicial: todas las rutas del árbol del tag identificadas por el comando anterior. Ningún recorrido completo todavía. Áreas transversales pendientes: proyectos, worktrees, archivos, sesiones, historial compartido, proveedores, cuentas, modelos, permisos, cola, cancelación, steering, Context Engine, compactación, objetivos, planificación, preguntas, subagentes, comandos, Activity Center, Workbench, Live Preview, backup/restore, actualización, rendimiento, accesibilidad, seguridad, i18n, QA y distribución. Revisar infraestructura histórica de Instructions Center y prompts sin confundir datos conservados con código muerto.

Bloque 2: recorrido estático BackupCard → IPC → backup_create / backup_pick_restore / backup_confirm_restore → write / stage → Db::open / apply_pending → finish / rollback. Archivos completos: src-tauri/src/backup.rs (1–747), src/lib/backups.ts (1–63), src/lib/backups.test.ts (1–40). Parciales: src-tauri/src/db.rs:1–56,175–220,372–490,1032–1065; agents/mod.rs:465–525; commands.rs:19–46; src/components/settings/SettingsView.tsx:1148–1197; referencias en lib.rs, ipc.ts y store.ts localizadas por rg; docs/distribution.md:29–45. Quedan pendientes recuperación de interacciones tras restore, adjuntos y recursos externos, verificación dinámica y pruebas de fallo de disco/arranque. No se considera cerrado el dominio de persistencia.

### Iteración 2 — cobertura por recorrido y perspectiva
S = análisis estático de rutas y contratos; D-SQL = reproducción aislada SQL/archivos; P = parcial; no equivale a test Tauri ni a proveedor real.

| Recorrido | Archivos y regiones examinadas | Perspectiva y estado |
|---|---|---|
| Migración y arranque | db.rs:292–395,397–479,491–529; db/insights.rs:10–55; fixture schema-1.0.10.sql | S + D-SQL (0001,0004); transacción IMMEDIATE para esquema, PRAGMA foreign_keys, bloqueo de instancia, rollback. Pendiente: todos los esquemas secundarios y pruebas históricas completas |
| CRUD y mensajes | db.rs:534–744,795–994; commands.rs:48–143,175–188; agents/mod.rs:530–664,699–811,952–1032; store.ts:344–381,845–1075,1288–1413; Messages.tsx:333–356 | S/P: creación, actualizaciones, persistencia final, borradores, eliminación y filtrado runId. 0007–0011. Pendiente: carreras de lectura/caché, eventos tardíos, adjuntos y proceso completo |
| Cola y recuperación | db/queue.rs:121–399,403–553; agents/queue.rs:51–236,274–398; QueueTray.tsx:35–115; store.ts:887–943 | S/P: reserva, pausa, revisión, captura de identidad, despacho y recuperación. 0010. Faltan edición completa, simulador y protocolos |
| Memoria y objetivos | db/memory.rs:25–68,254–396,441–495; agents/shared_context.rs:93–191,192–302; agents/context.rs:377–390,418–511; ContextDialogs.tsx:1–220; MessageMenu.tsx:1–86; GoalCapsule.tsx:1–102; state/context.ts:95–141 | S + D-SQL: 0005 y 0012; rutas reales y selección. Pendientes importación de memoria, compactación explícita, estado completo y entrega nativa |
| Bifurcación e importación | db/sessions.rs:1–391,426–539; db/interactions.rs:169–263; importer.rs:65–172; sessionActions.ts:1–96; docs/session-manager.md y docs/context-engine.md (preferencias) | S + D-SQL: 0006; transacción de bifurcación/importación, remapeo y cuenta. Pendientes parser completo, validación de protocolo, diálogo, consumidores de interacciones |
| Exportación | export.rs:166–214,214–263,350–439,608–626; SessionDialogs.tsx:148–190 | S/P: JSON, copia de adjuntos, escritura atómica del documento, selector y colisión 0015; pendientes render completo Markdown/HTML y simulación de fallos |
| Cuenta y preferencias | SettingsView.tsx:371–375,624–685; store.ts:552–562,974–995; commands.rs:177–188; agents/queue.rs:51–103,155–176; agents/mod.rs:467–474,550–559 | S: divergencia de cuenta directa/encolada 0007; pendiente lifecycle de cuentas y sesiones en protocolos |
| Interfaz de cierre | WindowControls.tsx:25–55; store.ts:873–885,945–959; BackupCard y referencia Distribution.tsx:187 | S: 0008; pendiente cierre nativo/OS e instalación |
| Esquema transversal | db.rs:154–224,291–395; db/{queue,background_images,worktrees,memory,sessions,interactions,instructions,prompts}.rs (SCHEMA); insights.rs:10–54; fixtures/schema-1.0.10.sql completo | S + D-SQL: 24 tablas de aplicación, 11 índices explícitos, trigger de insights; forma de columnas idéntica fresh/fixture migrado; muestra de cascadas, exclusión de cola, integridad e idempotencia de DDL correctas. No equivale a ejecutar migrate ni migrate_retirements completos en Rust |
| Codex: transporte, compactación y eventos | agents/codex.rs:1–480,482–605,753–990; shared_context.rs:197–254,271–349; mod.rs:682–694,739–805,945–1018 | S/P: 0013–0014; correlación por hilo/turno, rechazo RPC vs timeout, inicio, cierre y compactación. Pendientes simuladores, permisos y catálogo, actualización de métricas y eventos tardíos |
| Claude: proceso y persistencia | agents/claude.rs:88–307,490–532,846–912; mod.rs:739–766,953–1018; util.rs:28–49 | S/P: ciclo de proceso, lector, sesión y cierre; 0017 pendiente; se constató kill_on_drop. Faltan parser completo, compactación explícita, cancelación y permisos |
| Importación y corte nativo | db/sessions.rs:338–363; codex.rs:299–319; claude.rs:100–108,161–167; docs/session-manager.md:71–89 | S/P: 0016 pendiente de protocolo; la fuente puede cambiar entre importación y bifurcación; parser y diálogo no cubiertos totalmente |

Controles sin incidencia observada en los recorridos examinados: start_messages reserva usuario/asistente/cola en una transacción y comprueba exclusión de running; finish_run agrupa estado del mensaje, insights y cola; test db/queue.rs:426–483 incluye dos hilos y rollback ante trigger de fallo; el test 507–545 comprueba recuperación sin despacho automático, pausa y borradores. init_schema agrupa cambios en transacción IMMEDIATE; no se declara compatibilidad total con todos los perfiles históricos. La eliminación deliberada de recuerdos retira sus revisiones (db/memory.rs:345–368 y db/sessions.rs:435–458): la exclusión de recuerdos borrados de bifurcaciones es intencionada, no un hallazgo.

### Iteración 3 — bloque 1
| Recorrido | Archivos y regiones | Perspectiva y estado |
|---|---|---|
| Planes y preguntas | agents/interact.rs:97–179,193–495; db/interactions.rs:113–235; store.ts:1118–1181,1486–1507; Interactions.tsx:53–182,215–296; lib/interactions.ts:67–74 | S/P: decisiones, envío nativo, transición y handoff; 0018,0019,0021. CAS evita doble transición normal; falta prueba intercalada, transporte y recuperación |
| Plan de contexto alternativo | agents/mod.rs:522–659; shared_context.rs:121–150; context.rs:335–375,498–575; codex.rs:334–383; claude.rs:96–125 | S: 0019; plan fresh y resume, restricciones de presupuesto, modo Off. Pendiente caso en simulador |
| Importadores | importer.rs:66–272,288–435; db/sessions.rs:338–363 | S/P: 0020, evidencia adicional 0016; paginación, selección de cuenta, lectura rama activa; tests y límites por revisar |
| Permisos y cancelación | agents/mod.rs:815–944; agents/steer.rs:1–90; interact.rs:473–495 | S/P: bloqueo approval_io y rechazo de permisos no admitidos, clasificación RPC de steer, persistencia del intento; pendiente concurrencia y eventos |
| Compactación y operaciones globales | shared_context.rs:285–349; claude.rs:308–379; mod.rs:450–463,501–535; commands.rs:76–104; db.rs:586–669; backup.rs:434–442; Sidebar.tsx:36–68; SettingsView.tsx:1168–1180 | S: 0022. Guard específico de envío sí existe; barreras globales no lo incluyen |
| QA fase 7 | scripts/qa/phase7-integration.mjs:1–150; phase7-integration-helpers.mjs completo; phase7-integration-helpers.test.mjs ejecutado | S + D-test: 7/7 pruebas Node sin CDP. Verificación de identidad antes de bootstrap, cuenta/path y loopback; correlación del texto y objetivo/plan. No se afirma cobertura del proveedor ni se abre WebView |

### Iteración 3 — bloque 2
| Recorrido | Archivos y regiones | Perspectiva y estado |
|---|---|---|
| Claude lector/streaming | claude.rs:257–301,473–655,855–912; mod.rs:237–310,746–766,953–1018; db.rs:916–930; Cargo.lock y fuente Tokio 1.54.1 | S + D-componente: 0017 reclasificado (tubería real ficticia y UPSERT); 0023 por código. Pendiente parser combinado, duplicados y worker/tool results |
| Capacidades | capabilities.rs:35–221,330–605; claude.rs:1100–1180; codex.rs:1034–1059; store.ts:776–813; ContextIndicator.tsx:108–118 | S/P: 0024,0025; caché por binario/config, normalización, métodos y modelos. Controles: tokens frontend descartan respuesta de catálogo anterior; consulta sin prompt en initialize. Pendiente flags/versiones, cambios de identidad y errores de RPC |
| Planes y eventos duplicados | codex.rs:753–793; interact.rs:193–219; db/interactions.rs:117–163; Interactions.tsx:53–109; store.ts:1486–1489 | S + D-SQL: 0029; mismo item genera dos versiones y tarjeta obsoleta. Pendiente simulación integral |
| Worktree/ejecución | commands.rs:451–579; db/worktrees.rs:53–175; worktrees.rs:486–569; WorktreeDialogs.tsx:337–395; worktreeActions.ts:25–35; store.ts:725–740; mod.rs:522–548 | S + D-SQL: 0026,0027; guard de directorio retirado y Git sin force preservados. Pendiente Git real en fixture autorizado y creación/integración/Workbench |
| Servidores Live Preview | live_preview/server.rs:132–243; mod.rs:695–743,803–831,1189–1213; PreviewTools.tsx:171–230 | S/P: 0028; límite de logs, job adopt y cierre de ventanas localizados; pendiente parada efectiva, navegación, eliminación de espacio, detach y sincronización |
| QA de agentes | phase7-integration.mjs:1–226; control-mock-apis.mjs:1–110,145–180; studio-codex-fixture.mjs completo; helpers fase 7 | S + D-fixture: 0030; fixture stdin/stdout ejecutado sin red. Los mocks HTTP usan CLIs reales y no permiten por sí mismos afirmar semántica de protocolo; se documentan sin lanzarlos. Faltan fases 1–6 y fixtures de transportes adversos |

### Iteración 3 — bloque 3
| Recorrido | Archivos y regiones | Perspectiva y estado |
|---|---|---|
| Actividad Claude: tareas y subagentes | claude.rs:656–778,780–852; lib/activityCenter.ts y state/activityCenter.ts completos; componentes/activity/ActivityCenter.tsx localizado por rg | S/P: proyección de resultados, claves de worker, exclusión de eventos ambient y deduplicación de resultados por tool_use_id. El progreso indeterminado de TaskCreate/TaskUpdate es deliberado. Pendientes intercalaciones, reinicios, regresión de estados de worker y render completo |
| Cuota por cuenta | claude.rs:378–410; db.rs:1007–1030; store.ts:1373; SettingsView.tsx:817–849; docs/agent-integration.md:78 | S + D-SQL: 0031; actualización global no atómica. No se consulta ni se estima cuota real |
| Interacciones frontend | commands.rs:363; db/interactions.rs:54–94,160–163; store.ts:606,1118–1135,1258–1271,1486–1489 | S + D-JS: 0032; lectura atrasada frente a evento. CAS nativo conserva su barrera; Activity Center usa contador separado |
| Notificaciones nativas | notify.rs completo; lib.rs:81,88–93; agents/mod.rs:612–617,1170–1177; store.ts:1421–1458; lib/format.ts:58–60; SettingsView.tsx:1055,1067–1068; events.ts:48 localizado | S: 0033, contradicción entre privacidad anunciada y título derivado del prompt; deduplicación y opción de desactivar localizadas. Pendiente activación Windows, navegación y arranque |
| Workbench y archivos | workspace.rs:1–310; commands.rs:389–425; db/worktrees.rs:133–175 | S/P: límites de bytes/escaneo, rechazo de parent traversal, .git y reparse points, validación del descriptor en Windows; Git sin fetch, sin prompt, sin optional locks. No se acredita vulnerabilidad en las defensas examinadas. Pendientes diffs restantes, referencias/adjuntos, carreras de rutas, consumidores React y pruebas Windows |
| QA fase 6 | scripts/qa/activity-qa-helpers.test.mjs completo; ejecución del mismo | D-test: 6/6; argumentos de reanudación, correlación actual de tools/results, exclusión de históricos y duplicados. No ejecuta UI ni proveedores; no extrapolar el resultado |

### Iteración 4 — bloque 1
Proyectos/worktrees, revisión parcial estática: commands.rs:48–104,451–500,576–579; db.rs:569–597; db/worktrees.rs:85–175; worktrees.rs:114–165,254–373,587–611; WorktreeDialogs.tsx:109–165,240–263,314,381; worktreeActions.ts:38–76; store.ts:425–427,584–745. 0034–0036. Controles: preflight verifica rama y ruta; importación recupera registros faltantes; integración consulta Git efectivo; selección cambia pestañas entre espacios. Pendiente identidad canónica de proyectos, Windows, eliminación y procesos auxiliares.

### Iteración 4 — bloque 2
Revisión parcial S: WorkspaceViews.tsx completo, RightPanel.tsx:75–175,240–385, Markdown.tsx:20–30; workspace.rs:310–569. Cleanup de consultas y key por espacio correctos; 0037 carga obsoleta dentro del mismo espacio. Git diffs desactivan filtros externos/textconv y limitan bytes; tests Git reales crean commits, no ejecutados. Live Preview server.rs completo, mod.rs:199–310,695–730,1189–1213; PreviewTools.tsx:170–230; lib.rs:225–233: 0038, error de stop no propagado; adopción Job Object pendiente de validación efectiva. App.tsx:25–155, commands.rs:19–48, store.ts:456–511,850–870,945–959, WindowControls.tsx completo, events.ts completo: 0039 y control correcto de bootstrap sin Studio. Pendientes: CDP/inspector, eliminación de espacios con servidores, eventos de notificación previos a hidratación, UI y distribución.

### Iteración 4 — bloque 3 (distribución y reportes)
Revisión estática parcial: distribution.rs:17–195, Distribution.tsx:51–211, ReportDialog.tsx:17–175,249–265, report.ts:33–84, store.ts:411–417,456–509,552–562, db.rs:1021–1030, backup.rs:61–64, worker.ts:45–172, schema.sql, tauri.conf.json:29–76, agents/mod.rs:496–535, docs/distribution.md:19–45,61–78. Controles: consentimiento obligatorio en cliente y receptor, UUID y recibo correlacionados, tamaño acotado en transporte y lectura, filtrado duplicado, captura voluntaria reexportada, HTTPS y firma configurada, mutex para operaciones de actualización, bloqueo de nuevos envíos durante instalación. No se acredita configuración desplegada ni privacidad efectiva de repositorio/bucket; no se contactaron servicios. El borrador local original se conserva deliberadamente y las copias incluyen ajustes/borradores; no se acredita filtración externa. Pendiente comprobar UX de advertencia del texto local y recuperación ante fallo de limpieza. La reserva ambigua de reporte requiere conciliación manual documentada; no se considera por sí sola defecto de deduplicación. usePopupMotion.ts:4–30,37–60 y controls.css:144–166: respeta movimiento reducido, cancela temporizador y limpia observer/listeners; capacidades default.json y live-preview-bar.json separan WebViews, lib.rs:212–221 añade filtro IPC. Validación visual pendiente.

### Iteración 4 — bloque 4
Live Preview/ciclo de vida: commands.rs:76–79,525–564; db.rs:586–597; store.ts:643–665,725–732; LivePreview.tsx:65–205,235–303; LivePreviewBar.tsx completo; state/livePreview.ts completo; mod.rs:52–57,695–713,740–835,1191–1213; server.rs:219–243; lib.rs:225–233. 0041: eliminación de espacio no coordinada con recursos. Control correcto: addRef valida spaceOf(conv) antes de adjuntar referencias (state/livePreview.ts:119–132). Ocultación al desmontar, limpieza de observers/timers, filtro IPC, navegación externa confirmada. ActivityCenter.tsx completo, db/queue.rs:558–570, db/insights.rs:149–160, agents/mod.rs:755–775, lib/activityCenter.ts:37–66: 0042, respuesta antigua en consultas solapadas; cleanup sí protege desmontaje. Pendientes: validación real de orden IPC, CDP, ventanas, adjuntos y UI transversal.

### Iteración 4 — bloque 5 (interfaz compartida)
Controls.tsx:51–75,119–179; SettingsView.tsx:180–211,909–972; Popover.tsx:25–187; WorkbenchTabs.tsx completo; useLayout.ts completo; ChatView.tsx:31–145,174–253; highlight.ts:38–63. 0043: semántica radio sin navegación de flechas, tabulación itinerante ni nombre de grupo en consumidores. Select Radix sí delega teclado y colisiones; Workbench implementa flechas/Home/End/Delete y foco; popovers limpian observadores y listeners, excluyen superficies en salida con inert; diálogo de ajustes contiene Tab. Historial montado completo pero memoización de lista y suscripción selectiva al turno activo; resaltado limitado a 200000 caracteres y caché de peso 1000000. Coste de DOM/memoria pendiente de medición; no se clasifica como defecto solo por falta de virtualización. Dialog.tsx:22–73: promesa anterior no resuelta al sustituir req; consumidores y concurrencia concreta pendientes de contraste.

### Iteración 4 — bloque 6 (empaquetado y actualización)
Revisión estática efectiva parcial: scripts/release/build-windows.mjs:1–156; .github/workflows/release.yml:1–48, ci.yml:1–67; distribution.rs:98–195; Distribution.tsx:85–119,129–211; UpdateScreen.tsx:69–175; Cargo.lock:4144–4175; tauri.conf.json:33–76; agents/mod.rs:496–535; agents/queue.rs:339–372; backup.rs:434–442. Empaquetado comprueba versiones de manifiestos y lockfiles, cabeceras PE x64, clave pública, firma Ed25519 sobre BLAKE2b512 y comentario firmado version, genera SHA256SUMS y latest.json. CI unsigned comprueba hashes y desactiva servicios por overlay; workflow firmado tiene contents:read, entorno release y entrega artefactos, no publica. Cliente selecciona Update mediante plugin 2.14.1, exige HTTPS, descarga antes de instalar, conserva bytes en memoria y mutex; firma/version exigidas por configuración y delegadas al plugin, no verificadas internamente en esta auditoría. No se ha comprobado artefacto publicado ni NSIS efectivo. La barrera bloquea runs, preparing, steering y kick_queue; compactación ya registrada en 0022, no duplicar. Indicador updates.pending se guarda estrictamente antes de instalar, compara versión al reabrir y limpia mediante setSetting no estricto; no garantiza integridad funcional del instalador ni rollback. 0044: residuos de empaquetado. Pendiente confirmar contrato de reinicio del plugin y barrera entre instalación/restore, sin acceder a caché global ni instalaciones personales.

### Iteración 4 — bloque 7 (salida de servidor)
Recorrido productor-consumidor: server.rs:16,132,177–215 → live_preview/mod.rs:285–305 → previewEvents.ts:13–16 → state/livePreview.ts:101–103 → PreviewTools.tsx:170–188,230; lib/livePreview.ts:14. 0045: el tamaño del buffer circular no constituye revisión de contenido. Control correcto: coalescencia de eventos a 150 ms y límite de 300 líneas, cleanup de consultas al cambiar dependencias; no compensan la saturación. Reapertura o cambio de running vuelve a consultar. Modelo JS aislado confirma invariancia de longitud al reemplazar una línea; pendiente reproducción integral y mediciones.

### Iteración 4 — bloque 8 (consolidación Workbench)
workspace.rs:261–322,361–404: comando Git con --literal-pathspecs, eliminación de variables GIT_, desactivación de fsmonitor, filtros externos, textconv y diff externo, protocolo de transporte prohibido; lectura limitada y timeout de ocho segundos. No se acredita terminación efectiva del proceso al vencer timeout: pendiente comprobar hidden_command y kill_on_drop. Se descarta hipótesis de expansión de pathspec para rutas con corchetes. WorkspaceViews.tsx:9–21,61–104: cleanup evita que respuestas de consultas anteriores se apliquen tras cambio de dependencias/desmontaje; conserva lista anterior mientras consulta (0037 sigue vigente; no aria-busy durante actualización con datos). App.tsx:63–95: atajos globales ignoran composición, repeat y diálogos modales. LivePreview.tsx:487–499,550–575: avisos role=status, errores role=alert y aria-busy durante reintento; pendiente comprobar lector de pantalla y gestión de foco real. previewEvents.ts:9–32: suscripción única prevista, pendiente fallo parcial de segunda suscripción. No se repite 0045.

### Iteración 4 — bloque 9 (diálogos y ciclo de vida Git)
Dialog.tsx:22–46,51–73,81–92; PreviewTools.tsx:192–219; lib/livePreview.ts:69; live_preview/mod.rs:1078; SettingsView.tsx:1152–1195; BackgroundSettings.tsx:75–129,251–271; App.tsx:63–79,150. 0046: dos solicitudes Iniciar con URL configurada antes de que resuelva la primera comprobación de puerto; no existe bloqueo de preparación. Modal nativo impide clic posterior pero no continuaciones ya iniciadas. Restauración deshabilita sus dos botones mediante busy; fondos protege confirmDiscard con confirming y removePreset verifica mounted; no se acredita el mismo bloqueo en esos consumidores. RequestDialog restaura foco al cerrar/cambiar req; Escape/fondo/cancelación resuelven solo solicitud vigente. Workspace: workspace.rs:261–305 utiliza util.rs:28–49, que establece kill_on_drop(true); no se confirma abandono del proceso Git directo por timeout. No acredita terminación de descendientes ni prueba OS.

### Iteración 4 — bloque 10 (interfaz e historial, consolidación)
Sidebar.tsx:100–163: navegación compacta mediante showModal, foco inicial en cierre, restauración del disparador conectado y cancelación Escape/fondo/Ctrl+B. AnimatePresence popLayout conserva brevemente vista saliente; pendiente comprobar foco/tabulación durante transición, no confirmado defecto. Composer.tsx:490–602 y composer.css:185–285: evita envío durante composición IME, agente con aria-haspopup/expanded/controls; modelo con nombre accesible completo, truncamiento y min-width 44px; razonamiento con estado de carga y ausencia de niveles. Pendiente verificar anchura conjunta con etiquetas largas, controles no flexibles y ventana mínima. MascotHost.tsx:54–143: timers de escritura/selección, ResizeObserver, RAF y listeners limpiados; posición calculada respecto a composer y cola, usableViewport evita geometría inválida. Pendiente medición minimizar/restaurar y animaciones. Historial: db.rs:795–801 SELECT * ORDER BY seq bajo mutex, sin LIMIT; commands.rs:133–137 IPC; store.ts:584–618 conserva mensajes por ID y mezcla eventos concurrentes; ChatView.tsx:240–253 mapea historial completo con memo y suscripción selectiva de turno activo. Coste estructural de carga/serialización/montaje proporcional al historial; no hay medición de degradación. Pendiente revisar expulsión, streaming, Markdown y CSS content-visibility. No asignar gravedad solo por complejidad.
### Iteración 4 — bloque 11 (historial y streaming)
commands.rs:127–143: list_messages usa spawn_blocking, retorna Vec<Message> completo y opcionalmente sesiones (por defecto true); db.rs:795–801 materializa bajo mutex de SQLite. Se evita bloquear directamente el ejecutor asíncrono, no la exclusión de otras operaciones SQLite mientras se lee. store.ts:299–308,584–618,754–765,1360–1413: caché por conversación, eliminación explícita en descarte/borrado; selección vuelve a consultar y mezcla con eventos concurrentes; contextNote recorre los historiales cacheados y sustituye solo arrays afectados; finished sustituye mensaje final y elimina run. No se ha acreditado aún expulsión por inactividad. ChatView.tsx:239–253: lista memoizada y mapeo completo, HistoryTurn memoizado, solo turno activo suscrito a runs vía useSyncExternalStore; los tokens no cambian por sí solos el array histórico. Markdown.tsx:225–259: muestreo a 48 ms desde 4096 caracteres en streaming, latest actualizado en layout effect, temporizador limpiado; MarkdownBody memoizado pero vuelve a analizar texto completo cuando cambia muestra. Costes de carga, serialización, memoria y montaje acreditados estructuralmente, no degradación medida. Hipótesis LivePreview.tsx:150–185: éxito no verifica attempt, error/finally sí; falta contrastar orden y estados nativos, no confirmar aún.
### Iteración 4 — bloque 12 (ciclo de vida Live Preview)
live_preview/mod.rs:695–725,743–762,766–789,813–827: open y close adquieren mutex lifecycle compartido; ensure reutiliza vista existente o crea; close destruye y emite cambio coalescente. Bounds posee secuencia fetch_max por instancia, descarta números inferiores, no constituye ordenación de respuestas de open/close. LivePreview.tsx:69–118,142–185,188–194,232–303: attempt protege error/finally y confirmación externa, no éxito; setLive, setOpen y remember se aplican sin comprobar intento. close incrementa attempt y aplica cierre tras respuesta incluso si otra apertura comenzó. Store livePreview.ts:97–105 aplica resumen por space sin revisión de antigüedad. Inicialización protege desmontaje y nuevo intento; pending usa RAF sin cancelación, bounds comprueba ref vigente. Observadores, timers, RAF y listeners de geometría se limpian; se oculta vista nativa ante modal y menú superpuesto, secuencia de geometría separada. Mutex Rust serializa ejecución, no acredita orden de entrega IPC ni aplicación React; hipótesis de éxito obsoleto sigue sin confirmar hasta contrastar productor de solicitudes y orden efectivo. No extrapolar contaminación entre espacios (claves independientes). port_open:1078–1088 TCP solo host local, timeout 400 ms, sin HTTP ni terminación de proceso.
### Iteración 4 — bloque 13 (supervisión, concurrencia y QA visual)
server.rs:43–82,140–169: Job Object con KILL_ON_JOB_CLOSE solicitado, creación/configuración pueden fallar; adopt tras spawn ignora resultado de asignación; no acreditar garantía incondicional de limpieza de descendientes. stop/shutdown:219–256 dependen del PID y running del shell, taskkill sin resultado (0038), pendiente delimitar efectos de fallo Job Object y shell terminado. LivePreview.tsx:34–60 mantiene host al ampliar, desmontaje retira host y expansión; 521–529 botón principal disabled busy pero chips detectados/recientes no, admiten intentos solapados. lib/livePreview.ts:49–58 secuencia solo bounds, open/close no generación; mutex Rust serializa operación, entrega IPC aún no acreditada fuera de orden. Popover.tsx:109–185: teclado Escape, flechas/Home/End en menú, cierre fuera, foco al ancla, listeners retirados; salida animada inert y aria-hidden, rol/ID retirados; diálogo portalizado en modal activo. Pendiente interacción entre modal nativo y popover activo, Tab en selector con inputs. composer-motion.mjs:10–61 conecta CDP puerto fijo, selecciona URL localhost:1420, bringToFront/reload/ready y bootstrap antes de comprobar cuentas QA y proyecto; no verifica identidad nativa antes de mutación. No ejecutado, pendiente contrastar bootstrap y scripts lanzadores. No se acredita aislamiento QA para ejecución visual.
### Iteración 4 — bloque 14 (aislamiento QA y supervisión)
composer-motion.mjs:8–61 y commands.rs:20–47: 0047, conexión por puerto/URL, recarga y bootstrap antes de validar cuentas y proyecto; bootstrap purga provisionales si no hay runs y consume aviso de restauración. composer-motion.mjs:250–320,400–474: aserciones previstas de selección de modelo/agente/razonamiento/permisos/modo/velocidad, Escape/clic exterior, sugerencias, alineación al plegar sidebar, exclusión de menús, reapertura durante salida con identidad DOM, movimiento reducido, ausencia de mensajes y runs al finalizar. No ejecutadas en esta auditoría; no prueban aislamiento antes de recarga, ni toda la interfaz o ausencia de llamadas transitorias. server.rs:204–256: waiter marca running=false al terminar shell; stop/shutdown solo invocan taskkill cuando running y PID presentes; forget elimina entrada detenida; Job Object condicional a éxito de asignación (55–82,165–169). Pendiente delimitar fallo de adopción y descendientes que sobreviven al shell; no repetir 0038 (resultado taskkill ignorado). Popover.tsx:25–95: cálculo de posición con clamps, ResizeObserver y resize; compositor usa observación de posición específica; foco inicial en opción seleccionada, cancelación RAF. Pendiente comprobar anclas desplazadas por scroll y límites de altura reales.

### Iteración 4 — bloque 15 (barra superior, archivos, diffs y terminal)
TitleBar.tsx:11–12,51–68,94–193,224–252: useCenteredCapsule mide marca y controles, centra sobre área útil y limita anchura, observa tres elementos y desconecta al desmontar. RECENT=8; filtra por espacio y conversaciones listadas, excluye worktrees retirados y deshabilita !exists; menú incluye todos los proyectos/worktrees vigentes. Pendiente verificar altura del menú con muchos proyectos, CSS efectivo, truncamiento y scroll/teclado. RightPanel.tsx:300–306: el visor de archivo (no el árbol del explorador) consulta cada 2500 ms si documento visible, cancela timer y marca alive=false; pendiente contrastar exclusión de consultas concurrentes y fingerprint. RightPanel.tsx:349–373,375–402; DiffParts.tsx:9–35,39–66: parseUnified/changeLines y estadísticas previos a slice(0,6000); límite DOM con aviso, no límite equivalente de parsing ni respuesta IPC. TerminalView:405–429 selecciona item de run por messageId o histórico por conversación/mensaje/item; fallback snapshot. ActivityCenter.tsx:175–179 ofrece detener solo run no stopping; pendiente coordinación de doble acción y actualización. Controles estáticos, sin medición ni validación visual integral.
### Iteración 4 — bloque 16 (visor, rutas y distribución visual)
RightPanel.tsx:273–306: busy local a cada efecto excluye consultas simultáneas del mismo visor; alive descarta respuestas tras desmontaje/cambio de path o projectId; revision se envía en polling, se reinicia ante error; refresco manual fuerza lectura salvo si busy. workspace.rs:160–185: ruta relativa/existente, archivo regular comprobado antes y después de apertura, revisión tamaño:mtime nanosegundos, omite contenido si coincide, lectura MAX_FILE, NUL en primeros 8192 bytes detecta binario y texto UTF-8 lossy. Hipótesis: contenido distinto con tamaño y mtime iguales conserva vista obsoleta hasta refresco forzado o remontaje; pendiente contrastar consumidor IPC y comprobación aislada. workspace.rs:188–203: Windows valida ruta final del descriptor mediante GetFinalPathNameByHandleW (buffer 32768), strip_prefix raíz y relative; no inferir protección equivalente para operaciones distintas de lectura. shell.css:15–60: cápsula max 560px y 100%, elipsis, iconos no flexibles, focus-visible y chevron sin transición en reduced. useLayout.ts:45–60: rail bajo 840px o colapsado, 62/242px, panel inline si chat conserva 520px tras margen 40px, overlay en caso contrario. Popover.tsx:199–215: botones nativos disabled, menuitem/menuitemradio, aria-checked y tabIndex=-1 bajo navegación del contenedor. Sin validación geométrica real ni medición de contraste.
### Iteración 4 — bloque 17 (resolución de revisión de archivo)
0048: RightPanel.tsx:273–306, ipc.ts:144–145, commands.rs:411–413, workspace.rs:160–185. Revisión exclusivamente size:mtime; si coincide retorna None antes de leer bytes, frontend conserva state y revision. Sustitución de igual tamaño que preserve mtime (p. ej. restauración de herramienta externa) no se detecta en polling, sin límite temporal; lectura manual fuerza revision ausente si no busy, remontaje reinicia revisión. Precisión nanosegundos representada no garantiza resolución del sistema de archivos ni identidad. Tests workspace.rs:502–510 verifican lectura/revisión coincidente, truncamiento y rutas, no colisión de contenido. Análisis estático de recorrido completo, sin crear archivos ni ejecutar fixture. Control de seguridad descriptor conservado. Estilos compartidos controls.css:78–125,165–166 y graphite.css:122 identificados; pendiente contraste de altura efectiva de menú, no acreditado aún.

### Iteración 4 — bloque 18 (Live Preview, productores y consumidores)
mod.rs:1198–1206: studio_root resuelve directorio antes de Servers::start. server.rs:16–17,171–203: 300 líneas retenidas, truncamiento UTF-8 seguro a 600 bytes, hasta seis URLs; BufReader.lines lee la línea completa antes de strip_ansi/truncamiento; límite de retención no limita memoria transitoria. PreviewTools.tsx:169–230: stop condicionado a view.running; estado detenido al finalizar shell; mantiene advertencia de puerto compartido, no mata servidor externo por puerto. LivePreview.tsx:326–379,521–529: formulario evita submit busy y apertura primaria disabled, chips recientes/detectados no; cierre habilitado si open incluso durante navegación. Mutex de ciclo de vida y store por espacio ya acreditados, orden de entrega IPC no demostrado. controls.css:1–101: .popover genérico sin límite vertical explícito en este archivo; pendiente contrastar resto de estilos. Sin ejecución nativa.
### Iteración 4 — bloque 19 (WebViews, transporte y salida animada)
live_preview/mod.rs:285–321: changed agrupa por espacio 150 ms y summary obtiene estado actual al emitir; no es revisión monotónica de respuesta IPC. 555–585: MAX_ALIVE=3, expulsión de candidatos no desacoplados, etiquetas nativas únicas por generación; límite condicionado al número de candidatos, pendiente comprobar desacoplamiento/cierre. 602–672: incognito, navegación validada, popup denegado, descarga denegada, vista nace oculta, cierre si attach_devtools falla. 675–692: CDP habilita Runtime/Log/Network/Page, solicita buffers de red cero y obtiene frame principal; no se acredita garantía externa absoluta de WebView2. tauriTransport.ts:19–29: fixtures ejecutan Promise.resolve y eventos locales, no equivalencia de ordenación nativa. PopupSurface.tsx:18–95: snapshot de geometría, animaciones internas, valores de inputs y scroll; clones sin IDs HTML, inertes/aria-hidden, se retiran al reabrir. Coste proporcional a descendientes y animaciones al cerrar, sin medición. controls.css:6–11,78–101, graphite.css:122 y Popover.tsx:39–74,140–157: menú genérico sin max-height/overflow-y acreditado; pendiente confirmar con consumidor TitleBar. No ejecución visual ni CDP.
### Iteración 4 — bloque 20 (menú alto, vistas desacopladas y supervisión)
S: TitleBar.tsx:19,52–58,124–193 (listas sin límite de proyectos/worktrees; recientes limitadas a ocho); Popover.tsx:39–60,140–185; controls.css:6–11,78–101; globals.css:30–38; graphite.css:122; tauri.conf.json:20–21. 0049: posición acotada pero altura no; menú sin scroll propio. Teclado existente permite flechas/Home/End, no garantiza visibilidad de opciones fuera de ventana. S: live_preview/mod.rs:555–585,667–725,743–762,813–821,1090–1179; docs/live-preview.md:33. 0050: exclusión deliberada de vistas desacopladas contradice máximo absoluto documentado; nuevo contenido sigue creándose sin candidato, attach tampoco vuelve a imponer límite. Destroy/close_all conservan rutas de liberación explícita. S: server.rs:43–82,140–175,177–256; 0051: waiter observa cmd, no árbol; al terminar shell, stop y shutdown omiten descendientes aunque permanezcan; Job Object global protege salida si adopción tuvo éxito, no parada por espacio. Asignación posterior al spawn y errores ignorados limitan esa garantía; no se ha provocado fallo de Job ni lanzado procesos. Límite 300×600 de líneas retenidas no acota la línea transitoria leída y copiada antes de truncar; coste estructural, no medición ni nuevo ID. Orden de respuesta open/close: navigate solo usa attempt para error/finally, no en éxito; mutex nativo ordena ejecución, no acredita entrega invertida; se conserva hipótesis abierta hasta contrastar transporte y eventos. Sin reproducción integral.

### Iteración 4 — bloque 21 (proyectos, i18n, visualizaciones y widgets)

- Proyectos: ProjectsView.tsx:12–30,46–64,69–124; Sidebar.tsx:318,349–374; store.ts:621–632,667–686; commands.rs:52–88; db.rs:155–161,569–576,620–639; docs/worktrees.md:7–16. Alcance implícito en dos acciones de proyecto (0052); prueba Node de expresión de producción 3/3. El directorio se valida y se fija al crear el chat; no se ejecutó ningún envío. La creación permite varias identidades de proyecto para una ruta; la falta de deduplicación, por sí sola, no demuestra defecto: falta contrastar semántica y operaciones sobre alias.
- i18n: ProjectsView.tsx:90,110; VisualViewer.tsx:84–86,96; ExpandedVisual.tsx:24; WidgetViewer.tsx:30; WidgetData.tsx:53,62–63,98; i18n/index.ts:39–74; App.tsx:34–36; usePreferences.ts:53–56; i18n.test.ts:6–42. 0053: textos propios sin traducir, incluso nombres accesibles. El test de claves tr() pasa pero no cubre JSX literal. La traducción de contenido de usuario no es exigible. Posibles resultados cacheados en idioma anterior, aún sin reproducción.
- Proyectos/estilos: settings.css:392–405,439–465; scroll de listas, layout vertical por ancho de contenedor, texto de botón ocultable con aria-label conservado. Selección de tarjeta solo indicada con data-on; estudiar anuncio de selección en QA. No se declara validación de tamaños reales.
- Visualizaciones: Markdown.tsx:99–170,225–259, visual/types.ts:42–47; observación de cercas completas próximas al viewport y publicación agrupada; visual/render.ts:6–36, textCache.ts:1–28, useVisual.ts:5–15; límites de entrada, LRU con peso y deduplicación de solicitudes. Cancelar la vista invalida la respuesta pero no cancela trabajo ya encolado; coste acumulado pendiente de medición. mermaid.ts:10–79: sandbox, límites, limpieza de observador/host, cola serial, extracción SVG; tiempo de aplicación de CSP y comportamiento WebView2 aún no demostrados.
- HTML/SVG: visual/html.ts:20–65, staticCss.ts:1–12, svg.ts:13–43; filtrado de etiquetas/atributos/URL/CSS, límites de elementos, CSP restrictiva, SVG como imagen y sin DTD. VisualCanvas.tsx:18–40 usa iframe sandbox vacío, sin referrer y con título; ExpandedVisual.tsx:11–26, VisualViewer.tsx:23–35 y WidgetViewer.tsx:12–24 gestionan modal nativo y devolución de foco. lib.rs:42–51 enmascara bridge en subframes; capabilities separan main y lpbar. Son controles observados, no prueba integral de aislamiento ante todos los motores/contenidos.
- Widgets: lib/widgets/{contract,validate,model}.ts, Widget{Control,Data,Renderer,Viewer,Preview}.tsx, InteractiveFence.tsx, docs/interactive-views.md:30–64. Contrato JSON cerrado, diccionarios sin prototipo, operaciones escalares acotadas, límites de componentes/datos, sesión local sin I/O del contenido. Controles con labels nativas, fieldset/legend y radios nativos (no confundir con 0043), validación anunciada y foco con RAF cancelable, tabla con scope/aria-sort, gráfico con tabla de datos accesible; recorte de dominio documentado. Campos requeridos ocultos son una semántica del esquema y no se clasifican por sí solos como error. store.ts:584–599,1203–1219 y visual/tabs.ts:4–19: pestañas widget se cierran al cambiar conversación y tienen cuota; vistas visuales no participan en esa cuota y retienen fuente; falta medir presión y contrastar intención.
- Preferencias/apariencia: usePreferences.ts:14–83; useAppearance.ts:19–101; App.tsx:100. Escala con dimensiones mínimas, debounce y limpieza; reduce movimiento según preferencia y sistema, muestreo RAF solo visible durante ejecución, reducción adaptativa y limpieza. Orden asíncrono de zoom aún no probado.
- Datos históricos: db/prompts.rs:1 declara esquema retirado, no se localizó comando activo de biblioteca de prompts; db/instructions.rs:104–206,268–435 conserva linaje, entrega y retirada con cuenta/corte, pruebas estáticas leídas en parte. No confundir persistencia histórica con función activa ni atribuir ejecución de Rust.
- QA: preflight puerto 9333 sin listener verificado (sesión 97441); no CDP ni lanzamiento. Existe binario debug y fingerprint previo con identificador QA, pero no se acredita identidad/perfil efectivo al arrancar ni seguridad del catálogo automático (store.ts:456–511, useAgentCatalog.ts:5–11). Config QA agent-experience-tauri.json:2–21 desactiva endpoints de actualización; lib.rs:61–78 usa directorio de datos por identificador. Helper phase7-integration-helpers.mjs:5–49 comprueba identidad nativa y cuentas/loopback antes de operar; el script completo invoca bootstrap, crea repo y envía peticiones, por lo que no se ejecuta. La QA real sigue pendiente.

### Iteración 4 — bloque 22 (diffs, actualizador y migración histórica)

- src/lib/diff.ts y diff.test.ts completos; DiffParts.tsx, WorkspaceViews.tsx completos; workspace.rs:361–404; RightPanel.tsx:353–391, TimelineItems.tsx:35–37,186–187,274; Messages.tsx:117–118, TurnInsights.tsx:109. 0054: clasificador de prefijos no distingue dentro/fuera de hunk. Transpilación en memoria del parser real y cuatro aserciones reproducen contadores y numeración erróneos. La batería previa 4/4 pasa, no cubre líneas con prefijos ambiguos. El límite de Git es 512 KiB y nuevos archivos 6000 líneas; el render limita 6000 filas, pero parsing, LCS y estadísticas suceden antes. MAX_CELLS=4 millones acota el producto, no el número de filas ni el spread de bloque; explorar límites de texto del adaptador antes de asignar incidencia por coste. No se ejecuta diff sobre repos ajenos.
- Actualizador: distribution.rs:17–25,44–68,98–195, Distribution.tsx:85–126,128–211,218–271,294–337, UpdateScreen.tsx:1–177, tauri.conf.json:33–76, Cargo.toml:37. HTTPS y firma mediante plugin, control try_lock de paquete y versión, bytes verificados retenidos en RAM; nueva versión reemplaza slot, ausencia de actualización lo libera, misma versión conserva deliberadamente el paquete verificado. Sin descarga, firma ni instalador ejecutados. Dependencia upstream 2.14.1 no examinada fuera del worktree; no se atribuyen garantías de NSIS distintas de configuración/documentación. La pantalla modal bloquea interacción de Duovra, permite volver durante espera/error, muestra progreso indeterminado si falta tamaño y estados accesibles. Más ejemplos de i18n en 0053.
- Coordinación de instalación: agents/mod.rs:496–528, queue.rs:339–360; lifecycle y installing_update excluyen nuevos starts/preparaciones mientras opera; compactación sigue fuera del conjunto (0022 ya registrada). Distribution.tsx:187–207 guarda marcador duradero antes de instalar, compara versión al reabrir :85–94; limpieza optimista vía store.ts:552–562 puede fallar (toast y posible repetición de aviso en próximo arranque); no hay pérdida del marcador acreditada sin fallo de escritura. No duplicar 0008/0039/0040. No se deduce cierre ni reapertura real de aplicación a partir del mock.
- CI y distribución: .github/workflows/ci.yml:1–67 y release.yml:1–48 completos. Token contents:read, build sin firma para PR, tests, hash y artefactos; firma solo dispatch de rama por defecto con entorno release, sin publicación automática por el workflow. Los usos de Actions por tags/rama y toolchain stable son una superficie de cadena de suministro y reproducibilidad; endurecimiento a valorar, no evidencia de dependencia comprometida. Protección real del entorno remoto no verificada. No se ejecutaron workflows.
- Retirada de instrucciones: db.rs:378–394, db/instructions.rs:1–206,436–460; agents/shared_context.rs:97–135, agents/context.rs:456–465. Migración transaccional condicionada a existencia de tabla, evidencia directa y notas antiguas, recorrido raíz-hojas por linaje y corte, soporte de padres borrados, copia/resolución en forks y cuenta/sesión. Retirada no lleva contenido anterior, se registra solo confirmación y aplica incluso Off al reanudar. Tests de idempotencia/quick_check y supervivencia tras borrar origen leídos estáticamente; no se ejecutó Rust. Sin nuevo hallazgo independiente en este recorrido.

### Iteración 5 — bloque 23 (adjuntos, importación y exportación)

- Adjuntos: attachments.ts y attachments.test.ts completos; Composer.tsx:148–177,283–321; ChatView.tsx:78–97; commands.rs:428–440; agents/mod.rs:136–178,570–605,1125–1168; agents/claude.rs:70–86,219–242; agents/codex.rs:550–555; agents/queue.rs:375–395. Productores: selección de rutas y drag/drop, metadatos UI y captura de cola. Consumidores: clasificación informativa, nota textual, persistencia del mensaje, imagen base64 o localImage. La cola comprueba existencia y equivalencia de clasificación, no snapshot del contenido; por diseño son referencias vivas (no se clasifica cambiar bytes con misma ruta como fallo sin contrato de snapshot). 0055: omisión silenciosa de imagen Claude entre clasificación y lectura; lectura entera precede a límite de 5 MiB, coste estructural sin medición. La caché meta del compositor no refresca automáticamente archivos ya vistos; relacionada con 0055 pero no demuestra que la imagen se haya enviado. Tests de clasificación no ejercitan IPC ni fallo de lectura.
- Exportación: export.rs:1–637 completo entre bloques anteriores y este; formatos, nombres Windows, fecha UTC, texto, procedencia, memoria, copias, extensión, diálogo, atomicidad del documento y tests. HTML escapa título, mensaje, metadatos y nombres; CSP default-src none; no se afirma que texto Markdown exportado sea seguro como HTML en cualquier visor externo. 0015 cubre colisión y operaciones parciales de adjuntos. 0058 cubre enlace relativo incorrecto incluso en exportación nueva. Se mantiene como hipótesis la extensión añadida después de save dialog y la confirmación de sobrescritura en plugin nativo; falta semántica efectiva de selector. Nombres CON.txt y dispositivos Windows con superíndices quedan fuera de la lista de file_stem; falta escenario concreto en diálogo/FS para asignar incidencia. JSON exportado no contiene campos de credenciales explícitos, pero contenido del usuario y rutas pueden contener secretos por decisión de quien exporta; no es anonimización.
- Importación: importer.rs:1–502 y SessionDialogs.tsx:1–145,190–384 (148–190 previamente); db/sessions.rs:338–390. Listado/preview por agente y cuenta, cambio de objetivo, selección, lote, IPC, reconstrucción del historial y procedencia, transacción por sesión y deduplicación por registro importado. 0056: resultados sin identidad de consulta; 0057: límite de lote no reflejado. 0016 sigue pendiente del protocolo real de ancla; truncamiento ya registrado, no duplicado. Codex filtra ocultación declarada y conserva localImage, Claude reconstruye cadena parentUuid y omite herramientas/ramas laterales; no se leyeron transcripciones reales. claude_read lee archivo completo y deserializa todos los JSON antes del límite incluso en preview; coste estructural de memoria/CPU, no medición. head_tail lee cola hasta EOF después de tomar longitud, de modo que el crecimiento concurrente no queda acotado estrictamente; sin evidencia de degradación real. Tests de importer.rs:437–501 cubren fecha/ramas/filtro y turnos Codex; no cubren carrera frontend, lote >50 ni truncamiento. 0020 ya cubre prefijos de texto normal. Los lotes tienen éxito parcial explícito para errores de sesiones procesadas; el error de 0057 consiste en omitir entradas sin reportarlas.

### Bloque 24 — Preferencias, cuentas, fondos, mascota y aislamiento QA

- Cuentas y preferencias: SettingsView.tsx:371–375,525–548,624–743; store.ts:552–562,776–823,825–885; commands.rs:177–243; db.rs:1021–1031; detect.rs:1–73; agents/mod.rs:467–479; agents/codex.rs:259–279,1078–1092; agents/claude.rs:1182–1212. Ver 0007 ampliado (login) y 0059 (estado tardío). El catálogo dispone de sus propios mecanismos de identidad, no extrapolar su protección a AccountCard ni a refreshDetection. La detección permite fallback a PATH/rutas habituales si la ruta personalizada no existe; no se considera vulnerabilidad ni se acredita una ejecución errónea sin más evidencia sobre el contrato UX. No ejecutadas CLIs.
- Fondos: src/state/backgroundPreferences.ts y backgroundNavigation.ts completos; src/lib/backgroundImages.ts completo; Settings BackgroundSettings.tsx:1–415; src-tauri/src/background_images.rs:1–194 y db/background_images.rs:1–163. Recorrido importación, decodificación, validación de formato/dimensiones/bytes, transformación, miniatura, escritura SQLite, selección/preset, confirmación, descarte y recuperación al abrir. Controles: 8 MiB de entrada, formato por contenido, límites 4096 y 12 MP, semáforo de procesamiento, spawn_blocking, 64 imágenes/128 MiB de almacenamiento, validación UUID y referencias en misma DB, liberación transaccional que preserva activo/presets, recuperación de huérfanas, generación de petición y revocación de object URL. saveBackgroundPreferences serializa escrituras y publica tras persistencia; guarda y libera con protección de referencias; guard de navegación y limpieza de resultado de importación tardío. No se reabren descartes ni se confunde coste potencial del decodificador con medición. Pruebas nativas y visuales pendientes.
- Mascota (8 archivos): Mascot.tsx:1–85, MascotHost.tsx:1–157, engine/brain.ts:1–326, loop.ts:1–198, characters.ts:1–268, kit.ts:1–82, states.ts:1–103 y Mascot.test.tsx:1–77. Productores: useActivity.ts:1–39 (run/finish y caducidad); selección, escritura local y geometría. Consumidores: mapeo de estado, SVG, rAF único, observers, animaciones CSS, poses fijas y caché por agente/estado/LOD. Controles: unregister y aborto listeners al quedar sin instancias, disconnect observers, cancelación rAF; pausa por visibilidad/away/Ajustes; reducción a still, timers y listeners del host limpiados, evita viewport no usable al colocar. Caché de poses fijas acotada por dominio (2 agentes x 16 estados x 3 niveles), no una fuga arbitraria. Coste estructural en modo full: 32 vértices y escrituras de atributos por fotograma incluso reposo visible; no medición GPU/CPU ni juicio estético. Tests cubren Brain/estados y markup SSR, no montaje DOM, observers, foco, paneles, minimización o restauración real. Revisión de código inicial de este grupo completada; falta contraste CSS/QA y rendimiento de la aplicación.
- Arranque QA: scripts/tauri.mjs:1–49; scripts/qa/execution-queue-build.mjs:1–46, execution-queue-webview.mjs:19–78,106–124,243–278,645–650; pattern-build.mjs:1–46 y background-build.mjs:1–30. El harness portable prepara ejecutables ficticios, directorios de cuentas, WebView2 y semilla SQLite antes de lanzar; algunas variantes usan perfil UUID y otras reutilizan directorios QA fijos fuera del worktree. No hay ejecutable portable ni SQLite de fixture en output (enumeración por extensión .exe/.sqlite3/.db: vacía). target contiene solo debug; debug/duovra.exe existe y mide 409064645 bytes. Un fingerprint contiene dev.duovra.studio.qa.agents, pero no prueba la vinculación exacta del binario a un perfil ficticio ni su versión efectiva.
- Preflight en código: lib.rs:27–32,61–78 y agent-experience-tauri.json:2–21: la identidad agent-experience desactiva el updater pero NO está entre las variantes con UUID de perfil (RC1/background/pattern/personal beta); usa app_data_dir externo. App.tsx:38–55, store.ts:456–511, commands.rs:20–47,194–205 y detect.rs:17–72: bootstrap modifica estado, restauración puede solicitar catálogo y detección automática ejecuta --version con fallback a CLIs instaladas. agents/claude.rs:30–55 muestra además acceso a home predeterminado si falta config explícita. Sin DB previa comprobable y dos ejecutables/cuentas ficticios persistidos en perfil autorizado no se puede acreditar aislamiento ANTES de arrancar; no se leen perfiles APPDATA/TEMP ni se conecta CDP. No se crea build ni se altera configuración. Bloqueo concreto, no ausencia pasiva de ventana.
- Auditoría de scripts fases 1–6: agent-capabilities-webview.mjs:12–17,31–84; context-engine-webview.mjs:16–43; context-settings-webview.mjs:11–34,84–117; session-manager-webview.mjs:18–24,43–53,74–110; planning-webview.mjs:19–26,60–83; control-webview.mjs:19–29,63–87; phase6-visual-corrections.mjs:14–16,73–87,99–110. Ampliación 0047: selección CDP por URL/primera página, operaciones mutantes antes de preflight; varios hacen llamadas a proveedor a través de CLIs reales, otros cambian cuentas/proyectos; context-settings restaura valores hardcodeados y no un snapshot real. No ejecutados. Helper fase 7 conserva sus controles previamente acreditados. No hay reproducción integral.

### Bloque 25 — Distribución, actualizador, reportes y pruebas aisladas

- Servicios: services/bug-reports/worker.ts:1–173 (lectura UTF-8 con NUL representado de forma visible), schema.sql:1–12, wrangler.example.jsonc:1–14; src/lib/report.ts:1–84 y report.test.ts:1–118; ReportDialog.tsx:1–288; src-tauri/src/distribution.rs:1–195. Productor formulario, sanitización, consentimiento, captura reexportada, borrador sin captura/consentimiento, UUID; transporte nativo HTTPS con redirect none, timeout y límite; consumidor Worker limita lectura UTF-8, campos, tamaño, IP y servicio, normaliza texto/escapa menciones, usa SQL bind, reserva UUID, guarda captura y crea Issue privado. Confirmación exige UUID y entero positivo. No se consultan tokens reales, R2/D1 ni GitHub. La configuración ejemplar no prueba configuración remota. La protección contra metadatos es filtrado de cabeceras JPEG anterior a SOS, no validador completo ni garantía absoluta frente a entradas fabricadas; usuario autoriza envío y debe revisar contenido. Decodificación de bitmap anterior a reducción a 1600px es coste estructural condicionado a dimensiones de entrada, no medición. No se reabre descarte anterior de reserva ambigua deliberada (docs/distribution.md:27).
- Nuevo 0060: respuesta inequívoca 4xx upstream, captura ya guardada, fallo en captures.delete impide eliminar reserva; incluso tras recuperación no reintenta upstream. Contrastado con código Worker real transpilado en memoria, fetch interceptado desde el principio, almacenes/limitador ficticios. 6/6 aserciones, sesión 59317, exit 0; 502, fila null, recuperación ficticia, 409 dos veces, un upstream y una eliminación. No se ha contactado servicio ni usado credenciales.
- Actualizador: Distribution.tsx:51–211,218–245, src-tauri/src/distribution.rs:98–195, tauri.conf.json:33–78, agents/mod.rs:496–520 y store.ts:945–969. Check/update mutex try_lock, bytes verificados retenidos por versión, progreso 120 ms, descarga mediante plugin con timeout 120 s, HTTPS-only y esquema validado; instalación exige versión y bytes y when_idle_for_update. Persistencia de updates.pending antes de instalar y contraste al reabrir; guard nativo frente a runs/preparing/steering. 0022 ya registra compactación omitida y 0040 la carrera de hidratación: conservar, no duplicar. No se confunde estado frontend running con guard nativo. En caso de fallo de arranque NSIS UI muestra error y limpia pending; fallo posterior al cierre se detecta por versión en siguiente arranque. No se acredita rollback transaccional de binario ni del instalador. Portable comparte perfil estable por diseño y docs advierten actualizar por extracción; no es aislamiento QA.
- Dependencia upstream: tauri-plugin-updater = ~2.14.1 en Cargo.toml; tres depfiles de target/debug/deps contienen tauri-plugin-updater-2.14.1 (0116c23e3552f147,21851d696db536ca,c83954e7adab7a68). No se localiza código vendorizado ni plantilla NSIS dentro del worktree; los depfiles referencian la caché Cargo externa, excluida por restricciones. Por tanto no se atribuye al plugin más que el contrato invocado y evidencia histórica de QA. Sin verificar implementación interna de firma/versión, política de cierre/reinicio/NSIS y rollback. No se ejecuta cargo metadata ni se abre la caché del usuario.
- Empaquetado: scripts/release/build-windows.mjs:1–156 y dependency-notices.mjs:1–60 revisados completos; manifiestos deben concordar, checks Windows x64, SHA256 de loader y PE, separa unsigned, exclusión de flags/clave QA, cargo --locked, recursos y licencias; comprueba Ed25519 sobre BLAKE2b y comentario firmado con version, manifiesto URL y SHA256; fuente commit/modified registrados. 0044 conserva staging sin limpieza. Copia portable no aislada; firma Tauri del instalador no equivale a Authenticode ni firma ZIP, y se documenta SmartScreen. Inventario de licencias reúne npm prod instalado y paquetes Cargo del metadata Windows, no comprobación jurídica individual ni SBOM de archivos reales. No se ejecutan builds, metadata, tar, firma ni publicación.
- QA distribución: update-flow-build.mjs:1–100 genera identidad y firma efímera, certificados, dos instaladores NSIS y fixture inválido; update-flow-lifecycle.mjs:1–161 instala en subdir de output, toca registro de desinstalación, CDP fijo, arranque de app y desinstalación; no apto Etapa A. Antes de bootstrap verifica metadatos build.json/registro/puerto, no identidad nativa ni DB ficticia; además configura CLI ficticia Codex después del arranque, no acredita bloqueo de detección Claude. Amplía el alcance de preflight 0047, no lanzar. distribution-server.mjs:1–89 escucha loopback, modos de manifiesto/arquitectura/firma/descarga/reportes, sin credenciales; report-error simula recibo ya registrado con corte de conexión, no reproduce captura+4xx+fallo de limpieza de Worker. update-flow-webview.mjs:1–76 cubre 204, anterior, metadatos, arquitectura, 503, corte, firma/version manipulada, instalador inválido, un run activo y progreso; lifecycle comprueba versión reabierta, proyecto, borrador, ajuste y mensaje. No cubre compactación, fallos de escritura de pending/borrador, restauración simultánea ni cola con preparación intercalada. distribution-webview.mjs:1–57 incluye rama --live-report con gh y envío real (prohibida). Los tests unitarios report.test mockean fetch/D1 y acreditan 409 deliberado tras pérdida de respuesta, no el 4xx con fallo de limpieza. No se ha ejecutado ninguna QA de distribución en esta auditoría.
- Evidencia adicional bloque 25: 0059 contraste directo de load extraída de AccountCard, 2/2 aserciones con resolutores ficticios; Mascot.test.tsx 7/7 correctas, Vitest 5.1.0, 1 archivo, 2.33 s, sesión 85130. Sin proveedor, DOM WebView2, red ni captura; no equivale a reproducción integral. La revisión del motor mascota se mantiene completa a nivel inicial de código.

### Bloque 26 — Estadísticas, proyección de tareas, compatibilidad histórica y arneses
- src-tauri/src/agents/insights.rs:1–251 completo, db/insights.rs:1–289 completo; agents/mod.rs:760–798; claude.rs:656–777,918–990; codex.rs:713–751,846–870; src/lib/insights.ts:1–175, stats.ts:1–195 y stats.test.ts; activityCenter.ts:80–112, TurnInsights.tsx:266–389. Recorrido de productores de métricas y tareas (normalización de snapshot, deduplicación de solicitudes y proveedor, estados y correlación de trabajadores), append/patch SQLite, eventos agent-insights y consumidores de progreso/tablas. Controles: estados desconocidos no son completados, tareas retiradas fuera del denominador, TaskUpdate deleted reconocido, progreso solo para fuentes de lista completa, sumas con contadores de cobertura y métricas ausentes diferenciadas de cero. No se atribuyen garantías de protocolo real a mocks. Historial de planes acumula snapshots distintos; coste de crecimiento y materialización JSON pendiente de medición con historiales largos, sin incidencia por umbral no acreditado.
- 0061: consulta de estadísticas calcula offset fijo de la fecha actual para todos los buckets SQL; realineación frontend de +2 horas no puede separar turnos ya agregados a otro día. Contraste aislado del código real stats.ts transpilado en memoria y fórmula SQL exacta verificada en fuente (no ejecuta Rust/SQLite): zona Europe/Madrid solo en proceso Node, ejecución ficticia 28/03/2026 23:30 CET, consulta 30/03/2026 CEST, día mostrado 29/03 pese a corresponder al 28/03. Total permanece 1. Sesión 13679, exit 0, seis aserciones incluyendo existencia de fórmula, offsets, fechas y total. Sin tocar reloj ni zona global. Pruebas stats.test.ts cubren relleno, granularidad y tokens, no cambios de offset. Revisar agrupación por fechas locales reales y límites de periodo.
- Compatibilidad histórica: db/prompts.rs:1–14 únicamente esquema; búsqueda de referencias confirma db.rs:388 y prueba de preservación, no comandos/UI activos. docs/activity-instructions.md:39–72 explica retirada; shared_context.rs:102–113 conserva retirada explícita de instrucciones previamente enviadas. No clasificar el esquema residual como funcionalidad rota ni borrar datos históricos. scripts/qa/instructions-claude-protocol.mjs:1–90 e instructions-codex-protocol.mjs:1–70 se refieren a contrato histórico y ejecutan CLI instalada; este último registra error y termina con código 0. No equivalen a suite actual satisfactoria ni se ejecutan. Falta contrastar retiro/migración completa contra versiones históricas y protocolo.
- scripts de raíz: personal-beta-config.mjs:1–39, link-skills.ps1:1–27, cargo-env.sh:1–7, brand.mjs:1–79 y tauri.mjs previamente recorrido. Enlazado de skills acepta cualquier reparse point existente, no verifica destino; se documenta límite estático, no se acredita fallo actual ni se cambia la junction. Marca y assets generan/reescriben destinos y limpian staging en finally; no se lanzan. Personal-beta permite target externo por entorno y comparte identidad de producción por defecto; no apto para QA aislada sin comprobaciones adicionales. No se abre otra ruta.
- src/main.tsx:41–46, src/dev/mockTauri.ts:1–445 y src/lib/tauriTransport.ts:1–30: mock puro sustituye IPC/eventos y devuelve null para comandos no contemplados; no reproduce backend. El modo nativo con persistencia (248–259) delega bootstrap, creación/borrado de proyectos/conversaciones, ajustes y borradores a IPC real sin validar identidad; send_message se bloquea, submit_message simulado. Ampliación de 0047, no vulnerabilidad de build distribuida por sí sola; el setup nativo (lib.rs:60 y siguientes) precede al mock frontend. No usar ?mock como acreditación de aislamiento nativo ni abrir CDP. Test aud001-repro.test.tsx (SSR, no hidratación real) y effectCleanup.test.ts (heurística AST de retorno de efectos; no prueba montaje nativo, todos los retornos ni todo ciclo de vida) revisados, sin modificar ni ejecutar.

### Bloque 27 — Worktrees: recorridos Git, IPC, SQLite y consumidores

- Lectura efectiva de worktrees.rs:16–75,375–765; lectura de WorktreeDialogs.tsx:1–395, worktreeActions.ts:1–76, db/worktrees.rs:1–220, lib/worktrees.ts:1–117, commands.rs:451–580, store.ts:710–741 y Sidebar.tsx:493–550. Se cerraron recorridos de status → integration → borrador, size → InfoDialog y removal_check → eliminación/retirada → SQLite/estado local. El tramo 76–374 del módulo nativo continúa parcial (lectura anterior truncada); no se marca como completo.
- Confirmadas 0062–0064: parser de status, límite del wrapper y tamaño incompleto. Solo 0062 tiene contraste aislado del mecanismo y consumidor real, no backend.
- Controles: eliminación usa git worktree remove sin --force y branch -d, revalida preflight y bloqueos; retiro DB conserva historial con conversaciones y conversation_root no recae en otra raíz. Importación secuencial conserva los upserts ya exitosos; un error de lote puede requerir reconciliación, no se asigna ID adicional por ahora. CreateDialog invalida la respuesta de preflight diferido con alive y cancela timer; comando repite comprobación. El recorrido de reparación y creación parcial ya está cubierto por 0027/0034, no se duplica.
- Git status usa -z; salida no se debe tratar como líneas. Prueba existente 674–764 cubre estado ordinario, borrado, rama exclusiva, reparación y tamaño de carpeta legible, no los casos anteriores. No ejecutar esa prueba: crea commits, usa temp_dir externo y muta repositorio ficticio; fuera de autorización. No se verificó quoting de worktree list, hooks de checkout, identidad Unicode ni estado parcial después de remove_dir y fallo de branch -d/DB. Son perspectivas pendientes, no nuevas incidencias.
- Se observan ignorados clasificados por basename y carpeta regenerable en removal_check; falta contrastar representación Git de directorios ignorados y su contenido antes de concluir sobre protección de archivos internos. No se prueba eliminación real.
- Grupo worktrees frontend mantiene R hasta cerrar host y efectos combinados; grupos Rust/DB continúan R. Sin QA integral ni nuevas compilaciones.

### Bloque 28 — Búsqueda, navegación, paleta y alternativa de navegador

- Recorrido estático: CommandPalette.tsx:1–165 → fuzzy.ts:1–107, actions.ts:1–75, ipc.ts:88 → commands.rs:146–148 → db.rs:754–793 → selectConversation/store.ts:584–619 y openChatFind:1188–1199 → ChatView.tsx:31–210 → ConversationSearch.tsx:1–155 → conversationFind.ts:1–68 → TurnActivity.tsx:1–66, Messages.tsx:386–430, Markdown.tsx:175–259; format.ts:1–107. Pruebas conversationFind.test.ts:1–26 leídas, no ejecutadas; no se localizó fuzzy.test.ts en la ruta consultada.
- 0065: fuzzy usa posiciones de lower sobre texto original, produce excepción por expansión Unicode. Contraste real aislado. No se ejecutó la paleta en DOM.
- Controles: debounce global 200 ms con alive y coincidencia de consulta; SQL parametrizado, conexión de lectura separada para DB en disco, máximo 24 conversaciones/una coincidencia persistida por conversación, consultas de 2–160 caracteres; selección de mensaje comprueba conversación activa antes de abrir búsqueda. Atajos excluyen composición, repetición, modal y estado no ready según App.tsx:63–95; runAction revalida disponibilidad. ChatView remonta buscador por conversación/request, restauración de scroll/foco con guard de conversación; cleanup de observers, timer de búsqueda live, rAF, highlights y listener de drag/drop; TurnActivity revela grupo seleccionado. No se afirma que todo acceso/modal/foco haya sido probado visualmente.
- Descartes de hipótesis: docs/qa/workbench.md:7–8,18 documenta explícitamente comparación Unicode parcial de SQLite y búsqueda local sobre texto fuente/actividad con fragmento aun cuando el render transforma Markdown/metadatos. No se clasifica esa diferencia como incidencia nueva. No se ha comprobado scroll para todos los formatos. Coste previo al límite: findHits materializa todas las coincidencias, textRanges construye Range para todas las visibles antes de slice(3000); coste estructural, sin medición ni ID de rendimiento nuevo. Falta analizar concurrencia de navegación con confirmación de fondos y ciclo de vida de consultas largas.
- Viabilidad de navegador: package.json:6–14,43 declara Vite y playwright-core; vite.config.ts:7–12 solo plugins React/Tailwind, server con strictPort; main.tsx:36–51 instala mock en navegador de desarrollo sin native; tauriTransport.ts:7–30 sustituye invoke/listen. Se localizaron dist/index.html y node_modules/playwright-core, no un motor Chromium en las rutas locales convencionales node_modules/playwright-core/.local-browsers ni node_modules/.local-browsers; git ls-files de ejecutables no encontró coincidencias. scripts/qa/studio.mjs:10–18,50–57, shot.mjs:4–20 y referencias de art-shots/composer-shots/mascot-states/visual-scenes muestran launch channel msedge o CDP; studio permite endpoint/base por variables de entorno y genera muchas capturas. No se acredita motor ejecutable ni perfil aislado completamente dentro del worktree. No se exploraron instalaciones/cachés externas, no se descargó navegador, no se inició Vite/Edge/CDP, no se modificó configuración. Alternativa de frontend simulada viable conceptualmente, ejecución bloqueada por recursos autorizados no localizados. No equivale a QA nativa. Si se autoriza explícitamente un navegador de sistema con perfil propio o aparece motor local acreditado, revaluar de forma aislada; no requerir esa ampliación para continuar código.
- Cobertura nueva individual de fuzzy, actions, conversación y paleta; src/components/chat, src/components/ui, src/lib, src/state, raíz y scripts/qa mantienen R. Próximo recorrido: permisos/capacidades y módulos auxiliares, worker de fondo/lifecycle o pestañas Workbench según prioridad.

### Bloque 29 — Permisos, revisión nativa y registro de capacidades
- Recorrido efectivo: PermissionMenu.tsx:1–138 → permissions.ts:1–108 → Composer.tsx:111–292,598–635 → store.ts:525–566,898–935,960–1015 → agents/mod.rs:85–167,480–494 → agents/queue.rs:51–113 → agents/codex.rs:280–478,572–578 y agents/claude.rs:118–167. ReviewPopover.tsx:1–86 y permissions.test.ts:1–40 leídos. Confirmados los valores por agente, precedencia conversación/global, confirmación explícita de opciones de riesgo, validación de valores y captura de permisos; no se atribuye al proveedor el resultado efectivo sin ejecución real.
- Revisión de agents/capabilities.rs:1–605, incluyendo fingerprint, exclusión, TTL, informes, parsers y pruebas; commands.rs:175–216 → store.ts:776–860,1230–1258 → AgentCapabilities.tsx:1–183, ModelPicker.tsx:15–80, SettingsView.tsx:550–587. Dos canales de lectura con tokens independientes; ver 0067 sobre generación compartida. El fallback de catálogo conserva última entrada de misma configuración con stale explícito; no se considera defecto por sí solo.
- Módulos auxiliares detect.rs:1–73 y util.rs:1–62 leídos íntegramente; resolución override/PATH/candidatos, timeout, comando oculto y kill_on_drop. La detección no comprueba exit status de --version si hay stdout no vacío; falta evidencia de consecuencia distinta de diagnóstico impreciso, se registra como observación para próxima pasada. Los buffers de output de detección/sondeo no tienen techo explícito antes de acumular; coste estructural, no medición. No se ejecutaron CLIs ni sondas. El temporal de esquema Codex utiliza directorio externo; prohibido invocarlo en este alcance. No se verifica semántica efectiva de permisos de review/start ni variantes del protocolo mediante mocks.
- Prueba de mecanismo 0066/0067: sesión 20848 exit 0, 13 y 9 aserciones respectivamente. TypeScript real permissionsFor transpilado en memoria para 0066 y modelos de ramas Rust/interleaving anclados en expresiones del código. No se ejecutó backend, DOM, proveedor ni SQLite, no se crearon fixtures ni archivos auxiliares. Pruebas existentes de permisos y capacidades inspeccionadas, no ejecutadas. No se modifica código.
- Pendiente: combinaciones de permisos con steering, planes, compactación y recuperación; identidad al relogin en mismo perfil y comportamiento nativo. Menús de esfuerzo/modelo y comandos siguen parciales. Grupos se mantienen R, sin inferir revisión completa de todos sus archivos.

### Bloque 30 — Worktrees pendientes, navegación de entidades eliminadas y Workbench
- Reconciliado informe en sesión 48766: 66 confirmadas, 22 contrastes, bloques 27–29 presentes, 475 rutas, HEAD/tag intactos. Inventario individual revisado con git ls-files para src/lib, src/state, src/hooks, src-tauri/src y scripts/qa; las lecturas efectivas siguientes se eligen de ese inventario, no se contabiliza como cobertura.
- worktrees.rs:77–374 y 470–570 leídos sin truncamiento; se completa el tramo de preflight/list/identidad pendiente del bloque 27. same_path normaliza separadores y compara ASCII sin caso en Windows, con canonicalize como segunda vía para alias existentes. Preflight valida rama/ruta absoluta/carpeta vacía/espacio y revalida antes de create. La prueba writable crea archivo y puede dejarlo si eliminación falla; no se ejecutó. main_dirty trata error como vacío; falta acreditar una consecuencia relevante adicional. starts_with es aviso léxico, no frontera de seguridad. --porcelain sin -z y quoting de rutas especiales sigue sin contraste real de Git; no se infiere fallo Windows. La salida truncada y grammar de status ya están en 0062/0063, no se duplican.
- Removal check: ignora por matching, clasifica basename importante y primera carpeta regenerable; no se acredita eliminación efectiva de secretos internos, no ejecutar borrado. Git remove sin force y branch -d son defensas independientes. Si se elimina directorio y luego falla rama/DB no hay transacción Git/DB; se conserva como perspectiva de reconciliación pendiente, no se duplica 0034 ni 0026. El parser de conflictos/rename y disk_usage permanecen registrados en 0062/0064.
- Recorrido de navegación y eliminación: store.ts:78–91,260–355,565–619,643–665,697–774,875–900,1118–1125; db.rs:586–597,659–679,755–793; sessionActions.ts:1–96; ChatView.tsx:31–97. Búsqueda global devuelve IDs persistidos, incluye archivadas deliberadamente accesibles mediante selectConversation y openOriginal; no se considera exposición por sí misma. isListed excluye archivadas de lista local; forkFlow inserta y selecciona, openOriginal comprueba existencia. La eliminación SQLite bloquea mensajes running; descarte provisional comprueba condición en sentencia única y espera escrituras. 0068 distingue purga de caché frontend de borrado físico. Pendientes: resultado global obsoleto mientras se selecciona mismo ID repetidamente, confirmación de navegación con fondo, convergencia de import/fork y selección al terminar operación.
- Workbench: workbenchTabs.ts:1–65, WorkbenchTabs.tsx:1–158, workbenchTabs.test.ts:1–43, RightPanel.tsx:1–180,187–218,235–345, styles/panel.css:98–155, useLayout.ts:1–61, visual/tabs.ts:1–20. Medición de títulos por idioma, ResizeObserver con disconnect, foco/teclado y overflow. CSS permite comprimir pestaña abierta y recortar nombre; prueba de 200px verifica presencia, no ancho efectivo; mínimo nativo y fórmulas no permiten afirmar que el caso artificial sea alcanzable con layout normal. No se clasifica como incidencia visual. Workbench cambia key por espacio y FileView cancela interval/guard alive; 0048 preservada. highlight.ts:1–63 y textCache.ts:1–28: lenguajes explícitos, máximo entrada 200k, LRU de 1M caracteres/256 entradas con escape; textCache.test.ts leída, no se repite sin nueva hipótesis. CodeLines divide texto antes de slice, límite de 6000 y 4000 para resaltado; coste estructural sin benchmark.
- windowPresence.ts:1–69 leído: único conjunto de listeners, AbortController, unlisten tardío, timeout de sondeo condicionado a visibilidad/minimización. Pendiente seguir host/worker y casos de rechazo de isMinimized sin nuevas señales. worktreeSpaces.test.ts:1–83 y provisionalConversations.test.ts:1–80 inspeccionadas: tests de cambio de espacio, provisional, borrado condicional; no verifican purga tras eliminación explícita ni tardíos. No se ejecutan: algunos consumidores IPC no interceptados explícitamente y no se necesita repetir controles previos. Sin nuevo contraste dinámico. Grupos R no promovidos a C.

### Bloque 31 — Compositor: selección, sugerencias, borradores y ciclo de vida de menús
- Lecturas efectivas individuales: Composer.tsx:1–770 (excepto 771–807, ya parcialmente revisado por adjuntos), ComposerSuggestions.tsx:1–265, ModelPicker.tsx:15–162, EffortMenu.tsx:1–34, primaryAction.ts:1–42; commands.ts:1–352, modelGroups.ts:1–83, catalog.ts:1–83, useAgentCatalog.ts:1–11; store.ts:356–402,850–885,961–1076,1148–1182; agents/mod.rs:135–192,590–644; commands.rs:152–158,395–420; db.rs:710–727. ChatView.tsx:188 remonta Composer por id de conversación. 0069 confirmada: limpieza no condicionada de borrador de comando/feedback. Se preservan guard ordinario, escritura ordenada, captura de permisos, rechazo de envío de comandos Codex y prohibición de adjuntos en comandos. No afirmar que cambiar de agente con comando armado ejecute en Codex: el backend lo rechaza; queda inconsistencia de etiqueta/disponibilidad pendiente de contraste de combinación cuenta/CLI. No se ha ejecutado provider.
- Ampliación de 0065 (mismo algoritmo, no nuevo ID): ComposerSuggestions.tsx:112–146 invoca fuzzy(query,file.name) y fuzzy(query,file.path) en render con catálogo de workspaceCatalog; commands.rs:405–407 ejecuta Workspace::catalog en spawn_blocking. Un nombre de archivo ficticio con expansión Unicode reproduce las condiciones ya demostradas por fuzzy. El compositor queda dentro del ErrorBoundary de ChatView (App.tsx:128–131), distinto alcance de la paleta. No se ha creado archivo Unicode ni probado render. commands.ts:303–314 pasa nombre ya convertido a minúscula, por lo que no se extrapola automáticamente el mismo índice incoherente a su búsqueda.
- Sugerencias: query diferida para archivos y guard de selección query/token, query inmediata para slash, 24 resultados, catálogo cacheado 30 s, alive para petición desmontada. Coste estructural: hasta 25.000 entradas evaluadas por dos fuzzy y sort antes de slice; no benchmark. Cache no incluye identidad de ruta si se repara worktree manteniendo id, perspectiva pendiente; cambio normal de conversación remonta por key. Atajos Escape/Arrow/Enter/Tab y composición revisados; ctrl/alt y envío de texto literal merecen contraste adicional, no se inventa uso del proveedor.
- Menús y visual: usePopupMotion.ts:1–60, PopupSurface.tsx:1–98, viewport.ts:1–24. Salida lógica separada de presencia visual, timeout 150 ms y cancelación al reabrir; reduced/off evitan espera; clonación DOM y congelación de geometría/animaciones internas, IDs HTML salientes retirados, inert. ResizeObserver, resize/scroll y rAF hasta 600 ms con cleanup. El coste del clon crece con los nodos del menú, sin medición. No se ha ejecutado composer-motion ni simulado DOM. No se ha localizado contradicción nueva del mínimo de viewport.
- Catálogo de modelos: normalización defensiva de esfuerzos/defaults, ids deduplicados, alias y familia, búsqueda por etiquetas/ids/exact, modelo antiguo permanece visible; selección modelo/esfuerzo revalida objeto prefs esperado, no reemplaza automáticamente selección retirada. commands.test.ts:1–117, modelGroups.test.ts:1–69, src/test/locale.ts:1–4, i18n/index.ts:1–96 y vite.config.ts leídos; pruebas unitarias no cubren combinación de cambio de agente, teclado durante IPC y borrador nuevo. 
- Inicio de recorrido worker (no declarar campo completo): field/host.ts:1–476 y field/field.worker.ts:1–55 leídos, en conexión con windowPresence del bloque 30. Worker único compartido, linger 10 s, mensajes por id, fallback tras error/timeout inicial, limpieza de observers/listeners/timers, transferencia bitmap y cierre al invalidar promesa. atlases es mapa sin límite explícito (clave de tamaños/DPR), pendiente cuantificar diversidad alcanzable antes de clasificar; dispose del motor y resize requieren lectura de field.ts. No se ha iniciado worker ni canvas. No reabrir controles de almacenamiento de fondos ya acreditados. 
- La matriz mantiene R en los grupos aún parciales. No nuevos contrastes dinámicos ni reproducciones; bloqueo visual previo permanece sin volver a comprobarlo.

### Bloque 32 — Preguntas nativas, bifurcaciones, persistencia de cola y recuperación

- Recorrido efectivo preguntas: claude.rs:786–831 → claude_questions / codex.rs:961–987 → codex_questions → interact.rs:54–163,193–314 → db/interactions.rs → Interactions.tsx:139–365, lib/interactions.ts:1–107, ipc.ts:136, commands.rs:373–374 → answer_question y respuesta nativa. 0070 identifica pérdida de identidad durante normalización, sin afirmar resultado de proveedor. Los textos secretos personalizados se enmascaran antes de guardar; las opciones seleccionadas se conservan incluso con secret=true, pero no se afirma que sean secretos por sí mismas ni se ha observado una filtración real. El fixture planning-mock-apis.mjs:101–111 contempla una pregunta secreta con opciones; el caso planning-webview.mjs:232–247 usa exclusivamente respuesta personalizada y comprueba items, no equivalencia de claves. 0021 sigue separado (orden de retirar canal al descartar).
- Lectura de agents/interact.rs:1–592, db/interactions.rs:1–335, db/sessions.rs:1–667, db/queue.rs:1–572, agents/steer.rs:1–90, agents/queue.rs:103–418 y db.rs:435–530. No se promueve automáticamente el grupo a C: falta cerrar combinaciones con memoria/contexto y migraciones. create_interaction asigna versión y supersede en transacción; transition_interaction exige estado anterior; answer_question verifica ejecución y mutex approval_io. recover_interactions cierra pendientes nativas tras reinicio. La bifurcación remapea message_id y crea IDs nuevos, deja histórico lo pendiente sin canal nativo; DecisionSegment identifica por mensaje/item. La exclusión de memorias retiradas es comportamiento deliberado, corroborado por test sessions.rs:425–468. Importación transaccional con PK de imported_sessions; no se acredita colisión real entre cuentas con IDs iguales. 0016 conserva pendiente semántica sin ancla; tests in-memory de fork/import no reproducen el proveedor.
- Cola: submit reserva ciclo de vida, captura preliminar persistida antes de resolver identidad, compara destino y revisión al actualizar; prepare_entry vuelve a verificar identidad/config/modelo/esfuerzo/adjuntos; start_run revalida mediante transacción de inicio; reconcile_queued exige cuenta original, sesión/turno exactos y completed, no levanta pausa automáticamente. interrupt_and_submit reserva preparing, espera el cierre con plazo de 20 s y comprueba ausencia de otra ejecución antes de iniciar. steer registra intento durable y finish_steer transacciona mensaje/cursor o pausa y borra diario; si guardar y storage_pause fallan, conserva la reserva por seguridad, no se clasifica fuga. db.rs:435–530 adquiere exclusión antes de restaurar y recuperar; recover_interrupted transacciona mensajes, intentos steer, pausas y cola. No extrapolar atomicidad a operaciones externas. 0009, 0010, 0013, 0018 y 0022 siguen diferenciados.
- Pruebas existentes contrastadas por lectura: interact.rs:512–570, db/sessions.rs:425–666, db/queue.rs:426–552 y planning-webview.mjs:215–263. Los casos in-memory de fork, archivo, deduplicación e interacciones no cubren 0070; los casos de cola con temp_dir externo no son autorizados. El QA WebView afecta a una instancia nativa y no se ejecuta. No se repiten tests ni se crea fixture nuevo conforme a la restricción de esta iteración.
- Pendientes específicos: relación de captura/edición con reserva de cuenta y permisos, cierres cruzados con compactación, consumidores de cola, contexto histórico y versiones, motor field.ts y QA residual. Lectura estática, cero reproducciones nuevas.

### Bloque 33 — QA residual de cola, reinicio, fixtures portables y consumidor

- Lecturas individuales: execution-queue-webview.mjs:1–659; execution-queue-agent.mjs:1–418; execution-queue-build.mjs:1–46; execution-queue-tauri.json:1–26; planning-restart-check.mjs:1–80; scripts/personal-beta-config.mjs:1–39; QueueTray.tsx:1–330; agents/mod.rs:953–1018. Se contrastó el recorrido submit→finish_run→message_queue/queueChanged→QueueTray con escenarios de cancelación, configuración congelada y reconciliación. 0071 documenta expectativa obsoleta con efecto de abortar verificaciones posteriores; distinto de 0030 (falso positivo de steering).
- Fixture de cola: identidad simulada por perfil, catálogos con modelos retirados, confirmación de turnId, eventos duplicados, respuestas incompletas, rechazo/cancelación, historial durable local y contadores sintéticos. Los tests portables sí correlacionan threadId/turnId y parentMessageId en steering (516–535), comprueban resultado exacto y pausa de recuperación (556–628), cuenta/modelo/esfuerzo (340–386,474–514) y reenvío de sandbox tras rechazo o respuesta incompleta (439–454, solo isolated). No extrapolar a revisión review/start, permisos reales ni semántica nativa de bifurcación. El fixture conserva tags y datos sintéticos, no se inicia. Los escenarios de visualizaciones usan otros helpers no leídos íntegramente en este bloque.
- Ampliación de 0047: planning-restart-check.mjs:12–32,54–75 conecta CDP fijo y ejecuta bootstrap antes de verificar identidad/perfil; busca proyecto por nombre y cuentas por prefijo de etiqueta; si no hay coincidencia de cuenta, no exige ID antes del submit. Crea dos conversaciones y envía solicitudes. No ejecutar: la selección no acredita aislamiento y puede tocar una instancia equivocada. No se afirma uso de credenciales reales ni que haya ocurrido. El portable de cola también abre/siembra DB de QA fija fuera del worktree en variantes históricas y usa UUID en isolated (47–78,243–278); restaurar claves y borrar proyectos creados al final no prueba que no se haya tocado estado ajeno. El módulo personal-beta-config permite rutas de artefactos/ejecutable/salida externas por env; no importarlo ni resolver valores reales. Son controles de alcance, no vulnerabilidad demostrada del producto.
- Build QA copia exe, loader y avisos, elimina variables de firma/endpoint y usa --locked; rc1 selecciona NSIS y nombre histórico. La configuración QA de cola fija identificador distinto y endpoints updater vacíos, pero no prueba identidad de binario ya existente. No se ejecutó build, instalación, empaquetado, lectura de APPDATA ni consulta de fuente externa updater. 
- QueueTray: resume deshabilitado con storage/blocked/review, confirmación para reintentos y pausas de fallo, reconciliación solo Codex y feedback al volver; focusRow y CSS.escape; bloqueo ref durante acciones y edición. Editor conserva destino si no se confirma cambio, restablece permisos específicos al cambiar agente, deja backend validar catálogo efectivo. No se afirma cobertura de todos los cambios rápidos, edición concurrente o accesibilidad visual; pendiente revisar consistencia de cuenta seleccionada vs catálogo presentado. 
- Se movió la ampliación previa de 0065 a su propia entrada para evitar atribución errónea. Todos los hallazgos previos se conservan. Sin prueba ejecutada, reproducción visual ni contraste aislado nuevo; 0016 pendiente y QA nativa bloqueada como antes.

### Bloque 34 — Contraste determinista de borradores y navegación durante envío
- Se reconcilió el informe real: 33 bloques, 70 confirmadas, 0016 pendiente, tag publicado intacto, único archivo sin seguimiento el informe. Se inventariaron individualmente src/lib, src/hooks, src/state, src-tauri/src/db y agents para seleccionar perspectivas aún parciales; no se contabiliza inventario como auditoría.
- Se amplía 0069, no se crea incidencia duplicada. Composer.tsx:55–151,275–343,475–516; ChatView.tsx:30–75,188; store.ts:330–380,565–619,850–870,961–1025,1148–1182; composerSelection.test.ts:1–214. El test existente de cierre/borrador no reproduce los callbacks del compositor. Contraste Node sesión 9491, 12 escenarios / 24 aserciones, código real de los cuatro callbacks extraído, simulación de dependencias y cambio A-B-A; resultado éxito borra A únicamente en comando y cambios, rechazo conserva ambos borradores. No DOM, IPC, DB real ni proveedor. El primer intento de construir el arnés en JS de herramienta falló antes de ejecutar comando por interpolación; se corrigió solo el arnés en memoria y no dejó archivos. La evidencia se incorpora a 0069 y aumenta a 23 el número de mecanismos con contraste aislado (70 confirmadas, no nuevo ID).
- Consolidación de bloque 31: selectores, sugerencias, menús y host/worker ya persistidos. No volver a clasificar las lecturas de field.ts:1–180 como revisión completa del motor. Pendiente motor 181–2539, consumidores, catálogo según cuenta y pruebas combinadas.
- Siguiente recorrido: memoria/contexto, migraciones, IPC auxiliar. Conservados todos los hallazgos y restricciones anteriores.

### Bloque 35 — Memoria, Context Engine, compactación automática y contratos de persistencia
- Lecturas efectivas adicionales: db/memory.rs:1–674 (esquema, autoría, revisiones, edición, archivo, retiro, propuestas, entregas y tests; tramos ya acreditados solo en contexto de nuevo orden); agents/shared_context.rs:1–460; state/context.ts:1–204; lib/context.ts:1–253; ContextDialogs.tsx:1–234, ContextIndicator.tsx:1–164, GoalCapsule.tsx:1–102, ContextSettings.tsx:1–86; commands.rs:584–663; db.rs:916–991; agents/context.rs:418–590; claude.rs:485–535 y codex.rs:775–820. 0072 confirma orden invalidación/reconfirmación de compactación automática. Contraste SQL aislado sesión 22540: 10 aserciones, se añade un mecanismo dinámico aislado. No inferir comportamiento de resumen del proveedor.
- Controles: save_memory comprueba conversación/autor de origen, contenido/categoría, limita prioridad ordinaria y transacciona revisión; import_memories rechaza fuente ajena/no asistente, transforma instruction a constraint de agente, inserta y archiva dentro de transacción, no elimina originales. Búsqueda de referencias a importMemories solo devuelve declaración e implementación en state/context.ts; no se afirma que exista un botón actual para reintentar una importación tras commit/refresh fallido. Código residual de propuestas no equivale a defecto visible. set_goal crea/promueve en operaciones separadas; 0012 ya cubre duplicación por restauración, falta acreditar otra vía concurrente real. No se ha ejecutado carrera Rust ni migración histórica completa.
- La selección del motor excluye memorias archivadas, diferencia Off y Economy/Custom, mantiene prioridad y avisos de presupuesto; el bloque de referencia no otorga permisos. El chequeo de adjuntos de contexto compara rutas normalizadas léxicas y existencia; no es una garantía canonical de symlinks, pero en este recorrido solo describe referencias históricas, no abre archivos. No se extrapolan controles de workspace. Revisión de estado: refreshStatus usa token por conversación/agente; loadMemories no tiene guard de generación ni mutación, puede reemplazar una lista más reciente; falta contraste específico de llegada tardía para no confundir con 0032 (interacciones). ContextIndicator refresca por versión/agente/busy, no por cuenta activa directamente, perspectiva pendiente en recorrido de cuentas. Los grupos se mantienen R por combinaciones e históricos pendientes.
- Coste estructural: context_status (spawn_blocking) carga historial entero, calcula planes fresh/resume incluso con includeBlock=false, consulta memorias dos veces y agrega categorías. ContextIndicator y ContextCard pueden disparar lecturas al abrirse. No se ha medido coste ni RAM. El filtro y agrupación de memoria procesan lista completa; DOM no probado. Pruebas de memoria existentes inspeccionadas, no ejecutadas de nuevo. Sin cambio de código ni navegador.

### Bloque 36 — Editor de cola y catálogo por cuenta
- Revisión efectiva del recorrido: QueueTray.tsx:1–330, useAgentCatalog.ts:1–11, store.ts:335–342,776–800,895–940,1238–1253; ipc.ts:100,119–120; commands.rs:203–206,320–321; agents/capabilities.rs:88–159; agents/queue.rs:51–101,237–272,341–418; db/queue.rs:139–149,224–233. El catálogo visible se deriva de cuenta activa, no del destino editado. La captura real y el despacho revalidan destino e identidad. No hay ejecución cruzada demostrada. El editor mantiene controles activos durante guardado, solo deshabilita Cancelar/Guardar y protege Escape y doble envío; navegación remonta Composer (ChatView.tsx:188). El cierre de una clausura anterior no escribe texto de la conversación nueva. Rechazo conserva edición si permanece montada; navegación descarta estado local sin cancelación de la operación original.
- QA execution-queue-webview.mjs:323–338 solo edita texto antes de guardar; queueEvents.test.ts:1–88 verifica eventos y lecturas correlacionadas, no edición concurrente. mockTauri.ts:329–335 ignora destino y captura, no acredita validación productiva. catalog.ts:1–83 normaliza catálogo sin identificar destino alternativo. Se conserva la revisión de migraciones pendiente para bloque 37.

### Bloque 37 — Compatibilidad histórica de cola, migraciones y lecturas de memoria
- Contraste histórico mediante git show de tags locales v1.0.9 y v1.0.10, sin checkout: agents/queue.rs:9–27 mantiene exactamente ProviderTarget y QueuedInput; SendRequest de 1.0.10 (agents/mod.rs:36–53) conserva campos obligatorios actuales, nuevos campos de 1.0.11 son Option/default/skip (mod.rs:38–80). La fixture de migración db.rs:1239–1240 introduce payload plano que no representa el formato producido por aquellas versiones. No se confirma regresión histórica. El test compara bytes de filas y no usa lector tipado de cola; una fila malformada activa hace fallar entries (db/queue.rs:79–97,108–118), limitado por conversation_id y exclusión done/removed; store.ts:887–899 conserva caché anterior y muestra error. Pendiente revisar estrategias de recuperación de datos arbitrariamente dañados, sin atribuirlos a migración histórica.
- db.rs:1135–1408: revisión efectiva de tests de preferencias por agente, migración idempotente, fixture pública con snapshot de columnas originales, integridad, cursor confirmado/incierto, rollback de DDL, título y cascada de proyecto. No ejecutados los que crean perfil externo. db.rs:292–395,435–530: defaults, transacción IMMEDIATE, bloqueo propietario y recuperación transaccional; se mantiene limitación de restauración anterior. db/instructions.rs:207–435: pruebas de conservación de instrucciones/prompts, recibos/retiros por corte, separación de cuenta/sesión, bifurcaciones encadenadas tras eliminación y notas de forks previos, orden y colisiones (lectura estática previa, no ejecución). Quedan perspectivas de concurrencia de objetivos y migración de retiradas en Rust.
- Contexto: state/context.ts:44–80,82–157,178–203; commands.rs:584–650; ipc.ts:167; ContextDialogs.tsx:64–120,130–135; GoalCapsule.tsx:15–102. 0075: lecturas sin token de memoria, a diferencia de refreshStatus. Cambio de conversación conserva separación por clave; versión no invalida lecturas. No altera SQLite por sí mismo.

### Bloque 38 — Ciclo de vida gráfico, atlas y presencia
- Revisión efectiva de ciclo de vida: field.ts:1423–1538,1756–1815,2186–2539; host.ts:1–476; field.worker.ts:1–55; windowPresence.ts:1–69; Background.tsx:59–154,165–257,309–405; backdrop.ts:123; field.test.ts:1–25. Atlas por clave de geometría/DPR/font, reutilización de promesa, sin expulsión; 0076. Motor 2D y scratch canvases, no se atribuye fuga WebGL. Cambios de textura reconstruyen renderer; bitmap previo se cierra al sustituir atlas y al desmontar. El atlas permanece asociado al motor al abandonar ASCII hasta sustitución/desmontaje. Cache de canvas independiente del worker y del contador users.
- Worker único, ids crecientes, replies por id, fallback con canvas nuevo, watchdog 2500 ms para primera imagen, terminate tras 10 s sin usuarios; al fallo global limpia replies y activa fallback. Resize y atlas asíncrono verifican disposed y pendingAtlas, cierran bitmap obsoleto; ventana oculta cancela bursts, puntero y watchdog, detiene loop continuo; al volver repinta y resize. Desmontaje normal elimina listeners, RAF, temporizadores, observers y suscripción. Background usa amount/intensidad para desmontar, reduced/still para desactivar movimiento continuo, cubierta para suspender; governor limita carga y puede quedar en probe o detenerse.
- Carencias residuales: excepción síncrona postMessage durante dispose podría interrumpir limpieza, fallo de resize después del primer frame sin watchdog, comportamiento real de contexto Canvas perdido y restauración nativa; no se acredita incidencia con frecuencia ni alcanzabilidad real. Cambios de look/resize de campo estático pueden dibujar oculto (mayDraw permite !animate); no se equipara a loop continuo. La prueba field.test.ts verifica cobertura de celdas y nivel de detalle, no lifecycle/fallback/visibilidad. No se ejecutó navegador ni GPU; queda pendiente medición y revisión del muestreo visual en equipos limitados.

### Bloque 39 — Preferencias, zoom, presencia y muestreo
- Revisión efectiva: usePreferences.ts:1–84; useAppearance.ts:1–102; viewport.ts:1–24; windowPresence.ts:1–69; App.tsx:34,163–177; SettingsView.tsx:855–975,1200–1211; state/store.ts:456–510,552–563; commands.rs:177–189; db.rs:1007–1031; tauri.conf.json:16–26. Recorrido escala: selector 90–120%, estado optimista, persistencia JSON bajo mutex SQLite, efecto WebView independiente. 0077. Bootstrap aplica settings al resolver; null/default de densidad y lectura, clamp numérico finito de escala, contraste legado y locale; chatWidth usa in (incluye propiedades heredadas), intensidad manual no valida enumeración: riesgo de configuración inválida, sin origen ordinario acreditado. Fallo de persistencia normal muestra toast y conserva estado optimista; semántica explícita, pendiente contraste de orden de escrituras nativas.
- viewport guarda último tamaño usable (320x200 de umbral), protege transitorios de minimización; maxZoom calcula área a partir de currentZoom confirmado, no en vuelo. Resize debounce 160 ms, cleanup elimina listener/timer, no invalida IPC iniciado. Configuración Tauri mínimo 760x520; floor 0.9 no garantiza mínimo si área real menor, no afirmación nativa.
- Muestreo: solo turno activo, auto, animaciones y no reduced-motion; 2 s RAF, pausa 45 s, últimas 10 muestras, baja tras dos muestras <45 FPS, no subida hasta remontaje (política conservadora declarada). Presencia cancela RAF/timer y reinicia contador bajo; listener media query y suscripción se liberan. Indicador de rendimiento conserva última muestra, no benchmark actual. Aplicación de CSS en html y preferencia de sistema; no repetición del motor gráfico. Pendiente comprobar orden efectivo nativo setZoom/resize y latencia, accesibilidad y mínimo mediante entorno autorizado.

### Bloque 40 — Actividad, normalización y proyecciones de agentes
- Revisión efectiva: lib/activityCenter.ts:1–112, lib/turnActivity.ts:1–255, state/activityCenter.ts:1–26, lib/activity.ts:1–170, components/activity/ActivityCenter.tsx:1–183, components/chat/TurnActivity.tsx:1–66, components/panel/TurnInsights.tsx:88–175, store.ts:1320–1413; activityCenter.test.ts:1–56 y turnActivity.test.ts:1–100. Recorridos de datos normalizados: Codex codex.rs:624–711,730–880 (commandActions, estados, textos y fases, planes, subagentes y turnos); Claude claude.rs:643–715,919–961,980–1093 (resultados, deduplicación de resultados de tareas, TodoWrite, TaskCreate/Update, agentes, herramientas de lectura y cambios); agents/mod.rs:708–811 (item, delta, proyección y checkpoint); agents/insights.rs:14–35,57–101,111–155; db/insights.rs:10–55,76–161,227–260; db/queue.rs:558–572; commands.rs:796–797.
- 0078: readPath concatena varias acciones de lectura de Codex como una sola cadena, no unión de rutas; conteos de archivos consultados pueden ser menores o mayores que los distintos informados. También cuenta acciones iniciadas/fallidas, no confirma éxito; protección: deduplicación de id y cambios aplicados solo completed. No duplica 0042 (carrera asíncrona de lectura de Activity Center).
- Protecciones: la cola global incluye pending/blocked/review y pausas; prioridad de espera y parada; registro reciente acotado a seis conversaciones, el run activo prevalece sobre recientes. Planes completos únicamente de TodoWrite/turn/plan/updated; TaskCreate/Update no inventa total. Persistencia por message_id, identidad nativa única y guardia status=running; snapshots consecutivos idénticos se omiten, métricas duplicadas se excluyen. Subagentes sin cierre confirmado se presentan desconocidos al terminar. Eventos Codex de métricas/plan/subagentes verifican identidad; filtros turnId y closed_turns. Frontend finished verifica runId. No se midió coste real: agrupación y resumen recorren items, snapshots crecen por actualización distinta, recientes limitados; historial de revisiones y retención temporal de insights quedan para cobertura residual. Pruebas frontend cubren agrupación, deduplicación simple, fuentes de progreso, estados y una acción por comando; no cubren conjuntos de rutas de varias acciones ni alias. Pendiente revisar upsert de backend/frontend, regresión de estados terminales, identidad de subagentes y uso de insights en Workbench sin repetir 0042.

### Bloque 41 — Eventos, transporte y avisos nativos
- Revisión efectiva: lib/events.ts:1–51, lib/tauriTransport.ts:1–30, lib/nativeNotices.ts:1–46 y nativeNotices.test.ts:1–44, hooks/useActivity.ts:1–39, App.tsx:38–95, main.tsx:7–53, state/store.ts:344–361,456–510,584–619,1269–1413,1421–1458; agents/mod.rs:234–286,708–729; agents/interact.rs:222–234; notify.rs:19–213; lib.rs:39–94,182; commands.rs:20–48,368; ipc.ts:29–42,165; TurnInsights.tsx:47–71, TimelineItems.tsx:155–157,246. 0079: frontend acumula salida en vivo sin aplicar límite del backend; agrupación RAF preserva orden anterior a evento no incremental, pero no acota volumen.
- Protecciones: filtro runId, upsert por id, retención de campos no nulos Rust, cierre de RAF/listeners al desmontar, suscripción de insights con token y registro antes de primera lectura; useActivity cancela timer de pose final. Avisos limitados por configuración en frontend y Rust, validación tipo/agente/clave, deduplicación de 256 claves, tap restaura ventana y selecciona conversación por id existente, cancelados/interrumpidos no avisan. Sin duplicar 0033. La prueba de aviso cubre composición y deduplicación, no entrega/tap nativo. Reserva de clave antes de show y error silenciado pueden impedir reintento, pero no se acredita un productor de reintento habitual. El foco DOM no garantiza visibilidad nativa (windowPresence existe), queda riesgo condicional.
- Hidratación: suscripciones async y bootstrap concurrentes; cleanup tardío protegido por cancelled, pero no bloquea callbacks durante registro pendiente; bootstrap expone activeRuns no usados por init, startup normal crea Studio nuevo. Pendiente acreditar escenario real de rehidratación con ejecución activa o carrera de notificación antes de listener. pendingInteractions inicial reemplaza mapa completo sin generación; evento también reemplaza mapa; posible respuesta obsoleta, sin contraste nativo ni duplicar 0032 (lectura de interacción). No se confirma un defecto adicional por estas hipótesis. Fixture transport usa mapa local y Promises, no semántica real de Tauri.
- Riesgo estructural de salida 0079 verificado sin benchmark, no se ejecutó Windows ni QA nativa. Continúan pendientes rutas y worktrees, arranque y scripts QA residuales.

### Bloque 42 — Worktrees: identidad y retirada parcial
- Revisión efectiva residual de worktrees.rs:16–176,265–374,470–611,619–674; commands.rs:446–579; db/worktrees.rs:1–220; WorktreeDialogs.tsx:337–395; worktreeActions.ts:1–76; store.ts:694–741; Sidebar.tsx:493–550. 0080: retirada de carpeta antes de verificar rama y antes de confirmar retiro en SQLite; fracaso posterior deja registro activo y diálogo con comprobación antigua. Diferente de 0026 (reserva), 0027 (reparación), 0034 (creación), 0035 (reactivación), 0062–0064.
- Identidad: parse_worktree_list separa bloques por LF doble, normalize recorta espacios y separadores, Windows compara ASCII case-insensitive; canonicalize permite alias existentes (incluidos junction/symlink si resolubles); SQL lower(path) no comparte canonicalización ni garantiza plegado Unicode. El wrapper devuelve UTF-8 lossy. El uso sin -z no acredita por sí solo quoting incorrecto en rutas Windows válidas: no se ejecutó Git sobre rutas especiales ni se fabricó prueba nativa; caso CRLF sintético tampoco acredita salida productiva. Se conserva como limitación, no incidencia nueva. Status porcelain v2 ya tratado en 0062. No se extrapola a workspace.rs.
- Protecciones: preflight exige ruta absoluta, rama válida/disponible, espacio y destino vacío; creación revalida, importación exige pertenencia al listado Git y excluye principal; reparación valida listado pero limitación 0027; retirada usa Git sin force y branch -d, bloqueo por cambios/cola/runs, conserva historial y conversation_root impide fallback a otro directorio. La comprobación de ignorados opera sobre nombres reportados por Git, no garantiza inspección de todos los descendientes; no se prueba pérdida de secretos. Integración merge-tree --write-tree puede escribir objetos, no se ejecutó. Pruebas existentes de lista ordinaria/estado/retirada, sin quoting especial ni fallo parcial; test de ciclo crea commits y temporales externos, no ejecutado. Riesgo residual de caché status tras reparación/retirada y SQL identidad de alias, sin nuevo ID sin contraste de alcanzabilidad.

### Bloque 43 — Objetivo activo y retirada histórica de instrucciones
- Revisión residual efectiva de db/memory.rs:24–68,253–343,500–524 (test secuencial localizado; garantías limitadas al recorrido ordinario), commands.rs:584–663, state/context.ts:99–111, GoalCapsule.tsx:22–42,67–98, agents/context.rs:426–466,589–590; db/instructions.rs:1–206. Se amplía 0012 con contraste de SQL real de set_goal, no se crea nuevo ID. El guard busy del componente protege reapertura ordinaria, no establece unicidad transaccional ni demuestra simultaneidad alcanzable desde UI normal.
- 0012: active_goal, save_memory y promoción se ejecutan bajo locks separados; la promoción de memoria y revisión son dos escrituras autocommit. DDL no impone unicidad de objetivo activo. SQL en memoria con intercalación explícita: mientras A tiene prioridad 1, B observa ausencia y crea otra fila; ambas promovidas producen dos objetivos, el selector devuelve B. Una interrupción entre UPDATE de memoria y de revisión deja prioridades diferentes; no se indujo fallo real de SQLite/Rust. No se ha acreditado frecuencia de concurrencia productiva; la vía desarchivar anterior permanece confirmada.
- Instructions Center retirado: migrate_retirements recupera evidencia directa de notas/entregas, separa sesión/cuenta, propaga corte de linaje raíz→hojas, usa INSERT OR IGNORE para no sobrescribir evidencia directa, maneja padres eliminados, copia y resuelve bifurcaciones; confirmación por mensaje de la conversación. Se conserva retirada incluso en Off sin enviar texto del centro. No se detecta defecto nuevo en datos válidos; ciclos/JSON dañados no producidos por recorridos normales quedan fuera del contraste, sin atribuir riesgo nuevo por corrupción arbitraria. Tests históricos leídos en bloque 37, no repetidos. No se llama proveedor ni se ejecuta migración nativa.

### Bloque 44 — QA residual: actividad, avisos y protocolos de control
- Revisión estática efectiva de scripts/qa/notification-tap.mjs:1–69, agent-insights-webview.mjs:1–191, check-test-models.mjs:1–96, control-claude-protocol.mjs:1–131, control-codex-protocol.mjs:1–215; execution-queue-webview.mjs:535–554,586–595,632–635; docs/control-center.md:129–138; TurnInsights.tsx:31–86,126–133. Ningún script ejecutado. 0081: selector de turno eliminado de producción sigue exigido en helper invocado; 0082: check de rechazo de steer y estados finales no los exige.
- notification-tap: amplía 0047 (bootstrap antes de verificar identidad); comprobación lee preferencia ui.lastConversationId, no DOM, y número de runs activos no mayor que previo, no identidad ni historial; no acredita tap ni ausencia de ejecución corta. Por ser herramienta manual observacional y no aserción independiente del tap humano, se registra alcance insuficiente sin otro ID.
- agent-insights: buenas aserciones de identidad de sesión, snapshots métricos, tareas, workers, uso y persistencia tras reinicio; la prueba de foco capturada en focusReturned sí se exige al final del llamador (se descarta falso positivo por catch aislado). El contrato UI anterior a fase 6 invalida recorrido visual, no demuestra fallo de aplicación.
- check-test-models: usa home personal y CLIs reales para initialize/model/list, no ejecutable autorizado; comprueba modelos y esfuerzos exactos, salida no cero si faltan; solo consulta primera página del catálogo Codex (cobertura incompleta si hay más páginas), no prueba modelo ejecutable ni cuenta simulada. control-claude es sonda descriptiva: mock loopback con perfil temporal, guarda resultados sin aserciones, no afirmar regresión aprobada; control-codex tiene checks nominales que aceptan resultados incorrectos. Ambos crean temporales externos/CLIs reales, Codex además commit; no se ejecutan. No se afirma aislamiento de red completo por base_url local. Se preservan límites de QA nativa y fuentes de 0016.

### Bloque 45 — Protocolos históricos de planificación y simuladores
- Revisión efectiva de scripts/qa/planning-claude-protocol.mjs:1–271, planning-codex-protocol.mjs:1–210, planning-mock-apis.mjs:1–171, instructions-claude-protocol.mjs:1–103, instructions-codex-protocol.mjs:1–70; planning-webview.mjs:87–313 y docs/planning.md:1–51. Contratos: Claude plan por ExitPlanMode/can_use_tool, aprobaciones por tool_use y preguntas por updatedInput.answers; Codex collaborationMode por turno, plan propuesto distinto de checklist, respuestas por id, turno nuevo para implementar. No repetir revisión de retiro de Instructions Center ni afirmar semántica real de 0016.
- Ampliación 0082: sonda Claude manual acepta catálogo de peticiones vacío mediante every; cancelación considera salida de proceso sin evidencia de resultado y no exige que haya llegado pregunta/interrupción. Contraste aislado de esos checks y del steer Codex con respuestas falsas. Separa las sondas descriptivas de herramientas/MCP/archivos de las pruebas normativas; el informe de instrucciones Codex captura error y exit 0 deliberadamente observacional (ya registrado); Claude también puede producir requests=0, no acreditar carga.
- Simuladores: selección de escenario y resultados por historial completo (Claude exits/results globales, Codex outputs y modo), sin correlación por id de herramienta/turno; pueden contestar según resultado antiguo si se reutiliza sesión. Los casos de preguntas y planes independientes usan conversaciones nuevas; no se acredita fallo de esos casos ni nuevo ID. Log requests.jsonl append y selección de último registro por API en algunos checks: debilidad de evidencia histórica, no prueba de fallo de flujo. Aprobación cruzada comprueba versión registrada y nota id/version/agente, pero mock responde implementación sin comprobar texto exacto, ya tratado en 0019 y contraste posterior fase 7. Pregunta secreta usa dato ficticio, prueba masking en items y respuesta guardada, no afirma ausencia de toda exposición. Pruebas sí rechazan opciones inválidas, respuesta repetida, aprobación obsoleta, pregunta cancelada, bifurcación histórica; no se ejecutan por 0047/CLI/temp externos. CodeQL Object.hasOwn aplicado a selector dinámico de escenario; no nueva vulnerabilidad productiva. No se abrió puerto, servidor ni proceso proveedor.
- Se cierra familia de protocolos históricos de planificación/instrucciones mediante revisión estática y contraste del arnés; quedan scripts no revisados de otras familias y configuración residual, no se declara toda QA cerrada.

### Bloque 46 — Diagnósticos de agentes y contratos auxiliares de acciones
- Revisión efectiva nueva de lib/agentErrors.ts:1–62, agentErrors.test.ts:1–33, agents/mod.rs:1035–1087,1215–1221, claude.rs:903–910, codex.rs:878–896, db/queue.rs:278–320, db.rs:875–883, Messages.tsx:225–275, store.ts:425–431 y Composer.tsx:350–355 (inyección localizada). 0083: redacción de diagnósticos no cubre correctamente valores separados del nombre de campo. No se leen ni usan credenciales ni registros reales.
- Clasificación de error: Rust conserva detalle recortado a 1200 caracteres tras redacción; frontend separa resumen y detalle, traduce resumen y presenta texto escapado por React. Reglas heurísticas pueden confundir números o palabras presentes en detalle con códigos; no se acredita incidencia adicional independiente. Acciones de retry solo preparan texto en compositor, no reenvían; inyección concatena borrador anterior y no reconstruye adjuntos ni preferencias originales; no equiparar a repetición exacta del turno. Reauth/límites abren cuentas, resume abre importación, no reanuda automáticamente. Prueba de clasificación no cubre efectos reales de botones.
- Revisión complementaria de contratos lib/actions.ts:1–75, App.tsx:64–95, lib/commands.ts:156–234,261–352, commands.test.ts:1–117, ModelPicker.tsx:20–162, modelGroups.ts:1–83 y modelGroups.test.ts:1–69, Composer.tsx:188–270,275–343; estos recorridos ya cubiertos en bloques previos se consultan únicamente para cerrar dependencia de errores/acciones. Se preservan guards de diálogo, composición IME, ejecución explícita y revalidación backend; grupos conservan modelos antiguos deliberadamente, catálogo vacío/error con status, no duplicar 0069/0073. No se ejecutan pruebas que ya se habían leído ni UI nativa. Matriz: nueva cobertura de familia de diagnósticos, acciones y errores; queda revisión de configuración residual.

### Bloque 47 — Manifiestos, configuración y cadena de suministro
- Revisión efectiva: package.json:1–55, tsconfig.json:1–19, vite.config.ts:1–13, index.html:1–14, .gitignore:1–80, src-tauri/Cargo.toml:1–52, tauri.conf.json:1–78, capabilities/default.json:1–23 y live-preview-bar.json:1–10, main.rs:1–6, build.rs:1–18, windows-app.manifest:1–14, windows-manifest.rc:1–2, lib.rs:181–235. Contraste de los consumidores distribution.rs:17–68, live_preview/mod.rs:52–57, build-windows.mjs:1–78, ci.yml:1–67 y release.yml:1–48 sin repetir verificación de empaquetado. TS estricto, Vite puerto fijo, objetivo Chrome120, Vitest Node; cobertura de componentes depende de mocks, no nativa. Common Controls v6 en recursos Windows incluso pruebas; no se compila.
- Configuraciones QA revisadas íntegras: agent-experience-tauri.json, agent-insights-tauri.json, background-tauri.json, beta2-tauri.json, execution-queue-tauri.json, interactive-views-tauri.json, pattern-tauri.json, rc1-tauri.json, studio-tauri.json, visual-previews-tauri.json, workbench-tauri.json. Identificadores distintos de producto, todos endpoints updater vacíos; background/pattern añaden permisos de ventana en QA; RC1 fija versión histórica y no genera updater. Esto no acredita identidad de proceso CDP, endpoints de agentes, cuentas ni aislamiento de almacenamiento; no ejecutar. IPC restringido por webview y guard adicional de comandos; no inferir seguridad total de prefijo lpbar ni CSP.
- Lockfiles: sesión 81771 exit 0, cinco aserciones de igualdad package/lock raíz y dependencias, Tauri/Cargo versión 1.0.11, 391 entradas npm incluida raíz, origen registry.npmjs.org y sin entradas registry resueltas sin integrity; Cargo.lock 533 paquetes (532 registry), solo crates.io-index y checksum presente para todos (sesión 43935). Tauri 2.12.5, updater 2.14.1, webview2-com 0.39.1, windows 0.62.2, rusqlite 0.41.1. Son verificaciones de manifiestos locales, no auditoría de CVE, integridad de archivos instalados o autenticidad remota. Workflows usan npm ci y cargo --locked, permisos contents:read, secrets solo en paso firmado, no publicación automática. Tags mutables de Actions y toolchain stable son riesgo de reproducibilidad/supply chain, no vulnerabilidad acreditada. No se consulta red, caché Cargo, variables de firma, ni se instala o empaqueta. Limitación de updater 2.14.1 intacta; firmas y artefactos reales no reproducidos.
- Matriz actualizada de configuración y QA. Sin incidencias nuevas.

### Bloque 48 — Cierre residual de CDP y Live Preview
- Lectura íntegra de src-tauri/src/live_preview/cdp.rs:1–172; contraste de mod.rs:450–1258 (creación, subscripción, navegación, inspector, capturas, ventanas y comandos), PreviewRefChips.tsx:1–31 y livePreview.test.ts:1–67. Se mantiene el límite de QA nativa. 0084: errores COM de registro ignorados y denegación de permisos registrada al final; 0085: objetos CDP sin liberación en selección relativa. Guard de IPC, validación de esquema, navegación autorizada, bloqueo de popups/descargas y canonicalización de origen de capturas presentes. No se acredita un bypass real de IPC ni concesión efectiva de permisos. Historial, detach y capturas tienen propagación parcial de errores; 0050 conserva alcance original. No se ejecuta WebView2.

### Bloque 49 — Cierre de utilidades, shell y preferencias
- Lectura completa de Intro.tsx:1–45, introTiming.ts:1–23 y su test:1–30, SupportLink.tsx:1–30, support.ts:1–18, AgentGlyph.tsx:1–30, ErrorBoundary.tsx:1–63, Tooltip.tsx:1–169, SessionDialogHost.tsx:1–25, DistributionDialog.tsx:1–39, AgentActivity.tsx:1–23, ComposerSuggestions.test.ts:1–22, primaryAction.test.ts:1–45, BackgroundControls.tsx:1–164, useLayout.test.ts:1–28, i18n/backend.ts:1–235, activity.test.ts:1–94, appearance.ts:1–41, backdrop.test.ts:1–63, background.ts:1–243, background.test.ts:1–51, catalog.test.ts:1–87, context.test.ts:1–78, distribution.ts:1–21, format.test.ts:1–35, hues.ts:1–73 y hues.test.ts:1–49, insights.test.ts:1–34, interactions.test.ts:1–31, motion.ts:1–20 y settingsSection.test.ts:1–14. Arranque con bootError libera intro por ready, enlaces de apoyo usan URLs fijas, controles y catálogos normalizan datos, diálogos delegan cierre; pruebas leídas, no ejecutadas. Ampliación 0053: etiquetas sin traducción en controles, ErrorBoundary y widgetText. Tooltip sustituye aria-describedby (riesgo condicionado a coexistencia de otra descripción; no se confirma un caso efectivo). El contraste sintético de hues.test.ts usa composición histórica distinta de la burbuja actual; no acredita contraste real.

### Bloque 50 — Visualizaciones, widgets y CSS residual
- Lectura completa de Markdown.widgets.test.ts:1–35 (archivo .tsx), MermaidCanvas.tsx:1–92, WidgetControl.tsx:1–94, WidgetPreview.tsx:1–24, WidgetRenderer.tsx:1–124, widgetText.ts:1–7, widget-view.css:1–18, widget.css:1–106, visual/diagramViewport.ts:1–31 y test:1–38, visual/html.test.ts:1–41, visual/tool.ts:1–35 y test:1–18, visual/types.test.ts:1–20, widgets/contract.ts:1–81, widgets/model.ts:1–113 y test:1–71, widgets/security.test.ts:1–54, widgets/validate.ts:1–351. El esquema restringe claves, referencias, acciones, profundidad y tamaños; las expresiones operan en estado local, no ejecutan código ni navegación. Validación de slots requeridos sigue contrato global, incluso ocultos; no se califica como defecto sin requisito contrario. Pruebas de seguridad son de parser/estado, no de motor WebView. CSS residual leído: activity-center.css:1–51, background-settings.css:1–204, context.css:1–112, control-center.css:1–68, conversation.css:1–532, decisions.css:1–227, distribution.css:1–371, live-preview.css:1–183, markdown.css:1–152, mascot.css:1–85, productivity.css:1–49, settings-dialog.css:1–229, tokens.css:1–114 y visual.css:1–107. 0086: selector CSS compartido entre dos componentes con estilos incompatibles. Contraste, geometría, fluidez y composición de ventanas quedan para etapas específicas, no son requisitos de cobertura estática.

### Bloque 51 — QA residual: aislamiento, contratos y fixtures

- Lectura completa (sin ejecución) de `scripts/qa/activity-qa-helpers.mjs` (1–51), `activity-webview.mjs` (1–482), `art-shots.mjs` (1–83), `background-bundle.mjs` (1–50), `background-fixture.mjs` (1–94), `background-webview.mjs` (1–963), `beta2-build.mjs` (1–29), `beta2-webview.mjs` (1–484), `composer-shots.mjs` (1–91), `execution-queue-steer-real.mjs` (1–109), `interactive-views-content.mjs` (1–131), `interactive-views-webview.mjs` (1–346), `mascot-states.mjs` (1–164), `personal-beta-lifecycle.mjs` (1–363), `planning-real-claude.mjs` (1–76), `planning-shots.mjs` (1–84), `rc1-lifecycle.mjs` (1–258), `studio-persistencia.mjs` (1–129), `visual-previews-bundle.mjs` (1–24), `visual-previews-content.mjs` (1–70), `visual-previews-selector.mjs` (1–187), `visual-previews-webview.mjs` (1–378), `visual-scenes.mjs` (1–65), `visual-webview.mjs` (1–84), `workbench-agent.mjs` (1–67), `workbench-build.mjs` (1–30).
- Recorridos: fixtures de proveedores, arranque CDP y perfil, limpieza, persistencia, escenarios de cola y steering, widgets y sus casos adversarios, procedimientos de fondos, empaquetado y pruebas reales históricas. `studio-persistencia.mjs:13–19` verifica el directorio antes de alterar datos; varios otros arneses no lo hacen (0047). Las sondas reales no se ejecutaron. Los tests que inspeccionan bundle por nombres de archivo y el monitor IPC por fetch tienen un alcance limitado, sin que eso acredite un fallo de seguridad en producción. Las mediciones y capturas presentes en los scripts se revisaron como código, no se realizaron.
- Ampliaciones de evidencia de 0047: `activity-webview.mjs:24–29,132–147,183–197,314–321` selecciona CDP antes de acreditar identidad, altera proyectos y cuentas y abre SQLite por una ruta QA fija independiente; `planning-real-claude.mjs:13–25,32–39,72–75` opera sobre la página seleccionada sin preflight de identidad antes de cambiar ajustes; `planning-shots.mjs:9–10,35–54,78–82` recarga y manipula la página antes de verificar identidad; `visual-webview.mjs:18–24,40–50,81` usa la primera página no devtools y restablece un valor fijo; `mascot-states.mjs:14–21,45–58` admite CDP arbitrario. Los arneses con proceso propio y puerto efímero tienen aislamiento más fuerte, pero deben contrastar el perfil exacto antes de bootstrap. No se afirma que se haya alcanzado un perfil personal. `beta2-webview.mjs:38–40` elimina un directorio QA fijo; no ejecutado.
- Ampliaciones de 0082: `planning-real-claude.mjs:43–71` registra ausencia de plan o resultados de espera sin exigir el contrato de éxito; `activity-webview.mjs:478–482` cuenta errores de página pero la salida final general depende únicamente de los resultados, a diferencia de la comprobación dirigida. `beta2-webview.mjs:395–405` tolera el fallo de espera y registra PASS. No se agrega ID nuevo: misma familia de oráculos de prueba débiles. Las observaciones de capacidad expresamente declaradas como tales no se clasifican automáticamente como fallos.
- Pendientes de lectura íntegra en la cola original: `pattern-review.mjs`, `pattern-webview.mjs` y `workbench.mjs`. No se contabilizan como completos por coincidencias de búsqueda.

### Bloque 52 — Cierre de la cola de QA nominal

- Lectura íntegra de `scripts/qa/pattern-review.mjs` (1–1061), `scripts/qa/pattern-webview.mjs` (1–1315) y `scripts/qa/workbench.mjs` (1–751). Se contrastaron perfiles y fixtures, selección CDP, limpieza, persistencia, comandos, controles de aprobación, pruebas de rutas y Git, búsqueda, paleta, menús, escenarios de fondos y métodos de muestreo. No se ejecutaron ni se tomaron mediciones. Workbench comprueba la ruta nativa antes de sembrar el proyecto (720–733); los dos arneses de patrones usan un proceso propio y un puerto efímero, aunque verifican ajustes después de bootstrap (0047). La sonda pattern-review registra observaciones en findings sin convertirlas siempre en fallo global (65–70,608–612,627–628,668–683,815–837,868–870,1048–1049); el resultado ok significa ausencia de excepción, no ausencia de observaciones. Las sondas de CPU por CDP pueden devolver muestras vacías y no son una medida total de memoria/CPU del proceso; deben revisarse en etapa de rendimiento.
- Cola nominal del bloque 47 agotada: 57 frontend/estilos/pruebas + 1 Rust + 29 scripts QA = 87 archivos examinados. Los tres pendientes indicados al final del bloque 51 quedan cubiertos aquí. Esta comprobación todavía no certifica los fragmentos parciales anteriores. Sin nuevo identificador; 85 confirmados, 32 con contraste dinámico aislado y 0016 pendiente.

### Bloque 53 — Cierre residual de contratos nativos y Live Preview
- Lectura complementaria de agents/context.rs:1–334,376–417,591–1035 (presupuesto, selección y tests); agents/mod.rs:1–84,193–233,287–464,665–698,812–814,945–951,1088–1124,1169–1214,1222–1278; agents/queue.rs:1–50; agents/claude.rs:1–87,411–472,779,913–917,1094–1099,1181,1213–1286; agents/codex.rs:481,606–623,991–1177. Contratos de permisos, capturas de identidad, normalización y comprobaciones del proveedor contrastados con bloques anteriores. No se prueba semántica real de fork sin ancla (0016).
- commands.rs:1–18,144–174,244–388,426–445,664–798; lib.rs:1–41,95–180; db.rs:57–153,225–290,745–753,995–1006,1066–1134. Comandos, serialización, registro IPC, bifurcación, adjuntos, estadísticas y tests complementarios examinados. No se ejecuta SQLite de producción.
- live_preview/mod.rs:1–449,881–910; inspector.js completo (1–112); server.rs:1–131; src/lib/livePreview.ts completo (1–305); PreviewTools.tsx:231–413. Política de navegación, buffers, captura, serialización y saneamiento contrastados. 0087: el saneamiento de campos no elimina el contenido inicial de textarea, y la referencia incorpora además atributos URL sin redacción; requiere fixtures sintéticos en etapa posterior. No se afirma exfiltración real. Los límites de redacción son independientes de la fuga potencial de recursos 0085.

### Bloque 54 — Contratos frontend, gráficos y presentación de turnos
- Lectura complementaria de state/store.ts:1–259,403–455,1077–1117,1183–1202,1220–1229,1414–1420,1459–1485,1508–1518. Contratos de preferencias, cancelación, aprobaciones, estado de panel, notificaciones y montaje de store. Se conservan las incidencias de persistencia, identidad y eventos ya registradas.
- Motor field/field.ts:181–1422,1539–1755,1816–2185 (unión con los bloques previos cubre 1–2539). Ruido determinista, límites de pulsos/frentes, interpolación, cachés de geometría, raster y renderers dither/ASCII/halftone/soft/dots. backdrop.ts íntegro (1–153). No se mide frecuencia de frames, RAM ni coste de render; 0076 conserva su alcance.
- UsageDashboard.tsx:1–333, TimelineItems.tsx:1–334, Messages.tsx:1–224,276–332,357–385,431–447; Composer.tsx:771–807; lib/ipc.ts:1–215 y lib/types.ts:1–430. Contratos tipados, UI de permisos, visualización de turnos, agrupación de diffs, copia, tiempos y datos estadísticos contrastados con los recorridos previos. Ampliación 0053: UsageDashboard.tsx:194,278,283,316,318,322 y TimelineItems.tsx:56,103–104,180. 
- ChatView.tsx:254–307; Interactions.tsx:1–52; Markdown.tsx:31–98; previewEvents.ts:1–8. Estados vacíos, traducciones de estados, copia y render de código; sin nueva incidencia numerada. 
- SettingsView.tsx:1–179,212–370,376–424,493–524,588–623,744–816,976–1054,1056–1066,1069–1147; LivePreview.tsx:206–231,304–325,380–486,500–603; PreviewTools.tsx:1–168. Lecturas complementarias de preferencias, cuentas y cuotas, estados de Live Preview, herramientas, filtros y referencias. No se ejecuta diálogo, WebView2 ni proveedor. El estado de las preferencias y la identidad de cuenta ya se agrupan con 0007/0059; los controles de dispositivo con 0043; saneamiento con 0087. Las zonas con salida truncada se mantienen como parciales.

### Bloque 55 — Cierre de cobertura residual del frontend
- Visualizaciones y widgets: ExpandedVisual.tsx:1–27, VisualCanvas.tsx:1–42, VisualViewer.tsx:1–110, useVisual.ts:1–16, InteractiveFence.tsx:1–42, WidgetData.tsx:1–137, WidgetViewer.tsx:1–46; lib/visual/html.ts:1–67, mermaid.ts:1–80, render.ts:1–36, svg.ts:1–44, types.ts:1–48 y lib/widgets/view.ts:1–12. Contratos de aislamiento, CSP, saneamiento, límites de entrada y caché, operaciones asíncronas y estado por sesión. Ampliación de 0053: VisualViewer.tsx:84–86,96; ExpandedVisual.tsx:24; WidgetData.tsx:53,62–63,98; WidgetViewer.tsx:30; view.ts:11.
- Tramos complementarios de ChatView.tsx:1–29,254–307; Interactions.tsx:366–374; Markdown.tsx:1–19,171–174; Distribution.tsx:1–50,212–217,272–293; LivePreview.tsx:1–33,61–64; RightPanel.tsx:181–186,219–234,403–443; TurnInsights.tsx:1–30,87,176–265,390–470; Controls.tsx:1–50,76–118,180–190; Dialog.tsx:1–21,74–80,93–123; Popover.tsx:1–24,188–198,216–224. Contraste de contratos de interacción, representación, selección, montaje y estado con los bloques anteriores.
- Background.tsx:1–58,155–164,258–308; TitleBar.tsx:1–50,69–93,194–223; Sidebar.tsx:1–35,69–99,164–348,375–492,551–568; App.tsx:1–24,156–203; SettingsView.tsx:425–492,549,850–854,1198–1215; state/store.ts:512–524,775; i18n/i18n.test.ts:1–5,43–86. Completados los tramos residuales de preferencias, diálogos, navegación, apariencia, estado y localización. Las verificaciones nativas y geométricas permanecen diferidas. Sin nuevo ID.

### Bloque 56 — Cierre de cobertura residual de QA
- Lectura complementaria: agent-capabilities-webview.mjs:1–30,85–119; context-settings-webview.mjs:1–10,35–83; planning-webview.mjs:1–18,27–59,84–86; webview.mjs:1–49; control-mock-apis.mjs:111–144,181–269; context-engine-webview.mjs:1–15,44–228; session-manager-webview.mjs:1–17,25–42,54–73,111–291; composer-motion.mjs:1–7,62–249,321–399; control-webview.mjs:1–18,30–62,88–446; phase6-visual-corrections.mjs:1–13,17–72,88–98,111–463; studio.mjs:1–9,19–49,58–423. Contratos de arranque, aislamiento, fixtures, aserciones, cancelación, restauración, simulación, eventos y limpieza, complementando tramos anteriores.
- Ampliación de 0047: webview.mjs:22–41 permite adjuntar el arnés a la primera página CDP elegible sin acreditar perfil; agent-capabilities-webview.mjs:14–17,92–119 modifica preferencias y crea proyectos; el finally asigna ruta vacía, no restaura necesariamente el valor original. session-manager-webview.mjs:158–165,208–224 contempla consultar el directorio .claude/projects del usuario durante modo real. Se inspeccionó exclusivamente el código del script, no se accedió a dicho directorio.
- Ampliación de 0082: agent-capabilities-webview.mjs:117–119 no establece salida no cero al registrar fallos; session-manager-webview.mjs:55–59 comprueba presencia de campos, no sus valores; 158–165,210–217 permite igualdad null/null en la comprobación de conservación de la transcripción. control-webview.mjs:261–264,313–319,374–384 devuelve observaciones de Git, objetivo y orden sin afirmar todos los resultados esperados. Son extensiones de las causas existentes, no incidencias adicionales. Los scripts no se ejecutaron.

### Bloque 57 — Cierre de estilos y conciliación nominal definitiva
- composer.css:1–184,286–590; controls.css:126–143; globals.css:1–29,39–68; graphite.css:1–121,123–150; panel.css:1–97,156–352; settings.css:1–391,406–438,466–785; shell.css:1–14,61–535. Revisados selectores y cascada, orden de importaciones, tokens, capas, eventos de puntero, foco, estados deshabilitados, reducción de movimiento, contenedores, overflow, diálogos, paneles y fondos. Se mantienen las evidencias anteriores de 0086 y los escenarios visuales/rendimiento ya registrados; no se presupone geometría real ni comportamiento medido.
- La unión de los bloques 1–57 cierra la cola original de 87 candidatos y los 48 archivos identificados como residuales en la conciliación posterior. La matriz nominal §18 registra todos los archivos del tag y sus exclusiones, separando revisión de código de pruebas dinámicas. No hay nuevos IDs en estos tres bloques.

## 5. Incidencias P0
Ninguna registrada.

## 6. Incidencias P1

### DUO-AUD-0001 — Tras restaurar, no se pueden crear nuevas copias ni restaurar otra copia
- Categoría: persistencia / backup. Gravedad: P1. Estado: confirmado mediante análisis del código. Confianza: alta.
- Archivos/símbolos: src-tauri/src/backup.rs:61–65 (snapshot_into), 87–101 (stamp), 182–195 (write), 242–261 (snapshot_current), 324–330 (apply_pending), 335–348 (finish); src-tauri/src/db.rs:36–44,372–395,436–479 (connect, init_schema, open, snapshot_to).
- Descripción y causa: stamp crea incondicionalmente la tabla duovra_backup. La restauración mueve el archivo que ya contiene esa tabla a studio.sqlite3. Ni connect, init_schema ni finish la retiran; búsqueda global rg duovra_backup en src-tauri/src solo encuentra sus usos en backup.rs. VACUUM INTO copia el esquema completo, incluida la tabla, y el nuevo stamp falla con «table duovra_backup already exists».
- Condiciones: crear una copia válida, restaurarla con éxito, intentar crear otra copia desde el perfil restaurado o aplicar una segunda restauración sobre él.
- Esperado: creación y restauración sucesivas operativas. Actual: write falla y borra su temporal; snapshot_current falla por la misma razón, por lo que apply_pending rechaza la siguiente restauración antes de reemplazar los datos.
- Consecuencia: el usuario pierde acceso al mecanismo normal de respaldos y restauraciones sucesivas tras una restauración exitosa. No se acredita pérdida de datos directa.
- Evidencia: flujo estático anterior y ausencia de eliminación/actualización de la tabla en el código propio. Los tests backup.rs:546–573 y 730–746 validan una única restauración; no intentan generar otra copia ni restaurar nuevamente. Iteración 2: fixture SQL 1.0.10 en temporal propio, tabla stamp extraída del Rust, VACUUM INTO real y ejecución de la misma sentencia stamp sobre la instantánea: «table duovra_backup already exists» (SQLite 3.49.1). Confirma el mecanismo SQL, no es ejecución integral de Duovra.
- Recomendación: tratar los metadatos como parte del contenedor, normalizarlos al crear nuevas instantáneas y evitar que la marca heredada invalide copias posteriores. Considerar compatibilidad con perfiles ya restaurados.
- Posibles regresiones: aceptar archivos ajenos al formato, perder metadatos válidos, alterar copias originales o dejar estados parcialmente migrados.
- Pruebas recomendadas: en perfil ficticio, crear A → restaurar A → crear B → inspeccionar B → restaurar B; verificar también el respaldo de seguridad, fecha, versión, integridad y conservación de datos.
- Iteración: 1, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0004 — Pérdida del seguimiento de una restauración interrumpida
- Categoría: persistencia / recuperación. Gravedad: P1. Estado: confirmado mediante análisis del código, con reproducción aislada del estado de archivos y SQL (no de Duovra completo). Confianza: alta.
- Archivos/símbolos: src-tauri/src/backup.rs:279–330 (apply_pending), 335–369 (finish, rollback); src-tauri/src/db.rs:436–469 (open).
- Descripción/causa: al renombrar applying.duovra a studio.sqlite3 desaparece el marcador applying, aunque previous.sqlite3 sigue presente. Si el proceso termina antes de finish/rollback, la siguiente apertura encuentra, en el estado descrito, solo previous y la nueva base, sin pending/applying; apply_pending devuelve None y Db::open pierde su objeto Applied.
- Condiciones: interrupción en esa ventana exacta; para impacto grave, que la base nueva no pueda abrirse tras reiniciar (p. ej. conflicto de esquema o migración interrumpida). En apertura válida se pierde el aviso y quedar previous huérfano.
- Esperado: reconciliar el estado de la transacción de restauración y recuperar automáticamente si la nueva base no abre. Actual: no hay rama de reconciliación para previous sin applying/pending. La copia previa existe, por lo que no se clasifica como pérdida irreversible.
- Evidencia: ramas de apply_pending y manejo de error de Db::open; iteración 2: fixture SQL 1.0.10, renombrados reales en directorio temporal, previous presente y pending/applying ausentes, integrity_check=ok, ejecución del SQL real de insights::migrate falla por tabla run_insights existente (SQLite 3.49.1). Db::open devuelve el error sin rollback cuando apply_pending devuelve None. No se ejecutó el arranque Tauri ni un corte real.
- Recomendación: estado duradero de restauración y reconciliación explícita de combinaciones de archivos.
- Riesgos de corrección: reintentar restauraciones ya completadas, reemplazar una base válida, perder cambios posteriores.
- Pruebas recomendadas: fixture aislado que represente el estado tras renombrar applying y antes de connect/finish; variantes con base válida y con esquema incompatible; comprobar recuperación, aviso y conservación de respaldo.
- Iteración: 1, bloque 2; confirmado en iteración 2, bloque 1. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0007 — El envío directo puede usar una cuenta distinta de la seleccionada en la interfaz
- Categoría: cuentas / aislamiento. Gravedad: P1. Estado: confirmado mediante análisis del código. Confianza: alta.
- Archivos/símbolos: src/components/settings/SettingsView.tsx:371–375,624–649; src/state/store.ts:552–562,974–995; src-tauri/src/commands.rs:177–188; agents/queue.rs:155–176; agents/mod.rs:550–559; agents/mod.rs:467–474.
- Descripción y causa técnica: setSetting actualiza Zustand antes de persistir, y en caso de fallo solo muestra aviso sin revertir. send captura account_id y lo transmite a submit; en la ruta directa submit llama start_run sin usar el argumento, y este relee active_account de SQLite. La ruta encolada sí congela el argumento.
- Condiciones de reproducción: Cambiar de cuenta con el ajuste aún pendiente (o fallido) y enviar a conversación libre; también si cambia la cuenta entre la captura del frontend y el despacho serializado de preferencias.
- Esperado: Usar la cuenta capturada para el envío o rechazar si la selección no puede verificarse.
- Actual: El mismo mensaje puede usar una cuenta distinta dependiendo de si inicia directamente o pasa a la cola.
- Consecuencias: Consumo inesperado en otra cuenta y potencial transmisión del contexto del proyecto al perfil incorrecto. Se confirma el flujo divergente, no un cargo ni una fuga ocurridos.
- Evidencias: Recorrido estático de ambos caminos, incluida actualización optimista del selector. No se ejecutaron CLI ni cuentas reales.
- Recomendación: Definir una sola identidad explícita y validada para cada solicitud, incluida interrupción/continuación; no continuar tras una persistencia fallida o selección obsoleta.
- Posibles regresiones: Rechazar envíos normales durante cambios de cuenta, confundir cuenta por defecto con perfil explícito, reanudar sesión de otro perfil.
- Pruebas recomendadas: Mocks con dos cuentas, retrasar o fallar set_setting, enviar directo y en cola; afirmar identidad recibida y rechazo de cuentas eliminadas sin llamar modelos.
- Iteración: 2, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

- Ampliación 0007 (iteración 5, bloque 24): afecta también al inicio de sesión manual. SettingsView.tsx:646–649,671–689 actualiza selector de forma optimista y permite login sin esperar persistencia; useSetting:371–375 descarta promesa; commands.rs:234–243 no recibe ID de cuenta. codex.rs:261–274,1089–1092 obtiene server según config_dir actual SQLite; claude.rs:1204–1212 abre terminal con config_dir actual. Si persiste A mientras la interfaz ya muestra B (incluido fallo de escritura), el flujo de autenticación puede dirigirse a A; si el usuario completa el login cambiaría credenciales del perfil no previsto. No se ha ejecutado autenticación ni modificado perfil. Extender corrección/pruebas de 0007 a lectura/login/detección y capturar identidad de cuenta también al abrir navegador/terminal, con cancelación o aviso si cambia. Mismo origen, sin nuevo ID.

### DUO-AUD-0009 — Un fallo al guardar el resultado elimina la única copia viva de la respuesta en Duovra
- Categoría: mensajes / recuperación de escritura. Gravedad: P1. Estado: confirmado mediante análisis del código. Confianza: alta.
- Archivos/símbolos: src-tauri/src/agents/mod.rs:952–1018; db/queue.rs:278–320,392–398; src/state/store.ts:1385–1413; src/components/chat/Messages.tsx:333–356.
- Descripción y causa técnica: finish toma content/items/usage del Run. Si finish_run falla, intenta storage_pause y emite queueError, pero elimina el Run y emite finished con message=null. El frontend elimina run y conserva el mensaje previo (normalmente el placeholder de started), sin fusionar ni exportar la respuesta de memoria.
- Condiciones de reproducción: Respuesta ya recibida/visible y fallo de escritura final (p. ej. disco lleno, error de transacción); no se recupera antes del cierre.
- Esperado: Mostrar explícitamente el resultado no persistido, conservar una copia recuperable/reintentable y no perderla al liberar el Run.
- Actual: Desaparece el resultado en vivo y el mensaje local puede seguir marcado running aunque no exista ejecución. Reiniciar solo recupera el último checkpoint; el backend no retiene el resultado final.
- Consecuencias: Pérdida potencial de una respuesta extensa, resultados de herramientas y trabajo visible. Un proveedor podría conservar su historial, pero Duovra no garantiza recuperarlo para un turno directo.
- Evidencias: Ruta de error estática; el test db/queue.rs:466–474 verifica rollback de DB pero no la conservación de la respuesta ni el evento frontend. No se produjo un fallo de disco real.
- Recomendación: Separar cierre de proceso de confirmación de persistencia; conservar resultado en memoria con posibilidad de copiar/reintentar y estado explícito, impedir despacho hasta reconciliar.
- Posibles regresiones: Duplicar escrituras, mantener runs zombies, reejecutar trabajo remoto o falsear estado final.
- Pruebas recomendadas: Simular finish_run fallido tras emitir texto; comprobar UI, copia/exportación y reintento sin otra llamada. Probar fallo al escribir también storage_pause y posterior reinicio.
- Iteración: 2, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0013 — Un inicio de turno Codex sin respuesta se cierra como rechazo aunque pudo ser aceptado
- Categoría: transporte / entrega y ejecución. Gravedad: P1. Estado: confirmado mediante análisis del código. Confianza: alta para el cierre local; efecto remoto condicionado.
- Archivos/símbolos: src-tauri/src/agents/codex.rs:211–234,437–466,753–779; agents/shared_context.rs:197–254; agents/mod.rs:682–694,945–1018.
- Descripción y causa técnica: request_timeout devuelve el mismo canal Result para rechazo RPC, escritura fallida, pérdida de respuesta y timeout de 90 s. execute retira thread_runs y llama context_rejected ante cualquier Err. Si el turno llegó pero no se confirmó localmente, Stage::Sent retrocede a Prepared y settle_delivery registra notSent, en vez de uncertain. Incluso con turn/started ya recibido, se elimina la ruta de eventos y el wrapper llama fail.
- Condiciones de reproducción: Simulador local recibe turn/start, retiene respuesta y notificaciones más allá del timeout (variante: emite turn/started antes). No se reenvía ninguna petición real.
- Esperado: Distinguir rechazo explícito de aceptación desconocida, conservar seguimiento o reconciliar el turno antes de permitir un nuevo envío en ese hilo.
- Actual: Se cierra el Run como fallido y se deja de enrutar el turno; si no hubo confirmación, se declara notSent. No existe cancelación o reconciliación en esta rama.
- Consecuencias: Contexto registrado incorrectamente, pérdida de seguimiento de una ejecución que podría seguir activa y riesgo de que un usuario repita trabajo. No se afirma que se produzca un segundo envío automático ni que la CLI real acepte dos turnos simultáneos.
- Evidencias: Ramas de request_timeout, execute, Stage y cierre verificadas estáticamente. Falta simulador con respuesta tardía; no se llamó a proveedores.
- Recomendación: Representar resultados de transporte por clases, mantener estado incierto y correlación con turn/started, resolver el turno conocido antes de liberar la conversación.
- Posibles regresiones: Bloquear indefinidamente conversaciones, marcar como enviado un rechazo auténtico, perder cancelaciones o repetir contexto innecesario.
- Pruebas recomendadas: Mock de rechazo RPC, timeout antes/después de turn/started, respuesta tardía y cierre de canal. Verificar nota persistida, estado local, cola y ausencia de reenvío.
- Iteración: 2, bloque 3. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0027 — Reparar un worktree puede redirigir conversaciones a otro worktree del mismo repositorio
- Categoría: worktrees / aislamiento. Gravedad: P1. Estado: confirmado mediante análisis del código, con reproducción SQL aislada. Confianza: alta para el comportamiento local; consecuencias externas condicionadas.
- Archivos/símbolos: src/components/worktrees/worktreeActions.ts:25–35; src-tauri/src/commands.rs:567–572; worktrees.rs:563–569; db/worktrees.rs:85–103,113–116,161–175; agents/mod.rs:539–548.
- Descripción y causa técnica: repair verifica que la ruta elegida aparezca en git worktree list, no que sea el worktree original, su rama esperada o una ruta no registrada. update_worktree_location modifica path y branch sin comprobar colisión. conversation_root usa el nuevo path para todos los chats asociados.
- Condiciones de reproducción: Worktree A movido/ausente, otro worktree B existente del mismo repositorio; usuario elige B por error al reparar A. Condicionado a que Git repair devuelva éxito y liste B.
- Esperado: Reparar identidad del mismo espacio, rechazar ruta ya asociada o pedir una confirmación explícita de reasociación distinta.
- Actual: El backend puede vincular A y B a la misma ruta conservando los IDs e historiales independientes.
- Consecuencias: Turnos posteriores de A operan en B, con riesgo de editar el código o rama no previstos. No se ha producido modificación real.
- Evidencias: SQL aislado: UPDATE exacto permite dos filas con la misma ruta y la consulta de conversación resuelve B. Guardas Git y UI leídas; no se ejecutó git repair ni Git destructivo.
- Recomendación: Verificar identidad Git estable y unicidad de ruta canónica, comparar rama y avisar ante cambio de identidad; impedir reparación durante actividad.
- Posibles regresiones: Rechazar movimientos legítimos con cambio de rama, romper paths Windows/case, duplicar registros retirados.
- Pruebas recomendadas: Fixture de repositorio con dos worktrees y A ausente; elegir B y main, comprobar rechazo y directorio efectivo; variante de movimiento legítimo.
- Iteración: 3, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

## 7. Incidencias P2

### DUO-AUD-0002 — La copia restaurada puede diferir de la que el usuario confirmó
- Categoría: integridad de confirmación / persistencia. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta.
- Archivos/símbolos: src-tauri/src/backup.rs:57–59 (RestoreSelection), 198–218 (stage), 416–442 (backup_pick_restore, backup_confirm_restore); src/components/settings/SettingsView.tsx:1168–1180 (restore).
- Causa: el selector inspecciona la copia, devuelve el resumen A y solo retiene su ruta. Al confirmar, stage vuelve a leer esa ruta y genera un nuevo resumen B, sin comprobarlo contra A. La comparación interna de tres recuentos solo cubre la copia desde la segunda inspección; no vincula el archivo al consentimiento inicial ni compara su contenido.
- Condiciones: archivo válido A elegido, sustituido por otro respaldo válido B (p. ej. sincronización externa) durante la confirmación. Incluso recuentos diferentes son aceptables si B permanece estable durante stage.
- Esperado: aplicar la instantánea autorizada o pedir una nueva confirmación. Actual: se aplica B aunque la UI presentó A.
- Consecuencias: recuperación de historial y preferencias equivocados; el estado anterior se conserva en el respaldo de seguridad si este se pudo crear. No se afirma explotación remota ni pérdida irreversible.
- Evidencia: RestoreSelection contiene Option<PathBuf>; summary de pick no se guarda; stage inspecciona de nuevo y compara solo su propio summary contra staged. Sin reproducción dinámica.
- Recomendación: fijar una instantánea interna validada antes de mostrar el resumen, o verificar identidad fuerte del contenido confirmado al preparar; invalidar selección al cancelar y limpiar temporales.
- Posibles regresiones: consumo de disco adicional, archivos temporales abandonados, fallos en rutas sincronizadas o accesos lentos.
- Pruebas recomendadas: sustituir A por B entre selección y confirmación, con mismos y distintos recuentos; comprobar rechazo o nueva confirmación y ausencia de cambios en el perfil.
- Iteración: 1, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0003 — El diálogo afirma que las cuentas no cambian, pero restaura la selección y las rutas de cuentas
- Categoría: UX / cuentas. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta.
- Archivos/símbolos: src/lib/backups.ts:46–54 (restoreConfirmBody); src-tauri/src/backup.rs:61–65,324–330; src-tauri/src/db.rs:202–212,1035–1057 (settings, accounts); src-tauri/src/agents/mod.rs:467–474 (active_account, config_dir); src/lib/backups.test.ts:16–22; docs/distribution.md:37.
- Causa: la confirmación dice «Tus cuentas de Claude Code y Codex no se modifican». La instantánea contiene settings y accounts y sustituye toda la base, incluidos los identificadores accounts.active.* y config_dir. Las credenciales externas no se copian, pero la configuración local que decide cuál cuenta usar sí.
- Condiciones: restaurar un respaldo anterior a un cambio de cuenta activa, o de otro perfil con etiquetas y rutas distintas.
- Esperado: explicar que no se sustituyen credenciales externas pero sí registros y selección de cuentas; informar del posible cambio antes de confirmar. Actual: afirmación incondicional de que las cuentas no cambian.
- Consecuencias: siguiente turno puede usar otra cuenta disponible en la máquina; posibilidad de consumo en cuenta distinta de la esperada. No se ha ejecutado ninguna llamada ni comprobado consumo real.
- Evidencia: esquema y selección activa citados; documentación de distribución reconoce explícitamente que se guardan cuentas registradas. El test frontend exige literalmente «no se modifican» y no comprueba la distinción.
- Recomendación: precisar el diálogo en ambos idiomas y mostrar cambios de selección/rutas relevantes sin exponer secretos.
- Posibles regresiones: confundir credenciales con registros de cuenta, mostrar información privada innecesaria o modificar el contrato deliberado de restauración.
- Pruebas recomendadas: dos configuraciones ficticias con distinta cuenta activa, restaurar y verificar UI y selección efectiva sin invocar proveedor.
- Iteración: 1, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0005 — Retirar un recuerdo durante su primera entrega pierde el aviso de retirada
- Categoría: memoria / concurrencia. Gravedad: P2. Estado: confirmado mediante análisis del código, con reproducción SQL aislada. Confianza: alta.
- Archivos/símbolos: src-tauri/src/agents/mod.rs:587–637,1004–1006; agents/shared_context.rs:197–254,109–115; db/memory.rs:345–378,456–483; agents/context.rs:456–459; src/components/context/ContextDialogs.tsx:130–163; src/state/context.ts:125–134.
- Descripción y causa técnica: El plan captura los IDs/revisiones antes del turno. context_sent y context_confirmed solo cambian el estado en memoria; la entrega se registra al finalizar. delete_memory decide si conserva una retirada exclusivamente por filas de memory_deliveries. Si no existe ninguna entrega previa, borra físicamente el recuerdo. El INSERT SELECT de record_memory_deliveries no inserta nada si el recuerdo ya desapareció.
- Condiciones de reproducción: Enviar un turno que incluye por primera vez un recuerdo; durante la ejecución, eliminarlo desde el gestor de memoria o retirar un objetivo. Después finalizar el turno y enviar otro al mismo hilo.
- Esperado: Conservar una retirada pendiente para sesiones que ya lo recibieron o pudieron recibirlo.
- Actual: Se elimina el recuerdo y la evidencia de su entrega; no existe el dato que context::build necesita para avisar de la retirada al siguiente turno.
- Consecuencias: El agente puede seguir tratando una indicación retirada como vigente. No se afirma que el proveedor la obedezca ni que el turno en curso deba cambiar retroactivamente.
- Evidencias: SQL dinámico en memoria con esquema real de memories: SELECT sin entregas, DELETE y sentencia INSERT SELECT exacta de record_memory_deliveries devuelven 0 filas; recorrido UI/backend comprobado. No se invocó proveedor.
- Recomendación: Persistir entregas intentadas antes de que la información pueda salir; coordinar retirada, confirmación y purga de tombstones, con estado incierto si el resultado no se conoce.
- Posibles regresiones: Avisos de retirada innecesarios, retención de extractos más allá de lo necesario, duplicación de memoria o pérdida de avisos al compactar.
- Pruebas recomendadas: Mock de turno retrasado, entregar recuerdo/objetivo, retirarlo antes de finish, confirmar o interrumpir y verificar el bloque del siguiente turno; incluir entrega previa y modo off.
- Iteración: 2, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0006 — Una bifurcación con contexto personalizado pierde la selección histórica
- Categoría: sesiones / contexto. Gravedad: P2. Estado: confirmado mediante análisis del código, con reproducción SQL aislada. Confianza: alta.
- Archivos/símbolos: src-tauri/src/db/sessions.rs:241–275,282–315; agents/shared_context.rs:155–165; agents/context.rs:426–439,496–507; src/components/sessions/sessionActions.ts:39–50; docs/context-engine.md:28–30; docs/session-manager.md:16.
- Descripción y causa técnica: fork_conversation copia context_prefs literalmente, pero asigna IDs nuevos a mensajes y memorias; no remapea las listas context_prefs.messages/memories. El motor custom filtra por ID exacto.
- Condiciones de reproducción: Perfil que conserve modo custom de una versión anterior (la interfaz actual ya no permite crearlo), bifurcar desde un corte que incluya elementos seleccionados.
- Esperado: Mantener las preferencias y los elementos seleccionados que existan en la copia.
- Actual: El JSON sigue referenciando los IDs originales; las selecciones ordinarias no coinciden con los nuevos IDs. El objetivo tiene una excepción en el motor.
- Consecuencias: Transferencia de historial/memoria incompleta al continuar la bifurcación; puede perder restricciones o contexto elegido. No se afecta el contenido persistido de los mensajes.
- Evidencias: SQL dinámico: sentencia INSERT SELECT exacta de la bifurcación y IDs sintéticos nuevos; ambas intersecciones entre selecciones heredadas y entidades de destino vacías. El test sessions.rs:508–537 no comprueba context_prefs ni custom.
- Recomendación: Mapear IDs de mensajes y memorias conservados al crear la bifurcación dentro de la transacción; descartar referencias más allá del corte.
- Posibles regresiones: Cambiar modo heredado, reactivar elementos excluidos, incluir recuerdos eliminados o perder objetivos.
- Pruebas recomendadas: Fixture custom con mensajes y recuerdos antes/después del corte, bifurcar, comprobar JSON y construir contexto en fresh/resume.
- Iteración: 2, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0008 — El cierre puede continuar aunque no se hayan guardado los adjuntos del borrador
- Categoría: borradores / frontend. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta.
- Archivos/símbolos: src/state/store.ts:372–380,850–885,945–959; src/lib/ipc.ts:89–90; src-tauri/src/db.rs:710–719; src/components/shell/WindowControls.tsx:43–47; src/components/settings/SettingsView.tsx:1156–1180; src/components/distribution/Distribution.tsx:187.
- Descripción y causa técnica: A diferencia de writeDraft, saveDraftAttachments consume el rechazo con catch y elimina la promesa del mapa al acabar; no conserva pendientes para reintento. flushDrafts espera las promesas, pero estas ya no pueden rechazar por esa escritura.
- Condiciones de reproducción: Fallo de SQLite al guardar una lista de adjuntos recién cambiada y cierre normal, creación de respaldo o actualización tras el aviso.
- Esperado: Bloquear la operación dependiente hasta persistir o permitir confirmación informada y reintento.
- Actual: El borrador visible conserva las rutas optimistas mientras SQLite conserva las anteriores; el cierre puede proseguir.
- Consecuencias: Pérdida de referencias de adjuntos del borrador tras reiniciar o respaldo incompleto. Los archivos originales no se borran.
- Evidencias: Análisis estático del encadenamiento de promesas, catch y consumidor de flushDrafts. No se ha inducido fallo real de disco ni modificado tests.
- Recomendación: Mantener cambios pendientes por conversación y propagar el fallo al vaciado, con orden y reintento igual que el texto.
- Posibles regresiones: Cierre bloqueado indefinidamente, reordenar adjuntos o reescribir listas viejas durante el envío.
- Pruebas recomendadas: Mock de IPC que rechaza la escritura, esperar flushDrafts y verificar que no cierra ni actualiza; repetir éxito y comprobar el último conjunto.
- Iteración: 2, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0010 — La recuperación de un turno Codex completado no reconcilia el cursor de contexto
- Categoría: sesiones / recuperación. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta.
- Archivos/símbolos: src-tauri/src/agents/mod.rs:746–752,993–1006; agents/shared_context.rs:197–254; db.rs:491–529,916–940,960–982; agents/queue.rs:282–332; db/queue.rs:331–346,507–545; agents/context.rs:377–390,496–507.
- Descripción y causa técnica: El cursor confirmado y las entregas se actualizan en settle_delivery después de finish_run, no al confirmar el turno. Un cierre inesperado pierde el Stage en memoria. recover_interrupted marca el encargo review. reconcile_queued comprueba el turno remoto exacto y guarda el resultado como done, pero reconcile_completed no actualiza provider_sessions ni contexto/entregas.
- Condiciones de reproducción: Turno en cola con ID de sesión/turno persistido; el proveedor lo completa, Duovra se cierra antes de settle_delivery; el usuario recupera el turno desde Codex y continúa el mismo hilo.
- Esperado: Reconciliar lo que se puede acreditar como recibido y marcar como incierto lo que no, sin ejecutar otra tarea.
- Actual: El cursor queda anterior y el próximo contexto automático incluye mensajes ya conocidos; no se conserva el Stage de entrega ni se actualiza el contexto al recuperar.
- Consecuencias: Duplicación de contexto y potencial consumo adicional en el siguiente envío manual. No implica reejecución automática ni una nueva llamada de modelo por la recuperación.
- Evidencias: Flujo estático y prueba sqlite_recupera_sin_volver_a_reclamar_y_conserva_draft, que comprueba estados y pausa pero no cursor ni entregas. Sin simulador ejecutado.
- Recomendación: Persistir estado de entrega junto a la aceptación y reconciliar cursor/nota/recibos en transacción coherente con el cierre; no marcar datos no acreditados como confirmados.
- Posibles regresiones: Omitir contexto que el proveedor no recibió, avanzar cursor de otra cuenta o saltar mensajes de otro agente.
- Pruebas recomendadas: Mock Codex con turn/read completado y cierre antes de finish/settle, recuperar, inspeccionar contexto siguiente y límites de cuenta; incluir fallo de persistencia.
- Iteración: 2, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0011 — El checkpoint de streaming no se ejecuta cada 1,5 segundos si dejan de llegar eventos
- Categoría: mensajes / checkpoint. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta.
- Archivos/símbolos: src-tauri/src/agents/mod.rs:708–729,800–811; db.rs:851–857,491–503; docs/architecture.md:38; db/queue.rs:525–536.
- Descripción y causa técnica: maybe_flush se invoca únicamente en item y text_delta, no en output_delta ni por temporizador. Si el evento llega antes de cumplirse el intervalo, no se agenda un guardado posterior. El siguiente evento puede tardar mucho.
- Condiciones de reproducción: Recibir una actualización justo después de un checkpoint; el agente pasa a una tarea silenciosa o emite únicamente output_delta durante un periodo prolongado; cierre brusco antes del siguiente item/text_delta o finish.
- Esperado: El progreso más reciente se persiste aproximadamente cada 1,5 s durante una ejecución, como documenta architecture.md.
- Actual: El último cambio puede permanecer solo en memoria durante un tiempo arbitrario; se pierde al cerrar inesperadamente.
- Consecuencias: Historial recuperado incompleto, salida de terminal o texto parcial perdido incluso tras esperar mucho más de 1,5 s.
- Evidencias: Búsqueda de todas las llamadas a maybe_flush: solo item y text_delta; force no tiene consumidor. El test de recuperación escribe explícitamente el progreso, no usa el mecanismo real.
- Recomendación: Programar checkpoint coalescido por Run con cancelación al finalizar; incluir output_delta y reintentos acotados tras fallos.
- Posibles regresiones: Escrituras excesivas, contención SQLite, persistencia atrasada que sobreescriba un resultado final, tareas huérfanas.
- Pruebas recomendadas: Reloj simulado, ráfaga corta seguida de silencio/output, verificar checkpoint y recuperación; finalizar y comprobar que no hay escrituras tardías.
- Iteración: 2, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0012 — Restaurar un objetivo completado permite tener dos objetivos activos
- Categoría: objetivos / integridad. Gravedad: P2. Estado: confirmado mediante análisis del código, con reproducción SQL aislada. Confianza: alta.
- Archivos/símbolos: src-tauri/src/db/memory.rs:25–44,303–342; agents/context.rs:431–454,475–485; src/lib/context.ts:31; src/components/composer/GoalCapsule.tsx:86–97; src/components/context/ContextDialogs.tsx:73–98,159–160.
- Descripción y causa técnica: set_goal edita el objetivo activo o crea uno nuevo si no existe. El botón Completado archiva el anterior. Después, el gestor general permite desarchivar cualquier recuerdo, sin comprobar si ya existe otro objetivo activo; no hay unicidad de esta condición. active_goal y la cápsula eligen solo el más reciente, mientras el Context Engine incluye ambos.
- Condiciones de reproducción: Definir A, marcarlo completado, definir B y restaurar A desde recuerdos archivados.
- Esperado: Un objetivo activo coherente o decisión explícita para reemplazar el existente.
- Actual: Se mantienen dos objetivos prioritarios activos, uno oculto en la cápsula; ambos pueden viajar al agente.
- Consecuencias: Instrucciones contradictorias y cambio inadvertido del objetivo efectivo. No se inicia ninguna ejecución automáticamente.
- Evidencias: SQLite en memoria con schema de memory.rs y sentencia UPDATE real de desarchivado: count de objetivos activos=2. UI y filtros comprobados por código.
- Recomendación: Aplicar una política de unicidad transaccional para objetivo activo, con confirmación al restaurar uno y preservar el histórico; manejar también dos set_goal concurrentes.
- Posibles regresiones: Archivar un objetivo sin consentimiento, degradar recuerdos ordinarios de categoría goal o alterar revisiones históricas.
- Pruebas recomendadas: Crear/completar A, definir B, desarchivar A; comprobar cápsula, base y contexto. Prueba de set_goal concurrente y bifurcación.
- Ampliación bloque 43 (iteración 7, mismo commit): sesión 1966 exit 0, nueve aserciones, DDL y SQL reales de memory.rs:24–68,200–205,287–292,303–324 ejecutados con Node SQLite en memoria; intercalación modelada de dos altas y promoción separada, dos objetivos activos y selector devuelve el último; se demuestra además ventana de inconsistencia de prioridad entre memoria y revisión antes de la segunda escritura. Sin ejecutar Rust/IPC ni simular que se observó un fallo real de disco. No se añade ID ni se vuelve a contar 0012 como contraste adicional por incidencia. Etapa B: transacción única para búsqueda, creación/promoción y revisión, garantizar unicidad incluyendo desarchivado; pruebas de concurrencia/rollback, preservar históricos y transferencia.
- Iteración: 2, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0014 — El temporizador de una compactación Codex puede cerrar otra posterior
- Categoría: compactación / concurrencia. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta.
- Archivos/símbolos: src-tauri/src/agents/codex.rs:496–511,516–547; agents/shared_context.rs:285–305,309–330; agents/mod.rs:533.
- Descripción y causa técnica: Cada compactación aceptada crea una tarea de 600 s sin cancelación ni identificador de generación. Al vencer elimina la entrada compacting por thread_id únicamente. turn/completed retira la entrada original, pero no cancela su temporizador.
- Condiciones de reproducción: Compactar A en un hilo y finalizarla. Iniciar B en el mismo hilo antes de los 600 s del temporizador de A y mantener B activa cuando expire A.
- Esperado: El timeout de A no puede modificar el estado de B.
- Actual: La tarea de A elimina la entrada de B, registra unknown y compaction_finished elimina el bloqueo de la conversación. El guard de start_run deja de reconocer B como activa.
- Consecuencias: Estado persistido falso, pérdida de eventos de compactación y posibilidad de intentar enviar mientras el proveedor sigue compactando. Depende de la ventana temporal; no se ha ejecutado una compactación real.
- Evidencias: Identidad del mapa, ausencia de cancelación, ruta de completado y guard de envío comprobados en código.
- Recomendación: Token por operación o tarea cancelable; comprobar identidad de la compactación en timeout/completado antes de modificar estado o persistencia.
- Posibles regresiones: No liberar una compactación realmente vencida, aceptar notificaciones de otra generación o dejar bloqueada la UI.
- Pruebas recomendadas: Reloj simulado y dos compactaciones sucesivas en mismo hilo; expirar A con B activa y comprobar el mapa, estado persistido y rechazo temporal de envío.
- Iteración: 2, bloque 3. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0015 — Exportar con adjuntos puede sobrescribir archivos previos sin confirmación específica
- Categoría: exportación / integridad de archivos. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta.
- Archivos/símbolos: src-tauri/src/export.rs:177–194,354–401,417–439,608–626; src/components/sessions/SessionDialogs.tsx:148–190.
- Descripción y causa técnica: copy_attachments reserva nombres únicamente con HashSet nuevo para la exportación actual. No comprueba los nombres presentes en la carpeta hermana; std::fs::copy sobrescribe el destino existente. Las copias preceden a write_atomic del documento.
- Condiciones de reproducción: En carpeta ficticia, preparar informe anterior con carpeta `Informe - adjuntos` y `datos.txt`; exportar otra conversación a Informe.html con adjuntos que incluyan otro datos.txt. El diálogo puede confirmar el documento, no los archivos de la carpeta hermana. También existe la variante de fallo al escribir el documento.
- Esperado: No reemplazar archivos no autorizados y conservar coherencia del paquete si falla la exportación.
- Actual: Se sobrescribe el archivo homónimo de la carpeta hermana; si falla la escritura posterior del documento, las copias ya realizadas no se revierten.
- Consecuencias: Pérdida del contenido previo del adjunto exportado (incluidos archivos añadidos manualmente) o referencias de una exportación anterior que apuntan a datos diferentes. No se ha modificado ningún archivo real del usuario.
- Evidencias: Código de copia y contrato de std::fs::copy; UI solo informa de una carpeta hermana. La prueba existente usa carpeta nueva y no prueba colisiones previas ni fallo parcial.
- Recomendación: Reservar un directorio de exportación único o decidir colisiones explícitamente y publicar documento/adjuntos como unidad, con limpieza limitada a archivos propios.
- Posibles regresiones: Romper rutas relativas, duplicar innecesariamente adjuntos o borrar archivos existentes durante rollback.
- Pruebas recomendadas: Fixture con dos exportaciones de mismo nombre y adjuntos distintos, fichero previo manual, colisiones insensibles a mayúsculas y fallo final. Afirmar contenido anterior intacto.
- Iteración: 2, bloque 3. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0018 — Un timeout al transferir un plan deja la decisión irreversible sin iniciar el nuevo turno
- Categoría: planes / recuperación. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta para la ruta local; efectos externos condicionados.
- Archivos/símbolos: src-tauri/src/agents/interact.rs:340–347,422–467; db/interactions.rs:52,169–177; src/lib/interactions.ts:67–69; src/components/chat/Interactions.tsx:102,167–182; src/state/store.ts:1148–1181.
- Descripción y causa técnica: decide_with_turn cambia el plan a approved o changes_requested antes de cerrar el turno nativo. Si wait_idle vence, retorna error antes de la rama de rollback. La UI solo permite actuar sobre pending/interrupted.
- Condiciones de reproducción: Aprobar con otro agente un plan nativo de Claude o pedir cambios mediante turno nuevo; el proveedor no cierra en 20 s.
- Esperado: No perder la posibilidad de completar o cancelar la decisión sin volver a generar el plan.
- Actual: La decisión queda terminal aunque no se inició el turno de destino; el mensaje de error pide volver a intentarlo, pero la tarjeta ya no admite esa acción.
- Consecuencias: El plan puede quedar aprobado sin ejecución de implementación; el usuario debe reconstruir manualmente la solicitud.
- Evidencias: Ruta de timeout y filtros de estados comprobados; no se esperó un timeout real. El test de integración fase 7 solo verifica handoff exitoso.
- Recomendación: Persistir decisión y despacho como estados distinguibles; reservar y reconciliar el traspaso o restaurar estado accionable si el inicio no ocurrió.
- Posibles regresiones: Doble despacho si se confunde aceptación con timeout, pérdida del permiso original, cambios a planes sustituidos.
- Pruebas recomendadas: Stub de Claude con cierre retrasado; comprobar approved/changes_requested, reintento explícito, ausencia de envío nuevo y exactamente un despacho tras resolución.
- Iteración: 3, bloque 1. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0019 — La reconstrucción de una sesión puede omitir el texto exacto del plan aprobado
- Categoría: planes / contexto. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta para la ruta local; efectos externos condicionados.
- Archivos/símbolos: src-tauri/src/agents/interact.rs:165–177,388–414; agents/mod.rs:555–587,601–603; agents/shared_context.rs:122–150; agents/codex.rs:334–383; agents/claude.rs:96–125; agents/context.rs:498–505,512–524; src/state/store.ts:1155–1159.
- Descripción y causa técnica: needs_plan_text evalúa la sesión persistida antes del intento de reanudación. Si coincide con la del plan, no se añade approved_plan_block. context_plans construye resume y fresh con el mismo user_text, aunque fresh no conoce el plan. El adaptador puede elegir fresh al fallar la sesión.
- Condiciones de reproducción: Plan aprobado con mismo agente y sesión registrada; reanudación Codex rechazada o fichero Claude desaparecido. Modo Off o presupuesto que no incluya el plan.
- Esperado: El turno reconstruido recibe la versión exacta aprobada, independientemente del modo de historial.
- Actual: En fresh falta el bloque explícito; el texto ordinario del usuario solo pide implementar una versión. El historial opcional puede incluir texto recortado o no incluirlo.
- Consecuencias: Implementación basada en un plan incompleto o inexistente; posible trabajo erróneo. No se acredita ejecución real.
- Evidencias: Contratos de needs_plan_text y construcción de ambas alternativas; el helper de fase 7 valida el traspaso entre agentes, no fallback del mismo agente.
- Recomendación: Construir texto efectivo por alternativa de sesión y tratar el plan aprobado como parte explícita del mensaje actual cuando la sesión efectiva es nueva.
- Posibles regresiones: Duplicar el plan en reanudaciones válidas, aceptar otra versión o alterar notas de contexto.
- Pruebas recomendadas: Mock de resume rechazado y plan largo, modo Off y Auto; comprobar solicitud efectiva con versión y texto completos, sin segundo turno.
- Iteración: 3, bloque 1. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0020 — Importar Claude descarta mensajes normales que empiezan por un signo menor que
- Categoría: importación / pérdida de historial. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta para la ruta local; efectos externos condicionados.
- Archivos/símbolos: src-tauri/src/importer.rs:288–304,317–334,378–430,448–483; docs/session-manager.md:80–84.
- Descripción y causa técnica: claude_text identifica comandos locales mediante starts_with('<') o starts_with('Caveat:') sobre todo mensaje de usuario, incluso si visible ya confirmó que no es meta ni sidechain. No comprueba etiquetas concretas ni estructura.
- Condiciones de reproducción: Importar una conversación que contenga un prompt legítimo que empieza por XML, HTML, JSX o 'Caveat:'. Si es el primer y único mensaje de usuario, también puede desaparecer de la lista.
- Esperado: Conservar mensajes visibles ordinarios y excluir solo mensajes internos identificables.
- Actual: El mensaje se convierte en cadena vacía y claude_read lo omite; claude_summary no lo usa como primera intervención.
- Consecuencias: Historial incompleto o sesión no localizable; en reconstrucción se pierde parte de las instrucciones. No se modifica el JSONL original.
- Evidencias: Código del filtro y sus dos consumidores; prueba existente de rama activa no cubre prefijos legítimos. Sin lectura de transcripciones personales.
- Recomendación: Detectar marcadores internos específicos y metadatos de protocolo; preservar contenido normal incluso si empieza por '<'.
- Posibles regresiones: Reintroducir avisos internos, duplicar comandos locales o incluir contenido no visible.
- Pruebas recomendadas: Fixture JSONL de usuario con '<html>', '<request>' y comando local verdadero; comprobar listado, preview y contenido importado.
- Iteración: 3, bloque 1. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0021 — Descartar una pregunta puede retirar su canal antes de que se guarde la decisión
- Categoría: interacciones / concurrencia y escritura. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta para la ruta local; efectos externos condicionados.
- Archivos/símbolos: src-tauri/src/agents/interact.rs:269–318,473–495; db/interactions.rs:169–177; src/state/store.ts:1127–1145; src/lib/interactions.ts:71–74; src/components/chat/Interactions.tsx:215–220,296.
- Descripción y causa técnica: dismiss_question ejecuta take_live antes del UPDATE condicional, sin approval_io ni restauración si falla. answer_question hace la transición antes de take_live. Si hay error SQLite al descartar o se intercalan ambas operaciones, puede desaparecer la referencia nativa antes de que exista respuesta válida.
- Condiciones de reproducción: Pregunta pendiente; provocar fallo de escritura al descartar, o intercalar answer_question tras su transición y dismiss_question antes de take_live.
- Esperado: Conservar canal hasta resolución coherente; un fallo permite reintento o cierre seguro.
- Actual: La pregunta puede permanecer pending sin canal local, o answered sin que se envíe respuesta; el descarte también ignora el error de send_native.
- Consecuencias: Proveedor esperando una pregunta que el usuario no puede resolver; necesita cancelar o reiniciar. No se afirma que ambas respuestas se envíen.
- Evidencias: Orden de take_live, UPDATE y locks contrastado; fallos/carrera no simulados aún. El test de build_answers es de validación de contenido, no de transición.
- Recomendación: Serializar answer/dismiss/cancel en una misma identidad y conservar/reconciliar el canal si falla la escritura o el transporte.
- Posibles regresiones: Dos respuestas nativas, perder una respuesta aceptada por proveedor o impedir cancelación.
- Pruebas recomendadas: Mock de SQLite rechazando transición, dos acciones intercaladas con barrera y transporte que falla; afirmar una respuesta como máximo y un estado recuperable.
- Iteración: 3, bloque 1. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0022 — La compactación activa no forma parte de las barreras de eliminación o restauración
- Categoría: compactación / ciclo de vida. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta para la ruta local; efectos externos condicionados.
- Archivos/símbolos: src-tauri/src/agents/mod.rs:450–463,501–513,533–535; agents/shared_context.rs:285–349; commands.rs:76–104; db.rs:586–597,659–669; backup.rs:434–442; distribution.rs:192; src/components/sidebar/Sidebar.tsx:36–68; src/components/settings/SettingsView.tsx:1168–1180.
- Descripción y causa técnica: compact_native reserva compactions, no runs ni mensajes running. when_idle_for solo mira runs/preparing/steering, y delete_project/delete_conversation comprueban runs o mensajes running. A su vez compact_native no comprueba installing_update ni shutting_down bajo lifecycle.
- Condiciones de reproducción: Iniciar compactación nativa y, mientras está activa, quitar proyecto/conversación o confirmar restauración/actualización. También iniciar compactación durante preparación de una operación global.
- Esperado: Una operación que exige inactividad rechaza o coordina la compactación; ninguna nueva empieza durante barrera global.
- Actual: El backend admite esas operaciones sin considerar compactación, con posible reinicio o eliminación de metadatos mientras hay una tarea externa.
- Consecuencias: Pérdida de seguimiento y de persistencia de compactación; el proveedor puede seguir compactando. No se afirma modificación de archivos del proyecto ni pérdida irreversible de datos por sí sola.
- Evidencias: Predicados de actividad y mapas distintos verificados estáticamente. No se realizó restauración ni eliminación real.
- Recomendación: Centralizar predicados de actividad incluyendo compactación, preparar/capturar y operaciones globales; comprobar barreras al reservar y al ejecutar.
- Posibles regresiones: Bloquear operaciones sin trabajo real, deadlocks por orden de locks, impedir limpieza de operaciones ya terminadas.
- Pruebas recomendadas: Simulador con compactación retenida y operaciones delete/restore/update rechazadas antes de cambios; variante de inicio simultáneo bajo barrera.
- Iteración: 3, bloque 1. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0017 — El lector de Claude puede procesar eventos después del cierre de su Run
- Categoría: procesos / eventos tardíos. Gravedad: P2 (P1 provisional en iteración 2; reclasificado por ausencia de pérdida irreversible o aislamiento entre cuentas demostrado). Estado: confirmado mediante análisis del código con pruebas aisladas de tubería y SQL. Confianza: alta para la ruta y componentes; reproducción integral pendiente.
- Archivos/símbolos: src-tauri/src/agents/claude.rs:257–301,473–511,855–901; agents/mod.rs:746–766,953–1018; db.rs:916–930; util.rs:28–49; Cargo.lock:4396–4400 (Tokio 1.54.1).
- Descripción y causa técnica: timeout de cinco segundos consume JoinHandle sin abortarlo. Tokio 1.54.1 documenta que drop desacopla la tarea; lector conserva Arc<Studio>/Run. StreamParser::handle no comprueba finished, set_session llama record_session_known incluso tras finish. UPSERT de la sesión sustituye session_id/account_id y reinicia cursor/native_context si cambian.
- Condiciones de reproducción: proceso ficticio termina o recibe kill, descendiente conserva stdout y entrega init/result tardío; el Run se cierra y otra ejecución registra sesión distinta antes del evento.
- Esperado: cierre invalida callbacks de esa generación; ninguna escritura tardía de sesión.
- Actual: el lector puede continuar tras timeout y su callback de sesión carece de guard; una llamada tardía a la sentencia real reemplaza la nueva sesión.
- Consecuencias: cursor y sesión persistidos incorrectos, reconstrucción innecesaria y posible pérdida de continuidad; no se ha demostrado fuga, pérdida irreversible ni proceso huérfano real de Claude.
- Evidencias: iteración 2: lectura de timeout/callbacks y kill_on_drop confirmado. Iteración 3: fuente local de Tokio 1.54.1 runtime/task/join.rs:18–20,35–36 y 357 (JoinHandle se desacopla al caer). Proceso Python ficticio en Windows: padre finaliza 0,14 s; descendiente entrega evento stdout a 6,10 s (5,96 s después); ambos terminan, sin archivos. SQLite 3.49.1 en memoria: sentencia literal record_session_known sobre sesión new/B con last_seq=10, uncertain_seq=9, native_context no vacío; evento old/A deja ('old','A',0,NULL,'{}'). No se ejecutó el parser Rust ni Duovra; no se acredita el fallo integral.
- Recomendación: abortar/esperar lector explícitamente y comprobar identidad de generación/finished en efectos persistentes; supervisar árbol de procesos.
- Posibles regresiones: truncar eventos finales legítimos, perder sesión confirmada o cortar respuestas de permisos pendientes.
- Pruebas recomendadas: stub con tubería retenida y evento tardío, segundo Run, comprobar DB y liberación de lector; sin cuentas ni modelos.
- Iteración: 2, bloque 3; reclasificado en 3, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0023 — Claude pierde texto definitivo si recibió solamente parte de los eventos de streaming
- Categoría: streaming / reconciliación. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta para el comportamiento local; consecuencias externas condicionadas.
- Archivos/símbolos: src-tauri/src/agents/claude.rs:473–546,548–627; agents/mod.rs:237–269,288–307,964–995; src/components/chat/Messages.tsx:333–356.
- Descripción y causa técnica: stream_event registra el índice de cada bloque al empezar. assistant recibe el mensaje completo, pero incorpora bloques de texto o pensamiento únicamente si streamed.is_empty() para todo el ID del mensaje. No sustituye texto parcial por el definitivo ni recupera bloques cuyo start faltó si otro sí se transmitió.
- Condiciones de reproducción: Fixture con message_start, content_block_start de índice 0, delta parcial o ausente, y luego assistant final que trae texto completo y otro bloque sin streaming.
- Esperado: Reconciliar todos los bloques por índice/ID con la respuesta definitiva, sin duplicar fragmentos.
- Actual: Se conserva el texto parcial del primer bloque y se omite el otro; finish puede marcar done y guardar contenido incompleto.
- Consecuencias: Pérdida de respuesta visible y persistida en presencia de eventos parciales o desordenados; no se presupone que el proveedor real omita eventos normalmente.
- Evidencias: Código del parser y RunState contrastado; la condición por mensaje es independiente de la integridad de cada bloque. Sin invocar CLI.
- Recomendación: Reconciliar snapshot final por bloque y deduplicar eventos parciales; respetar visibilidad y tipos.
- Posibles regresiones: Repetir texto, reordenar razonamiento y herramientas, sustituir texto válido por datos ausentes.
- Pruebas recomendadas: Fixture stream-json incompleto, bloque parcial y bloque sin start, mensaje final completo; comprobar contenido y orden persistidos.
- Iteración: 3, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0024 — Una paginación repetida de model/list deja bloqueadas consultas de catálogo y captura de cola
- Categoría: capacidades / disponibilidad. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta para el comportamiento local; consecuencias externas condicionadas.
- Archivos/símbolos: src-tauri/src/agents/codex.rs:1034–1059,211–234; agents/capabilities.rs:108–155; agents/queue.rs:64–101,126–146,375–395; src/state/store.ts:776–799.
- Descripción y causa técnica: models_on no limita páginas ni detecta repetición de nextCursor. Cada RPC tiene su timeout individual, pero la operación completa no tiene límite; mantiene el gate de catálogo en entry_for o la preparación de un encargo.
- Condiciones de reproducción: App Server ficticio devuelve siempre nextCursor igual, con respuesta rápida y válida en cada petición.
- Esperado: Detectar cursor estancado y abortar de forma controlada, conservando último catálogo válido.
- Actual: Se repite model/list indefinidamente, acumulando modelos si hay datos y sin resolver la preparación o refresco.
- Consecuencias: Peticiones locales repetidas, memoria creciente y conversación bloqueada; no implica llamadas a modelos.
- Evidencias: Bucle y consumidores comprobados por código; no se ejecutó bucle ilimitado.
- Recomendación: Límite razonable, detección de ciclo y deduplicación; distinguir catálogo incompleto y permitir reintento.
- Posibles regresiones: Cortar catálogos legítimamente grandes, confundir cursor opaco o mostrar modelos incompletos como definitivos.
- Pruebas recomendadas: Stub con cursor repetido, ciclo A/B, catálogo paginado válido y página final vacía; comprobar máximo de peticiones y recuperación.
- Iteración: 3, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0026 — La comprobación de eliminación de worktree no reserva el espacio frente a nuevas ejecuciones
- Categoría: worktrees / concurrencia. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta para el comportamiento local; consecuencias externas condicionadas.
- Archivos/símbolos: src-tauri/src/commands.rs:525–564; worktrees.rs:486–559; db/worktrees.rs:133–175; agents/mod.rs:522–548; src/components/worktrees/WorktreeDialogs.tsx:337–389.
- Descripción y causa técnica: worktree_remove captura usage/running y después espera varias consultas Git y ejecuta git worktree remove. No reserva el worktree ni toma lifecycle para impedir inicio de un turno entre comprobación y borrado. Git sin --force protege cambios de disco, no el mapa de ejecuciones de Duovra.
- Condiciones de reproducción: Worktree limpio; durante la comprobación asíncrona otra acción inicia un agente en él antes de la llamada a Git.
- Esperado: Rechazar eliminación mientras exista trabajo activo o impedir nuevos despachos hasta terminar.
- Actual: La comprobación puede usar actividad obsoleta y solicitar la eliminación aunque ya exista una ejecución. Git/Windows pueden impedirla por otras razones.
- Consecuencias: Riesgo de perder acceso al directorio durante el turno y de incoherencia del seguimiento; no se afirma que Git borre cambios sin commit.
- Evidencias: Ruta estática, sin borrar directorios ni crear commits. Tests de removal_check pasan actividad como snapshot, no intercalan despacho.
- Recomendación: Reserva por espacio antes del chequeo y comprobación final de actividad, liberación garantizada; conservar guardas Git.
- Posibles regresiones: Deadlocks, bloqueos demasiado largos, impedir cancelación o retirar worktrees ya ausentes.
- Pruebas recomendadas: Mock Git con barrera entre preflight y remove; solicitar inicio y eliminación en paralelo y verificar exclusión.
- Iteración: 3, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0028 — Live Preview puede iniciar dos servidores y perder el control del primero
- Categoría: procesos / Live Preview. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta para el comportamiento local; consecuencias externas condicionadas.
- Archivos/símbolos: src-tauri/src/live_preview/server.rs:132–217,219–243; live_preview/mod.rs:1198–1213; src/components/livepreview/PreviewTools.tsx:192–224.
- Descripción y causa técnica: Servers::start comprueba view(space).running antes de spawn, pero la reserva en procs se hace después. No mantiene exclusión entre comprobación e inserción. Dos llamadas paralelas pueden pasar y la segunda inserción reemplaza el Arc del primer proceso; el waiter y pumps del primero siguen vivos.
- Condiciones de reproducción: Dos solicitudes de inicio para el mismo espacio antes de que se publique running, p. ej. acciones simultáneas en UI/IPC.
- Esperado: Una única reserva por espacio; una llamada gana y la otra se rechaza antes de crear proceso.
- Actual: Dos procesos pueden iniciarse y solo uno queda accesible mediante view/stop; los callbacks del primero continúan emitiendo cambios.
- Consecuencias: Consumo de recursos, conflicto de puertos y proceso sin control por el botón Detener; el Job Object puede limpiar al salir, no se afirma persistencia tras cerrar app.
- Evidencias: Intercalación estática sobre mapas, spawn y callbacks. No se inició servidor real ni duplicado.
- Recomendación: Reservar generación antes de spawn y limpiar solo la reserva propia; vincular stop/waiter a generación.
- Posibles regresiones: Liberar reserva ajena, terminar un servidor externo o bloquear arranque tras fallo.
- Pruebas recomendadas: Stub de comando local con barrera, dos start concurrentes, comprobar un único spawn y stop del PID correcto.
- Iteración: 3, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0029 — Un evento de plan duplicado puede ocultar la tarjeta que realmente admite decisiones
- Categoría: eventos / planificación. Gravedad: P2. Estado: confirmado mediante análisis del código, con reproducción SQL aislada. Confianza: alta para el comportamiento local; consecuencias externas condicionadas.
- Archivos/símbolos: src-tauri/src/agents/codex.rs:753–793; agents/interact.rs:193–219; db/interactions.rs:117–163; src/components/chat/Interactions.tsx:53–83,89–109; src/state/store.ts:1486–1489.
- Descripción y causa técnica: Cada item/completed de tipo plan crea interacción nueva aunque el mismo item_id ya exista. create_interaction marca la anterior superseded e incrementa versión. DecisionSegment usa find por messageId/itemId, devuelve la primera; OrphanInteractions excluye ambas por existir el elemento.
- Condiciones de reproducción: Repetir notificación item/completed del mismo plan durante un turno activo (no un plan realmente distinto).
- Esperado: Idempotencia por ejecución/item y versión; la tarjeta pendiente permanece accesible.
- Actual: Dos interacciones para el mismo elemento, primera superseded y segunda pending. La UI presenta la primera reducida y no muestra la nueva como huérfana.
- Consecuencias: Plan pendiente inaccesible desde su tarjeta; historial y contador de versiones falsos.
- Evidencias: SQL aislado con UPDATE/INSERT reales: mismo item produce v1 superseded, v2 pending; orden de list y filtros UI contrastados. No se ejecutó WebView.
- Recomendación: Identidad de interacción nativa idempotente por generación/item, elegir interacción válida y distinguir revisión real de repetición.
- Posibles regresiones: Suprimir versiones legítimas, aceptar respuestas a planes sustituidos, romper bifurcaciones.
- Pruebas recomendadas: Mock duplicar exactamente item/completed antes del fin; una única tarjeta/versión y posibilidad de decidir; plan actualizado con otro item como control.
- Iteración: 3, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0033 — Una notificación de Windows puede contener texto del primer prompt pese a la garantía de privacidad
- Categoría: privacidad / notificaciones. Gravedad: P2. Estado: confirmado mediante análisis del código. Confianza: alta para la cadena local; presentación externa no ejecutada.
- Archivos/símbolos: src-tauri/src/agents/mod.rs:612–617,1170–1177 (auto_title); src-tauri/src/db.rs:648 (set_automatic_title); src/state/store.ts:1430–1435,1443–1458; src/lib/format.ts:58–60; src-tauri/src/notify.rs:44–99,118–137; src/components/settings/SettingsView.tsx:1055,1067–1068.
- Descripción y causa técnica: el título automático conserva literalmente hasta 56 caracteres de la primera línea no vacía de req.text (o nombre del adjunto). displayTitle no anonimiza el título. notifyNativeOutOfView lo pasa a notify_native, cuyo texto incorpora el título recortado a 60 caracteres. El ajuste, activado por defecto, afirma expresamente «No incluye prompts ni respuestas».
- Condiciones de reproducción: chat sin título manual, primer mensaje ficticio que comienza por información confidencial, aviso de fin/fallo/autorización cuando no se está viendo esa conversación, notificaciones activadas. La configuración de Windows decide visibilidad final.
- Esperado: garantía coherente con contenido mostrado y consentimiento; los avisos que prometen excluir prompts no deben reutilizar su texto automático.
- Actual: el payload de la notificación contiene el fragmento del prompt bajo la etiqueta de título. El título manual tampoco se excluye.
- Consecuencias: posible exposición local involuntaria en centro de notificaciones, pantalla compartida o pantalla bloqueada según ajustes del sistema. No se acredita transmisión externa ni exposición real de datos.
- Evidencias: recorrido literal de generación, persistencia, displayTitle, IPC, clip y builder, y texto del ajuste. Sin notificación emitida ni consulta de conversaciones reales.
- Recomendación: avisos genéricos por defecto o título únicamente con consentimiento explícito informado; separar título generado de texto apto para avisos. No registrar contenido del prompt en QA.
- Posibles regresiones: dificultad de distinguir conversaciones, pérdida de navegación al pulsar aviso; conservar conversationId como metadato no visible.
- Pruebas recomendadas: fixture con marcador sintético en primer prompt y en título manual, verificar payload del builder y aviso genérico, consentimiento opcional, desactivación y tap.
- Iteración: 3, bloque 3. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0034 — Creación Git exitosa seguida de fallo SQLite deja un worktree sin registrar
- Categoría: worktrees / consistencia y aislamiento. Gravedad: P2. Estado: confirmado mediante análisis estático. Confianza: alta para el recorrido local.
- Archivos/símbolos: commands.rs:462–473,478–500; worktrees.rs:358–373; WorktreeDialogs.tsx:151–165,240–263; ipc.ts:73–75.
- Causa, condiciones y comportamiento actual: Git crea directorio y rama antes de insert_worktree. Si falla SQLite, el diálogo presenta error de creación aunque Git haya terminado; un reintento encuentra la ruta o rama ocupada. La importación permite registrar el espacio posteriormente, pero como importado.
- Esperado y recomendación Etapa B: Reconocer el éxito parcial y ofrecer reconciliación sin borrar directorios o ramas.
- Impacto: incoherencia de registro, procedencia o destino del borrador; no se acredita pérdida irreversible ni ejecución del proveedor.
- Evidencia: productores y consumidores citados, sin ejecutar Git mutante ni Duovra.
- Pruebas recomendadas y riesgos de regresión: Simular fallo de inserción tras éxito Git y recuperación mediante importación; verificar metadatos y ausencia de borrado. Evitar compensaciones destructivas sobre trabajo ya iniciado.
- Iteración: 4, bloque 1. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0036 — Preparar integración puede insertar el borrador en otra conversación
- Categoría: worktrees / consistencia y aislamiento. Gravedad: P2. Estado: confirmado mediante análisis estático. Confianza: alta para el recorrido local.
- Archivos/símbolos: worktreeActions.ts:61–75; store.ts:425–427,584–618,667–691; commands.rs:576–579.
- Causa, condiciones y comportamiento actual: prepareIntegrationFlow captura Zustand antes de esperar IPC. Si A era el chat activo libre del worktree, evita crear otro chat aunque el usuario seleccione B de otro proyecto durante la espera. Lee activeConversationId actual para inyectar allí las instrucciones de A. newConversation además comparte promesa global y consume errores sin devolver identidad. No hay envío automático.
- Esperado y recomendación Etapa B: Fijar ID objetivo explícito, validar proyecto/worktree tras cada espera y cancelar o confirmar cambio de destino.
- Impacto: incoherencia de registro, procedencia o destino del borrador; no se acredita pérdida irreversible ni ejecución del proveedor.
- Evidencia: productores y consumidores citados, sin ejecutar Git mutante ni Duovra.
- Pruebas recomendadas y riesgos de regresión: IPC diferido, navegar de A a B antes de resolver, comprobar que B no recibe instrucciones de A; simular error de creación y creación concurrente. Riesgo: impedir navegación legítima o sobrescribir borradores.
- Iteración: 4, bloque 1. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0038 — La parada de Live Preview devuelve éxito aunque taskkill falle
- Categoría: Live Preview / procesos. Gravedad: P2. Estado: confirmado por análisis estático. Confianza: alta para la ruta local; reproducción integral pendiente.
- Archivos/símbolos: live_preview/server.rs:219–256; live_preview/mod.rs:1209–1213,285–305; PreviewTools.tsx:182–186,217–224.
- Causa, condiciones y comportamiento actual: kill_tree descarta Result y exit status de taskkill. Si el ejecutable no arranca o devuelve error, stop retorna Ok; el frontend solo notifica rechazos. El waiter mantiene running mientras el hijo vive, por lo que no se acredita un falso estado detenido ni pérdida de seguimiento por este fallo aislado. Job Object es una protección al salir pero su adopción ignora errores (server.rs:55–82,165–170).
- Esperado y recomendación Etapa B: Propagar errores de terminación y confirmar finalización mediante identidad del proceso; informar de fallo de adopción del Job Object.
- Impacto: servidor que no se detiene y ausencia de explicación. No se acredita pérdida irreversible de archivos ni proceso huérfano real.
- Evidencias: recorrido estático citado, sin ejecutar la aplicación ni procesos mutantes.
- Pruebas recomendadas y riesgos de regresión: Stub de terminación fallida y exit tardío; comprobar aviso, PID conservado, reintento y no matar servidores ajenos. Riesgo: confundir salida concurrente normal con fallo.
- Iteración: 4, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0039 — El cierre nativo de ventana omite el vaciado de borradores
- Categoría: ciclo de vida / persistencia. Gravedad: P2. Estado: confirmado por análisis estático. Confianza: alta para la ruta local; reproducción integral pendiente.
- Archivos/símbolos: WindowControls.tsx:43–47; store.ts:850–870,945–959; lib.rs:88–93,225–233; App.tsx:63–95.
- Causa, condiciones y comportamiento actual: El cierre por botón propio espera flushDrafts, pero no existe handler CloseRequested para main ni beforeunload; el cierre nativo (por ejemplo Alt+F4) puede destruir WebView antes del temporizador de 350 ms o escritura IPC pendiente. Exit solo llama shutdown nativo, sin acceso a pendingDrafts de JS. Distinto de 0008: aquí se omite todo el vaciado, incluso texto con almacenamiento sano.
- Esperado y recomendación Etapa B: Centralizar barrera de cierre nativo, impedir cierre inicial hasta confirmar flush y permitir salida informada ante error.
- Impacto: posible pérdida del texto de borrador aún no persistido. No se acredita pérdida irreversible de archivos ni proceso huérfano real.
- Evidencias: recorrido estático citado, sin ejecutar la aplicación ni procesos mutantes.
- Pruebas recomendadas y riesgos de regresión: QA aislada con borrador ficticio recién tecleado y cierre nativo inmediato; reabrir y comparar texto, incluir cierre propio, repetición y fallo IPC. Riesgo: bloqueo o recursión de CloseRequested.
- Iteración: 4, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0040 — La comprobación automática de actualizaciones puede preceder a la hidratación de la preferencia
- Categoría: distribución / preferencias. Gravedad: P2. Estado: confirmado por análisis estático. Confianza: alta para la secuencia condicionada; sin reproducción integral.
- Archivos/símbolos: src/components/distribution/Distribution.tsx:61–62,75–83,96–126; src/state/store.ts:411–417,456–475; src/App.tsx:100–106; src-tauri/src/distribution.rs:119–134.
- Causa: DistributionProvider monta antes de ready, settings inicial vacío implica autoCheck=true, info puede llegar antes de bootstrap. El efecto programa check a 1500 ms sin exigir hidratación. Si bootstrap tarda más que info+1500 ms y la preferencia persistida es false, el timer consulta el canal antes de que cleanup pueda cancelarlo. El cleanup no aborta la consulta ya iniciada.
- Esperado: ninguna comprobación automática hasta cargar preferencias exitosamente y verificar autorización. Actual: posible petición HTTPS no solicitada pese a desactivación; incluso bootError deja ready=true y settings vacío. No se descarga ni instala automáticamente.
- Impacto: incumplimiento de preferencia de conectividad y consulta inesperada; no se acredita envío de conversaciones ni credenciales.
- Evidencia: recorrido estático de montaje, hidratación, temporizador y transporte, sin red.
- Recomendación Etapa B: esperar ready y ausencia de bootError, usar preferencia hidratada; cancelar consultas automáticas cuando cambie autorización si el transporte lo permite.
- Riesgos: impedir comprobación manual, duplicar temporizadores al hidratar, omitir chequeo inicial legítimo.
- Pruebas recomendadas: fake timers y bootstrap diferido >1500 ms, info inmediata, preferencia false/true y error de bootstrap; verificar cero/una llamadas; sin red.
- Iteración: 4, bloque 3. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0041 — Eliminar un espacio deja su servidor de Live Preview activo y sin acceso desde Workbench
- Categoría: Live Preview / ciclo de vida. Gravedad: P2. Estado: confirmado mediante análisis estático; no se registra una ejecución aislada específica en el recuento acumulado. Confianza: alta en ausencia de barrera; condiciones de ejecución indicadas.
- Archivos/símbolos: commands.rs:76–79,540–564; db.rs:586–597; store.ts:643–665,725–732; LivePreview.tsx:239–303; live_preview/mod.rs:695–713,813–821,1191–1213; server.rs:219–243; lib.rs:225–233.
- Causa, condiciones y comportamiento actual: Eliminar proyecto con servidor gestionado activo (sin agente ejecutándose) borra sus filas y la selección; retirar worktree cambia de espacio. Ninguno llama stop ni destruye recursos nativos. Desmontar PreviewSurface solo oculta WebView integrada, y bounds no oculta ventana detached. El registro Servers conserva el proceso por ID ya no seleccionable; el servidor sigue consumiendo puerto/recursos hasta salida propia o de Duovra. Job Object y shutdown protegen salida de aplicación, no eliminación del espacio. No afecta servidores externos ni implica pérdida de seguimiento interno del PID (distinto de 0028).
- Esperado y recomendación Etapa B: Coordinar retirada con parada explícita/confirmación y cierre de vistas de IDs afectados; si falla parada, conservar acceso a control de proceso y no presentar limpieza completa.
- Impacto: recursos activos inaccesibles desde el espacio eliminado.
- Evidencia: productores y consumidores citados; no se ejecutó aplicación ni servidor real.
- Pruebas recomendadas y riesgos de regresión: QA aislada con servidor ficticio, eliminar proyecto y worktree con vista integrada y separada; verificar liberación de puerto o control recuperable y no tocar servidor externo. Riesgo: detener un servidor que el usuario quería conservar; exigir política/confirmación.
- Iteración: 4, bloque 4. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0047 — QA de microanimaciones modifica la instancia antes de comprobar su aislamiento
- Categoría: QA / aislamiento de datos. Gravedad: P2 (riesgo condicionado a apuntar a instancia equivocada; no es defecto de ejecución normal ni borrado de conversaciones con contenido acreditado). Estado: confirmado por análisis estático de recorrido real. Confianza: alta.
- Archivos/símbolos: scripts/qa/composer-motion.mjs:8–19,25–31,48–61 (connectOverCDP, ready, bootstrap); src-tauri/src/commands.rs:20–47 (bootstrap, purge_empty_conversations, backup::take_notice); src/App.tsx:38–55 (init al montar).
- Causa: el script selecciona primera página de CDP 9333 cuya URL contiene localhost:1420, sin validar identificador de aplicación antes de bringToFront/ready. ready recarga la página y espera store.ready. Después invoca bootstrap y solo entonces comprueba etiquetas de cuentas, ausencia de runs y proyecto fixture. Bootstrap no es lectura pura: purga conversaciones provisionales vacías si no hay ejecuciones y toma aviso de restauración. Por tanto, el rechazo posterior no garantiza ausencia de mutaciones.
- Condiciones y reproducción propuesta: una instancia no autorizada de desarrollo con la URL esperada accesible en ese puerto; store cargado, aviso de restauración pendiente o provisional vacío, cuentas no QA. En fixture aislado y desechable, simular este estado y verificar que el procedimiento actual llama a reload/bootstrap antes de rechazar. No usar instalación personal ni CDP real para esta prueba.
- Esperado: comprobar identificador nativo y perfil QA inequívocos y cuentas del store ya cargado antes de recarga, bootstrap u otra acción mutante; abortar sin alterar instancia incorrecta. Actual: validación tardía, posibles cambios de conversaciones provisionales y consumo del aviso; puede también alterar foco de ventana. No se afirma que haya sucedido en instalación real ni que una build distribuida tenga CDP habilitado.
- Evidencias: lectura directa del script y bootstrap; aserciones posteriores líneas 51–60 no protegen operaciones 48–50; ready ejecuta reload. Script no ejecutado. Aserciones visuales 250–320,400–474 son cobertura diseñada, no pruebas realizadas en auditoría.
- Recomendación Etapa B: verificación nativa no mutante del identificador autorizado y perfil, contrastar cuentas/endpoints del store cargado, rechazar antes de reload/bringToFront/bootstrap; validar todos los scripts similares y centralizar preflight. No cambiar interfaz.
- Riesgos de regresión: rechazo de fixture correcto, false assurance por etiquetas, cambios antes del preflight; pruebas de rechazo con estado intacto en instancia ficticia no autorizada y aceptación del perfil correcto; interceptar reload/bootstrap y assert cero llamadas antes de autorización.
- Iteración 4, bloque 14; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


- Ampliación 0047 (iteración 5, bloque 24): phase6-visual-corrections.mjs:14–16,73–87,99–110 también recarga/ejecuta bootstrap antes de verificar; session-manager-webview.mjs:18–24,43–53 crea proyecto/conversación tras elegir página por URL o fallback; planning-webview.mjs:19–26,60–83 y control-webview.mjs:19–29,63–87 eliminan registros por nombre y reemplazan cuentas antes de acreditar identidad nativa, luego consultan CLIs; context-engine y context-settings tienen la misma selección débil; context-settings-webview.mjs:84–117 restaura valores fijos, no snapshot, por lo que puede dejar cambios en ajustes preexistentes. agent-capabilities-webview.mjs:31–84 también modifica cuenta activa/ruta y usa CLI. No es evidencia de que se hayan ejecutado contra instalación personal. Riesgo alcanza mutación de proyectos, cuentas y preferencias de una instancia equivocada, no solo provisionales; mantener P2 de herramienta QA condicionada, no vulnerabilidad de aplicación distribuida. Centralizar preflight antes de cualquier conexión mutante y usar fixtures desechables; no ejecutar estos arneses en Etapa A.

- Ampliación 0047 (iteración 6, bloque 33): planning-restart-check.mjs:12–32,54–75 ejecuta bootstrap sobre CDP fijo sin comprobar identidad/perfil y envía solicitudes nuevas tras localizar proyecto y etiquetas; no exige cuenta simulada encontrada. No ejecutar. El detalle del portable y la separación de las rutas de QA se recogen en bloque 33. Mismo mecanismo, no nuevo ID.

### DUO-AUD-0051 — Un servidor descendiente puede quedar sin control al terminar el shell principal
- Categoría: Live Preview / supervisión de procesos. Gravedad: P2 (servidor gestionado puede seguir ocupando puerto y quedar sin control de parada durante la sesión; condición específica). Estado: confirmado por código, condicionado a comando que deja descendiente vivo. Confianza: alta en pérdida de control al salir el shell, supervivencia real dependiente del comando y SO.
- Archivos/símbolos: src-tauri/src/live_preview/server.rs:55–82 (job/adopt),140–175 (start),204–215 (waiter),219–256 (stop, forget, shutdown, kill_tree); src-tauri/src/live_preview/mod.rs:813–821,1198–1213; src/components/livepreview/PreviewTools.tsx:169–230.
- Causa y condiciones: cmd /D /S /C crea proceso principal; el waiter solo espera ese hijo y marca running=false. Un comando que arranca un servidor hijo y retorna sin esperarlo deja el servidor activo si el hijo continúa. El botón Detener y stop dependen de running; start permite nuevo comando si false y sustituye entrada; forget retira entrada al cerrar vista. Incluso adopción correcta en Job global no permite detener ese descendiente por espacio al finalizar cmd. Adopción fallida o tardía agrava garantía de limpieza al salir; no se afirma que ocurra siempre.
- Reproducción propuesta: fixture Windows desechable con comando que crea descendiente de duración acotada y sale; verificar estado, puerto y stop, terminar el fixture por mecanismo controlado. No ejecutado.
- Esperado: estado representa vida del árbol gestionado o explica pérdida de control y mantiene identidad segura para detenerlo. Actual: estado detenido y stop no actúa si shell finalizó. Impacto: recursos y puerto ocupados, reinicio conflictivo; no implica detener servidores externos ni pérdida de datos. Diferente de 0028 (dos starts) y 0038 (taskkill falla mientras running).
- Evidencia: rutas estáticas completas de waiter/stop/forget y adopción; ninguna prueba de procesos ni WebView2. Tests de server.rs:259–270 solo cubren detección de URLs/ANSI.
- Etapa B: supervisar identidad y vida del árbol, considerar Job por servidor con asignación segura y diagnóstico de errores, mantener parada y recuperación explícita. Riesgos: terminar procesos ajenos, PID reutilizado, procesos compartidos y fallos de permisos. Pruebas: hijo que sobrevive al shell, adopción fallida, salida normal, restart y cierre, verificar que servidor externo no se termina.
- Iteración 4, bloque 20; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0052 — La acción de proyecto «Nueva conversación» hereda el worktree activo

- Gravedad: P2. Categoría: proyectos/worktrees. Estado: confirmado por código y comprobación aislada del mecanismo. Confianza: alta.
- Evidencia: src/components/projects/ProjectsView.tsx:91 y src/components/sidebar/Sidebar.tsx:353 omiten el segundo argumento; Sidebar.tsx:318,371–374 sí distingue explícitamente raíz y worktree. src/state/store.ts:667–686 decide wid a partir del proyecto y worktree activos si el argumento se omite; reutiliza chat provisional del mismo ámbito o llama a createConversation con ese wid. src/lib/ipc.ts:69–70; commands.rs:83–88; db.rs:620–639 validan y persisten la asociación; db/worktrees.rs:161 y agents/mod.rs:545 resuelven el directorio de ejecución asociado. docs/worktrees.md:7–16 documenta ámbito fijo.
- Escenario: estar en el worktree W de P, abrir el menú de P o seleccionar P en la vista de proyectos y pulsar Nueva conversación. Se crea/reutiliza un chat de W; la misma acción sobre P con otro proyecto activo abre la raíz. Node evaluó la expresión exacta extraída del código: mismo proyecto + omitido => W, mismo proyecto + null => raíz, otro proyecto + omitido => raíz (3/3).
- Resultado esperado: la acción situada en un proyecto debe elegir explícitamente su raíz o informar de forma inequívoca de que abrirá un worktree. El resultado no debe depender de una selección ajena al control.
- Impacto: posible elección involuntaria del directorio de futuros comandos y ediciones. No hay envío automático; el contexto visible permite detectarlo antes de enviar. No se observó modificación de archivos.
- Sugerencia para futura etapa B: hacer explícito el ámbito en los dos consumidores de proyecto; comprobar también atajo global (debe conservar el ámbito activo), reutilización provisional y navegación. No cambiar código durante A.

### DUO-AUD-0055 — Una imagen de Claude puede figurar como adjunta sin llegar al agente

- Categoría: adjuntos / entrega. Gravedad P2: pérdida silenciosa de parte del encargo, sin pérdida física del archivo. Estado confirmado por código; confianza alta en el mecanismo, sin llamada a proveedor.
- Archivos/símbolos: src/components/composer/Composer.tsx:156,161–175,313–321; src/lib/attachments.ts:44–57; src-tauri/src/agents/mod.rs:570–605,1125–1138,1153–1167 (resolve_attachments, with_attachment_note); src-tauri/src/agents/claude.rs:70–86,219–242 (image_block, execute); agents/queue.rs:391–395.
- Causa: se fija image=true por extensión y metadato de tamaño antes de construir la nota, que excluye imágenes. image_block vuelve a leer después; si falla o supera el límite devuelve None y el consumidor omite el bloque sin aviso ni ruta alternativa. La DB ya recibe los adjuntos clasificados. Tampoco se exige archivo regular en resolve_attachments. La lectura completa precede a la comprobación de tamaño.
- Reproducción propuesta: imagen pequeña ficticia seleccionada, clasificación, retirar permiso o renombrarla (o ampliar a >5 MiB) entre clasificación y lectura; usar fixture de transporte sin proveedor. También probar directorio con extensión de imagen. Esperado: rechazo recuperable o fallback por ruta explícito, historial fiel a entrega. Actual derivado: mensaje sin imagen ni nota de ruta mientras registro sigue conteniendo image=true. No se ejecutó el escenario integral.
- Impacto: respuesta basada en información incompleta; coste de memoria si archivo crece antes de lectura. El cambio externo es condición, no causa imputable al agente. Cola reduce ventana por revalidación pero no elimina carrera posterior.
- Evidencia: seguimiento productor-consumidor y persistencia estático, tests de clasificación solo 5 casos (no ejecutados aquí). Etapa B: abrir/validar archivo, lectura acotada, preparar resultado efectivo antes de confirmar entrega; propagar fallo o referencia con estado; coordinar direct/queue/steer y UI. Riesgos: rechazo de adjuntos legítimos, rutas vivas, RAM, diferencia Codex localImage y Claude base64. Pruebas: inexistente, acceso denegado, carpeta, crecimiento, límite exacto, cambio externo, historial y fallback en fixture; sin modelos reales.
- Iteración 5, bloque 23; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0056 — El importador permite seleccionar resultados obsoletos de otra consulta o cuenta

- Categoría: importación / concurrencia e identidad. Gravedad P2 por incoherencia entre selección y cuenta efectiva; no se demuestra acceso no autorizado a cuentas. Estado confirmado estáticamente; confianza alta.
- Archivos/símbolos: src/components/sessions/SessionDialogs.tsx:198–246 (ImportDialog, target, load),248–275 (togglePreview, submit),289–346 (controles y selección); src-tauri/src/importer.rs:66–134,137–171; db/sessions.rs:338–390.
- Causa: al cambiar cuenta, agente o búsqueda, efecto limpia selected/preview pero conserva items y cursor hasta respuesta. load no comprueba generación ni target y su finally desactiva loading aunque haya otra consulta. Checkboxes e Importar no dependen de loading; una respuesta anterior puede reemplazar lista y cursor de la actual. La vista previa solo comprueba id, no target.
- Reproducción propuesta: dos respuestas de listados ficticios A y B diferidas, cambiar objetivo y resolver B antes que A; seleccionar fila de A tras llegada tardía y confirmar. Incluso antes de llegar B, se pueden seleccionar filas visibles de A. Esperado: filas accionables solo de consulta actual y previsualización correlacionada. Actual: se invoca importSessions con target actual y session IDs de lista anterior; si no existe en B falla, si el mismo ID existe puede importar otra sesión; no se presupone colisión real.
- Impacto: errores evitables, presentación engañosa de identidad y selección equivocada. Backend comprueba agente/cuenta y deduplicación; no elimina el desajuste UI. Evidencia: recorrido estático; sin cuentas ni CLI.
- Etapa B: identidad inmutable de consulta, tokens/cancelación, reset de resultados/cursor, bloqueo de selección durante cambio, captura de target+selección al confirmar. Riesgos: perder selección en paginación legítima o búsqueda, foco, cuenta predeterminada. Pruebas: respuestas inversas, fallo tardío, preview con mismo id de cuentas distintas, cambio de proveedor, doble paginación, selección mientras carga, importación parcial.
- Iteración 5, bloque 23; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0065 — La paleta de comandos puede lanzar TypeError al buscar títulos Unicode

- Categoría: navegación/búsqueda. Gravedad P2 por excepción durante render de la paleta fuera de los límites de error locales de App; confirmado por ejecución aislada del algoritmo real, confianza alta en excepción, impacto DOM no reproducido.
- Archivos/símbolos: src/lib/fuzzy.ts:17–24 (isBoundary),26–39 (matchToken),91–107 (fuzzy); src/components/ui/CommandPalette.tsx:50–79 (choices/useMemo),137–139; src/App.tsx:128–138,144–156; src/main.tsx:48–51.
- Causa: text.toLowerCase() puede expandir U+0130 (I mayúscula con punto) a dos unidades UTF-16. Los índices obtenidos de lower se reutilizan sobre text; al final de texto cur es undefined, pero se llama cur.toUpperCase() cuando el carácter previo es minúscula.
- Reproducción: proyecto o conversación ficticios con título "İa" o "İstanbul a"; abrir paleta y buscar "a". Esperado: resultado aproximado sin excepción. Actual: fuzzy lanza TypeError en isBoundary. CommandPalette invoca fuzzy directamente durante render sobre los títulos, sin captura; no está dentro de los ErrorBoundary de ChatView, Workbench o Ajustes. Puede impedir render de la aplicación; no se acredita pérdida de información ni se ha montado React para verificar alcance final.
- Evidencia: Node, sesión 94228 exit 0, 4/4 aserciones sobre fuzzy.ts real transpilado en memoria: control ASCII, longitud del lower expandido y dos TypeError reproducidos. No DOM, IPC ni datos personales.
- Etapa B: conservar correspondencia de índices entre normalización y original, proteger fronteras y garantizar render seguro de paleta. Riesgos: ranking, índices de resaltado, mayúsculas Unicode, acentos, surrogate pairs y resultados ordinarios. Pruebas: U+0130 al inicio y en medio, consulta de un carácter y múltiples tokens, títulos de proyecto y chat, recuperar/cerrar paleta y mantener interfaz. Iteración 5, bloque 28; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

- Bloque 31: el mismo fuzzy defectuoso de 0065 se usa también en sugerencias @ de archivos, src/components/composer/ComposerSuggestions.tsx:112–146, con workspaceCatalog de src-tauri/src/commands.rs:405–407. Nombre o ruta con expansión Unicode puede lanzar durante render; esta vez existe ErrorBoundary de ChatView en App.tsx:128–131. La evidencia aislada anterior del algoritmo se mantiene, no es nueva ejecución DOM ni nuevo ID.

### DUO-AUD-0066 — Revisión Codex marca permisos nuevos como aplicados sin transmitirlos
- Categoría: permisos/revisión. Gravedad P2 (incumplimiento de la actualización solicitada del sandbox/política; efecto real del proveedor no verificado). Estado confirmado por código, confianza alta en defecto local.
- Archivos/símbolos: src/lib/permissions.ts:63–81 permissionsFor; src/components/composer/Composer.tsx:260–273; src/state/store.ts:961–995 send; src-tauri/src/agents/codex.rs:290–292,334–350,425–460,572–578 execute/sandbox_policy; src-tauri/src/agents/mod.rs:135–167,485–488.
- Causa: si el hilo está cargado, execute evita thread/resume. Cuando wanted difiere de server.applied, añade approvalPolicy y sandboxPolicy al objeto de turn/start; la rama review/start sustituye ese objeto por threadId/target/delivery. Una respuesta con turn.id y propietario vigente actualiza server.applied igualmente. El siguiente turn/start con el mismo wanted omite ambos campos porque el valor consta como aplicado, pese a no haber sido enviado.
- Condiciones: hilo cargado con política A, cambiar permisos a B (p.ej. de acceso completo a solo lectura), iniciar revisión nativa, recibir confirmación antes de perder propietario de hilo, finalizar y enviar mensaje normal con B sin reinicio/reanudación nueva ni cambio adicional. Esperado: no registrar B como aplicada hasta comunicarla efectivamente; el siguiente turno ordinario transmite B si todavía no fue enviada. Actual: la revisión no transmite los campos y el turno posterior tampoco.
- Impacto: divergencia entre selección y petición efectiva; posible conservación de política anterior más amplia conforme al contrato de hilo cargado. No se afirma que el proveedor conceda acceso real ni que se haya escrito un archivo; las políticas efectivas de review/start necesitan contraste nativo independiente.
- Evidencia: recorrido de productores/consumidores y sesión 20848, 13 aserciones (6 comprobaciones de expresiones fuente, 2 del resolver TS real, 5 del modelo de revisión y turno siguiente). Modelo local, no ejecución Rust/protocolo. Commit auditado 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e; iteración 5, bloque 29.
- Etapa B: actualizar caché solo al confirmar una solicitud que transmite política; determinar mecanismo admitido para revisión, si no existe advertir o asegurar configuración por vía soportada; nunca omitir actualización de siguiente turno. Riesgos: resumption, fork, cancelación, error de RPC y cambios de política simultáneos. Pruebas: fixture de hilo cargado A→B→review/start→turn/start, verificar campos de cada solicitud y applied tras éxito/error; comprobar variantes reales solo con aislamiento acreditado.

### DUO-AUD-0069 — Envío de comandos y cambios de plan borra texto escrito mientras espera la confirmación
- Categoría: borradores/mensajes/streaming. Gravedad P2 (pérdida de borrador nuevo no enviado); confirmado por código, confianza alta; sin reproducción DOM/nativa.
- Archivos/símbolos: src/components/composer/Composer.tsx:68,93–110,275–301 (submitArmed),304–328 (submit),330–343 (submitChanges),475–512 (textarea); src/state/store.ts:330–333 (draftOf),363–380,850–871 (saveDraft/writeDraft),961–995,1044–1062 (send),1148–1182 (decidePlan); src-tauri/src/commands.rs:152–154; src-tauri/src/db.rs:710–715.
- Causa: submitArmed y submitChanges capturan texto y esperan IPC. El textarea sigue editable durante sending y onChange persiste las nuevas pulsaciones. Al recibir éxito se llama updateText('') sin comprobar si el borrador actual sigue siendo el enviado. El envío ordinario sí compara draftOf(current) con el texto capturado en línea 320. updateText llama saveDraft, reemplaza pendingDrafts y reinicia el timer; writeDraft ejecuta UPDATE persistente con vacío.
- Condiciones: enviar un comando preparado de Claude o cambios de un plan; antes de confirmación escribir texto nuevo en la misma conversación (o abandonar y regresar mientras la operación sigue pendiente). Al resolver éxito se sobrescribe el nuevo texto. Esperado: limpiar únicamente el contenido enviado y preservar texto posterior. Actual: pérdida del borrador nuevo, incluida persistencia tras 350 ms o flush. No requiere error del proveedor; no se han iniciado agentes.
- Impacto: pérdida de texto no incluido en el comando/feedback anterior; no se afirma pérdida de mensajes ya enviados. Distinto de 0008 (adjuntos durante cierre) y 0009 (respuesta viva final).
- Evidencia: recorrido de productores y consumidores, comparación con guard del envío ordinario; textarea sin disabled/readOnly ni estilos de bloqueo localizados. No ejecución de UI.
- Etapa B: compartir estrategia de limpieza condicionada a generación de borrador, contemplar mismo texto reescrito, cambio de conversación y planReply nuevo; no bloquear innecesariamente escritura durante envío. Riesgos: limpiar correctamente texto enviado, no restaurar comandos ya aceptados, navegación y timers. Pruebas recomendadas: resolver éxito/rechazo tras edición posterior en submitArmed/submitChanges, volver a la conversación mientras petición pendiente y persistir tras flush. Iteración 6, bloque 31; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

- Ampliación de evidencia, iteración 7/bloque 34: ejecución Node en memoria (sesión 9491, exit 0) de los cuerpos reales de updateText, submit, submitArmed y submitChanges extraídos de Composer.tsx, retirando únicamente las anotaciones TS de dos firmas; dependencias simuladas, promesa controlada, mapas de borradores A/B. 12 escenarios (normal/comando/cambios × misma conversación/cambio A-B-A modelado × éxito/rechazo), 24 aserciones. En éxito, normal conserva texto posterior; comando y cambios escriben vacío en A; rechazo conserva texto posterior en los tres; B permanece intacta. El cambio de conversación se modeló manteniendo la clausura anterior y sustituyendo el borrador de A; no es montaje React ni IPC. ChatView.tsx:188 remonta Composer por id y updateText:97 captura conv.id; por tanto la resolución tardía del componente desmontado puede limpiar A, no B. Al volver a A antes de la resolución, el estado local del nuevo Composer puede seguir mostrando texto mientras pendingDrafts/SQLite contienen vacío: condición de divergencia, no reproducción DOM. saveDraft:850–870 cancela el timer anterior y persiste el valor nuevo a 350 ms; writeDraft:372–380 serializa escrituras. send y decidePlan traducen rechazo a false, por lo que no limpian. Se mantiene P2 y mismo ID; la persistencia SQLite se deduce del recorrido, no se ha abierto DB.

### DUO-AUD-0072 — La compactación automática pierde parte del reenvío de memoria configurado

- Categoría: memoria/objetivos/contexto y sesiones. P2: incumplimiento de la política de reenvío de instrucciones/memoria entre turnos, con contexto potencialmente incompleto; confirmado por código y contraste SQL aislado, confianza alta en estado local. No se atribuye al proveedor pérdida efectiva de información.
- Archivos/símbolos: src-tauri/src/agents/shared_context.rs:168–169,220–254 (settle_delivery),258–268 (native_compacted),285–301 (compaction_finished); agents/claude.rs:513–521; agents/codex.rs:796–804; agents/mod.rs:993–1006; db/memory.rs:456–494 (record_memory_deliveries/invalidate_memory_deliveries); agents/context.rs:426–449 (is_pending); src/components/settings/ContextSettings.tsx:27,65–66.
- Causa: la compactación automática observada dentro de un turno invalida entregas no retiradas si resendAfterCompaction está activo. Al cerrar ese mismo turno, settle_delivery vuelve a insertar como confirmed las revisiones incluidas en el plan de entrada, sin conservar una generación de compactación. El siguiente context::build excluye esas revisiones por ya conocidas.
- Condiciones: sesión S, ajuste de recordar memoria activado, envío que incluye recuerdo nuevo M, entrega confirmada, compact_boundary de Claude o contextCompaction completada de Codex durante ese turno, cierre posterior confirmado. Esperado: M y demás recuerdos elegibles pendientes de reenvío en el siguiente mensaje. Actual: M vuelve a confirmed y no se reenvía, aunque otro recuerdo previo invalidado sí se reenvíe. Compactación explícita posterior al cierre no presenta este orden; entrega incierta sigue siendo pendiente.
- Evidencia: Node SQLite en memoria, sesión 22540 exit 0: DDL real de memory.rs y SQL real de upsert/invalidate extraídos, marcadores renombrados para binding Node sin cambiar semántica, secuencia auto→cierre modelada con M y otro recuerdo ficticio, 10 aserciones incluyendo controles de compactación posterior, entrega incierta e integrity_check. Primer intento sesión 91079 falló por binding numérico del arnés Node, no defecto de Duovra; sin archivos ni DB persistente. No ejecutado Rust/protocolo. El test memory.rs:657–673 invalida después de registrar y no cubre el orden inverso.
- Impacto: el usuario puede confiar en una garantía de reenvío que no se cumple para el subconjunto de recuerdos enviado en el turno que compactó. No se afirma que el proveedor olvide realmente M ni que ello autorice acciones.
- Etapa B: coordinar invalidación con generación/orden de entrega; marcar revisiones elegibles para reenvío tras compactación sin perder seguimiento de retiradas, cuenta/sesión ni incertidumbre. Riesgos: reenvíos redundantes, retiradas, compactaciones repetidas, fallos de persistencia y eventos tardíos. Pruebas: automático dentro del turno para ambos adaptadores, manual posterior, preferencia desactivada, entrega no confirmada y cambio de cuenta. Iteración 7, bloque 35; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0074 — QueueEditor descarta ediciones posteriores al inicio del guardado
- Categoría: borradores/mensajes/streaming. P2: pérdida de texto o selección local no guardada; confirmada, confianza alta en mecanismo. Archivos/símbolos: QueueTray.tsx:239–330 (QueueEditor, patch, onSubmit), store.ts:922–932 (editQueued), ipc.ts:119–120, commands.rs:320–321, agents/queue.rs:237–272, db/queue.rs:139–149, ChatView.tsx:188.
- Causa/condición: guardar con reemplazo de destino, captura asíncrona pendiente, escribir otro texto o cambiar cuenta/adjuntos/configuración. La petición conserva valores de la clausura inicial; controles siguen editables; éxito llama onClose y desmonta editor. Esperado: bloquear edición durante operación o preservar y señalar modificaciones posteriores. Actual: se guarda snapshot inicial y desaparece edición posterior. Rechazo mantiene cambios si editor sigue montado; al navegar se desmonta y no hay borrador local persistente. No modifica conversación nueva; no implica pérdida de un mensaje ejecutado. Cancelar y Escape protegidos durante saving, doble submit bloqueado; backend verifica cambios concurrentes del registro. Independiente de 0069: aquí estado local de encargo existente y cierre, no limpieza de borrador persistido.
- Evidencia: código y contraste aislado sesión 88440, callbacks onSubmit/patch extraídos, promesas ficticias, cuatro escenarios éxito/rechazo y navegación modelada, 28 aserciones; no React montado ni SQLite real. Etapa B: definir snapshot/dirty revision y cierre condicionado o bloqueo de todos los controles; preservar foco y rechazo. Riesgos: edición mientras cola avanza, adjuntos tardíos, navegación. Pruebas: texto, cuenta, adjuntos, éxito/rechazo, cambio conversación y doble submit. Iteración 7, bloque 36; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0080 — Retirada combinada puede eliminar la carpeta y devolver error dejando el registro activo
- Categoría: proyectos/worktrees. P2: inconsistencia de operación destructiva consentida, directorio desaparecido pero conversación aún asociada a registro activo; no implica borrado de archivos no autorizados. Confirmada estáticamente, confianza alta en secuencia y fallo parcial, frecuencia no medida. commands.rs:540–564 (worktree_remove); worktrees.rs:486–559 (removal_check/remove_dir/delete_branch); db/worktrees.rs:118–130,161–175; WorktreeDialogs.tsx:345–360,377–387; store.ts:725–740; Sidebar.tsx:515–537.
- Causa: se ejecuta remove_dir antes de comprobar can_delete_branch y antes de ejecutar branch -d/retire_worktree. El diálogo calcula ambas opciones a partir de un check inicial; el backend repite el check, pero puede encontrar rama no eliminable después de que el usuario marcara ambas (por ejemplo, cambio externo de referencias). Si carpeta limpia y eliminable, remove_dir tiene éxito; luego la rama falla la comprobación actualizada o Git -d rechaza el borrado, o falla retiro DB. Esperado: verificar requisitos antes de mutar y comunicar/reconciliar resultados parciales; actual: error genérico tras borrar carpeta, no se retira DB ni se actualiza estado local; catch solo muestra error, check anterior persiste. Reintento con deleteDir puede fallar por carpeta inexistente; cerrar y reabrir permite retiro o borrar rama si procede. El historial no se borra; guard conversation_root evita ejecutar en otro sitio.
- Evidencia: recorrido estático completo del orden de comandos, errores y consumidor; no se ejecutó Git mutante, ni se provocó fallo SQLite. Etapa B: validar ambas operaciones antes de primera mutación, definir resultado parcial explícito y reconciliar DB/exists/status tras cualquier resultado; conservar no-force y confirmación. Riesgos: carreras Git externas, ramas que Git protege, reintentos, conversaciones y cola, preservación de historial. Pruebas: rama cambia entre check y submit, remove éxito y branch -d error, fallo DB, retry sin carpeta, retiro con historial. Iteración 7, bloque 42; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0083 — Redacción incompleta de valores de credenciales en diagnósticos de proveedores
- Categoría: privacidad de diagnósticos. P2: posible persistencia local y visualización de valor sensible si el proveedor lo incluye en un error; no se acredita una credencial real, acceso externo ni frecuencia. Confirmada estáticamente la carencia del mecanismo de redacción, confianza alta en código, alcance real condicionado al contenido del diagnóstico. agents/mod.rs:1035–1087 (provider_diagnostic/redact_secrets),945–1014 (finish); claude.rs:903–910; codex.rs:878–896; db/queue.rs:278–301; db.rs:875–883; lib/agentErrors.ts:26–62; Messages.tsx:231–271.
- Causa: split por espacio, keyed oculta únicamente palabra que comienza por nombre de campo con signo; solo Bearer activa hide_next. Por tanto un campo sensible con separador y valor en palabra siguiente puede ocultar el nombre y conservar el valor cuando este no coincide con otras heurísticas. Reproducción propuesta exclusivamente con valor ficticio corto de prueba y etiqueta de campo reconocida, sin secretos reales. Esperado: ocultar el valor completo en formatos habituales antes de persistir; actual: se puede conservar en detalle del proveedor y en error de mensaje y detalle de cola, visible en desplegable. No se afirma que las CLIs produzcan tal dato ni se inspeccionan registros privados.
- Evidencia: recorrido estático completo desde ambos adaptadores hasta la llamada SQL que persiste error y consumidor React; el test Rust existente 1215–1221 cubre prefijo sk-, no valores separados. No se ejecutó Rust ni se accedió a credenciales. Etapa B: redacción conservadora contextual de pares campo/valor y espacios, formatos de cabecera/JSON y separación por whitespace, aplicar antes de persistir; minimizar detalle y mantener diagnóstico comprensible. Riesgos: ocultar información útil, Unicode, delimitadores y textos multilínea; pruebas exclusivamente con marcadores ficticios, varios formatos y ausencia de secretos en DB y vista. Iteración 7, bloque 46; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0084 — El registro de seguridad y observación CDP puede fallar sin que se rechace la vista
- P2, confirmado por código; reproducción nativa diferida. src-tauri/src/live_preview/cdp.rs:52–106; mod.rs:667–692. El cierre pasado a with_webview descarta el Result de registro COM, y cada `?` dentro del cierre termina el registro anticipadamente. El manejador PermissionRequested se instala después de todos los eventos CDP y HistoryChanged; un fallo previo evita instalarlo, pero subscribe devuelve Ok si el despacho al hilo fue aceptado. attach_devtools puede finalizar con éxito si las llamadas enable posteriores funcionan. Consecuencia: garantía de denegación de permisos no comprobada y observación incompleta. No se afirma que WebView2 conceda permisos ni que ocurra en el entorno real. Verificar en QA Windows aislada con error de registro inyectado; exigir confirmación de registro o cierre seguro y prueba de denegación.

### DUO-AUD-0087 — El HTML del inspector puede adjuntar valores de campos pese al saneamiento anunciado
- Gravedad: P2. Confirmada por código; sin reproducción integral ni datos reales.
- Evidencia: docs/live-preview.md:68 promete HTML sin valores de campos ni atributos sensibles. src-tauri/src/live_preview/inspector.js:44–65 clona el subárbol, elimina atributos value de INPUT/TEXTAREA y sustituye texto de SCRIPT/STYLE, pero no vacía el texto inicial de TEXTAREA, incluido en outerHTML. Además 59–63 recoge href/src sin redacción. El campo text se omite solo al seleccionar directamente un campo; no elimina el HTML. mod.rs:881–896 devuelve el objeto sin sanearlo de nuevo. PreviewTools.tsx:236–251 adjunta info al compositor; src/lib/livePreview.ts:253–276 serializa HTML y atributos al contexto; Composer.tsx:778–779 incorpora la referencia al envío. La exposición depende de que haya datos sensibles en el elemento y el usuario adjunte contexto; no se trata de transferencia automática ni de acceso a un perfil personal.
- Validación diferida: fixture local sin datos reales con textarea de contenido inicial, enlaces con parámetros sensibles y selección de padre; comprobar resumen, previsualización y texto final enviado a un mock. Evitar prometer anonimización general del contenido de página.

## 8. Incidencias P3
### DUO-AUD-0025 — Claude presenta ausencia de información de comandos como incompatibilidad confirmada
- Categoría: capacidades / exactitud. Gravedad: P3. Estado: confirmado mediante análisis del código. Confianza: alta para el comportamiento local; consecuencias externas condicionadas.
- Archivos/símbolos: src-tauri/src/agents/claude.rs:1137–1179; agents/capabilities.rs:330–343,362–383,449–469,528–550; src/components/context/ContextIndicator.tsx:108–118.
- Descripción y causa técnica: parse_init transforma commands ausente o inválido en array vacío mediante unwrap_or_default. claude_capabilities interpreta cualquier array como información explícita y marca compact/goals/codeReview unsupported y quickCommands supported. El test de ausencia llama directamente a claude_capabilities sin parse_init.
- Condiciones de reproducción: Respuesta initialize de versión que no informa commands o lo devuelve null.
- Esperado: Distinguir desconocido de lista explícitamente vacía.
- Actual: El reporte da conclusiones sin evidencia y la prueba existente no cubre la normalización real.
- Consecuencias: Diagnóstico engañoso de compatibilidad; el consumidor de compactación deshabilita tanto unknown como unsupported, por lo que no se atribuye bloqueo nuevo solo a esa diferencia.
- Evidencias: Contraste del normalizador y clasificación; el test claude_sin_datos_queda_desconocido evita el recorrido completo.
- Recomendación: Conservar estado de ausencia/malformación y evaluar capacidades tras normalización.
- Posibles regresiones: Clasificar comandos personalizados como nativos o romper consumidores de la lista.
- Pruebas recomendadas: Test compuesto parse_init→claude_capabilities con commands ausente/null/[] y builtin válido.
- Iteración: 3, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0030 — La prueba de integración de steering acepta un historial no confirmado como éxito
- Categoría: QA / falso positivo. Gravedad: P3. Estado: confirmado mediante análisis del código. Confianza: alta para el comportamiento local; consecuencias externas condicionadas.
- Archivos/símbolos: scripts/qa/phase7-integration.mjs:158–190,223–226; src-tauri/src/agents/steer.rs:56–88; src/state/store.ts:1065–1074; db/queue.rs (finish_steer); scripts/qa/studio-codex-fixture.mjs:15–24.
- Descripción y causa técnica: La prueba espera que exista el mensaje de intervención y que el asistente termine done. finish_steer también guarda mensajes uncertain; no verifica contextNote.steer ni petición efectiva/acuse del turno. Además realModelCalls:0 se escribe como constante, no medida (limitación de evidencia, no prueba de llamadas reales).
- Condiciones de reproducción: Fixture donde la intervención no recibe acuse y el turno original termina normalmente; el mensaje queda registrado como no confirmado.
- Esperado: Afirmar acuse exacto y distinguir incertidumbre, y no presentar constantes como medición de tráfico.
- Actual: La prueba puede devolver steer:true sin confirmar que el proveedor aceptó la intervención.
- Consecuencias: Cobertura aparente de un caso crítico de recuperación; no es defecto de steering por sí solo.
- Evidencias: Lectura de aserciones/contrato. Fixture de persistencia ejecutado por stdio: item/completed sin turnId, por lo que tampoco sirve para validar correlación estricta; no se ejecutó la suite CDP.
- Recomendación: Verificar petición correlacionada, ID del turno y estado accepted; caso negativo uncertain separado; registrar alcance real de observación.
- Posibles regresiones: Confundir acuse con ejecución de la dirección, fallar por logs de otros turnos.
- Pruebas recomendadas: Prueba del helper con mensaje uncertain, accepted y acuse de turno incorrecto; exigir que solo accepted pase.
- Iteración: 3, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0031 — Actualizaciones simultáneas de cuota Claude pueden perder instantáneas de otra cuenta
- Categoría: cuentas / métricas / concurrencia. Gravedad: P3. Estado: confirmado mediante código y reproducción SQL aislada. Confianza: alta.
- Archivos/símbolos: src-tauri/src/agents/claude.rs:381–410; src-tauri/src/db.rs:1007–1030; src/state/store.ts:1373; src/components/settings/SettingsView.tsx:823–846; docs/agent-integration.md:78.
- Descripción y causa técnica: record_rate_limits lee todo quota.claude bajo un lock, lo libera, cambia la entrada de la cuenta y vuelve a escribir todo el JSON bajo otro lock. El UPSERT reemplaza el valor completo.
- Condiciones de reproducción: dos lectores Claude de conversaciones distintas reciben rate_limit_event para cuentas A y B; ambas lecturas preceden a ambas escrituras.
- Esperado: conservar las últimas instantáneas de cada cuenta sin pisar actualizaciones independientes.
- Actual: la última escritura puede restaurar una entrada antigua de A o suprimirla si no existía en su copia. El evento frontend publica el mapa incompleto.
- Consecuencias: cuota oficial mostrada ausente/desactualizada para otra cuenta. No modifica el consumo real ni autoriza ejecuciones adicionales.
- Evidencias: Python SQLite 3.49.1 en memoria, SQL literal extraído de set_setting y SELECT de get_setting; lectura A={}, lectura B={}, escritura A={A:{receivedAt:1}}, escritura B={B:{receivedAt:2}}; SELECT final contiene únicamente B. Intercalación determinista del mecanismo SQL, no ejecución concurrente de Rust ni proveedor.
- Recomendación: actualizar una única clave por cuenta atómicamente o usar transacción/operación JSON bajo lock único, y ordenar instantáneas de una misma cuenta.
- Posibles regresiones: incompatibilidad con mapas históricos, borrado de entradas, publicación de una instantánea más antigua.
- Pruebas recomendadas: barrera de dos actualizaciones A/B, dos eventos de A invertidos, lectura de ambas cuentas tras reinicio, migración de datos existentes.
- Iteración: 3, bloque 3. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0032 — Una lectura atrasada del historial puede devolver una interacción resuelta al estado pendiente en la interfaz
- Categoría: frontend / sincronización de eventos. Gravedad: P3. Estado: confirmado mediante código y reproducción JS aislada. Confianza: alta para el merge; intercalación integral pendiente.
- Archivos/símbolos: src/state/store.ts:606,1118–1135,1258–1271,1486–1489; src-tauri/src/commands.rs:363; src-tauri/src/db/interactions.rs:54–94,160–163; src/components/chat/Interactions.tsx:53–109,215–296.
- Descripción y causa técnica: loadInteractions espera listInteractions y combina el resultado con el estado actual. mergeInteractions reemplaza incondicionalmente por id. El evento interaction aplica la misma función y no hay versión de solicitud ni comparación resolvedAt/estado terminal para proteger contra respuestas de snapshots antiguos.
- Condiciones de reproducción: comienza carga de historial con pregunta pendiente; se resuelve en backend y llega evento answered; se entrega después el snapshot anterior pending.
- Esperado: una lectura vieja no debe deshacer una decisión más reciente; la tarjeta y el estado de actividad deben ser coherentes.
- Actual: la tarjeta vuelve a pending aunque SQLite ya contiene answered. El contador pendingInteractions sigue un evento independiente y puede mostrar un estado distinto.
- Consecuencias: acción obsoleta y confusión hasta recarga/evento posterior. La transición CAS en Rust impide concluir que exista una segunda ejecución o respuesta válida.
- Evidencias: Node --input-type=module, cuerpo literal de mergeInteractions extraído del store sin importar Tauri ni escribir archivos; pending → evento answered → snapshot pending produce pending, aserción correcta. No se simula el IPC real.
- Recomendación: reconciliación monotónica por identidad/revisión y protección frente a lecturas superadas, compatible con reapertura legítima de un plan tras rollback.
- Posibles regresiones: rechazar cambios válidos de estado, impedir recuperación de planes, perder elementos nuevos de snapshots concurrentes.
- Pruebas recomendadas: promesa diferida de listInteractions y evento resuelto antes de su entrega; preguntas, planes y rollback como controles, navegación rápida y contador de actividad.
- Iteración: 3, bloque 3. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0035 — Reactivar una ruta conserva el origen de un worktree anterior
- Categoría: worktrees / consistencia y aislamiento. Gravedad: P3. Estado: confirmado mediante análisis estático. Confianza: alta para el recorrido local.
- Archivos/símbolos: db/worktrees.rs:85–105; commands.rs:468–473,489–500; WorktreeDialogs.tsx:314,381; worktrees.rs:587–611.
- Causa, condiciones y comportamiento actual: Retirar un registro con conversaciones, sustituir externamente el worktree y reimportar en la misma ruta conserva managed y base_ref anteriores. InfoDialog muestra origen incorrecto; RemoveDialog omite advertencia de uso externo si managed anterior era true. Integración consulta Git directamente: no se acredita error de integración por estos campos.
- Esperado y recomendación Etapa B: Distinguir procedencia histórica y efectiva; confirmar reasociación y actualizar metadatos cuando corresponda.
- Impacto: incoherencia de registro, procedencia o destino del borrador; no se acredita pérdida irreversible ni ejecución del proveedor.
- Evidencia: productores y consumidores citados, sin ejecutar Git mutante ni Duovra.
- Pruebas recomendadas y riesgos de regresión: Fixture SQL de registro retirado managed=true, reimportar con false y comprobar aviso e historial. Riesgo: borrar procedencia histórica o alterar política de retirada.
- Iteración: 4, bloque 1. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0037 — El explorador conserva una lista obsoleta durante la actualización y no anuncia la carga
- Categoría: Workbench / estado y accesibilidad. Gravedad: P3. Estado: confirmado por análisis estático. Confianza: alta para la ruta local; reproducción integral pendiente.
- Archivos/símbolos: WorkspaceViews.tsx:9–21,61–104; RightPanel.tsx:119,142–160.
- Causa, condiciones y comportamiento actual: useWorkspaceQuery conserva data anterior cuando revision cambia; Directory la muestra sin aria-busy ni aviso de actualización. Si un archivo desapareció, sigue siendo seleccionable hasta que responda IPC. Ante rechazo, el resultado sustituye los datos y muestra error; no hay ocultación permanente ni cruce de proyecto porque WorkspacePane tiene key por espacio y cleanup invalida respuestas antiguas.
- Esperado y recomendación Etapa B: Indicar explícitamente actualización y antigüedad del resultado; impedir acciones sobre entradas invalidadas cuando proceda.
- Impacto: información temporalmente obsoleta y carga no anunciada. No se acredita pérdida irreversible de archivos ni proceso huérfano real.
- Evidencias: recorrido estático citado, sin ejecutar la aplicación ni procesos mutantes.
- Pruebas recomendadas y riesgos de regresión: Promesa diferida y carpeta ficticia con archivo eliminado; comprobar indicador de carga y error, cambio de espacio y descarte de respuesta. Riesgo: parpadeo o pérdida innecesaria de selección.
- Iteración: 4, bloque 2. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0042 — Activity Center acepta respuestas antiguas de colas e insights dentro del mismo montaje
- Categoría: Activity Center / concurrencia. Gravedad: P3. Estado: confirmado mediante análisis estático; no se registra una ejecución aislada específica en el recuento acumulado. Confianza: alta en ausencia de barrera; condiciones de ejecución indicadas.
- Archivos/símbolos: ActivityCenter.tsx:63–85,107–129,138–169; commands.rs:254–255,796–797; db/queue.rs:558–570; db/insights.rs:149–160; agents/mod.rs:755–775; lib/activityCenter.ts:37–66.
- Causa, condiciones y comportamiento actual: read() de queue_overview se dispara al montar y tras eventos con debounce de 250 ms; useRunInsights dispara consulta inicial y lotes a 100 ms. alive solo protege desmontaje. Si A captura estado antiguo, su respuesta se retrasa y B más reciente llega primero, A sobrescribe queues o data[id]. Consultas SQLite serializan lectura, no acreditan orden de entrega IPC. Para insights con mismo id y key estable se produce regresión visual de progreso/subagentes; para cola, conteo o pausa obsoletos hasta otro evento. No cambia DB ni ejecuta trabajos.
- Esperado y recomendación Etapa B: Secuenciar respuestas por consulta y por messageId, o serializar y repetir si hubo evento durante lectura; preservar limpieza y agrupación.
- Impacto: estado informativo atrasado, sin mutación de datos.
- Evidencia: productores y consumidores citados; no se ejecutó aplicación ni servidor real.
- Pruebas recomendadas y riesgos de regresión: Promesas controladas A/B resueltas B antes de A con misma key, verificar progreso y cola más recientes; incluir unmount y cambio de IDs. Riesgo: perder último evento al coalescer.
- Iteración: 4, bloque 4. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0043 — Controles segmentados con semántica de radio sin navegación de teclado ni nombre de grupo
- Categoría: interfaz / accesibilidad. Gravedad: P3. Estado: confirmado por análisis estático. Confianza: alta.
- Archivos/símbolos: src/components/ui/Controls.tsx:51–75 (Segmented),79–88 (Field); src/components/settings/SettingsView.tsx:180–211,912–939,954–972; src/components/settings/UsageDashboard.tsx:71; src/components/settings/AgentCapabilities.tsx:74.
- Causa: botones role=radio tienen aria-checked pero no gestión de flechas ni tabIndex itinerante; radiogroup recibe label opcional que los consumidores citados omiten. Field muestra texto en div sin asociación accesible. El trapTab de Ajustes recorre todos los botones; no compensa navegación de radio.
- Reproducción propuesta: abrir Apariencia, navegar hasta Idioma con Tab, pulsar flecha derecha; no cambia selección ni foco al radio siguiente. Tab recorre cada opción. Inspeccionar nombre accesible del grupo (ausente). Esperado: nombre de grupo y patrón de teclado de radio, con flechas para selección y un punto de entrada Tab. Actual: es posible seleccionar con Tab y Enter/Espacio, pero no con interacción propia del rol.
- Impacto: navegación más costosa y contexto insuficiente para tecnologías de asistencia; no impide toda interacción por teclado.
- Evidencia: componente y consumidores citados; sin WebView2 ni lector de pantalla ejecutados.
- Recomendación Etapa B: implementar patrón radio accesible o primitiva equivalente, asociar nombre de grupo a Field; conservar estilo y foco visible.
- Riesgos: cambios involuntarios de preferencia al mover foco, conflicto con trapTab y atajos; comprobar opciones deshabilitadas y traducciones.
- Pruebas recomendadas: recorrido de teclado, árbol accesible de Idioma/Densidad/Escala/Mascotas/Intensidad y consumidores restantes; validar flechas, Tab/Shift+Tab y retorno de foco.
- Iteración: 4, bloque 5. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0044 — El empaquetado conserva directorios de preparación completos tras éxito o fallo
- Categoría: distribución / gestión de recursos. Gravedad: P3. Estado: confirmado por análisis estático. Confianza: alta.
- Archivos/símbolos: scripts/release/build-windows.mjs:5,40–65,75–115,149–156; package.json:9; .github/workflows/release.yml:39–48; .github/workflows/ci.yml:48–67.
- Causa: mkdtempSync crea un directorio único bajo output/release-stage- en cada ejecución. Allí quedan avisos, DLL, overlay, ejecutable portátil, recursos, ZIP y paquetes; cpSync copia el resultado a distribución sin retirar staging. No hay finally ni cleanup, tampoco al lanzar excepciones. Búsqueda de release-stage- en scripts, src y workflows solo encuentra su creación. Los runners efímeros pueden eliminar el workspace al terminar; no hay garantía equivalente para ejecución local.
- Reproducción propuesta: dos ejecuciones locales autorizadas del empaquetado en futuro QA, o fallo tras generar ZIP. Esperado: conservar artefactos finales y retirar staging propio o retenerlo explícitamente con política. Actual: cada intento acumula directorio distinto, incluidos duplicados de paquetes y posibles resultados parciales. No se ejecutó build ni se midió tamaño real.
- Impacto: consumo acumulativo de disco local, posible fallo posterior por espacio insuficiente; no se acredita exposición de secretos (overlay no contiene clave privada).
- Evidencia: recorrido estático de creación, escritura y copia, búsqueda de consumidores/limpieza; no se eliminaron archivos.
- Recomendación Etapa B: finally con limpieza limitada al staging creado por esa ejecución, opción explícita de conservar diagnóstico ante fallo; publicación local atómica si procede.
- Riesgos: retirar datos necesarios para empaquetar antes de copiar, borrar staging ajeno, perder diagnóstico de fallo. Pruebas: éxito, excepción en cada fase, dos ejecuciones y staging ajeno intacto; usar fixtures pequeños sin build real.
- Iteración: 4, bloque 6. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0045 — La salida del servidor Live Preview deja de actualizarse al saturar el búfer circular
- Categoría: Live Preview / actualización de interfaz. Gravedad: P3. Estado: confirmado por análisis estático y comprobación JS aislada del mecanismo. Confianza: alta.
- Archivos/símbolos: src-tauri/src/live_preview/server.rs:16,132,177–201 (MAX_LINES, pump, view); src-tauri/src/live_preview/mod.rs:285–305 (changed, summary); src/components/livepreview/previewEvents.ts:13–16; src/state/livePreview.ts:101–103; src/components/livepreview/PreviewTools.tsx:170–188,230; src/lib/livePreview.ts:14 (LpServerBrief).
- Causa: MAX_LINES=300; al alcanzar el límite se elimina la primera línea y se añade otra, conservando longitud. El backend emite cambios, pero summary comunica lineCount=s.lines.len(). El efecto que consulta server(space) depende únicamente de space, lineCount y running. El autoscroll depende de view.lines.length.
- Condiciones y reproducción propuesta: mantener abierto el panel de salida de un servidor gestionado que sigue ejecutándose, producir al menos 301 líneas separadas en el tiempo para que la UI llegue a mostrar 300, y continuar emitiendo. Sin cambio de espacio ni running, las líneas nuevas no causan otra consulta. Reabrir panel o terminar servidor sí refresca; el backend no deja de registrar.
- Esperado: mostrar las últimas líneas y actualizar desplazamiento al cambiar contenido aunque longitud sea constante. Actual: salida visible obsoleta durante ejecución prolongada, incluidos posibles errores posteriores; no implica pérdida adicional del registro backend más allá de su política circular.
- Impacto: diagnóstico incompleto, información de consola desactualizada hasta otra dependencia o remontaje.
- Evidencia: análisis de productores/consumidores y modelo JS aislado ejecutado con Node: array de 300 elementos, shift/push, assert longitud igual y contenido diferente, último visible 299 frente a último actual 300. No ejecuta React, IPC ni WebView2; no es reproducción integral.
- Recomendación Etapa B: contador monotónico de revisión de salida o secuencia por servidor, incrementar al añadir línea y cambiar generación al reiniciar; consultar y desplazar según revisión, mantener coalescencia y protección contra respuestas obsoletas.
- Riesgos: consultas excesivas, desplazamiento involuntario, contaminación entre generaciones o espacios. Pruebas: 299/300/301 líneas, reinicio con misma longitud, parada, cambio rápido de espacio, error tardío, desmontaje; validar frecuencia de consultas y scroll en QA aislada.
- Iteración: 4, bloque 7. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0046 — Confirmaciones concurrentes de inicio de servidor sustituyen una solicitud sin resolverla
- Categoría: interfaz compartida / concurrencia Live Preview. Gravedad: P3. Estado: confirmado por código y comprobación determinista aislada del mecanismo. Confianza: alta en el defecto, no medida su frecuencia.
- Archivos/símbolos: src/components/livepreview/PreviewTools.tsx:192–219 (ServerPane/start); src/lib/livePreview.ts:69 (portOpen); src-tauri/src/live_preview/mod.rs:1078 (live_preview_port_open); src/components/ui/Dialog.tsx:22–46 (useDialog, confirmDialog, DialogHost),51–73,81–92; App.tsx:150.
- Causa: start guarda comando y espera portOpen si config.url existe, sin guard de solicitud pendiente ni deshabilitar Iniciar durante la espera. Dos envíos admitidos antes de que aparezca el primer modal llegan después a confirmDialog. useDialog.set sustituye req y pierde la función resolve anterior; solo la solicitud actual se resuelve al cerrar o confirmar. La modalidad y los atajos bloqueados no impiden que una segunda continuación asíncrona ya iniciada ejecute set.
- Condiciones/reproducción propuesta: Live Preview con URL configurada y servidor no iniciado, lanzar dos envíos del formulario antes de que retorne la comprobación de puerto; retrasar ambas respuestas en QA aislada; resolver A, mostrar diálogo, resolver B antes de responder a A; cancelar B. Esperado: impedir duplicado o serializar/cancelar explícitamente ambas solicitudes. Actual: A queda pendiente, B sustituye el diálogo y solo B se resuelve. No hay prueba de ejecución doble del servidor ni pérdida de datos por este recorrido; el flujo A no tiene busy propio que quede bloqueado.
- Impacto: acción de inicio original queda sin resolución; confirmación visible puede cambiar sin decisión del usuario, incluida la información de comando/puerto si difiere. Estado de edición de prompt compartido al reemplazar req es riesgo adicional, no reproducción acreditada. No se extrapola a bloqueo de busy en BackupCard ni confirming en BackgroundSettings sin recorrido concreto.
- Evidencia: contraste de consumidores, modalidad, ausencia de guard y gestor; Node en ejecución anterior, promesas A/B de puerto controladas manualmente, ambas admitidas antes de modal, A resuelta primero, B después, assert req.id B, cancelación B y done=['B']; salida exit 0. Modelo aislado de mecanismo, no componente React ni IPC real, sin WebView2.
- Recomendación Etapa B: guard síncrono de preparación/inicio por espacio, cancelación al desmontar cuando proceda, gestor con cola o reemplazo que resuelva explícitamente solicitud anterior, identidad por petición y estado inicial de prompt reiniciado. No cambiar diseño.
- Riesgos: confirmar comando distinto, abrir diálogos superpuestos, perder restauración de foco, bloquear flujo al cancelar. Pruebas: doble envío antes de puerto, respuestas invertidas, Escape/cancelación, cambio de espacio, desmontaje, confirmaciones cruzadas y liberación de busy/confirming; fixture aislado con latencias controladas.
- Iteración: 4, bloque 9. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


- Ampliación 0047 (iteración 7, bloque 44): notification-tap.mjs:18–32,34–50,56–69 conecta CDP fijo y ejecuta bootstrap sin acreditar identidad/perfil/almacenamiento/cuentas; enviar invoca aviso y escribe evidencia. No ejecutar. Mismo mecanismo de aislamiento, sin nuevo ID. El check manual compara ui.lastConversationId y conteo instantáneo de runs, no prueba evento de tap ni ausencia de turnos ya terminados.


### DUO-AUD-0048 — El visor conserva contenido obsoleto si una modificación mantiene tamaño y fecha
- Categoría: Workbench / invalidación de caché. Gravedad: P3 (vista de solo lectura, refresco manual disponible). Estado: confirmado por código. Confianza: alta en condición especificada, frecuencia no medida.
- Archivos/símbolos: src/components/panel/RightPanel.tsx:273–306 (FileView/read),328 (RefreshButton); src/lib/ipc.ts:144–145 (workspaceRead); src-tauri/src/commands.rs:411–413 (workspace_read); src-tauri/src/workspace.rs:160–185 (read_if_changed),502–510 (tests).
- Causa: revision deriva exclusivamente de longitud y modified en nanosegundos. Si previous coincide, retorna None antes de leer bytes. FileView solo actualiza state/revision con documento no nulo; polling visible cada 2500 ms reenvía revision anterior. No hay expiración ni comprobación periódica de contenido independiente. La representación en nanosegundos no aporta identidad ni garantiza granularidad física.
- Condiciones y reproducción propuesta: abrir archivo de texto dentro de fixture autorizado, reemplazar su contenido por otro de exactamente igual tamaño, conservar explícitamente su fecha de modificación, mantener abierto el visor. Esperado: actualizar vista tras modificación externa. Actual: cada polling retorna None y mantiene texto antiguo indefinidamente mientras persista esa combinación de metadatos. Puede ocurrir con sustitución/restauración que preserve timestamps; no se afirma frecuencia en ediciones ordinarias. Cambio de tamaño/fecha, remontaje o refresco manual efectivo invalidan; refresco manual durante busy se ignora y requiere repetir.
- Impacto: usuario puede revisar/copiar código desactualizado o interpretar incorrectamente cambios, sin modificar ni perder el archivo real. No es fuga de rutas ni error de validación Windows.
- Evidencias: comparación exacta en Rust y retorno previo a lectura; consumidor IPC Option<Document>; polling y guard busy/alive en React; pruebas existentes no cubren contenidos distintos con metadatos iguales. No se ejecutó prueba filesystem ni WebView2; confirmación estática condicional y determinista.
- Recomendación Etapa B: invalidación robusta (identidad de archivo y comprobación de contenido periódica/acotada; no confiar únicamente en timestamps); permitir refresco manual pendiente mientras busy. Preservar límites de lectura, aislamiento de rutas y eficiencia IPC.
- Riesgos de regresión: I/O excesivo, respuestas tardías, archivos grandes y binarios, cambio de espacio. Pruebas: fixture con dos contenidos de igual longitud y timestamp fijado, reemplazo de archivo, polling y refresco manual, error y recuperación, cambio de path durante lectura, medir transferencia y latencia.
- Iteración 4, bloque 17; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.


### DUO-AUD-0049 — El menú de proyectos puede dejar acciones fuera de la ventana sin scroll
- Categoría: Graphite Glass / adaptación y accesibilidad. Gravedad: P3 (navegación parcialmente inaccesible en ventana pequeña con muchas entradas; existen rutas alternativas). Estado: confirmado estáticamente. Confianza: alta para desbordamiento geométrico, sin reproducción visual.
- Archivos/símbolos: src/components/shell/TitleBar.tsx:52–58,124–193 (spaces/recent/projects); src/components/ui/Popover.tsx:39–60,140–185 (compute, portal, teclado); src/styles/controls.css:6–11,78–101; globals.css:30–38; graphite.css:122; src-tauri/tauri.conf.json:20–21.
- Causa: proyectos y espacios se renderizan completos; cada MenuItem mide al menos 32 px. Solo recientes tienen máximo 8. Popover limita ancho y ajusta top a >=8, pero no altura ni overflow-y; body tiene overflow hidden. Con 20 proyectos, solo filas de proyectos suman al menos 640 px, mayor que viewport mínimo de 520 px incluso sin otras filas. Añadir y gestionar se renderizan al final.
- Reproducción propuesta: fixture de 20 proyectos, ventana de 760×520, abrir cápsula, intentar llegar a últimos proyectos y Gestionar proyectos con puntero/rueda y teclado. Esperado: scroll accesible y foco visible dentro del viewport. Actual derivado: superficie excede viewport, opciones inferiores no alcanzables por puntero mediante scroll propio; End puede enfocar opción sin asegurar visibilidad. No se acredita comportamiento exacto de scroll programático del motor.
- Impacto: acceso incompleto en ventana estrecha/baja, mayor dificultad con traducciones y worktrees numerosos. Evidencia: cálculo de cota inferior y estilos productivos, no captura ni medición visual.
- Etapa B: limitar altura al espacio útil, permitir overflow-y y mantener posición/foco de selección; conservar portal, animaciones y movimiento reducido. Riesgos: popovers con inputs, modal nativo, foco y reposicionamiento. Pruebas: 0/20/100 proyectos, múltiples worktrees, texto largo, ES/EN, teclado/puntero, resize y movimiento reducido.
- Iteración 4, bloque 20; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0050 — Las WebViews desacopladas permiten superar el máximo documentado de tres
- Categoría: Live Preview / recursos. Gravedad: P3 (consumo potencial de vistas adicionales, provocado por acciones explícitas; sin medición). Estado: confirmado por código. Confianza: alta.
- Archivos/símbolos: src-tauri/src/live_preview/mod.rs:31,555–585 (MAX_ALIVE/create),667–725 (insert/destroy/ensure/close_all),743–762 (open),813–821 (close),1090–1179 (detach/attach); docs/live-preview.md:33.
- Causa: excess se calcula sobre todas las vistas, pero candidatos excluyen detached; take(excess) no exige cantidad suficiente y create continúa. Detach crea ventana y barra adicionales; attach vuelve a integrar y oculta sin limitar número. Si tres espacios tienen vista desacoplada, abrir un cuarto produce cuatro entradas; desacoplar el cuarto permite repetir. Documentación dice máximo de tres vivas. La exclusión preserva ventanas de usuario y es deliberada, la contradicción es ausencia de otro techo o política explícita.
- Reproducción propuesta: cuatro espacios fixture, abrir y desacoplar tres, abrir cuarto, verificar mapa/ventanas; cerrar o volver a integrar. Esperado: límite efectivo o excepción documentada y política de recursos. Actual: se supera el máximo; cierre explícito y close_all sí destruyen registros/vistas. No se atribuye fuga permanente ni cantidad de RAM.
- Evidencia: recorrido create/ensure/detach/attach/destroy estático; no WebView2. Etapa B: definir política de límite y experiencia al alcanzar máximo, sin expulsar ventanas visibles sin consentimiento; revisar barra auxiliar y errores de cierre. Riesgos: pérdida de navegación/estado al expulsar, carrera attach/detach, cambio de espacio. Pruebas: 3/4 vistas, todas desacopladas, reintegración, cierre, fallos de creación, métricas de recursos en QA.
- Iteración 4, bloque 20; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0053 — Textos propios de la interfaz permanecen en español con el idioma inglés

- Gravedad: P3. Categoría: internacionalización/accesibilidad. Estado: confirmado por análisis estático; batería de catálogo ejecutada. Confianza: alta.
- Evidencia: ProjectsView.tsx:90,110 (Conversaciones, borrador guardado); VisualViewer.tsx:84–86,96 (ajustes de vista/escala); ExpandedVisual.tsx:24 (nombre de diálogo); WidgetViewer.tsx:30; WidgetData.tsx:53,62–63,98 (nombre accesible de fila, recuentos y encabezados); Distribution.tsx:303, UpdateScreen.tsx:165, WorkspaceViews.tsx:68,115,120 y diff.ts:18 aportan otros ejemplos de textos propios literales. No llaman a tr(); no son contenido de usuario. i18n/index.ts:39–74 y App.tsx:34–36 permiten cambio de idioma; i18n.test.ts:6–42 verifica claves literales tr(), no JSX/textos dinámicos sin traducir.
- Escenario: seleccionar inglés, abrir proyectos con borrador, diagrama ampliado y widget de tabla. Los textos señalados siguen en español incluso tras render. Resultado esperado: etiquetas propias y accesibles coherentes con el idioma seleccionado.
- Impacto: mezcla de idiomas y locución de controles en idioma incorrecto. No afecta datos ni ejecución. 9/9 tests de i18n pasan; esa batería no detecta la omisión. No se afirma reproducción visual.
- Sugerencia para futura etapa B: incorporar claves parametrizadas y plurales cuando corresponda; ampliar comprobaciones a JSX/aria y cambiar idioma con paneles abiertos. No traducir mensajes, datos ni código del usuario.
- Ampliación bloque 49–50: BackgroundControls.tsx:69,130,135 (grados, Imagen, Sustituir/Elegir imagen); ErrorBoundary.tsx:49 (No se pudo mostrar); widgetText.ts:4–5 (Cálculo no disponible, Sí/No). Misma causa y gravedad; sin ID adicional.

### DUO-AUD-0054 — El parser de diff confunde contenido añadido/eliminado con cabeceras

- Gravedad: P3. Categoría: Workbench/diffs. Estado: confirmado por análisis y ejecución aislada de código real. Confianza: alta.
- Evidencia: src/lib/diff.ts:75–98 comprueba startsWith('+++') y startsWith('---') antes de las ramas de añadido/eliminado y sin estado de hunk; diffStats:101–109 y firstChangedLine:111–115 heredan la clasificación. TimelineItems.tsx:35–37 y RightPanel.tsx:353–391 usan el parser; Messages.tsx:117–118, DiffParts.tsx:42,63–65 y TurnInsights.tsx:109 muestran estadísticas.
- Reproducción aislada: parche con cabeceras normales, hunk @@ -1,2 +1,2 @@, líneas ---old, +++new y contexto unchanged. Las primeras dos son líneas de contenido que empiezan por dos signos. Código real transpilado en memoria con TypeScript y ejecutado mediante Node/vm: ambas quedan como meta, estadísticas 0/0 en lugar de 1/1, contexto marcado 1/1 en lugar de 2/2, primera línea modificada null en lugar de 1. Cuatro aserciones del comportamiento erróneo correctas. La suite diff.test.ts pasa sus 4 tests.
- Impacto: resumen de cambios incorrecto, colores/signos y numeración de revisión engañosos, salto al archivo sin línea modificada o a una línea incorrecta. No modifica el parche original, Git ni archivos del usuario. Puede afectar contenido legítimo de texto, Markdown u operadores de código.
- Sugerencia futura: parser con estado y consumo de conteos de hunk, distinguir cabeceras fuera del hunk, tratar metadatos especiales y final de parche; añadir casos con líneas +++, ---, múltiples hunks/archivos, archivos nuevos y diffs truncados. No aplicar cambios durante A.

### DUO-AUD-0057 — Importar más de 50 sesiones omite las restantes sin resultado

- Categoría: importación / límites y operaciones parciales. Gravedad P3 (operación recuperable, no elimina fuentes). Estado confirmado por código; confianza alta.
- Archivos/símbolos: SessionDialogs.tsx:211,225–231,259–275,284–285,315–320,346; importer.rs:25,137–171 (import_sessions); db/sessions.rs:338–390.
- Causa: UI acumula páginas y Set de selección sin techo; envía todos los IDs y muestra el número seleccionado. Backend itera sessions.iter().take(50) sin registrar excedentes; created/failed solo incluyen procesadas. Si hay éxitos cierra diálogo y pierde selección del resto.
- Reproducción propuesta: 3 páginas ficticias de 20, seleccionar 51 o 60 e importar con reconstrucción. Esperado: límite anunciado o resultado por cada ID y selección residual. Actual derivado: máximo 50 procesados; restantes ausentes de ambos arrays, toast de éxitos no explica omisión.
- Impacto: usuario cree haber solicitado lote completo; sesiones faltantes, repetir selección. No pérdida de fuente. Evidencia estática de productores/consumidores; no se importó sesión ni ejecutó proveedor.
- Etapa B: límite coherente frontend/backend, error explícito por excedente o paginación controlada y resumen por ID. Riesgos: operaciones masivas, duplicados al reintentar, selección residual y compatibilidad IPC. Pruebas: 0, 49, 50, 51, 60, fallos parciales y reintento.
- Iteración 5, bloque 23; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0058 — Enlaces exportados a adjuntos con porcentajes literales apuntan a otro nombre

- Categoría: exportación / codificación de rutas. Gravedad P3 (copia existe, enlace erróneo). Estado confirmado por código y comprobación aislada de resolución de URL; confianza alta.
- Archivos/símbolos: src-tauri/src/export.rs:33–53 (file_stem),166–168 (markdown_with),282–288 (html_document),354–377 (copy_attachments),608–627 (test).
- Causa: nombres de archivo conservan %, legal en Windows; href HTML sustituye # y ?, Markdown solo >. No se codifican los segmentos de ruta como URL; secuencias válidas %xx se interpretan en navegador. escape HTML no equivale a escape URL. Markdown además no codifica #.
- Reproducción aislada: nombre ficticio a%20b.txt, ruta QA - adjuntos/a%20b.txt. Node verificó expresiones del código fuente y aplicó transformación HTML, URL file:///C:/fixture/report.html y fileURLToPath: resuelve a a b.txt, no al nombre copiado. Exit 0, sesión 47425. No se escribieron ni abrieron archivos, no se ejecutó HTML nativo. Esperado: enlace al nombre literal; actual: ruta distinta; si existe otro archivo homónimo decodificado puede abrirse ese.
- Impacto: exportación compartida con enlaces rotos o destino equivocado; no sobrescribe ni elimina el adjunto. Distinto de 0015.
- Etapa B: codificar cada segmento UTF-8 como URL preservando separadores, escape HTML/Markdown posterior; conservar ruta física y JSON como datos. Riesgos: doble codificación, Unicode, espacios, rutas relativas, compatibilidad con visores. Pruebas: %, %20, %23, #, &, Unicode, espacios, paréntesis y ruta de carpeta; validar destino real en fixture y enlace Markdown.
- Iteración 5, bloque 23; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0059 — Estado de autenticación atrasado puede etiquetar la cuenta recién seleccionada

- Categoría: cuentas / interfaz / concurrencia. Gravedad: P3: información de conexión, correo y plan incorrecta temporalmente; no cambia por sí sola cuenta efectiva ni credenciales. Estado: confirmado por análisis del código y contraste aislado de la función real (bloque 25). Confianza alta para ausencia de correlación; intercalación integral no ejecutada.
- Archivos/símbolos: src/components/settings/SettingsView.tsx:624–649 (AccountCard, load, choose),688–697 (acciones y selector),724–742 (AccountStatus); src-tauri/src/commands.rs:216–231; agents/codex.rs:1078–1082; agents/claude.rs:1182–1199. 
- Causa técnica: load resetea status y después publica cualquier respuesta/error; useEffect vuelve a llamar al cambiar active, y Comprobar permite nuevas llamadas sin exclusión ni generación. El resultado no contiene correlación con el selector. Aunque ambas selecciones se persistan correctamente, la respuesta A puede completar después de B; el componente sigue montado para el mismo agente.
- Condiciones de reproducción: fixture de cuentas A/B con status distintos, retrasar respuesta de A, cambiar a B, resolver B y después A, o devolver error tardío de A. No usar cuentas reales. Esperado: mostrar únicamente resultado de B o estado de carga/error correspondiente. Actual: A sobrescribe B, AccountStatus presenta correo/plan/conexión de A junto a opción B marcada.
- Impacto: diagnóstico engañoso y posibles decisiones de login basadas en estado ajeno. Distinto de 0007: ocurre incluso con persistencia y destino de IPC correctos. No se acredita una fuga externa.
- Evidencia: recorrido estático productor-consumidor, ausencia de guard/cancelación y render directo. Bloque 25, sesión 85130: función load extraída literalmente del componente y ejecutada con api.agentAccount ficticio y setStatus simulado; 2/2 aserciones, B publicada y después A la sustituye. No monta React/Tauri ni consulta cuentas.
- Etapa B: correlacionar respuesta y error por agente/ID y generación de solicitud, descartar resultados anteriores al cambiar selección; identidad explícita en IPC según 0007. Riesgos: spinner permanente, ocultar error vigente, consulta de cuenta predeterminada, remontaje. Pruebas: A/B invertidas, error tardío, doble Comprobar, cambio rápido A/B/A, eliminación de perfil, navegación y cierre de Ajustes.
- Iteración 5, bloque 24; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0060 — Un fallo al limpiar la captura bloquea indefinidamente el reintento de un reporte rechazado

- Categoría: distribución/reportes / operaciones parciales y recuperación. Gravedad: P3; reporte no confirmado, texto local recuperable, no pérdida de proyectos ni transmisión ajena. Estado: confirmado por código y comprobación aislada del Worker real. Confianza alta en mecanismo.
- Archivos/símbolos: services/bug-reports/worker.ts:116–137 (claim, releaseClaim),140–161 (upstream, 4xx),164–170 (catch); schema.sql:1–12; src-tauri/src/distribution.rs:89–95; src/components/distribution/ReportDialog.tsx:94–105,115–149; src/lib/report.test.ts:94–117; docs/distribution.md:27.
- Causa técnica: después de reservar UUID y guardar captura, si GitHub devuelve 4xx se intenta liberar la reserva. releaseClaim primero espera captures.delete(key); si falla, nunca ejecuta DELETE FROM reports. Catch devuelve 502. La fila queda issue_number NULL sin distinguir rechazo inequívoco de resultado ambiguo; reintento con mismo ID retorna 409 sin intentar limpieza ni consultar upstream, incluso si almacenamiento ya funciona.
- Condiciones de reproducción: reporte sintético con JPEG, D1 ficticio, GitHub devuelve 422, eliminación de captura falla una vez; recuperar almacenamiento y reenviar mismo UUID. Esperado: fallo recuperable y eventual reintento seguro, sin duplicar Issue ni perder asociación de captura; o informar que requiere conciliación explícita. Actual: 502 seguido de 409 indefinido por reserva, UI sugiere reintentar más tarde.
- Impacto: usuario puede reintentar sin progreso y operador debe intervenir aunque el rechazo haya sido inequívoco; posible captura huérfana según resultado de storage, no se demuestra que se haya creado Issue ni que exista exposición de captura. Se distingue del caso deliberado de resultado ambiguo y conciliación manual.
- Evidencia: Node/TypeScript transpileModule en memoria de worker.ts y report.ts; fetch stub 422, D1/R2 y rate limit simulados, sin red real; 6/6 aserciones (502, null, 409, 409, upstream 1, delete 1), sesión 59317 exit 0. No ejecuta Cloudflare ni GitHub, ni interfaz.
- Etapa B: representar estados explícitos de rechazo inequívoco, incertidumbre y limpieza pendiente, permitir reintento seguro/reconciliación de limpieza sin perder idempotencia; evitar liberar reserva cuando realmente pudo crearse Issue. Riesgos: duplicados, eliminación de captura válida, pérdida de recibo o reserva y carrera de dos reintentos. Pruebas: 4xx+fallo delete R2/D1, fallo DELETE D1, 5xx/timeout ambiguo, recibo previo, concurrencia con reconciliación y recuperación tras reinicio.
- Iteración 5, bloque 25; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0061 — Las estadísticas diarias asignan turnos históricos al día incorrecto al cambiar el horario
- Categoría: estadísticas/fechas. Gravedad: P3; distribución temporal incorrecta, no altera el historial ni los tokens almacenados. Estado: confirmado por análisis de código y contraste aislado. Confianza alta para el mecanismo, sin ejecución integral.
- Archivos: src/lib/stats.ts:89–101,128–165,187–189; src/lib/ipc.ts:108–109; src-tauri/src/commands.rs:259–260; src-tauri/src/db/insights.rs:201–223; src/components/settings/UsageDashboard.tsx:49,58,183,196; src/lib/stats.test.ts:14–37.
- Causa: timelineQuery envía un único offset (el de now), incluso para días históricos con otro desplazamiento UTC. SQL agrega primero por dicho offset; buildSeries intenta realinear las filas sumando dos horas y redondeando a fecha local. No es posible recuperar el día de cada ejecución a partir de un bucket que ya mezcla fechas. El límite since comparte el offset fijo y puede cortar una hora del día inicial o incluir una hora previa, según transición.
- Reproducción segura: zona Europe/Madrid ficticia para Node; now 30/03/2026 12:00 CEST (UTC+2), ejecución 28/03/2026 23:30 CET (UTC+1), periodo 7d. Fórmula SQL agrupada con offset actual genera bucket 28/03 23:00 CET; buildSeries asigna el recuento al 29/03 00:00 CET. Esperado: turno del día 28, real: día 29, total 1. No depende de conversaciones ni perfiles reales.
- Evidencia: transpilación en memoria de stats.ts real, fórmula SQL comprobada literalmente y evaluada en Node con entrada positiva, 6/6 aserciones, sesión 13679 exit 0. Se aislaron la consulta temporal y el agrupamiento frontend, no la ejecución SQLite ni la UI. La batería existente no cubre la transición. El alcance incluye los periodos diarios y la agregación semanal/mensual derivada; no se afirma que todos los buckets de otros periodos estén errados.
- Etapa B: calcular límites de cada fecha local con su offset efectivo y agregarlos en SQL, o agrupar eventos con zona/intervalos explícitos antes de sumar; evitar compensación fija posterior. Añadir fixtures para cambio de primavera y otoño, medianoche, límites de 7d/30d y semanas/meses, conservando totales y ausencia de datos. Mantener horas repetidas diferenciables y zona local explícita.
- Iteración 5, bloque 26; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0062 — El parser de estado Git deforma nombres renombrados y en conflicto

- Categoría: proyectos/worktrees. Gravedad P3; confirmado por código, confianza alta; contraste aislado de mecanismo y consumidor.
- Archivos/símbolos: src-tauri/src/worktrees.rs:392–423 (status), 587–592 (integration); src-tauri/src/commands.rs:575–580; src/lib/ipc.ts:83; src/components/worktrees/worktreeActions.ts:38–54,61–75; src/components/sidebar/Sidebar.tsx:512,536–537.
- Causa: porcelain v2 -z distingue registros tipo 1 y 2; el segundo lleva score y pathname previo en un segundo campo NUL. El bucle usa splitn(9) para ambos y no consume el pathname anterior. Para u usa rsplit, perdiendo el prefijo del nombre con espacios.
- Reproducción condicional: renombrar un archivo cuya ruta previa sea "u origen.txt" a "nueva ruta.txt" (nombres válidos en Windows), o resolver un conflicto en "conflicto con espacios.txt". Esperado: ruta nueva sin score, ruta conflictiva completa y un único cambio por registro. Actual: "R100 nueva ruta.txt", ruta previa interpretada como conflicto independiente, "espacios.txt" para el conflicto.
- Impacto: resumen de cambios/contadores erróneo; integrationPrompt incorpora esas rutas directamente al borrador que revisa el usuario. No envía automáticamente ni prueba pérdida de archivos. RemovalCheck sigue bloqueando cambios y Git remove no usa force.
- Evidencia: sesión 37052, exit 0, seis aserciones: expresiones Rust verificadas en fuente, modelo del parsing con entradas ficticias y ejecución real de integrationPrompt transpilada en memoria; no ejecuta Git/Rust/IPC. Primera prueba 20106 utilizó un nombre previo con '?' no válido en Windows; se sustituyó por el caso anterior y no se cuenta por separado.
- Etapa B: parser según gramática de cada tipo, consumir ruta previa de 2, tratar u por número de campos y conservar espacios. Riesgos: rutas válidas con espacios, UTF-8, índices, límite de archivos. Pruebas: tipos 1/2/u, score, nombres que comienzan por u/1/2, nombres Unicode, contadores, resumen y Git fixture aislado. Iteración 5, bloque 27; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0063 — El límite de salida del wrapper Git puede bloquear una consulta hasta su timeout

- Categoría: proyectos/worktrees. Gravedad P3; confirmado por análisis estructural, confianza alta; sin ejecución dinámica de procesos.
- Archivos/símbolos: src-tauri/src/worktrees.rs:16,24–31,42–75 (git, git_ok), 397,508,600; src-tauri/src/commands.rs:512–516,530–536,575–580; src/state/store.ts:734–740; src/components/worktrees/WorktreeDialogs.tsx:302–304,345–347.
- Causa: Take limita stdout a 4 MiB y stderr a 64 KiB. Tras alcanzar el límite read_to_end termina, pero los handles siguen vivos mientras se espera child.wait(); no se drena el resto ni se cancela inmediatamente. Los errores de lectura se ignoran. Si el hijo produce más bytes que el buffer restante del pipe, su escritura bloquea mientras el padre espera su salida.
- Reproducción condicional: repositorio con salida status/ignored suficientemente grande, o Git que escribe diagnóstico superior al límite y capacidad del pipe. Esperado: límite explícito, terminación controlada o drenaje, sin interpretar datos truncados como completos. Actual: espera hasta QUICK=15 s y error de timeout; si el hijo termina dentro del buffer residual, puede devolver éxito con prefijo truncado. No se cuantifica frecuencia ni se demuestra pérdida de datos.
- Impacto: bloqueo temporal de estado, preflight de eliminación e integración; consumidores pueden conservar estado anterior. El timeout y kill_on_drop sí existen, no se afirma proceso infinito ni ausencia de protección. Wrapper workspace.rs usa otra estrategia de límite, no extrapolable a este módulo.
- Evidencia: flujo de posesión de handles, join y wait en fuente; comparación con workspace.rs descrita previamente. No se ha provocado salida masiva ni iniciado procesos Git ficticios.
- Etapa B: cancelar y recolectar hijo al superar límites o drenar con presupuesto, propagar error de lectura, diferenciar salida truncada y completa. Riesgos: stderr de errores reales, cancelación, recursos y tiempo de comandos mutantes. Pruebas: ambos pipes sobre límite, error de lectura, timeout, salida exacta y error explícito; fixture seguro y sin repositorios personales. Iteración 5, bloque 27; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0064 — El tamaño del worktree puede mostrarse como completo tras omitir archivos inaccesibles

- Categoría: proyectos/worktrees. Gravedad P3; confirmado por código, confianza alta; sin reproducción integral.
- Archivos/símbolos: src-tauri/src/worktrees.rs:425–450 (disk_usage), src-tauri/src/commands.rs:518–523; src/lib/ipc.ts:78; src/components/worktrees/WorktreeDialogs.tsx:297–307,328–330.
- Causa: read_dir fallido continúa sin marcar partial, entries.flatten descarta errores y metadata fallida también continúa; partial solo indica presupuesto temporal superado. Una carpeta raíz ausente durante consulta puede devolver (0,false).
- Reproducción condicional: calcular espacio con subcarpeta no legible o entrada eliminada durante recorrido; o mover raíz después de abrir información. Esperado: aviso de cálculo incompleto o error. Actual: total inferior, etiqueta sin "(parcial)", eventualmente 0 B si no se leyó la raíz.
- Impacto: estimación engañosa; no interviene en borrado ni en el cálculo de espacio libre de creación. No se afirma que la medición represente bytes físicos asignados. Se preserva la protección Windows que evita directorios marcados como reparse point; presupuesto de 20 s comprobado al sacar directorios de pila, no timeout estricto de cada acceso.
- Evidencia: lectura completa del recorrido Rust → IPC → InfoDialog y test worktrees.rs:762–763 que solo comprueba carpeta legible. No se han cambiado ACL, creado junctions ni accedido a carpetas reales.
- Etapa B: distinguir incompleto por errores y por presupuesto, tratar raíz ausente explícitamente, definir política de enlaces y sumar con límites. Riesgos: permisos transitorios, archivos movidos, directorios enormes. Pruebas: raíz ausente, entradas desaparecidas, error de lectura simulado y reparse points aislados; UI informa parcial. Iteración 5, bloque 27; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0067 — Informe de capacidades antiguo puede contaminar una entrada de catálogo más nueva
- Categoría: capacidades. Gravedad P3 (información/capacidades desactualizadas marcadas vigentes, sin evidencia de ejecución con modelo incorrecto). Estado confirmado por análisis de concurrencia, confianza alta.
- Archivos/símbolos: src-tauri/src/agents/capabilities.rs:130–159 entry_for/catalog,174–219 report; src/state/store.ts:776–815 refreshCatalog/refreshCapabilities,1238–1248 handleRunEvent; src/components/settings/SettingsView.tsx:552–565 AgentModels; src/components/settings/AgentCapabilities.tsx:83–105 AgentReport.
- Causa: el gate de entry_for cubre obtención de entrada pero no construcción asíncrona posterior del informe. A captura generación t1; durante binary_info/codex_report, B refresca mismo fingerprint e instala t2 con report None; A termina y escribe report t1 en t2 sin comparar checked_at. report(false) devuelve informe almacenado si entrada t2 fresca, sin validar generación. En frontend, capabilitiesChanged mientras informe está loading no lo invalida; tokens independientes de catálogo/capacidades no impiden publicar resultado A.
- Condiciones: consulta informe A y actualización catálogo B del mismo agente/fingerprint, B finaliza antes de A, luego lectura no forzada. Esperado: informe congruente con generación fresca o marcado desactualizado y renovable. Actual: se puede devolver informe t1 con stale false aunque el catálogo es t2; no hay garantía de recuperación hasta otra actualización/invalidez.
- Impacto: estado de modelos/capacidades incoherente, interfaz muestra Conectado; no se acredita filtración de otra cuenta, y una diferencia de datos requiere que las respuestas cambien. Distinto de 0059 (respuestas de autenticación de cuentas) y 0024/0025.
- Evidencia: código y modelo aislado de interleaving fuente-comprobado, sesión 20848 exit 0, 9 aserciones; no se ejecutó Rust, Zustand ni proveedor. Commit auditado 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e; iteración 5, bloque 29.
- Etapa B: asociar report con generación exacta y comprobar antes de persistir/devolver; invalidar lectura frontend pendiente ante nueva generación, sin bucles de consulta. Riesgos: bloqueo innecesario durante RPC, TTL, fallback y cambio de cuenta; prueba de dos consultas con barreras y distinto checkedAt, incluyendo evento durante loading, error B y refresh forzado.

### DUO-AUD-0068 — La eliminación de proyectos conserva historiales y estados huérfanos en Zustand
- Categoría: persistencia/ciclo de vida frontend. Gravedad P3; confirmado por código, confianza alta; sin medición de RAM ni reproducción integral.
- Archivos/símbolos: src/state/store.ts:134–149,584–619 (selectConversation),643–665 (deleteProject),754–774 (deleteConversation),887–899 (refreshQueue),1118–1125 (loadInteractions),84–91 (closeConversationWidgets); src-tauri/src/commands.rs:75–79; src-tauri/src/db.rs:586–597,659–669; src/components/chat/ChatView.tsx:33–38; src/components/panel/RightPanel.tsx:36–43,119–122,199–218.
- Causa: deleteProject retira proyectos, conversaciones, worktrees y prefs, pero no messages, interactions ni queues de las conversaciones eliminadas; deleteConversation solo retira messages y prefs. Las consultas de historial/cola/interacciones que terminan después de eliminar pueden volver a insertar entradas sin comprobar existencia. Al borrar el último proyecto, la rama sin siguiente proyecto tampoco limpia activeWorktreeId ni todas las pestañas: closeConversationWidgets elimina solo widgets. El contenido de pestañas de terminal/diff/detalles se conserva localmente aunque desaparezca su proyecto.
- Condiciones: abrir uno o varios chats con historial, eliminar su proyecto tras finalizar ejecuciones; repetir durante la sesión. Variante: borrar último proyecto con worktree o pestaña de terminal abierta. Esperado: retirar referencias a entidades eliminadas, descartar respuestas tardías y dejar selección/panel coherentes. Actual: referencias fuertes en store a los historiales eliminados; pestañas y ámbito anterior pueden permanecer si era el último proyecto. Un chat eliminado individualmente puede repoblar su historial por respuesta tardía.
- Impacto: retención de memoria y estado obsoleto durante la sesión; no se afirma que SQLite conserve filas ni que otro usuario acceda a ellas. Se acredita retención estructural, no degradación medida ni fallo de recolección de basura del motor. Distinto de 0041 (servidor Preview vivo tras eliminar espacio).
- Evidencia: inspección de mutaciones reales y consumidores, incluyendo rutas de éxito/ausencia de siguiente proyecto y guard de token de cola que no verifica entidad. Sin eliminar datos ni montar UI.
- Etapa B: centralizar purga de entidades eliminadas, invalidar lecturas pendientes por identidad/generación, limpiar selección de espacio y panel al borrar último proyecto. Riesgos: eventos de ejecuciones en cierre, sesiones archivadas que sí deben preservarse, cambios de ámbito, borradores y reapertura. Pruebas: eliminar proyecto inactivo con historial hidratado; último proyecto/worktree con pestañas; eliminar conversación con tres lecturas pendientes; comprobar mapas y selección tras resolución tardía. Iteración 6, bloque 30; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0070 — Normalizar preguntas y opciones modifica las claves y respuestas del protocolo

- **Categoría / gravedad / estado:** planes/interacciones · P3 · confirmado estáticamente, condicionado a preguntas aceptadas por el normalizador con espacios extremos, claves largas o etiquetas que colisionen.
- **Confianza:** alta sobre la transformación local y la pérdida de identidad; no se ha acreditado la reacción de una CLI real ante cada entrada.
- **Archivos y símbolos:** `src-tauri/src/agents/interact.rs:54–94,106–163,269–297` (text, claude_questions, codex_questions, build_answers, answer_question); `agents/claude.rs:791–819`; `agents/codex.rs:961–987`; `src/components/chat/Interactions.tsx:213–259`; `src/lib/interactions.ts` (answerComplete); `src/lib/ipc.ts:136`; `src-tauri/src/commands.rs:373–374`; `db/interactions.rs` (transition_interaction).
- **Causa:** text recorta espacios y limita caracteres no solo para presentación, sino para etiquetas, texto usado como clave de Claude e ID de Codex. build_answers usa los valores transformados para construir el mapa nativo. En Claude conserva además las preguntas originales en updatedInput. La deduplicación por etiqueta y Map::insert tampoco distinguen dos claves que convergen tras el recorte.
- **Condiciones y evidencia:** ejemplo ficticio derivado de las ramas existentes, no ejecutado: una pregunta Claude cuyo texto original sea «¿Qué rama? » con etiqueta «Principal » resulta en clave «¿Qué rama?» y valor «Principal», aunque updatedInput.questions conserve los originales; dos preguntas distintas que solo difieren por espacios extremos convergen en una clave, sustituyéndose la primera respuesta. En Codex ocurre lo mismo con IDs que convergen por trim o límite de 200 caracteres. No se presupone que todas las variantes sean emitidas por los proveedores. Los tests de interact.rs:512–570 usan claves/etiquetas normales; planning-webview.mjs:215–247 no prueba preservación literal de identidad.
- **Esperado:** conservar claves y valores nativos íntegros o rechazar explícitamente una entrada ambigua; limitar solo la presentación y asociar cada selección a una identidad inequívoca.
- **Actual / impacto:** el historial puede contener las dos selecciones y marcar answered, mientras el mensaje nativo contiene menos respuestas o valores modificados. Un proveedor podría rechazar o interpretar mal la elección; ese efecto final no se ha reproducido. No constituye por sí solo un fallo de permisos.
- **Etapa B:** separar etiqueta visible de clave/valor nativo y validar unicidad de identificadores antes de abrir la interacción; preservar el enmascaramiento de respuestas secretas.
- **Riesgos de regresión:** compatibilidad de selecciones múltiples y personalizadas, traducciones, historial previo, límites de payload, resolución concurrente y no reactivar preguntas históricas.
- **Pruebas recomendadas:** fixtures de protocolo para espacios extremos, cadenas largas, dos claves/etiquetas que convergen tras normalización; verificar igualdad literal del mensaje serializado con los identificadores originales, rechazo inequívoco de ambigüedad e historial.
- **Iteración / referencia:** 6, bloque 32; v1.0.11 / 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e. Sin contraste dinámico añadido.

### DUO-AUD-0071 — La regresión portable espera una pausa que el contrato vigente prohíbe crear

- **Categoría / gravedad / estado:** QA · P3 · confirmado por contradicción estática entre fixture, aserción y contrato productivo; no se ejecutó el arnés.
- **Confianza:** alta. Afecta la prueba de cancelación directa de Claude con cola vacía, no a una cancelación real incorrecta.
- **Archivos/símbolos:** scripts/qa/execution-queue-webview.mjs:399–422,638–659 (escenario y resultado); src-tauri/src/agents/queue.rs:155–177,222–235 (submit, conversation_free); src-tauri/src/agents/mod.rs:953–1018 (finish); src-tauri/src/db/queue.rs:278–320,486–504 (finish_run y detener_sin_cola_no_deja_una_pausa_vacia); src/components/composer/QueueTray.tsx:60–76; src/state/store.ts:995.
- **Condiciones y causa:** el arnés crea h, despacha PERMISSION-ONE y AFTER-PERMISSION hasta done (399–415). No encola otro encargo antes de enviar directamente HOLD-CLAUDE-CANCEL desde el compositor (417–421). Luego exige pauseReason === 'cancelled' (422). En el recorrido productivo, submit inicia directamente si no hay cola; finish_run no crea pausa cuando no quedan entradas pending/blocked/review. La prueba unitaria 486–504 distingue expresamente cancelación directa sin cola (None) de encargo en cola cancelado (Some cancelled). QueueTray elimina pausas antiguas vacías excepto storage.
- **Esperado:** comprobar cola vacía y ausencia de pausa al cancelar el turno directo; crear un escenario independiente con pendiente real para acreditar el bloqueo de despacho.
- **Actual / impacto:** una implementación correcta incumple la aserción obsoleta y el arnés aborta antes de permisos Codex, configuración congelada, steering y recuperación. No se afirma haber observado el fallo durante esta auditoría; tampoco se atribuye una regresión al producto.
- **Evidencia:** seguimiento de la rama directa y del SQL de finish_run, comparación con aserciones existentes. El fixture de Claude responde al interrupt con resultado (execution-queue-agent.mjs:176–179), pero Studio.finish fuerza cancelled si se solicitó cancelación. No depende del texto de la respuesta. Sin ejecución de arnés ni prueba nueva.
- **Etapa B:** alinear aserción con contrato 1.0.9 vigente, mantener ambos casos y asegurar informes de escenarios ejecutados/omitidos; no cambiar el producto para hacer pasar una expectativa obsoleta.
- **Riesgos / pruebas recomendadas:** evitar ocultar una pausa real con otros encargos, verificar cancelación directa y encolada por separado, observar estado persistido antes/después de hidratación y confirmar que el resto de la suite continúa; solo en perfil QA acreditado.
- **Iteración / commit:** 6, bloque 33; 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e. Sin contraste dinámico añadido.

### DUO-AUD-0073 — Catálogo del editor de cola corresponde a cuenta activa y no al destino seleccionado
- Categoría: capacidades. P3: configuración incorrectamente ofrecida o inaccesible; confirmada, confianza alta en divergencia, condicionada a catálogos distintos. Archivos/símbolos: QueueTray.tsx:248–249,296–322; useAgentCatalog.ts:5–10; store.ts:335–342,776–800,922–932; ipc.ts:100,119–120; commands.rs:203–206,320–321; agents/capabilities.rs:88–159; agents/queue.rs:51–101,237–272,375–418; db/queue.rs:139–149,224–233.
- Causa: selector cuenta solo actualiza accountId; catálogo por agente y fingerprint de cuenta activa. Condición: activa A ofrece modelo X; destino B solo Y; usuario selecciona B. Esperado: catálogo y esfuerzos de B. Actual: X ofrecido y Y no elegible salvo modelo histórico ya seleccionado; captura de B valida X y devuelve capture_error sin identidad, edit_queue guarda payload y puede devolver éxito; cuando elegible, prepare_entry rechaza y block_queue registra detalle/pausa. Si cola pausada, error puede no aparecer hasta despacho. No se ejecuta X en cuenta incorrecta: identidad y modelo revalidados. No equivale a 0007 ni 0067.
- Evidencia: código, sesión 88440: hook y catalogModels reales extraídos con catálogo ficticio A, 5 aserciones de selección/contratos fuente; B no consultado realmente, no prueba proveedor. Etapa B: catálogo por identidad explícita y estado de captura visible antes de guardar; conservar validación de despacho. Riesgos: caché entre perfiles, cuenta predeterminada, modelo retirado, cambios durante captura. Pruebas: A/B disjuntos, esfuerzos divergentes, perfil eliminado, captura fallida, cola pausada, ambos proveedores. Iteración 7, bloque 36; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0075 — Lectura antigua de recuerdos sustituye modificaciones posteriores en interfaz
- Categoría: memoria/objetivos/contexto y sesiones. P3: representación desactualizada de datos persistidos; confirmada, confianza alta en mecanismo asíncrono, sin medir frecuencia nativa. Archivos/símbolos: state/context.ts:44–80,82–147,197–203 (loadMemories, saveMemory, setGoal, archiveMemory, deleteMemory, importMemories, upsert); ipc.ts:167; commands.rs:584–608,623–629; ContextDialogs.tsx:64–120; GoalCapsule.tsx:22–32,67–97.
- Condición: lectura de c devuelve snapshot antiguo con retraso después de guardar/archivar/eliminar/definir objetivo o después de una segunda lectura más nueva. Esperado: conservar última revisión válida. Actual: loadMemories reemplaza lista sin comprobar generación ni version; reaparece recuerdo eliminado o activo archivado, texto antiguo y objetivo obsoleto. El gestor y cápsula leen esa lista; GoalCapsule no recarga si ya definida. No demuestra reversión de SQLite ni reenvío al proveedor. Cambio a d no mezcla claves: respuesta tardía modifica solo c. Independiente de 0005 (retiro persistido) y 0072 (entrega tras compactación).
- Evidencia: sesión 76738, inicializador Zustand real extraído y transpilado en memoria, set/get y API ficticios, promesas controladas; 13 aserciones, seis escenarios guardado, archivo, borrado, objetivo, lecturas inversas y cambio de conversación; no React/Tauri ni base real. Etapa B: generación por conversación invalidada al mutar, reconciliar snapshots y eventos; proteger importación y errores. Riesgos: perder respuesta válida, cambio de conversación, operaciones simultáneas, archivos y objetivos. Pruebas: promesas invertidas, lectura previa a cada escritura, archivo/retiro, importación, conversación nueva, rechazo. Iteración 7, bloque 37; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0076 — Caché de atlas ASCII conserva indefinidamente configuraciones de escala
- Categoría: rendimiento gráfico. P3: retención acumulativa de recursos decorativos durante la sesión; confirmada, confianza alta en mecanismo, impacto cuantitativo no medido. Archivos/símbolos: host.ts:95–120 (atlases/glyphAtlas),180–236 (resize),453–474 (dispose); field.ts:1454–1462 (asciiLayout),1494–1503 (fieldLayout),2290–2294,2431–2437; Background.tsx:188,226–239,255; backdrop.ts:123.
- Causa: Map de promesas de HTMLCanvasElement global sin límite ni invalidación, clave gw/gh/dpr/font. DPR efectivo incluye zoom CSS, clamp 0.75–3, no cuantizado; cambios de detalle, calidad y umbral de área aportan más claves; mismo tamaño efectivo de raster no implica misma clave. Condición: usar ASCII y variar escalas/DPR o detalle, reabrir presets/preview. Esperado: reutilizar atlas con cota o liberar los no usados; actual: canvas y promesa permanecen incluso después de desmontar el último campo y terminar el worker. No se afirma que 101 DPR distintos sean habituales o alcanzables mediante controles discretos de la app, ni fuga de ImageBitmap o cantidad real de RAM/GPU.
- Evidencia: sesión 89564, ejecución de fieldLayout real y glyphAtlas extraído con DOM ficticio, 101 DPR sintéticos distintos entre 0.75 y 1.75, 101 claves/canvas retenidos, repetición reutiliza; 4 aserciones. Crecimiento estructural, no benchmark. Etapa B: cache acotada LRU o referencias, clave de raster efectiva, invalidación de fuente si procede; liberar sin invalidar atlas aún usados. Riesgos: calidad tipográfica, reenvíos worker, carreras de atlas, coste de regeneración. Pruebas: rotar escalas/detalle, alternar texturas, múltiples consumidores, desmontaje y fallo worker, verificar cota y reutilización. Iteración 7, bloque 38; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0077 — Zoom asíncrono omite el último ajuste o queda confirmado fuera de orden
- Categoría: preferencias/escalado. P3: discordancia de interfaz y configuración, reversible mediante resize/cambio; confirmada, confianza alta en lógica frontend, no frecuencia nativa. usePreferences.ts:21–41,68–83 (currentZoom/maxZoom/setZoom/apply); SettingsView.tsx:884–894,933–939; store.ts:552–563; commands.rs:177–189; db.rs:1021–1030; viewport.ts:3–10.
- Causa: currentZoom solo cambia al resolver IPC, sin destino pendiente/generación/serialización. Condición: desde 100%, elegir 120% y regresar a 100% antes de resolver primera petición. Esperado: última preferencia aplicada. Actual: segunda llamada retorna por igualdad con currentZoom=1, primera confirma 1.2; UI y preferencia pueden indicar 100% hasta otra aplicación (resize puede corregir). Si dos peticiones distintas completan invertidas, confirmación antigua sobrescribe currentZoom; maxZoom usa ese valor y puede calcular cota con dimensiones de otro zoom. Fallo IPC se silencia, no se revierte preferencia ni se reintenta explícitamente. No se afirma orden real nativo invertido ni persistencia SQLite fuera de orden.
- Evidencia: sesión 63483, funciones reales extraídas/transpiladas, import sustituido por módulo ficticio, 9 aserciones: vuelta al valor confirmado durante IPC, resoluciones invertidas, rechazo y cálculo de límite. WebView simulado, sin ejecutar Tauri. Etapa B: serializar/coalescer destino más reciente, separar solicitado/aplicado, invalidar efectos, recalcular tras resize/confirmación, tratar fallo. Riesgos: bucle resize/zoom, minimización, límites, cambio de monitor, feedback de ajustes. Pruebas: 100→120→100, tres solicitudes, rechazo, resize mientras pendiente, restauración y tamaño mínimo. Iteración 7, bloque 39; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0078 — Conteo de archivos consultados confunde conjuntos de rutas con archivos distintos
- Categoría: Activity Center y actividad de turno. P3: resumen de actividad incorrecto sin pérdida de datos; confirmada, confianza alta en transformación frontend, frecuencia de comandos multilectura nativos no medida. Archivos: codex.rs:649–657,699–711 (normalize_item, command_actions); claude.rs:1017–1093 (normalize_tool); lib/turnActivity.ts:23–35,169–215 (operationKind, summarizeActivity, readPath),233–241 (groupHeadline); components/chat/TurnActivity.tsx:28,45–46; tests turnActivity.test.ts:43–63,65–84.
- Causa: readFiles Set recibe una cadena paths.join('|') por operación, no cada ruta. Reproducción: comando Codex completado con acciones read a y b cuenta 1; otro comando con orden b,a eleva a 2; añadir operaciones individuales a y b al primer comando eleva a 3 pese a dos rutas distintas. Esperado: unión de archivos distintos informados; actual: cardinalidad de concatenaciones y rutas individuales. El mismo id repetido sí se deduplica. Lectura iniciada/fallida también cuenta; el texto consultado no distingue intento, sin asumir que el comando no leyó nada. Impacto: titular de actividad impreciso; no afecta archivos ni ejecución.
- Evidencia: sesión 49284 exit 0; ocho aserciones usando módulo turnActivity real transpilado, import de traducción sustituido por identidad, elementos sintéticos con estructura normalizada de ambos agentes. No ejecución de proveedores ni prueba nativa. Etapa B: acumular cada ruta informada por acción, separar cantidad desconocida e intentos si procede, conservar deduplicación por id. Riesgos: alias/rutas relativas/absolutas, ruta con delimitador, lecturas mixtas, ausencia de ruta, comportamiento de Claude. Pruebas: multiacción, inversión, solapamiento, duplicados, error/cancelación y fuentes heterogéneas. Iteración 7, bloque 40; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0079 — Salida incremental de comandos sin cota en el estado frontend
- Categoría: borradores/mensajes/streaming. P3: retención y procesamiento estructuralmente crecientes de salida en vivo, sin medición de memoria ni degradación; confirmada, confianza alta en código. Archivos/símbolos: agents/mod.rs:272–285 (RunState::append_output),723–729 (Studio::output_delta); codex.rs:834–837; lib/events.ts:10–38 (subscribeRunEvents); state/store.ts:1313–1334 (handleRunEvent),350–356 (upsertItem); TimelineItems.tsx:155–157,246 (tail y salida).
- Causa: Rust recorta su acumulador por encima de 200000 bytes a aproximadamente 150000 en frontera UTF-8, pero emite el delta íntegro; frontend concatena toda la salida sin aplicar límite; cola RAF fusiona strings sin cota previa. Condición: comando Codex largo que emite salida incremental, con turno aún activo. Esperado: cota coherente de datos vivos o estrategia explícita de almacenamiento/visualización; actual: historial vivo en Zustand crece incluso si el render usa tail, y un fotograma demorado acumula deltas. Snapshot final puede sustituir la salida (y contener resultado completo según proveedor); no se afirma fuga tras cierre ni pérdida de datos.
- Evidencia: sesión 99876 exit 0; siete aserciones, código real de suscripción y rama item/delta/output del store extraídos/transpilados, transporte y RAF ficticios, seis deltas de 100000 caracteres ASCII; 600000 retenidos, run ajeno descartado, snapshot final sustituye, cleanup cancela, límite Rust comprobado por lectura. No ejecución Rust ni WebView ni medida RAM. Etapa B: acotar salida viva y cola antes de concatenación, respetar Unicode, preservar orden y snapshot final; documentar truncado. Riesgos: pérdida de contexto visible, duplicación al recibir snapshot, límites bytes/UTF16, comportamiento oculto y salida final. Pruebas: deltas largos/intercalados, Unicode, RAF suspendido, cierre y snapshot final, navegación y run ajeno. Iteración 7, bloque 41; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0081 — QA de insights exige un selector de turno retirado de Workbench
- Categoría: QA. P3: regresión de arnés, impide cubrir parte del recorrido de UI aunque producción funcione. Confirmada por código, confianza alta. scripts/qa/agent-insights-webview.mjs:78–114 (checkAgentInsights, picker), execution-queue-webview.mjs:537–554,586–595; src/components/panel/TurnInsights.tsx:31–35,74–85 (ActivityPanel/TurnActivityPanel).
- Causa: helper obtiene getByLabel('Turno') y llama selectOption(codex.id), luego claude.id; producción explícitamente solo muestra último turno de conversación, sin selector. Condición: ejecutar rama insights y llegar a selector. Esperado: comprobar los turnos mediante conversaciones/orden compatibles con contrato vigente. Actual: selector inexistente, espera/fallo antes de verificar planes, workers, detalles, navegación y estadísticas posteriores; no se afirma ejecución fallida observada. Impacto: falsos negativos y cobertura de regresión bloqueada.
- Evidencia: revisión estática del helper, llamador y render productivo, no QA nativa. Etapa B: separar escenarios por conversación o verificar inmediatamente cada turno, mantener comparaciones de persistencia backend y foco. Riesgos: reducir inadvertidamente cobertura histórica, seleccionar conversación ajena, perder correlación de ids. Pruebas: último turno de cada agente, varios turnos en misma conversación, selector ausente deliberadamente, reinicio y foco. Iteración 7, bloque 44; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

### DUO-AUD-0082 — La sonda QA de control Codex marca éxito sin exigir rechazo ni estado final
- Categoría: QA. P3: falsa confianza en contrato de control, no defecto confirmado del proveedor ni aplicación. Confirmada estáticamente, confianza alta. scripts/qa/control-codex-protocol.mjs:123–132 (check),168–202,210–215; docs/control-center.md:134–138.
- Causa: check considera ok toda función que retorna sin lanzar. El escenario titulado expectedTurnId incorrecto se rechaza asigna wrong='aceptado' si la petición indebida tiene éxito; retorna wrong, sameTurn y status sin assert. Interrupción retorna interruptedStatus y nextStatus sin exigir estados, review retorna sameThread/status/items sin comprobar eventos prometidos. Esperado: si el script ofrece PASS y exit 0, exigir contratos en checks normativos o rotularlos como observaciones. Actual: si el servidor acepta steer incorrecto y el resto de llamadas resuelve, el check queda ok; estados inesperados también pueden pasar. Las sondas abiertas de goal/moderation son observacionales por diseño y no se consideran regresión.
- Evidencia: lectura estática de ramas y exit code; no se ejecutó CLI ni Git. Etapa B: assert explícito de error esperado, identidad y estados, separar sonda descriptiva de prueba; correlación de eventos y respuesta. Riesgos: asumir semántica del proveedor no verificada, confundir error de transporte con rechazo de expectedTurnId, carreras de interrupt y eventos. Pruebas: respuestas sintéticas aceptada/rechazada, ack ajeno, finalización incorrecta, ausencia de eventos de review. Iteración 7, bloque 44; commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

- Ampliación 0082 (iteración 7, bloque 45): planning-claude-protocol.mjs:164–173,193–198,235–245 comparte criterio de éxito por ausencia de excepción. Manual con models=[] satisface every; cancelación puede pasar si CLI termina por timeout sin pregunta ni respuesta, al no exigir evidencia de solicitud/interrupción. Sesión 32423 exit 0, ocho aserciones sobre cuerpos reales extraídos de check/manual/cancel/steer de los scripts, stub de runClaude, RPC y waitFor: ambos checks Claude pasan sin peticiones y con timeout simulado, steer Codex pasa con wrong=aceptado, sameTurn=false y status=failed. No CLI, servidor ni escritura en disco durante contraste. No se añaden IDs; 0082 pasa a confirmada también mediante contraste aislado. Pruebas Etapa B: exigir tráfico, resultado válido, solicitud correlacionada, confirmación de interrupción y timeout como fallo, conservar sondas explícitamente descriptivas.

### DUO-AUD-0085 — El inspector retiene referencias remotas de CDP al navegar entre elementos
- P3, confirmado por código, medición diferida. src-tauri/src/live_preview/mod.rs:881–896,910–926. describe libera objectId solo en el camino de éxito; select_relative crea referencias con DOM.resolveNode y Runtime.callFunctionOn, y no libera ninguna en éxito ni error. Repetir selección padre/hijo acumula handles hasta la liberación por Chromium del contexto/documento. No se cuantifica RAM ni se afirma fuga persistente tras cerrar la vista. Probar contabilidad de objetos y liberación en todos los caminos en QA aislada; agrupar la futura corrección con ciclo de vida del inspector.

### DUO-AUD-0086 — El estilo del contador de Activity Center se aplica también al contador de operaciones del turno
- P3. Confirmado por código; comprobación visual diferida. ActivityCenter.tsx:53 y TurnActivity.tsx:48 comparten `.activity-count`. conversation.css:227–230 define contador textual; activity-center.css:2–4 define insignia global con fondo, alto 17 px, padding, tipografía y color. globals.css:15,21 importa ambas hojas en ese orden. Los estilos de insignia alcanzan también el texto de operaciones del chat, y el margen automático de conversación alcanza el contador del centro. Se verifica colisión de selectores y cascada, no solapamiento geométrico. Etapa B: separar nombres o acotar reglas a sus anfitriones; comprobar ambos estados y anchos, sin cambiar funcionalidad.

## 9. Mejoras P4
Ninguna registrada.

## 10. Hallazgos pendientes de confirmar
DUO-AUD-0004 reclasificado como confirmado por código y trasladado a P1. Los siguientes identificadores se reservan para hipótesis que todavía no cuentan como defectos confirmados.

### DUO-AUD-0016 — Importación nativa diferida puede incluir turnos externos posteriores a la instantánea
- Categoría: importación / coherencia de sesiones. Gravedad: P2 provisional. Estado: probable; pendiente de confirmación dinámica del protocolo. Confianza: media-alta.
- Archivos/símbolos: src-tauri/src/db/sessions.rs:338–363; agents/codex.rs:299–319; agents/claude.rs:100–108,161–167; docs/session-manager.md:71–89.
- Descripción y causa técnica: La importación guarda lastSeq de los mensajes copiados, pero anchor=null; los adaptadores solo especifican lastTurnId o resume-session-at si existe el ancla. La bifurcación nativa se difiere al primer envío y la documentación admite que el hilo original siga abierto externamente.
- Condiciones de reproducción: Importar una sesión ficticia, agregar otro turno a la fuente simulada y continuar posteriormente mediante bifurcación nativa.
- Esperado: El contexto nativo corresponde al corte importado o se advierte explícitamente que incorpora cambios posteriores.
- Actual: La solicitud de bifurcación no incluye un punto de corte; el cursor local sigue reflejando la instantánea previa. Falta comprobar la semántica de las versiones soportadas al omitir ancla.
- Consecuencias: Posible divergencia de historial visible y contexto utilizado por el agente. No se confirma exposición entre cuentas.
- Evidencias: Persistencia del ancla nula y solicitudes condicionales verificadas por código. Iteración 3: importer.rs:235–267 y 378–430 descarta el identificador de turno/UUID del último mensaje y limita a MAX_MESSAGES=2000; tampoco comunica truncamiento. Incluso una sesión sin cambios puede quedar localmente recortada mientras se solicita bifurcación sin ancla. docs/session-manager.md:40–43 acredita opciones de anclaje, no semántica de omisión. Se mantiene pendiente confirmación del protocolo de bifurcación sin ancla; no se repite el hallazgo como otro ID.
- Recomendación: Conservar un ancla verificable de la importación o reconstruir/advertir cuando no exista; no asumir la semántica de la CLI.
- Posibles regresiones: Rechazar importaciones legítimas, seleccionar una rama incorrecta o perder la continuación exacta cuando sí hay evidencia.
- Pruebas recomendadas: Simuladores de ambos proveedores con fuente mutable, comparar mensajes importados y corte que recibe el adaptador, probar fallback cuando falta ancla.
- Iteración: 2, bloque 3. Commit: 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e.

DUO-AUD-0017 reclasificado a P2 confirmado mediante código y evidencias aisladas; se conserva su identificador y el historial en sección 7.


## 11. Hallazgos descartados
Ninguna incidencia numerada descartada; se conservan las hipótesis descartadas descritas a continuación.

- Iteración 4: descartada la hipótesis de integración incorrecta exclusivamente por managed/base_ref; consulta Git efectivo. Confirmado efecto en origen y advertencia (0035).

- Iteración 4: descartado cruce de datos entre espacios exclusivamente por useWorkspaceQuery: key por espacio y cleanup invalidan respuestas; 0037 corresponde a actualización dentro del mismo espacio. Descartada hipótesis de arranque sin diagnóstico: bootstrap usa try_state y devuelve mensaje, store registra bootError y App muestra error. La causa SQLite exacta no se expone; no se acredita pérdida de datos. No se confirma estado detenido falso únicamente por taskkill fallido: waiter mantiene running hasta salida.

- Iteración 4: almacenamiento local de report.draft deliberado (ReportDialog.tsx:12–33,85–92,109–112,137–142), captura y consentimiento excluidos; backup.rs:61–64 copia toda DB y ajustes; SettingsView.tsx:1189 advierte alcance. No se confirma filtración externa ni se garantiza borrado físico de históricos. Worker conserva reservas ambiguas intencionadamente con conciliación manual descrita en docs/distribution.md:27; no se confirma duplicación automática.

- Iteración 4: no se confirma pérdida de registro interno de PID en eliminación de espacio (0041): registro subsiste hasta salida; Job Object no cubre eliminación lógica. No se confirma mezcla de referencias Live Preview al adjuntar por addRef, que comprueba espacio.

- Iteración 4: descartada expansión de pathspec Git en Workbench: workspace.rs:275 pasa --literal-pathspecs globalmente, incluido git_diff. No equivale a descartar otras carreras de rutas.
- Iteración 4: descartada ausencia de kill_on_drop en Workbench: workspace.rs:266 llama util.rs:28–49, kill_on_drop(true) en 48. Timeout descarta el Child, no se ha acreditado limpieza de todo el árbol. Se preserva descarte independiente en 0017.

- Compatibilidad histórica de cola: descartada como regresión demostrada de 1.0.9/1.0.10 a 1.0.11; formatos de envoltura idénticos y campos nuevos opcionales. La fila plana del test de migración no acredita procedencia productiva. Se conserva riesgo condicional de fila inválida, sin ID adicional.

- Reconciliación nominal bloque 47: el inventario se cotejó con menciones por ruta o basename en el informe para localizar candidatos sin rastro nominal (no equivale a cobertura efectiva ni prueba de ausencia de revisión). Se priorizan las familias pendientes concretas de la sección 17; coincidencia de nombre tampoco cierra un archivo.

## 12. Pruebas ejecutadas
- Iteración 1, inventario: git status, rev-parse, worktree list, ls-tree, diff, espacio libre, Node y disponibilidad de Vitest. Solo lectura.
- En la iteración 1 no se ejecutaron pruebas funcionales. Los resultados de release históricos no cuentan como pruebas de esta auditoría.
- Bloque 2: lectura dirigida y búsqueda global rg de duovra_backup, previous.sqlite3, cuentas, selección activa y puntos de entrada. Se verificó la cadena de llamadas y la ausencia de eliminación de la marca en el código. No se ejecutó ningún binario ni prueba dinámica.
- Iteración 2, bloque 1: git status, tag y diff funcional sin cambios; espacio C: 31 334 875 136 bytes, G: 29 768 130 560 bytes; Python 3.13.5. Prueba aislada SQLite 3.49.1: 0001 fallo esperado de stamp; 0004 estado post-renombrado y fallo esperado del SQL real de insights::migrate. Primer intento falló por conexión Python no cerrada antes del rename (no defecto de Duovra); segundo intento cerró conexiones explícitamente, limpió su temporal anterior y el nuevo. Sin binarios, modelos, perfiles reales ni recompilaciones.
- Iteración 2, bloque 2: Python SQLite 3.49.1 en memoria, fixture 1.0.10 y esquema de memoria propio; ejecución de INSERT SELECT de record_memory_deliveries tras borrar recuerdo (0 filas), INSERT SELECT de fork (selecciones heredadas sin coincidencias), UPDATE de restauración de objetivo (2 activos). Sin tocar archivos de producción ni invocar CLI. Revisión de tests y rutas de llamadas, no ejecución de suite Rust/Vitest.
- Iteración 2, bloque 3: Python SQLite 3.49.1 exclusivamente en memoria. Extracción literal de los SCHEMA de db.rs y los ocho módulos, ALTER TABLE y DDL de insights; dos bases, fresh y fixture 1.0.10 (14 tablas). Resultado: 24 tablas de aplicación y 11 índices explícitos; igualdad de table_xinfo tras migración DDL, reaplicación sin cambios de estructura, trigger de insights, rechazo de segundo running, cascada muestra projects→conversations/messages/run_insights/execution_queue, foreign_key_check vacío e integrity_check=ok. Tablas: accounts, background_images, conversations, execution_queue, imported_sessions, insight_claude_requests, instruction_deliveries, instruction_revisions, instructions, interactions, legacy_instruction_context, memories, memory_deliveries, memory_revisions, messages, projects, prompts, provider_sessions, queue_pauses, run_insights, settings, steer_attempts, usage_log, worktrees. No se ejecutó el código Rust de migrate_retirements, las actualizaciones de valores históricos, ni la apertura real de Duovra. No se crearon archivos de prueba.
- Bloque 3: revisión estática de adaptadores Codex/Claude y exportación, 0013–0015 confirmados por ruta de código, 0016–0017 probables. No se ejecutaron procesos ni simuladores de proveedor.

- Iteración 3, bloque 1: tag y diff de producción verificados sin cambios, único nuevo archivo el informe; espacio libre C: 31 314 006 016 bytes, G: 29 748 301 824 bytes. node --test scripts/qa/phase7-integration-helpers.test.mjs: 7/7, 0 fallos (495 ms), fixtures de páginas y registros; sin CDP, CLI, red, cuentas ni recompilación.

- Iteración 3, bloque 2: Tokio 1.54.1 confirmado en Cargo.lock y documentación fuente de su JoinHandle en caché local; stub Python sin archivos ni red: padre termina 0,14 s, evento de descendiente 6,10 s, diferencia 5,96 s; ambos terminan. SQLite 3.49.1 en memoria: record_session_known literal sobrescribe sesión nueva/B con old/A y reinicia cursor; UPDATE worktrees literal admite duplicación de path y reasocia conversación; dos CREATE/UPDATE de interacciones del mismo item producen v1 superseded y v2 pending. Fixture existente scripts/qa/studio-codex-fixture.mjs ejecutado solo vía stdin/stdout (initialize, thread/start, turn/start, finaliza normalmente); item/completed sin turnId y turn/completed presentes. No se ejecutó ningún proveedor real ni aplicación QA ni Git mutante.

- Iteración 3, bloque 3: node --test scripts/qa/activity-qa-helpers.test.mjs: 6/6, 0 fallos (455 ms). Python SQLite en memoria: 0031, dos snapshots previos y UPSERT literal pierden A. Node --input-type=module: 0032, cuerpo literal de mergeInteractions verifica reversión answered→pending. Solo datos ficticios y sin archivos de prueba nuevos. 0033 estático, sin aviso Windows.

- Cierre de iteración 3: validación estructural Python confirma las 17 secciones en orden, 33 identificadores únicos consecutivos, clasificación P0=0/P1=6/P2=22/P3=4/P4=0 y un pendiente. Tag resuelto nuevamente con argumento entre comillas a 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e, HEAD efd867b7d4107e3bf203272c5fb968a8fd23466d. Diff funcional vacío; únicas diferencias versionadas tag/HEAD son los tres documentos ya inventariados, y único cambio local visible es este informe. Espacio final C: 31 320 760 320 bytes, G: 29 754 720 256 bytes. Sin builds, instalaciones ni procesos de prueba activos iniciados por esta iteración.

- Iteración 4, bloque 1: análisis estático de creación, reimportación, metadatos y borrador de integración. No se ejecutaron Git mutante ni pruebas que crean commits.

- Iteración 4, bloque 2: revisión estática de consultas Workbench, servidor y cierre nativo; sin ejecutar tests Git que crean commits, taskkill ni QA visual.

- Iteración 4, bloque 3: lectura textual explícita UTF8 de worker.ts mediante PowerShell (contiene NUL literal en comparación ICC, no es archivo binario); contraste estático de distribución, reportes, preferencias y capacidades. Sin envío, red, instalación ni QA integral.

- Iteración 4, bloque 4: análisis estático de eliminación, recursos y consultas Activity Center; sin iniciar servidor ni WebView.

- Iteración 4, bloque 5: contraste estático de componentes compartidos, navegación de Ajustes y Workbench, historial y resaltado; sin mediciones ni QA visual.

- Iteración 4, bloque 6: contraste estático de build, CI y cliente; búsqueda acotada de release-stage- y barreras. No se ejecutó build ni se comprobaron firmas de binarios reales.

- Iteración 4, bloque 7: Node, comprobación JS aislada de saturación de buffer: 300 elementos, shift/push, misma longitud y distinto contenido, asserts correctos; último anterior 299, nuevo 300. No se importó código productivo ni ejecutó componente/IPC; contrasta el mecanismo estático de 0045, no prueba integral.

- Iteración 4, bloque 8: consolidación estática de comandos Git, cleanup de consultas y accesibilidad de Live Preview. Sin ejecutar Git contra repositorios ajenos ni WebView2.
- Iteración 4, bloque 9: comprobación Node aislada realizada en sesión anterior, sin repetición: dos promesas de comprobación de puerto, confirmaciones A/B, sustitución B y resolución exclusiva de B; exit 0. 0046. No prueba integral, no se lanzaron procesos de desarrollo.

- Iteración 4, bloque 10: consolidación estática de Sidebar, Composer, MascotHost y carga completa SQLite; sin QA visual ni mediciones, no aumenta el contador dinámico.
- Iteración 4, bloque 11: contraste estático de IPC spawn_blocking, caché por ID, memoización y muestreo Markdown. Sin medición de latencias, memoria o DOM; no aumenta contador dinámico.
- Iteración 4, bloque 12: consolidación estática de mutex, secuencias, callbacks y limpieza Live Preview. Sin pruebas IPC reales; no aumenta el contador dinámico.
- Iteración 4, bloque 13: persistencia de contraste estático anterior de Job Object, chips, Popover y precondiciones QA; sin ejecución CDP, ni procesos auxiliares.
- Iteración 4, bloque 14: revisión estática de composer-motion.mjs, bootstrap y supervisión de procesos; no se ejecutó script, CDP ni servidor; 0047 no suma comprobación dinámica. Cobertura visual prevista no equivale a validación de release ni de auditoría.

- Iteración 4, bloque 15: contraste estático de TitleBar, visor archivo, diffs, terminal y Activity Center. Verificación Git de ejecución previa: status solo ?? docs/auditoria-integral-1.0.11.md, diff --name-only vacío y diff --check exit 0; espacio C 23620608000 bytes, G 22439575552 bytes. No se crean temporales ni se ejecutan scripts QA.
- Iteración 4, bloque 16: consolidación estática de exclusión de polling, revisión, validación Windows de descriptor, CSS cápsula, layout y MenuItem; sin ejecución visual ni nuevas comprobaciones dinámicas.
- Iteración 4, bloque 17: 0048 confirmada estáticamente por igualdad de metadatos y retorno antes de leer contenido; tests existentes leídos por referencias, no ejecutados. No suma comprobación dinámica.

- Iteración 4, bloque 18: consolidación estática de límites de salida, productores de apertura/cierre y consumidores; sin comprobaciones dinámicas adicionales.
- Iteración 4, bloque 19: controles estáticos de WebViews, transporte fixture y PopupSurface; sin nuevas comprobaciones dinámicas.
- Iteración 4, bloque 20: contraste estático de recorridos completos de menú y desacoplamiento/supervisión; no se lanzó servidor ni instancia QA. Sin nuevas comprobaciones dinámicas.

Bloque 21: Vitest 5, ejecución Node sin caché (configLoader runner, maxWorkers 1) de i18n, visual/html, visual/types, visual/diagramViewport, widgets/security, widgets/model y useLayout: 7/7 archivos, 43/43 tests (9+4+2+7+13+3+5), exit 0, sesión 87237. Adicionalmente 0052: 3/3 aserciones de expresión exacta extraída del store, Node, exit 0, sesión 49861. No es prueba integral, ni Rust, ni proveedor. Preflight CDP sesión 97441 sin listener verificado; no se conectó ni inició una instancia.

Bloque 22: parser real diff.ts transpilado y ejecutado en memoria, cuatro aserciones reproducen 0054 (sesión 24374, exit 0); Vitest diff.test.ts, 1/1 archivo y 4/4 pruebas (sesión 71792, exit 0). Sin proveedor, cambios de archivo, instalación ni ejecución nativa.

Validación independiente del bloque 22: script Node de solo lectura verificó las 17 secciones ordenadas, 54 IDs únicos y consecutivos (0001–0054), 53 confirmados, único pendiente 0016, correspondencia por gravedad [0,6,31,16,0], categorías exhaustivas sin duplicados, lista de 14 comprobaciones aisladas y 475 rutas del tag. La matriz tiene 42 grupos: 55 archivos en grupos I, 417 en grupos R y 3 en grupos C; son estados de grupo, no número de archivos leídos ni porcentaje de código revisado. Historial y siguiente bloque coherentes. Sesión 31482, exit 0; primer intento de validación falló por codificación de stdin de PowerShell, se repitió con UTF-8, sin cambio de datos. HEAD/tag coinciden con referencia y git diff --check sin salida; único cambio visible es el informe no versionado. Espacio libre C: 36 524 994 560 bytes, G: 34 698 743 808 bytes. No se iniciaron servidores ni procesos auxiliares persistentes; las ejecuciones Node/Vitest finalizaron. No se borraron temporales ajenos.

Bloque 23: comprobación de resolución de URL para 0058, Node v22, fuente comprobada, fixture textual únicamente; sesión 47425 exit 0. No se repitieron suites de clasificación/importación/exportación ni se llamaron CLIs; casos nuevos 0055–0057 permanecen estáticos.

- Bloque 24: revisión estática de preferencias/cuentas, fondos, mascota y preflight de arranque. No se ha accedido a datos de cuentas, APPDATA, CDP ni transcripciones. No se ha lanzado instancia ni ejecutado script de QA. 0059 confirmado solo por código. Inventario local de output sin ejecutables portables ni DB ficticia, depfiles de updater localizados para siguiente bloque.

- Bloque 25: 0059, 2/2 aserciones Node de load real con IPC ficticio, y Mascot.test.tsx 7/7 (1 archivo) sesión 85130 exit 0; 0060, 6/6 aserciones Node de Worker real transpilado en memoria con fetch y DB/capturas ficticios, sesión 59317 exit 0. No se repiten pruebas satisfactorias de bloques anteriores. Los contrastes de incidencias se cuentan por ID, no por número de aserciones.

- Bloque 26: contraste 0061 mediante Node/vm y TypeScript real, fórmula SQL verificada textualmente y evaluada con fechas ficticias en Europe/Madrid, 6/6 aserciones, sesión 13679 exit 0. No cambia la configuración global de hora, no ejecuta backend ni abre aplicación.

- Validación estructural al cerrar bloque 26, sesión 97247 exit 0: 17 secciones, IDs 0001–0061 únicos y consecutivos, 60 confirmados (P0=0, P1=6, P2=33, P3=21, P4=0), pendiente 0016; categorías completas sin duplicados y 18 contrastes aislados. Inventario del tag 475 archivos, 42 grupos, repartidos por estado del grupo en I=34, R=419, C=22 (no porcentaje de líneas ni prueba integral). Historial bloques 20–26 y próximo 0062 comprobados. Git HEAD efd867b7d4107e3bf203272c5fb968a8fd23466d, tag 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e; git diff --check sin salida; único archivo no versionado informe; frente al tag siguen solo tres documentos ya conocidos. Espacio libre C=36 495 249 408 bytes, G=34 670 485 504 bytes; no nuevas compilaciones, instalaciones o sesiones de proveedor.

- Bloque 27: sesión 37052 exit 0, 6/6 aserciones, modelo de gramática del parser Rust y consumidor TypeScript integrationPrompt real transpilado con traducción ficticia; no se ejecutó Rust/Git/IPC. Sesión 20106 descartada como caso Windows por nombre anterior con signo de interrogación; sustituida, no cuenta como otra incidencia ni reproducción integral.

- Bloque 28: fuzzy.ts real transpilado en memoria, sesión 94228 exit 0, 4/4 aserciones; expansión Unicode y TypeError reproducidos, sin render React ni IPC.

- Bloque 29: 0066/0067, sesión 20848 exit 0: 13+9 aserciones; resolver TS real y modelos aislados de ramas Rust/concurrencia verificados contra fuente. Sin reproducción integral ni confirmación de protocolo.

- Iteración 7, bloque 34: sesión 9491, Node, 12 escenarios / 24 aserciones de los callbacks reales del compositor con dependencias ficticias y promesa controlada. A-B-A modelado, no React/DOM ni IPC/SQLite. Evidencia adicional 0069, no nuevo ID.

- Iteración 7, bloque 35: sesión 22540, Node SQLite en memoria, SQL real de entregas/invalidation, orden modelado, 10 aserciones. 0072. No Rust ni proveedor.

- Iteración 7, bloque 36: sesión 88440, código TS extraído de hook, catalogModels, patch y onSubmit, dependencias ficticias; 5 aserciones catálogo/fuente y 28 de guardado. Primer intento 88756 falló por delimitador CRLF de extracción, no defecto del producto; corregido normalizando saltos en memoria. 0073 y 0074. Sin React montado ni proveedor.

- Iteración 7, bloque 37: sesión 76738, 13 aserciones, seis escenarios, inicializador real context.ts con dependencias ficticias; 0075. Primer intento 50387: stub create incorrectamente currificado, no defecto de producto; corregido sin archivos. Sesión 46497: comparación estática de tags locales 1.0.9/1.0.10, no checkout ni deserializador Rust ejecutado.

- Iteración 7, bloque 38: sesión 89564, layout real y cache extraída, DOM ficticio, 4 aserciones, 101 claves sintéticas retenidas (0076); sin canvas real ni medición de memoria/GPU.

- Iteración 7, bloque 39: sesión 63483, 9 aserciones en setZoom/maxZoom extraídos con módulo IPC ficticio y promesas controladas (0077); no WebView nativo ni escritura real de preferencias.

- Iteración 7, bloque 40: sesión 49284, ocho aserciones de summarizeActivity real con eventos normalizados sintéticos; contraste de conteo compuesto, deduplicación y estados. 0078; no reproducción nativa.

- Iteración 7, bloque 41: sesión 99876, siete aserciones de código real extraído events.ts y store.ts con RAF/transporte ficticios, salida de 600000 caracteres; 0079. Sin benchmark ni ejecución nativa.

- Iteración 7, bloque 43: sesión 1966, nueve aserciones de DDL/SQL real en SQLite en memoria con intercalación modelada; amplía 0012 ya contabilizada. No Rust/IPC ni fallo nativo.

- Iteración 7, bloque 45: sesión 32423, ocho aserciones de funciones y escenarios QA extraídos, stubs controlados, ampliación 0082; sin ejecutar script, CLI, servidor ni Git.

- Iteración 7, bloque 47: sesiones 81771 y 43935, lectura de lockfiles y manifiestos locales, cinco aserciones de versiones/dependencias y comprobación de orígenes/checksums presentes; sin instalación, red, análisis CVE o validación criptográfica de artefactos. No se suma contraste por incidencia.

## 13. Limitaciones de la auditoría
- Sin proveedores reales, cuentas personales, cambios de producción, pruebas destructivas, agentes adicionales, publicaciones ni instalaciones.
- No se ha comprobado la ventana real QA, métricas, dependencias vulnerables actuales ni actualización de red. Las comprobaciones dinámicas requerirán perfil aislado y verificación de identidad previa.
- Web oficial: código fuera del árbol de la release; no se accede a otros proyectos sin autorización.
- El informe puede contener hallazgos sensibles: mantener local, no publicar ni versionar durante esta etapa.

- Dependencia updater 2.14.1: contrato local de llamada y configuración acreditados, implementación interna y comportamiento NSIS/rollback pendientes; prohibido acceder fuera del worktree, descargar dependencias o instalar. Sin mediciones de espacio consumido por cada build.

- Bloque 21: QA visual real aún no ejecutada. Binario y fingerprint históricos no acreditan aislamiento en ejecución; se necesita una instancia QA previamente identificada, perfil y cuentas aislados, endpoints loopback y ausencia de llamadas de proveedores. No se autoriza arrancar una instancia de identidad incierta ni ejecutar scripts con envíos.

- Updater 2.14.1: versión confirmada en manifiesto/depfiles existentes, no implementación upstream ni plantilla NSIS local autorizada. No se ha ejecutado instalador, empaquetado, build, publicación ni servicio remoto. QA real visual continúa bloqueada por preflight, no se compensa con resultados históricos.

- Bloque 28: Playwright Core existe, pero motor local autorizado no localizado en rutas inspeccionadas; arneses existentes lanzan Edge instalado o CDP. No ejecutar ni acceder a cachés/perfiles externos. No se acredita QA visual de navegador.

## 14. Agrupaciones de incidencias por causa común
- Gestión del ciclo de vida y metadatos de restauración: DUO-AUD-0001 y DUO-AUD-0004 (ambos confirmados).
- Diferencias entre datos efectivamente restaurados y consentimiento mostrado: DUO-AUD-0002 y DUO-AUD-0003.
- Identidad declarada y efectiva: DUO-AUD-0003/0007 (cambio por restauración frente a selección directa, causas concretas distintas).
- Persistencia de estado y entregas al final del turno: DUO-AUD-0005/0010; 0009/0011 se relacionan con durabilidad del resultado y checkpoints, sin contabilizar el mismo defecto dos veces.
- Bifurcación y coherencia de preferencias/objetivos: DUO-AUD-0006/0012.
- Confirmación de entrega frente a cierre o incertidumbre: DUO-AUD-0005/0010/0013 (mismo dominio, causas diferentes).
- Operaciones asíncronas sin identidad de generación: DUO-AUD-0014 y 0017 (confirmado por código en iteración 3), relacionados con lecturas frontend atrasadas 0032.
- Consistencia entre datos visibles y datos efectivos: DUO-AUD-0006 y posible 0016; no se fusionan porque afectan a cortes/preferencias diferentes.

- Interacciones y despacho no atómicos: 0018,0021; entrega de plan dependiente de sesión: 0019 relacionado con 0006/0016, pero distinta causa.
- Compactación y ciclo de vida: 0014 y 0022 (generación de timeout frente a exclusión de operaciones globales).

- Identidad de sesión y generación: 0017/0014/0029, consecuencias distintas (lector, compactación, versión de plan).
- Integridad de espacio y reserva de recursos: 0026/0027/0028; 0022 relacionado por exclusión de actividad.
- Capacidades y evidencia QA: 0024/0025/0030; no contabilizar limitaciones del fixture como defectos del proveedor.
- Actualización no atómica de estado: 0031 (mapa de cuotas) y 0032 (reconciliación de historial), mecanismos concretos distintos. 0033 es privacidad de salida, independiente de permisos de herramientas.

- 0034/0035: consistencia Git/SQLite y procedencia; 0036: identidad de destino tras espera IPC, relacionada con 0032 pero distinta causa.

- 0037: vigencia y accesibilidad de consultas; 0038: terminación y control de procesos (relacionado con 0028); 0039: barrera de cierre nativo (complementa 0008).

- 0040: inicialización de preferencias antes de actividad externa; relacionada con hidratación, no con errores de ejecución de agentes.

- 0041: ciclo de vida de recursos asociados a identidad de espacio, relacionado con 0028/0038 pero causa independiente. 0042: respuestas IPC obsoletas, relacionada con 0032/0037.

- 0043: contrato accesible de componentes compartidos; agrupa nombre y teclado del mismo radiogroup para evitar duplicados.

- 0044: ciclo de vida de recursos temporales del empaquetado, independiente de los procesos Live Preview.

- 0045: invalidación de vista basada en cardinalidad, no revisión del contenido; relacionada con estado obsoleto 0037/0042, causa distinta.

- 0046: identidad y resolución de operaciones asíncronas compartidas; relacionada con exclusión de inicio 0028, causa y efecto distintos (gestor de confirmación anterior a arranque).

- 0047: precondiciones de aislamiento verificadas después de acciones mutantes; relacionar con límites de QA 0030, sin duplicar su defecto de aserción de steering.

- 0048: invalidación de snapshot por identidad insuficiente, relacionada con frescura de 0037/0042 pero distinta (colisión de revisión permanente, no respuesta temporal anterior).

- 0052: ámbito implícito en acción de proyecto; relacionada con 0027 por aislamiento de directorio, distinta por tratarse de creación y no remapeo de un chat existente. 0053: cobertura insuficiente de internacionalización fuera de llamadas tr(), distinta de semántica de control 0043.

- 0054: pérdida de semántica durante parsing de texto; independiente de 0037/0048 (vigencia de consultas).

- 0055: entrega real frente a clasificación previa, vinculada a integridad de mensajes sin duplicar 0008. 0056: identidad de consulta, relacionada con 0032/0042 pero consumidor distinto. 0057: contrato de límite de lote, independiente de truncamiento de historial 0016. 0058: encoding URL, independiente de colisiones físicas 0015.

- 0059 amplía familia de identidad asíncrona (0007,0031,0042,0056) con distinto consumidor de status; 0047 ampliado a scripts de las fases 1–6, sin ID adicional.

- 0060: recuperación de operación parcial entre reserva D1, captura y servicio upstream; distinto de reservas ambiguas deliberadas; relacionado por recuperación con 0015/0034, pero dominio independiente.

- 0062: semántica de parsing, relacionada con 0054 pero contrato Git distinto; 0063: control de salida de procesos; 0064: integridad de resultado parcial de medición.

- 0065: normalización Unicode e índices incoherentes en ranking de paleta; independiente de traducciones 0053 y parser Git 0062.

- 0066/0067: coherencia de caché con operación/generación realmente confirmada; distinguir política transmitida de aplicada y catálogo de informe.

- 0068: purga de caché y selección tras eliminar entidades; relacionar con ciclo de vida 0041 sin confundir retención de estado con proceso nativo.

- 0069: limpieza de borradores según generación; relacionada con pérdidas de borrador 0008 y persistencia de respuesta 0009, mecanismo distinto.

- Identidad de protocolo y validación de interacciones: 0070, distinta de carreras y orden de resolución (0018, 0021, 0029, 0032).

- QA y contratos vigentes: 0071 (falso negativo por expectativa histórica); separado de 0030 y de aislamiento 0047.

- 0072: coordinar generación de compactación con confirmación de memoria (relacionada con seguimiento de 0005 y 0010, mecanismo distinto).

- 0073: identidad de catálogo y destino de captura. 0074: snapshot asíncrono de edición, causa común de interacción con 0069 sin duplicar pérdida de borrador.

- 0075: coherencia temporal de lecturas y mutaciones, relacionada con lecturas tardías pero distinta del transporte y de la entrega de recuerdos.

- 0076: recursos gráficos retenidos por caché global sin cota.

- 0077: sincronización temporal del zoom y cota de viewport.

- 0078: cardinalidad incorrecta de archivos por agregación de rutas.

- 0079: divergencia de límites entre acumuladores Rust y Zustand/RAF.

- 0080: resultados parciales no reconciliados en operaciones Git/SQLite/UI.

- 0081: arnés de insights desalineado con contrato de Workbench; 0082: check de protocolo sin aserciones de resultado.

- 0083: protección insuficiente de datos sensibles en diagnóstico previo a persistencia.

## 15. Propuesta de orden de corrección
1. DUO-AUD-0001: recuperar operatividad de respaldos sucesivos y compatibilidad con perfiles restaurados.
2. DUO-AUD-0004: reconciliación durable de restauraciones interrumpidas, coordinada con 0001.
3. DUO-AUD-0007 y 0009: fijar identidad explícita y preservar respuesta ante fallo de guardado.
4. DUO-AUD-0013: separar rechazo de entrega incierta y reconciliar turno antes de liberar su seguimiento; coordinar con 0010.
5. DUO-AUD-0005, 0010, 0011: durabilidad de entregas y checkpoints; coordinar con cierre/reconciliación.
6. DUO-AUD-0002, 0003, 0006, 0008, 0012, 0014 y 0015: integridad de confirmación, preferencias bifurcadas, adjuntos, objetivos, compactación y exportación.
7. Verificar 0016 antes de asignarle prioridad definitiva; 0017 ya confirmado con gravedad P2, coordinar con ciclo de vida de procesos.
8. Incorporar 0018,0019,0021 en la revisión de transiciones nativas; 0022 junto a 0014; 0020 con importadores.
9. Priorizar 0027 por aislamiento de espacios; 0026/0028 con reservas de recursos; 0023/0029 con reconciliación de eventos; 0024/0025/0030 con compatibilidad y QA.
10. 0033 junto a la revisión de privacidad; 0031 y 0032 en sincronización y persistencia de estados. Adelantar 0027 al grupo P1 cuando se inicie la corrección.
Orden provisional, sujeto a hallazgos posteriores.

11. 0036: fijar destino explícito del borrador; 0034/0035: reconciliar creación parcial y origen efectivo.

12. 0039: vaciado de borradores ante cierre nativo; 0038: propagar fallo de parada; 0037: indicar vigencia de consulta.

13. 0040: esperar hidratación satisfactoria antes de consulta automática.

14. 0041: coordinar eliminación y procesos/vistas; 0042: secuenciar consultas de Activity Center.

15. 0043: corregir semántica y navegación de grupos segmentados sin modificar diseño.

16. 0044: limpiar staging propio en éxito y error, conservar diagnóstico opcional.

17. 0045: revisión monotónica de salida, consultas agrupadas y prueba al saturar buffer.

18. 0046: exclusión de inicio y ciclo de vida de solicitudes compartidas; preservar foco y cancelación.

19. 0047: preflight QA no mutante antes de recarga/bootstrap, extender a scripts similares según evidencia.

20. 0048: invalidación del visor sin sacrificar límites de lectura ni seguridad de rutas.

21. 0049: altura y scroll accesible de menú; 0050: política real de límite de vistas; 0051: supervisión del árbol y parada por espacio, junto a 0028/0038/0041.

22. 0052: ámbito explícito al crear conversación desde proyecto; priorizar con worktrees. 0053: internacionalización y etiquetas accesibles.

23. 0054: corregir clasificación dentro del hunk, validar contadores y salto al archivo en todos los consumidores.

24. 0055/0056: validar entrega e identidad de selección antes de envío/importación; 0057/0058: reconciliar límites y enlaces exportados.

25. 0059: correlacionar estado de autenticación y selección; ampliar corrección 0007 a login y 0047 a preflight de todos los arneses.

26. 0060: liberar/reconciliar reserva y captura tras rechazo inequívoco sin romper idempotencia de reportes.

27. 0062–0064: corregir gramática de status, límites de salida Git y señalización de tamaño incompleto; conservar comprobaciones de borrado.

28. 0065: normalización Unicode segura y aislamiento de errores de paleta; priorizar por riesgo de impedir render.

- 0066: priorizar junto con identidad y permisos por riesgo de desprotección; 0067: después, coherencia de generaciones sin aumentar sondeos.

- 0068: limpiar estado de entidades y correlacionar lecturas tras borrado, después de barreras de persistencia y ejecución.

- 0069: priorizar preservación de texto posterior al envío; ampliar cobertura de 0065 a sugerencias @.

- Incorporar 0070 al saneamiento de contratos de preguntas, manteniendo prioridad de P1/P2.

- Corregir 0071 antes de confiar en regresión portable completa; ejecutar solo tras acreditar aislamiento y no alterar el comportamiento de la cola.

- 0072: corregir invalidez temporal de entregas tras compactación junto a garantías de contexto.

- Incorporar 0074 al grupo P2 de pérdidas de edición; 0073 al grupo P3 de coherencia de catálogo y configuración.

- 0075: corregir en P3 de sincronización de interfaz con pruebas de carreras; conservar protecciones de aislamiento por conversación.

- 0076: P3 de rendimiento, mantener calidad visual y comprobar cota de caché antes de medir en hardware real.

- 0077: P3, pruebas de escalado y última intención; validar posteriormente WebView aislado.

- 0078: P3, corregir agregación sin alterar eventos ni semántica de las operaciones.

- 0079: P3, acotar salida en vivo preservando snapshots finales y Unicode.

- 0080: P2, prevalidación y reconciliación de retirada combinada; conservar protecciones de Git.

- 0081–0082: P3 QA, alinear selectores y distinguir observación de comprobación normativa; no ejecutar scripts afectados por 0047.

- 0083: P2 condicionado a diagnóstico sensible; ampliar redacción con fixtures ficticios, no acceder a registros reales.

## 16. Historial de iteraciones
- Iteración 1 (27/11/2026), bloque 1: identificación de versión y entorno, inventario de 475 rutas, matriz y creación del informe. Sin hallazgos en este bloque de inventario.
- Iteración 1, bloque 2: revisión estática de backup/restore y consumidores. 3 confirmados por código, 1 pendiente. Sin cambios de producción ni ejecución de proveedores.
- Iteración 2, bloque 1: informe leído y referencia verificada; evidencia SQL dinámica de 0001 y confirmación por código de 0004 con evidencia de estados de archivo y conflicto SQL. Se conserva su identificador y la historia de reclasificación.
- Iteración 2, bloque 2: recorridos cruzados de migraciones, mensajes, cola, memoria, objetivos, cuentas y bifurcación. Ocho hallazgos nuevos (0005–0012), tres con comprobación SQL aislada. Revisión parcial de importación/exportación. No se considera finalizado el subsistema.
- Iteración 2, bloque 3: esquema DDL completo inventariado y probado en dos SQLite en memoria; revisión parcial de ambos adaptadores, compactación, exportación y corte de importación. Tres hallazgos confirmados nuevos (0013–0015) y dos pendientes (0016–0017). Sin cambios funcionales.

- Iteración 3, bloque 1: 0018–0022 confirmados por recorridos de código; 0016 conserva estado pendiente con evidencia nueva del límite de importación; siete tests Node de helpers de fase 7 correctos. Sin ejecución integral.

- Iteración 3, bloque 2: 0017 confirmado por código con pruebas aisladas de tubería y UPSERT, reclasificado a P2; 0023–0030 nuevos, 0027/0029 con SQL dinámico; revisión de capacidades, streaming, duplicados, worktree, Live Preview y QA. No se cierra pasada 1.

- Iteración 3, bloque 3: 0031–0033 confirmados, 0031 y 0032 comprobados con SQL/JS aislados; 6/6 tests de helpers de actividad. Revisión parcial de Workbench, tareas/subagentes, sincronización, cuota y notificaciones. 16 nuevas incidencias numeradas (0018–0033), 0017 reclasificada; total 32 confirmadas y 1 pendiente. Se cierra la iteración, no la primera pasada.

- Iteración 4, bloque 1: lectura acumulada completada, 0034–0036 confirmados estáticamente; 35 confirmados y 1 pendiente. Primera pasada abierta.

- Iteración 4, bloque 2: 0037–0039 confirmados por código, 38 confirmados y 1 pendiente. Hipótesis de cruce de espacio y ausencia de diagnóstico de arranque descartadas.

- Iteración 4, bloque 3: 0040 confirmado estáticamente; 39 confirmados y 1 pendiente. Reportes, distribución y accesibilidad con controles parciales documentados.

- Iteración 4, bloque 4: 0041–0042 confirmados estáticamente; total 41 confirmados y 1 pendiente. Se conserva referencia funcional verificada.

- Iteración 4, bloque 5: 0043 persistida; 42 confirmados y 1 pendiente. Controles de interfaz y rendimiento estático registrados.

- Iteración 4, bloque 6: 0044 persistida; 43 confirmados, 1 pendiente. Distribución y empaquetado contrastados estáticamente, dependencia nativa pendiente.

- Iteración 4, bloque 7: 0045 persistida; 44 confirmados y 1 pendiente. Once comprobaciones dinámicas aisladas acumuladas, incluida la de mecanismo JS de 0045; ninguna reproducción integral.

- Iteración 4, bloque 8: controles Workbench incorporados; 44 confirmados, 1 pendiente, 11 incidencias con evidencia dinámica aislada. No nuevos IDs.
- Iteración 4, bloque 9: 0046 persistida, control kill_on_drop de Workbench registrado. 45 confirmados, 1 pendiente, 12 incidencias con evidencia dinámica aislada, 0 reproducción integral.

- Iteración 4, bloque 10: controles visuales y coste estructural de historial incorporados. 45 confirmados, 1 pendiente, 12 incidencias con comprobación dinámica aislada, 0 integral.
- Iteración 4, bloque 11: persistidos controles y costes de historial/Markdown; 45 confirmados, 1 pendiente numerado, 12 comprobaciones aisladas, 0 integral.
- Iteración 4, bloque 12: evidencia previa persistida; 45 confirmados, 1 pendiente numerado, 12 comprobaciones aisladas, 0 integral. Hipótesis de respuesta exitosa obsoleta abierta, sin nuevo ID.
- Iteración 4, bloque 13: evidencias previas incorporadas; 45 confirmados, 1 pendiente numerado, 12 comprobaciones aisladas y 0 integral. Hipótesis abiertas de Job Object, orden IPC y aislamiento QA.
- Iteración 4, bloque 14: 0047 persistida y contraste de aserciones visuales/supervisión incorporado; 46 confirmados, 1 pendiente, 12 comprobaciones aisladas, 0 integral.

- Iteración 4, bloque 15: evidencias visuales y rendimiento previas incorporadas, incluida verificación Git/espacio. 46 confirmados, 1 pendiente, 12 comprobaciones aisladas, 0 integral.
- Iteración 4, bloque 16: controles previos incorporados; 46 confirmados, 1 pendiente, 12 comprobaciones aisladas, 0 integral.
- Iteración 4, bloque 17: 0048 persistida y recorrido completo de revisión de archivo contrastado; 47 confirmados, 1 pendiente, 12 comprobaciones aisladas, 0 integral. Próximo ID 0049.

- Iteración 4, bloque 18: evidencias anteriores incorporadas; 47 confirmados, 1 pendiente numerado, 12 comprobaciones aisladas, 0 integral.
- Iteración 4, bloque 19: evidencias anteriores persistidas, 47 confirmados, 1 pendiente, 12 comprobaciones aisladas, 0 integral.
- Iteración 4, bloque 20: 0049–0051 confirmadas por código; 50 confirmadas, 1 pendiente, 12 comprobaciones aisladas, 0 integral. Próximo ID 0052.

- Iteración 4, bloque 21: 0052–0053 persistidas; 52 confirmadas, 1 pendiente, 13 incidencias con evidencia dinámica aislada, 0 integral. 43 tests adicionales correctos; preflight QA sin listener verificado. Próximo ID 0054.

- Iteración 4, bloque 22: 0054 persistida; 53 confirmadas, 1 pendiente, 14 incidencias con evidencia dinámica aislada, 0 integral. 4/4 tests adicionales y prueba directa del parser. Próximo ID 0055.

- Iteración 5, bloque 23: 0055–0058 documentadas; 57 confirmadas, 1 pendiente, 15 contrastes aislados, 0 integral. Siguiente ID 0059. Ampliación de adjuntos/import/export y recorrido de selección. QA y preferencias aún pendientes de este turno.

- Iteración 5, bloque 24: 0059 confirmada, ampliados 0007 y 0047, 58 confirmadas, 1 pendiente, 15 contrastes aislados, 0 integral. QA real bloqueada por perfil externo/no acreditado y arranque automático de CLI. Mascota: revisión inicial completa, no validación visual. Próximo ID 0060.

- Iteración 5, bloque 25: 0060 confirmada, 0059 contrastada de forma aislada, 59 confirmadas, 1 pendiente, 17 contrastes aislados, 0 integral; 7/7 tests mascota adicionales. Distribución y Worker revisados; updater upstream y QA real pendientes. Próximo ID 0061.

- Iteración 5, bloque 26: 0061 confirmada y contrastada, 60 confirmadas, 1 pendiente, 18 contrastes aislados, 0 integral. Revisión adicional del recorrido de tareas/métricas, compatibilidad de prompts, scripts raíz, mock IPC y tests de regresión. Próximo ID 0062.

- Iteración 5, bloque 27: 0062–0064 confirmadas, 63 confirmadas, 1 pendiente, 19 contrastes aislados, 0 integral. Recorridos Git/IPC/DB y frontend; próxima 0065.

- Iteración 5, bloque 28: 0065 confirmada y contrastada, 64 confirmadas, 1 pendiente, 20 contrastes aislados, 0 integral. Búsqueda, paleta, navegación y viabilidad de navegador revisadas; alternativa visual no ejecutada. Próxima 0066.

- Iteración 5, bloque 29: 0066–0067 confirmadas; 66 confirmadas, 1 pendiente, 22 contrastes aislados, 0 integral. Permisos/revisión/capacidades y módulos auxiliares revisados. Próximo ID 0068.

- Validación de cierre de esta ejecución (sesión 43812, exit 0): 17 secciones, 67 IDs consecutivos, 66 confirmadas (0/6/35/25/0), única pendiente 0016, categorías exhaustivas sin duplicados, 22 contrastes aislados, 0 integral, 42 grupos y 475 rutas del tag (I=34/R=419/C=22 por grupo, no cobertura efectiva), bloques 23–29 conservados, siguiente 0068. HEAD y tag intactos; diff --check vacío; solo informe sin versionar; tres documentos preexistentes de diferencia frente al tag. Espacio libre C=36479152128 bytes, G=34655191040 bytes. Sin procesos de prueba activos, instalaciones, recompilaciones ni modificaciones funcionales. Pasada 1 abierta.

- Iteración 6, bloque 30: 0068 confirmada estáticamente; 67 confirmadas, 1 pendiente, 22 contrastes aislados, 0 integral. Preflight worktrees y Workbench/navegación ampliados. Siguiente ID 0069.

- Iteración 6, bloque 31: 0069 confirmada; ampliación 0065, 68 confirmadas, 1 pendiente, 22 contrastes aislados, 0 integral. Compositor/menús y worker host recorridos. Próximo ID 0070.

- **Iteración 6, bloque 32:** persistencia de sesiones/cola/steering, preguntas y pruebas de planificación; 0070 P3. 69 confirmadas, 22 contrastes aislados, 0016 pendiente. Sin ejecución de CLI o cambios funcionales.

- **Iteración 6, bloque 33:** QA residual de cola/recuperación, consumidor QueueTray y build portable; 0071 P3, ampliación de 0047 y ubicación de ampliación 0065. 70 confirmadas, 22 contrastes aislados, 0016 pendiente. Sin ejecución de arneses.

- Validación administrativa de cierre de esta ejecución (sesión 78532, exit 0): 17 secciones; IDs 0001–0071 consecutivos, 70 confirmadas, 0016 pendiente; distribución 0/6/36/28/0, categorías exhaustivas sin duplicados, 22 contrastes aislados previos y 0 reproducciones integrales. Matriz 42 grupos y 475 rutas del tag (I=34/R=419/C=22 por pertenencia a grupos, no cobertura efectiva). Bloques 30–33 conservados; siguiente 0072. HEAD efd867b7d4107e3bf203272c5fb968a8fd23466d, tag 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e; únicos cambios HEAD frente a tag: tres documentos de publicación ya acreditados. git status solo informe sin versionar, diff --check vacío. Espacio libre C=36482412544 bytes, G=34658291712 bytes. No se iniciaron procesos de aplicación, CLI, servidor, navegador, worker ni compilación; no se ejecutaron pruebas nuevas, al no haberse encontrado en estos recorridos una prueba existente segura que resolviera los escenarios nuevos sin repetir contrastes o iniciar arneses bloqueados. Primera pasada abierta, Etapa B no iniciada.

- Iteración 7, bloque 34: 0069 contrastada en aislamiento; 70 confirmadas, 23 contrastes aislados, 0016 pendiente. No modificaciones funcionales.

- Iteración 7, bloque 35: 0072 P2, 71 confirmadas, 24 contrastes aislados, 0016 pendiente; memoria/contexto ampliados.

- Iteración 7, bloque 36: 0073 P3 y 0074 P2; 73 confirmadas, 26 contrastes aislados, 0016 pendiente. Editor de cola recorrido completo para ambos mecanismos; migraciones históricas pendientes.

- Iteración 7, bloque 37: 0075 P3, 74 confirmadas, 27 contrastes aislados, 0016 pendiente; compatibilidad de cola histórica contrastada estáticamente, lectura de tests de migración ampliada.

- Iteración 7, bloque 38: 0076 P3, 75 confirmadas, 28 contrastes aislados, 0016 pendiente; lifecycle gráfico documentado, sin reproducción nativa.

- Iteración 7, bloque 39: 0077 P3, 76 confirmadas, 29 contrastes aislados; se actualiza objetivo a una sola pasada integral y comprobaciones específicas posteriores de rendimiento/interfaz.

- Iteración 7, bloque 40: 0078 P3; 77 confirmadas, 30 contrastes aislados. Decisión definitiva: detener al finalizar pasada única con consolidación y escenarios; no empezar comprobaciones específicas de rendimiento/interfaz sin nuevas instrucciones.

- Iteración 7, bloque 41: 0079 P3; 78 confirmadas, 31 contrastes aislados, 0016 pendiente. Eventos/avisos revisados, límites nativos y carreras de hidratación no acreditadas.

- Iteración 7, bloque 42: 0080 P2 estática, 79 confirmadas, 31 contrastes aislados; se cierra identidad/retirada estática residual, no se ejecutan Git mutante ni pruebas externas.

- Iteración 7, bloque 43: persistencia de objetivo y retirada histórica revisadas; 0012 ampliada con nueve aserciones, sin ID adicional. 79 confirmadas, 31 incidencias con contraste aislado, 0016 pendiente.

- Iteración 7, bloque 44: 0081 y 0082 P3 estáticas; ampliación 0047, 81 confirmadas, 31 incidencias con contraste aislado; scripts inspeccionados sin ejecución. Mantener 0016 pendiente.

- Iteración 7, bloque 45: familia de protocolos históricos de planificación/instrucciones y mock revisada; 0082 ampliada y contrastada, 81 confirmadas, 32 incidencias con contraste aislado, 0016 pendiente; sin nuevos IDs.

- Iteración 7, bloque 46: 0083 P2 estática; 82 confirmadas, 32 incidencias con contraste aislado, 0016 pendiente. Errores y acciones auxiliares revisados.

- Iteración 7, bloque 47: familia de configuración, lockfiles, capabilities y overlays QA revisada; sin nuevo ID, 82 confirmadas, 32 incidencias con contraste aislado, 0016 pendiente.

## 17. Cola histórica de cobertura y cierre
Referencia histórica anterior al cierre de la cola: pasada 1, iteración 7 (bloques 1–47 registrados), próximo ID entonces DUO-AUD-0084: bloque 48, familia shell/UI auxiliar (Intro.tsx, introTiming.ts/test, SupportLink.tsx, lib/support.ts, AgentGlyph.tsx, ErrorBoundary.tsx, Tooltip.tsx, SessionDialogHost.tsx, DistributionDialog.tsx), después widgets/visual, estilos y QA residual; identidad Windows real diferida; zoom nativo pendiente; medición gráfica y fallos Canvas nativos pendientes; migraciones: objetivo concurrente contrastado por SQL modelado en 0012, retirada histórica revisada estáticamente; validación Rust pendiente; navegador simulado sin motor local acreditado; ampliar primero áreas poco examinadas (scripts de arranque/toolchain y QA 1–5, exportación/importación, fondos y licencias, preferencias de agentes, identidad de sesiones, tareas/subagentes, recursos y estilos aún parciales), no reiterar hallazgos ya comprobados sin evidencia nueva. Mantener pendientes Workbench/archivos y Live Preview (diffs, enlaces y carreras de rutas, límites, CDP y orígenes, ventanas independientes, permisos IPC, sincronización y cierre de espacio), proyectos/worktrees y notificaciones. Completar las ramas aún parciales del motor: permisos, identidad real tras cambio de login en un mismo perfil, eventos tardíos/duplicados y cancelación combinada, cola, Context Engine, tareas/subagentes, comandos rápidos y revisión, consumidores de Activity Center. 0016 pendiente de evidencia del protocolo al omitir ancla, no inferirla de mocks. Revisar QA fases 1–5 y escenarios adversos de fases 6–7 sin invocar proveedor ni crear commits; priorizar fixtures puros existentes. Mantener abiertas migraciones históricas, exportación, seguridad, concurrencia, persistencia, Graphite Glass, accesibilidad, rendimiento, arquitectura, integración, pruebas, dependencias y distribución. No declarar la pasada 1 completa.


**Cola de cobertura nominal histórica (bloque 47):** las 87 rutas siguientes quedaron examinadas en los bloques 48–52. Se conserva la lista original para trazabilidad. La revisión de fragmentos previamente parciales se contrasta por separado.

- src/ (57 candidatos): `src/components/chat/AgentActivity.tsx`, `src/components/chat/Markdown.widgets.test.tsx`, `src/components/composer/ComposerSuggestions.test.ts`, `src/components/composer/primaryAction.test.ts`, `src/components/livepreview/PreviewRefChips.tsx`, `src/components/settings/BackgroundControls.tsx`, `src/components/shell/introTiming.test.ts`, `src/components/visual/MermaidCanvas.tsx`, `src/components/widgets/WidgetControl.tsx`, `src/components/widgets/WidgetPreview.tsx`, `src/components/widgets/WidgetRenderer.tsx`, `src/components/widgets/widget-view.css`, `src/components/widgets/widget.css`, `src/components/widgets/widgetText.ts`, `src/hooks/useLayout.test.ts`, `src/i18n/backend.ts`, `src/lib/activity.test.ts`, `src/lib/appearance.ts`, `src/lib/backdrop.test.ts`, `src/lib/background.test.ts`, `src/lib/background.ts`, `src/lib/catalog.test.ts`, `src/lib/context.test.ts`, `src/lib/distribution.ts`, `src/lib/format.test.ts`, `src/lib/hues.test.ts`, `src/lib/hues.ts`, `src/lib/insights.test.ts`, `src/lib/interactions.test.ts`, `src/lib/livePreview.test.ts`, `src/lib/motion.ts`, `src/lib/visual/diagramViewport.test.ts`, `src/lib/visual/diagramViewport.ts`, `src/lib/visual/html.test.ts`, `src/lib/visual/tool.test.ts`, `src/lib/visual/tool.ts`, `src/lib/visual/types.test.ts`, `src/lib/widgets/contract.ts`, `src/lib/widgets/model.test.ts`, `src/lib/widgets/model.ts`, `src/lib/widgets/security.test.ts`, `src/lib/widgets/validate.ts`, `src/state/settingsSection.test.ts`, `src/styles/activity-center.css`, `src/styles/background-settings.css`, `src/styles/context.css`, `src/styles/control-center.css`, `src/styles/conversation.css`, `src/styles/decisions.css`, `src/styles/distribution.css`, `src/styles/live-preview.css`, `src/styles/markdown.css`, `src/styles/mascot.css`, `src/styles/productivity.css`, `src/styles/settings-dialog.css`, `src/styles/tokens.css`, `src/styles/visual.css`.

- src-tauri/src/ (1 candidatos): `src-tauri/src/live_preview/cdp.rs`.

- scripts/qa/ (29 candidatos): `scripts/qa/activity-qa-helpers.mjs`, `scripts/qa/activity-webview.mjs`, `scripts/qa/art-shots.mjs`, `scripts/qa/background-bundle.mjs`, `scripts/qa/background-fixture.mjs`, `scripts/qa/background-webview.mjs`, `scripts/qa/beta2-build.mjs`, `scripts/qa/beta2-webview.mjs`, `scripts/qa/composer-shots.mjs`, `scripts/qa/execution-queue-steer-real.mjs`, `scripts/qa/interactive-views-content.mjs`, `scripts/qa/interactive-views-webview.mjs`, `scripts/qa/mascot-states.mjs`, `scripts/qa/pattern-review.mjs`, `scripts/qa/pattern-webview.mjs`, `scripts/qa/personal-beta-lifecycle.mjs`, `scripts/qa/planning-real-claude.mjs`, `scripts/qa/planning-shots.mjs`, `scripts/qa/rc1-lifecycle.mjs`, `scripts/qa/studio-persistencia.mjs`, `scripts/qa/visual-previews-bundle.mjs`, `scripts/qa/visual-previews-content.mjs`, `scripts/qa/visual-previews-selector.mjs`, `scripts/qa/visual-previews-webview.mjs`, `scripts/qa/visual-scenes.mjs`, `scripts/qa/visual-webview.mjs`, `scripts/qa/workbench-agent.mjs`, `scripts/qa/workbench-build.mjs`, `scripts/qa/workbench.mjs`.
 
## 18. Consolidación de cobertura nominal y estado al cierre de esta ejecución

**Estado: primera y única pasada de código completada; Etapa A cerrada.** Los 87 candidatos de la cola del bloque 47 se examinaron en los bloques 48–52; los bloques 53–54 completaron contratos y recorridos previamente parciales. La conciliación detectó otros 48 archivos con fragmentos de revisión estática insuficientemente acreditados; los bloques 55–57 cerraron esos tramos. No queda ninguna ruta propia relevante pendiente de revisión estática según el inventario y el registro acumulado.

Inventario exacto del tag: 475 rutas. C = 364 rutas de código/configuración/pruebas revisadas; R = 0 con revisión parcial; P = 0 pendientes nominales; X = 111 recursos, documentación o datos de referencia excluidos de revisión línea por línea. C no significa ausencia de defectos ni prueba de todos los comportamientos. La clasificación es documental, no una medición automática de líneas revisadas. Las comprobaciones dinámicas diferidas constituyen un eje separado, no convierten un C en R. 

### 18.1 Registro nominal por ruta del tag

| Estado | Ruta | Evidencia/limitación |
|---|---|---|
| X | .github/FUNDING.yml | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | .github/ISSUE_TEMPLATE/bug_report.yml | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | .github/ISSUE_TEMPLATE/config.yml | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | .github/ISSUE_TEMPLATE/feature_request.yml | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | .github/PULL_REQUEST_TEMPLATE.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| C | .github/workflows/ci.yml | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | .github/workflows/release.yml | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | .gitignore | Revisión estática registrada en bloques 1–57; dinámica separada. |
| X | AGENTS.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | CHANGELOG.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | CLAUDE.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | CODE_OF_CONDUCT.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | CONTRIBUTING.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | LICENSE | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | README.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | SECURITY.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | THIRD_PARTY_NOTICES.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | assets/brand/app-icon-1024.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | assets/brand/duovra-icon-256.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | assets/brand/duovra-icon-32.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | assets/brand/duovra-icon-light-256.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | assets/brand/duovra-icon-light.svg | Recursos gráficos/licencias de recursos, inventariados. |
| X | assets/brand/duovra-icon-small.svg | Recursos gráficos/licencias de recursos, inventariados. |
| X | assets/brand/duovra-icon.svg | Recursos gráficos/licencias de recursos, inventariados. |
| X | assets/brand/duovra-mark-light.svg | Recursos gráficos/licencias de recursos, inventariados. |
| X | assets/brand/duovra-mark.svg | Recursos gráficos/licencias de recursos, inventariados. |
| X | assets/brand/duovra-wordmark-light.svg | Recursos gráficos/licencias de recursos, inventariados. |
| X | assets/brand/duovra-wordmark.svg | Recursos gráficos/licencias de recursos, inventariados. |
| X | assets/references/README.md | Recursos gráficos/licencias de recursos, inventariados. |
| X | docs/README.es.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/RELEASE-WEB-SYNC.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/activity-instructions.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/agent-capabilities.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/agent-integration.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/architecture.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/background-customization.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/compatibility.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/context-engine.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/control-center.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/design-references.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/design-system.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/distribution.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/execution-queue.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/interactive-views.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/live-preview.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/performance.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/planning.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/project-overview.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/qa/agent-insights.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/qa/manual-1.0.2.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/qa/studio.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/qa/test-model-policy.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/qa/visual-previews.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/qa/workbench.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/release-0.6.0-rc1.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/release-1.0.0.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/release-1.0.11-validation.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/release-1.0.11-web-plan.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/screenshots/1.0.0/appearance.png | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/screenshots/1.0.0/conversation.png | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/screenshots/1.0.10/agents.webp | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/screenshots/1.0.10/appearance.webp | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/screenshots/1.0.10/conversation.webp | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/screenshots/1.0.10/duovra-hero.webp | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/screenshots/1.0.10/live-inspector.gif | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/screenshots/1.0.10/live-preview.webp | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/screenshots/1.0.10/switch-agent.gif | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/screenshots/1.0.10/workbench.webp | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/screenshots/1.0.10/worktrees.webp | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/security/glib-1.0.0-review.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/session-manager.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/skills.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/tooling.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/visual-technology.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| X | docs/worktrees.md | Documentación, licencias o plantillas; contratos relevantes consultados. |
| C | index.html | Revisión estática registrada en bloques 1–57; dinámica separada. |
| X | package-lock.json | Datos generados, diccionario o fixture; revisión estructural, no línea por línea. |
| C | package.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| X | public/backgrounds/ambient.webp | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/backgrounds/minimal.webp | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/backgrounds/original.webp | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/backgrounds/particles.webp | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/backgrounds/waves.webp | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/licenses/Background-image-codecs.txt | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/licenses/ELK-EPL-2.0.md | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/licenses/Geist-Mono-OFL.txt | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/licenses/Geist-OFL.txt | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/licenses/MPL-2.0.txt | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/licenses/Mermaid-MIT.txt | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/licenses/Visual-effects-MIT.txt | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/licenses/WebView2-SDK-LICENSE.txt | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/licenses/WebView2-SDK-NOTICE.txt | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/licenses/parse5-MIT.txt | Recursos gráficos/licencias de recursos, inventariados. |
| X | public/third-party-notices.txt | Recursos gráficos/licencias de recursos, inventariados. |
| C | scripts/brand.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/cargo-env.sh | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/link-skills.ps1 | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/personal-beta-config.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/activity-qa-helpers.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/activity-qa-helpers.test.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/activity-webview.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/agent-capabilities-webview.mjs | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | scripts/qa/agent-experience-tauri.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/agent-insights-tauri.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/agent-insights-webview.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/art-shots.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/background-build.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/background-bundle.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/background-fixture.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/background-tauri.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/background-webview.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/beta2-build.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/beta2-tauri.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/beta2-webview.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/check-test-models.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/composer-motion.mjs | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | scripts/qa/composer-shots.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/context-engine-webview.mjs | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | scripts/qa/context-settings-webview.mjs | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | scripts/qa/control-claude-protocol.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/control-codex-protocol.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/control-mock-apis.mjs | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | scripts/qa/control-webview.mjs | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | scripts/qa/distribution-server.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/distribution-webview.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/execution-queue-agent.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/execution-queue-build.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/execution-queue-steer-real.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/execution-queue-tauri.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/execution-queue-webview.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/instructions-claude-protocol.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/instructions-codex-protocol.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/interactive-views-content.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/interactive-views-tauri.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/interactive-views-webview.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/mascot-states.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/notification-tap.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/pattern-build.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/pattern-review.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/pattern-tauri.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/pattern-webview.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/personal-beta-lifecycle.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/phase6-visual-corrections.mjs | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | scripts/qa/phase7-integration-helpers.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/phase7-integration-helpers.test.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/phase7-integration.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/planning-claude-protocol.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/planning-codex-protocol.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/planning-mock-apis.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/planning-real-claude.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/planning-restart-check.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/planning-shots.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/planning-webview.mjs | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | scripts/qa/rc1-lifecycle.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/rc1-tauri.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/session-manager-webview.mjs | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | scripts/qa/shot.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/studio-codex-fixture.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/studio-persistencia.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/studio-tauri.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/studio.mjs | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | scripts/qa/update-flow-build.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/update-flow-lifecycle.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/update-flow-webview.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/visual-previews-bundle.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/visual-previews-content.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/visual-previews-selector.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/visual-previews-tauri.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/visual-previews-webview.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/visual-scenes.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/visual-webview.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/webview.mjs | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | scripts/qa/workbench-agent.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/workbench-build.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/workbench-tauri.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/qa/workbench.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/release/build-windows.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/release/dependency-notices.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | scripts/tauri.mjs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | services/bug-reports/schema.sql | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | services/bug-reports/worker.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | services/bug-reports/wrangler.example.jsonc | Revisión estática registrada en bloques 1–57; dinámica separada. |
| X | src-tauri/Cargo.lock | Datos generados, diccionario o fixture; revisión estructural, no línea por línea. |
| C | src-tauri/Cargo.toml | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/build.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/capabilities/default.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/capabilities/live-preview-bar.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| X | src-tauri/icons/128x128.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/128x128@2x.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/32x32.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/64x64.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/Square107x107Logo.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/Square142x142Logo.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/Square150x150Logo.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/Square284x284Logo.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/Square30x30Logo.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/Square310x310Logo.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/Square44x44Logo.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/Square71x71Logo.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/Square89x89Logo.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/StoreLogo.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/app-icon.png | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/icon.icns | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/icon.ico | Recursos gráficos/licencias de recursos, inventariados. |
| X | src-tauri/icons/icon.png | Recursos gráficos/licencias de recursos, inventariados. |
| C | src-tauri/src/agents/capabilities.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/agents/claude.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/agents/codex.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/agents/context.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/agents/insights.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/agents/interact.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/agents/mod.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/agents/queue.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/agents/shared_context.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/agents/steer.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/background_images.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/backup.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/commands.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/db.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/db/background_images.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/db/fixtures/schema-1.0.10.sql | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/db/insights.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/db/instructions.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/db/interactions.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/db/memory.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/db/prompts.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/db/queue.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/db/sessions.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/db/worktrees.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/detect.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/distribution.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/export.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/importer.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/lib.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/live_preview/cdp.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/live_preview/inspector.js | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/live_preview/mod.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/live_preview/server.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/main.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/notify.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/util.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/workspace.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/src/worktrees.rs | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/tauri.conf.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/windows-app.manifest | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src-tauri/windows-manifest.rc | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/App.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| X | src/assets/duovra-mark.svg | Recursos gráficos/licencias de recursos, inventariados. |
| C | src/components/activity/ActivityCenter.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/chat/AgentActivity.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/chat/ChatView.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/chat/ConversationSearch.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/chat/Interactions.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/chat/Markdown.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/chat/Markdown.widgets.test.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/chat/Messages.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/chat/TimelineItems.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/chat/TurnActivity.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/composer/Composer.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/composer/ComposerSuggestions.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/composer/ComposerSuggestions.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/composer/EffortMenu.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/composer/GoalCapsule.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/composer/ModelPicker.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/composer/PermissionMenu.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/composer/QueueTray.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/composer/ReviewPopover.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/composer/primaryAction.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/composer/primaryAction.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/context/ContextDialogs.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/context/ContextIndicator.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/context/MessageMenu.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/distribution/Distribution.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/distribution/DistributionDialog.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/distribution/ReportDialog.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/distribution/UpdateScreen.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/livepreview/LivePreview.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/livepreview/LivePreviewBar.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/livepreview/PreviewRefChips.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/livepreview/PreviewTools.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/livepreview/previewEvents.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/mascot/Mascot.test.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/mascot/Mascot.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/mascot/MascotHost.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/mascot/engine/brain.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/mascot/engine/characters.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/mascot/engine/kit.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/mascot/engine/loop.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/mascot/engine/states.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/panel/DiffParts.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/panel/RightPanel.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/panel/TurnInsights.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/panel/WorkbenchTabs.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/panel/WorkspaceViews.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/projects/ProjectsView.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/sessions/SessionDialogHost.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/sessions/SessionDialogs.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/sessions/sessionActions.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/settings/AgentCapabilities.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/settings/BackgroundControls.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/settings/BackgroundSettings.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/settings/ContextSettings.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/settings/SettingsView.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/settings/UsageDashboard.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/shell/Background.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/shell/Intro.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/shell/TitleBar.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/shell/WindowControls.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/shell/introTiming.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/shell/introTiming.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/sidebar/Sidebar.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/sidebar/SupportLink.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/ui/AgentGlyph.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/ui/CommandPalette.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/ui/Controls.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/ui/Dialog.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/ui/ErrorBoundary.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/ui/Popover.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/ui/PopupSurface.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/ui/Tooltip.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/ui/usePopupMotion.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/visual/ExpandedVisual.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/visual/MermaidCanvas.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/visual/VisualCanvas.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/visual/VisualViewer.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/visual/useVisual.ts | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/widgets/InteractiveFence.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/widgets/WidgetControl.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/widgets/WidgetData.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/widgets/WidgetPreview.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/widgets/WidgetRenderer.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/widgets/WidgetViewer.tsx | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/components/widgets/widget-view.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/widgets/widget.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/widgets/widgetText.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/worktrees/WorktreeDialogs.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/components/worktrees/worktreeActions.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/dev/mockTauri.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/hooks/useActivity.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/hooks/useAgentCatalog.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/hooks/useAppearance.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/hooks/useLayout.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/hooks/useLayout.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/hooks/usePreferences.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/i18n/backend.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| X | src/i18n/en.ts | Datos generados, diccionario o fixture; revisión estructural, no línea por línea. |
| C | src/i18n/i18n.test.ts | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/i18n/index.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/actions.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/activity.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/activity.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/activityCenter.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/activityCenter.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/agentErrors.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/agentErrors.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/appearance.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/attachments.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/attachments.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/backdrop.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/backdrop.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/background.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/background.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/backgroundImages.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/backups.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/backups.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/catalog.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/catalog.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/commands.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/commands.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/context.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/context.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/conversationFind.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/conversationFind.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/diff.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/diff.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/distribution.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/events.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/field/field.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/field/field.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/field/field.worker.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/field/host.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/format.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/format.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/fuzzy.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/highlight.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/hues.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/hues.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/insights.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/insights.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/interactions.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/interactions.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/ipc.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/livePreview.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/livePreview.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/modelGroups.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/modelGroups.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/motion.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/nativeNotices.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/nativeNotices.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/permissions.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/permissions.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/report.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/report.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/stats.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/stats.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/support.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/tauriTransport.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/textCache.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/textCache.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/turnActivity.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/turnActivity.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/types.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/viewport.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/visual/diagramViewport.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/visual/diagramViewport.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/visual/html.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/visual/html.ts | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/lib/visual/mermaid.ts | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/lib/visual/render.ts | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/lib/visual/staticCss.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/visual/svg.ts | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/lib/visual/tabs.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/visual/tool.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/visual/tool.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/visual/types.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/visual/types.ts | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/lib/widgets/contract.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/widgets/model.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/widgets/model.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/widgets/security.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/widgets/validate.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/widgets/view.ts | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/lib/windowPresence.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/workbenchTabs.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/workbenchTabs.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/lib/worktrees.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/main.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/state/activityCenter.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/state/backgroundNavigation.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/state/backgroundPreferences.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/state/composerSelection.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/state/context.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/state/livePreview.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/state/provisionalConversations.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/state/queueEvents.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/state/settingsSection.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/state/store.ts | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/state/worktreeSpaces.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/activity-center.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/background-settings.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/composer.css | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/styles/context.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/control-center.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/controls.css | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/styles/conversation.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/decisions.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/distribution.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/globals.css | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/styles/graphite.css | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/styles/live-preview.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/markdown.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/mascot.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/panel.css | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/styles/productivity.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/settings-dialog.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/settings.css | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/styles/shell.css | Cobertura residual cerrada en bloques 55–57, junto con evidencia anterior; dinámica separada. |
| C | src/styles/tokens.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/styles/visual.css | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/test/aud001-repro.test.tsx | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | src/test/effectCleanup.test.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| X | src/test/fixtures/claude-catalog-2.1.316.json | Datos generados, diccionario o fixture; revisión estructural, no línea por línea. |
| C | src/test/locale.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | tsconfig.json | Revisión estática registrada en bloques 1–57; dinámica separada. |
| C | vite.config.ts | Revisión estática registrada en bloques 1–57; dinámica separada. |

### 18.2 Incidencias consolidadas

- 86 confirmadas por código: P0 0, P1 6, P2 42, P3 38, P4 0. De ellas, 32 tienen contrastación dinámica aislada registrada anteriormente; 54 solo estática. No hay reproducción integral certificada. Se conserva 0016 como única hipótesis numerada pendiente (semántica nativa de continuación/importación sin ancla); no se sustituye evidencia real por mocks. Cero incidencias numeradas descartadas; las hipótesis descartadas se conservan en §11.
- Nuevas en esta ejecución: 0084 (P2, resultado de registro de eventos/permiso CDP no propagado), 0085 (P3, referencias remotas del inspector sin liberación), 0086 (P3, colisión CSS de contadores), 0087 (P2, saneamiento incompleto del HTML y atributos adjuntados por el usuario). Las comprobaciones nativas/visuales correspondientes quedan diferidas. No se afirma concesión real de permisos, fuga cuantificada ni exfiltración automática.
- Se conserva la numeración y se amplían 0047 (aislamiento previo de QA), 0053 (localización), 0082 (oráculos de QA), sin crear duplicados. Siguiente identificador disponible: DUO-AUD-0088. No se han ejecutado nuevas pruebas de proveedor, WebView2, carga o rendimiento.

### 18.3 Riesgos comunes y orden recomendado de corrección (futura etapa)

1. Aislamiento y seguridad del entorno de pruebas (0047, 0082), como requisito previo para reproducir incidencias dinámicas; límites de permisos, privacidad y exposición (0066, 0083, 0084, 0087).
2. P1 de restauración y persistencia (0001, 0004, 0009): conservar estados y datos recuperables antes de declarar éxito, con transacciones y recuperación verificable.
3. P1 de identidad y transporte (0007, 0013, 0027): capturar cuenta/espacio de trabajo antes de operaciones asíncronas, correlacionar aceptación y distinguir incertidumbre, comprobar identidad de worktree. Reutilizar esta base para cola, eventos tardíos, sesiones y permisos.
4. Ciclo de vida y concurrencia P2: memoria/contexto, compactación, planes, cancelaciones, borradores, procesos/servidores, notificaciones y distribución; agrupar correcciones por los recorridos de §14–15, verificar escenarios de fallo y evitar repetir soluciones.
5. P3 funcionales, accesibilidad, localización, visualización y límites estructurales. Unificar nombres de estilos y claves de traducción, sin introducir rediseños. Valorar impacto real de recursos/latencia únicamente tras medición.

### 18.4 Escenarios a reservar para auditoría de rendimiento

- Historiales largos, streaming y salidas de herramientas: crecimiento de memoria, número de renderizados, copias de texto, persistencia de checkpoints (0079 y 0011). Medir en fixtures aislados.
- Fondo/mascota: idle, minimización, restauración, ventanas y DPI diferentes, patrones ASCII/soft/dots, caché de atlas (0076). Contrastar CPU/GPU, RAM y tiempos de frames contra baseline reproducible.
- Live Preview: rotación de espacios, detach/attach, inspecciones repetidas (0085), tráfico de consola/red (0045), ciclo de procesos (0028/0038/0041). Confirmar liberación de objetos y procesos, sin acceso a servicios personales.
- Workbench, búsqueda y archivos grandes, árboles Git y worktrees: latencia, cancelación, retención y límites, con repositorios sintéticos. Separar proceso principal, renderer y auxiliares.

### 18.5 Escenarios a reservar para auditoría visual y funcional

- Estados de ventanas, navegación, foco, teclado y menús, zoom/DPI (0043, 0049, 0077), colisión de contador (0086), idiomas (0053), estados vacíos, errores, esperas y tamaños estrechos.
- Live Preview: aislamiento de ventana, origen y permisos, overlays nativos, saneamiento de campos/URLs con fixtures sin secretos (0084/0087), captura y navegación.
- Cambios de agente/cuenta, recuperación, cola, cancelaciones, aprobación y planes, Context Engine, tareas/subagentes, Workbench, worktrees y notificaciones tardías, con mocks/QA inequívocamente aislados. La hipótesis 0016 necesita autorización específica de verificación del protocolo real.
- Los resultados de rendimiento y visuales no se han obtenido en Etapa A; no se usan como evidencia de conformidad.

### 18.6 Declaración de estado y limitaciones

La primera y única pasada integral de código está completa en el alcance estático autorizado. Evidencia: 57 bloques conservados, cierre de los 87 candidatos originales y los 48 residuales posteriores, matriz nominal de 475 rutas del tag (364 revisadas, 111 exclusiones justificadas, 0 parciales y 0 pendientes), 86 incidencias confirmadas por código y una hipótesis 0016 separada. La cobertura se acredita mediante las lecturas y contratos documentados; no es una medición automática de cada línea ni una certificación de ausencia de errores. Persisten las limitaciones dinámicas: 32 contrastes aislados anteriores, ninguna reproducción integral certificada, protocolo nativo sin ancla, proveedores reales, comportamiento WebView2, rendimiento y accesibilidad visual sin validar en esta etapa. Se detiene la auditoría de código, sin segunda pasada, correcciones ni inicio de las auditorías posteriores.


## 19. Etapa B — Auditoría de rendimiento y consumo de recursos (27/11/2026)

### 19.1 Alcance y estado de cierre

Resultado: batería parcial de mediciones reales de componentes, ejecutada en el equipo de referencia; integración nativa bloqueada. No se certifica el rendimiento de la aplicación distribuida. Se conservan íntegramente los apartados 1–18 y la cobertura estática de A; no se repite la auditoría general ni se corrige código. Referencia publicada v1.0.11, commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e; HEAD del worktree efd867b7d4107e3bf203272c5fb968a8fd23466d, sin diferencias respecto del tag en src, src-tauri, scripts y manifiestos npm al inicio. Las mediciones se refieren a esos componentes. No se ejecutaron proveedores, modelos, scripts de integración no acreditados, ni la aplicación nativa.

Evidencia persistente: output/qa/perf-stage-b/ (ignorado por Git). Código del arnés microbench.mjs, run-state.mjs, run-state.test.mjs, resource-probes.mjs y graphics-probe.mjs; baseline system-baseline.json; resultados íntegros y fixtures SQLite exclusivamente sintéticos. Ensayo 1: micro-2026-11-27T17-44-53-536Z/measurements.json: **ejecución fallida/incompleta**, pese a exit 0 del arnés anterior; solo diff válido, SQL column index out of range y AssertionError de streaming por CRLF son fallos del arnés, no omisiones preventivas ni defectos de Duovra. Ensayo 2: micro-2026-11-27T17-45-13-412Z/measurements.json (tres secciones completadas, skipped vacío; UPDATE de intervalo mixto, véase 19.5). Se preservan ambos JSON originales. Complementos con estado explícito completed y exit 0: micro-2026-11-27T17-53-25-916Z/measurements.json (solo UPDATE corregido); resources-2026-11-27T17-54-01-131Z/measurements.json (presencia, atlas/layout y cajón Live Preview); graphics-2026-11-27T17-54-39-715Z/measurements.json (mascota y máscaras dots). No se repitieron las mediciones satisfactorias.

### 19.2 Entorno efectivo, referencia previa y criterio de parada

| Característica | Observación |
|---|---|
| CPU | Intel Core i7-8550U, 4 núcleos / 8 procesadores lógicos |
| RAM | 8.494.747.648 bytes físicos (~8.101 MiB), memoria gráfica compartida |
| SO | Windows 11 Pro, 10.0.26300, build 26300 |
| GPU | Intel UHD Graphics 620, controlador 31.0.101.2137 |
| Pantalla | 1366 × 768; DPI efectivo no medido |
| Energía | Equilibrado, GUID 381b4222-f694-41f0-9685-ff5bb260df2e |
| Disco disponible inicial | C: 25.856.798.720 bytes; G: 24.563.957.760 bytes |
| Herramientas | PowerShell/CIM, Node v22.15.0, performance.now(), process.memoryUsage(), node:sqlite 3.49.1 |
| WebView2 / configuración gráfica | Versión efectiva, composición y motores GPU no medidos |
| Compilación | Solo se encontró target/debug con duovra.exe de 409.064.645 bytes; identidad de QA de ese ejecutable no acreditada. No ejecutado. Sin binario release aislado en el worktree. Microbench Node, no build debug/release de Tauri. |

Muestra inicial CIM: CPU total 100 %, RAM libre 498.980 KiB (~487 MiB). Serie posterior antes de las mediciones, 8 muestras a intervalos de aproximadamente 1 s (17:43:39–17:43:46 UTC), datos brutos en system-baseline.json:

| Indicador del sistema completo | Media | Mediana | Mínimo | Máximo |
|---|---:|---:|---:|---:|
| CPU (%) | 62,25 | 60 | 26 | 97 |
| RAM libre (MiB) | 493,1 | 522,5 | 238 | 671 |

Las muestras de RAM libre posteriores variaron entre ~571 y 902 MiB; última comprobación 571 MiB. El host ya estaba bajo presión, sin atribución causal a Duovra ni inspección de perfiles personales. Los tiempos de microbench son reales en este estado, no baseline estable de máquina ociosa. El arnés tiene parada por RAM libre inferior a 350 MiB antes de secciones/muestras (no monitor continuo). Se decidió no añadir una compilación Rust/Vite ni WebView2 a esta carga. Para próxima medición nativa, criterio operativo provisional: al menos 1,5 GiB disponibles sostenidos y CPU de fondo estable (idealmente inferior al 50 % durante 30–60 s), verificación de espacio y parada ante presión creciente; no son requisitos mínimos del producto ni estimaciones de su consumo. No se finalizó ningún proceso ajeno.

### 19.3 Seguridad y aislamiento: resultado del preflight (0047, 0082)

La condición de autorización nativa NO está satisfecha. Se revisaron exclusivamente los puntos necesarios para el preflight, sin segunda pasada general:

- src-tauri/src/lib.rs:27–32,60–86: setup obtiene app_data_dir, puede añadir subperfil UUID para identidades específicas, crea directorio, abre BD y realiza limpieza antes de la interacción del auditor.
- src-tauri/src/commands.rs:20–47: bootstrap tiene efectos (purga de conversaciones vacías y consumo de aviso de restauración); src/App.tsx:38–55 y src/state/store.ts:456–510: arranque automático, detección/catálogos. No es seguro arrancar una instancia desconocida para comprobarla después mediante bootstrap.
- src-tauri/src/detect.rs:18–55: resolución puede recurrir a PATH y directorios conocidos del usuario ante override inválido. No basta con reemplazar variables de entorno o usar un perfil WebView distinto.
- src-tauri/src/distribution.rs:27–48 y build.rs:2–3: reporte deshabilitable por identidad RC1 QA/ausencia de endpoint de compilación; updater requiere clave y endpoints. scripts/qa/rc1-tauri.json tiene identidad dev.duovra.studio.rc1.qa, versión 0.6.0-rc.1 y endpoints vacíos; no acredita por sí solo un ejecutable 1.0.11. No se reutilizaron los lanzadores con mutaciones previas a la verificación ni los escenarios sin guardas de 0047/0082.

Entorno efectivamente empleado: proceso Node independiente, sin Tauri/IPC nativo/WebView, SQLite bajo directorios de ejecución nuevos en output/qa/perf-stage-b/, proyecto y conversaciones sintéticos; streaming con eventos fabricados en memoria, sin CLI, cuenta o transporte real, sin llamadas de red ni endpoints. El arnés solo lee código autorizado y escribe sus propios resultados/fixtures. No hubo bootstrap, conexión a perfiles o bases personales, updater ni reportes externos. Esto evita los riesgos de aislamiento en las pruebas de componentes, pero no resuelve ni valida el aislamiento nativo. No se modificaron los scripts afectados ni producción.

Precondiciones pendientes para lanzar la aplicación: identidad QA inequívoca compilada desde referencia, verificar binario/configuración/hash antes de iniciar; base nueva con cuentas ficticias y overrides válidos hacia ejecutables simulados antes del arranque; separar todos los directorios conocidos de Windows (preferentemente cuenta/VM de QA dedicada), perfil WebView2 único, endpoints exclusivamente loopback y bloqueo de salida externa, updater y reporte desactivados, proyecto sintético, validar PID y perfil antes de CDP/bootstrap. Si falla una guarda, no arrancar. Registrar PIDs propios y finalizar únicamente éstos. Verificar adicionalmente identidad/marker de BD y cuentas antes de cualquier operación mutante. No se afirma que estas condiciones se hayan completado.

Reevaluación de cierre: 572 MiB libres tras las regresiones y UPDATE exclusivo; las sondas posteriores comenzaron con 679,26 y 465,11 MiB, muy por debajo del margen provisional de 1,5 GiB. No hay evidencia nueva que acredite el ejecutable nativo o un perfil Windows separado. No se reintenta el preflight mutante ni se conecta a CDP preexistente. Una compilación release adicional, navegador/WebView2 dedicado o VM introduciría presión de RAM sin resolver por sí sola todos los accesos a perfiles/CLI. La vía viable en estas condiciones fue ejecutar funciones reales extraídas con stubs de DOM, IPC y reloj, más cálculo CPU aislado, sin arrancar Duovra ni servidor. Las limitaciones no se consideran un PASS de la aplicación.

### 19.4 Metodología de componentes

Ejecutar desde el worktree, cuando exista margen de RAM: node --experimental-strip-types --expose-gc output/qa/perf-stage-b/microbench.mjs. Cada ejecución crea un directorio fechado, no sobreescribe una BD existente. El arnés carga diffLines directamente de src/lib/diff.ts, extrae el SCHEMA y las sentencias literales de lectura/progreso de src-tauri/src/db.rs y la rama real item/delta/output de src/state/store.ts. SQLite se ejecuta mediante node:sqlite con WAL y synchronous=NORMAL; no equivale a rusqlite/IPC ni incluye el mutex nativo, migraciones o recuperación de aplicación. El estado de streaming es un sustituto local del store, sin suscriptores React/Zustand ni scheduler del renderer. Se miden tiempos de reloj, no tiempo CPU puro. Siete repeticiones por tamaño (media, mediana, máximo; insuficientes para p95 estable); 256 lotes para streaming (p95 descriptivo por lote, no 256 sesiones independientes). No se vacían cachés globales; primeras lecturas inmediatamente posteriores a siembra no son lecturas frías. Se preservan muestras individuales, tiempos y resultados en JSON. La instrumentación y la carga concurrente del host influyen en resultados; no extrapolar a Tauri.

Cierre del oráculo QA (ampliación de la lección de 0082, sin nuevo ID): run-state.mjs escribe JSON schemaVersion 2 desde el inicio (status running), actualiza por sección y guarda mediante fichero temporal y rename. Solo ResourceStop alimenta skipped (status resource-stopped); SQL, aserciones y otros errores se registran en failures con nombre, código y stack. Estado global completed/0, incomplete/2 por recursos, failed/1 si hay cualquier fallo inesperado, incluso combinado con parada de recursos. Un proceso terminado abruptamente puede dejar status running y no debe interpretarse como éxito; un fallo de escritura no puede garantizar persistencia. Los datos de secciones ya guardadas permanecen. Se ejecutó node --test output/qa/perf-stage-b/run-state.test.mjs: 6/6 casos, con procesos hijos y comprobación del JSON y exit code (éxito, parada, error SQL real sobre :memory:, aserción, excepción inesperada, mezcla parada+fallo). Sin proveedores, perfiles ni modificaciones de pruebas existentes. El modo --update-only repite solo la medición afectada por la revisión.

### 19.5 Historiales y SQLite — medición aislada

Fixtures progresivos: una conversación por tamaño, texto Markdown, fragmento de código y resultado de herramienta sintéticos, sin imágenes/adjuntos reales. Se verifica el número de filas devuelto; SELECT * FROM messages WHERE conversation_id=?1 ORDER BY seq ASC, plan SEARCH messages USING INDEX idx_msg_seq (conversation_id=?). No se detectó un escaneo global en esta consulta. El payload JSON transformado incluye decodificación de items, usage, context_note y attachments; no reproduce exactamente el formato serde de Rust.

| Mensajes | Inserción en transacción (ms, una muestra) | Primera lectura (ms) | Lectura media / mediana / máx. (ms) | Lectura + JSON media / mediana / máx. (ms) | JSON transformado (bytes) |
|---:|---:|---:|---:|---:|---:|
| 10 | 3,12 | 3,05 | 0,26 / 0,21 / 0,36 | 2,29 / 1,36 / 8,18 | 15.736 |
| 100 | 5,78 | 1,49 | 1,46 / 1,19 / 2,81 | 8,08 / 5,98 / 15,00 | 162.501 |
| 500 | 25,96 | 5,11 | 6,40 / 5,58 / 11,77 | 29,30 / 28,76 / 38,80 | 836.701 |
| 1.000 | 90,12 | 25,16 | 21,74 / 18,22 / 45,10 | 79,43 / 79,56 / 107,64 | 1.681.451 |
| 5.000 | 1.628,74 | 64,66 | 76,04 / 78,33 / 106,51 | 227,05 / 228,86 / 251,25 | 8.651.451 |

Clasificación: coste creciente confirmado de materializar filas y transformar el payload en el arnés; posible margen en carga progresiva, no defecto nativo de latencia confirmado. A 5.000 mensajes la mediana de lectura + JSON supera notablemente la lectura sola. Los datos recorren SQLite, asignación de objetos y serialización completa en Node; no se midió DOM, Markdown renderizado, scroll, búsqueda, cambio de conversación, cierre, caché Zustand ni memoria de visita a historiales. No es tiempo de apertura de UI.

| Progreso (caracteres de texto; texto también en items), intervalo mixto histórico | Media (ms) | Mediana (ms) | Máximo (ms) |
|---:|---:|---:|---:|
| 1.000 | 0,59 | 0,24 | 2,59 |
| 10.000 | 0,87 | 0,50 | 2,82 |
| 100.000 | 1,11 | 0,94 | 1,81 |
| 500.000 | 7,93 | 8,04 | 13,07 |

Intervalo histórico: incluía StatementSync.run, assert.equal y statSync del WAL, y excluía la serialización previa de items. Se conserva como evidencia del ensayo 2, pero no se atribuye exclusivamente a SQL ni se usa como referencia comparable de UPDATE.

Medición corregida (solo --update-only, BD nueva con esquema base y un mensaje running, SQLite 3.49.1, 7 muestras por tamaño):

| Caracteres de texto | Bytes texto + items | Media UPDATE (ms) | Mediana (ms) | Máximo (ms) | WAL tras cada muestra (bytes) |
|---:|---:|---:|---:|---:|---:|
| 1.000 | 2.036 | 0,120 | 0,092 | 0,231 | 140.112 |
| 10.000 | 20.036 | 0,222 | 0,175 | 0,624 | 164.832 |
| 100.000 | 200.036 | 0,791 | 0,478 | 3,014 | 374.952 |
| 500.000 | 1.000.036 | 4,453 | 3,325 | 11,519 | 1.392.592 |

Intervalo corregido: performance.now antes/después de StatementSync.run(params), sentencia preparada y parámetros construidos previamente. Incluye binding, ejecución SQLite (incluido trabajo de commit cuando corresponda) y retorno a JS; excluye preparación SQL, creación/serialización de items, comprobación de changes=1, statSync del WAL y escritura del JSON de evidencia. La misma sentencia literal UPDATE messages SET content=?2, items=?3 WHERE id=?1 AND status='running' se ejecuta siete veces con payload idéntico dentro de cada tamaño. La primera puede cambiar páginas y las siguientes no necesariamente; WAL constante dentro de cada grupo no prueba ausencia de escrituras físicas. No equivale a siete snapshots crecientes/variables ni mide bytes de I/O, mutex Rust o durabilidad ante caída. La base nueva difiere de la sembrada anteriormente, por lo que la diferencia entre tablas no cuantifica el overhead del stat/assert ni una mejora del producto. Las 28 muestras válidas quedan en el nuevo JSON.

Apertura SQLite 14,61 ms; esquema base 46,05 ms (una muestra cada uno). Tamaños físicos durante la siembra acumulada:

| Último historial añadido | BD principal (bytes) | WAL (bytes) |
|---:|---:|---:|
| 10 | 4.096 | 160.712 |
| 100 | 4.096 | 399.672 |
| 500 | 4.096 | 1.487.352 |
| 1.000 | 4.096 | 3.650.352 |
| 5.000 | 13.885.440 | 14.226.392 |

Checkpoint PASSIVE: 75,83 ms, busy=0, 313 páginas en log y 313 checkpointed. BD final: 15.085.568 bytes. VACUUM INTO de fixture: 580,96 ms y copia de 14.860.288 bytes. No es ejecución del comando de backup Rust. WAL asignado físicamente durante la conexión es normal y puede reutilizarse; no constituye prueba de fuga. No se midieron frecuencia de checkpoints nativos, contención de mutex, restauración/importación/exportación, bifurcaciones, memoria compartida ni objetivos persistentes.

0011: se conserva su evidencia y gravedad original. La tabla corregida de StatementSync.run con payload idéntico es referencia aislada para una futura solución de coalescencia; no confirma cadencia, pérdida de datos ni ejecución del checkpoint nativo. agents/mod.rs:708–729,800–811: riesgo de cadencia dependiente de eventos, sin medición temporal de extremo a extremo en esta etapa.

### 19.6 Streaming — contraste adicional de DUO-AUD-0079

Se ejecuta la rama output de store.ts:1313–1335, con estado en memoria y eventos ASCII de 4.096 caracteres. 256 eventos por conversación; cada lote entrega un evento a cada una de 1, 2 o 4 conversaciones. Se verifica longitud exacta retenida. Sin modelos, procesos agente, React, IPC, Markdown, RAF ni SQLite. No se mide la latencia de evento a representación.

| Conversaciones | Salida retenida total (bytes ASCII) | Lote media / mediana / p95 / máx. (ms) | Recorrido final Buffer.byteLength (ms) | Delta heap (bytes) | Delta RSS Node (bytes) |
|---:|---:|---:|---:|---:|---:|
| 1 | 1.048.576 | 0,003518 / 0,0015 / 0,0064 / 0,2057 | 1,19 | 1.346.864 | 1.085.440 |
| 2 | 2.097.152 | 0,003579 / 0,0027 / 0,0055 / 0,0493 | 2,85 | 2.520.832 | 2.113.536 |
| 4 | 4.194.304 | 0,011126 / 0,0102 / 0,0171 / 0,1169 | 5,99 | 4.924.400 | 5.005.312 |

Confirmado: 1.048.576 caracteres de salida por conversación en la rama real aislada, sin límite frontend equivalente al de agents/mod.rs:272–285 (límite nativo de 200.000 bytes y poda a 150.000); output_delta:723–729 transmite el delta. Se amplía 0079, sin duplicar ID ni cambiar gravedad. La magnitud lógica retenida es exacta; heap/RSS son diferencias del proceso Node sujetas a representación de strings, GC y asignaciones del arnés. El coste de concatenación por evento es pequeño en esta prueba; el recorrido posterior materializa/visita el contenido y crece con tamaño. No demuestra degradación del compositor ni fuga. Tras cada serie se abandona el estado y se solicita GC; no se registró memoria post-GC, así que no se acredita liberación cuantitativa. Pendientes: texto/Markdown, salida variable, planos/preguntas/tareas/Activity Center, renderizados, evento-a-frame, CPU/GPU, persistencia y estabilización real.

### 19.7 Workbench/diffs — coste confirmado de componente

Datos: dos textos de N líneas, modificación de una línea cada diez; mismo generador en ambas series; algoritmo real diffLines de src/lib/diff.ts:10–70. 7 repeticiones por tamaño en cada ensayo. No se mide UI, Git ni lectura de archivos.

| Líneas por texto | Ensayo 1 media / mediana / máx. (ms) | Ensayo 2 media / mediana / máx. (ms) | Líneas de resultado ensayo 2 |
|---:|---:|---:|---:|
| 100 | 2,83 / 1,42 / 9,61 | 3,44 / 2,60 / 8,62 | 87 |
| 500 | 11,52 / 3,97 / 32,04 | 8,73 / 6,34 / 25,33 | 447 |
| 1.000 | 21,16 / 19,67 / 26,96 | 33,13 / 33,64 / 43,22 | 897 |
| 1.900 | 90,46 / 75,00 / 170,16 | 72,82 / 69,42 / 97,44 | 1.707 |
| 2.100 | 4,70 / 1,45 / 16,10 | 3,07 / 0,63 / 16,90 | 4.201 (fallback) |

Clasificación: cuello de botella confirmado del algoritmo síncrono LCS para el escenario sintético de 1.900 líneas; no es medición de un bloqueo observado en WebView. La caída de coste a 2.100 líneas proviene del mecanismo de respaldo existente al superar cuatro millones de celdas, no de una mejora para diffs grandes equivalentes. La tabla Uint32Array para 1.900 × 1.900 requiere por cálculo (1901² × 4) 14.455.204 bytes de almacenamiento de elementos, sin contar otras asignaciones. No es medida de memoria residente. Se documenta 0088, distinta de 0054 (parser de cabeceras).

### 19.7.1 Sondas adicionales aisladas de reposo, gráficos y Live Preview

Reproducción: node output/qa/perf-stage-b/resource-probes.mjs y node output/qa/perf-stage-b/graphics-probe.mjs. Extraen funciones reales del código indicado y eliminan tipos con node:module stripTypeScriptTypes. Solo se crean stubs de DOM, observadores, reloj, callbacks y transporte; no existe página, CDP, WebView2, CLI ni servidor ejecutándose. Los JSON conservan tamaños, contadores, muestras y resultados; ambas ejecuciones completed/0. Son contrastes de comportamiento de componentes y trabajo computacional, no una medición de FPS, CPU/GPU en reposo o liberación del proceso nativo.

**Reposo/presencia** — windowPresence.ts:4–69, dos suscriptores, reloj virtual, 60 s por fase (se excluye la consulta de transición anterior a cada ventana):

| Estado | Consultas isMinimized en 60 s virtuales | Temporizadores pendientes |
|---|---:|---:|
| Con foco | 60 | 1 |
| Minimizado | 60 | 1 |
| Sin foco, no minimizado | 0 | 0 |
| Restaurado | 60 | 1 |
| Sin suscriptores | 0 | 0 |

Un único sondeo compartido, un unlisten nativo simulado al retirar ambos suscriptores. La consulta periódica minimizada es un mecanismo explícito para WebView2 que conserva foco/visibilidad DOM; no se clasifica como consumo injustificado sin medir el IPC y contrastar restauración real. Objetivo futuro: conservar detección correcta y cero polling tras desmontaje; estudiar reducción de IPC en reposo solo si existe alternativa fiable.

**Mascota** — components/mascot/engine/loop.ts:31–198; dos segundos virtuales por fase, reloj de 60 Hz y un personaje ficticio; se cuentan invocaciones de render dinámico y RAF pendientes, no frames presentados ni coste de Brain/SVG:

| Estado | Render dinámico | RAF pendiente al terminar |
|---|---:|---:|
| Full con foco | 120 | 1 |
| Away | 0 | 0 |
| Restaurado | 120 | 1 |
| Ajustes cubriendo chat | 0 | 0 |
| Movimiento off | 0 | 0 |
| Desregistrado | 0 | 0 |

Tres observadores desconectados al desregistrar, ningún RAF pendiente. La pausa en estos caminos es comportamiento normal confirmado en scheduler simulado; quedan sin medir Aura/Flujo, poses estáticas, CSS/animaciones, CPU/GPU y visibilidad nativa.

**Atlas ASCII (0076)** — field.ts:1454–1462, host.ts:95–120, dimensiones 1366×768, DPR sintéticos discretos 0,75/1/1,25/1,5/1,75/2 y celdas 4/5/7. 18 combinaciones generan 18 promesas/objetos canvas ficticios; repetir las 18 mantiene 18, sin nueva creación. Suma de dimensiones: 65.117 píxeles, equivalente aritmético RGBA8 de 260.468 bytes (254,4 KiB), **no memoria asignada o medida**; stubs sin buffers y sin fuente renderizada. No se prueba qué combinaciones permite la UI real. Se amplía 0076 sin cambiar gravedad: reutilización de claves idénticas y retención de claves distintas cuantificadas; límite de entradas/bytes y liberación tras desmontaje deberán validarse con recursos reales.

**Tamaños de trabajo gráficos** — layouts reales de field.ts:1428–1509 y 2035–2042, cell=5, valores seleccionados del JSON (la altura dots representa aquí la altura sintética completa, no necesariamente la banda real):

| Tamaño CSS | DPR | Celdas ASCII | Píxeles soft | Píxeles dots |
|---|---:|---:|---:|---:|
| 760×520 | 1 | 3.610 | 395.200 | 395.200 |
| 760×520 | 2 | 3.610 | 617.500 | 1.309.770 |
| 1366×768 | 1 | 9.405 | 1.049.088 | 1.054.900 |
| 1366×768 | 2 | 9.405 | 1.440.000 | 1.307.592 |
| 1920×1080 | 2 | 11.904 | 1.440.000 | 1.304.544 |

Los límites existentes reducen el aumento de raster al crecer DPR; el redondeo a celdas puede superar ligeramente el presupuesto nominal de dots. Son cantidades calculadas por layout, no repintados por frame ni memoria real. No se declara una nueva incidencia por esta diferencia.

**Generación CPU de máscaras dots** — field.ts:2051–2075, función real dotMasks ejecutada en Node, 9 combinaciones de DPR y cell, 7 muestras cada una; cada llamada genera 20 máscaras. Tiempo de reloj de la función (incluye arrays y asignación de typed arrays, excluye aserción, cómputo de bytes, DOM/canvas). Muestras en orden fijo, sin calentamiento separado; JIT y carga del host explican posibles diferencias, no se atribuyen al tamaño por sí solas.

| DPR solicitado | Cell | g efectivo | Mediana (ms) | Máximo (ms) | Bytes de typed arrays |
|---:|---:|---:|---:|---:|---:|
| 1 | 5 | 5 | 3,632 | 24,327 | 1.340 |
| 1 | 10 | 10 | 6,643 | 12,624 | 4.460 |
| 1 | 16 | 16 | 0,632 | 0,758 | 10.520 |
| 1,5 | 5 | 6 | 0,155 | 0,305 | 1.820 |
| 1,5 | 10 | 11 | 0,351 | 0,412 | 5.320 |
| 1,5 | 16 | 18 | 0,746 | 1,180 | 13.000 |
| 2 | 5 | 6 | 0,116 | 0,150 | 1.820 |
| 2 | 10 | 11 | 0,315 | 0,362 | 5.320 |
| 2 | 16 | 18 | 0,734 | 1,283 | 13.000 |

No se demuestra que las máscaras sean un cuello de botella en frames; referencia para futuras trazas de inicialización/redimensionamiento. Se preservan los límites gráficos y no se propone degradar la calidad.

**Live Preview / cajón de consola/red** — PreviewTools.tsx:55–65. Ejecutado useList real con hooks simulados: un efecto inicial, luego 60 valores seq distintos con commit de efecto individual, promesas IPC ficticias retenidas hasta desmontaje. 61 lecturas solicitadas (1 inicial + 60), 1 actualización de estado aceptada (inicial), 60 respuestas pendientes al cierre; al resolver todas después de cleanup, siguen 1 actualización aceptada y 61 solicitudes totales. Se confirma protección contra aplicar resultados tardíos; no se abortan las peticiones ya emitidas. No se simula batching React, latencia IPC, volumen real de logs ni retención de objetos CDP. Complementa el estudio de tráfico/cleanup, sin duplicar 0045 ni acreditar fuga o consumo excesivo. La tasa real y coste de las consultas deben medirse antes de decidir coalescencia o cancelación; objetivo: cero nuevas lecturas tras desmontaje y cero commits tardíos.

### 19.8 Cobertura de escenarios nativos y recursos por procesos

| Escenario solicitado | Estado y razón específica |
|---|---|
| Arranque frío/caliente, ventana, interactividad, carga proyectos/chat, preferencias, catálogo, mascota, CPU/RAM pico | Bloqueado: ejecutable release QA, identidad y perfil independientes no acreditados; sin arranque nativo. Apertura/esquema SQLite únicamente en 19.5. |
| Reposo (vacío/con historial, mascota, fondos, panel, minimización/foco/restauración) | Parcial: contadores de presencia/mascota simulados (19.7.1); CPU/RAM/GPU/IO idle atribuibles, temporizadores restantes y foco/minimización real bloqueados por preflight nativo y RAM. |
| Historial 10–5.000, cambio/búsqueda/scroll/DOM y retención | Parcial: lectura/JSON aislados (19.5); UI, Zustand real, IPC y retención sin medición. |
| Streaming lento/rápido, código, tools, planes, preguntas, tareas, 2/4 conversaciones | Parcial: salida sintética aislada (19.6) y sentencia SQLite (19.5); sin recorrido integrado ni ritmo de frames. |
| Graphite Glass, sombras, blur, ASCII, soft/dots, Aura/Flujo, animaciones, paneles y escalados | Parcial: atlas, tamaños de raster y generación de máscaras (19.7.1); 0076 ampliada. Composición, GPU, frames, calidad/zoom reales y apariencia requieren WebView2/compositor comprobados. |
| Workbench, archivos, Git, repos/worktrees, terminal, polling, cierre | Parcial: algoritmo diff medido (19.7); resto requiere proyecto/IPC nativo sintético, no iniciado. |
| Live Preview, inspector, CDP, ventanas, servidores, captura, consola y red | Parcial: useList aislado (19.7.1), sin WebView/servidor local o CDP; 0028, 0038, 0041, 0050, 0051 y 0085 sin contraste dinámico nativo; 0045 sin medir tráfico real. |
| Mermaid, SVG, HTML, gráficos, tablas y widgets | Bloqueado: renderizado, cachés y liberación requieren navegador QA, no ejecutado. |
| SQLite, mutex, WAL, backup, import/export, bifurcaciones, objetivos y memoria compartida | Parcial: motor y SQL real aislado (19.5); resto no medido. |
| Fugas: ciclos de menús, proyectos, chats, Workbench, preview, widgets, agentes, ajustes, minimizar/restaurar | Parcial: contadores de limpieza de suscriptores, RAF, observadores, atlas y respuestas tardías (19.7.1); ciclos completos, memoria poscierre y heap snapshots bloqueados. No fuga confirmada. |
| Sesión prolongada combinada | Bloqueado: RAM y aislamiento; no bucle indefinido, ningún ensayo de resistencia nativo. |

Desglose de recursos: Rust/Tauri principal, WebView2 (renderer/browser/GPU/utility), agentes/simuladores externos, Live Preview y servidores auxiliares: **sin muestras**, porque no se lanzó una instancia QA. No atribuir procesos WebView2 preexistentes a Duovra. Únicamente se midió RSS/heap del proceso Node del arnés (19.6); CPU/RAM de sistema son agregadas (19.2). GPU por motor, disco por PID, handles, threads, temporizadores/polling nativos, frames rAF reales, frames presentados por compositor, retención poscierre y recursos CDP: no medidos. Los contadores virtuales de 19.7.1 no sustituyen estas métricas. No se afirma que el consumo sea cero ni que haya procesos fugados. Para próxima sesión: correlación por árbol PID y rutas/profile únicos, muestreo de CPU normalizado a 8 lógicos, Private Bytes y Working Set por proceso (evitar sumar compartida como privada), GPU Engine por PID, bytes I/O acumulados por intervalo, CDP y ETW si disponibles. Registrar separado rAF y presentación Windows; fijar DPI/resolución/energía, repetir en condiciones equivalentes y no limpiar caché global.

### 19.9 Nueva incidencia DUO-AUD-0088 — Cálculo síncrono LCS de diffs cercanos al límite

- Gravedad P3 provisional; categoría rendimiento Workbench/chat. Estado: cuello de botella del componente confirmado mediante medición aislada; impacto exacto de UI no medido. Confianza alta en coste del algoritmo, media en impacto del recorrido.
- Escenario/configuración: i7-8550U, Windows 11, Node v22.15.0, dos archivos sintéticos de 1.900 líneas con 10 % de líneas modificadas, host con carga de fondo variable; sin renderer. 7 llamadas por tamaño en dos ejecuciones independientes del arnés (14 en total para el tamaño crítico).
- Evidencias: 19.7 y JSON crudos de los dos ensayos. Medianas 75,00 y 69,42 ms, máximos 170,16 y 97,44 ms; referencia 100 líneas 1,42 y 2,60 ms, 1.000 líneas 19,67 y 33,64 ms. El tamaño 2.100 activa fallback y no es resultado equivalente. No se afirma que todas las llamadas excedan 50 ms.
- Módulos: src/lib/diff.ts:10–70; consumidores src/components/chat/TimelineItems.tsx:35–38,186,274; Messages.tsx:111–118; panel/RightPanel.tsx:376; DiffParts.tsx:42,63 y TurnInsights.tsx:109. Causa: matriz LCS cuadrática, asignación de tabla y recorrido síncrono; hay varios puntos de consumo y cálculos durante render. No se ha cuantificado repetición real de cada consumidor.
- Impacto: potencial tarea larga y pérdida de fluidez al mostrar cambios grandes en equipos modestos. El coste aislado supera varios presupuestos de frame de 16,7 ms a 60 Hz; no significa que se hayan perdido frames concretos.
- Propuesta futura: medir trazas del renderer, reutilizar resultados por identidad/contenido y contexto, evitar cálculos duplicados, ejecutar trabajo costoso fuera del hilo principal o por tramos, evaluar algoritmo más eficiente conservando semántica, fallback y presentación. No reducir calidad visual ni eliminar diff.
- Riesgos: cachés sin cota, resultados obsoletos, cambios de orden/segmentación/contexto, latencia de comunicación y cancelación de trabajos. Prueba de regresión: equivalencia de diff, estadísticas y primera línea para fixtures pequeños/grandes, repetidos y cambios rápidos; repetir matriz 100/500/1.000/1.900/2.100 y medir duración de tareas principales, p95 con muestra suficiente y retención tras cierre. No aplicar la propuesta durante B.

### 19.10 Orden de optimización y objetivos cuantitativos (futuros, no resultados)

| Prioridad propuesta | Área | Meta inicial verificable |
|---|---|---|
| 0 | Aislamiento QA y baseline | Cumplir preflight 19.3; obtener baseline release por PID y escenarios idle/nativos con al menos tres arranques por condición y ventanas de reposo de 30–60 s o más según estabilidad. |
| 1 | Idle y ciclo de vida gráfico/Live Preview | Medir primero; en estático/minimizado, objetivo provisional CPU media atribuible cercana a reposo (≤1 % de la capacidad total), sin render/polling continuo innecesario; GPU cerca del suelo del contador cuando no se presenta animación; cero procesos auxiliares propios huérfanos al cierre. No se reduce calidad ni se impone este objetivo al fondo animado activo. |
| 2 | Historial, carga y serialización | Evaluar paginación/carga progresiva preservando búsqueda, scroll y exportación. Referencia componente 5.000 mensajes: 228,86 ms mediana con JSON; objetivo experimental ≤120 ms en el mismo arnés representativo si se conserva el contrato, o medir tiempo/bytes de carga inicial por separado para estrategia progresiva. UI pendiente; aspiración 200–300 ms de primera representación a 1.000 y ≤500 ms a 5.000, ajustar según baseline real. |
| 3 | Streaming 0079 / persistencia 0011 | Limitar memoria de salida en vivo coherentemente con el contrato nativo (200.000 bytes por salida, respetar codificación); conservar resultado final íntegro, 1/2/4 conversaciones y comprobar estabilización. Checkpoint coalescente con objetivo p95 ≤2 s durante actividad y sin escrituras sobrantes tras finalizar; medir contención/durabilidad. |
| 4 | Diffs 0088 | Bajar trabajo síncrono del hilo principal para 1.900 líneas a ≤16,7 ms por tarea cuando se pueda; si se mantiene síncrono, objetivo experimental p95 ≤25 ms con suficiente muestra y resultado equivalente. Comparar con medianas 69–75 ms actuales, no declarar porcentaje alcanzado. |
| 5 | Cachés, widgets y sesiones largas | Definir presupuestos por caché/recursos a partir de mediciones; tras calentamiento, 10–20 ciclos por recorrido y reposo, sin pendiente persistente de memoria ni PIDs propios huérfanos. Umbral de investigación provisional: crecimiento retenido >20 MiB o >10 % frente a meseta, descontando caché justificada; nunca declarar fuga solo por ese umbral. |

Orden de trabajo condicionado a medición nativa: idle tiene prioridad para portátil modesto; Live Preview y atlas ASCII requieren contrastar consumo real. Los costes cuantificados incluyen diffs, materialización de datos, UPDATE corregido y generación de máscaras; los contadores aislados de scheduler, atlas y cajón aportan objetivos funcionales adicionales: cero RAF dinámicos cuando away/off/desregistrado, cero consultas de presencia sin suscriptores, cero actualizaciones tardías del cajón, reutilizar 18/18 configuraciones idénticas sin crear atlas extra y definir una cota de entradas/bytes tras medir el atlas real. No se impone una cota arbitraria a una caché de 254,4 KiB equivalentes en este fixture. Para snapshots SQL variables, repetir con tamaños progresivos y medir por separado preparación, serialización, ejecución, contención y bytes escritos; la referencia de 3,325 ms mediana para 500.000 caracteres idénticos no es un presupuesto de persistencia nativa. Optimizaciones de deduplicación, scheduling, carga incremental, cachés acotadas y liberación de recursos no requieren cambios visuales por diseño; cualquier ajuste adaptativo deberá compararse con la configuración aprobada y respetar movimiento reducido y calidad normal. Se desconoce el consumo total de Duovra y no existe estimación defendible de ahorro de RAM/CPU/GPU de la aplicación; los objetivos son criterios experimentales, no promesas.

### 19.11 Cierre, incidencias y trazabilidad

B: 1 nueva incidencia (0088, P3, componente medido); 0079 ampliada con retención cuantificada de rama real, 0011 con referencia corregida de UPDATE (sin validar cadencia), 0076 con 18 configuraciones de atlas y reutilización cuantificadas. Se contrasta el scheduler de reposo y cleanup de Live Preview con fixtures; no se confirma un defecto adicional ni se duplica 0045. Los dos defectos del arnés QA se corrigen y se verifican mediante regresiones, sin tocar producción ni las incidencias de A. Sin modificación de gravedad previa. A conserva 86 confirmadas y 1 hipótesis separada; con B hay 87 incidencias confirmadas en sus respectivos alcances, sin equiparar confirmación aislada a reproducción nativa. Siguiente ID DUO-AUD-0089. No se declara ninguna fuga nueva confirmada ni ninguna cifra de consumo total de Duovra. El preflight nativo sigue bloqueado; los escenarios dependientes y las limitaciones constan en 19.8. Cierre definitivo de la ejecución autorizada de B dentro de las condiciones disponibles, con mediciones y contrastes parciales, sin afirmar auditoría integral dinámica completada. No se inician C/D ni correcciones de producción. Las evidencias permiten repetir las pruebas de componente bajo mejor carga de sistema y comparar después de futuras optimizaciones; la referencia integral nativa exige una nueva sesión que cumpla el preflight.

## 20. Etapa C — Auditoría de interfaz, experiencia de usuario y comportamiento visual (27/11/2026)

### 20.1 Alcance, preflight y decisión de seguridad

Se parte de §18–19: 364/364 rutas relevantes revisadas en A, 87 incidencias confirmadas acumuladas (86 de A + 0088 de B), una hipótesis numerada separada (0016), siguiente ID 0089. Referencia publicada v1.0.11, commit 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e; HEAD observado efd867b7d4107e3bf203272c5fb968a8fd23466d. Se mantienen Graphite Glass, acento #C4F25A, Dominó V2, Aura/Flujo, distribución y microanimaciones aprobadas como referencia; no se ha alterado la identidad ni se emiten preferencias estéticas como defectos.

Preflight de solo lectura, sesión de terminal 34346 y comprobación posterior 40476 (27/11, hora local alrededor de 19:02):
- RAM visible 8.295.652 KiB; primera consulta OS: libre física 1.176.680 KiB, libre virtual 3.667.484 KiB. Contador de memoria posterior: **877 MiB disponibles, 13.293 Pages/sec, 86 % de memoria comprometida**. Última muestra: **144 MiB disponibles, 40.564 Pages/sec, 82 % comprometida**. Son muestras del sistema, no atribuibles a Duovra. Pages/sec incluye entradas/salidas de páginas y no equivale por sí solo a tráfico del archivo de paginación. No se deduce tendencia de CPU de dos muestras ni una tasa sostenida.
- Espacio libre: C: 25.718.423.552 bytes (~23,95 GiB), G: 24.432.377.856 bytes (~22,75 GiB); no es el bloqueo principal.
- Inventario limitado a nombre, PID y Working Set: Chat On Steroids PID 21456 1.231 MiB, Memory Compression PID 3128 1.063 MiB, Chat On Steroids PID 21432 563 MiB, 1688 449 MiB, otros procesos del host y aplicaciones de usuario. No se abrieron sus perfiles, logs, argumentos de procesos ni directorios de datos. Ninguno se terminó ni se atribuyó a una instancia Duovra QA.
- Identidad nativa publicada: src-tauri/tauri.conf.json:4–6, dev.duovra.studio.beta, 1.0.11; tamaño mínimo 760×520 (20–21); updater con endpoint externo en 68–75. No es una identidad QA. El ejecutable debug histórico de 409.064.645 bytes permanece **sin identidad QA acreditada** (véase §19.3); no se vuelve a arrancar ni se conecta a un CDP desconocido. No se acredita un nuevo binario, hash, configuración de agentes ficticios, ruta de datos, base SQLite o endpoints nativos separados ni árbol de procesos auxiliares. Las condiciones pendientes de §19.3 se conservan. La sola presencia de un archivo de configuración QA no garantiza la identidad del ejecutable.
- Umbral operativo conservador: conservar el requisito de B para Tauri (≥1,5 GiB disponibles sostenidos y CPU estable), exigir también ≥1,5 GiB sostenidos para sumar servidor + navegador en esta máquina ya presionada; detener cualquier nueva prueba local al bajar de 750 MiB o ante deterioro pronunciado de memoria/paginación, incluso si no se ha llegado al mínimo de B. Son decisiones preventivas de QA, no requisitos del producto. En esta sesión se supera el criterio de parada antes del primer arranque. No se ejecutan compilaciones, nuevos procesos de navegador, Vitest, Node QA ni pruebas con proveedores. No se fuerza recuperación de recursos cerrando aplicaciones.
- No se inspecciona ni utiliza la instalación personal, ni se abre una base o perfil real. No se envían reportes, no se descargan actualizaciones, no se ejecutan CLI ni modelos. No se inicia servidor, navegador nuevo ni servicios externos.

### 20.2 Alternativa de frontend e idoneidad de fixtures

El recorrido existente sí permite una alternativa teórica cuando mejoren los recursos: src/main.tsx:28–54 instala mock en desarrollo fuera de Tauri, o vía ?mock/flag QA. src/lib/tauriTransport.ts:7–30 intercepta invoke y listen con fixture. src/dev/mockTauri.ts:248–260 simula IPC/diálogos con mockWindows/mockIPC cuando native=false; la rama persistencia depende de native=true y puede delegar comandos locales a invoke real. No se permite esa rama para esta auditoría. Configuración disponible: Vite puerto 1420 estricto (vite.config.ts:6–12), Playwright Core declarado en package.json:43; no se ha verificado instalación efectiva de navegador aislado. Reutilización propuesta exclusivamente con nuevo proceso/puerto inequívoco de loopback, página no nativa, datos sintéticos, bloqueo de peticiones externas, identificación de transporte y perfil antes de interacción. No usar sesión existente ni abrir ?lp=... fuera de su contrato: main.tsx:28–39 retorna antes de la instalación mock general.

Fixtures revisados para plan de cobertura (no ejecutados): mockTauri.ts:13–124,131–180,215–245,285–440 ofrece 3 proyectos, 6 conversaciones, 2 worktrees, títulos largos, Markdown/Codex/Claude, texto y código, diálogo sintético de permisos, streaming, cola de hasta diez elementos, catálogo, cuentas simuladas, preferencias y lectura ficticia de math.js. 89–100 admite idioma, fondo, escala, intensidad; 262–284 ofrece actualización simulada solo si se activa. Limitaciones importantes del oráculo: bootstrap devuelve accounts/activeRuns vacíos y appVersion 0.1.0-dev; distribution_info devuelve 0.1.1; comandos no implementados retornan null en 441–442 (no acredita éxito de esos recorridos). No considerar esas versiones como defectos de producción ni asumir que el mock de Live Preview, planes, preguntas, sesiones, restauración o permisos reproduce el backend. Serían necesarios fixtures adicionales específicos, sin modificar producción y con rechazo explícito de comandos no soportados. No se preparan lanzadores pesados bajo la presión actual.

### 20.3 Metodología y evidencia nueva aislada

Se evita la segunda pasada general de código. Se leen únicamente puntos de preflight y fuentes concretas de los contrastes solicitados. Los cálculos siguientes se ejecutaron en el evaluador JavaScript de herramientas, con una transcripción manual de las expresiones identificadas; no se importó la aplicación ni se ejecutó JS/React en un navegador del host. Se distingue de una prueba automatizada del componente real: no hay DOM, CSSOM, pintura, medida de contraste efectivo, interacción, accesibilidad computada ni captura. La evidencia nueva es aritmética/modelada, reproducible por las fórmulas y tablas aquí incluidas, no una simulación de WebView2. No se repiten las pruebas ni benchmarks de A/B.

#### 20.3.1 DUO-AUD-0049 — ampliación geométrica del menú de proyectos

Fuente: TitleBar.tsx:124–193 (projects.map y dos MenuItem finales), Popover.tsx:39–60,140–185, controls.css:78–101 (min-height:32px), globals.css:30–38 (overflow:hidden), graphite.css:122. Fixture: N proyectos sintéticos, sin worktrees ni recientes, dos acciones finales; altura mínima H=32×(N+2). Se excluyen padding, separadores, encabezados y cualquier fila adicional para que la estimación sea conservadora. Se aplica la fórmula de posición del Popover con anchor ficticio top=8, bottom=40, left=200, right=500, gap=8, placement bottom-start. Si top+H>vh-8, top=anchor.top-H-gap; si top<8, top=min(vh-H-8,anchor.bottom+gap); finalmente top=max(8,top). Exceso vertical = max(0,top+H-vh). 20 combinaciones calculadas (5 ventanas × 4 tamaños de lista):

| Ventana CSS | 3 proyectos | 20 proyectos | 30 proyectos | 60 proyectos |
|---|---:|---:|---:|---:|
| 760×520 | 0 | 192 | 512 | 1.472 |
| 1024×600 | 0 | 112 | 432 | 1.392 |
| 1280×720 | 0 | 0 | 312 | 1.272 |
| 1366×768 | 0 | 0 | 264 | 1.224 |
| 1920×1080 | 0 | 0 | 0 | 912 |

Cifras en px de exceso del modelo (no geometría de una captura); 11/20 combinaciones con desbordamiento aun con la cota inferior. Ejemplo 30 proyectos, 1366×768: 32 filas mínimas, H=1.024, top=8, bottom=1.032, hasta 23 filas completamente visibles según esta simplificación, ambas acciones al final fuera del viewport. Un cero no demuestra que el menú real quepa: faltan elementos y espaciados. La incidencia existente se amplía, no se duplica ni cambia gravedad P3. Esperado: todas las filas alcanzables por scroll y foco visible, a cada tamaño soportado. Pasos de regresión: fixture 3/20/30/60 proyectos, incluir worktrees y recientes, abrir cápsula en ES/EN a 760×520, 1366×768 y 1920×1080, comprobar bounding boxes, scrollHeight/clientHeight, rueda y End, y clic en Gestionar proyectos. Mantener estilo aprobado y animación; limitar altura útil y permitir scroll, sin asumir cómo actuará el scroll programático de Chromium hasta comprobarlo. Captura y teclado reales pendientes.

#### 20.3.2 Distribución de barra lateral y Workbench, con escalado teórico

Fuentes: useLayout.ts:15–16,25–29,45–60 y usePreferences.ts:15–29,68–83. Se amplía la matriz más allá de las cinco pruebas históricas de useLayout.test.ts; no se vuelve a ejecutar esa suite. Configuraciones sintéticas: 7 tamaños físicos de referencia interpretados como espacio CSS inicial a escala 1, ambos estados de preferencia de barra, panel normal y ancho de Live Preview, escala solicitada 1 y 1,2 (limitada por min(w/760,h/520), sin duplicar 1). Dimensiones lógicas simuladas floor(w/z+1e-9), floor(h/z+1e-9); el epsilon evita el error de representación en la frontera exacta de 760. No es DPI nativo ni setZoom real. Reproducción: panelWidth=round(clamp(0,25w,304,450)), o round(clamp(0,4w,420,860)) para preview; sidebarW=62 si w<840 o colapsada, 242 en otro caso. Panel en línea si w-sidebarW-panelWidth-40≥520; si no, superpuesto y ancho=min(500/860,w-sidebarW-24). Se comprueba área lógica ≥760×520 y, según modo, espacio de chat ≥520 o panel ≤w-sidebarW-24.

| Ventana inicial | Escala efectiva teórica | Área lógica | Barra auto, normal | Barra auto, preview | Barra contraída, normal | Barra contraída, preview |
|---|---:|---|---|---|---|---|
| 760×520 | 1 | 760×520 | R/S/500 | R/S/674 | R/S/500 | R/S/674 |
| 839×600 | 1 | 839×600 | R/S/500 | R/S/753 | R/S/500 | R/S/753 |
| 839×600 | 1,1039 | 760×543 | R/S/500 | R/S/674 | R/S/500 | R/S/674 |
| 840×600 | 1 | 840×600 | E/S/500 | E/S/574 | R/S/500 | R/S/754 |
| 840×600 | 1,1053 | 760×542 | R/S/500 | R/S/674 | R/S/500 | R/S/674 |
| 1024×600 | 1 | 1024×600 | E/S/500 | E/S/758 | R/I/304 | R/S/860 |
| 1024×600 | 1,1538 | 887×520 | E/S/500 | E/S/621 | R/S/500 | R/S/801 |
| 1280×720 | 1 | 1280×720 | E/I/320 | E/S/860 | R/I/320 | R/I/512 |
| 1280×720 | 1,2 | 1066×600 | E/S/500 | E/S/800 | R/I/304 | R/I/426 |
| 1366×768 | 1 | 1366×768 | E/I/342 | E/I/546 | R/I/342 | R/I/546 |
| 1366×768 | 1,2 | 1138×640 | E/I/304 | E/S/860 | R/I/304 | R/I/455 |
| 1920×1080 | 1 | 1920×1080 | E/I/450 | E/I/768 | R/I/450 | R/I/768 |
| 1920×1080 | 1,2 | 1600×900 | E/I/400 | E/I/640 | R/I/400 | R/I/640 |

R=riel, E=expandida, I=en línea, S=superpuesto, último número=ancho de panel CSS teórico. 52/52 combinaciones satisfacen las invariantes del modelo; no es un PASS de la interfaz ni un test de producción. En el equipo de referencia 1366×768, a escala teórica 120 %, preview pasa a superpuesto cuando la barra está expandida: corresponde a la política de diseño. En la frontera 839/840 se cambia riel por barra; comprobar transición, foco y persistencia de selección en la próxima sesión visual. 0077 permanece confirmada por simulación anterior de IPC (§8), no se repiten sus 9 aserciones ni se afirma comportamiento nativo del zoom. La matriz supone aplicación correcta del último zoom, no demuestra resolución de esa carrera.

### 20.4 Contrastes dirigidos de incidencias y microanimaciones

| ID / contrato | Evidencia efectiva en C | Resultado / límite |
|---|---|---|
| 0043, P3 | Controls.tsx:51–88 y SettingsView.tsx:188–211,910–972 | Se mantienen grupos sin nombre ni flechas; seis grupos de Apariencia (idioma, densidad, lectura, escala, mascotas, intensidad) omiten label. Trap Tab filtra inert/hidden y recorre controles visibles, no implementa flechas de radio. Sin teclado o árbol accesible real. No nuevo ID. |
| 0049, P3 | §20.3.1, 20 cálculos geométricos | Amplía evidencia; sin captura. |
| 0053, P3 | VisualViewer.tsx:84–86,96, ExpandedVisual.tsx:24, i18n/index.ts:62–65 | Se reconcilian ejemplos ya registrados: literales de controles y nombre de diálogo quedan fuera de tr(). Sin nueva evidencia de interfaz en inglés, no se añade duplicado ni se declara recorrido completo bilingüe. |
| 0077, P3 | §20.3.2 y §8 | Matriz de límites teóricos, carrera nativa sin repetir. |
| 0086, P3 | ActivityCenter.tsx:53, TurnActivity.tsx:48, globals.css:15,21, conversation.css:227–230 y activity-center.css:2–4 | Coinciden selectores y orden de importación; el texto del turno recibe fondo, altura 17px, padding y tamaño 10,5px de la insignia. El contador lateral hereda margen automático de conversación salvo reglas adicionales. No se mide caja ni contraste. Se conserva ID. |
| 0084, 0085, 0087 | §18.5 y §19.8 | Bloqueados: necesitan WebView/CDP/inspector acreditados, sin acceso personal. |
| 150/100 ms de menús | controls.css:105–147, Popover.tsx:140–181, usePopupMotion.ts:4–30, PopupSurface.tsx:18–95 | Contrato fuente coincide: 150ms apertura, 100ms salida, pointer-events:none, inert y aria-hidden, respaldo 150ms y cleanup al reabrir. Salida congelada, hijos inertes, IDs HTML retirados, movimiento reducido desactiva transición. Sin prueba de fotogramas, clics, interrupción, foco ni reapertura real; no se declara comportamiento validado. |

### 20.5 Matriz de cobertura y escenarios restantes por familias

Leyenda: C = cálculo aislado/modelado; E = contraste estático específico o examen de fixture; B = prueba bloqueada (no ejecutada). Ninguna familia alcanza nivel DOM montado, navegador, componente React ejecutado ni Tauri/WebView2. Los escenarios de la tabla son los casos representativos previstos, no una lista de pruebas ejecutadas. A y B siguen siendo la referencia de las incidencias previas, no evidencia nueva visual.

| Familia | Cobertura C | Escenario pendiente y evidencia requerida |
|---|---|---|
| Barra lateral, rail, cajón, proyectos/worktrees/conversaciones fijadas, soporte y ajustes | C distribución, E fixtures, B visual | 3/30 proyectos, nombres largos, conversaciones simultáneas ficticias; alinear iconos, focos, scroll, menús y actividad, transición expandida/contraída. |
| Barra superior, cápsula y ventanas | C 0049, E 0077, B nativo/visual | Límites de menú, recientes, acciones finales, cambio de espacio, redimensionar, minimizar/maximizar/restaurar, DPI real. |
| Compositor, adjuntos, agente/modelo/razonamiento/permisos/velocidad, Construir/Planificar, objetivos, sugerencias, cola | E fixtures de envío y cola, B visual | Texto largo con adjuntos, nombre largo, run/cola, cambio rápido de agente/catálogo, cierre de menú y errores; contrastar 0065/0069/0074/0073. |
| Microanimaciones | E contrato, B render | Escape, clic fuera, cambio rápido, reapertura, cambio de agente/conversación, reduced/off, hit testing y geometría en transición. |
| Conversaciones/mensajes | E fixtures, B visual | Markdown, código ancho, tabla, enlaces, tools, errores, cancelación, regeneración, copia, edición, bifurcación, búsqueda, scroll histórico mientras streaming. |
| Planes/preguntas/permisos | E capacidad parcial del mock, B interacción | Fixtures únicos/múltiples, respuesta propia, historial no interactivo, aprobaciones y transferencias; correlacionar resultado real del mock y estados. |
| Context Engine/sesiones | B | Memoria, contexto, objetivos, compactación, notas, import/export, recuperación, archivado y bifurcación; no reabrir 0016. |
| Activity Center | E 0086 y fixture de actividad, B visual | Contadores simultáneos, estados/errores, tareas/subagentes, navegación, cola, cancelación, lista extensa y cajas reales. |
| Workbench | C ancho, E fixture lectura, B visual | Árbol/pestañas, rutas, errores y archivos inexistentes, diffs, terminal, stats, scroll independiente, cambios rápidos, proyecto y worktree. 0088 no se vuelve a medir. |
| Live Preview | C ancho del panel, B nativo | Páginas locales ficticias, inspector, captura, consola/red, servidor detenido, ventanas independientes, overlays, seguridad 0084/0085/0087. |
| Visualizaciones/widgets | E 0053, B render | Mermaid, SVG, HTML estático, charts, tablas, forms, widgets, zoom, ampliación, carga/errores y aislamiento frente a un bloque inválido. |
| Mascotas/fondos | E parámetros de mock, B visual | Aura/Flujo en reposo, escritura, pensamiento, ejecución, espera, final/error; relación con compositor/cola, fondos/patrones, cambio de agente, reduced, ajustes, resize y presencia. No repetir 0076. |
| Ajustes | E 0043/0077/fixtures, B UI | Apariencia, cuentas, modelos, razonamiento, permisos, contexto/memoria, avisos, backup/restauración, actualización/reportes, idioma y preferencias; fixture sin servicios reales y persistencia simulada verificable. |
| Diseño adaptable | C 52 combinaciones, B visual/nativo | Matriz CSS y real 760×520, 1280×720, 1366×768, 1920×1080, frontera 839/840, 1024×600; zoom y DPI diferenciados. |
| Accesibilidad | E 0043, C 0049, B práctica | Tab/Shift+Tab, flechas, Enter, Escape, restaurar foco, diálogo, nombres/roles/estados, hit boxes, contraste efectivo, status/error y movimiento reducido. |
| Internacionalización | E casos conocidos 0053, B bilingüe | Cambiar ES/EN en vivo, estados vacíos/errores, aria, texto largo, formato y desbordamientos; no traducir contenido de agentes/usuario. |
| Consistencia visual | E 0086, B visual | Comparar botones, iconos, radios, espaciado, fuentes, colores, menús, diálogos, sombras, contadores y hover/focus/disabled. |
| Recorridos funcionales UI | E inventario de mock, B interacción | Crear conversación, cambiar proyecto/agente, guardar preferencias, envío/cancelación/cola, preguntas/planes, Activity Center, Workbench y sesiones; contrastar efecto y mensaje de estado. |

WCAG 2.2 AA se mantiene como referencia técnica: navegación por teclado (2.1.1), foco visible/no oculto (2.4.7/2.4.11), contraste (1.4.3/1.4.11), objetivo de tamaño (2.5.8, con sus excepciones) y nombre/rol/valor (4.1.2). El modelo de geometría no mide conformidad. No se han calculado ratios de colores aislados como si fueran contraste efectivo sobre Glass. No se ha usado lector de pantalla. No se han tomado capturas; ninguna pantalla se ha renderizado en esta etapa. No hay resultados nuevos de preferencia estética ni de mejora opcional que justifiquen modificar el diseño.

### 20.6 Consolidación, recomendaciones y estado

- Nuevas incidencias de producción confirmadas en C: 0. Se amplía 0049 con geometría modelada y se documenta distribución adaptable; 0043, 0053, 0077, 0086 se reconcilian con fuentes ya registradas sin repetir su reproducción histórica ni crear IDs. 0084/0085/0087 no se reproducen. La limitación del oráculo web es de QA y no se convierte automáticamente en incidencia productiva. No se añade hipótesis numerada sin evidencia suficiente.
- Acumulado P0=0, P1=6, P2=42, P3=39, P4=0 (87 confirmadas en distintos niveles de evidencia); 0016 sigue siendo la única hipótesis numerada, no reabierta. Siguiente ID DUO-AUD-0089.
- Prioridad para futura sesión de comprobación segura: (1) acreditar aislamiento nativo antes del arranque o realizar mock web en perfil inequívocamente independiente bajo recursos estables; (2) reproducir 0049/0043/0086 y 0053 en ventana mínima/1366×768 con estados simultáneos; (3) recorrer familias de §20.5 con fixtures específicos que fallen ante comandos no soportados; (4) solo si hay Tauri QA seguro, contraste nativo de 0084/0085/0087, zoom, DPI, ventanas y recuperar mediciones pendientes de §19.8 (RAM/CPU/GPU reposo, arranque, gráfico, liberación y auxiliares). No se propone corrección inmediata ni rediseño.
- No se han obtenido nuevas mediciones nativas de B; su informe separado permanece intacto, sin nuevas cifras de consumo atribuibles a Duovra.

**Cierre de la ejecución autorizada de C por bloqueo preventivo de recursos y aislamiento nativo no acreditado.** Se conserva la cobertura posible (contrastes dirigidos y dos matrices aritméticas) y se deja explícita la falta de cobertura visual efectiva de las familias. La Etapa C no puede declararse una auditoría visual integral completada ni una validación funcional de la interfaz distribuida. No se inicia D, no se corrige producción ni se crean commits.

### 20.7 Reanudación tras reinicio — preflight, alternativa preparada y estado efectivo (27/11/2026, 19:12–19:15 CET)

Se conserva íntegramente el cierre condicionado de §20.1–20.6. El reinicio comunicado por el usuario no se interpreta como confirmación de recursos libres. Nuevo preflight, terminales 43312 y 38748, sin arranque de la aplicación: RAM física visible 8.295.652 KiB; consulta inicial libre física 266.092 KiB (~260 MiB), libre virtual 7.182.088 KiB de 19.986.852 KiB. C: libre 35.915.653.120 bytes (~33,45 GiB); no se detectó otro volumen mediante Get-PSDrive en esta sesión. Serie CIM del sistema completo, 8 muestras entre 18:13:20 y 18:13:38 UTC, a intervalos de ~2,6 s. Los datos se conservan en output/qa/visual-stage-c/preflight-restart.json:

| Indicador | Mínimo | Máximo | Observación |
|---|---:|---:|---|
| RAM disponible (MiB) | 198 | 527 | Media 448,25; 0/8 muestras alcanzan 1.536 MiB. Todas por debajo de 750 MiB. |
| Memoria comprometida (MiB) | 12.561 | 12.983 | Límite 19.518 MiB; 64–66 % según CIM. |
| Pages/sec | 403 | 48.590 | PageReads/sec 75–7.073; PageWrites/sec 0 en las muestras. No se identifica este contador con tráfico exclusivo de pagefile. |
| CPU del sistema (%) | 11 | 95 | Media 44,75 %; tres muestras superiores a 50 %, no es una referencia de reposo estable. |

Inventario limitado (nombre, PID, Working Set): Chat On Steroids PIDs 7260/11948/14232/10004/4748 con 721/639/537/453/435 MiB respectivamente; ChatGPT PID 16144 323 MiB; MsMpEng PID 5136 291 MiB; Memory Compression PID 3212 261 MiB; Chat On Steroids PID 18664 218 MiB; RazerAppEngine PID 2708 167 MiB. Working Set puede contener memoria compartida; no se suman estos valores como memoria privada ni se atribuyen a Duovra. No se finalizan procesos ni se accede a perfiles personales. La máquina sigue bajo presión física, independientemente del espacio libre y de la reducción del porcentaje comprometido respecto de §20.1.

**Decisión:** se conserva ≥1,5 GiB disponibles sostenidos antes de iniciar navegador/Vite o Tauri y parada preventiva a 750 MiB. Las ocho muestras incumplen incluso el umbral de parada. No se fuerza un arranque ni se ejecuta una compilación.

#### 20.7.1 Inventario y preparación de aislamiento

Tag v1.0.11 resuelve a 9b03151d7a52dc5e5bd27bcd911aaec54c1d5e4e; HEAD efd867b7d4107e3bf203272c5fb968a8fd23466d. Sin diferencias entre tag y HEAD en src, src-tauri, scripts, manifiestos npm y configuración Vite al inicio; git status mostraba únicamente el informe central sin seguimiento. Se localiza target/debug/duovra.exe (409.064.645 bytes, fecha 26/11 22:16 local) y directorios de caché incremental/fingerprint/deps/build; no target/release ni ejecutables bajo output. El binario debug sigue sin identidad QA acreditada. scripts/qa/agent-experience-tauri.json contiene dev.duovra.studio.qa.agents y updater.endpoints vacío; esa identidad no está en la lista de subperfiles UUID de lib.rs y la desactivación del endpoint de reportes no se deduce de esa configuración. RC1 QA sí desactiva reportes por identidad, pero corresponde a 0.6.0-rc.1. La resolución de ejecutables nativos conserva fallback a PATH/directorios conocidos. No hay evidencia de una BD sintética presembrada, de identidad binaria correcta ni de aislamiento completo de perfil Windows. No se ejecutan 0047/0082 ni se conecta a una instancia CDP desconocida. Una compilación nativa con configuración nueva no es viable con el preflight y por sí sola no resuelve el fallback. No se declara resuelto el aislamiento nativo.

Alternativa preparada (no ejecutada): Vite y Playwright Core instalados, caché node_modules/.vite y dist existentes, Chrome y Edge instalados en sus rutas habituales. No se da por hecho que dist esté compilado con mock. Se añaden exclusivamente bajo output/qa/visual-stage-c/ (ignorado por Git) los archivos launch.ps1, launch.mjs y README.md. El diseño del arnés exige preflight de siete muestras en 30 s (1.536 MiB en todas, CPU media ≤50 %), guarda de RAM antes de Node/Vite y parada a 750 MiB. Prevé verificación del tag y del código frente a él, puerto de loopback estricto 14733, perfil de navegador efímero de Playwright, sin conexión a CDP ajeno, sin Tauri, sin CLI, sin actualizador ni reportes externos, sin .env del proyecto, bloqueo de solicitudes de página de origen distinto, WebSockets y service workers. El bloqueo es a nivel de navegador, no una garantía de aislamiento de red del sistema operativo. La rama mock se fuerza mediante el frontend real en modo desarrollo; el overlay Vite verifica native=false antes de instalar el transporte, amplía los proyectos sintéticos a 20/30/60 sin alterar el fichero de producción, marca bootstrap simulado y rechaza comandos de fixture no implementados. Se prevé conservar estado, errores y captura inicial si se alcanza #workspace-main visible. Los escenarios existentes son chat, inicio, pregunta (texto ficticio, no necesariamente interacción estructurada) y cola; español/inglés, movimiento reducido y siete tamaños CSS incluidos 839/840. No se acreditan todavía la compatibilidad del arnés, el arranque, la eficacia de sus guardas en ejecución, ni la suficiencia de las fixtures. Si falla el mock, documentar limitación de QA, no imputarla al producto.

Comando previsto desde el worktree: `& .\output\qa\visual-stage-c\launch.ps1 -Projects 30 -Size 1366x768 -Lang es`. No se inicia en esta sesión; no se deja instancia activa. README documenta parámetros y cierre. Los resultados de la siguiente sesión deberán distinguir navegador real, transporte funcional simulado y Tauri nativo. No se modifica ninguna prueba existente.

#### 20.7.2 Cobertura efectiva y mediciones

| Familia de interfaz | Resultado de esta reanudación | Motivo específico |
|---|---|---|
| Barra lateral/superior, proyectos y worktrees | Bloqueada | Preflight; preparado fixture de 3/20/30/60 proyectos, sin render ni interacción. |
| Compositor y microanimaciones | Bloqueada | Preflight; escenarios de inicio y cola disponibles, sin clics, foco, frames ni tiempos. |
| Conversaciones | Bloqueada | Preflight; historial mock existente, sin DOM ni streaming integrado. |
| Agentes, planes, preguntas, permisos, Activity Center, Context Engine y sesiones | Bloqueada | Preflight; mock parcial, interacciones estructuradas adicionales pendientes. |
| Workbench | Bloqueada | Preflight; lectura sintética existente, resto del transporte no acreditado. |
| Live Preview | Bloqueada | Preflight y ausencia de Tauri aislado; inspector/CDP, ventanas y servidor nativos no ejercitados. |
| Visualizaciones y widgets | Bloqueada | Preflight; sin pintura ni interacción. |
| Ajustes, apariencia, mascotas, internacionalización y accesibilidad | Bloqueada | Preflight; idioma, tamaños CSS y movimiento reducido parametrizados, sin recorrido ni contraste efectivo. |

Escenarios visuales ejecutados: 0; satisfactorios: 0 (no se considera fallo del producto); capturas/DOM nuevos: 0. No se repiten los cálculos ni comprobaciones satisfactorias de A/B/C. Los contrastes prioritarios 0043, 0049, 0053, 0077 y 0086 quedan pendientes de evidencia visual efectiva; se mantienen su estado y evidencias anteriores. No se certifica WCAG 2.2 AA, traducción, zoom, DPI ni animaciones. No se reabre 0016.

No se recuperan mediciones nativas de rendimiento: arranque, CPU/RAM/GPU atribuibles, reposo/minimización, mascota/fondo, Workbench, Live Preview, historial extenso, streaming, animaciones y liberación de recursos siguen bloqueados por el preflight y el aislamiento nativo. No se extrapolan cifras del host ni del mock a Duovra. El informe independiente de B permanece intacto porque no hay nuevos resultados nativos; §19.8–19.11 siguen vigentes.

**Estado:** Etapa C permanece abierta para validación visual real. 87 incidencias confirmadas acumuladas (P0=0, P1=6, P2=42, P3=39, P4=0); nuevas 0; 0016 hipótesis pendiente; próximo ID 0089. Ninguna incidencia corregida, ninguna gravedad modificada, no se inicia D. La alternativa web queda preparada para ejecución futura bajo recursos suficientes; no se presenta como entorno validado. No se crean commits, no se publica ni se modifica producción.

### 20.8 Reanudación con perfil web ligero y revisión del arnés (27/11/2026, 19:24–19:25 CET)

Se mantienen §20.1–20.7 y sus evidencias originales. El usuario autorizó excepcionalmente reconsiderar el margen de 1,5 GiB solo para una prueba web ligera, progresiva y supervisada; se conserva el perfil estándar de 1.536 MiB, se fija el perfil explícito `-Light` en 1.024 MiB para arranque y se conserva la parada a 750 MiB. No se amplía esta excepción a Tauri; no se realizan benchmarks ni mediciones de rendimiento del producto bajo presión. Se seleccionó una sola instancia de Chrome/Playwright, un contexto efímero y una sola página prevista, escena inicial c3/inicio a 1366×768 CSS, ES, 3 proyectos. No se abre Tauri ni se usa cuenta, CLI, base personal o proveedor. Se reutiliza el frontend del tag con Vite y los módulos instalados; no se ejecuta un build completo. Vite sí inicia automáticamente el escaneo/optimización de dependencias durante el arranque, hecho observado y no excluido del coste de la prueba.

#### 20.8.1 Correcciones de QA y regresiones

Las tres deficiencias de la revisión previa pertenecen al arnés, no a las incidencias DUO-AUD:

- Política común en resources.ps1 para launch.ps1 y monitor.ps1: siete muestras en preflight, 5 s entre consultas; memoria disponible mínima según perfil, CPU media ≤50 %, compromiso <80 %, rechazo de contadores inválidos, umbral grave Pages/sec ≥10.000 o PageReads/sec ≥1.500, dos muestras consecutivas Pages/sec ≥2.000 o PageReads/sec ≥300, deterioro de RAM ≥512 MiB y aumento de compromiso ≥512 MiB o 5 puntos porcentuales respecto a referencia. Durante ejecución, monitor CIM de aproximadamente 5 s, guarda Node de memoria a 1 s, watchdog de 15 s sin muestra, y parada ante tres muestras de CPU ≥95 %. Son límites operativos conservadores de QA, no criterios de diagnóstico de rendimiento de Duovra.
- fixture-state.mjs y overlay.mjs: escrituras sintéticas explícitas de borradores, adjuntos, preferencias de agente/modelo/esfuerzo, permisos y modo de trabajo con estado por conversación/agente. Las preferencias vacías conservan la selección anterior del agente. Se añaden conversaciones nombradas de planes, preguntas, contexto/objetivos, visualizaciones (Mermaid/SVG/HTML), widgets (tablas, gráficos, formularios) y errores; handlers para interacciones, memorias/objetivo, búsqueda, capacidades, árbol/lectura/diff de archivos ficticios, y shell/estado de Live Preview. La implementación es parcial; no convierte un mock de IPC en evidencia de funcionalidad nativa. Se conserva rechazo explícito de comandos no soportados, incluidos plugins nativos no simulados; la versión del fixture se identifica como 1.0.11/fixture. La extensión del número de proyectos (20/30/60) se hace en memoria sobre el escenario inicial de 3.
- capture.mjs: estado listo exige marcador mock no nativo, bootstrap, store sin error, conversación esperada, historial cargado, compositor, título y main presentes, y desaparición de .studio-intro. Se verifica antes y después de capturar, se comprueba PNG y se registra captura operativa solo tras su confirmación; las evidencias de navegación/intro se guardan como startup, sin confundirlas con captura operativa.
- El lanzador comprueba tag y ausencia de cambios en el ámbito de producción, exige ticket de preflight válido, monitor antes de iniciar Vite, servidor estricto en 127.0.0.1:14733, control Playwright en loopback, contexto efímero, una página, bloqueo de requests de origen distinto y WebSockets, service workers y descargas deshabilitados, y rechazo de ventana nativa/origen incorrecto antes del bootstrap mock. No equivale a un sandbox de red a nivel de SO. Las pruebas ligeras verifican política de URL y transformación del fixture, no una sesión de navegación: el intento se interrumpió antes de crear contexto y página. No se afirma probado dinámicamente el bloqueo externo del navegador ni su aislamiento integral operativo.
- audit-session.mjs queda preparado para recorridos secuenciales de compositor, menús y foco, 20/30/60 proyectos, historial y contadores, Activity Center, planes/preguntas, contexto/objetivos, Workbench/Live Preview shell, visualizaciones/widgets, ajustes, tamaños y errores. Registra observación DOM/captura o bloqueo, no PASS automático del producto. No se ejecutó; faltan por validar sus selectores, sincronización integrada y cobertura funcional de los flujos más complejos, incluidos streaming, gestión completa de sesiones, edición/regeneración, interacción completa con widgets, temas/mascotas, y restauración, notificaciones, actualizador y reportes.

Regresiones aisladas ejecutadas antes del preflight, terminal 9503, exit 0: 13 comprobaciones PowerShell (estabilidad, límites RAM estándar/ligero/runtime, compromiso, paginación severa/sostenida, lecturas, deterioro, CPU y contador ausente), 8 grupos de aserciones Node (persistencia aislada de borradores/adjuntos, preferencias, permisos/modo, escenarios/handlers, señal de escenario listo, captura confirmada y rechazo si falla, origen exacto, transformación del mock del tag y sintaxis TS). Sintaxis Node de launch.mjs/audit-session.mjs y análisis sintáctico de cuatro PowerShell satisfactorios. Evidencia de salida resumida en output/qa/visual-stage-c/regressions-20261127.json. El nuevo criterio CPU sostenida está implementado; no se dispone de una regresión específica adicional para él. No se repiten pruebas satisfactorias de A/B ni la anterior matriz estática.

#### 20.8.2 Preflight único y ejecución efectiva

Preflight-20261127-182514-783.json: siete muestras 18:24:41–18:25:14 UTC, intervalo aproximado 5,6 s, perfil light, status passed. Memoria física disponible 1.176–1.252 MiB (todas ≥1.024, ninguna alcanza 1.536); compromiso 12.560–12.621 MiB de 19.518 MiB, 64 %; CPU 9–24 %, media 17,86 %; Pages/sec 0–452, PageReads/sec 0–76; disco 35.817.832.448 bytes libres. Este es el primer preflight aprobado tras la excepción explícita de recursos; no acredita estabilidad de la aplicación ya iniciada.

Se ejecutó una sola vez `& .\output\qa\visual-stage-c\launch.ps1 -Light -Audit -Scene inicio -Projects 3 -Size 1366x768 -Lang es`, terminal 25386. Evidencia nueva: output/qa/visual-stage-c/run-2026-11-27T18-25-15-648Z/session.json y resources.jsonl. Lanzador iniciado 18:25:15.661 UTC; Vite inició escaneo/optimización de dependencias y Chromium arrancó como proceso propio, PID 7516. Vite emitió aviso deprecatorio de envFile (no defecto de producción). El monitor PID 13976 registró:

| UTC | RAM disponible MiB | Comprometida MiB | Compromiso % | Pages/sec | PageReads/sec | CPU % | Decisión |
|---|---:|---:|---:|---:|---:|---:|---|
| 18:25:17.299 | 1.146 | 12.728 | 65 | 0 | 0 | 23 | continuar |
| 18:25:23.095 | 871 | 13.015 | 66 | 25.809 | 305 | 74 | severe-paging |

Se activó parada por paginación grave a pesar de superar todavía el suelo de RAM de 750 MiB. Fin registrado 18:25:23.118 UTC; exit 2, status blocked-resource-runtime, reason severe-paging. El error de browser.newContext (Target page, context or browser has been closed) coincide con la interrupción deliberada y no constituye un defecto del producto. No se llegó a navegar al frontend: startup vacío, captures=[], scenarios=[], networkBlocked=0. Se confirma actuación real de la guarda y cierre de recursos propios: browser.close, browserServer.close, vite.close OK, browserExited y monitorExited true; terminal 25570 verifica ausencia de PID 7516 y 13976 y de conexión/listener TCP de puerto 14733. No se deja QA abierta. No se inspeccionan ni cierran aplicaciones personales. El contador Pages/sec es del sistema entero, incluye actividad de páginas y no mide exclusivamente pagefile ni permite atribuir el pico a un proceso aislado. No se realiza un segundo intento ni se baja el umbral de seguridad tras el pico.

#### 20.8.3 Estado de cobertura y limitaciones

| Familia | Cobertura visual efectiva de esta ejecución |
|---|---|
| Barra lateral/superior, proyectos y worktrees, geometría adaptable | 0; arnés preparado, sin página |
| Compositor, microanimaciones, conversaciones y estados de error | 0; persistencia mock y sincronización de captura probadas aisladamente |
| Planes, preguntas, permisos, Context Engine, Activity Center y sesiones | 0; fixtures/handlers parciales preparados |
| Workbench y Live Preview | 0; shell y datos simulados preparados, nativo no acreditado |
| Visualizaciones, widgets, fondos, mascotas y ajustes | 0; escenarios parciales preparados, sin render |
| Accesibilidad, idioma, contraste, foco y consistencia | 0; sin DOM ni teclado real |

Escenarios visuales ejecutados 0, satisfactorios 0, capturas/DOM 0. Sin contrastes efectivos adicionales de 0043, 0049, 0053, 0077, 0086. No se certifica WCAG, escala nativa ni traducciones. No se recuperan mediciones nativas ni se toca informe B, según la última instrucción de no realizar benchmarks bajo presión. El aislamiento de Tauri continúa pendiente, con las mismas restricciones de §19.3/20.7. Para próxima sesión conservar el perfil estándar y la excepción light solo si se autoriza, con las guardas; reutilizar el frontend y cache QA existente únicamente cuando el preflight sea estable. No hay necesidad de repetir las regresiones aprobadas salvo cambios de arnés.

**Estado actualizado:** C sigue abierta, ahora con intento real de arranque web abortado preventivamente antes de representar interfaz. Acumulado 87 (P0=0, P1=6, P2=42, P3=39, P4=0); nuevas 0, hipótesis 0016 pendiente, siguiente ID 0089. Sin correcciones de producción, modificación de pruebas existentes, proveedores reales, commits, push ni inicio D. El arnés es QA preparado con regresiones aisladas satisfactorias, no entorno visual validado. Git confirma ausencia de diferencias productivas respecto al tag; queda el informe central sin seguimiento y los archivos temporales QA ignorados por Git.
