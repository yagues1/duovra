# Duovra 1.0.19 — Preparación e investigación técnica (Fases 1 y 2)

Estado: **Fase 3 y correcciones post-revisión completadas en `feat/duovra-1.0.19`.** Candidato aislado `1.0.19` recompilado para verificación manual.
Fecha: 7 de diciembre de 2026.

Convención: **[V]** = verificado en el código o en este equipo (con evidencia `ruta:línea` o comando ejecutado). **[D]** = documentación oficial externa leída, no comprobada localmente. **[H]** = hipótesis o inferencia pendiente de comprobar.

Las rutas son relativas a la raíz del worktree salvo que se indique otra cosa.

---

## 1. Git y procedencia

| Comprobación | Resultado |
|---|---|
| Tag `v1.0.18` (anotado) → commit | `aa06f0235b1b80f6ba698678060fc316e5bdfb18` [V] |
| `public/main` en GitHub (`git ls-remote public refs/heads/main`) | `aa06f0235b1b80f6ba698678060fc316e5bdfb18` [V] |
| `v1.0.18^{}` en remoto | `aa06f0235b1b80f6ba698678060fc316e5bdfb18` [V] |
| Worktree | `C:\Users\Javier\Desktop\Claude-Codex-Studio\Duovra-1.0.19` [V] |
| Rama | `feat/duovra-1.0.19`, creada con `git worktree add -b` desde `aa06f02` [V] |
| Estado tras crear | limpio, 0 cambios [V] |

Observaciones:

- El remoto se llama `public` (no `origin`). `git fetch origin` falla; no afecta.
- La rama local `main` del checkout principal apunta a `a7c00fc` (Duovra 0.2.0), sin relación con `public/main`. No se ha tocado. Conviene no usar `main` local como referencia en la Fase 3.
- No se ha tocado ningún otro worktree (`Duovra-1.0.14` … `Duovra-1.0.18`, Analytics).
- `package.json`, `tauri.conf.json` y `Cargo.toml` siguen en `1.0.18`; el cambio de versión pertenece a la Fase 3.
- El `AGENTS.md` de este worktree fija el estilo «Duovra, propuesta B: superficies oscuras estables, conversación central y fondo campo de luz localizado» (no Liquid Glass). Rige para 1.0.19.

---

## 2. Estado real de las CLIs en este equipo

Comprobado solo con `--version`, `--help` y `where.exe`; ningún mensaje enviado, ninguna cuota consumida.

| Herramienta | Estado | Evidencia |
|---|---|---|
| Claude Code | `2.1.325`, en `C:\Users\Javier\.local\bin\claude.exe` | `claude --version` [V] |
| Codex | `codex-cli 0.173.0` en `…\Programs\OpenAI\Codex\bin\codex.exe`; además `@openai/codex@0.169.0` global de npm (dos instalaciones en el PATH) | `codex --version`, `npm ls -g` [V] |
| Gemini CLI (`gemini`) | **No instalada.** Última versión en npm: `@google/gemini-cli` 0.72.1, binario `gemini`, Node ≥ 20 | `where.exe gemini`, `npm view` [V] |
| Antigravity CLI (`agy`) | **No instalada** (no está en el PATH) | `where.exe agy` [V] |
| Google Cloud SDK (`gcloud`) | No instalado | `where.exe gcloud` [V] |
| Antigravity IDE | Instalado en `%LOCALAPPDATA%\Programs\antigravity` (Electron); existe `~/.gemini/antigravity/` | listado de carpetas [V] |
| `language_server.exe agentapi` (del IDE) | Subcomandos `get-conversation-metadata`, `new-conversation [--model=flash_lite|flash|pro|id]`, `send-message`. Interno del IDE, sin documentación pública ni salida estructurada declarada | `agentapi --help` [V] |
| Node | `v22.15.0` | [V] |

Nota: el lanzador `~/.gemini/antigravity/bin/agentapi.bat` es del IDE. No se ha leído ningún dato de conversación ni credencial de `~/.gemini`.

---

## 3. Bloque 1 — Google como tercer proveedor, Orchestrator y mascota

### 3.1 Qué CLI de Google usar

Hechos de la documentación oficial [D]:

- El README de `google-gemini/gemini-cli` y el anuncio del Google Developers Blog (19/05/2026) indican que **desde el 18/06/2026 Gemini CLI deja de atender a las cuentas gratuitas individuales, Google AI Pro/Ultra y Code Assist for individuals**, que pasan a **Antigravity CLI (`agy`)**. Gemini CLI se queda para Code Assist Standard/Enterprise y claves de API/Vertex.
  - https://github.com/google-gemini/gemini-cli
  - https://developers.googleblog.com/an-important-update-transitioning-gemini-cli-to-antigravity-cli/
- Antigravity CLI se instala aparte del IDE (`irm https://antigravity.google/cli/install.ps1 | iex`). Binario `agy`. https://antigravity.google/download

Comparativa para integrarla en Duovra:

| Capacidad | Antigravity CLI `agy` [D] | Gemini CLI `gemini` [D] |
|---|---|---|
| Planes individuales (Free, AI Pro, AI Ultra) | Sí | No desde 18/06/2026 |
| No interactivo | `-p`, `--output-format text\|json\|stream-json`, `--input-format stream-json` (sesión persistente por stdin) | `-p`, `-o json\|stream-json` |
| Eventos stream-json | `init`, `step_update` (`step_type`: `user_input`, `agent_response`, `tool`, `checkpoint`), `result` | `init`, `message`, `tool_use`, `tool_result`, `error`, `result` |
| Tokens | `input_tokens`, `output_tokens`, `thinking_tokens`, `cache_read_tokens`, `total_tokens` (sin escritura de caché) | Campos no documentados |
| Sesiones | `--continue`, `--conversation <id>`, `agy conversations list` | `--resume`, `--list-sessions` |
| Aprobación | `--mode default\|accept-edits\|auto\|plan`, `--dangerously-skip-permissions`; en headless lo no aprobable se **deniega en silencio** (sale con 0 y avisa por stderr) | `--approval-mode default\|auto_edit\|yolo\|plan`; `ask_user` = deny |
| Sandbox Windows | AppContainer; requiere Windows 11 24H2 + actualización de agosto 2026 | Nativo con `icacls` |
| Modelos | `agy models`; slugs como `gemini-4-neon-xhigh`, `gemini-4-carbon-high`, `gemini-4-hydrogen-medium`, `gemini-3.8-flash-high`; `--effort` | alias `auto`, `pro`, `flash`, `flash-lite` |
| Cuota sin prompt | **`agy usage --json`** (desde v1.5.22; no funciona con API key) | No documentado |
| Orchestrator | **Sí**: selector de modelo «Orchestrator» (planificador + ejecutor), p. ej. `--model "Orchestrator (Neon)"`; Enterprise: `gemini-pro-orchestrator` | No |
| Autenticación | OAuth de Google en el Windows Credential Manager; API key con `modelProvider: "gemini"` en `~/.gemini/antigravity-cli/settings.json` | OAuth en caché, `GEMINI_API_KEY`, Vertex |

Avisos de la propia documentación [D]: la página de descarga muestra `agy` v1.5.16, pero la documentación describe funciones de v1.5.22–1.5.23 (p. ej. `agy usage`); Google advierte que no hay paridad 1:1 con Gemini CLI. Ambas herramientas comparten `~/.gemini`.

**Recomendación:** integrar **Antigravity CLI (`agy`)** como proveedor «Google». Es la única vía oficial para planes individuales, trae Orchestrator y lectura de cuota sin prompt. Requiere instalarla (decisión D1) y verificar en local todo lo marcado [D] antes de escribir el adaptador.

Descartado: `language_server.exe agentapi` del IDE. Es una interfaz interna, sin contrato público ni salida estructurada declarada.

### 3.2 Orchestrator frente a Duo

- **Duo** [V]: pipeline propio de Duovra con papeles `architect`/`builder`/`reviewer` (`src-tauri/src/duo/mod.rs:73-76`), fases `plan/build/review/fix` (`duo/state.rs:86-89`), modalidades cerradas `QUICK, VERIFIED, AUTONOMOUS` (`duo/state.rs:83`), validación de proveedor contra `["claude","codex"]` (`duo/mod.rs:126`). `check_models` exige los catálogos de **los dos** proveedores aunque un papel no los use (`duo/mod.rs:243-249`).
- **Orchestrator de Google** [D]: lo resuelve la CLI dentro de una sola tarea; para Duovra es **un modelo más** del catálogo de Google (https://antigravity.google/docs/models). Con Orchestrator, `--effort` no aplica.

**Propuesta:** exponerlo **dentro del selector de modelo de Google** como un grupo propio «Orchestrator (planificador + ejecutor)», con una ficha que muestre ambos modelos y sin control de esfuerzo. No crear un modo de Duovra ni tocar Duo. Así no se confunde con Duo (que es multiproveedor y lo orquesta Duovra). Incluir Google en Duo queda fuera de 1.0.19 salvo decisión expresa (D3).

### 3.3 Puntos que asumen exactamente dos proveedores

No hay enum ni trait de proveedor: en Rust es un `String` libre y en TS `AgentId = 'claude' | 'codex'` (`src/lib/types.ts:4`) [V]. SQLite no tiene `CHECK` sobre `agent` (`db.rs:184, 200, 213, 221`; `db/duo.rs:63`) [V], así que **no hace falta migrar para el valor `google`**.

Riesgos de **fallo silencioso** (los más graves) [V]:

| # | Punto | Efecto si se añade `google` sin tocarlo |
|---|---|---|
| 1 | `src-tauri/src/agents/mod.rs:867-871` (`if agent == "codex" {codex} else {claude}`); igual en `queue.rs:93-112`, `shared_context.rs:367-378`, `capabilities.rs:108-112`, `importer.rs:84` | Un envío a Google **ejecutaría la CLI de Claude** |
| 2 | `src-tauri/src/detect.rs:10-15` (`_ => "codex"`) y `candidates()` `:23-40` | Google resolvería el **binario de Codex** |
| 3 | `mod.rs:566-574` (`freeze_permissions`) | Google recibiría permisos con forma de Codex |
| 4 | `src/lib/stats.ts:172` (`row.agent === 'claude' \|\| 'codex'`) | Las filas de Google **desaparecen** de Estadísticas |
| 5 | `src/components/chat/Messages.tsx:116`, `AgentGlyph.tsx:15`, `mascot/engine/characters.ts:228`, `conversation.css:58` (`--agent: var(--agent-codex)` por defecto) | Google se mostraría como Codex/Claude |
| 6 | `capabilities.rs:56` (`gates: [Mutex; 2]` indexado con `usize::from(agent=="codex")`) | Google compartiría el cerrojo de Claude |
| 7 | `notify.rs:43-48` (`_ => return None`) | Sin notificaciones para Google |
| 8 | `src/lib/duo.ts:43` (ciclo binario), `duo.ts:316-318` | Ciclo erróneo en Duo |

Guardas que sí fallan ruidosamente (bien, pero hay que ampliarlas): `AGENTS` (`agents/mod.rs:53`), `SendRequest::validate` (`:158-160`), `Permissions::validate` (`:133-153`), `commands.rs:216-230, 254-282`, `telemetry.rs:126` (enum `Model` cerrado).

Escala aproximada (grep, sin tests) [V]: ~40 puntos en Rust, ~328 coincidencias de `claude`/`codex` en 53 archivos de frontend (≈15 tipos/mapas, ≈60-80 ternarios/listas), ~100 cadenas i18n con nombre de proveedor (`src/i18n/en.ts`, `backend.ts`), `src/state/quota.ts:24-25` con campos fijos `codex`/`claude`.

**Propuesta técnica:** antes de añadir Google, una fase de **registro de proveedores** sin cambio funcional:
- Rust: `enum Provider { Claude, Codex, Google }` con `FromStr`/serde y `match` exhaustivos (el compilador obliga a cubrir cada despacho), en lugar de `if agent == "codex" … else`.
- TS: `AgentId` ampliado + un `PROVIDERS: Record<AgentId, {name, tokens, logo, mascot, quota, permissions}>`; sustituir ternarios por consultas al registro; `--agent` neutro por defecto.
- Tests de humo que recorren `AGENTS` y fallan si algún despacho no está cubierto.

### 3.4 Identidad cromática y mascota

Estado actual [V]:
- Un solo tema oscuro (Graphite), 9 matices de acento (`src/lib/hues.ts:18, 31-45`); los tintes de agente no dependen del matiz (`hues.ts:11-13`).
- Colores de proveedor **en cinco sitios que no coinciden**: `tokens.css:45-46` (`--agent-claude: #eba37e`, `--agent-codex: #83d4e1`); RGB fijos en `conversation.css:59,64` y `panel.css:164,168` (`244 176 143` / `98 224 240`, otros colores); `dock.css:127-128` (`#d97757`, `#eef0ec`); `settings.css:310-312` (`--series-claude: #d0703f`, `--series-codex: #2b9fb8`); `mascot/engine/states.ts:56-59` (`AGENT_COLORS` duplicado en TS).
- Logos: `src/components/ui/ProviderLogo.tsx:9-12` (Simple Icons, CC0). Glifos neutros: `AgentGlyph.tsx`, `DuoGlyph.tsx`.
- Mascotas: procedurales en JS (sin `@keyframes`), `viewBox 0 0 120 120`, un bucle `requestAnimationFrame` único (`engine/loop.ts:138-165`), 16 estados (`states.ts:10-13`) con prioridades, modos `full|reduced|still` que respetan `prefers-reduced-motion` (`loop.ts:33-40`). Asociación fija por agente: `characters.ts:227-229` (`claude ? createAura() : createFlujo()`). Aura = blob de 32 vértices con Catmull-Rom; Flujo = superelipse con anillos y banda de lectura. Ajustes solo regula la intensidad (`full|subtle|off`), no el personaje.

Especificación propuesta (a validar visualmente en la Fase 3):
- **Token único por proveedor** `--agent-<id>` + `--agent-<id>-rgb` + `--series-<id>` en `tokens.css`; `AGENT_COLORS` derivado de esos valores; eliminar los RGB fijos. Unificar a la vez los colores actuales de Claude y Codex (corrige la incoherencia existente).
- **Color de Google:** un tono distinto de ámbar (Claude) y cian (Codex) que no compita con los estados `--success/--warning/--danger`. Candidato: violeta azulado. Decisión D6.
- **Tercera mascota** (`createX()` en `characters.ts`): misma raíz SVG, capas `shadow/halo/body/shade/core/spec/eyes/glints/mouth` y gradientes `m2g*`; silueta diferenciada (propuesta: forma facetada o de cuatro puntas, coherente con la estrella de Gemini sin copiar el logo); comportamiento propio en `brain.ts` (`PERSONALITY`, `:28`); revisar `brain.ts:283`. Para Orchestrator, un gesto de «dos núcleos» en los estados `thinking`/`editing` (planificador → ejecutor). Nombre de la mascota: D6.
- Logo de Google: comprobar la licencia del icono antes de añadirlo a `ProviderLogo.tsx` y `THIRD_PARTY_NOTICES.md`.

---

## 4. Bloque 2 — Paridad visual del chat

Hallazgo central [V]: la ruta de render de un turno **no tiene ramas por proveedor** (`ChatView`, `TurnActivity`, `TimelineItems`, `ToolImages`, `Markdown`). Las diferencias salen de **los datos que rellena cada adaptador**. Los nombres de `kind`/`status`/eventos sí están normalizados (`src/lib/types.ts:61-119`); la forma de los campos no.

Diferencias concretas verificadas:

| Bloque | Claude | Codex | Consecuencia visible |
|---|---|---|---|
| Razonamiento | texto completo de `thinking` (`claude.rs:630-685`) | solo resumen (`codex.rs:1001-1013`) | Claude aparece con el título «Resumen del razonamiento» (`TimelineItems.tsx:229-237`), incorrecto |
| Comando | sin `exitCode`, `durationMs` ni salida en vivo (`claude.rs:1151-1156, 1122`) | con todo (`codex.rs:795-803, 1015-1018`) | Comando fallido de Claude muestra «código ?» (`TimelineItems.tsx:254`); nunca «correcto»; «Esperando salida…» hasta el final |
| Lectura/búsqueda | `Read/Grep/Glob` → `tool` | `commandActions` → `command` | Misma acción, distinto bloque |
| Edición | `oldText/newText`, `kind: update\|write` (`claude.rs:1157-1182`) | diff unificado, `add\|delete\|update` (`codex.rs:804-810`) + diff de turno (`:1020-1024`) | **`Write` de Claude no muestra líneas ni recuento** (`src/lib/changes.ts:175-179`) |
| Herramientas desconocidas | nombre MCP crudo | `normalize_item` → `tool` por defecto (`codex.rs:828`) | Nombres de protocolo crudos en la cronología |
| `WebFetch` | llega como `web_search` (`claude.rs:1183-1192`) | — | Caso `WebFetch` de `toolSummary` muerto (`TimelineItems.tsx:176-177`) |
| Permisos | vista previa normalizada, `planMode` | `command/file_change/permissions` con diff | Opciones distintas («para la sesión») |
| Color | `.turn[data-agent=claude]` | por defecto | Cualquier proveedor nuevo hereda el cian de Codex |

Tipos: un `TimelineItem` con casi todo opcional; el backend construye `serde_json::Value` a mano (`agents/mod.rs:889-914`); `RunEvent.delta.kind` declara `'text'|'reasoning'` pero Codex emite `plan`/`plan_proposal` (`store.ts:236`, `codex.rs:993`) [V]. No hay esquema compartido Rust↔TS.

**Esquema unificado propuesto** (contrato de bloques visuales, emitido por los adaptadores):
`thinking {text, isSummary}`, `command {command, cwd?, output?, outputLive, exitCode: number|null, durationMs?, intent: exec|read|search|list}`, `tool {name, label, category: read|search|web|subagent|mcp|plan|other}`, `fileChange {files[{path, op: create|modify|delete|overwrite|unknown, unifiedDiff?|oldText?/newText?, stats?}]}`, `permission {subject, options: allow_once|allow_session|deny|cancel, planMode?}`, `summary`, `error {errorKind}`, `image {provenance}`, `decision`. Color e icono desde el registro de proveedores; los componentes no consultan el proveedor.

Normalizaciones necesarias: `exitCode: null` → insignia neutra; `Write` de Claude como `overwrite` mostrando el contenido nuevo; filtrar tipos de protocolo no visibles en Codex; `thinking.isSummary`; textos de backend como `notice` con código traducible (hoy frases en español en `claude.rs:589`, `codex.rs:824`); corregir el tipo de `delta.kind`. Fixtures compartidos: la misma secuencia de eventos debe producir el mismo DOM con cualquier proveedor.

---

## 5. Bloque 3 — Tarjetas de cuota

Aclaración [V]: `QuotaNotice.tsx` es el aviso del chat y **no tiene botón de refresco**. Los botones están en el panel del orbe del Dock (`src/components/shell/HaloQuota.tsx:153-200`) y en Ajustes (`SettingsView.tsx:836-904`).

### Causa del parpadeo de Claude al refrescar

Secuencia verificada en código [V]:
1. `refreshClaude` pone `status: null` (`src/state/quota.ts:81`).
2. `useClaudeQuota` deriva `note = claudeProbeNote(status)` (`src/hooks/useClaudeQuota.ts:33-36`); con `status: null` la nota desaparece y `HaloQuota.tsx:196` deja de pintar `.halo-note`.
3. El backend responde **al instante** `validationRequired` porque la feature está desactivada (`claude_quota.rs:129`).
4. `status` vuelve (`quota.ts:86`) y la nota de dos líneas reaparece.
5. El `Popover` observa su tamaño con `ResizeObserver` y se reposiciona (`src/components/ui/Popover.tsx:67`).

Resultado: el panel encoge y crece en milisegundos; el giro del icono apenas dura un frame. No hay ningún camino de código que cierre el panel (`open` solo cambia en `HaloQuota.tsx:123` y `onClose`) [V]; el «cierre y reapertura» percibido es, con alta probabilidad, este reflujo [H, confirmar con captura en WebView2]. Codex no lo sufre porque conserva `windows` y solo alterna `loading`/`error` (`quota.ts:91-112`) y la consulta real dura lo bastante para ver el giro.

### Textos redundantes inventariados [V]

- Título `Cuota de {agent}` con `AGENT_NAME.claude = 'Claude Code'`; se trunca con elipsis (`dock.css:148`) al competir con el badge (`flex:none`) y el botón en 288 px.
- «Última lectura» una vez **por ventana** (`HaloQuota.tsx:179`, `QuotaBar.tsx:16`); convive con «Lectura desactualizada» (`src/lib/quota.ts:41, 181`).
- «Límite alcanzado» en badge, fila, etiqueta del orbe y tooltip; «Desactualizado» en badge, orbe y `halo-flag`.
- Nota técnica permanente: «Refresco automático pendiente de validar con una cuenta autorizada en Windows. Se conservan las lecturas de los turnos.» (`useClaudeQuota.ts:8`; EN en `en.ts:2291`).
- Porcentaje: Halo solo «restante»; Ajustes «restante» y «usado».

### Cambios propuestos

- Un único componente `QuotaCard` para los tres proveedores (Halo y Ajustes lo reutilizan), alimentado por un `QuotaView` normalizado por proveedor (hoy `src/state/quota.ts:24-25` tiene campos fijos).
- Título sin truncar: `Cuota de Claude` / `Codex` / `Google` (nombre corto, no `AGENT_NAME`), con el badge en una segunda línea o como punto de color.
- Una sola marca temporal por tarjeta («Actualizado hace 3 min»), no por ventana; badge solo para estados excepcionales; sin duplicar «Límite alcanzado».
- Sin nota técnica permanente; como máximo una línea breve y útil por ventana (renovación).
- **Altura reservada:** el estado de refresco no debe cambiar el layout (la nota/mensaje ocupa un hueco fijo o se superpone); `status` no se vacía al iniciar el refresco; giro mínimo visible (~600 ms) y centrado.
- Porcentaje restante en la barra; detalle (usado/restante y renovación) al posar el ratón.
- Añadir tests de `QuotaNotice` (no existen) y de estabilidad de altura.

---

## 6. Bloque 4 — Cuota de Claude independiente y automática

### Qué está desactivado en 1.0.18 y por qué [V]

- `src-tauri/src/agents/claude_quota.rs` implementa un sondeo: `claude auth status` antes y después (identidad estable), y un proceso `claude -p --input-format stream-json --output-format stream-json --verbose … --tools "" --no-session-persistence --strict-mcp-config` que envía solo `control_request` `initialize` (con `skip_behaviors`) y `get_usage` (`:84-126`). Aborta si recibe cualquier evento `user`/`assistant`/`stream_event` (`:106, :122`), limita la salida a 512 KiB, tiempo máximo 15 s, cancelación por generación y `TreeKiller`, directorio temporal vacío como `cwd`, y backoff de 5 min a 60 min.
- Está apagado de dos formas: la feature Cargo `claude-quota-probe` no está en los valores por defecto (`Cargo.toml:17-18`, comentario: «Desactivado hasta acreditar get_usage autenticado en Windows con autorización específica») y la guarda `cfg!(all(windows, feature="claude-quota-probe"))` devuelve `validationRequired` (`claude_quota.rs:129`).
- **Allowlist de versión exacta `2.1.309`** (`claude_quota.rs:112`). La CLI instalada es **2.1.325** [V], así que aunque se activara la feature, el sondeo devolvería `incompatible` [H por inferencia; no ejecutado].
- El autosondeo del frontend también está retirado (`src/hooks/useClaudeQuota.ts:27-29`).
- Documentado en `CHANGELOG.md:13,22` y `docs/duovra-1.0.18.md:31,138`. Tensión documental: `docs/agent-integration.md:78` afirma «No hay consultas propias…», lo que choca con el código del sondeo (aunque esté apagado).

### Fuente activa hoy [V]

Solo pasiva: el evento `rate_limit_event` de stream-json durante los turnos (`claude.rs:422-452, 605`), fusionado en `settings['quota.claude']` (`db.rs:1124-1154`). Codex, en cambio, tiene lectura explícita sin turnos: `account/rateLimits/read` del App Server (`codex.rs:1298-1300`) y push `account/rateLimits/updated` (`codex.rs:917-923`).

### Mecanismos legítimos en la CLI instalada (2.1.325) [V]

- `claude --help` no tiene ningún subcomando de uso/cuota. `claude auth status [--json|--text]` solo informa de autenticación.
- El protocolo de control stream-json (`control_request` → `get_usage`) es el que usa el sondeo; **no figura en `claude --help`** y no he podido confirmar desde este equipo, sin una ejecución autenticada, que la 2.1.325 lo siga aceptando. El comando interactivo `/usage` no es invocable sin sesión.

### Evaluación

| Opción | Riesgo | Fiabilidad |
|---|---|---|
| A. Solo pasiva (estado actual) + mejor presentación de la antigüedad | Nulo | Datos solo tras cada turno |
| B. Reactivar `get_usage` con allowlist por rango (`>=2.1.309`), validado antes con una cuenta autorizada, refresco al abrir el panel y periódico con backoff, nunca con ejecuciones activas (ya lo garantiza `:133`) | Medio: protocolo no documentado públicamente; cambia entre versiones; lanza dos `auth status` + un proceso por lectura | Alta si la validación pasa; degrada a `incompatible` sin romper nada |
| C. Leer credenciales y llamar a un endpoint HTTP | Alto (credenciales, términos de uso) | — Descartada |

**Recomendación:** B, condicionada a una prueba real autorizada (D4) con la política de modelos (no envía prompts, pero sí usa la cuenta). Mantener A como respaldo y eliminar la nota técnica de la interfaz en cualquier caso.

---

## 7. Bloque 5 — Pestaña Actividad del Workbench

Qué es [V]: `RightPanel.tsx:140` (`kind: 'activity'`) → `ActivityPanel` en `src/components/panel/TurnInsights.tsx:31`. **Solo muestra el último turno del asistente** de la conversación activa (`TurnInsights.tsx:77`), no mezcla conversaciones. (El «Activity Center» de la barra lateral es otra superficie: `src/components/activity/ActivityCenter.tsx`.)

Causas de saturación y desorden [V]:
1. La línea de tiempo usa una lista plana `items.filter(operationKind)` (`TurnInsights.tsx:98`) e ignora la agrupación que ya hace `layoutTurn` (`src/lib/turnActivity.ts:103-148`). Sin límite, sin «ver más», sin virtualizar.
2. Cada `TodoWrite` crea un ítem `plan`: todas las revisiones del plan entran en la línea de tiempo y en el recuento de herramientas (`turnActivity.ts:41-42, 117-121`; `TurnInsights.tsx:254`).
3. Los errores se pintan dos veces (sección propia y línea de tiempo).
4. Herramientas sin mapear muestran el nombre crudo (`TimelineItems.tsx:181`).
5. Los arrays de insights (`plans`, `subagents`) crecen sin tope en SQLite (`src-tauri/src/db/insights.rs:76-97`) y se relee y reparsea el JSON completo en cada evento (debounce 100 ms, `TurnInsights.tsx:47-70`).
6. **Conversaciones antiguas/importadas:** se importan **sin `items`** (`db/sessions.rs:384-389`; el importador de Claude descarta `tool_use`/`tool_result`, `importer.rs:288-307`) y se marcan `legacy=1`. El panel dice «Este turno no registró operaciones: el agente solo respondió.» (`TurnInsights.tsx:216-218`), lo cual es **falso** para ese historial.
7. **Bug del importador:** `out.truncate(MAX_MESSAGES)` con `MAX_MESSAGES = 2000` (`importer.rs:27, 266, 431`) conserva los **2000 primeros** mensajes (lectura ascendente en Claude y `sortDirection: "asc"` en Codex, `importer.rs:248`); en sesiones largas se pierde el final, incluido el último turno.

Estructura propuesta: Cabecera (agente, modelo, estado, duración) → «Requiere atención» (aprobaciones, fallos; una vez) → Resumen (composición y contadores) → Archivos → Plan (solo la última versión; revisiones bajo demanda) → Subagentes (activos + últimos N) → Línea de tiempo agrupada con `layoutTurn`, primeras ~50 y «ver más» → Detalles. Para importados: «Historial importado: sin registro de operaciones». Backend: tope de revisiones de plan y subagentes con contador; importador conservando los más recientes.

---

## 8. Bloque 6 — Estadísticas: caché fuera del recuento y coste API

### Datos [V]

- La vista lee `run_insights` (`src-tauri/src/db/insights.rs:15-33`), con columnas generadas sobre `metrics`: `input`, `fresh`, `cache_read`, `cache_write`, `output`, `cost_estimated`, `cost_reported`, `partial`. `usage_log` (`db.rs:218-227`) es legado sin escritor de producción, aunque la UI la muestra como «Registro anterior» (`UsageDashboard.tsx:318-347`).
- **El desglose ya se guarda:** Claude caché aditiva `input = fresh + read + write` (`agents/insights.rs:104, 118-143`); Codex `fresh = input − cached` (`insights.rs:94`), `cacheWriteInputTokens` siempre `null`, `reasoningTokens` solo en el JSON.
- **La caché sí cuenta hoy:** `usedTokens = input + output` (`src/lib/stats.ts:200-202`); `TokenBars` apila fresca + lectura + escritura + salida (`UsageDashboard.tsx:18-23, 256-283`). También `ActivityCenter.tsx:215` y `DuoCard.tsx:422`.
- Coste: no hay tabla de tarifas. Solo `total_cost_usd` de la CLI de Claude como `costKind: "estimate"` (`claude.rs:999-1002`, `insights.rs:147-155`). Codex sin coste. `costKind: "reported"` nunca se escribe.
- Migraciones: `SCHEMA_VERSION = 2` y `init_schema` **rechaza** bases con versión superior (`db.rs:378-382`). Precedente seguro: añadir columnas/tablas con `migrate()` + `has()` sin subir `user_version` (`db.rs:297-359, 401`).

### Diseño

(a) **Excluir caché, sin migración:** `usedTokens = fresh + output` (con cobertura de ambos); barras con fresca + salida y la caché como línea informativa aparte («+ X de caché, no contada»); mismo criterio en `ActivityCenter` y `DuoCard`; texto explicativo en la tarjeta (los totales de Claude bajarán mucho). Filas antiguas sin `fresh` → «sin desglose», no sumar `input`.

(b) **Coste API estimado, en lectura:** tabla versionada `src/lib/pricing.ts` `{proveedor, patrón de modelo, input, cachedInput, cacheWrite, output, vigente desde, fuente}` en USD/MTok; coste = `fresh·in + read·cachedIn + write·cacheWrite + output·out` por fila (`insights_usage` ya agrupa por agente y modelo, `db/insights.rs:165-199`). Etiquetarlo como «Equivalente en tarifa API (orientativo)», separado del coste que informa la CLI de Claude. Google: `cache_read_tokens` y `thinking_tokens` [D]; Codex: escritura de caché = 0. Filas `partial`, `legacy` o sin modelo → excluidas del coste y contadas aparte. **Las tarifas no se inventan:** se cargarán de las páginas oficiales de precios en la Fase 3 con fecha y URL (D5).

Hipótesis a comprobar: si `reasoning` de Codex ya va dentro de `outputTokens` (el fixture `insights.rs:162-170` lo sugiere); TTL de escritura de caché de Claude (5 min/1 h) no capturado.

---

## 9. Bloque 7 — Notas de actualización y vista Novedades

Flujo actual [V]:
- `CHANGELOG.md` (`## x.y.z`, subtítulo en negrita, `### Español`, `### English`) → `scripts/release/updater-signature.mjs:41-47` (`releaseNotes`) recorta la sección tal cual → `latest.json.notes` (`build-windows.mjs:161-172`, `sign-windows.mjs:40,53`).
- Backend: `src-tauri/src/distribution.rs:145` pasa `update.body` truncado a 12 000 caracteres.
- Frontend: `src/components/distribution/Distribution.tsx:245-267`, modal «Novedades de Duovra»; `:256` pinta el texto crudo en un `div` con `white-space: pre-wrap` (`src/styles/distribution.css:45`). **Por eso se ven `###`, `**` y los dos idiomas a la vez.**
- i18n propio sin librería (`src/i18n/index.ts`); `en.ts` con claves = texto español; tests que exigen traducción de todo `tr()` (`src/i18n/i18n.test.ts:24-61`).
- Navegación: `View = 'chat' | 'projects'` (`src/state/store.ts:46`), render en `App.tsx:174-177`; secciones de Ajustes en `store.ts:62-63` y `SettingsView.tsx:67-75`; Dock en `src/components/shell/Dock.tsx:48-65`. Existe `react-markdown` + `remark-gfm` (`src/components/chat/Markdown.tsx`).

Diseño propuesto:
- **Fuente única estructurada** `src/content/releases/<versión>.json`: `{version, date, title{es,en}, highlights[{es,en}], sections[{id, items[{title{es,en}, body{es,en}}]}]}`.
- Un script `scripts/release/` genera desde ese JSON la sección de `CHANGELOG.md` y `notes.md`/`latest.json` (fuente única; el CHANGELOG pasa a ser artefacto). Test que exige la entrada de la versión publicada.
- Diálogo de actualización: título + 3-4 highlights en el idioma activo + «Ver todas las novedades». Para versiones cuya entrada no esté empaquetada (la app vieja recibe el `latest.json` nuevo), **fallback**: separar el bloque del idioma activo por `### Español/### English` y renderizarlo con el componente Markdown existente, nunca en crudo.
- Vista **Novedades**: historial por versión con las entradas empaquetadas, acceso desde el menú Ayuda del Dock y desde el diálogo; opcional marca de «nuevo» tras actualizar (ya existe `updates.pending`). Ubicación: D7.
- Compatibilidad: los `latest.json` ya publicados no cambian; 1.0.18 seguirá mostrando las notas de 1.0.19 en crudo porque el renderizado está en el cliente viejo. Para minimizarlo, las `notes` de 1.0.19 en `latest.json` deberían ser texto corto y limpio en ambos idiomas (D7).

---

## 10. Riesgos y dependencias

Riesgos principales:
1. **Despacho silencioso a Claude/Codex** al añadir Google (§3.3, puntos 1-2). Mitigación: enum de proveedor en Rust y `match` exhaustivos antes de añadir el valor.
2. **CLI de Google sin verificar localmente:** todo lo de `agy` es [D]; la documentación va por delante de la versión publicada. El esquema stream-json `step_update` es distinto del de Claude/Codex.
3. **Denegación silenciosa de permisos en `agy -p`:** sin un canal de aprobación interactivo (como el `control_request` de Claude o `requestApproval` de Codex), Duovra no podría preguntar al usuario. Hay que comprobar si `--input-format stream-json` ofrece aprobación por mensajes; si no, el adaptador debe limitarse a modos sin aprobación (`plan`, `accept-edits`) y decirlo en la interfaz.
4. **Sandbox de `agy` en Windows** exige 24H2 + actualización de agosto 2026; hay que comprobar la versión de Windows del equipo (26300 reportado) y tratarlo como capacidad detectada.
5. **Sondeo de cuota de Claude** dependiente de un protocolo no documentado públicamente y de la versión de la CLI.
6. **Compatibilidad de la base de datos:** no subir `SCHEMA_VERSION` (1.0.18 rechazaría la base tras un retroceso).
7. **Cambio de semántica en Estadísticas** (totales mucho menores en Claude): comunicarlo en la interfaz y en las novedades.
8. **Política de pruebas:** `AGENTS.md` y `docs/qa/test-model-policy.md` solo autorizan Luna 6.0/Alto y Haiku 5.5/Medio. No existe modelo autorizado para Google; sin decisión, toda prueba real de Google es NOT TESTED.
9. **Equipo de 8 GB:** sin `cargo build`/`tauri build` concurrentes; `cargo check` y tests por módulo, uno cada vez.

Dependencias entre bloques:
- Registro de proveedores (§3.3) → prerequisito de B1, y facilita B2, B3 y B6.
- B2 (esquema de bloques) → antes del adaptador de Google, para que nazca normalizado.
- B3 (tarjeta unificada) ↔ B4 (fuente de Claude): mismo `QuotaView`; B1 aporta la cuota de Google (`agy usage --json`).
- B6 depende del registro (filtro `stats.ts:172`) y de los tokens de Google.
- B7 al final: su contenido resume los demás bloques.
- B5 es independiente (salvo el bug del importador, que también afecta al historial).

---

## 11. Decisiones pendientes de aprobación de Javier

| Id | Decisión | Recomendación |
|---|---|---|
| D1 | CLI de Google e instalación en el equipo (`irm https://antigravity.google/cli/install.ps1 \| iex` modifica el PATH del usuario) | Antigravity CLI `agy`; instalarla con tu autorización y verificar `--help`, `models`, `usage --json` y stream-json antes del adaptador |
| D2 | Plan/cuenta de Google con la que se probará y modelo/nivel autorizado para pruebas reales (ampliar la política) | Un único modelo ligero (p. ej. Hydrogen/Flash en esfuerzo medio) y una prueba con Orchestrator explícitamente autorizada |
| D3 | Alcance de Orchestrator y de Duo | Orchestrator como grupo del selector de modelos de Google; Google **fuera de Duo** en 1.0.19 |
| D4 | Cuota de Claude | Opción B con validación real autorizada; si no se autoriza, opción A sin nota técnica |
| D5 | Estadísticas: confirmar que el total excluye caché; fuente y versión de tarifas; mostrar o no el coste informado por la CLI de Claude junto al calculado | Excluir caché; tarifas oficiales con fecha; mostrar solo el «equivalente API» y el de la CLI en el detalle |
| D6 | Identidad de Google: color, nombre de la mascota, forma, uso de logo | Violeta azulado; silueta facetada propia; logo solo si la licencia lo permite |
| D7 | Novedades: ubicación (Dock/Ayuda, sección de Ajustes o vista propia), fuente JSON como verdad única y formato de `notes` en `latest.json` | Acceso desde Ayuda del Dock + diálogo; JSON como fuente; `notes` cortas y limpias |
| D8 | Corregir el truncado del importador (conservar los más recientes) dentro de 1.0.19 | Sí, junto con B5 |

---

## 12. Orden de ejecución propuesto para la Fase 3

| Paso | Contenido | Motivo |
|---|---|---|
| 0 | **Registro de proveedores** sin cambio funcional (enum Rust, `PROVIDERS` en TS, tokens de color unificados, `--agent` neutro, tests de cobertura de despachos) | Elimina los fallos silenciosos antes de que exista un tercer valor |
| 1 | **B3 + B4** cuota: `QuotaView`/`QuotaCard` comunes, altura estable, textos limpios; fuente de Claude según D4 | Bug visible y acotado; prepara la tarjeta de Google |
| 2 | **B5** Actividad + bug del importador | Independiente, bajo riesgo |
| 3 | **B6** estadísticas: caché fuera del total; tabla de tarifas y coste equivalente | Sin migración; usa el registro |
| 4 | **B2** contrato de bloques visuales y normalización de Claude/Codex con fixtures | Base para que Google nazca normalizado |
| 5 | **B1** Google: adaptador `agy`, detección, permisos, catálogo con Orchestrator, cuota `agy usage`, color y mascota | Requiere D1-D3 y D6, y la CLI instalada y verificada |
| 6 | **B7** fuente bilingüe de novedades, diálogo y vista Novedades; contenido de 1.0.19 | Cierra la versión con su propio contenido |
| 7 | QA (tests por módulo, `cargo check`, Playwright sobre la interfaz), versión 1.0.19, CHANGELOG generado | Sin builds pesados concurrentes |

---

## 13. Qué no se ha hecho en esta misión

- No se ha modificado código de producto ni configuraciones; solo este documento.
- No se ha ejecutado la app, `npm test`, `cargo` ni builds.
- No se ha invocado ningún modelo ni se ha leído ningún dato de `%APPDATA%\dev.duovra.studio.beta`, `%LOCALAPPDATA%\Duovra` ni de `~/.gemini`.
- No se ha instalado Gemini CLI ni Antigravity CLI.
- Lo marcado [H] (parpadeo como reflujo, fallo del sondeo con 2.1.325, reasoning dentro de output) y todo lo [D] de Google queda por comprobar en la Fase 3.

## Verificación real en equipo (Phase 2B)

7 de diciembre de 2026, Windows 11 Pro. Punto de partida `d9ae3b3` en `feat/duovra-1.0.19`. Pruebas en directorios temporales, sin builds ni acceso a los directorios personales de Duovra.

### Claude Code 2.1.325

Ejecutable `C:\Users\Javier\.local\bin\claude.exe`. `claude --version` confirmó `2.1.325`. `claude auth status` confirmó `loggedIn: true`, `authMethod: claude.ai` y `apiProvider: firstParty`. Se comparó la identidad antes y después en memoria. `node scripts/qa/check-test-models.mjs` confirmó Haiku 5.5 y el nivel `medium`.

`src-tauri/src/agents/claude_quota.rs` abre una sesión de control por stdin/stdout con `initialize` seguido de `get_usage`, sin mensaje de usuario. `commands.rs` delega `claude_quota_refresh` a esa sonda. La lista de versiones admitidas exige literalmente `2.1.309`, por lo que `2.1.325` devuelve `incompatible` antes de enviar `get_usage`. Si se retira solo esa comprobación, `normalize` tampoco encuentra las ventanas de `2.1.325`: busca `usage` o la raíz, mientras la respuesta real las anida en `rate_limits`.

Sonda externa con estos argumentos (los argumentos vacíos se pasaron explícitamente a Windows mediante `subprocess.Popen`):

```text
claude -p --input-format stream-json --output-format stream-json --verbose --permission-prompts host --no-session-persistence --strict-mcp-config --mcp-config "{\"mcpServers\":{}}" --tools "" --setting-sources "" --settings "{\"disableAllHooks\":true}" --model haiku --effort medium
```

Se escribió una línea por solicitud, esperando la respuesta de `initialize` antes de enviar `get_usage`.

```jsonl
{"type":"control_request","request_id":"duovra-quota-init","request":{"subtype":"initialize","skip_behaviors":true}}
{"type":"control_request","request_id":"duovra-quota-usage","request":{"subtype":"get_usage"}}
```

`initialize` devolvió `type: control_response`, `response.subtype: success`, `response.request_id: duovra-quota-init` y `response.response.claude_code_version: 2.1.325`. Extracto de la respuesta real de cuota con las ventanas de interés:

```json
{
  "type": "control_response",
  "response": {
    "subtype": "success",
    "request_id": "duovra-quota-usage",
    "response": {
      "session": {"total_cost_usd": 0, "total_api_duration_ms": 0, "total_duration_ms": 3371, "total_lines_added": 0, "total_lines_removed": 0, "model_usage": {}},
      "subscription_type": "pro",
      "rate_limits_available": true,
      "rate_limits": {
        "five_hour": {"utilization": 42, "utilization_precise": 41.4, "resets_at": "2026-12-07T15:40:00.276277+00:00", "limit_dollars": null, "used_dollars": null, "remaining_dollars": null, "locked_reason": null},
        "seven_day": {"utilization": 11, "utilization_precise": 10.8, "resets_at": "2026-12-13T14:00:00.276297+00:00", "limit_dollars": null, "used_dollars": null, "remaining_dollars": null, "locked_reason": null},
        "seven_day_opus": null,
        "seven_day_sonnet": null,
        "seven_day_oauth_apps": null,
        "seven_day_cowork": null,
        "limits": [
          {"kind": "session", "group": "session", "percent": 42, "severity": "normal", "resets_at": "2026-12-07T15:40:00.276277+00:00", "scope": null, "is_active": true, "percent_precise": 41.4},
          {"kind": "weekly_all", "group": "weekly", "percent": 11, "severity": "normal", "resets_at": "2026-12-13T14:00:00.276297+00:00", "scope": null, "is_active": false, "percent_precise": 10.8}
        ]
      }
    }
  }
}
```

La respuesta incluyó también `behaviors` pese a `skip_behaviors: true` en `initialize`, además de campos auxiliares de cuota. El extracto omite esos datos. Al cerrar stdin, la CLI salió con código `0` y solo dos eventos `control_response`, sin stderr. Tras `initialize`, `CTRL_BREAK_EVENT` cerró el grupo de procesos con código `0` y sin stderr. En otra ejecución, al enviar la señal 75 ms después de `get_usage`, la CLI también salió con `0` y emitió las dos respuestas de control. Esto verifica el cierre del proceso, pero deja sin confirmar si la señal llegó a interrumpir la consulta HTTP. El hash de `history.jsonl` y la lista, tamaños y fechas de modificación de los 57 archivos `projects/**/*.jsonl` coincidieron en las comprobaciones antes y después. Los directorios temporales quedaron vacíos. El Job Object de Duovra queda pendiente de prueba integrada.

**Fase 3.** Viable con un adaptador versionado que lea `response.response.rate_limits` en 2.1.325, compruebe `rate_limits_available` y conserve el formato anterior si se mantiene el soporte para 2.1.309. Los porcentajes precisos y las renovaciones UTC vienen de la CLI. El transporte sigue siendo experimental y la prueba cubre esta versión y la cuenta OAuth comprobada.

### Google Antigravity CLI 1.5.25

`Get-Command agy -All` no encontró la CLI al inicio. La búsqueda de `agy.exe` con `rg --files --hidden --no-ignore` en `C:\Users\Javier\AppData\Local\Programs\antigravity` y `C:\Users\Javier\AppData\Local\Programs\Antigravity IDE` solo encontró `Antigravity.exe` como ejecutable del IDE buscado. Tampoco existía `C:\Users\Javier\AppData\Local\agy\bin\agy.exe`.

Se descargó con `curl.exe -fsSL` y se ejecutó en PowerShell el [instalador oficial de Windows](https://antigravity.google/cli/install.ps1). Instaló `C:\Users\Javier\AppData\Local\agy\bin\agy.exe` y dejó esa carpeta en el `PATH` de usuario. Para la terminal ya abierta se añadió al `PATH` del proceso. `Get-Command agy` resolvió esa ruta y `agy --version` devolvió `1.5.25`. [Instalación oficial](https://antigravity.google/docs/cli/tutorial/).

`agy --help` expone `usage`, `models`, `acp`, `agents`/`agent`, `changelog`, `conversations`, `help`, `install`, `mcp`, `mic-serve`, `plugin`/`plugins`, `remote-control` y `update`. Flags comprobados en la ayuda para integración: `-p`/`--print`, `--input-format text|stream-json`, `--output-format text|json|stream-json`, `--model`, `--effort`, `--mode accept-edits|auto|plan`, `--settings`, `--print-timeout`, `--disable-slash-commands`, `--sandbox`, `--continue`, `--conversation` y `--json-schema`. También se ejecutaron `agy usage --help`, `agy models --help`, `agy install --help` y `agy acp --help`.

**Autenticación y cuota.** `agy usage --json` y `agy models` funcionaron directamente con las credenciales presentes en el equipo, sin abrir sesión nueva ni proporcionar claves. El catálogo, los dos turnos y la consulta de cuota confirmaron acceso real. La ayuda de `usage` confirma que `--json` equivale a `--output-format json`. La consulta devolvió código `0`, una línea JSON en stdout, stderr vacío y cero turnos/tokens. Extracto con los valores reales y sin las descripciones largas de grupos y ventanas:

```json
{
  "conversation_id": "",
  "status": "SUCCESS",
  "response": "Gemini Models\tWeekly Limit Remaining\t73%\t2026-12-13T20:08:10Z\nGemini Models\tFive Hour Limit Remaining\t41%\t2026-12-07T15:23:06Z\nClaude and GPT models\tWeekly Limit Remaining\t79%\t2026-12-13T20:05:27Z\nClaude and GPT models\tFive Hour Limit Remaining\t100%\t1970-01-01T00:00:00Z\n",
  "duration_seconds": 0,
  "num_turns": 0,
  "usage": {"input_tokens": 0, "output_tokens": 0, "thinking_tokens": 0, "cache_read_tokens": 0, "total_tokens": 0},
  "command": {
    "name": "usage",
    "data": {
      "groups": [
        {"name": "Gemini Models", "buckets": [
          {"id": "gemini-weekly", "name": "Weekly Limit Remaining", "window": "weekly", "remaining_fraction": 0.7289744019508362, "reset_time": "2026-12-13T20:08:10Z"},
          {"id": "gemini-5h", "name": "Five Hour Limit Remaining", "window": "5h", "remaining_fraction": 0.4132077991962433, "reset_time": "2026-12-07T15:23:06Z"}
        ]},
        {"name": "Claude and GPT models", "buckets": [
          {"id": "3p-weekly", "name": "Weekly Limit Remaining", "window": "weekly", "remaining_fraction": 0.7887226343154907, "reset_time": "2026-12-13T20:05:27Z"},
          {"id": "3p-5h", "name": "Five Hour Limit Remaining", "window": "5h", "remaining_fraction": 1, "reset_time": "1970-01-01T00:00:00Z"}
        ]}
      ]
    }
  }
}
```

`command.data`, cada grupo y las tres ventanas con consumo incluyeron `description` de tipo string. `remaining_fraction` expresa cuota restante de 0 a 1. El `reset_time` de 1970 llegó junto con cuota del 100 % y debe tratarse como ausencia de renovación utilizable. `response` es una tabla TSV de presentación. La cuota del grupo de terceros pertenece a Antigravity.

**Catálogo y selección.** `agy models` devolvió filas `id<TAB>etiqueta`. Variantes observadas por prefijo:

| ID o prefijo | Sufijos disponibles |
|---|---|
| `gemini-4-neon-` | `low`, `medium`, `high`, `xhigh` |
| `gemini-4-carbon-` | `low`, `medium`, `high` |
| `gemini-4-hydrogen-` | `low`, `medium`, `high`, `xhigh` |
| `gemini-pro-orchestrator-neon`, `gemini-pro-orchestrator`, `gemini-pro-orchestrator-argon` | IDs completos de Orchestrator Neon, Carbon y Argon |
| `claude-opus-5-5-`, `claude-sonnet-5-5-` | `low`, `medium`, `high` para ambos |

`--model gemini-pro-orchestrator-neon` seleccionó el preset Neon en la prueba local. Según Google, en `/model` se selecciona la fila Orchestrator y se ajusta el planificador con las flechas. Desde 1.5.14, `Tab` permite elegir ejecutor y configurar los esfuerzos de los roles en los planes compatibles. El ejecutor predeterminado documentado es Gemini 4 Hydrogen. El `--effort` general no ajusta los esfuerzos de Orchestrator. El stream local identificó el preset, pero no incluyó el ID interno del ejecutor. [Modelos y configuración de Orchestrator](https://antigravity.google/docs/models/).

**Streaming.** Para un turno, la ayuda documenta `agy -p "<prompt>" --output-format stream-json`. Se verificó el transporte bidireccional con un turno por proceso y los siguientes argumentos. `$settings` representa un único argumento JSON que se pasó con `subprocess.Popen`.

```text
agy --model gemini-4-hydrogen-medium --settings $settings --disable-slash-commands --input-format stream-json --output-format stream-json --print-timeout 45s
agy --model gemini-pro-orchestrator-neon --settings $settings --disable-slash-commands --input-format stream-json --output-format stream-json --print-timeout 45s --mode plan
```

```json
{"toolPermission":"request-review","allowNonWorkspaceAccess":false,"useG1Credits":false,"permissions":{"deny":["write_file(*)","command(*)","mcp(*)","read_url(*)"]}}
```

Stdin acepta una línea `{"event":"user","message":{"content":"<prompt>"}}`. Stdout devolvió `init`, `step_update` y `result` como NDJSON. Ejemplos reales con ID y ruta anonimizados y lista `tools` abreviada:

```jsonl
{"event":"init","conversation_id":"<id>","init":{"model":"gemini-4-hydrogen-medium","cwd":"<temporal>","tools":["run_command","view_file"],"permission_mode":"request-review"}}
{"event":"step_update","step_update":{"conversation_id":"<id>","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"DUOVRA_LIGHT"}}
{"event":"result","result":{"conversation_id":"<id>","status":"SUCCESS","response":"DUOVRA_LIGHT_OK\n","duration_seconds":2.520871,"num_turns":1,"usage":{"input_tokens":16928,"output_tokens":36,"thinking_tokens":28,"cache_read_tokens":0,"total_tokens":16964}}}
```

Hydrogen devolvió el marcador pedido y salió con `0` al cerrar stdin. Orchestrator emitió `init.model: gemini-pro-orchestrator-neon`, `exit_plan_mode`, `run_command` con estado `ERROR` y `tool_info.error.type: TOOL_ERROR` por la regla de denegación, luego `read_file` con estado `DONE`. El `result` fue `SUCCESS` y devolvió `DUOVRA_READ_OK` y la denegación del shell. La CLI avisó en stderr que `--mode plan` no tiene efecto con `--disable-slash-commands`. La restricción de comandos la aplicó la política de sesión. El directorio solo contenía el archivo temporal de prueba y no aparecieron eventos de escritura. La comparación de sus bytes con LF fue inválida porque el arnés lo creó con CRLF en Windows.

Con stdin aún abierto tras el resultado de Orchestrator, `CTRL_BREAK_EVENT` produjo un segundo `result` con `status: ERROR`, `finished_reason: interrupted` y `error: stream input cancelled: context canceled`, además de salida `1`. Esto verifica la interrupción de la espera de entrada. La interrupción durante inferencia queda sin verificar para respetar el límite de un turno por modelo. [Headless y NDJSON](https://antigravity.google/docs/cli/headless/) · [Política de permisos](https://antigravity.google/docs/agent-permissions/).

Como alternativa a NDJSON de chat, `agy acp --stdio --disable-telemetry --log-file <temporal>\acp.log` contestó a `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{}}}` con `protocolVersion: 1`, `agentInfo.name: Antigravity ACP Server`, `agentInfo.version: 1.5.25` y `sessionCapabilities` con `resume`, `close`, `load`, `list`, `additionalDirectories` y `fork`. Cerró con `0` al finalizar stdin. Solo se verificó la inicialización de ACP. [Protocolo ACP de Antigravity](https://antigravity.google/docs/ide/extensions/acp/).

**Fase 3.** Viables la cuota por `command.data.groups[].buckets[]`, el catálogo dinámico y el streaming headless con `--model` para Hydrogen y el preset de Orchestrator verificado. El adaptador necesita distinguir resultado del turno e interrupción de la sesión y comprobar el control de permisos y la cancelación en vuelo desde Duovra. La selección independiente de roles a través de un cliente programático y el ciclo de prompt/permisos/cancelación de ACP quedan pendientes de validación.

## Fase 3 · Bloque A (implementado)

Commits: registro de proveedores `9124ce6`, cuota `cd5295f`, importador y Actividad `6d04f2a`, Estadísticas `2b83837`.

- **Registro de proveedores.** `src-tauri/src/provider.rs` (`Provider::{Claude, Codex, Google}`, `runnable()`, `binary()`) y `src/lib/providers.ts` (`PROVIDERS`, `perProvider`). `AGENTS` en Rust sigue siendo la lista de proveedores con adaptador (Claude, Codex): un envío, permiso, importación o cuenta de `google` falla con «Google todavía no tiene adaptador», nunca cae en la CLI de otro proveedor. `detect.rs` resuelve `agy` solo para `google`. Duo no cambia; `SCHEMA_VERSION` no cambia.
- **Cuota de Claude.** Allowlist por rango (`2.x ≥ 2.1.309`), esquema `rate_limits` (`utilization_precise`, `resets_at`, `rate_limits_available`), cierre con espera de 5 s y terminación del árbol de procesos al agotarse el tiempo o cancelar; feature Cargo `claude-quota-probe` retirada. Lectura al abrir, cada 5 min y manual (la manual ignora el backoff). Verificado con simulador y con la respuesta real de 2.1.325 de la Fase 2B; no se ha repetido contra la cuenta real en esta fase.
- **Tarjeta de cuota.** `QuotaCard`/`QuotaBar` únicos (Halo y Ajustes) para Claude, Codex y Google; refresco in-place (el estado se conserva y el giro dura ≥ 600 ms); sin nota técnica ni «Última lectura» por ventana.
- **Importador y Actividad.** Las sesiones de más de 2000 mensajes conservan los más recientes (`meta.omittedOlder`); Actividad muestra solo la última revisión del plan, errores una vez y 50 operaciones con «Ver más».
- **Estadísticas.** El total y las barras usan entrada fresca + salida (la caché se informa aparte). `src/lib/pricing.ts` calcula el equivalente a tarifa API (orientativo). Tarifas leídas el 07/12/2026 de las páginas oficiales de Anthropic, OpenAI y Google (Haiku 5.5 con el nivel de ≤100 000 tokens; Claude con escritura de caché de 5 min). La lectura de la página de Google se resumió parcialmente por tamaño; las filas Gemini 4 conviene revalidarlas. Los totales de Claude bajan respecto a 1.0.18 por el cambio de criterio.

Para el Bloque B: el adaptador `agy` debe implementar los `match` de `Provider` sin `_ =>`; `AGENTS`/`RUNNABLE_IDS` y `PROVIDERS.google.runnable` pasan a `true` al conectarlo; la mascota y el logotipo de Google son provisionales (reutiliza Flujo, estrella de cuatro puntas propia); falta la cuota de Google (`agy usage --json`) en `QuotaCard` y la licencia/identidad definitiva (D6).

## Fase 3 · Bloque B y cierre (implementado)

Commits de cierre en `feat/duovra-1.0.19`: `009b75c` (Google `agy 1.5.25`, Orchestrator, cuota e identidad Nexo), `ba546b5` (paridad visual del chat), `2de281c` (notas de versión bilingües, diálogo de actualización y vista Novedades).

- **Google (`agy 1.5.25`), Orchestrator, cuota e identidad (`009b75c`):**
  - Adaptador `src-tauri/src/agents/google.rs` con streaming NDJSON (`init`/`step_update`/`result`), continuidad de sesión con `--conversation`, catálogo dinámico desde `agy models` con grupo separado para Orchestrator (sin esfuerzo) y perfiles de permisos mediante `--settings` (`deny`) y `--mode`, mostrando las denegaciones en la cronología y con cancelación limpia del árbol de procesos.
  - Lectura de cuota con `agy usage --json` (ventanas de 5 h y semanal por grupo) integrada en `QuotaCard`, Halo del Dock y Ajustes.
  - `PROVIDERS.google.runnable = true`, `AGENTS`/`RUNNABLE_IDS` con `google` y `match` exhaustivos de `Provider` sin comodines (Duo sigue limitado a Claude y Codex); identidad visual violeta azulado unificada (`--agent-google[-rgb]`, `AGENT_COLORS`), glifo propio y mascota Nexo con núcleos de planificador/ejecutor; tarifas de Gemini 4 revalidadas.
- **Paridad visual del chat (`ba546b5`):**
  - Bloques de actividad compartidos entre Claude, Codex y Google; el turno aporta únicamente identidad (`TurnAgent`).
  - Comandos de Claude con código de salida real (`0` en éxito, duración; «falló» sin código informado en lugar de «código ?»); `Write` de Claude como archivo creado o sobrescrito con sus líneas y recuento; etiqueta correcta de «Razonamiento» frente a «Resumen del razonamiento» (`isSummary`); nombres legibles de herramientas MCP/protocolo, etiqueta del ejecutor de Orchestrator y conteo exacto de líneas en el diff local sin el salto final.
- **Notas de versión, aviso de actualización y vista `Novedades` (`2de281c`):**
  - Fuente única bilingüe en `src/content/release-notes.json` y generador `scripts/release/release-notes.mjs` que sincroniza `CHANGELOG.md` (`scripts/release/release-notes.test.mjs`).
  - Rediseño de `UpdateNotes` en `Distribution.tsx` (muestra la tarjeta estructurada en el idioma activo y respaldo Markdown por bloque `### Español` / `### English` para versiones no empaquetadas, sin Markdown crudo ni mezcla de idiomas).
  - Nueva vista `Novedades` (`NewsView` / `NewsPage`) accesible desde el menú Ayuda del Dock y desde «Ver todas las novedades» en el diálogo de actualización, más soporte dev-mock en `src/dev/mockTauri.ts` para Google y `google_quota_refresh`.
- **Verificación registrada al cierre de la Fase 3 (`2de281c`):**
  - `npm run typecheck`: OK (`0` errores).
  - `npx vitest run`: `93` archivos, `617` pruebas en verde.
  - `node scripts/release/release-notes.mjs check`: `CHANGELOG.md sincronizado (9 versiones bilingües)`.
  - `node --test scripts/release/release-notes.test.mjs`: `5/5` en verde.

---

## Correcciones post-revisión del candidato 1.0.19

Commits sobre `d105d3e` en `feat/duovra-1.0.19`: `2ee6682` (Bloque 1), `70ebbf7` (Bloque 2), `18c7837` (Bloque 3) y `bfbf671` (Bloque 4).

- **Bloque 1 — Mascota Nexo en estado activo (`2ee6682`):**
  - `src/components/shell/Background.tsx`, `src/components/mascot/engine/characters.ts`, `src/styles/mascot.css`: se preserva el tinte violeta azulado de Nexo (`google`, matiz `246`) en fondo, núcleo interior y aura durante turnos activos, evitando que caiga al amarillo/ámbar de `accentLight`.
- **Bloque 2 — Esferas de cuota, tarjetas y latencia de Claude (`70ebbf7`):**
  - `src/components/shell/HaloQuota.tsx`, `src/state/quota.ts`, `src/state/store.ts`: hidratación inmediata de la esfera de Google al arranque desde `settings['quota.google']` sin bloquear el renderizado esperando a la detección de `agy`.
  - `src/components/shell/HaloQuota.tsx`, `src/styles/dock.css`: patrón SVG de rayas verticales (`#halo-stripes-*`) aplicado en los anillos agotados (`0 %` o bloqueo semanal) de Claude, Codex y Google en lugar de gris sólido.
  - `src/lib/quota.ts`, `src-tauri/src/agents/google.rs`: redondeo a porcentajes enteros (`Math.round` / `.round() as i64`) en esfera, tarjeta y tooltip de Google.
  - `src/components/ui/ProviderLogo.tsx`, `src/components/duo/DuoConfigPanel.tsx`: glifo oficial de Gemini con sus 4 colores de marca (`#4285F4`, `#EA4335`, `#FBBC04`, `#34A853`).
  - `src/styles/dock.css`, `src/components/ui/Popover.tsx`, `src/components/shell/HaloQuota.tsx`: botón de refresco en `QuotaCard` sin desplazamiento ni animación en reposo, y apertura uniforme (`placement="top-start"`, anclaje desde la base de la esfera junto al Dock).
  - `src-tauri/src/agents/claude_quota.rs`: retirada de spawns duplicados de `claude auth status` (`identity()`), retorno inmediato al recibir el `control_response` JSON de `get_usage`, `CLOSE_GRACE` reducido a `400 ms` y limpieza asíncrona del árbol del proceso hijo y directorio temporal.
- **Bloque 3 — Contexto en vivo para Claude y Google (`18c7837`):**
  - `src-tauri/src/agents/claude.rs`, `src-tauri/src/agents/insights.rs`: emisión incremental en vivo de `contextTokens`, `contextWindow`, `outputTokens` y `lastInputTokens` desde `stream_event` (`message_start` y `message_delta`) antes de `result`.
  - `src-tauri/src/agents/google.rs`: extracción tolerante de métricas de uso en vivo desde `init` / `step_update` y cálculo de `contextTokens` / `contextWindow` en `result`.
  - `src/components/context/ContextIndicator.tsx`, `src/components/panel/TurnInsights.tsx`, `src/dev/mockTauri.ts`: renderizado en vivo del indicador de contexto y detalle en Workbench.
- **Bloque 4 — Persistencia y visualización de Estadísticas de Google (`bfbf671`):**
  - `src-tauri/src/db/insights.rs`: trigger `run_insights_insert` ampliado a `('claude','codex','google')` e idempotencia (`ensure_google_insights`) que actualiza el trigger en bases existentes y recupera turnos previos de `google` sin incrementar `SCHEMA_VERSION` (permanece en `2`).
  - `src/components/settings/UsageDashboard.tsx`, `src/i18n/en.ts`: gráfico y tabla de Estadísticas ampliados a los tres proveedores (`claude`, `codex`, `google`), excluyendo caché del total visual e incluyendo su equivalente en tarifa API.
- **Verificación tras las correcciones:**
  - `npm run typecheck`: OK (`0` errores).
  - `npx vitest run`: `94` archivos, `622` pruebas en verde (incluye `Mascot.test.tsx`, `HaloQuota.test.tsx`, `google.test.ts`, `context.test.ts` y `UsageDashboard.test.tsx`).
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- agents::claude_quota agents::claude agents::google agents::insights db::insights`: `36` pruebas ejecutadas, `36` en verde (`0` fallos).
  - `SCHEMA_VERSION` en `src-tauri/src/db.rs`: sin cambios (`2`).
  - Candidato aislado recompilado (`--debug --no-bundle --config output/candidate-1.0.19/candidate.tauri.conf.json`) y actualizado en `output/candidate-1.0.19/duovra-1.0.19-candidato.exe`.

---

## Pulido final del candidato 1.0.19

Commits sobre `dee753b` en `feat/duovra-1.0.19`: `144232f` (Bloque 1), `48e5edd` (Bloque 2) y `7a17452` (Bloque 3).

- **Bloque 1 — Unificación del anillo radial discontinuo en esferas de cuota (`144232f`):**
  - `src/components/shell/HaloQuota.tsx`, `src/styles/dock.css`, `src/components/shell/HaloQuota.test.tsx`: retirado el patrón SVG de rayas verticales (`#halo-stripes-*` de `70ebbf7`) y aplicado el mismo anillo discontinuo radial (`stroke-dasharray: 2 3.2`) sobre ambos anillos SVG (5 h y semanal) para `claude`, `codex` y `google` cuando están agotados (`0 %`), bloqueados o sin lectura disponible.
- **Bloque 2 — Fluidez y rendimiento al enviar mensajes (`48e5edd`):**
  - `src/state/store.ts`, `src/components/composer/Composer.tsx`, `src/components/chat/ChatView.tsx`: consolidación del `set(...)` al iniciar turno, escritura condicional de `effort` en `settings`, selección acotada con `useShallow` en `Composer` y memoización de `QuotaNotice` para eliminar re-renders redundantes.
  - `src/components/mascot/MascotHost.tsx`, `src/lib/field/field.ts`, `src/lib/field/host.ts`, `src/lib/field/field.worker.ts`, `src/styles/tokens.css`, `src/styles/mascot.css`, `src/styles/conversation.css`, `src/styles/composer.css`, `src/components/mascot/Mascot.test.tsx`: retirada de `key={who}` y del reescalado SVG por React en `MascotHost` (escala GPU fija sobre `HERO_SIZE`), corrección de `dt` inicial en `Field.step()` para despertar sin salto brusco tras el reposo, `@property --mascot-tone` y sustitución de filtros SVG/blur dinámicos por propiedades compuestas/aceleradas por GPU (`transform`, `opacity`, colores y `stroke`).
- **Bloque 3 — Umbral de tokens configurable para compactación automática (`7a17452`):**
  - `src/lib/context.ts`, `src/components/settings/ContextSettings.tsx` (`AutoCompactionCard`), `src/styles/settings.css`, `src/i18n/en.ts`, `src/lib/context.test.ts`, `src/components/settings/ContextSettings.test.tsx`: interruptor bilingüe (`es`/`en`) y selector de umbral de tokens con valores predefinidos (`60 k`–`400 k`) y campo numérico personalizado acotado entre `20 k` y `1.0 M` tokens (`context.autoCompact.enabled`, `context.autoCompact.thresholdTokens` en tabla `settings`).
  - `src-tauri/src/agents/shared_context.rs`, `src-tauri/src/agents/mod.rs`: lectura y normalización segura de preferencias en `Studio::auto_compact_config`, evaluación tras turnos `done` (`should_auto_compact_after_turn`) para `claude` y `codex` con sesión activa sin compactación previa en el turno, disparo asíncrono de `compact_native` y reanudación ordenada de cola en `compaction_finished(self: &Arc<Self>, ...)`.
- **Verificación tras el pulido final:**
  - `npm run typecheck`: OK (`0` errores).
  - `npx vitest run`: `95` archivos, `629` pruebas en verde (incluye `HaloQuota.test.tsx`, `Mascot.test.tsx`, `context.test.ts`, `ContextSettings.test.tsx` e `i18n.test.ts`).
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- agents::shared_context agents::claude_quota agents::insights db::insights`: `22` pruebas ejecutadas, `22` en verde (`0` fallos).
  - `SCHEMA_VERSION` en `src-tauri/src/db.rs`: sin cambios (`2`).
  - Candidato aislado recompilado (`node scripts/tauri.mjs build --debug --no-bundle --config output/candidate-1.0.19/candidate.tauri.conf.json`) y copiado a `output/candidate-1.0.19/duovra-1.0.19-candidato.exe` (`445 574 160` bytes).

---

## Rework visual de la sección de Estadísticas (1.0.19)

Realizado sobre `37708f1` en `feat/duovra-1.0.19`:

- **Métricas y agregaciones (`src/lib/stats.ts`):**
  - Etiquetas compactas de periodo (`24 h`, `7 días`, `30 días`, `Todo`).
  - `apiCostSummary` y `bucketApiCosts`: cálculo orientativo del equivalente en tarifa API por proveedor y por intervalo, junto con el **ahorro estimado por uso de caché** frente a facturar toda la entrada como fresca.
  - `providerBreakdown`, `topProvider`, `modelBreakdown` y `formatPricingDate`: reparto por proveedor (`claude`, `codex`, `google`) excluyendo la caché de los tokens efectivos, identificación del proveedor líder y ordenación de modelos por consumo efectivo.
- **Rediseño visual y UX (`src/components/settings/UsageDashboard.tsx`, `src/styles/settings.css`, `src/i18n/en.ts`):**
  - **Cabecera compacta:** selector de periodo y conmutador segmentado entre `Tokens efectivos` y `Coste API ($)` + refresco.
  - **Fila de 4 KPIs:** Tokens efectivos (con mini barra entrada fresca vs salida), Equivalente en tarifa API (badge `Orientativo` y desplegable bajo demanda con la tabla de tarifas fechada `07/12/2026` y fuentes oficiales), Ahorro por caché (con caché informada aparte) y Turnos registrados (con badge del proveedor principal usando `ProviderLogo`).
  - **Gráfica SVG nativa interactiva (`EvolutionChart`):** barras apiladas por periodo con colores de `Claude`, `Codex` y `Google`, rejilla horizontal sutil, ejes limpios, tooltip accesible por ratón y teclado (`ArrowLeft`/`ArrowRight`/`Home`/`End`/`Escape`), tabla colapsable por intervalo y estado vacío cuidado.
  - **Comparativa por proveedor y desglose por modelos:** barra segmentada global de reparto porcentual, filas por proveedor con barra proporcional entrada fresca vs salida (sin caché), tokens de caché aparte y equivalente API; listado de modelos ordenado por consumo efectivo con barra relativa, turnos, tokens efectivos y coste API estimado.
  - **Estilos con tokens de Duovra:** sin colores fijos ni librerías externas, adaptable a temas oscuros/claros y `@container` responsivo (`<= 640 px` y `<= 420 px`), con traducción completa `es`/`en`.
- **Verificación tras el rework:**
  - `npm run typecheck`: OK (`0` errores).
  - `npx vitest run`: `95` archivos, `637` pruebas en verde (incluye `src/lib/stats.test.ts` con `13` pruebas, `src/components/settings/UsageDashboard.test.tsx` con `5` pruebas e `src/i18n/i18n.test.ts` con `11` pruebas).
  - `SCHEMA_VERSION` en `src-tauri/src/db.rs`: sin cambios (`2`).
  - Candidato aislado recompilado (`node scripts/tauri.mjs build --debug --no-bundle --config output/candidate-1.0.19/candidate.tauri.conf.json`) y actualizado en `output/candidate-1.0.19/duovra-1.0.19-candidato.exe` (`445 578 768` bytes).

---

## Mejora estadística, exclusión de equipo propio y rediseño de Analytics (1.0.19)

Realizado sobre `a98bdaa` en `feat/duovra-1.0.19` sin desplegar Workers en Cloudflare (despliegue reservado a la Fase 8 de publicación) ni modificar `SCHEMA_VERSION` (`2`).

### Bloque 1 — Calidad estadística, exclusión del equipo propio y contratos (`6fe5fa2`)

- **Exclusión total del equipo propio (anti-contaminación):**
  - `src-tauri/src/telemetry.rs`, `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`: nuevo ajuste persistido `telemetry.excluded` (`telemetry_set_excluded` e integración con `set_setting`), respaldado por la variable de entorno `DUOVRA_DISABLE_TELEMETRY=1`. Al activarse bloquea el registro, anula los avisos, detiene envíos y vacía `aggregates`, `outbox` y `session` en local.
  - Blindaje en origen mediante `is_official_release_target`: solo compilaciones release sin `debug_assertions`, sin `qa-isolation`, con identificador `dev.duovra.studio.beta` y `DUOVRA_RELEASE_BUILD=1` pueden transmitir al endpoint real (cualquier build de depuración, entorno QA o candidato como `candidate-1.0.19` queda bloqueada en origen).
  - `src/lib/telemetry.ts`, `src/components/settings/TelemetryPrivacy.tsx`, `src/styles/telemetry-notice.css`, `src/i18n/en.ts`, `src/dev/mockTauri.ts`: control bilingüe **Excluir este equipo de las estadísticas** en **Ajustes → Datos y privacidad** junto con un bloque de diagnóstico transparente (estado del envío en el equipo, bloques incluidos y estado de la cola local pendiente).
- **Calidad estadística y señal en 1.0.19:**
  - **Fecha UTC real:** `Store::start_session` atribuye `unexpected_closes` al día UTC real de la sesión interrumpida (`&day`) en lugar de al día del siguiente arranque; `Store::record_batch_on` e ingestión offline conservan la fecha UTC original dentro de la ventana de retención.
  - **Señal frente a ruido:** `src-tauri/src/agents/mod.rs` y `claude.rs` emiten `messages` por desenlace al finalizar el turno (`completed`, `failed`, `cancelled`) además de `total`; clasifican modelos Google/Orchestrator (`google_neon`, `google_carbon`, `google_hydrogen`, `google_orchestrator`, `google_other`) y añaden al catálogo cerrado de `features` las áreas `google`, `google_orchestrator`, `news` (retirada la exclusión en `src/App.tsx`), `auto_compact` y `quota_exhausted`.
- **Contratos y D1 (`1.0.12`–`1.0.19`):**
  - `services/analytics/contract.mjs`: ampliado a `VERSION = "1.0.19"`, manteniendo compatibilidad íntegra con lotes de `1.0.12`–`1.0.18` y sin convertir ninguna métrica opcional en automática.
  - `services/analytics/database.mjs`: añadida consulta `versionBreakdown` en `readStats` con supresión por umbral (`MIN_REPORTS = 3`).

### Bloque 2 — Rediseño analítico del panel privado (`services/analytics/dashboard/`)

- **Métricas derivadas y robustez estadística (`model.mjs`):**
  - `messagesSummary` (total, completados, fallidos, cancelados y tasas porcentuales de éxito/error/cancelación), `messagesPerActiveInstallation` (turnos medios por instalación activa y día observado), `providerBreakdown` (cuota real entre Claude, Codex y Google con visibilidad separada de Orchestrator), `histogramSummary` (cálculo y visualización de mediana `p50`, `p95` e histogramas de 9 intervalos) y normalización/ordenación semver numérica de `versionBreakdown`.
- **Reorganización en 5 bloques y experiencia PWA / iPhone (`index.html`, `styles.css`, `app.mjs`, `i18n.mjs`, `manifest.webmanifest`, `dist/`):**
  1. **Resumen:** KPIs ejecutivos (instalaciones activas, nuevas aportaciones, aperturas, turnos completados con tasas de éxito/error y mensajes/instalación activa), barra segmentada de desenlaces y evolución temporal.
  2. **Adopción:** distribución proporcional por versión de Duovra (`1.0.12`–`1.0.19`) con marcado explícito de versiones suprimidas (`< 3` lotes) y tarjeta separada de descargas acumuladas de GitHub (`Fuente: GitHub`).
  3. **Proveedores:** comparativa visual Claude vs Codex vs Google (incluyendo Orchestrator) con iconos SVG propios, barra segmentada y familias de modelos.
  4. **Rendimiento:** histogramas SVG de arranque y duración de sesión centrados en `p50` y `p95`, más adopción real de funcionalidades (`1.0.19` y áreas clave).
  5. **Salud:** banner destacado que delimita el bloque como **muestra parcial opcional con consentimiento** (idioma de la aplicación, RAM/CPU por componente con `p50`/`p95`, cierres no limpios, errores y operaciones fallidas).
  - Estética Liquid Glass oscura azulada (`#080d16` / paneles translúcidos, compatible con CSP estricta sin `style` inline), bilingüe (`es`/`en`), barra inferior fija de 5 pestañas en móvil con `safe-area-inset-*`, `prefers-reduced-motion` y verificación visual sintética en escritorio (`1280×860`) y móvil (`390×844`) sin desbordamiento horizontal ni errores en consola.
  - **Desplegado** en la Fase 8 de publicación (ver más abajo).

## Fase 8 · Publicación oficial (08/12/2026)

Duovra 1.0.19 — Three Providers quedó publicada el **8 de diciembre de 2026 a las 11:26 UTC**. Las pruebas de instalación y actualización se ejecutaron en runners Windows desechables con datos sintéticos; no se usó la instalación personal ni se invocaron proveedores reales. `SCHEMA_VERSION` sigue en `2`.

### Cierre de versión y validación local

- Versión `1.0.19` en `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` y `src-tauri/tauri.conf.json`; `node scripts/release/release-notes.mjs check` correcto (9 versiones bilingües).
- `npm run typecheck`: 0 errores · Vitest: 95 archivos, 639 tests · `cargo test --lib`: 373 correctos, 4 ignorados · `node --test scripts/release/*.test.mjs`: 29/29 · Analytics y panel: 34/34.
- Dos pruebas dependían de la versión anterior y se ajustaron sin tocar el producto: el test de telemetría `turn_outcomes_google_models_and_1019_features_validate_within_contract` (agregado pendiente de 1.0.18 en su propio lote) y la QA nativa de cuota de Claude, que ahora espera `incompatible` con la CLI simulada porque la sonda vuelve a estar activa solo para 2.1.309/2.1.325.

### Pull request, CI y CodeQL

- [PR #38](https://github.com/yagues1/duovra/pull/38), integrada por squash en `main` como `5680173dcbacf8d99c2dbd5daf66040a31204ef0`, con árbol idéntico a la cabecera revisada `724d2cf`.

| Ejecución | Commit | Resultado |
|---|---|---|
| [CI de la PR](https://github.com/yagues1/duovra/actions/runs/48042508696) | `724d2cf` | Correcta (frontend, Rust y build Windows sin firma) |
| [CodeQL de la PR](https://github.com/yagues1/duovra/actions/runs/48042500455) | `724d2cf` | Correcto (Actions, C#, JavaScript/TypeScript, Rust); 0 alertas abiertas |
| [QA nativa aislada](https://github.com/yagues1/duovra/actions/runs/48042514193) | `724d2cf` | Correcta (Workbench y Daily en WebView2). El primer intento, [48040442162](https://github.com/yagues1/duovra/actions/runs/48040442162), falló por la expectativa de cuota de 1.0.17 |
| [CI de main](https://github.com/yagues1/duovra/actions/runs/48044348996) | `5680173` | Correcta |
| [CodeQL de main](https://github.com/yagues1/duovra/actions/runs/48044350885) | `5680173` | Correcto |

### Release firmada

[Workflow oficial 48044670256](https://github.com/yagues1/duovra/actions/runs/48044670256): compilación, firma en el entorno protegido `release` (aprobado por el propietario) y verificación en Windows aislado sobre 1.0.18, todas correctas. `build.json` declara 1.0.19, `dev.duovra.studio.beta`, el commit `5680173` y `modified: false`.

| Paquete | SHA-256 |
|---|---|
| `Duovra-1.0.19-windows-x64-setup.exe` | `e1f6e3f9190019a28d279a3a1d218ba672fd4d81d25ef32aab206af0ac1ecf98` |
| `Duovra-1.0.19-windows-x64-portable.zip` | `7f1992dc90dc1ca806405ad44cb0284eb9dc085232017ea40422822645b9ce8a` |
| `Duovra-1.0.19-windows-x64-setup.exe.sig` | `caf02fd667eb0587a56e090e7bf0b3100938afc7886a02e44242fc3977995c1f` |
| `latest.json` | `87240f41dbcceff7b59b109f81c3fe78f0a52567a8e750ea34309365f0ea355b` |

- La firma del actualizador Tauri se verificó con la **clave pública integrada en 1.0.18** (la misma de 1.0.19). `latest.json` contiene `windows-x86_64`, la URL HTTPS del instalador de `v1.0.19` y la misma firma que `.exe.sig`.
- **Authenticode: NotSigned.**
- [Release v1.0.19](https://github.com/yagues1/duovra/releases/tag/v1.0.19): etiqueta anotada sobre `5680173`, estable y marcada como última. Los adjuntos descargados del canal público coinciden byte a byte con los del workflow y `releases/latest/download/latest.json` sirve el manifiesto firmado.

### Actualización pública 1.0.18 → 1.0.19

[QA pública 48049888840](https://github.com/yagues1/duovra/actions/runs/48049888840): **correcta**. La 1.0.18 oficial mostró «Actualización disponible · 1.0.19», inició «Actualizar ahora», se reabrió en 1.0.19 (ejecutable y registro) y mostró la conversación con historial, el borrador con adjunto, la respuesta conservada y el proyecto. Se conservaron 1 proyecto, 2 conversaciones, 3 mensajes y 1 cuenta; los ajustes pasaron de 14 a 15 por el ajuste interno de la actualización; 0 cambios de archivos de prueba.

### Analytics (Cloudflare Workers)

Desplegado tras integrar la PR y antes de lanzar la release, sin migraciones de D1 pendientes:

| Servicio | Versión activa | Anterior (rollback) | Comprobación |
|---|---|---|---|
| Ingestión `duovra-analytics-ingest` | `36892ea7-0935-4d70-ad87-b5d486a8c121` | `b0b35db1-06f5-4ce8-8ae6-6017b7a10ae9` | GET 405, POST `{}` 400 |
| Panel privado `duovra-analytics` | `5cee4da8-28d4-4904-9b12-71ecee44029e` | `6419b5dc-c950-424b-8d77-d43ee8524015` | raíz 302, estadísticas sin sesión 403 |

- La ingestión usa el código publicado en `main` y admite 1.0.12–1.0.19.
- El panel parte de la rama privada `analytics/production` (`712bed8`), que integra el rediseño en 5 bloques de esta versión conservando lo propio de producción: autenticación nativa de Duovra Analytics iOS, caché de descargas de GitHub con desglose instaladores/portátiles, aviso de límite 429 y la distinción entre «Datos insuficientes» y «Sin datos». 46/46 pruebas de Analytics, incluido el smoke de navegador. `node --test scripts/release/production-endpoints.test.mjs`: 3/3.

### Web

[duovra.pages.dev](https://duovra.pages.dev/) y [/en](https://duovra.pages.dev/en) anuncian **1.0.19 · Three Providers** y enlazan al instalador y al ZIP de `v1.0.19`. Despliegue de Cloudflare Pages `5288c7f5`, commit web `1315796`. `npm run qa:release` pasó en el alias y en la URL inmutable. `/`, `/en`, `/privacidad` y `/en/privacy` devuelven 200, `/lab` 404 y `duovra.vercel.app/en` 308 hacia `duovra.pages.dev/en`.

### Limitaciones

- Sin firma Authenticode.
- La política de pruebas no autoriza todavía ningún modelo de Google; no hay una prueba de extremo a extremo de Duovra con una cuenta de Google.
- El refresco automático de la cuota de Claude sigue pendiente de validar con una cuenta autorizada en Windows.
- La web solo actualizó la versión y el bloque de novedades; el resto de textos sigue presentando Claude Code y Codex.
- GitHub informa de 2 avisos de Dependabot en `main` (1 alto, 1 moderado), no revisados en esta publicación.
