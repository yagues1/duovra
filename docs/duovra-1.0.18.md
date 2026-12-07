# Duovra 1.0.18 — Recovery & Refinement

Documento de seguimiento técnico e inventario de las 30 actuaciones para la reconstrucción selectiva de **Duovra 1.0.18**.

## Referencias oficiales y entorno de trabajo

- **Repositorio**: `yagues1/duovra`
- **Referencia `v1.0.16`**: `359ac7a233dba95f4d13cb9240ef10597b46f5c3` (referencia de rendimiento, fluidez y estabilidad visual)
- **Referencia `v1.0.17`**: `4aa3fbac4c2472843f1c3bccbf2b7cdd0ae8b798` (base de migración, compatibilidad y correcciones de seguridad)
- **Worktree de desarrollo**: `Duovra-1.0.18`
- **Rama**: `feat/duovra-1.0.18`

## Matriz de compatibilidad y seguridad preservada (Fase 0)

Antes de modificar cualquier superficie se verificaron y conservan íntegros los contratos de datos y seguridad procedentes de 1.0.17:

| Área | Garantía preservada |
|---|---|
| Base de datos y migraciones | Esquema SQLite compatible con `1.0.16` y `1.0.17` (`src-tauri/src/db.rs`, `src-tauri/src/db/fixtures/schema-1.0.16.sql`), tablas de conversaciones, mensajes, proyectos, worktrees, borradores e insights sin eliminaciones destructivas. |
| Imágenes y artefactos | Aislamiento por conversación/mensaje/espacio, moderación y revocación de lecturas obsoletas (`src-tauri/src/db/artifacts.rs`, `src/lib/toolImageReads.ts`). |
| Analizador de diffs y enlaces | Protección frente a ReDoS y validación estricta de rutas locales (`src/lib/localLinks.ts`, `src/lib/changes.ts`). |
| Live Preview | Identidad de documento e instancia, protección frente a eventos obsoletos y conservación del borrador (`src/state/livePreview.ts`, `src/components/livepreview/PreviewNote.tsx`). |
| Telemetría y privacidad | Consentimiento explícito, ramas híbrida/automática/opcional y estado pendiente sin atribución retroactiva (`src/lib/telemetry.ts`, `src/components/settings/TelemetryPrivacy.tsx`). |
| Copias de seguridad y actualizaciones | Integridad de respaldo/restauración (`src-tauri/src/backup.rs`) y compatibilidad del flujo de distribución (`src/components/distribution/`). |
| Procesos y sesiones Duo | Contención de procesos (`src-tauri/src/process_tree.rs`) y separación de sesiones/permisos de Duo (`src-tauri/src/duo/mod.rs`, `src-tauri/src/duo/handoff.rs`). |

## Inventario de las 30 actuaciones

| ID | Actuación | Fase | Estado real | Notas técnicas |
|---|---|---|---|---|
| 01 | Cuota de Claude | Fase 5 | Pendiente (sondeo experimental desactivado) | Sondeo experimental desactivado (`claude_quota.rs`) al no poder validarse con cuenta real; retirado el auto-sondeo al abrir en `useClaudeQuota.ts` manteniendo reloj local y lecturas de turnos |
| 02 | Selección de elementos en Live Preview | Fase 2 | Completada (tests en verde; pendiente revisión visual en WebView2) | Retoque visual Liquid Glass en `PreviewNote.tsx` y `live-preview.css` conservando identidad y borrador (`Phase2.test.tsx`, `livePreview.test.ts`) |
| 03 | Tarjeta de progreso de Duo | Fase 6 | Completada y verificada visualmente (Chromium/fixtures) | Reconstruidos los estilos Liquid Glass de `.duo-card` y pasos en `duo.css` e iconos de proveedor (`ProviderMark` + `data-agent`) en `DuoCard.tsx`; verificada en `duo-card-1366-es.png` y `duo-card-completed-1366-es.png` |
| 04 | Rediseño de Datos y privacidad | Fase 1 | Verificada (1.0.17) | `TelemetryPrivacy.tsx`, `telemetry.ts` intactos |
| 05 | Selector Duo en Chat y Ajustes | Fase 6 | Completada y verificada visualmente (Chromium/fixtures) | Unificados `DuoComposerControl.tsx`, `DuoConfigPanel.tsx`, `DuoSettings.tsx`, cabecera en `SettingsView.tsx` y traducciones en `en.ts`; 20 capturas en `duo-shots-1018/` (`0` desbordamiento horizontal, `.duo-menu` con desplazamiento vertical en `760x520`) |
| 06 | Arranque maximizado y restauración de ventana | Fase 1 | Verificada (1.0.17) | `window_geometry.rs`, `lib.rs` intactos |
| 07 | Imágenes de herramientas | Fase 2 | Completada (tests en verde; pendiente captura dedicada) | Agrupadas dentro de `TurnActivity`, ocultas y sin cargar si contraído, miniaturas compactas en `ToolImages.tsx`/`visual.css`; test en `TurnActivityImages.test.tsx` (2/2) y `toolImageReads.test.ts` (7/7) |
| 08 | Desglose de operaciones | Fase 2 | Completada y verificada visualmente (Chromium/fixtures) | Leyenda en una sola línea en `panel.css` (`.ap-composition`/`.ap-legend`) con `@container (max-width: 300px)`; verificada en `pestanas.png` (`2 comandos · 1 lectura · 1 búsqueda · 1 edición`) |
| 09 | Contadores de cambios | Fase 4 | Completada y verificada (Chromium/Rust) | Separados cambios seguidos (`Cambios en Git`) de `Sin seguimiento` plegado por defecto en `WorkspaceViews.tsx`/`WorkbenchTabs.tsx`/`RightPanel.tsx`; `contador-git` con insignia `2` y `1001` sin seguimiento plegados; test `duovra_1018_anidados_y_worktree_huerfano` en verde |
| 10 | Visor de diffs | Fase 4 | Completada (tests en verde; pendiente revisión visual dedicada) | `GitDiffView` en `RightPanel.tsx` consulta `api.gitDiff` directamente sin `api.gitStatus` previo; protecciones ReDoS en `changes.ts`/`diff.ts` intactas |
| 11 | Rendimiento de Workbench | Fase 3 | Completada y verificada (Chromium/fixtures) | Preservación selectiva con `<Keep>` de vistas fijas y hasta 3 pestañas recientes (`keepRecent`) y caché de revisión en `FileView`; cambio de pestañas `pestanas-git-lento` en `156.5 ms` (mediana de selección) y `Cambios` caliente en `17.7 ms` |
| 12 | Enlaces locales | Fase 4 | Completada (tests en verde; pendiente revisión visual dedicada) | Soporte para `%` literal, `:linea:col`, `#L`-rango y rutas Windows con `/` inicial en `localLinks.ts` (`21/21`) y `Markdown.tsx`; error en `FileView` (`RightPanel.tsx`) con `Reintentar`, `Copiar ruta` y `Archivos` |
| 13 | Agrupación de comandos y operaciones fallidas | Fase 1 | Verificada (1.0.17) | `TurnActivity.tsx`, `turnActivity.ts` intactos |
| 14 | Resumen de archivos modificados | Fase 4 | Completada (tests en verde; visible en capturas) | `ChangesSummary` en `Messages.tsx` activo también durante el turno (`items` en vivo), límite inicial de 5 y totales completos/parciales |
| 15 | Nuevos iconos de Chat, Estadísticas y Ajustes del Dock | Fase 1 | Verificada (1.0.17) | `Dock.tsx` (`MessageCircle`, `ChartNoAxesCombined`, `Settings`) |
| 16 | Eliminación de Actividad global del Dock | Fase 1 | Verificada (1.0.17) | `ActivityButton` retirado de `Dock.tsx` |
| 17 | Porcentaje restante de cuotas | Fase 5 | Completada (tests en verde; pendiente revisión visual en Ajustes) | Coherencia de porcentaje restante y tooltips entre `HaloQuota.tsx` y `QuotaBar.tsx` (`QuotaSystem.test.tsx`, `HaloQuota.test.tsx`, `QuotaBar.test.tsx`) |
| 18 | Estructura visual de cuotas | Fase 5 | Completada (tests en verde; pendiente revisión visual en Ajustes) | Cabecera unificada y estable sin saltos (`.halo-panel-head`, `.settings-quota-heading`, `.settings-quota-actions`) en `SettingsView.tsx`, `dock.css` y `settings.css` |
| 19 | Continuación automática de Codex | Fase 5 | Implementada (solo simulación acreditada; pendiente validación con cuenta real de Codex) | Corregido soporte para perfil predeterminado (`accountId: null`) en `QuotaNotice.tsx`, `store.ts`, `commands.rs` y `agents/queue.rs` conservando guardas de seguridad (`phase6c_continuation`) |
| 20 | Cuotas agotadas | Fase 5 | Completada (tests en verde; pendiente revisión visual dedicada) | Bloqueo semanal marca todas las ventanas generales como indisponibles en gris neutro (`--quota-exhausted`, `data-blocked`) sin falsear el porcentaje usado |
| 21 | Cinco conversaciones recientes por carpeta (Mostrar más / menos) | Fase 1 | Verificada (1.0.17) | `ConversationRows` en `Sidebar.tsx` |
| 22 | Preferencias habituales de esfuerzo y permisos | Fase 7 | Completada y verificada (Vitest) | Re-resolución de `resolvePrefs` y aplicación de permisos habituales seguros en conversaciones provisionales reutilizadas (`store.ts`), respaldo `defaults.effort.<agent>` en `ModelPicker.tsx`; `dailyPhase6c.test.ts` (9/9) |
| 23 | Eliminación del fondo resaltado del selector de permisos peligrosos | Fase 1 | Verificada (1.0.17) | `.perm-btn[data-risk='danger']` neutro en `composer.css` |
| 24 | Fondos neutros en los bloques técnicos del chat | Fase 1 | Verificada (1.0.17) | `--surface-sunken` / `--surface-hover` en `conversation.css` |
| 25 | Traducción de los estados de las conversaciones | Fase 1 | Verificada (1.0.17) | `permiso`, `espera`, `parando`, `activo` con `tr()` en `Sidebar.tsx` y `en.ts` |
| 26 | Animación de refresco de cuotas | Fase 5 | Completada (tests/CSS en verde; pendiente revisión visual en vivo) | Giro centrado y estable con `.quota-refresh-icon` (`transform-box: fill-box; transform-origin: center`) en Dock y Ajustes respetando movimiento reducido |
| 27 | Transiciones de Workbench | Fase 3 | Completada y verificada (Chromium/fixtures) | Transición solo con `opacity` y `translate` sobre el panel en `graphite.css`/`App.tsx`, sin `@property` sobre el ancho del chat (`mainWidths: 1`, apertura Codex `184.6 ms` vs `450.8 ms` en `1.0.17`) |
| 28 | Desplazamiento del chat | Fase 3 | Completada y verificada (Chromium/fixtures) | Recuperado scroll directo de `1.0.16` en `ChatView.tsx`; retirada regla `content-visibility: auto` en `conversation.css` al detectarse salto en `ancla-lectura`; verificado `anchorStart: turn-long-81` con `anchorMaxShift: 0` |
| 29 | Aura y Flujo | Fase 3 | Completada y verificada (Chromium/fixtures) | Recuperados `MascotHost.tsx` y `mascot.css` de `v1.0.16`; verificadas en escenario (`workbench-codex`, `workbench-claude`) y posada sobre compositor (`contador-git.png`) |
| 30 | Unificación de los colores del Dock y la barra lateral | Fase 1 | Verificada (1.0.17) | `--glass-solid` en `dock.css` y `graphite.css` |

## Pruebas base verificadas al inicio

- `npm --prefix Duovra-1.0.18 run typecheck`: OK (código 0)
- `npm --prefix Duovra-1.0.18 test`: 83 archivos, 549 pruebas en verde (Vitest)

## Pruebas tras Bloque 1 (Fase 2)

- `npm --prefix Duovra-1.0.18 run typecheck`: OK (código 0)
- `npm --prefix Duovra-1.0.18 test`: 84 archivos, 551 pruebas en verde (incluye `TurnActivityImages.test.tsx`, 2/2)
- `npm --prefix Duovra-1.0.18 run build`: OK (`vite build` en 5.53s)

## Pruebas tras Fase 3A (Actuaciones 28 y 29)

- `npm --prefix Duovra-1.0.18 run typecheck`: OK (código 0)
- `npm --prefix Duovra-1.0.18 test`: 84 archivos, 551 pruebas en verde
- `npm --prefix Duovra-1.0.18 run build`: OK (`vite build` en 4.88s)

## Pruebas tras Bloque 3 (Fase 3B y Fase 4: 09, 10, 11, 12, 14, 27)

- `npm --prefix Duovra-1.0.18 run typecheck`: OK (código 0)
- `npm --prefix Duovra-1.0.18 test`: 84 archivos, 552 pruebas en verde (incluye `localLinks.test.ts` 21/21 y `i18n.test.ts` 11/11)
- `npm --prefix Duovra-1.0.18 run build`: OK (`vite build` en 5.44s)


## Pruebas tras Bloque 4 (Fase 5 y Fase 7: 01, 17, 18, 19, 20, 22, 26)

- `npm --prefix Duovra-1.0.18 run typecheck`: OK (código 0)
- `npm --prefix Duovra-1.0.18 test`: 85 archivos, 555 pruebas en verde (incluye `QuotaSystem.test.tsx` 2/2 y `dailyPhase6c.test.ts` 9/9)
- `npm --prefix Duovra-1.0.18 run build`: OK (`vite build` en 17.12s)
- `cargo test --manifest-path Duovra-1.0.18/src-tauri/Cargo.toml --lib --locked duovra_1018`: OK (1 passed)
- `cargo test --manifest-path Duovra-1.0.18/src-tauri/Cargo.toml --lib --locked phase6c_continuation`: OK (1 passed)

## Pruebas tras Bloque 5 (Fase 6: 03, 05)

- `npm --prefix Duovra-1.0.18 run typecheck`: OK (código 0)
- `npm --prefix Duovra-1.0.18 test`: 85 archivos, 555 pruebas en verde (incluye `duo.test.ts` 18/18, `duoStart.test.ts` 2/2 e `i18n.test.ts` 11/11)
- `npm --prefix Duovra-1.0.18 run build`: OK (`vite build` en 6.68s)

## Pruebas finales tras Bloque 6 (retirada de `content-visibility: auto`, Rust completo y comparativa Chromium)

- `npm --prefix Duovra-1.0.18 run typecheck`: OK (código 0)
- `npm --prefix Duovra-1.0.18 test`: **85 archivos, 555 pruebas en verde** (Vitest)
- `npm --prefix Duovra-1.0.18 run build`: OK (`vite build` en 5.22s)
- `cargo test --manifest-path Duovra-1.0.18/src-tauri/Cargo.toml --lib --locked` (ejecutado fuera de sandbox por enlaces duros y retención de servidor descendiente en pruebas): **341 passed; 0 failed; 4 ignored** (en 107.89s; dentro del sandbox fallaron 4 pruebas por `PermissionDenied` y retención del servidor descendiente).

## Comparativa en Chromium con fixtures (`scripts/qa/experience-1018.mjs`, `--cycles=5`)

> **Alcance:** mediciones reproducibles en Chrome headless (`1366x768`, `dpr=1`) sobre builds `dist` con transporte fixture/mock; no equivalen a pruebas con proveedores reales ni en WebView2 nativo de Windows.

Nota técnica: en la primera medición se detectó que `content-visibility: auto` en `src/styles/conversation.css` rompía `ancla-lectura` (`start: null`, salto posterior de `438.47 px` al expandir turnos fuera de pantalla). Se retiró en `a3952d0` y se repitió la ejecución completa sobre `1.0.18`:

| Escenario / Métrica | `v1.0.16` | `v1.0.17` | `Duovra-1.0.18` |
|---|---|---|---|
| `workbench-codex` apertura (mediana settle / interactivo) | 292.3 ms / 106.3 ms | 450.8 ms / 402.7 ms | **184.6 ms / 99.8 ms** |
| `workbench-codex` anchos de chat (`mainWidths`) | 1 | 7 (reflow continuo) | **1** |
| `workbench-codex` cierre (mediana settle) | 105.3 ms | 390.4 ms | 219.3 ms |
| `workbench-codex` `layoutMs` / `styleMs` | 406.8 ms / 209.1 ms | 1051.7 ms / 582.5 ms | **377.6 ms / 155.8 ms** |
| `workbench-claude` apertura (mediana settle / interactivo) | 284.2 ms / 114.0 ms | 427.3 ms / 394.2 ms | **201.9 ms / 113.7 ms** |
| `workbench-reducido` apertura (mediana settle) | 184.9 ms | 90.2 ms | **107.8 ms** (`mainWidths: 1`) |
| `turno-en-ejecucion` apertura (mediana settle / `layoutMs`) | 287.8 ms / 200.8 ms | 449.4 ms / 613.2 ms | **184.4 ms / 249.5 ms** |
| `ancla-lectura` (`start` / `maxShift`) | `turn-long-81` / `0` | `turn-long-81` / `0` | **`turn-long-81` / `0`** |
| `breakpoints` (`overlayCompressesChat`) | `false` | `false` | **`false`** |
| `redimensionado` paso mediano / `commits` / `longs` | 167 ms / 196 / 65 | 202 ms / 78 / 66 | 216.5 ms / 76 / 66 |
| `pestanas` selección / `Cambios` caliente (mediana) | 396.9 ms / 1251.2 ms | 152.8 ms / 38.1 ms | **181.1 ms / 25.8 ms** |
| `pestanas-git-lento` selección / `Cambios` caliente | 489.8 ms / 1342.9 ms | 167.7 ms / 35.6 ms | **156.5 ms / 17.7 ms** |
| `contador-git` insignia / grupos / filas iniciales | `1003` / `["Sin preparar (unstaged) 2","Sin seguimiento 1001"]` / 1003 | `1003` / 29 filas | **`2` / `["Cambios en Git2","Sin seguimiento1001"]` / 2 filas** |

## Capturas visuales generadas e inspeccionadas

- `Duovra-1.0.18/output/qa/duo-shots-1018/` (20 capturas de `duo-shots-1018.mjs` en `1366x768` y `760x520`, `es`/`en`, `0` desbordamiento horizontal, + 2 capturas dedicadas de `DuoCard`):
  - Inspeccionadas: `chat-cerrado-1366-es.png`, `chat-abierto-1366-es.png`, `chat-avanzado-1366-es.png`, `chat-abierto-760-es.png` (desplazamiento vertical de `.duo-menu` en altura compacta), `ajustes-1366-es.png`, `ajustes-760-es.png`, `duo-card-1366-es.png` y `duo-card-completed-1366-es.png`.
- `Duovra-1.0.18/output/qa/experience-1018/1.0.18/`:
  - Inspeccionadas: `workbench-codex.png`, `workbench-claude.png`, `pestanas.png` (leyenda de desglose en una línea) y `contador-git.png` (insignia `2`, `Sin seguimiento 1001` plegado, Flujo posada sobre el compositor).

## Limitaciones declaradas y verificaciones pendientes

- **Proveedores reales (Claude Code / Codex):** no se han ejecutado llamadas contra cuentas ni CLI reales en esta entrega. En particular, la Actuación 01 sigue **pendiente** con el sondeo experimental de cuota de Claude (`claude_quota.rs` / feature `claude-quota-probe`) desactivado hasta validarse con una cuenta autorizada; la Actuación 19 queda implementada y acreditada únicamente mediante pruebas unitarias y simulación (`QuotaSystem.test.tsx` y `phase6c_continuation`), pendiente de validación real con cuenta de Codex.
- **Entorno nativo WebView2 supervisado (`scripts/qa/native-isolated/`):** `launch.ps1 -Mode Build` sufrió un bloqueo local acreditado por memoria comprometida (`blocked-resource: severe-paging` en `preflight-20261206-222421-259-session.json` y `preflight-20261206-223235-359-session.json`, margen `1455 MiB < 1536 MiB` durante el enlazado GNU `ld.exe`). En consecuencia, las pasadas automáticas `-Mode Run -Workbench` y `-Mode Run -Daily` quedan pendientes de ejecutarse en un equipo o runner Windows con mayor margen de memoria.
- **Revisiones visuales en vivo pendientes:** los retoques específicos de `PreviewNote` (`02`), miniaturas en `TurnActivity` (`07`), `GitDiffView` (`10`), `FileView` error (`12`), cabecera/anillos completos de cuotas en Ajustes (`17`, `18`, `20`, `26`) quedan cubiertos por pruebas automatizadas y compilación, pendientes de revisión manual en el candidato aislado.

## Candidato nativo aislado, compatibilidad 1.0.17 y seguridad

- **Manifiestos `1.0.18` y contrato de telemetría (`5b16000`, `17c6b38`):** actualizados `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `services/analytics/contract.mjs` y `ACCEPTED_VERSIONS` en `src-tauri/src/telemetry.rs` para conservar agregados pendientes de `1.0.16` y `1.0.17`.
- **Contratos CI y seguridad Node (`55/55` en verde):** `worker.test.mjs`, `google-auth.test.mjs`, `dashboard/model.test.mjs`, `production-endpoints.test.mjs`, `telemetry-regime.test.mjs`, `analytics-config.test.mjs`, `sign-windows.test.mjs` y `workflow-security.test.mjs`.
- **Compatibilidad sintética `1.0.17 → 1.0.18` (`5/5` pruebas Rust focalizadas en verde):**
  - `backup::tests::duovra_1018_compatibilidad_sintetica_1017_y_backup` (`1 passed`): migra desde `schema-1.0.16.sql`, conserva proyectos, conversaciones, borradores, preferencias habituales (`defaults.effort.*`, `duo.*`), artefactos de imagen (`tool_artifacts` + `read_tool_artifact`), respaldo y restauración íntegra tras sobrescribir otro perfil.
  - `telemetry::tests::la_actualizacion_conserva` (`4 passed`, incluye `la_actualizacion_conserva_lo_registrado_por_1_0_17`): conserva agregados pendientes de `1.0.17` tras apertura y purga.
- **CodeQL y seguridad:** sin CLI local de `codeql` ni escaneo remoto en la rama `feat/duovra-1.0.18` (sin push); consulta de solo lectura en GitHub (`gh api repos/yagues1/duovra/code-scanning/alerts`) con `0` alertas abiertas en `main` (alerta `#9` en estado `fixed`).
- **Candidato nativo aislado para revisión manual:**
  - Carpeta: `Duovra-1.0.18/output/candidate-1.0.18/` (perfil `%APPDATA%\dev.duovra.studio.candidate.1018` y `%LOCALAPPDATA%\dev.duovra.studio.candidate.1018`, actualizador y telemetría inertes).
  - Artefactos verificados: `duovra-1.0.18-candidato.exe` (`ProductVersion=1.0.18`), `WebView2Loader.dll` (`sha256: 86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5`) y lanzador `abrir-candidato-1.0.18.ps1` (`alive=True`, apertura aislada de `studio.sqlite3` verificada).

## Cierre de alcance y Modo Duo experimental (`experimental.duo`)

- **Configuración experimental en Ajustes:** añadida la sección **Funciones experimentales** (`src/components/settings/ExperimentalSettings.tsx`, `src/components/settings/SettingsView.tsx`, `src/state/store.ts`) con interruptor para **Modo Duo** (`experimental.duo`, deshabilitado por defecto).
- **Comportamiento deshabilitado/habilitado:** cuando está deshabilitado se ocultan el selector Duo en el compositor (`DuoComposerControl.tsx`), la pestaña **Duo Mode** en Ajustes (redirigiendo `settingsSection='duo'` a `'experimental'`) y los accesos para iniciar o relanzar ejecuciones Duo (`src/state/duo.ts`, `DuoCard.tsx`), manteniendo intactos Claude y Codex individuales, las configuraciones guardadas (`duo.*`, `workModes.duo`), las ejecuciones históricas consultables y los controles para pausar, terminar o detener ejecuciones activas (`Composer.tsx`, `DuoCard.tsx`, `ActivityCenter.tsx`).
- **Validación focalizada y completa:**
  - `npm --prefix Duovra-1.0.18 run typecheck`: OK (código 0).
  - `npx vitest run` focalizado (`duoExperimental.test.tsx`, `duoStart.test.ts`, `duo.test.ts`, `i18n.test.ts`, `settingsSection.test.ts`, `dailyCorrections.test.tsx`, `composerSelection.test.ts`): **7 archivos, 64 pruebas en verde**.
  - `npm --prefix Duovra-1.0.18 test`: **86 archivos, 562 pruebas en verde**.
  - `cargo test --manifest-path Duovra-1.0.18/src-tauri/Cargo.toml --lib --locked qa_isolation`: **9 passed; 0 failed**.
- **Candidato nativo aislado actualizado:** compilado en modo `--debug --no-bundle` con `output/candidate-1.0.18/candidate.tauri.conf.json` (`dev.duovra.studio.candidate.1018`); actualizado `Duovra-1.0.18/output/candidate-1.0.18/duovra-1.0.18-candidato.exe` (`ProductVersion=1.0.18`, `442297124` bytes, `sha256: 8339f66498bf1c441af4f9cc978707408b9bd1678de6980e83c91194e3b482fc`) junto a `WebView2Loader.dll` (`sha256: 86545b66cdb0603bc26b626fb9ad610cb6e71f28d468f5ea66df23b03dda96d5`).
