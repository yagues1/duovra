# Bots · Arquitectura

Estado: **Bloque 1, Bloque 2 y Bloque 3 implementados en `feat/bots`** (diseño e implementación 100 % propios bajo licencia MIT, cero código de OpenBot y cero regresiones en el Chat). Opción A activa para «Autónomo» en Claude Code (§6).

Un **bot** es un compañero persistente con nombre, encargo, memoria, carpeta y límites propios. El Chat sirve para dirigir un agente turno a turno; a un bot se le encarga un resultado y se le deja trabajar.

## 1. OpenBot: qué se adopta y qué se descarta

Fuentes: README, SECURITY, `docs/messaging.md` y `docs/architecture/agents.md` de [nightly-labs/openbot](https://github.com/nightly-labs/openbot) (este último, solo en parte), la [reseña de Bitdoze](https://www.bitdoze.com/openbot-review/) y los nombres de carpetas de la instalación local (0.83). **No se ha leído su código fuente.**

**Licencia.** OpenBot usa PolyForm Noncommercial 1.0.0, incompatible con distribuir código derivado bajo MIT. Regla para todo el proyecto: no abrir su código, no extraer su paquete instalado y no copiar textos, prompts, iconos ni nombres. Tampoco se usan sus versiones antiguas bajo Apache-2.0 (≤ 0.1.11), para no tener que distinguir procedencias.

| Patrón de OpenBot | Decisión | En Duovra |
|---|---|---|
| Carpeta persistente por bot | **Adoptar** | `bots/<id>/`, siempre como directorio de trabajo |
| Acceso total sin aprobaciones por defecto (`danger-full-access` + `never`) | **Descartar** | Nivel predeterminado «Su espacio». Los bots no pueden elegir `danger-full-access` ni `bypassPermissions` |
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

Todas nuevas, en `db/bots.rs`. Ningún `ALTER` sobre tablas existentes y `user_version` sigue en 2. Antes de crearlas se guarda `studio.pre-bots.sqlite3.bak` con el mecanismo actual de `backup_before_schema_update`.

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
  state TEXT NOT NULL DEFAULT 'active' CHECK(state IN ('active','paused','archived')),
  pause_reason TEXT CHECK(pause_reason IN ('user','limit','quota','auth','error','restart')),
  resume_at INTEGER,                          -- renovación conocida de la cuota
  max_turns_per_task INTEGER NOT NULL DEFAULT 6  CHECK(max_turns_per_task BETWEEN 1 AND 30),
  max_turns_per_day  INTEGER NOT NULL DEFAULT 40 CHECK(max_turns_per_day BETWEEN 1 AND 500),
  max_task_minutes   INTEGER NOT NULL DEFAULT 30 CHECK(max_task_minutes BETWEEN 1 AND 240),
  quota_stop_percent INTEGER NOT NULL DEFAULT 85 CHECK(quota_stop_percent BETWEEN 10 AND 100),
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

**Estado en vivo.** Se deriva, no se guarda: *Trabajando*, *Te necesita*, *En cola*, *En pausa*, *Error* o *Libre*, a partir de la tarea activa, la ejecución y `bots.state`.

### 4.2 Carpeta de cada bot

```
<app_data_dir>/bots/<bot_id>/
├─ work/         directorio de trabajo de la CLI
│  └─ entregas/  resultados para el usuario
└─ inbox/        copias de los adjuntos recibidos
```

- Vive en los datos de la app, con botón «Abrir carpeta». Así cada perfil (QA o producción) queda separado y ningún `CLAUDE.md` de la carpeta de usuario se hereda por ser carpeta superior.
- El perfil y la memoria **no** son archivos. El bot no puede reescribir sus instrucciones ni sus permisos.
- El directorio de trabajo es siempre `work/`. Las carpetas del usuario se añaden aparte (§6).
- Al eliminar un bot, se pregunta si conservar sus archivos y por defecto se conservan. Se valida que la ruta esté dentro de `bots/` y no sea un enlace.
- **Límite conocido:** las copias de seguridad de Duovra son solo SQLite. Restaurar recupera el bot y su memoria, no sus archivos; la interfaz lo avisará.

### 4.3 Memoria y cierre de turno

El bot termina cada respuesta con un bloque que Duovra valida y oculta:

````markdown
```duovra-bot
{ "version": 1, "status": "done", "summary": "Informe en entregas/informe.md",
  "remember": [{ "category": "preference", "content": "Prefiere informes de una página" }], "forget": [] }
```
````

- `status`: `done`, `continue` (necesita otro turno) o `blocked` (pregunta al usuario). Sin bloque, o con uno inválido, la tarea termina como `done` y no continúa sola.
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

### 6.2 Niveles

| Nivel | Claude Code | Codex |
|---|---|---|
| **Preguntar** | `manual` | `workspace-write` + `untrusted` |
| **Su espacio** (predeterminado) | `acceptEdits` | `workspace-write` + `on-request` |
| **Autónomo** | `acceptEdits` + rechazo automático (Opción A) | `workspace-write` + `never` |

Cambio respecto a la propuesta: «Preguntar» en Codex pasa de `read-only` + `on-request`, que no pregunta, a `untrusted`.

**«Autónomo» en Claude Code (Opción A aprobada):** `acceptEdits`, y Duovra rechaza al momento lo que la CLI preguntaría devolviendo una explicación clara de que la ejecución de comandos está deshabilitada en este nivel (para evitar reintentos en bucle). Si choca dos turnos seguidos con rechazos automáticos, la tarea pasa a `waiting` (`question`) para que el usuario indique cómo seguir.

### 6.3 Línea de aislamiento del selector

Una línea bajo los tres niveles, según el proveedor del modelo principal. Si un respaldo es de otro proveedor, se añade «Con el respaldo de …».

| Nivel | Claude Code | Codex |
|---|---|---|
| Preguntar | Pide permiso para escribir, ejecutar o salir de sus carpetas. Sin sandbox del sistema. | Pide permiso antes de casi todos los comandos. El sandbox bloquea escribir fuera de sus carpetas, pero puede leer el resto del equipo. |
| Su espacio | Edita en sus carpetas y pregunta por lo demás. Sin sandbox del sistema. | Ejecuta y edita en sus carpetas, y pregunta para salir. El sandbox bloquea escribir fuera, pero puede leer el resto del equipo. |
| Autónomo | Edita solo en sus carpetas y no ejecuta programas. Para ejecutar comandos, usa «Su espacio» o un bot con Codex. | Trabaja sin preguntar. El sandbox bloquea escribir fuera de sus carpetas, pero puede leer el resto del equipo. |

### 6.4 Reglas

- Se rechazan como carpetas la raíz de una unidad, la carpeta de usuario completa, los datos de Duovra y los perfiles de las CLIs.
- Un permiso pendiente deja la tarea en `waiting`. No caduca ni se aprueba solo.
- Cambiar a un respaldo nunca sube de nivel.

## 7. Cola, límites y respaldo

**Supervisor.** Un despachador dentro del proceso, activado por eventos y sin sondeo. Un turno por bot y **2 bots a la vez** en total (ajustable de 1 a 4). Los turnos del Chat no cuentan ni esperan.

**Antes de cada turno** comprueba, en orden: bot activo, turnos de la tarea, turnos del día, minutos y cuota del proveedor. Si algo falla, pausa con el motivo y el botón que lo resuelve.

**Continuar.** Al agotar turnos o minutos, la tarea queda en `waiting` con `wait_reason='limit'` y su tarjeta ofrece «Continuar» en un clic, que concede **otro tramo igual** (6 turnos y 30 minutos por defecto). Cada tramo se guarda en `bot_tasks` (`grants`, `grant_started_at`, `grant_turn`), así que sobrevive a un reinicio y no altera los límites del bot. El límite diario y la cuota siguen mandando. Los límites se cambian en el inspector y valen desde el turno siguiente.

Los minutos cuentan tiempo de trabajo, no la espera de un permiso. Si se agotan a mitad de un turno, el turno termina y la tarea se pausa después, para no dejar archivos a medias. Si la CLI no informa de cuota, lo dice y aplica solo los límites propios.

**Detener.** «Detener» cancela el turno con el mecanismo actual y pausa el bot. «Detener todos» siempre está en la columna de equipo. Al reabrir Duovra no se reanuda nada solo: la tarea a medias queda en `review`.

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

Función pura `buddy({shape, color, detail}) → SVG`, 64×64, sin dependencias y ajena al motor de Aura, Flujo y Nexo.

- **8 formas:** círculo, cápsula, arco, guijarro, huevo, trébol, triángulo blando y onda. Se evitan la gota, la superelipse y la gema, que ya identifican a los proveedores.
- **10 colores:** hueso `#E9E4D8`, pizarra `#8E9AAF`, rosa `#F0A8C0`, coral `#F07F6A`, mostaza `#D9A93F`, oliva `#9DB35B`, jade `#4FB592`, laguna `#4A9FD8`, índigo `#6F7FF0` y ciruela `#B072D6`. La lima queda reservada a Duovra.
- **Detalle, uno o ninguno:** antena, orejas, mechón, pecas o mejillas.
- Relleno plano, una luz superior suave y dos ojos iguales en todos. Sin boca, ropa ni accesorios. Son 480 combinaciones.
- **Estados:** respira al trabajar, mira al usuario si lo necesita y cierra los ojos en pausa. Solo `transform` y `opacity`, quieto por debajo de 32 px y con movimiento reducido. El estado siempre lleva texto; nunca depende del color.

El creador muestra la mascota en grande, tres filas de muestras y «Sorpréndeme».

## 9. Panel Bots

```
┌────┬──────────────────┬──────────────────────────────────┬──────────────────┐
│    │ Equipo        +  │ (◠) Lía · Investigación          │ Lía              │
│ D  │                  │     Trabajando · 2 min  [Detener]│ Perfil           │
│ o  │ TE NECESITAN     ├──────────────────────────────────┤ Memoria      12  │
│ c  │ (▢) Nilo         │            Compara estas 3 libs ▐│ Tareas        2  │
│ k  │   Pide permiso   │                                  │ Archivos         │
│    │ TRABAJANDO       │ (◠) Me pongo. Empiezo por las    │ Límites          │
│    │ (◠) Lía          │     licencias.                   │                  │
│    │   Lee 4 archivos │  ┌ Trabajando · turno 2 de 6 ──┐ │ Hoy              │
│    │ LIBRES           │  │ Lee docs/licencias.md     ▾ │ │ 9 de 40 turnos   │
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
| Panel derecho | Workbench | Inspector del bot |

- Graphite Glass, con los tokens, radios y separación actuales. El color del bot solo tiñe su mascota y su burbuja; la lima sigue siendo el acento.
- Permisos, preguntas y errores nunca quedan plegados.
- Inspector plegable: cajón por debajo de 1180 px. Por debajo de 860 px, equipo y conversación se alternan.
- El hilo carga los últimos 50 mensajes y el resto bajo demanda.
- **Creador:** una hoja en un paso, con nombre, mascota, «¿De qué se encarga?» y modelo. Permisos, carpetas, límites y respaldos van plegados con valores predeterminados.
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

- Cuatro interruptores explícitos en `BotCreator.tsx` y en la pestaña *Seguridad y permisos* de `BotInspector.tsx`:
  1. *Trabajar con archivos de sus carpetas* (`files`): si se desactiva, el perfil restringe el uso de archivos y no se inyectan carpetas adicionales.
  2. *Consultar estado y diffs de Git* (`git`): si se desactiva, el perfil prohíbe inspeccionar estado/diffs de Git.
  3. *Ejecutar comandos* (`commands`): si se desactiva, el perfil lo prohíbe y en Claude Code se añade `Bash`/`PowerShell` a `permissions.deny` + rechazo inmediato en `State::deny`. La interfaz avisa automáticamente si el nivel «Autónomo» en Claude Code (Opción A) o el sandbox de Codex ya restringen su alcance.
  4. *Actualizar su memoria y SOUL automáticamente* (`auto_memory`): si se desactiva, `supervisor::settle_turn` ignora `remember`, `forget` y `soul`.

### 11.5 Notificaciones nativas de escritorio

- Toggle global persistido en `bots.notifications` (activado por defecto) en la cabecera de la barra lateral de Bots.
- `notify::notify_bot_native` emite avisos del SO sin filtrar prompts, respuestas ni rutas (respetando el estado de permisos del SO sin fallar en Windows, Linux o macOS).
- Solo se disparan cuando Duovra está en segundo plano o el usuario no está mirando ese bot, ante tareas largas (≥ 20 s), tareas programadas completadas o esperas de permiso/respuesta/atención.
- Al pulsar la notificación (`notification-open` con `{ botId }`), la app viene al frente, abre la vista `bots` y selecciona ese bot concreto.

## 12. Bloque 3 · Colaboración Multi-Bot

Coordinada **exclusivamente en proceso dentro del supervisor Rust y SQLite de Duovra** (sin servidores MCP, sin servicios externos y reutilizando el bloque interno `duovra-bot`, según la excepción acotada en `AGENTS.md`).

### 12.1 Esquema SQLite (sin `ALTER` destructivos)

Nuevas tablas creadas con `CREATE TABLE IF NOT EXISTS` en `src-tauri/src/db/bots.rs`:

- `bot_delegation_settings`: 5.ª capacidad por bot (`can_delegate`, desactivada por defecto / opt-in) y modo de delegación (`delegation_mode`: `'confirm'` por defecto para pedir confirmación en 1 clic, o `'auto'` para delegación directa).
- `bot_delegations`: registro completo de cada delegación (`from_bot_id`, `to_bot_id`, `parent_task_id`, `child_task_id`, `room_id` opcional, `depth`, `brief`, `attachments_json`, `copied_files_json`, `return_to_me`, `origin_chain_json`, `status`, `result_summary`, `result_artifacts_json`, marcas de tiempo).
- `bot_rooms`, `bot_room_members` (2–5 bots por sala), `bot_room_messages` (`sender_kind`: `'user' | 'bot' | 'system'`) y `bot_room_conversations` (una conversación oculta bajo `bot.project_id` por par `(room_id, bot_id)` para aislar totalmente el historial de sala del chat privado 1-a-1).
- Todas las conversaciones de sala cuelgan del `project_id` oculto de cada bot y quedan excluidas en `hidden_bot_ids`, `chat_listing`, `search_conversations`, `stats_overview`, `insights_usage`, `insights_timeline`, `pending_interactions` y `queue_overview` (**cero fugas al Chat**).

### 12.2 Delegación controlada y traspaso seguro de archivos

- **Directorio compacto de equipo (`protocol.rs` + `bots/mod.rs`):** si `can_delegate` está activo, el perfil del bot incluye solo `nombre` y resumen breve del rol/SOUL de los compañeros disponibles (nunca historiales privados ni recuerdos ajenos).
- **Protocolo `duovra-bot`:** campo opcional `delegate`: `{ target_bot, brief, files?: string[], return_to_me?: boolean }`, validado y saneado contra secretos en `protocol::accept_delegation`. Delegar cierra el turno aunque el modelo marque `continue` o `blocked`: el resultado vuelve como un encargo nuevo. Si las guardas la rechazan o el bot está preguntando al usuario, el `status` conserva su significado.
- **Guardas estrictas en Rust (`supervisor.rs`):**
  - Profundidad máxima `depth <= 2` y bloqueo transitivo de ciclos (`A → B → A`, auto-delegación o rebotes vía `return_to_me`) mediante `origin_chain`.
  - Respeta pausa global (`bots.globalPaused`), estado del bot receptor, límite diario de turnos, concurrencia máxima (`maxConcurrent`), corte del 85 % de cuota y las capacidades/permisos reales del bot receptor (incluida Opción A en Claude Code y sandbox en Codex).
  - **Paso seguro de archivos (`home::handoff_files`):** cada archivo en `files` se verifica con `home::verify_work` y `symlink_metadata` tramo a tramo (sin symlinks, sin path traversal, tope 10 MB y máximo 10 archivos) y se copia a `bots/<to>/work/recibidos/de-<from_slug>/`. Nunca existe una carpeta compartida global.
  - Al finalizar `child_task`, emite `delegation_started` / `delegation_finished` por `bot-event` y, si `return_to_me` es true, entrega el resumen y artefactos devueltos al bot origen (en chat 1-a-1) o en la propia sala.

### 12.3 Motor de Salas Multi-Bot (`src-tauri/src/bots/rooms.rs`)

- CRUD completo (`bot_room_create`, `bot_room_update`, `bot_room_delete`, `bot_rooms_list`, `bot_room_thread`, `bot_room_send`).
- **Enrutado sin quema de cuota (`rooms::resolve_targets`):**
  - `@NombreBot` (uno o varios, sin distinguir mayúsculas ni tildes): encola en orden secuencial solo los bots mencionados.
  - `@todos`: encola los miembros activos de la sala en secuencia ordenada (cada bot ve la respuesta del anterior).
  - Sin mención: responde solo el destinatario elegido en el compositor (`Para: @Bot ▾`), por defecto el último bot que habló o el primero de la sala. Nunca dispara todos los bots a la vez.
- **Aislamiento de contexto (`rooms::build_room_prompt`):** cada bot en sala recibe únicamente la ventana reciente de la sala (16 mensajes) + su propio `SOUL` y `MEMORIA`, sin mezclar su conversación 1-a-1.
- **Preguntas en la sala:** si un bot pregunta o se declara `blocked`, la pregunta se publica en la sala y su turno se cierra (también su delegación, si la tenía). La respuesta le llega como otro mensaje, con la ventana de la sala. Solo en 1-a-1 la tarea queda en «Espera tu respuesta».
- **Permisos en la sala:** las aprobaciones y las preguntas nativas del agente durante un turno de sala se muestran y se responden en ella. `bot_room_thread` devuelve `live[bot].approvals` e `interactions[bot]`, y cada cambio emite `roomChanged`. El hilo 1-a-1 solo indica «Pide permiso en una sala». Excepción: tras dos turnos con rechazos automáticos, la tarea queda en espera con `error` y se atiende en el hilo del bot.
- **Delegación que acaba en pregunta:** la tarea hija se cierra como `done` con `wait_reason = 'question'`; `askedUser` se deriva de ahí, sin cambio de esquema, y la tarjeta muestra «Preguntó en la sala».

### 12.4 Interfaz conversacional y notificaciones

- **Barra lateral (`BotsView.tsx`):** sección compacta **Salas** (visible solo cuando existen salas) con avatares circulares solapados (`<clipPath>` estricto), botón `+` con menú *Nuevo bot* / *Nueva sala* y modal `BotRoomCreator.tsx` sin scroll.
- **Menciones y tarjetas inline (`MentionAutocomplete.tsx`, `DelegationCard.tsx`, `BotThread.tsx`, `WorkCard.tsx`):** autocompletado `@` en 1-a-1 y salas, envío limpio por `@OtroBot` en 1-a-1 y tarjeta discreta de delegación (confirmación en 1 clic o estado compacto `A → B` con resumen plegable, artefactos en `ArtifactViewer` y salto rápido a `Bot B`).
- **Vista de Sala (`BotRoomThread.tsx` y `BotRoomInspector.tsx`):** cabecera flotante centrada con avatares solapados + píldora del nombre que abre la ficha derecha (miembros, relevos y archivos compartidos), mensajes de bots directos sobre el fondo oscuro sin cajas pesadas, la misma tarjeta de permiso del 1-a-1 bajo el avatar y el nombre del bot que la pide, y selector explícito `Para: @Bot ▾` en el compositor.
- **Sala que espera al usuario (`present.ts::roomNeeds`):** punto ámbar y «{bot} pide permiso» o «{bot} espera tu respuesta» en la lista de Salas y en la cabecera.
- **Notificaciones (`notify.rs`, `events.ts`, `state/bots.ts`):** avisos nativos para permisos y preguntas, confirmaciones de delegación, delegaciones completadas y respuestas en sala cuando el usuario no mira esa sala o la app está en segundo plano; al pulsar abren directamente la sala o el bot correspondiente.

## 13. Decisiones pendientes

1. **Términos de los proveedores.** Verificar de forma periódica las condiciones vigentes de cada proveedor para ejecuciones programadas con suscripción antes de ampliar automatizaciones desatendidas.
