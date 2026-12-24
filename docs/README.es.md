<p align="center">
  <img src="../assets/brand/app-icon-1024.png" width="96" height="96" alt="Logotipo de Duovra">
</p>

<h1 align="center">Duovra</h1>

<p align="center">
  Una aplicación de escritorio nativa y ligera para usar Claude Code, OpenAI Codex y Google Antigravity en paralelo.
</p>

<p align="center">
  <a href="https://github.com/yagues1/duovra/releases/latest"><img src="https://img.shields.io/github/v/release/yagues1/duovra?label=versi%C3%B3n&amp;color=526829" alt="Versión en GitHub"></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/licencia-MIT-526829" alt="Licencia: MIT"></a>
  <a href="#instalación"><img src="https://img.shields.io/badge/plataformas-Windows%20%C2%B7%20Linux-526829" alt="Plataformas: Windows · Linux"></a>
  <a href="https://duovra.dev"><img src="https://img.shields.io/badge/web-duovra.dev-526829" alt="Web: duovra.dev"></a>
</p>

<p align="center">
  <a href="../README.md" lang="en">English</a> · <strong>Español</strong>
</p>

## Visión general

Duovra es una aplicación de escritorio nativa para Windows y Linux hecha con Tauri, Rust y React: arranca rápido y consume poco. Trabaja con las CLI oficiales que ya tienes instaladas y con sesión iniciada, con tus suscripciones de siempre, sin cuenta de Duovra ni servicios en la nube. Te da un sitio enfocado para trabajar con varios agentes sin convertirse en un IDE completo.

<p align="center">
  <img src="screenshots/1.0.39/chat-es.webp" width="1280" alt="Chat de Duovra con una respuesta de Claude Code, sus pasos plegados en cápsulas y el compositor debajo. Datos de ejemplo.">
</p>

## Funciones

### Varios agentes a la vez

- Ejecuta Claude Code, OpenAI Codex y Google Antigravity (`agy`) en paralelo y cambia de agente dentro de la misma conversación.
- Aprueba comandos, cambios de archivos y otros permisos desde una tarjeta única, sea cual sea el agente.
- Controla el uso de contexto de cada conversación, con avisos al 80 % y al 90 %.
- Pide al otro agente que revise una rama: Duovra prepara la revisión en tu borrador y nunca la envía por su cuenta.

### Un chat centrado en leer

- Lee las respuestas en una sola columna. Los comandos, las ediciones y el razonamiento se pliegan en una cápsula por bloque, con el diff y la salida dentro de cada paso.
- Los errores y los rechazos se quedan dentro de la cápsula; solo un permiso pendiente se despliega solo.
- Abre los archivos citados en el chat con la aplicación predeterminada del sistema y mira las imágenes adjuntas en un visor con zoom.

### Bots, Salas y Oficina

- Crea bots con sus propias instrucciones, memoria, carpeta y rutinas, y reúnelos en salas con un líder.
- Mira a todo el equipo en la Oficina, un plano 2.5D que crece con él: escritorios, una sala por equipo, Sala de Juegos y Cafetería.
- Abre un chat, detén una tarea o responde a un permiso desde el propio bot en la Oficina.

<p align="center">
  <img src="screenshots/1.0.39/office-es.webp" width="1280" alt="Oficina de Duovra con bots en sus escritorios, en las salas de equipo, en la Sala de Juegos y en la Cafetería. Datos de ejemplo.">
</p>

### Worktrees de Git aislados

- Dale a cada rama su propio worktree, con sus conversaciones, archivos y cambios.
- Copia los archivos `.env*`, o los patrones de `.worktreeinclude`, al crear un worktree.
- Ejecuta comandos de *setup* y *teardown* por proyecto.
- Cada worktree tiene su propio puerto de desarrollo, que reciben sus comandos de *setup* y *teardown*.
- Limpia los worktrees cuyas ramas ya están integradas, también con *squash* o *rebase*.

### Compositor y flujo de trabajo

- Pon mensajes en cola mientras el agente trabaja y edítalos antes de que se ejecuten.
- Los pegados largos (32 KiB o más) se adjuntan como un archivo `.txt` en lugar de llenar el mensaje.
- Snippets por proyecto con las variables `{branch}`, `{file}`, `{selection}` y `{clipboard}`.

### Ajustes y Estadísticas

- Encuentra cualquier ajuste con `Ctrl+F` y salta directamente a su fila.
- Consulta los tokens, la caché y el coste estimado por proveedor, modelo y proyecto.

## Instalación

Descarga Duovra desde [duovra.dev](https://duovra.dev/) o desde la [última versión en GitHub](https://github.com/yagues1/duovra/releases/latest):

| Sistema | Paquete |
| --- | --- |
| Windows 11 x64 | Instalador `.exe` o `.zip` portátil (requiere [WebView2](https://developer.microsoft.com/es-es/microsoft-edge/webview2/)) |
| Linux x64 | `.AppImage` o `.deb` |

Las actualizaciones van firmadas y se instalan desde la app. En Linux, la actualización automática funciona con la AppImage; para actualizar el `.deb`, instala el paquete nuevo. El instalador de Windows no tiene firma Authenticode, así que SmartScreen puede pedirte confirmación la primera vez.

Duovra es compatible solo con Windows y Linux. La 1.0.37 fue la última versión publicada para macOS y ya no recibe actualizaciones.

### CLI compatibles

Duovra usa las CLI oficiales y sus sesiones locales. Instala al menos una:

| Agente | Binario | Inicio de sesión |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/setup) | `claude` | `claude auth login` |
| [OpenAI Codex](https://developers.openai.com/codex/cli) | `codex` | `codex login` |
| Google Antigravity | `agy` | Ejecuta `agy` una vez en una terminal e inicia sesión con Google |

Abre **Ajustes → Proveedores** para comprobar que Duovra las detecta. El acceso a modelos y la facturación dependen de tu cuenta en cada proveedor.

## Compilar desde el código fuente

Requisitos: Node.js 22 con npm, Git, Rust estable y los [requisitos de Tauri](https://v2.tauri.app/start/prerequisites/) para tu sistema (en Windows, Microsoft C++ Build Tools y WebView2).

```sh
git clone https://github.com/yagues1/duovra.git
cd duovra
npm install
npm run tauri dev
npm run tauri build
```

La compilación firma los paquetes de actualización. Sin tu propia `TAURI_SIGNING_PRIVATE_KEY`, usa `npm run tauri build -- --no-sign`. Consulta [CONTRIBUTING.md](../CONTRIBUTING.md) para las comprobaciones y convenciones.

## Tecnología y privacidad

- **Escritorio:** Tauri 2 y Rust.
- **Interfaz:** React y TypeScript.
- **Datos:** SQLite local en modo WAL. Proyectos, borradores y conversaciones se quedan en tu equipo.
- **Telemetría:** opcional y desactivada por defecto. Solo se envían totales diarios sin identificadores si los aceptas.

Las CLI de los agentes gestionan su propio inicio de sesión y envían a su proveedor el mensaje y el contexto durante un turno.

[Registro de cambios](../CHANGELOG.md) · [Política de privacidad](https://duovra.dev/privacidad) · [Seguridad](../SECURITY.md) · [Licencia MIT](../LICENSE)
