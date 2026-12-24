# Política de privacidad / Privacy policy — Duovra

**Versión 2.4, para las versiones de Duovra posteriores a la 1.0.32.** Cubre la aplicación de escritorio Duovra (estadísticas de uso, reportes de errores y actualizaciones) y la web oficial `duovra.dev`. Este documento describe el tratamiento implementado; no constituye una certificación de cumplimiento jurídico.

Publicada en la web oficial: [español](https://duovra.dev/privacidad) · [English](https://duovra.dev/en/privacy). / *Published on the official website in Spanish and English.*

*Fecha de entrada en vigor: la de publicación de la primera versión posterior a la 1.0.32. Donde el tratamiento de la 1.0.32 y anteriores es distinto, se indica. / Effective from the release of the first version after 1.0.32. Where 1.0.32 and earlier behave differently, this is stated.*

## Español

### 1. Responsable

- Responsable del tratamiento: **Javier Yagües**, desarrollador del proyecto Duovra (España).
- Correo de contacto y privacidad: **duovra.dev@gmail.com**.
- Delegado de protección de datos: no designado (no es obligatorio para este tratamiento).

Duovra es una aplicación de escritorio de código abierto (licencia MIT, `github.com/yagues1/duovra`), gratuita y sin publicidad.

### 2. Qué se queda en tu equipo

Tus proyectos, conversaciones, borradores, ajustes, copias de seguridad y cuentas registradas se guardan **solo en tu equipo**; Duovra no los envía a ningún servidor propio. Lo que envías a un agente (tus mensajes, los archivos adjuntos y el contenido del proyecto que el agente lea para responder) llega a su proveedor a través de la herramienta que tú instalas y configuras, con tu propia cuenta: **Anthropic** con Claude Code, **OpenAI** con Codex y **Google** con Antigravity CLI (`agy`). Cada proveedor trata esos datos según sus propias condiciones y su política de privacidad, que también determinan cuánto tiempo los conserva y si los usa para mejorar sus servicios; revisa las de tu cuenta. Si cambias de agente en una conversación o le pasas una tarea, el nuevo proveedor recibe también el contexto necesario para continuarla. Esta política no cubre esos servicios.

Duovra solo se comunica con servicios propios o de terceros en los tres casos siguientes.

### 3. Estadísticas de uso (Analytics)

**Finalidad.** Conocer de forma agregada cómo se usa Duovra y cómo se comporta para mejorar la estabilidad, optimizar la aplicación y desarrollar nuevas funcionalidades. Sin publicidad, venta de datos, perfiles, decisiones automatizadas ni seguimiento entre aplicaciones, y sin cruzar los datos con otros tratamientos.

**Base jurídica: tu consentimiento** (art. 6.1.a RGPD y art. 22.2 LSSI). La primera vez que abres Duovra, un aviso te pregunta una sola vez si quieres compartir estadísticas. «Compartir estadísticas» y «Continuar sin estadísticas» son igual de sencillos; ninguna opción está preseleccionada y **rechazar no limita ninguna función**. No se recoge ni se envía nada antes de que aceptes. Puedes retirar el consentimiento en cualquier momento en Ajustes → Privacidad y datos → Privacidad y estadísticas (hasta la 1.0.37, Privacidad, datos y sistema → Estadísticas de uso), con efecto inmediato y borrado de lo pendiente en tu equipo.

**Qué se recopila** (solo si aceptas): aperturas, perfiles que aportan por primera vez, instalaciones activas por día y por mes, mensajes enviados (sin contenido), duración de las sesiones (intervalos), tiempo de arranque (intervalos), familias de modelos, funciones utilizadas, idioma de la interfaz, memoria RAM y uso de CPU (intervalos), cierres inesperados, códigos de errores internos y operaciones fallidas. Cada envío indica también la versión de Duovra.

Las versiones posteriores a la 1.0.32 añaden, con el mismo consentimiento y también como contadores:

- **Activación:** si el perfil ha alcanzado cinco hitos (abrir la app, detectar una CLI, abrir un proyecto, enviar el primer turno y completarlo), una sola vez cada uno.
- **Antigüedad por tramos:** día 0, 1–3, 4–7, 8–30 o más de 30 días. Se calcula en tu equipo; la fecha de primer uso **no se envía nunca**.
- **Turnos por proveedor:** completados, fallidos o cancelados con Claude, Codex o Google, y su duración (intervalos).
- **Agentes disponibles:** qué combinación de las tres CLIs está instalada y si usas uno o varios proveedores en un mismo día.
- **Más funciones:** traspaso entre agentes, mensajes de dirección, edición de la cola, worktrees y actualización de CLIs.
- **Códigos de error de una lista cerrada** (por ejemplo, «CLI no encontrada» o «tiempo de espera agotado»), sin mensajes ni trazas.
- **Actualizador:** actualización disponible, instalada o fallida.
- **Plataforma y canal:** el sistema y el tipo de paquete (por ejemplo, `win-x64` o `linux-deb`) y si es una versión publicada o de desarrollo.

El panel muestra además los **contadores públicos de descargas** de GitHub Releases, que no proceden de tu equipo.

**Cómo funciona.**

- Duovra calcula en tu equipo **totales por día UTC** (contadores e intervalos). Envía los días ya cerrados y, mientras la usas, el total parcial del día en curso, como máximo cada tres horas; la 1.0.32 y anteriores solo envían días cerrados. No envía la hora, valores exactos de rendimiento ni eventos individuales.
- Los envíos **no llevan ningún identificador** de instalación, usuario, sesión, equipo ni cuenta, ni hashes o huellas digitales. Cada envío lleva un código aleatorio propio que solo sirve para no contarlo dos veces si se reintenta y que no permite relacionar envíos entre sí.
- Para contar instalaciones activas, tu equipo aporta como máximo «1» por día y «1» por mes natural; lo que ya ha aportado se recuerda solo en tu equipo.
- En el servidor, cada envío se suma a los totales del día y no se guarda por separado. El panel, privado, muestra las cifras exactas, también cuando proceden de muy pocas instalaciones; ninguna lleva un identificador.
- Para vigilar que la recepción funciona, el servidor guarda la hora, la versión y el canal del último envío aceptado, sin nada más de él, y cuántos envíos rechaza por hora y por qué motivo. No guarda el contenido rechazado ni la dirección IP.

**Nunca** se envían: conversaciones, prompts, respuestas, código, nombres o contenidos de archivos, rutas, proyectos o repositorios, credenciales, claves, tokens, contraseñas, tu correo o identidad, ubicación, nombre del equipo, configuración individual, variables de entorno, comandos, terminal, capturas ni trazas.

**Tu dirección IP.** Para entregar cada envío, tu dirección IP llega a Cloudflare. Duovra la usa solo unos segundos como clave de un limitador contra abusos; **no la guarda**, no la registra, no la combina con el contenido y no la usa para estadísticas (interés legítimo en proteger el servicio, art. 6.1.f RGPD).

**Conservación.** Totales diarios: hasta 90 días (82 activos + 7 de copias de recuperación). Códigos de deduplicación y recuentos de envíos rechazados: 10 días. En tu equipo, los totales pendientes caducan con la misma ventana y un envío no confirmado se descarta a los 8 días.

### 4. Reportes de errores

**Reportar un error** solo envía algo cuando completas el formulario, marcas la casilla de consentimiento y pulsas enviar (**base jurídica: consentimiento**, art. 6.1.a RGPD).

- **Qué se envía:** el título, la descripción, los pasos, el resultado esperado y la categoría que escribes; la versión de Duovra; la plataforma (por ejemplo, «Windows (x86_64)»); un identificador aleatorio del reporte; la fecha; y, solo si la adjuntas, una captura de pantalla (reexportada como JPEG, sin metadatos, hasta 1 MB).
- Antes del envío, Duovra oculta automáticamente correos electrónicos, tokens, claves privadas y contraseñas habituales que aparezcan en el texto. Aun así, **revisa lo que escribes y adjuntas**: no incluyas datos personales, credenciales ni información confidencial.
- **Dónde se guarda:** el texto se registra como incidencia en un repositorio privado de GitHub (`yagues1/duovra-reports`); la captura y la correspondencia entre el identificador y la incidencia se guardan en una base privada de Cloudflare D1. Tu dirección IP se usa solo como clave de un limitador contra abusos y no se guarda.
- **Conservación:** mientras la incidencia sea necesaria para analizar y resolver el error. Puedes pedir su supresión en cualquier momento escribiendo a duovra.dev@gmail.com e indicando el número de incidencia.

### 5. Actualizaciones

Si la búsqueda automática de actualizaciones está activada, Duovra consulta al iniciar y cada cuatro horas el archivo público de la última versión en GitHub Releases (`github.com/yagues1/duovra`). Al instalar una actualización, descarga el instalador desde GitHub y verifica su firma. Estas peticiones **no incluyen ningún dato tuyo** más allá de los inherentes a cualquier conexión (dirección IP y datos técnicos del navegador o cliente), que GitHub, Inc. trata como responsable independiente según su propia declaración de privacidad. Base jurídica: interés legítimo en mantener la aplicación segura y actualizada (art. 6.1.f RGPD). Puedes desactivar la búsqueda automática en Ajustes → Actualizaciones y soporte → Actualizaciones (hasta la 1.0.37, en Privacidad, datos y sistema) → «Comprobar al iniciar».

**Versiones de las CLIs.** Desde la versión 1.0.32, Duovra comprueba si hay actualizaciones de las CLIs que tienes instaladas (`claude`, `codex` y `agy`). Lo hace al iniciar y al revisar las CLIs en la aplicación, y reutiliza el resultado unos 20 minutos salvo que pidas una comprobación nueva. Para ello consulta la última versión publicada en las API públicas de npm (`registry.npmjs.org`) y GitHub (`api.github.com`). **No envía tu código, tus conversaciones, datos de sesión, cuentas ni la versión de tus CLIs**: la comparación se hace en tu equipo. Como en cualquier conexión, esos servicios reciben tu dirección IP y los datos técnicos de la petición, que incluyen el nombre y la versión de Duovra, y npm, Inc. y GitHub, Inc. los tratan según sus propias declaraciones de privacidad. Base jurídica: interés legítimo en avisarte de versiones nuevas (art. 6.1.f RGPD). Esta comprobación es independiente de la búsqueda automática de actualizaciones de Duovra y, en las versiones posteriores a la 1.0.32, puedes desactivarla en Ajustes → Actualizaciones y soporte → Actualizaciones (hasta la 1.0.37, en Privacidad, datos y sistema) → «Comprobar versiones de las CLIs» (está activada de forma predeterminada; la 1.0.32 no tiene ese ajuste). Las CLIs solo se actualizan cuando tú lo pides, con su propio instalador o gestor de paquetes.

### 6. Web oficial

La web oficial `duovra.dev` es un sitio estático alojado en **Cloudflare, Inc.**, que actúa como **encargado del tratamiento** (apartado 7). Para entregar las páginas y proteger el servicio, Cloudflare trata tu dirección IP y los datos técnicos de la petición (navegador, página solicitada, fecha). Duovra no activa registros de acceso y no recibe tu dirección IP. Base jurídica: interés legítimo en ofrecer la web de forma segura (art. 6.1.f RGPD).

**Medición de visitas.** La web usa **Cloudflare Web Analytics** para saber cuántas visitas recibe y si carga bien. Al abrir una página se carga un pequeño script de Cloudflare (`static.cloudflareinsights.com`) que envía a Cloudflare la página visitada, la página desde la que llegas y los tiempos de carga; con la petición, Cloudflare obtiene también el país, el navegador, el sistema operativo y el tipo de dispositivo. Esta medición **no usa cookies ni guarda nada en tu navegador**, y Cloudflare declara que no crea huellas de los visitantes a partir de su dirección IP o su navegador para estas estadísticas ni los sigue entre webs. Duovra solo ve estadísticas agregadas, que se pueden consultar durante seis meses, y no las cruza con las de la aplicación. Base jurídica: interés legítimo en conocer el alcance y el rendimiento de la web (art. 6.1.f RGPD). Puedes oponerte escribiendo al correo del apartado 1 o evitar la medición con un bloqueador de contenido: la web funciona igual.

**Cookies.** La única cookie de la web es `cf_clearance`, una cookie técnica de seguridad que pone la protección contra bots de Cloudflare tras comprobar el navegador. Dura hasta un año y no se usa para estadísticas ni publicidad.

La web **no usa cookies de analítica ni de publicidad**, no tiene formularios y no carga más recursos de terceros que el script de medición anterior. Los enlaces de descarga llevan a GitHub, y los enlaces de apoyo (Ko-fi y Giveth) abren esas plataformas, que tratan tus datos según sus propias condiciones; Duovra no recibe información de tus visitas a esas plataformas ni de tus aportaciones salvo lo que esas plataformas muestren públicamente. Las aportaciones son donaciones voluntarias: no dan acceso a funciones, ventajas ni contenidos.

La dirección anterior, `duovra.vercel.app`, **solo redirige** a la web actual durante un periodo de transición, para que funcionen los enlaces de versiones anteriores de Duovra. Ya no sirve contenido, analítica ni medición; para responder con la redirección, Vercel Inc. trata la dirección IP y los datos técnicos de la petición según su propia declaración de privacidad.

### 7. Proveedores y transferencias internacionales

- **Cloudflare, Inc.** (Pages, Workers, D1 y Web Analytics) aloja la web, mide sus visitas y recibe las estadísticas y los reportes como **encargado del tratamiento**, en virtud de su acuerdo de tratamiento de datos (Cloudflare Customer DPA), incorporado a las condiciones del servicio. Cloudflare también trata metadatos de red para operar y proteger su red bajo su propia política de privacidad.
- **GitHub, Inc.** aloja el repositorio privado de reportes y distribuye las versiones y actualizaciones. Su API pública también indica la última versión de algunas CLIs (apartado 5).
- **npm, Inc.** (empresa de GitHub) indica la última versión publicada de algunas CLIs (apartado 5).
- **Google**, como proveedor de Duovra, se usa solo para que el responsable acceda al panel privado de estadísticas; en esa función no recibe tus datos. Si usas Antigravity CLI, se aplica lo indicado en el apartado 2.
- **Vercel Inc.** solo sirve la redirección de la dirección anterior de la web (apartado 6).
- Cloudflare, GitHub y npm pueden tratar datos fuera del Espacio Económico Europeo (incluido EE. UU.). En el caso de Cloudflare, las transferencias se amparan en su certificación del **Marco de Privacidad de Datos UE-EE. UU.** y, de forma subsidiaria, en las **cláusulas contractuales tipo** de la Comisión Europea incluidas en su DPA.

### 8. Tus derechos

- Puedes ejercer tus derechos de acceso, rectificación, supresión, limitación, oposición y portabilidad escribiendo a **duovra.dev@gmail.com**. Responderemos en el plazo de un mes. No envíes conversaciones ni credenciales.
- Las estadísticas ya recibidas son totales diarios sin identificadores, que no pueden asociarse a ti (art. 11 RGPD). Para los reportes, indica el número de incidencia.
- Puedes retirar tu consentimiento en cualquier momento, sin que afecte a la licitud del tratamiento anterior.
- Puedes reclamar ante la Agencia Española de Protección de Datos (aepd.es) o la autoridad de control de tu país.

### 9. Seguridad

HTTPS obligatorio; formatos cerrados y validados (las estadísticas rechazan cualquier campo identificativo); limitadores por dirección IP y presupuestos diarios; recepción y panel de estadísticas en servicios separados; panel accesible solo tras iniciar sesión con Google con un único usuario autorizado; repositorio y bases de datos privados; ningún secreto administrativo dentro de la aplicación.

### 10. Cambios

Cualquier cambio material se publicará aquí con su fecha. Si afecta a las estadísticas, quien las hubiera aceptado verá un aviso con lo que cambia y tendrá que volver a decidir: hasta entonces no se recopila ni se envía nada, y lo que quedara pendiente en el equipo se borra sin enviarse. La decisión se guarda en tu equipo junto con la versión de la política. Un rechazo anterior se conserva y no se vuelve a preguntar.

## English

### 1. Controller

- Controller: **Javier Yagües**, developer of the Duovra project (Spain).
- Contact and privacy email: **duovra.dev@gmail.com**.
- Data protection officer: not appointed (not required for this processing).

Duovra is a free, ad-free, open-source desktop app (MIT, `github.com/yagues1/duovra`).

### 2. What stays on your computer

Your projects, conversations, drafts, settings, backups and registered accounts are stored **only on your computer**; Duovra does not send them to any server of its own. What you send to an agent (your messages, attached files and the project content the agent reads to respond) reaches its provider through the tool you install and configure, using your own account: **Anthropic** with Claude Code, **OpenAI** with Codex and **Google** with Antigravity CLI (`agy`). Each provider processes that data under its own terms and privacy policy, which also determine how long it is kept and whether it is used to improve their services; review those that apply to your account. If you switch agents in a conversation or hand over a task, the new provider also receives the context needed to continue it. This policy does not cover those services.

Duovra only communicates with its own or third-party services in the following three cases.

### 3. Usage statistics (Analytics)

**Purpose.** Aggregated understanding of how Duovra is used and how it behaves, to improve stability, optimize the app and develop new features. No advertising, data sales, profiling, automated decisions or cross-app tracking, and no combination with other processing.

**Legal basis: your consent** (GDPR Art. 6(1)(a) and Spanish LSSI Art. 22(2)). The first time you open Duovra, a notice asks you once whether you want to share statistics. "Share statistics" and "Continue without statistics" are equally easy; neither is preselected and **declining does not limit any feature**. Nothing is collected or sent before you accept. You can withdraw consent at any time in Settings → Privacy and data → Privacy and analytics (up to 1.0.37, Privacy, data and system → Usage statistics); it takes effect immediately and deletes what is pending on your computer.

**What is collected** (only if you accept): launches, profiles contributing for the first time, active installations per day and per month, messages sent (no content), session duration (ranges), startup time (ranges), model families, features used, interface language, RAM and CPU usage (ranges), unexpected closes, internal error codes and failed operations. Each upload also states the Duovra version.

Versions after 1.0.32 add the following, under the same consent and also as counters:

- **Activation:** whether the profile has reached five milestones (opening the app, detecting a CLI, opening a project, sending the first turn and completing it), once each.
- **Age ranges:** day 0, 1–3, 4–7, 8–30 or over 30 days. Calculated on your computer; the date of first use is **never sent**.
- **Turns per provider:** completed, failed or cancelled with Claude, Codex or Google, and their duration (ranges).
- **Available agents:** which combination of the three CLIs is installed and whether you use one or several providers on the same day.
- **More features:** handoff between agents, steering messages, queue editing, worktrees and CLI updates.
- **Error codes from a closed list** (for example, "CLI not found" or "timed out"), with no messages or traces.
- **Updater:** update available, installed or failed.
- **Platform and channel:** the system and package type (for example, `win-x64` or `linux-deb`) and whether it is a released or development build.

The dashboard also shows the **public download counters** of GitHub Releases, which do not come from your computer.

**How it works.**

- Duovra computes **per-UTC-day totals** (counters and ranges) on your computer. It sends days that have ended and, while you use it, the partial total for the current day, at most every three hours; 1.0.32 and earlier only send days that have ended. It does not send times of day, exact performance values or individual events.
- Uploads **carry no identifier** for installation, user, session, device or account, and no hashes or fingerprints. Each upload carries its own random code used only to avoid counting it twice when retried; it cannot link uploads together.
- To count active installations, your computer contributes at most "1" per day and "1" per calendar month; what it has already contributed is remembered only on your computer.
- On the server, each upload is added to the day's totals and is not stored separately. The private dashboard shows exact figures, even when they come from very few installations; none carries an identifier.
- To check that ingestion works, the server stores the time, version and channel of the last accepted upload, with nothing else from it, and how many uploads it rejects per hour and why. It does not store rejected content or the IP address.

**Never** sent: conversations, prompts, responses, code, file names or contents, paths, projects or repositories, credentials, keys, tokens, passwords, your email or identity, location, computer name, individual configuration, environment variables, commands, terminal, screenshots or traces.

**Your IP address.** To deliver each upload, your IP address reaches Cloudflare. Duovra uses it only for a few seconds as the key of an abuse rate limiter; it **does not store it**, log it, combine it with the content or use it for statistics (legitimate interest in protecting the service, GDPR Art. 6(1)(f)).

**Retention.** Daily totals: up to 90 days (82 live + 7 of recovery copies). Deduplication codes and counts of rejected uploads: 10 days. On your computer, pending totals expire within the same window and an unconfirmed upload is discarded after 8 days.

### 4. Bug reports

**Report a bug** only sends something when you fill in the form, tick the consent box and press send (**legal basis: consent**, GDPR Art. 6(1)(a)).

- **What is sent:** the title, description, steps, expected result and category you write; the Duovra version; the platform (for example, "Windows (x86_64)"); a random report identifier; the date; and, only if you attach it, a screenshot (re-exported as JPEG, without metadata, up to 1 MB).
- Before sending, Duovra automatically hides email addresses, tokens, private keys and common passwords found in the text. Even so, **review what you write and attach**: do not include personal data, credentials or confidential information.
- **Where it is stored:** the text is recorded as an issue in a private GitHub repository (`yagues1/duovra-reports`); the screenshot and the mapping between identifier and issue are stored in a private Cloudflare D1 database. Your IP address is used only as the key of an abuse rate limiter and is not stored.
- **Retention:** for as long as the issue is needed to analyse and fix the bug. You can ask for its deletion at any time by writing to duovra.dev@gmail.com with the issue number.

### 5. Updates

If automatic update checks are enabled, Duovra checks the public latest-version file on GitHub Releases (`github.com/yagues1/duovra`) at launch and every four hours. When installing an update, it downloads the installer from GitHub and verifies its signature. These requests **include none of your data** beyond what any connection involves (IP address and technical client data), which GitHub, Inc. processes as an independent controller under its own privacy statement. Legal basis: legitimate interest in keeping the app secure and up to date (GDPR Art. 6(1)(f)). You can turn off automatic checks in Settings → Updates and support → Updates (up to 1.0.37, in Privacy, data and system) → "Check on startup".

**CLI versions.** Since version 1.0.32, Duovra checks whether updates are available for the CLIs you have installed (`claude`, `codex` and `agy`). It does so at launch and when you review the CLIs in the app, and reuses the result for about 20 minutes unless you request a new check. To do this, it looks up the latest published version through the public APIs of npm (`registry.npmjs.org`) and GitHub (`api.github.com`). **It does not send your code, conversations, session data, accounts or the version of your CLIs**: the comparison happens on your computer. As with any connection, those services receive your IP address and technical request data, which includes the name and version of Duovra, and npm, Inc. and GitHub, Inc. process it under their own privacy statements. Legal basis: legitimate interest in letting you know about new versions (GDPR Art. 6(1)(f)). This check is separate from Duovra's automatic update checks and, in versions after 1.0.32, you can turn it off in Settings → Updates and support → Updates (up to 1.0.37, in Privacy, data and system) → "Check CLI versions" (on by default; 1.0.32 does not have this setting). CLIs are only updated when you ask for it, using their own installer or package manager.

### 6. Official website

The official website `duovra.dev` is a static site hosted by **Cloudflare, Inc.**, acting as **processor** (section 7). To deliver the pages and protect the service, Cloudflare processes your IP address and technical request data (browser, requested page, date). Duovra does not enable access logs and does not receive your IP address. Legal basis: legitimate interest in offering the website securely (GDPR Art. 6(1)(f)).

**Visit measurement.** The website uses **Cloudflare Web Analytics** to learn how many visits it receives and whether it loads well. Opening a page loads a small Cloudflare script (`static.cloudflareinsights.com`) that sends Cloudflare the page visited, the page you came from and loading times; from the request, Cloudflare also obtains the country, browser, operating system and device type. This measurement **uses no cookies and stores nothing in your browser**, and Cloudflare states that it does not fingerprint visitors by IP address or browser for these statistics or track them across websites. Duovra only sees aggregated statistics, available for six months, and does not combine them with those of the app. Legal basis: legitimate interest in understanding the website's reach and performance (GDPR Art. 6(1)(f)). You can object by writing to the email address in section 1, or avoid measurement with a content blocker: the website works the same.

**Cookies.** The only cookie on the website is `cf_clearance`, a technical security cookie set by Cloudflare's bot protection after checking the browser. It lasts up to one year and is not used for statistics or advertising.

The website **uses no analytics or advertising cookies**, has no forms and loads no third-party resources other than the measurement script above. Download links lead to GitHub, and support links (Ko-fi and Giveth) open those platforms, which process your data under their own terms; Duovra receives no information about your visits to those platforms or your contributions beyond what those platforms show publicly. Contributions are voluntary donations: they give no access to features, perks or content.

The previous address, `duovra.vercel.app`, **only redirects** to the current website during a transition period, so links from earlier Duovra versions keep working. It no longer serves content, analytics or measurement; to answer with the redirect, Vercel Inc. processes the IP address and technical request data under its own privacy statement.

### 7. Providers and international transfers

- **Cloudflare, Inc.** (Pages, Workers, D1 and Web Analytics) hosts the website, measures its visits and receives statistics and bug reports as **processor**, under its data processing addendum (Cloudflare Customer DPA), incorporated into its terms of service. Cloudflare also processes network metadata to operate and protect its network under its own privacy policy.
- **GitHub, Inc.** hosts the private bug-report repository and distributes releases and updates. Its public API also provides the latest version of some CLIs (section 5).
- **npm, Inc.** (a GitHub company) provides the latest published version of some CLIs (section 5).
- **Google**, as a provider to Duovra, is used only for the controller to sign in to the private statistics dashboard; in that role it does not receive your data. If you use Antigravity CLI, section 2 applies.
- **Vercel Inc.** only serves the redirect from the website's previous address (section 6).
- Cloudflare, GitHub and npm may process data outside the European Economic Area (including the US). For Cloudflare, transfers rely on its **EU-US Data Privacy Framework** certification and, as a fallback, on the European Commission's **standard contractual clauses** included in its DPA.

### 8. Your rights

- You may exercise your rights of access, rectification, erasure, restriction, objection and portability by writing to **duovra.dev@gmail.com**. We will reply within one month. Do not send conversations or credentials.
- Statistics already received are daily totals without identifiers that cannot be linked to you (GDPR Art. 11). For bug reports, include the issue number.
- You may withdraw consent at any time, without affecting the lawfulness of prior processing.
- You may complain to the Spanish Data Protection Agency (aepd.es) or the supervisory authority of your country.

### 9. Security

Mandatory HTTPS; closed, validated formats (statistics reject any identifying field); per-IP rate limits and daily budgets; statistics ingestion and dashboard in separate services; dashboard reachable only after Google sign-in by a single authorized user; private repository and databases; no administrative secret inside the app.

### 10. Changes

Any material change will be published here with its date. If it affects statistics, anyone who had accepted them will see a notice explaining what changes and will have to decide again: until then nothing is collected or sent, and anything still pending on the computer is deleted without being sent. The decision is stored on your computer together with the policy version. An earlier refusal is kept and is not asked again.
