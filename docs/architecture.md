# Arquitectura

Aplicación de escritorio local para Windows: **Tauri 2** (backend Rust) + **React 19 / TypeScript** (WebView2). No hay servidor remoto ni servicio de coordinación entre agentes: el usuario elige qué agente responde cada mensaje o activa Duo Mode (1.0.13), que encadena Claude Code y Codex dentro de la propia aplicación.

```
┌──────────────────────────── Interfaz (src/) ─────────────────────────────┐
│ components/shell      Barra superior, controles de ventana, fondo        │
│ components/sidebar    Árbol de proyectos y conversaciones                │
│ components/chat       Mensajes, cronología, aprobaciones, Markdown       │
│ components/composer   Cuadro de escritura, agente/modelo/razonamiento    │
│ components/panel      Panel de consulta (archivo, diff, terminal)        │
│ components/projects   Gestión de proyectos                               │
│ components/settings   Ajustes                                            │
│ state/store.ts        Estado (Zustand) y manejo de eventos de ejecución  │
│ lib/                  IPC tipado, eventos, diff, formato, resaltado      │
│ styles/               Tokens, capas CSS, componentes                     │
└───────────────▲──────────────────────────────────┬───────────────────────┘
        evento `run-event`                  comandos `invoke`
┌───────────────┴──────────── Backend (src-tauri/src/) ────────────────────┐
│ commands.rs     API expuesta a la interfaz                               │
│ db.rs           SQLite (rusqlite, bundled): proyectos, conversaciones,   │
│                 mensajes, sesiones de proveedor, ajustes, cuentas, uso   │
│ agents/mod.rs   Capa común: ejecuciones, cronología normalizada,         │
│                 permisos, cancelación, persistencia                      │
│ agents/context.rs  Contexto compartido entre agentes                     │
│ agents/codex.rs    Adaptador Codex App Server (JSON-RPC por stdio)       │
│ agents/claude.rs   Adaptador Claude Code (`claude -p`, stream-json)      │
│ duo/            Duo Mode (1.0.13): estados, contratos, transferencias,   │
│                 evidencias y coordinador; tablas en db/duo.rs            │
│ detect.rs       Detección de las CLIs instaladas                         │
└──────────────────────────────────────────────────────────────────────────┘
```

## Flujo de un mensaje

1. `send_message` valida que no haya otra ejecución en la conversación, guarda el mensaje del usuario (con agente, modelo y esfuerzo) y un mensaje de asistente en estado `running`.
2. Se calcula el contexto compartido (ver abajo) y se lanza el adaptador del proveedor.
3. El adaptador traduce el protocolo del proveedor a elementos normalizados (`text`, `reasoning`, `command`, `file_change`, `tool`, `web_search`, `plan`, `notice`, `diff`) y emite `run-event` (`item`, `delta`, `output`, `approval`, `usage`, `session`, `finished`).
4. La interfaz agrupa los deltas por fotograma (`lib/events.ts`) para no renderizar por token.
5. Al terminar, el backend guarda el contenido, la cronología, el estado, el consumo y la referencia de sesión del proveedor. El progreso se guarda cada 1,5 s durante la ejecución.
6. Si la aplicación se cierra con una ejecución activa, al abrirla se marca como interrumpida (el proceso del agente terminó con ella). La sesión del proveedor se conserva y el siguiente mensaje la reanuda.

## Duo Mode (1.0.13)

Una ejecución Duo encadena turnos ordinarios en la misma conversación: Claude Code planifica (solo lectura), Codex construye, Duovra valida con Git y los comandos observados, Claude revisa y Codex corrige. El estado vive en SQLite (`duo_runs`, `duo_phases`) con compare-and-set y una tabla de transiciones; `persist_finished` avisa al coordinador cuando una fase termina y este decide el siguiente paso o espera al usuario. No hay servicios ni procesos adicionales. Detalle completo: [duo-mode-1.0.13.md](duo-mode-1.0.13.md).

## Contexto compartido entre agentes

Cada proveedor mantiene su propia sesión interna (hilo de Codex, sesión de Claude Code); la aplicación no afirma que sean equivalentes. Por conversación y agente se guarda `provider_sessions(session_id, last_seq)`:

- Si el agente elegido ya tiene sesión, solo recibe los intercambios posteriores a `last_seq` (los que gestionó el otro agente).
- Si no tiene sesión (o no se puede reanudar), recibe el historial previo.
- El bloque se envía una sola vez, en `<conversation_context>`, empezando por lo más reciente y con un presupuesto de ~36 000 caracteres; cada mensaje se recorta por el centro. Indica qué agente y modelo produjo cada respuesta, y resume archivos cambiados y comandos.
- El mensaje del usuario guarda una nota (`contextNote`) que la interfaz muestra: «Contexto compartido: N mensajes de Codex».

Pruebas: `agents::context::tests` (Rust).

## Permisos

- **Codex**: las peticiones del servidor `item/commandExecution/requestApproval`, `item/fileChange/requestApproval` e `item/permissions/requestApproval` se muestran como tarjetas y se responden con `accept`, `acceptForSession` o `decline`. La política de aprobación y el sandbox se configuran en Ajustes → Agentes y se aplican también a hilos ya cargados.
- **Claude Code**: con `--permission-prompts host`, la CLI envía `control_request` `can_use_tool`; se responde `allow`/`deny` (y `updatedPermissions` con las sugerencias de la CLI para «Permitir en esta sesión»). El modo (`manual`, `acceptEdits`, `plan`…) se elige en Ajustes.
- Al cancelar, las solicitudes pendientes se rechazan para que el agente no quede esperando.

## Interfaz de Duovra

La barra lateral, la conversación y el compositor consumen los mismos contratos de datos y comandos Tauri. Los diffs y las salidas se ven dentro de cada paso del chat, y las rutas citadas se abren en la aplicación predeterminada del sistema. El estado visual deriva del turno junto con las autorizaciones que expone cada proveedor.

El campo de luz es una capa decorativa de Canvas 2D. Un worker ejecuta FieldEngine sobre OffscreenCanvas y queda en reposo entre reacciones. Hay fallback al hilo principal y a fondo sólido. El zoom real de WebView2 se conserva, la vista de código mantiene sus bloques de 200 líneas y los estilos se organizan por área sobre los tokens de Duovra. Véase [sistema visual](design-system.md).

## Compilación en este equipo

Rust usa el toolchain `x86_64-pc-windows-gnu` (sin MSVC Build Tools). El MinGW del PATH (`C:\mingw64`, hilos MCF) no enlaza con la biblioteca estándar de Rust, así que `scripts/tauri.mjs` y `scripts/cargo-env.sh` fuerzan el enlazador autocontenido de rustup. Con un toolchain MSVC no cambian nada. El crate se compila solo como `rlib` (la variante `cdylib`, para móvil, supera el límite de exportaciones de `ld`). El manifiesto de Windows (Common Controls v6) se incrusta con `embed-resource` en todos los binarios, incluidos los de prueba. `build.rs` declara `icons/icon.ico` como dependencia: tauri-build no recompilaba el recurso cuando solo cambiaba el icono.
