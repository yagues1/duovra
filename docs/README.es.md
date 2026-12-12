<p align="center">
  <img src="../assets/brand/app-icon-1024.png" width="96" height="96" alt="Logotipo de Duovra">
</p>

<h1 align="center">Duovra</h1>

<p align="center">
  Un banco de trabajo nativo y ligero para usar Claude Code, OpenAI Codex y Google Antigravity en paralelo.
</p>

<p align="center">
  <a href="https://github.com/yagues1/duovra/releases/latest"><img src="https://img.shields.io/github/v/release/yagues1/duovra?label=versi%C3%B3n&amp;color=526829" alt="Versión en GitHub"></a>
  <a href="../LICENSE"><img src="https://img.shields.io/badge/licencia-MIT-526829" alt="Licencia: MIT"></a>
  <a href="#instalación"><img src="https://img.shields.io/badge/plataformas-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-526829" alt="Plataformas: Windows · macOS · Linux"></a>
  <a href="https://duovra.dev"><img src="https://img.shields.io/badge/web-duovra.dev-526829" alt="Web: duovra.dev"></a>
</p>

<p align="center">
  <a href="../README.md" lang="en">English</a> · <strong>Español</strong>
</p>

## Visión general

Duovra es una aplicación de escritorio nativa hecha con Tauri, Rust y React: arranca rápido y consume poco. Trabaja con las CLI oficiales que ya tienes instaladas y con sesión iniciada, con tus suscripciones de siempre, sin cuenta de Duovra ni servicios en la nube. Te da un sitio enfocado para trabajar con varios agentes sin convertirse en un IDE completo.

<p align="center">
  <img src="screenshots/1.0.10/duovra-hero.webp" width="1280" alt="Ventana principal de Duovra con una conversación entre Claude Code y Codex junto a un diff de Git.">
</p>

## Funciones

### Varios agentes a la vez

- Ejecuta Claude Code, OpenAI Codex y Google Antigravity (`agy`) en paralelo y cambia de agente dentro de la misma conversación.
- Aprueba comandos, cambios de archivos y otros permisos desde una tarjeta única, sea cual sea el agente.
- Controla el uso de contexto de cada conversación, con avisos al 80 % y al 90 %.
- Pide al otro agente que revise una rama: Duovra prepara la revisión en tu borrador y nunca la envía por su cuenta.

### Worktrees de Git aislados

- Dale a cada rama su propio worktree, con sus conversaciones, archivos, cambios y vistas previas.
- Copia los archivos `.env*`, o los patrones de `.worktreeinclude`, al crear un worktree.
- Ejecuta comandos de *setup* y *teardown* por proyecto.
- Cada worktree tiene su propio puerto de Live Preview, así que varios servidores de desarrollo pueden funcionar a la vez.
- Limpia los worktrees cuyas ramas ya están integradas, también con *squash* o *rebase*.

### Workbench y revisión de diffs

- Revisa los cambios locales, el diff completo de la rama frente a su base o cada commit por separado.
- Haz clic en una línea del diff, o Mayús + clic en un rango, para añadir un comentario al borrador del compositor.
- Haz commit, push y abre un pull request desde la vista Cambios.

### Compositor y flujo de trabajo

- Pon mensajes en cola mientras el agente trabaja y edítalos antes de que se ejecuten.
- Los pegados largos (32 KiB o más) se adjuntan como un archivo `.txt` en lugar de llenar el mensaje.
- Snippets por proyecto con las variables `{branch}`, `{file}`, `{selection}` y `{clipboard}`.

## Instalación

Descarga Duovra desde [duovra.dev](https://duovra.dev/) o desde la [última versión en GitHub](https://github.com/yagues1/duovra/releases/latest):

| Sistema | Paquete |
| --- | --- |
| Windows 11 x64 | Instalador `.exe` o `.zip` portátil (requiere [WebView2](https://developer.microsoft.com/es-es/microsoft-edge/webview2/)) |
| macOS | `.dmg` universal (Apple Silicon e Intel) |
| Linux x64 | `.AppImage` o `.deb` |

Las actualizaciones van firmadas y se instalan desde la app. En Linux, la actualización automática funciona con la AppImage; para actualizar el `.deb`, instala el paquete nuevo. El instalador de Windows no tiene firma Authenticode y la app de macOS no lleva certificado de Apple, así que SmartScreen o Gatekeeper pueden pedirte confirmación la primera vez.

### CLI compatibles

Duovra usa las CLI oficiales y sus sesiones locales. Instala al menos una:

| Agente | Binario | Inicio de sesión |
| --- | --- | --- |
| [Claude Code](https://code.claude.com/docs/en/setup) | `claude` | `claude auth login` |
| [OpenAI Codex](https://developers.openai.com/codex/cli) | `codex` | `codex login` |
| Google Antigravity | `agy` | Ejecuta `agy` una vez en una terminal e inicia sesión con Google |

Abre **Ajustes → Agentes y modelos** para comprobar que Duovra las detecta. El acceso a modelos y la facturación dependen de tu cuenta en cada proveedor.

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
