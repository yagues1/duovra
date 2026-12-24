# Bots · Arquitectura

Estado: **Bloque 1, Bloque 2 y Bloque 3 implementados en `feat/bots`** (diseño e implementación 100 % propios bajo licencia MIT, cero código de OpenBot y cero regresiones en el Chat). Modelo de autonomía real con guarda mínima de seguridad activo (§6).

Un **bot** es un compañero persistente con nombre, encargo, memoria, carpeta y límites propios. El Chat sirve para dirigir un agente turno a turno; a un bot se le encarga un resultado y se le deja trabajar.

## 1. OpenBot: qué se adopta y qué se descarta

Fuentes: README, SECURITY, `docs/messaging.md` y `docs/architecture/agents.md` de [nightly-labs/openbot](https://github.com/nightly-labs/openbot) (este último, solo en parte), la [reseña de Bitdoze](https://www.bitdoze.com/openbot-review/) y los nombres de carpetas de la instalación local (0.83). **No se ha leído su código fuente.**

**Licencia.** OpenBot usa PolyForm Noncommercial 1.0.0, incompatible con distribuir código derivado bajo MIT. Regla para todo el proyecto: no abrir su código, no extraer su paquete instalado y no copiar textos, prompts, iconos ni nombres. Tampoco se usan sus versiones antiguas bajo Apache-2.0 (≤ 0.1.11), para no tener que distinguir procedencias.

| Patrón de OpenBot | Decisión | En Duovra |
|---|---|---|
| Carpeta persistente por bot | **Adoptar** | `bots/<id>/`, siempre como directorio de trabajo |
| Acceso total sin aprobaciones por defecto (`danger-full-access` + `never`) | **Adaptar** | Nivel predeterminado «Su espacio» (fluido y contenido). El nivel «Autónomo» sí da independencia real (`manual` con un hook / `danger-full-access` + `untrusted`, con Duovra respondiendo en silencio) con guarda mínima contra comandos catastróficos y rutas críticas |
| Un bot solo puede restringir su acceso; ampliarlo corresponde al usuario | **Adoptar** | Los permisos solo se cambian desde la interfaz, nunca desde una respuesta |
| Carpeta `Shared` abierta a todos y sin bloqueos | **Descartar** | Bloque 3: entregas explícitas copiadas, con manifiesto y SHA-256 |
| Memoria que se actualiza sola y lo muestra en el chat | **Adoptar** | Tarjeta «Ha aprendido…» con Deshacer, sobre la memoria que ya existe |
| Herramientas propias inyectadas (`openbot.remember`…) | **Descartar** | Bloque JSON validado al final de la respuesta, como `duovra-widget`. Sin MCP ni servidor |
| Cola persistente con pausa, reanudación y cancelación | **Adoptar** | `bot_tasks` |
| Intervenir en el turno activo como comportamiento por defecto | **Adaptar** | Encolar por defecto. Intervenir solo en Codex, único con acuse verificable |
| Modelos de respaldo, automáticos o con aprobación | **Adoptar** | Cadena ordenada por bot (§7) |
| Pools de cuentas para repartir cuota | **Descartar** | Riesgo con los términos de los proveedores |
| Rutinas con sesión nueva y un resumen del historial | **Adoptar** (B2) | Evita contextos que crecen sin fin |
| Script previo que evita despertar al modelo si no hay nada que hacer | **Adoptar** (B2) | Es nuestro «heartbeat»: comprobar sin gastar cuota |
| Ejecución silenciosa si no hay novedades | **Adoptar** (B2) | Sin mensaje ni aviso |
| Delegar por perfil y no devolver la tarea a quien la envió | **Adoptar** (B3) | Con límite de saltos, que OpenBot no documenta |
| Bucles de flujo sin límite de pasadas | **Descartar** | Todo bucle lleva tope |
| Navegador, Computer Use, Slack/WhatsApp, marketplace, editor de flujos | **Descartar** | Fuera de alcance |

No consta en lo leído que OpenBot tenga un «heartbeat» con ese nombre, ni un límite de saltos entre bots.

## 2. Decisión central: un bot se apoya en una conversación normal

Alternativas consideradas:

| | Opción | Ventaja | Coste |
|---|---|---|---|
| **A** | **Proyecto y conversación ocultos + tablas `bot_*` encima** | Reutiliza runners, streaming, cancelación, permisos, sesiones, contexto compartido, memoria, recuperación y copias | Hay que filtrar lo oculto en el Chat |
| B | Tablas de mensajes propias y `Studio` generalizado | Separación total en datos | Reescribe `start_run`, `persist_finished`, el contexto y la recuperación: lo más delicado de Duovra |
| C | Proceso aparte para los bots | Sobrevive al cierre de la ventana | Segundo escritor de SQLite (hoy hay bloqueo exclusivo) y otro binario que firmar |

**Recomendada: A.** `Studio::start_run_for` exige una conversación y un proyecto reales. Al dárselos, los tres adaptadores funcionan igual que hoy. B obliga a tocar justo lo que no debe sufrir regresiones.

La **cola** sí es propia. `execution_queue` congela modelo y cuenta al encolar, despacha por conversación y no conoce un límite global ni respaldos. Cada bot despacha desde `bot_tasks` de una en una y nunca escribe en `execution_queue`, así que no hay dos fuentes de verdad.

## 3. Bloques

1. **Cimientos**: tablas, carpeta, creador, mascotas, panel, memoria, cola, límites y respaldo.
2. **Autonomía**: horarios, comprobación previa sin modelo, skills por bot, artefactos, notificaciones y bandeja del sistema. Solo con Duovra abierto; las ejecuciones perdidas se agrupan en una.
3. **Colaboración**: delegación, menciones, canales y entrega de archivos, coordinados en Rust dentro de la app, con límite de saltos y presupuesto heredado.

## 4. Bloque 1 · Datos

### 4.1 Tablas

Todas nuevas, en `db/bots.rs`. Ningún `ALTER` sobre tablas existentes y `user_version` sigue en 2. Antes de crearlas se guarda `studio.pre-bots.sqlite3.bak` con el mecanismo actual de `backup_before_schema_update`. Al abrir una base de 1.0.34 o 1.0.35, cuyo `bot_rooms` se reconstruye para el modo Equipo, se guarda igual `studio.pre-1.0.36.sqlite3.bak`.

```sql
CREATE TABLE IF NOT EXISTS bots (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL UNIQUE REFERENCES projects(id) ON DELETE CASCADE,
  -- Se crea con el primer mensaje o recuerdo; el arranque purga conversaciones vacías.
  conversation_id TEXT UNIQUE REFERENCES conversations(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  profile_revision INTEGER NOT NULL DEFAULT 1,
  avatar TEXT NOT NULL,                       -- {"v":1,"shape":"arch","color":"jade","detail":"antenna"}
  permission_level TEXT NOT NULL DEFAULT 'workspace'
    CHECK(permission_level IN ('ask','workspace','autonomous')),
  state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused','archived')), -- sin uso: siempre 'active'
  pause_reason TEXT CHECK(pause_reason IN ('user','limit','quota','auth','error','restart')),
  resume_at INTEGER,                          -- renovación conocida de la cuota
  max_turns_per_task INTEGER NOT NULL DEFAULT 0 CHECK(max_turns_per_task BETWEEN 0 AND 30),   -- 0: sin límite
  max_turns_per_day  INTEGER NOT NULL DEFAULT 0 CHECK(max_turns_per_day BETWEEN 0 AND 500),
  max_task_minutes   INTEGER NOT NULL DEFAULT 0 CHECK(max_task_minutes BETWEEN 0 AND 240),
  quota_stop_percent INTEGER NOT NULL DEFAULT 85 CHECK(quota_stop_percent = 0 OR quota_stop_percent BETWEEN 10 AND 100),
  fallback_mode TEXT NOT NULL DEFAULT 'ask' CHECK(fallback_mode IN ('off','ask','auto')),
  context_from_seq INTEGER NOT NULL DEFAULT 0, -- «Empezar de cero»: corte del historial reenviado
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Posición 0: modelo principal. 1..3: respaldos, en orden.
CREATE TABLE IF NOT EXISTS bot_models (
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  position INTEGER NOT NULL CHECK(position BETWEEN 0 AND 3),
  agent TEXT NOT NULL CHECK(agent IN ('claude','codex','google')),
  model TEXT NOT NULL,
  effort TEXT,
  account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
  PRIMARY KEY (bot_id, position)
);

CREATE TABLE IF NOT EXISTS bot_folders (
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  access TEXT NOT NULL DEFAULT 'read' CHECK(access IN ('read','write')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (bot_id, path)
);

CREATE TABLE IF NOT EXISTS bot_tasks (
  id TEXT PRIMARY KEY,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  source TEXT NOT NULL DEFAULT 'user',        -- B2: 'schedule'; B3: 'bot'
  prompt TEXT NOT NULL,
  attachments TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL DEFAULT 'queued'
    CHECK(state IN ('queued','running','waiting','review','done','failed','cancelled')),
  wait_reason TEXT,                           -- permission | question | fallback | quota | limit
  position INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,        -- compare-and-set
  summary TEXT,
  error TEXT,
  grants INTEGER NOT NULL DEFAULT 1,          -- tramos concedidos («Continuar»)
  grant_turn INTEGER NOT NULL DEFAULT 0,      -- turnos ya usados al empezar el tramo
  grant_started_at INTEGER,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_bot_tasks_queue ON bot_tasks(bot_id, state, position);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bot_tasks_active
  ON bot_tasks(bot_id) WHERE state IN ('running','waiting','review');

-- Un registro por turno real. Los contadores se calculan de aquí, no se duplican.
CREATE TABLE IF NOT EXISTS bot_runs (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES bot_tasks(id) ON DELETE CASCADE,
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
  turn INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK(reason IN ('start','continue','retry','fallback','answer')),
  agent TEXT NOT NULL,
  model TEXT NOT NULL,
  outcome TEXT CHECK(outcome IN ('done','failed','cancelled','interrupted')),
  failure TEXT CHECK(failure IN ('quota','overloaded','auth','network','model','permission','other')),
  had_effects INTEGER NOT NULL DEFAULT 0,     -- ejecutó comandos, editó archivos o usó herramientas
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  UNIQUE (task_id, turn)
);
CREATE INDEX IF NOT EXISTS idx_bot_runs_day ON bot_runs(bot_id, started_at);

-- Qué versión del perfil conoce cada sesión nativa, para no reenviarlo en cada turno.
CREATE TABLE IF NOT EXISTS bot_profile_deliveries (
  bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  agent TEXT NOT NULL,
  session_id TEXT NOT NULL,
  revision INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (bot_id, agent, session_id)
);
```

**No hay tabla de memoria nueva.** Cada bot tiene una única conversación permanente, así que sirve `memories`, con sus revisiones, entregas por sesión y retirada de recuerdos borrados. «Empezar de cero» descarta las sesiones nativas y mueve `context_from_seq`: se conservan el historial visible y la memoria.

**Estado en vivo.** Se deriva, no se guarda: *Trabajando*, *Te necesita*, *En cola*, *Error* o *Libre*, a partir de la tarea activa y la ejecución. Un bot no se pausa: se detiene lo que está haciendo.

### 4.2 Carpeta de cada bot

```
<app_data_dir>/bots/<bot_id>/
├─ work/         directorio de trabajo de la CLI
│  ├─ entregas/  resultados para el usuario
│  ├─ recibidos/ copias de los adjuntos y archivos que le pasan otros bots
│  ├─ SOUL.md    opcional: si el bot lo escribe, Duovra lo lee al cerrar el turno
│  └─ MEMORY.md  opcional: igual, con recuerdos
```

- Vive en los datos de la app, con botón «Abrir carpeta». Así cada perfil (QA o producción) queda separado y ningún `CLAUDE.md` de la carpeta de usuario se hereda por ser carpeta superior.
- El perfil (SOUL) y la memoria se guardan en **SQLite**, que es la fuente de verdad. `SOUL.md` y `MEMORY.md` son solo una vía de entrada: si un turno termina en `done` y «Actualizar su memoria y SOUL automáticamente» está activa, `home::read_meta_changes` compara ambos archivos con la instantánea del inicio (`home::snapshot_meta_files`) y lo nuevo pasa por los mismos filtros que el bloque `duovra-bot` (límites y descarte de secretos). Si hay SOUL en los dos sitios, manda el bloque.
- La sincronización va en un solo sentido: Duovra no crea ni reescribe esos archivos cuando cambias el SOUL o la memoria en la interfaz, y no aparecen como entregables. Cada cambio de SOUL queda en `bot_soul_updates` y se muestra al pie del mensaje.
- Editar un bot (`bot_update`) envía solo los campos que el usuario ha cambiado y Rust los aplica sobre el bot actual con `gate` tomado: guardar el nombre no pisa un SOUL recién aprendido.
- Los envíos y los borrados (`bot_send`, `bot_send_mention`, `bot_room_send`, `bot_delete`, `bot_room_delete`) trabajan fuera del hilo de la ventana. `gate` se toma y se suelta dentro de esa tarea, y las carpetas se borran después de soltarlo: si una no se puede borrar, el bot sigue eliminado y la interfaz lo avisa.
- El bot puede ajustar así su rol y sus instrucciones, pero nunca sus permisos, modelos, carpetas ni límites.
- El directorio de trabajo es siempre `work/`. Las carpetas del usuario se añaden aparte (§6).
- Al eliminar un bot, se pregunta si conservar sus archivos y por defecto se conservan. Se valida que la ruta esté dentro de `bots/` y no sea un enlace.
- **Límite conocido:** las copias de seguridad de Duovra son solo SQLite. Restaurar recupera el bot, su configuración, su SOUL y su memoria, no los archivos de sus carpetas. Lo avisa una nota en Ajustes → Privacidad y datos → Copias de seguridad.

### 4.3 Memoria y cierre de turno

El bot termina cada respuesta con un bloque que Duovra valida y oculta:

````markdown
```duovra-bot
{ "version": 1, "status": "done", "summary": "Informe en entregas/informe.md",
  "remember": [{ "category": "preference", "content": "Prefiere informes de una página" }], "forget": [] }
```
````

- `status`: `done`, `continue` (necesita otro turno) o `blocked` (pregunta al usuario). Preguntar cierra el turno como cualquier respuesta y lo que escriba el usuario es otro mensaje del hilo. Sin bloque, o con uno inválido, la tarea termina como `done` y no continúa sola.
- Límites propuestos: 5 recuerdos por turno, 300 caracteres cada uno y 80 activos por bot. Si `redact_secrets` alteraría un recuerdo, se descarta.
- Lo leído en webs o archivos puede intentar colar recuerdos. Por eso cada alta se muestra con Deshacer, se entrega como dato y nunca cambia permisos, modelos ni límites.

## 5. Aislamiento del código

```
src-tauri/src/bots/          src/components/bots/
├─ mod.rs        comandos    ├─ BotsView.tsx       tres columnas
├─ supervisor.rs despacho    ├─ TeamColumn.tsx
├─ policy.rs     permisos    ├─ BotThread.tsx      mensajería
├─ limits.rs     límites     ├─ WorkCard.tsx       progreso plegable
├─ failover.rs   respaldo    ├─ BotInspector.tsx
├─ protocol.rs   bloque JSON ├─ BotCreator.tsx
└─ home.rs       carpeta     └─ buddy/             generador de mascotas
src-tauri/src/db/bots.rs     src/state/bots.ts · src/lib/bots/ · src/styles/bots.css
```

`failover.rs`, `limits.rs`, `policy.rs` y `protocol.rs` son funciones puras, probadas sin proveedor. El supervisor aplica los cambios de estado.

**Puntos de contacto con el código actual.** Son los únicos archivos existentes que se tocan, y con una conversación normal cada uno se comporta como hoy:

| Dónde | Cambio |
|---|---|
| `Studio::emit` (único emisor de `run-event`) | Si la conversación es de un bot, emite `bot-event`. El store del Chat nunca recibe esos eventos. Los que solo llevan `runId` se resuelven por la ejecución |
| `start_run_with_resume_policy` | Consulta `bots::launch_profile(conversación)`: `None` en el Chat. Aporta carpetas, perfil y corte del historial |
| `persist_finished` | Avisa al supervisor al final, con el resultado ya guardado |
| `claude.rs`, `codex.rs` | Carpetas adicionales cuando el perfil las trae. `google.rs` no se toca |
| `bootstrap`, `search_conversations`, `db/stats.rs`, `lib.rs` | Excluyen lo oculto de listas, recientes, búsqueda y métricas del Chat. El consumo de cada bot se ve en su inspector |
| `App.tsx`, `Dock.tsx`, `View` | Vista `bots` con `lazy()` y su acceso en el Dock |

- El filtro va en los comandos, **no** en `Db::list_conversations`: `reserve_workspace_mutation` la usa para detectar ejecuciones activas.
- El perfil se resuelve en Rust al arrancar cada turno, no viaja en `SendRequest`. La interfaz no puede ampliarlo y retirar una carpeta afecta también a las tareas ya encoladas.
- `state/bots.ts` es un store aparte. `TimelineItems`, `Markdown` e `Interactions` leen el store del Chat, así que no se montan tal cual: se reutilizan las funciones puras (`summarizeActivity`, `layoutTurn`, `buildActivityTimeline`) y el Markdown recibe su contexto por propiedades.
- `App.tsx` registra cada vista en la telemetría. `bots` se excluye, como `stats` y `news`, hasta que el contrato del servidor la admita.

**Comprobación de cero regresiones:** (1) prueba previa que fija los argumentos de las tres CLIs y los eventos de un turno normal, idénticos después; (2) la suite actual sin modificar sus pruebas; (3) bases 1.0.16 y 1.0.33 que abren y migran; (4) un Chat y un bot a la vez sin eventos cruzados.

El punto 1 ya existe: `src-tauri/src/agents/chat_baseline_tests.rs`. Las **pruebas de no filtración** comprobarán que un bot con mensajes no aparece en proyectos, conversaciones, recientes, búsqueda, avisos del Chat ni en las métricas y proyectos de Estadísticas del Chat.

Si alguien vuelve a una versión anterior, la base abre, pero los proyectos de los bots aparecen como proyectos normales.

## 6. Permisos

La v1 solo ofrece **Claude Code y Codex**. El esquema admite `google`, pero ni el creador ni el supervisor lo aceptan hasta probarlo.

### 6.1 Lo medido

`scripts/qa/bots-folders-probe.mjs`, 14/12/2026, Windows 11. Turnos reales con `claude-haiku-5-5` / medium (Claude Code 2.1.346) y `gpt-6-luna` / high (codex-cli 0.177.4). El resultado se lee del disco. El host rechazó todas las solicitudes, salvo en `untrusted`, donde las aceptó todas.

| Configuración | Carpeta con escritura | Carpeta de solo lectura | Fuera |
|---|---|---|---|
| Claude `manual` + `--add-dir` | Pregunta | Lee; escritura bloqueada | Pregunta, también al leer |
| Claude `acceptEdits` + `--add-dir` | Escribe; pregunta por programas | Lee; escritura bloqueada; pregunta por programas | Pregunta, también al leer |
| Claude `auto` + `--add-dir` | Escribe | **Un programa escribió** | **Leyó y escribió sin preguntar** |
| Codex `read-only` + `on-request` | Falla sin preguntar | Lee; no escribe | Lee; no escribe |
| Codex `workspace-write` + `untrusted` | Pregunta | Lee; no escribe ni con permiso | Lee; no escribe ni con permiso |
| Codex `workspace-write` + `on-request` | Escribe | Lee; no escribe | Lee; no escribe |
| Codex `workspace-write` + `never` | Escribe | Lee; no escribe | Lee; no escribe |

- `writableRoots` se aplica por turno. Al retirar la carpeta, el turno siguiente del mismo hilo ya no pudo escribir en ella.
- Los límites por turno prevalecen sobre la configuración global del usuario (en este equipo, `danger-full-access` + `never` en Codex y `auto` en Claude Code).
- La solo lectura de Claude necesita además una regla `deny` `Edit(//c/ruta/**)` en `--settings`. Cubre sus herramientas y las redirecciones, **no** los programas que lanza, como indica [su documentación](https://code.claude.com/docs/en/permissions).
- El sandbox de Claude Code [no funciona en Windows nativo](https://code.claude.com/docs/en/sandboxing), solo en macOS, Linux y WSL2.
- Codex puede leer todo el disco en cualquier nivel, y `workspace-write` permite escribir también en la carpeta temporal.
- Es una ejecución por caso y el modelo obedecía un guion. Demuestra lo que cada modo **permite**, no con qué frecuencia lo haría un bot.

**Qué consulta Codex con acceso completo.** `scripts/qa/bots-codex-approvals-probe.mjs`, 19/12/2026, Windows 11, codex-cli 0.179.0. Usa el App Server real con un modelo simulado en local: demuestra el comportamiento de la CLI, no el de un modelo. Sandbox `danger-full-access` en todos los casos.

| `approvalPolicy` | Comandos (leer, escribir, borrar, programas) | Cambios de archivos | Herramienta MCP destructiva |
|---|---|---|---|
| `never` | Se ejecutan sin consultar | Se aplican sin consultar | Se ejecuta sin consultar |
| `on-request` | Se ejecutan sin consultar, salvo `rm -f` en bash | Se aplican sin consultar | Consulta |
| `untrusted` | **Consulta todos** | **Consulta todos** | Consulta |

- Con `untrusted`, rechazar impide la acción y aceptar la ejecuta. Por eso es la única que permite a Duovra aplicar su guarda en «Autónomo».
- Cada comando llega envuelto en una shell (`"…\powershell.exe" -NoProfile -Command "…"`, `bash -lc "…"`).
- La consulta de un cambio de archivos no dice cuáles: están en el `item/started` anterior, con el destino en `kind.move_path` si además se mueven.
- Una vez abierta una shell interactiva, lo que se escribe en ella con `write_stdin` **no** se consulta.

**Qué consulta Claude Code.** `scripts/qa/bots-claude-approvals-probe.mjs`, 19/12/2026, Windows 11, Claude Code 2.1.353. Usa la CLI real con la API simulada en local: demuestra el comportamiento de la CLI, no el de un modelo.

| Configuración | Leer en su carpeta | Comandos que la CLI da por seguros (`cat`, `ls`, `node -v`) | Leer fuera, escribir, otros comandos, MCP | Con reglas `allow` del usuario |
|---|---|---|---|---|
| `bypassPermissions` | No consulta | No consulta | No consulta | No consulta |
| `manual` | No consulta | No consulta | Consulta | Casi nada |
| `manual` + hook `PreToolUse` | **Consulta** | **Consulta** | **Consulta** | **Consulta** |

- El hook se registra por el canal de control (`initialize`), como hace el Agent SDK. No toca `~/.claude/settings.json` ni cambia las instrucciones o herramientas que recibe el modelo.
- También pasa por el hook lo que hacen los subagentes. Si Duovra cierra la entrada antes de que acaben, la CLI **rechaza** todo lo que intenten.
- Con la entrada cerrada, la CLI ya esperaba a los procesos en segundo plano antes de salir: mantenerla abierta no alarga el turno.

### 6.2 Niveles (autonomía relajada con red mínima de seguridad)

| Nivel | Claude Code | Codex |
|---|---|---|
| **Preguntar** (`ask`) | `manual` | `workspace-write` + `untrusted` |
| **Su espacio** (`workspace`, predeterminado) | `acceptEdits` + `permissions.allow` de lectura/búsqueda/web y auto-aprobación de comandos seguros habituales | `workspace-write` (`networkAccess: true`) + `on-request` + auto-aprobación de comandos seguros habituales |
| **Autónomo** (`autonomous`) | `manual` + hook `PreToolUse`, con respuesta automática de Duovra y guarda mínima catastrófica | `danger-full-access` + `untrusted`, con respuesta automática de Duovra y guarda mínima catastrófica |

- **Autonomía real en «Autónomo»:** tanto Claude Code como Codex operan con libertad real para resolver tareas de punta a punta (leer/editar archivos en `work/` o en proyectos indicados por el usuario, crear y ejecutar scripts, buscar en web y entregar archivos terminados), sin restricciones artificiales ni bloqueos por comandos cotidianos.
- **La misma guarda silenciosa en los dos.** En «Autónomo», la CLI consulta cada acción (Codex con `untrusted`; Claude Code con el hook) y `State::decide_codex_request` / `decide_claude_tool` contestan al instante, **sin tarjetas**. Aceptan todo lo normal (comandos, scripts, cambios en cualquier carpeta, herramientas MCP) y rechazan:
  - lo catastrófico y las rutas críticas. `bots/shell.rs` saca antes el comando real de cada shell que lo envuelve, también anidada o en `-EncodedCommand`, y en un cambio de archivos de Codex se revisan origen y destino;
  - cualquier comando, si «Ejecutar comandos» está desactivado (en Claude, `Bash`, `PowerShell` y `Monitor`). Los cambios de archivos siguen permitidos;
  - una shell interactiva (`powershell`, `cmd` o `bash` sin comando), porque lo que se escriba después no pasa por Duovra.

  Cada rechazo deja un aviso en el hilo. Solo si Codex no dice qué va a ejecutar o cambiar se pregunta al usuario.
- **Claude Code en «Autónomo», detalles.** Las reglas `deny` de `--settings` siguen como segunda capa. Duovra no cierra la entrada mientras quede un subagente o un proceso en segundo plano (`background_tasks_changed`), y la cierra a los 30 s si la CLI no reanuda el turno. Si una versión de la CLI no admitiera el hook, `manual` seguiría consultando la mayoría de las acciones en vez de ninguna.
- **«Ejecutar comandos» desactivado en «Su espacio» con Codex:** ese turno usa también `untrusted` (`policy::turn_permissions`). Con `on-request`, Codex ejecuta dentro del sandbox sin consultar y el interruptor no tendría efecto. Los cambios dentro de sus carpetas se aceptan solos.
- **Guarda mínima catastrófica (siempre activa en todos los niveles):** Duovra bloquea únicamente acciones catastróficas (borrado masivo de raíz/unidad/sistema/home, borrado de una carpeta que contenga rutas críticas, formateo o borrado de discos con `format`/`diskpart`/`mkfs`/`dd`, borrado de registro crítico) y el acceso a rutas críticas (`~/.ssh`, credenciales del sistema, `~/.gemini`, la sesión de GitHub CLI (`~/.config/gh` y `%APPDATA%\GitHub CLI`), el archivo de credenciales de cada cuenta de Claude Code o Codex, también las adicionales, y la base de datos interna `studio.sqlite3`, sus copias `studio.pre-*.sqlite3.bak` y `backups` de Duovra), con reglas `permissions.deny` en `--settings` de Claude Code y con `decide_claude_tool` / `decide_codex_request` en el supervisor. El detector anti-bucle (`limits::looping`, 3 turnos seguidos repitiendo el mismo fallo) sigue protegiendo frente a atascos.
- **Límites de la guarda.** Es una red frente a errores graves, no un sandbox:
  - revisa el texto del comando, no lo que hace un script o un programa ya permitido, ni rutas construidas con variables o código;
  - en Codex, las reglas `allow` que el usuario ya tenga en su configuración pueden ejecutar comandos sin consultar a Duovra, y en «Autónomo» una carpeta añadida como «solo lectura» es una indicación para el modelo, no un bloqueo;
  - en «Su espacio» con los comandos activados, Codex no consulta lo que ejecuta dentro del sandbox: ahí contiene el sandbox, que no impide leer;
  - en «Preguntar» y «Su espacio», Claude Code no usa el hook: no consulta las lecturas en su carpeta, los comandos que da por seguros ni lo que permitan tus propias reglas `allow`. Ahí quedan las reglas `deny`, que protegen las rutas críticas exactas;
  - la consulta de todas las acciones está medida en Windows, en ambas CLIs. En Linux no se ha probado.
- **«Su espacio» cómodo y fluido:** permite leer, investigar en web, trabajar en `work/` y carpetas añadidas, y ejecutar comandos seguros habituales (`git status/diff/log`, `npm test`, `cargo test/check/build`, `rg`, `ls`, `curl` GET, etc.) sin interrumpir al usuario; pregunta solo al escribir fuera de sus carpetas o lanzar comandos de riesgo real (`git push`, `npm publish`, borrados, scripts arbitrarios). `safe_commands` aprueba solo lo que entiende por completo: `curl`, `sort`, `uniq`, `rg`, `fd`, `find` e `Invoke-WebRequest` tienen una lista cerrada de opciones, `env` solo pasa sin argumentos y cualquier construcción que Bash y PowerShell leerían de forma distinta se consulta.

### 6.3 Línea de aislamiento del selector

Una línea bajo los tres niveles, según el proveedor del modelo principal. Si un respaldo es de otro proveedor, se añade «Con el respaldo de …».

| Nivel | Claude Code | Codex |
|---|---|---|
| Preguntar | Pide permiso para escribir, ejecutar o salir de sus carpetas. | Pide permiso antes de casi todos los comandos. El sandbox bloquea escribir fuera de sus carpetas. |
| Su espacio | Lee, investiga en web, edita en sus carpetas y ejecuta comandos seguros sin interrumpirte; pregunta al escribir fuera o lanzar comandos de riesgo. | Trabaja con fluidez en sus carpetas con acceso web y comandos seguros; el sandbox contiene la escritura dentro de sus carpetas. |
| Autónomo | Trabaja con autonomía real: lee, edita, busca en web y ejecuta comandos sin preguntar. Solo bloquea acciones catastróficas y credenciales críticas. | Trabaja con autonomía real y sin sandbox restrictivo: ejecuta scripts, edita proyectos y consulta recursos sin preguntar. Solo bloquea acciones catastróficas y credenciales críticas. |

### 6.4 Reglas

- Se rechazan como carpetas la raíz de una unidad, la carpeta de usuario completa, los datos de Duovra y los perfiles de las CLIs.
- Un permiso pendiente deja la tarea en `waiting`. No caduca ni se aprueba solo.
- Cambiar a un respaldo nunca sube de nivel.

## 7. Cola, límites y respaldo

**Supervisor.** Un despachador dentro del proceso, activado por eventos y sin sondeo. Un turno por bot y **2 bots a la vez** en total (ajustable de 1 a 4). Los turnos del Chat no cuentan ni esperan.

**Sin límite de turnos.** `max_turns_per_task`, `max_turns_per_day` y `max_task_minutes` valen `0` (sin límite) por defecto y no aparecen en la interfaz; el supervisor los respeta si tienen otro valor. Las bases anteriores se actualizan al abrir (`db::bots::lift_turn_limits`), con todos los bots a `0`. El corte de cuota (`quota_stop_percent`, 85 % por defecto, `0` apagado) se cambia en «Ajustes avanzados».

**Detector de bucles (`limits::looping`).** Si tres turnos seguidos de la misma tarea tropiezan con la misma acción fallida o rechazada y el mismo resultado, o dan la misma respuesta sin hacer nada, la tarea se detiene con un error y «Reintentar». Las duraciones y las horas no cuentan, y un resultado distinto (de tres pruebas rotas a dos) es avanzar.

**Continuar.** Si un bot tiene límites y los agota, la tarea queda en `waiting` con `wait_reason='limit'` y su tarjeta ofrece «Continuar» en un clic, que concede **otro tramo igual**. Cada tramo se guarda en `bot_tasks` (`grants`, `grant_started_at`, `grant_turn`), así que sobrevive a un reinicio y no altera los límites del bot. El límite diario y la cuota siguen mandando. Con Claude Code, agotar los pasos de un turno (`--max-turns`) también es una pausa por límite, no un error; si le ocurre al Líder de un equipo, el encargo queda en pausa hasta que el usuario responda.

Los minutos cuentan tiempo de trabajo, no la espera de un permiso. Si se agotan a mitad de un turno, el turno termina y la tarea se pausa después, para no dejar archivos a medias. Si la CLI no informa de cuota, lo dice y aplica solo los límites propios.

**Detener.** «Detener» cancela la tarea en curso (`cancelled`) y el bot sigue disponible: si tenía algo en cola, empieza después. Está en el compositor y en el menú `...` del bot, solo con un turno activo. «Detener todos» está en el menú `...` de la cabecera, solo si alguno trabaja, y vacía también las colas. Escribir a un bot cuya tarea acabó en error la cierra y empieza con el mensaje nuevo. Al reabrir Duovra no se reanuda nada solo: la tarea a medias queda en `review`.

**Respaldo:**

| Fallo | Qué hace |
|---|---|
| Cuota agotada o modelo no disponible | Pasa al siguiente de `bot_models` según `fallback_mode` |
| Sobrecarga o red | Un reintento a los 30 s. Si se repite, la sobrecarga pasa al respaldo y la red pausa |
| Sesión caducada | Pausa y enlaza a Ajustes |
| Permiso denegado, cancelación u otro error | Se detiene. Nunca cambia de proveedor |

- El cambio automático exige que el turno **no haya tenido efectos** (`had_effects = 0`). Si ya editó o ejecutó algo, pregunta siempre, para no repetir acciones.
- Hoy la cuota se detecta en parte por texto (`429`, `credits`…), con posibles falsos positivos. Solo la señal estructurada del proveedor permite el cambio automático; la detección por texto pregunta.
- El contexto llega al nuevo proveedor por el contexto compartido actual. El hilo muestra «Continúa con Codex · Claude sin cuota hasta las 18:40».
- Cada tarea nueva vuelve a intentar el modelo principal.

## 8. Mascotas

Componente `<Buddy>`: SVG de 64×64 a partir de `{shape, color, detail}`, sin dependencias y ajeno al motor de Aura, Flujo y Nexo.

- **8 formas** (los IDs guardados no cambian): Capucha, Osito, Gatito, Mochi, Búho, Trébol, Duende y Espíritu. Se evitan la gota, la superelipse y el hexágono, que ya identifican a los proveedores.
- **10 colores** en `BUDDY_COLORS` (`src/lib/bots/buddy.ts`), cada uno con luz, base, sombra y tono profundo. La lima queda reservada a Duovra.
- **Detalle, uno o ninguno:** antena, orejitas, brote, halo (`freckles`) o bufanda (`cheeks`). Cada silueta tiene sus propios anclajes; halo y bufanda se dibujan en dos capas, con el personaje en medio. Son 480 combinaciones.
- **Dibujo (1.0.37):** `Buddy.tsx` compone las capas; `buddyBody.tsx`, `buddyFace.tsx` y `buddyDetails.tsx` dibujan cuerpo, cara y accesorios. Volumen con degradados, sin filtros SVG. Hasta 20 px no lleva boca: con los dos ojos formaría tres agujeros oscuros.
- **Estados:** `idle`, `working` (portátil), `waiting` (mano alzada), `walking`, `paused` y `error`, distintos también quietos por postura, mirada y objeto. Se anima un solo grupo (`data-part="rig"`) con `transform`; quieto por debajo de 32 px, con movimiento reducido y con la ventana sin foco. El estado siempre lleva texto; nunca depende del color.

El creador muestra la mascota en grande, tres filas de muestras y «Sorpréndeme».

## 9. Panel Bots

```
┌────┬──────────────────┬──────────────────────────────────┬──────────────────┐
│    │ Equipo        +  │ (◠) Lía · Investigación          │ Lía              │
│ D  │                  │     Trabajando · 2 min  [Detener]│ Perfil           │
│ o  │ TE NECESITAN     ├──────────────────────────────────┤ Memoria      12  │
│ c  │ (▢) Nilo         │            Compara estas 3 libs ▐│ Tareas        2  │
│ k  │   Pide permiso   │                                  │ Archivos         │
│    │ TRABAJANDO       │ (◠) Me pongo. Empiezo por las    │                  │
│    │ (◠) Lía          │     licencias.                   │                  │
│    │   Lee 4 archivos │  ┌ Trabajando ─────────────────┐ │ Hoy              │
│    │ LIBRES           │  │ Lee docs/licencias.md     ▾ │ │ Otras 2 tareas   │
│    │ (△) Tobi         │  └─────────────────────────────┘ │ Claude 62 %      │
│    │   Ayer           │  ┌ Ha aprendido ───────────────┐ │                  │
│    │                  │  │ Prefieres MIT     Deshacer  │ │ Modelo           │
│    │                  │  └─────────────────────────────┘ │ Sonnet 5.5       │
│    │ Detener todos    │ [ Encárgale algo a Lía…      ↑ ] │ ↳ Codex          │
└────┴──────────────────┴──────────────────────────────────┴──────────────────┘
```

| | Chat | Bots |
|---|---|---|
| Columna izquierda | Proyectos y conversaciones | Personas, ordenadas por quién te necesita |
| Unidad | Turno con toda su actividad | Mensaje breve y una tarjeta por tarea |
| Actividad | Visible en la cronología | Una línea viva; el detalle se despliega |
| Compositor | Agente, modelo, esfuerzo, permisos, modo | Texto y adjuntos. Lo demás vive en el inspector |
| Panel derecho | Ninguno | Inspector del bot |

- Graphite Glass, con los tokens, radios y separación actuales. El color del bot solo tiñe su mascota y su burbuja; la lima sigue siendo el acento.
- Permisos, preguntas y errores nunca quedan plegados.
- Inspector plegable: cajón por debajo de 1180 px. Por debajo de 860 px, equipo y conversación se alternan.
- El hilo carga los últimos 50 mensajes y el resto bajo demanda.
- **Creador:** una hoja en un paso, con nombre, mascota, «¿De qué se encarga?» y modelo. Permisos, carpetas, corte de cuota y respaldos van plegados con valores predeterminados.
- Todos los textos en español e inglés, navegación por teclado y lectores de pantalla desde el inicio.

## 10. Orden del Bloque 1

1. ✔ Prueba que fija el comportamiento actual del Chat y comprobación real de `--add-dir` y `writableRoots`.
2. ✔ Esquema, `db/bots.rs`, carpeta y filtros.
3. ✔ Puntos de contacto y eventos separados.
4. ✔ Supervisor, límites, respaldo y protocolo, con proveedores simulados.
5. ✔ Mascotas y creador.
6. ✔ Panel, inspector, traducciones y accesibilidad.
7. Pendiente: validación nativa en la app y prueba real mínima con Luna 6.0 / Alto y Haiku 5.5 / Medio.

Se trabaja en `feat/bots`, con un commit por paso. Sin publicar.

## 11. Bloque 2 · Autonomía local segura

### 11.1 Política de ejecuciones desatendidas y parada global

- Toda rutina programada o vigilada nace **desactivada por defecto** (`enabled = 0`, opt-in explícito por bot y por rutina) y solo se evalúa en local mientras Duovra está abierta.
- Si una rutina venció mientras Duovra estuvo cerrada, se agrupa en **una única ejecución** y su `next_run_at` se recalcula estrictamente en el futuro.
- Toda ejecución programada (`bot_tasks.source = 'schedule:<routine_id>'`) pasa por el mismo supervisor y respeta `maxConcurrent`, `max_turns_per_task`, `max_turns_per_day`, `max_task_minutes` y el corte de cuota (`quota_stop_percent`, 85 % por defecto).
- **Parada global (`bots.globalPaused`):** botón de pausa/reanudación en la cabecera de la barra lateral de Bots (`bots_set_global_pause`). Al activarla, cancela turnos en curso, detiene el despacho de nuevas tareas y congela el evaluador sin modelo hasta que el usuario la reanude.

### 11.2 Evaluador ligero sin modelo (*heartbeat* económico) y rutinas

Tablas añadidas en `src-tauri/src/db/bots.rs` con `CREATE TABLE IF NOT EXISTS` (cero `ALTER` sobre tablas del Chat):

- `bot_routines`: rutinas `daily`, `weekdays`, `interval` (mínimo 15 min, máximo 7 días) y `watch` (disparador barato sin modelo sobre `work/recibidos`/`work/inbox` o una carpeta ya autorizada del bot).
- `bot_routine_proposals`: propuestas generadas desde el chat mediante el campo opcional `propose_routine` en el bloque `duovra-bot`. Nunca se activan solas: requieren confirmación en 1 clic (`bot_routine_proposal_accept`) o descarte (`bot_routine_proposal_dismiss`).
- `bot_capabilities`: interruptores por bot (`files`, `git`, `commands`, `auto_memory`), todos activos por defecto.
- `bot_turn_artifacts`: entregables detectados en `work/` durante cada turno.
- `bot_soul_updates`: registro de cambios automáticos del SOUL por mensaje, para mostrar el chip al pie con acceso directo a la tarjeta `SOUL`.

`src-tauri/src/bots/scheduler.rs` corre cada 30 s dentro del proceso de Duovra con **0 tokens**:
- Para `daily`, `weekdays` e `interval`, comprueba `next_run_at <= now`.
- Para `watch`, compara una huella ligera `(ruta, tamaño, mtime_ms)` sin leer el contenido de los archivos. Si no hay archivos nuevos o modificados (o si solo se borraron archivos), actualiza la huella y no invoca ninguna CLI.
- Solo cuando la comprobación local da positivo y el bot está dentro de concurrencia, límite diario y cuota, encola la tarea en `supervisor::enqueue_scheduled`.

### 11.3 Artefactos previsualizables en el hilo

- Antes de iniciar un turno, `supervisor::turn` toma una instantánea ligera de `work/` (`home::snapshot_work`). Al cerrar el turno, `home::detect_artifacts` registra los archivos creados o modificados (`.md`, `.txt`, `.json`, `.csv`, `.html`, código).
- En el hilo (`WorkCard.tsx`), los artefactos se muestran como tarjetas compactas clicables que abren `ArtifactViewer.tsx` vía `bot_artifact_read` (verificado con `home::verify_work` + `home::file`, tope 512 KB, rechazo de binarios).
- Markdown y CSV se previsualizan con opción de alternar a código; HTML abre por defecto en modo código y ofrece vista previa aislada en `<iframe sandbox="" referrerPolicy="no-referrer">` sin scripts ni acceso a la aplicación; siempre con botones «Copiar» y «Abrir en el sistema».

### 11.4 Capacidades (*skills*) activables por bot

- Cuatro interruptores explícitos (`CapabilitiesField`), los mismos en el bloque **Avanzado** de `BotCreator.tsx` y de la pestaña *Perfil* de `BotInspector.tsx`:
  1. *Archivos de sus carpetas* (`files`): si se desactiva, el perfil restringe el uso de archivos y no se inyectan carpetas adicionales.
  2. *Estado y diffs de Git* (`git`): si se desactiva, el perfil prohíbe inspeccionar estado/diffs de Git.
  3. *Ejecutar comandos* (`commands`): activa por defecto. Si se desactiva, el perfil lo prohíbe y en Claude Code se añaden `Bash`, `PowerShell` y `Monitor` a `permissions.deny` + rechazo inmediato en `decide_claude_tool` (en Codex, con `untrusted` y rechazo en `decide_codex_request`, §6.2). En «Autónomo» permite ejecutar comandos y scripts libremente, manteniendo solo la guarda catastrófica.
  4. *Memoria y SOUL automáticos* (`auto_memory`): si se desactiva, `supervisor::settle_turn` ignora `remember`, `forget` y `soul`.

### 11.5 Notificaciones nativas de escritorio

- Toggle global persistido en `bots.notifications` (activado por defecto) en Ajustes → Bots y en el menú `...` de la cabecera de Bots.
- `notify::notify_bot_native` emite avisos del SO sin filtrar prompts, respuestas ni rutas (respetando el estado de permisos del SO sin fallar en Windows ni en Linux).
- Solo se disparan cuando Duovra está en segundo plano o el usuario no está mirando ese bot, ante tareas largas (≥ 20 s), tareas programadas completadas o esperas de permiso/respuesta/atención.
- Al pulsar la notificación (`notification-open` con `{ botId }`), la app viene al frente, abre la vista `bots` y selecciona ese bot concreto.

## 12. Bloque 3 · Colaboración Multi-Bot

Coordinada **exclusivamente en proceso dentro del supervisor Rust y SQLite de Duovra** (sin servidores MCP, sin servicios externos y reutilizando el bloque interno `duovra-bot`, según la excepción acotada en `AGENTS.md`).

### 12.1 Esquema SQLite (sin `ALTER` destructivos)

Nuevas tablas creadas con `CREATE TABLE IF NOT EXISTS` en `src-tauri/src/db/bots.rs`:

- `bot_delegation_settings`: 5.ª capacidad por bot (`can_delegate`, activa por defecto al crear un bot nuevo) y modo de delegación (`delegation_mode`: `'confirm'` por defecto para pedir confirmación en 1 clic, o `'auto'` para delegación directa, ambos visibles en la ficha del bot).
- `bot_delegations`: registro completo de cada delegación (`from_bot_id`, `to_bot_id`, `parent_task_id`, `child_task_id`, `room_id` opcional, `depth`, `brief`, `attachments_json`, `copied_files_json`, `return_to_me`, `origin_chain_json`, `status`, `result_summary`, `result_artifacts_json`, marcas de tiempo).
- `bot_rooms`, `bot_room_members` (2–5 bots por sala), `bot_room_messages` (`sender_kind`: `'user' | 'bot' | 'system'`) y `bot_room_conversations` (una conversación oculta bajo `bot.project_id` por par `(room_id, bot_id)` para aislar totalmente el historial de sala del chat privado 1-a-1).
- Todas las conversaciones de sala cuelgan del `project_id` oculto de cada bot y quedan excluidas en `hidden_bot_ids`, `chat_listing`, `search_conversations`, `stats_overview`, `insights_usage`, `insights_timeline`, `pending_interactions` y `queue_overview` (**cero fugas al Chat**).

### 12.2 Delegación controlada y traspaso seguro de archivos

- **Directorio compacto de equipo (`protocol.rs` + `bots/mod.rs`):** si `can_delegate` está activo, el perfil del bot incluye solo `nombre` y resumen breve del rol/SOUL de los compañeros disponibles (nunca historiales privados ni recuerdos ajenos).
- **Protocolo `duovra-bot`:** campo opcional `delegate`: `{ target_bot, brief, files?: string[], return_to_me?: boolean }`, validado y saneado contra secretos en `protocol::accept_delegation`. Delegar cierra el turno aunque el modelo marque `continue` o `blocked`: el resultado vuelve como un encargo nuevo. Si las guardas la rechazan o el bot está preguntando al usuario, el `status` conserva su significado.
- **Guardas estrictas en Rust (`supervisor.rs`):**
  - Profundidad máxima `depth <= 2` y bloqueo transitivo de ciclos (`A → B → A`, auto-delegación o rebotes vía `return_to_me`) mediante `origin_chain`.
  - Respeta pausa global (`bots.globalPaused`), límite diario de turnos si lo tiene, concurrencia máxima (`maxConcurrent`), corte del 85 % de cuota y las capacidades/permisos reales del bot receptor (incluyendo la guarda mínima catastrófica).
  - **Paso seguro de archivos (`home::handoff_files`):** cada archivo en `files` se verifica con `home::verify_work` y `symlink_metadata` tramo a tramo (sin symlinks, sin path traversal, tope 10 MB y máximo 10 archivos) y se copia a `bots/<to>/work/recibidos/de-<from_slug>/`. Nunca existe una carpeta compartida global.
  - Al finalizar `child_task`, emite `delegation_started` / `delegation_finished` por `bot-event` y, si `return_to_me` es true, entrega el resumen y artefactos devueltos al bot origen (en chat 1-a-1) o en la propia sala.

### 12.3 Motor de Salas Multi-Bot (`src-tauri/src/bots/rooms.rs`)

- CRUD completo (`bot_room_create`, `bot_room_update`, `bot_room_delete`, `bot_rooms_list`, `bot_room_thread`, `bot_room_send`).
- **Enrutado sin quema de cuota (`rooms::resolve_targets`):**
  - `@NombreBot` (uno o varios, sin distinguir mayúsculas ni tildes): encola en orden secuencial solo los bots mencionados.
  - `@todos`: encola a los miembros de la sala en secuencia ordenada (cada bot ve la respuesta del anterior).
  - Sin mención: responde solo el destinatario elegido en el compositor (`Para: @Bot ▾`), por defecto el último bot que habló o el primero de la sala. Nunca dispara todos los bots a la vez.
- **Aislamiento de contexto (`rooms::build_room_prompt`):** cada bot en sala recibe únicamente la ventana reciente de la sala (16 mensajes) + su propio `SOUL` y `MEMORIA`, sin mezclar su conversación 1-a-1.
- **Preguntas en la sala:** si un bot pregunta o se declara `blocked`, la pregunta se publica en la sala y su turno se cierra (también su delegación, si la tenía). La respuesta le llega como otro mensaje, con la ventana de la sala. En 1-a-1 funciona igual: no hay tarjeta ni estado de espera.
- **Permisos en la sala:** las aprobaciones de un turno de sala se muestran y se responden en ella. `bot_room_thread` devuelve `live[bot].approvals`, y cada cambio emite `roomChanged`. El hilo 1-a-1 solo indica «Pide permiso en una sala». Si la tarea acaba en error, la sala sigue con el siguiente bot; el motivo, «Reintentar» y «Cerrar tarea» están en la sala y también en el hilo 1-a-1 (`TaskPause.tsx`).
- **Cierre de un turno (`supervisor::settle`):** lo aprendido (`remember`, `forget`, `soul`) se guarda aparte: si falla, la tarea se cierra, la respuesta se publica y el flujo avanza igual. `import_memories` admite como origen los mensajes de las salas en las que participa el bot. Si el cierre falla por otra causa, la tarea pasa a `review` y el flujo a `failed`, ambos con el motivo.
- **Fallo de un flujo:** `bot_room_workflow_runs.error` guarda por qué se paró (columna aditiva). También falla, en vez de quedarse en marcha, si el siguiente paso no puede arrancar. «Reintentar» el paso fallido, o el que interrumpió un cierre de Duovra, retoma el flujo (`rooms::reopen_workflow_locked`).
- **Trabajo de cada turno:** `bot_room_thread` devuelve en `turns` las operaciones de los últimos 40 turnos de la sala, sin el texto de la respuesta y con las salidas recortadas a 4.000 caracteres.
- **Preguntas con opciones (`AskUserQuestion`, `requestUserInput`):** en un bot se rechazan con el motivo, para que pregunte en su respuesta.
- **Delegación que acaba en pregunta:** la tarea hija se cierra como `done` con `wait_reason = 'question'`; `askedUser` se deriva de ahí, sin cambio de esquema, y la tarjeta muestra «Preguntó en la sala» o «Hizo una pregunta». En 1-a-1, la siguiente respuesta del usuario retoma el encargo y el resultado vuelve al bot que lo pidió.

### 12.4 Interfaz conversacional y notificaciones

- **Barra lateral (`BotsView.tsx`):** sección compacta **Salas** (visible solo cuando existen salas) con avatares circulares solapados (`<clipPath>` estricto) y una sola acción principal, **Crear** (*Nuevo bot* / *Nuevo equipo*). Lo que afecta a todos los bots (pausar, avisos, detener) está en el `...` de la cabecera, y cada fila tiene el suyo, también con clic derecho (`BotMenus.tsx`): lo habitual arriba y borrar al final, con confirmación.
- **Lo esencial a la vista (`fields.tsx::Advanced`):** alta, edición, fichas y Ajustes → Bots enseñan lo de uso diario; permisos, capacidades, carpetas, respaldos, cuota, dinámica y límites van en bloques plegados cuyo resumen se lee sin abrirlos.
- **Menciones y tarjetas inline (`MentionAutocomplete.tsx`, `DelegationCard.tsx`, `BotThread.tsx`, `WorkCard.tsx`):** autocompletado `@` en 1-a-1 y salas, envío limpio por `@OtroBot` en 1-a-1 y tarjeta discreta de delegación (confirmación en 1 clic o estado compacto `A → B` con resumen plegable, artefactos en `ArtifactViewer` y salto rápido a `Bot B`).
- **Vista de Sala (`BotRoomThread.tsx` y `BotRoomInspector.tsx`):** cabecera flotante centrada con avatares solapados + píldora del nombre que abre la ficha derecha (pestañas Equipo, Ajustes y Archivos, estos agrupados por encargo), mensajes de bots directos sobre el fondo oscuro sin cajas pesadas, la misma tarjeta de permiso del 1-a-1 bajo el avatar y el nombre del bot que la pide, y selector explícito `Para: @Bot ▾` en el compositor.
- **Pasos en la sala (`WorkSteps.tsx`, `RoomConsult.tsx`):** el desglose humano del 1-a-1 (operaciones, subagentes, archivos y detalle técnico) se ve bajo el nombre de cada bot: desplegado mientras trabaja y plegado en su respuesta. Una consulta a otro bot de la sala es un paso más (`RoomConsult`), con lo que está haciendo en vivo, su respuesta y sus archivos; `DelegationCard` queda para la que espera confirmación o sin turno al que unirse.
- **Roles en sala (`bot_room_members.role`) y ayuda autónoma:** cada miembro es `principal` (participa en el flujo y en `@todos`/destinatario por defecto) o `support` (*Apoyo*: no tiene pasos propios; los demás reciben su especialidad en el contexto y le piden ayuda bajo demanda). Dentro de una sala, las consultas entre miembros (`return_to_me`) se lanzan sin pedir aprobación manual, respetando el límite de profundidad configurado y el bloqueo de ciclos; si el consultado pide permiso, la tarjeta aparece visible bajo el turno de quien preguntó.
- **Asistente conversacional de equipos (`src-tauri/src/bots/assistant.rs`, `BotRoomAssistant.tsx`):** conversación guiada sobre un proyecto oculto (`bot_team_drafts`, excluido del Chat vía `hidden_projects`) sin herramientas ni acceso a carpetas, usando el proveedor/modelo predeterminado de Ajustes → Bots. Propone el equipo completo en un bloque `duovra-team` oculto que se muestra como tarjeta resumen (bots nuevos/actualizados/reutilizados, roles, instrucciones, pasos y miembros que salen) y se aplica de forma atómica en un clic (`bot_team_assistant_apply`), tanto al crear una sala nueva como al editar una existente desde «Configurar con asistente».
- **Progreso del flujo (`present.ts::workflowBar`):** una línea sobre el compositor con `Paso X/N · Bot`, lo que está pasando y el único «Detener flujo». Si el flujo falla, dice el motivo hasta que el usuario escribe de nuevo.
- **Sala que espera al usuario (`present.ts::roomNeeds`):** punto ámbar y «{bot} pide permiso» en la lista de Salas y en la cabecera.
- **Notificaciones (`notify.rs`, `events.ts`, `state/bots.ts`):** avisos nativos para permisos y preguntas, confirmaciones de delegación, delegaciones completadas y respuestas en sala cuando el usuario no mira esa sala o la app está en segundo plano; al pulsar abren directamente la sala o el bot correspondiente.

### 12.5 Estadísticas de Bots (1.0.36; vista rediseñada en 1.0.37)

`bots_stats_overview` (`db/stats.rs`) cuenta los turnos de los miembros (`bot_runs`) y los del Líder (mensajes de su conversación oculta en `bot_team_drafts`). `stats_overview` sigue excluyendo ambos: Chat y Bots nunca suman el mismo turno. «Todo» los une en `statsOverview.ts`.

- **Modelo:** el resuelto por el proveedor (`messages.model`), no el alias configurado en el bot.
- **Tokens:** «Entrada» es todo lo que recibió el modelo: nueva + creación de caché + lectura de caché, con la parte de caché indicada al lado; «Total» es entrada + salida (1.0.37; antes solo contaba la nueva, que en Claude Code vale 2–100 por turno). Un turno sin registro se muestra como «—» y se cuenta en «Con datos en X de Y turnos» (detalle flotante de la cifra), nunca como cero.
- **Encargos de equipo:** `bot_room_team_runs`. La tasa de cierre es completados / (completados + detenidos + fallidos); los que siguen en marcha o en pausa no cuentan. Una devolución es una nueva delegación del Líder a un bot que ya había trabajado en ese encargo.
- **Archivos:** entregables distintos por carpeta y ruta; reescribir el mismo archivo no suma otro.
- **Filtros:** proveedor y modelo se aplican a turnos, tareas, archivos y encargos. Un bot no pertenece a un proyecto, así que con filtro de proyecto «Todo» solo cuenta el Chat y lo indica con la insignia «Solo Chat».

Límites de los datos guardados:

- Los tokens (`run_insights`) se borran con su mensaje. Al eliminar una sala quedan los turnos de sus bots («Salas eliminadas»), sin tokens recuperables; los del Líder desaparecen con ella.
- Al eliminar un bot se borran sus turnos.
- El tiempo de los bots descuenta la espera de permisos; el del Chat no la registra aparte y la incluye.
- Los modelos sin tarifa en `pricing.ts` quedan fuera del coste: «—» en su fila, y el detalle del coste los nombra.

### 12.6 Oficina (1.0.38)

Vista inicial de la sección cuando no hay ningún hilo abierto, y entrada fija sobre la lista. Solo frontend: no guarda nada propio ni añade comandos.

- **Plano** (`src/lib/bots/office/plan.ts`): función pura de los bots y las salas que hay. Prueba varias distribuciones y se queda la más recogida; los mismos datos dan siempre el mismo plano. Hay cuatro tipos de estancia, cada una con sus tabiques, su puerta y su suelo: el estudio, una sala por equipo, la Sala de Juegos y la Cafetería. Las dos últimas crecen por tramos hasta que cabe todo el equipo descansando. Cada sala recibe uno de tres caracteres (pantalla, pizarra o mesa de estudio) y un color, sin repetir mientras queden libres.
- **Sitio de cada bot** (`placement.ts`): encargo propio → su escritorio; encargo de equipo en marcha o a la espera → la sala, y quien lleva el turno, junto a la pantalla; sin encargo o en pausa → Sala de Juegos o Cafetería. El Líder no sale de su sala.
- **Descanso** (`placement.ts::seatResting`): reparte a los libres alternando juegos y cafetería; cada uno conserva su sitio y los juegos de dos solo se ocupan en pareja. Es decorativo: no cambia ningún estado, y con la pausa global nadie juega.
- **Rutas** (`placement.ts::route`): cada sitio trae su salida hasta el pasillo por la puerta de su estancia; un paseo une dos salidas y `midway` permite cambiar de rumbo a mitad de camino sin atravesar nada.
- **Encargos de sala** (`useRoomRuns.ts`): el store solo sigue la sala abierta, así que la Oficina lee cada una con `bot_room_thread` al entrar y tras los eventos que la afectan.
- **Profundidad** (`iso.ts`): los muebles se ordenan por oclusión real (no por distancia) y cada bot calcula su capa entre ellos en cada paso.
- **Cámara** (`camera.ts`, `useCamera.ts`): escribe en el DOM sin renderizar React. `--k` (la escala de los rótulos) se pone en cada rótulo y no en el plano: heredada, cada paso de zoom recalculaba los estilos de miles de nodos.
- **Fichas** (`popover.ts::placeCard`): se abren junto al bot dentro del plano, nunca sobre la barra de estado ni el zoom; si no caben, se recortan antes que taparlos. `Popover` las recibe por su prop `place`.
- **Dibujo** (`src/components/bots/office/`): SVG por mueble con caras, aristas y degradados, sin filtros.

QA visual: `node scripts/qa/office-v2.mjs`, con los escenarios `?bots=oficina` (5 bots, 1 sala), `?bots=oficina-grande` (14 y 3) y `?bots=oficina-descanso` (todos libres). Fases, gestos, relevos y objetos: `node scripts/qa/office-life.mjs`, con `?bots=oficina-fases`.

## 13. Decisiones pendientes

1. **Términos de los proveedores.** Verificar de forma periódica las condiciones vigentes de cada proveedor para ejecuciones programadas con suscripción antes de ampliar automatizaciones desatendidas.
