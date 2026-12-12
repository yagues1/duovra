<h1 align="center">Duovra</h1>

<p align="center">
  <strong>Claude Code, OpenAI Codex y Google Antigravity en un mismo banco de trabajo nativo.</strong><br>
  Abre un proyecto y elige quién responde a cada mensaje en la misma conversación.
</p>

<p align="center">
  <a href="https://github.com/yagues1/duovra/releases/latest"><strong>Descargar</strong></a> ·
  <a href="https://duovra.dev/">Web oficial</a> ·
  <a href="../README.md" lang="en">English</a>
</p>

<p align="center">
  <a href="https://github.com/yagues1/duovra/releases/latest"><img src="https://img.shields.io/github/v/release/yagues1/duovra?display_name=tag&amp;label=versi%C3%B3n&amp;color=526829" alt="Última versión"></a>
  <a href="../LICENSE"><img src="https://img.shields.io/github/license/yagues1/duovra?label=licencia&amp;color=526829" alt="Licencia MIT"></a>
  <a href="#descargar-y-empezar"><img src="https://img.shields.io/badge/plataforma-Windows%20%C2%B7%20macOS%20%C2%B7%20Linux-526829" alt="Windows, macOS y Linux"></a>
  <a href="https://github.com/yagues1/duovra/releases"><img src="https://img.shields.io/github/downloads/yagues1/duovra/total?label=descargas&amp;color=526829" alt="Descargas totales de archivos de releases en GitHub"></a>
</p>

<p align="center">
  <a href="screenshots/1.0.10/conversation.webp"><img src="screenshots/1.0.10/duovra-hero.webp" width="1280" height="700" alt="Abre la captura a tamaño completo de Duovra, con Claude Code y Codex en una conversación junto a un diff de Git. Aura y Flujo enmarcan la ventana."></a>
</p>

Duovra es una aplicación de escritorio gratuita y de código abierto (Tauri, Rust y React) para las CLI oficiales de Claude Code, Codex y Antigravity. Elige agente, modelo y esfuerzo en el compositor. Duovra pasa el contexto reciente cuando cambias de agente y guarda tus proyectos, borradores e historial de conversaciones en tu equipo.

## Novedades de 1.0.30

- **Tres agentes, tres sistemas.** Claude Code, OpenAI Codex y Google Antigravity (`agy`) en la misma conversación, en Windows, macOS y Linux.
- **Worktrees listos al crearlos.** Copia los `.env*` o los patrones de `.worktreeinclude`, ejecuta scripts de *setup* y *teardown*, asigna a cada worktree su propio puerto de Live Preview y limpia las ramas ya integradas con *squash* o *rebase*.
- **Revisión completa en el Workbench.** Diff de la rama y de cada commit, comentarios en línea que van al borrador, commit, push y PR desde Cambios, y «Revisar con el otro agente», que prepara la revisión en el borrador sin enviar nada.
- **Contexto preciso.** El medidor sigue las compactaciones reales y avisa al 80 % y al 90 %.
- **Aprobaciones en Google.** Las operaciones que bloquea Antigravity abren la misma tarjeta de permiso que el resto de agentes.
- **Snippets por proyecto** con las variables `{branch}`, `{file}`, `{selection}` y `{clipboard}`.

Detalles en el [registro de cambios](../CHANGELOG.md#1030).

## Agentes en una conversación

Cambia de agente sin salir de la conversación. Sigue las respuestas en streaming y la actividad de herramientas, revisa las aprobaciones en línea, detén una ejecución o pon en cola el siguiente mensaje.

<p><a href="screenshots/1.0.10/conversation.webp"><img src="screenshots/1.0.10/agents.webp" width="760" alt="Mensajes de Claude Code y Codex en una conversación, con un aviso de contexto compartido entre turnos."></a></p>

## Worktrees, Live Preview y Workbench

Mantén conversaciones, archivos, cambios y vistas previas ligados a cada worktree. Abre un servidor de desarrollo local en Live Preview, explora archivos y revisa los cambios de Git en el Workbench.

<p><img src="screenshots/1.0.10/live-preview.webp" width="760" alt="El proyecto de ejemplo Fieldnotes en Live Preview ampliado, con sus controles de navegación e inspección."></p>

Las imágenes muestran Duovra 1.0.10 con un proyecto y una conversación de ejemplo.

## Descargar y empezar

Descarga el paquete de tu sistema desde la [última versión](https://github.com/yagues1/duovra/releases/latest):

- **Windows 11 x64:** instalador por usuario o ZIP portátil. Requiere [WebView2 Evergreen](https://developer.microsoft.com/en-us/microsoft-edge/webview2/). Puede aparecer SmartScreen porque el instalador no tiene firma Authenticode.
- **macOS:** DMG universal (Apple Silicon e Intel). No lleva certificado de Apple: la primera vez, autorízala en Ajustes del Sistema → Privacidad y seguridad.
- **Linux x64:** AppImage (con actualización automática) o `.deb`.

Después instala e inicia sesión en al menos una CLI: `claude auth login` para [Claude Code](https://code.claude.com/docs/en/setup), `codex login` para [Codex](https://developers.openai.com/codex/cli), o ejecuta `agy` una vez para Antigravity. Abre **Ajustes → Agentes y modelos** para comprobar que Duovra las detecta, añade una carpeta como proyecto y pulsa `Ctrl+N` (`⌘N` en macOS). El acceso a modelos y la facturación dependen de tu cuenta de cada proveedor. [Guía de distribución](distribution.md)

## Privacidad y permisos

Duovra guarda los datos del espacio de trabajo en SQLite, en tu equipo. Las estadísticas de uso son voluntarias, totales diarios sin identificadores, y solo se envían si las aceptas. Las CLI se encargan de la autenticación y pueden enviar al proveedor el mensaje, el contexto, los adjuntos o información del proyecto durante un turno. [Política de privacidad](https://duovra.dev/privacidad) · [Especificación de la telemetría](telemetry-analytics.md) · [Reportar un problema de seguridad](../SECURITY.md)

## Apoyar Duovra

Duovra es gratuito y de código abierto. Todas las funciones están disponibles para todo el mundo. Puedes ayudar abriendo un issue, dando una estrella al repositorio o aportando en una de estas plataformas, donde se gestionan los pagos. [Apartado oficial de apoyo](https://duovra.dev/#support)

<p>
  <a href="https://ko-fi.com/duovra"><img src="https://img.shields.io/badge/Ko--fi-Apoyar%20Duovra-526829?logo=ko-fi&amp;logoColor=white" alt="Apoyar Duovra en Ko-fi"></a>
  <a href="https://giveth.io/project/duovra"><img src="https://img.shields.io/badge/Giveth-Donar%20con%20cripto-526829" alt="Apoyar Duovra en Giveth"></a>
</p>

## Compilar y contribuir

Duovra usa Tauri 2, React, TypeScript, Rust y SQLite. [Compilar desde el código fuente](distribution.md#compilar-y-preparar-una-release) · [Arquitectura](architecture.md) · [Integración con agentes](agent-integration.md) · [Contribuir](../CONTRIBUTING.md) · [Registro de cambios](../CHANGELOG.md)

## Licencia

[MIT](../LICENSE). Los componentes de terceros conservan sus propias condiciones. Consulta los [avisos de terceros](../THIRD_PARTY_NOTICES.md).
