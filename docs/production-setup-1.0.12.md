# Duovra 1.0.12 — Puesta en producción (guía para el responsable)

> **Estado 29/11/2026 (tarde, arquitectura v2):** Analytics pasa a «anonimización desde el origen» (ver [telemetry-analytics.md](telemetry-analytics.md)). La D1 de producción estaba vacía; se aplicó `0002_anonymous_aggregates.sql` y se desplegaron los dos Workers v2 con la recepción cerrada. La build firmada **ya no falla** sin requisitos jurídicos: queda **inerte** (sin endpoint) hasta que `services/analytics/legal-basis.json` los declare cumplidos. Ver «Activación de Analytics v2» al final.
>
> **Estado anterior (29/11/2026, tarde):** bloques 1 y 2 **ejecutados** con autorización expresa, con una arquitectura distinta de la descrita en 2.1-2.6: sin dominio propio ni Zero Trust (ver «Ejecución del 29/11/2026» al final). Pendiente del responsable: bloque 4 y la apertura de la recepción (2.7).

Preparada el 29/11/2026. **Nada de esto se ha ejecutado.** Cada bloque requiere tu autorización y lo ejecutas tú (o lo autorizas expresamente). Orden obligatorio: 0 → 1 → 2 → 3 → 4 → 5. Analytics forma parte del alcance obligatorio de 1.0.12: sin el bloque 2 terminado no se puede firmar la release (la build firmada falla a propósito sin endpoint de producción).

Referencias: plan [release-1.0.12-plan.md](historico/release-1.0.12-plan.md) · Analytics [telemetry-analytics.md](telemetry-analytics.md) · política [privacy.md](privacy.md).

Todos los comandos se ejecutan desde la carpeta `Duovra-1.0.12` en PowerShell. No ejecutes `wrangler` mientras haya una compilación Rust en curso (8 GB de RAM).

## 0. Validación Rust — completada en local (29/11/2026)

**Hecho.** Tras cerrar las aplicaciones prescindibles, `rust-compile` (`preflight-20261129-010029-445`) y `rust-run` (`preflight-20261129-010220-999`) terminaron con `task-passed`: **216/216**, 0 fallos, 2 mediciones `#[ignore]`, incluidas las 10 pruebas nuevas. Los seis intentos anteriores (paginación grave y compromiso del 92-94 %) se conservan como evidencia. Detalle en [stability-1.0.12.md](stability-1.0.12.md).

La CI sigue preparada como comprobación adicional en un entorno limpio:

- **GitHub Actions** (tras autorizar commit y push de la rama): el job `Windows · Rust tests and unsigned build` de `ci.yml` ejecuta toda la suite y, además, el paso «Pruebas del cliente de telemetría (régimen por métrica)», que lista y ejecuta `telemetry::` (incluidas las 10 pruebas nuevas). Se lanza con el PR o manualmente (`workflow_dispatch`).

Las 10 pruebas nuevas: `automatic_set_fails_closed_and_keeps_the_fifteen_metrics`, `informative_notice_is_never_recorded_as_consent`, `objection_stops_collection_and_clears_local_data`, `material_change_reinforms_once_and_pauses_automatic_collection`, `hybrid_regimes_share_one_identifier`, `automatic_identifier_rotates_after_its_lifetime_without_counting_an_installation`, `automatic_regime_end_to_end_once_per_profile`, `previous_refusal_is_kept_as_objection_not_as_new_authorization`, `unconfigured_service_shows_no_informative_notice`, `consent_only_build_rejects_notice_and_objection`.

Si la CI muestra un error de compilación o una prueba fallida, se corrige en local y se repite; no se firma nada hasta tener la suite en verde.

## 1. Servicio de reportes — cerrar DUO-AUD-0060

Preparado: `services/bug-reports/wrangler.jsonc` (privado) con los bindings de la versión activa; `--dry-run` del 28/11 posterior al último cambio de `worker.ts` (SHA-256 `bf70fe06b1559643…`), salida en `output/qa/reports-0060/dry-run`. Wrangler ya tiene sesión en este equipo.

1. Subir sin tráfico: `npx wrangler@4 versions upload --config services/bug-reports/wrangler.jsonc --message "DUO-AUD-0060"`.
2. Promover: `npx wrangler@4 versions deploy --config services/bug-reports/wrangler.jsonc` (elige la versión recién subida al 100 %).
3. Comprobar: `GET https://duovra-bug-reports.duovra.workers.dev/report` → 405; `POST {}` → 400; `node scripts/qa/update-flow-lifecycle.mjs --live-report` → 201 con número; repetir el mismo UUID → 200 con el mismo número; cerrar la incidencia sintética en `yagues1/duovra-reports`.
4. Vigilar 15 minutos: `npx wrangler@4 tail duovra-bug-reports` (sin guardar el registro).
5. Si algo falla: `npx wrangler@4 rollback aa52f627-5c62-4036-90d9-22b89dd9f134 --name duovra-bug-reports`.

## 2. Infraestructura de Analytics (fase C)

Recursos **separados** de reportes y actualizaciones. Plan Free. Valores que obtendrás y anotarás: `<dominio>`, `<equipo>` (Zero Trust), `<AUD>`, `<correo>` y `<database_id>`.

### 2.1 Dominio

1. Cloudflare → *Websites*: usa una zona que ya tengas en la cuenta (o añade una; es el único paso con posible coste, y no lo hace nadie por ti).
2. Elige el subdominio del panel y la ingestión: `analytics.<dominio>`. No sirven `workers.dev` ni `pages.dev` (el Worker y la build firmada los rechazan).

### 2.2 Base de datos D1

1. `npx wrangler@4 d1 create duovra-analytics-private` (plan Free: recuperación de 7 días).
2. Anota el `database_id` (UUID). **Nunca** reutilices `studio-bug-reports`.

### 2.3 Google como proveedor de identidad

1. Cloudflare → *Zero Trust*: si es la primera vez, elige el nombre del equipo (`<equipo>`, dará `https://<equipo>.cloudflareaccess.com`) y el plan Free.
2. Google Cloud Console → crea un proyecto propio (p. ej. «Duovra Analytics Access») → *APIs & Services* → *OAuth consent screen*: tipo *External*, nombre de la aplicación, correo de asistencia y de contacto. Ámbitos por defecto (correo y perfil). Publícala o añade tu correo como usuario de prueba.
3. *Credentials* → *Create credentials* → *OAuth client ID* → *Web application*:
   - *Authorized JavaScript origins*: `https://<equipo>.cloudflareaccess.com`
   - *Authorized redirect URIs*: `https://<equipo>.cloudflareaccess.com/cdn-cgi/access/callback`
4. Copia el *Client ID* y el *Client secret* **directamente** en Cloudflare (no los guardes en el repositorio ni los envíes por chat): Zero Trust → *Settings* → *Authentication* → *Login methods* → *Add new* → *Google* → pega ambos → *Save* → *Test* (debe mostrar tu correo).

### 2.4 Aplicaciones de Cloudflare Access

1. Zero Trust → *Access* → *Applications* → *Add an application* → *Self-hosted*:
   - Nombre «Duovra Analytics · panel»; dominio `analytics.<dominio>` **sin ruta** (todo el dominio).
   - *Identity providers*: solo Google (desactiva el resto y el inicio por PIN).
   - *Session duration*: corta (p. ej. 24 h).
   - Política: *Action* **Allow**, *Include* → *Emails* → `<correo>` (solo uno).
   - Guarda y copia el **Application Audience (AUD) Tag** (`<AUD>`, 64 caracteres hexadecimales).
2. Segunda aplicación *Self-hosted* «Duovra Analytics · ingestión»: dominio `analytics.<dominio>`, **ruta** `api/v1/ingest`; política *Action* **Bypass**, *Include* → *Everyone*. Sin comodines ni otras rutas.

### 2.5 Configuración privada del Worker

1. Genera y valida la configuración (no despliega nada; el archivo está ignorado por Git):
   `node scripts/release/analytics-config.mjs --write --origin=https://analytics.<dominio> --team=<equipo> --aud=<AUD> --email=<correo> --database-id=<database_id>`
2. Comprueba: `node scripts/release/analytics-config.mjs --check`. Deja `INGEST_ENABLED=false`, `workers_dev`/`preview_urls`/observabilidad desactivados, cron `*/15`, cuatro limitadores y presupuestos 5.000 eventos / 1.000 lotes al día.
3. Opcional: `npx wrangler@4 secret put GITHUB_TOKEN --config services/analytics/wrangler.jsonc` con un token **de solo lectura** (sin él se usa la cuota pública de GitHub para las descargas).

### 2.6 Migraciones, panel y despliegue cerrado

1. `npx wrangler@4 d1 migrations apply ANALYTICS --local --config services/analytics/wrangler.jsonc`, después la misma orden con `--remote`. Verifica con `npx wrangler@4 d1 migrations list ANALYTICS --remote --config services/analytics/wrangler.jsonc` (sin pendientes).
2. `node services/analytics/dashboard/build.mjs`.
3. `node --test services/analytics/worker.test.mjs services/analytics/dashboard/model.test.mjs`.
4. `npx wrangler@4 deploy --dry-run --config services/analytics/wrangler.jsonc` y, si es correcto, `npx wrangler@4 deploy --config services/analytics/wrangler.jsonc`.
5. Comprobaciones (recepción cerrada):
   - `POST https://analytics.<dominio>/api/v1/ingest` → **503**; `GET` a esa ruta → 405.
   - En una ventana privada, `/`, cualquier recurso y `/api/v1/stats` redirigen a Access; con tu cuenta de Google entras y ves el panel vacío; con otra cuenta, acceso denegado.
   - Respuestas con `Cache-Control: private, no-store`; el cron `*/15` aparece ejecutado sin errores en el panel de Workers.
   - Instala la PWA desde el iPhone (Safari → Compartir → Añadir a pantalla de inicio) y comprueba que pide Access.

### 2.7 Recepción de prueba y apertura

1. Pruebas de recepción en un Worker y una D1 **de pruebas** separados (otro nombre y otra base, mismo procedimiento): `INGEST_ENABLED=true`, lotes sintéticos → 202; el mismo lote otra vez → 202 sin duplicar; mismo UUID con otro contenido → 409; entradas inválidas → 400/413/415; exceso → 429. Borra ese entorno al terminar.
2. Con los bloques 3 y 4 resueltos: en la configuración de producción `INGEST_ENABLED=true` y `npx wrangler@4 deploy --config services/analytics/wrangler.jsonc`. Ninguna aplicación publicada envía nada todavía (no llevan endpoint). Vigila cuotas y cron 48 h.
3. Corte de emergencia en cualquier momento: `INGEST_ENABLED=false` y `deploy` (503; los clientes reintentan con backoff y la app no depende del servicio).

## 3. Endpoint en el cliente

1. En `scripts/release/production-endpoints.mjs`: `TELEMETRY_ENDPOINT = 'https://analytics.<dominio>/api/v1/ingest'` (lo imprime el paso 2.5.1).
2. `node --test scripts/release/production-endpoints.test.mjs scripts/release/telemetry-regime.test.mjs scripts/release/analytics-config.test.mjs`.
3. Este cambio forma parte del commit que se firma.

## 4. Datos y decisiones que solo puedes aportar tú

Imprescindibles para publicar (régimen de consentimiento):

1. **Responsable** para `docs/privacy.md`: nombre o razón social, dirección, correo de privacidad y fecha de entrada en vigor. Confirmar que no hay DPD.
2. **Cloudflare**: aceptar el DPA en la cuenta (*Manage Account* → *Configurations* → *Data Processing Addendum*, o la sección equivalente) y confirmar la base de las transferencias (Marco UE-EE. UU. y/o cláusulas tipo del DPA). Rellenar los dos `[PENDIENTE]` correspondientes.

Solo para activar estadísticas automáticas (no bloquea publicar 1.0.12 con consentimiento). Preguntas concretas para un asesor:

3. ¿Se aplica a una aplicación de **escritorio** la exención de medición de audiencia de la AEPD (guía de enero de 2024, que cita sitios web y aplicaciones móviles) para aperturas, instalaciones nuevas, mensajes, duración de sesión, tiempo de arranque, familias de modelos y funciones?
4. ¿Es proporcionada la agregación **horaria** de esas métricas, o deben agregarse por día (la AEPD indica diaria salvo para el tiempo de carga)?
5. ¿Cumple el requisito de «datos estadísticos anónimos» un panel solo agregado si D1 conserva el UUID seudónimo 82 días (+7 de recuperación)?
6. Ponderación del interés legítimo (art. 6.1.f RGPD) y, si el asesor la considera necesaria, evaluación de impacto.

Cuando un asesor acredite métricas concretas: marca en `services/analytics/legal-basis.json` `regime: "exempt"`, `accredited: true` y la evidencia; `controllerIdentified` y `processorAgreement` a `true`; actualiza `docs/privacy.md` (fecha de activación) y `CHANGELOG.md`. La build firmada lo comprueba (`regimeProblems`) y solo entonces incrusta esas métricas. Las métricas de idioma, RAM, CPU, cierres inesperados, errores y operaciones fallidas no pueden pasar a automáticas.

## 5. Commit, firma y publicación

Siguen el plan ([release-1.0.12-plan.md](historico/release-1.0.12-plan.md), fases D y E): commit y PR (con la CI de la sección 0 en verde), fusión, *Preparar release firmada de Windows* (verifica endpoint y régimen antes de compilar), Windows Sandbox con red sobre los artefactos firmados (incluidas las comprobaciones de [qa/installer-validation-1.0.12.md](qa/installer-validation-1.0.12.md)), tag, release y web ES/EN.

## Ejecución del 29/11/2026 (Claude Code, autorizado)

| Recurso | Estado |
| --- | --- |
| Reportes | `duovra-bug-reports` versión `97f86d14` al 100 %. DUO-AUD-0060 validada. Rollback: `npx wrangler@4 rollback aa52f627-5c62-4036-90d9-22b89dd9f134 --name duovra-bug-reports`. |
| D1 | `duovra-analytics` (`559a1541-…`, Europa occidental), migración `0001_initial.sql` aplicada; vacía. Separada de `studio-bug-reports`. |
| Ingestión (pública) | Worker `duovra-analytics-ingest` → `https://duovra-analytics-ingest.duovra.workers.dev/api/v1/ingest`. Solo `POST` en esa ruta; todo lo demás 404. **Cerrada**: 503. Sin URLs de versión, sin observabilidad, sin cron, sin Access ni secretos. |
| Panel (privado) | Worker `duovra-analytics` → `https://duovra-analytics.duovra.workers.dev/`. Inicio de sesión con Google (cliente OAuth del proyecto de Google Cloud `duovra-analytics`, en modo «Prueba» con un único usuario de prueba). El Worker solo admite el correo autorizado. Cron de purga `*/15`. |
| Secretos | `GOOGLE_CLIENT_SECRET` y `SESSION_SECRET` como secretos del Worker del panel, instalados desde el JSON descargado (borrado después) sin pasar por chat, registros ni repositorio. |
| Configuración privada | `services/analytics/wrangler.jsonc` (panel) y `services/analytics/wrangler.ingest.jsonc` (ingestión), ignorados por Git. `node scripts/release/analytics-config.mjs --check-split` → válida. |

**Por qué no Cloudflare Access.** Activar Zero Trust Free exige registrar una tarjeta o PayPal y autorizar cargos por exceso. El responsable eligió el inicio de sesión con Google sin tarjeta. El código conserva el modo Access (`AUTH_MODE` vacío o `access`) por si se activa más adelante.

**Por qué es seguro en workers.dev.** La ingestión y el panel son Workers distintos: ningún hostname mezcla rutas públicas y privadas. Cada Worker rechaza cualquier origen distinto del suyo con 403, y `preview_urls=false` elimina las URLs de versión. El panel exige sesión en cada recurso y en la API. La sesión es una cookie `__Host-`, `HttpOnly`, `Secure` y `SameSite=Strict` de 8 h, firmada con HMAC-SHA256. Se emite solo tras el flujo OIDC con PKCE, `state` y `nonce` y tras verificar el `id_token` (RS256 con las claves de Google, emisor, audiencia, caducidad, correo verificado y correo autorizado). Cada petición vuelve a comprobar el correo. Para revocar todas las sesiones basta con rotar `SESSION_SECRET`. El cliente de escritorio solo admite el hostname exacto de la ingestión como `workers.dev` (`INGEST_WORKERS_DEV_HOST`).

**Operaciones.**
- Abrir la recepción (solo con el bloque 4 resuelto): en `services/analytics/wrangler.ingest.jsonc`, `INGEST_ENABLED: "true"`, y después `npx wrangler@4 deploy --config services/analytics/wrangler.ingest.jsonc`. Para cerrarla, lo mismo con `"false"`.
- Cerrar todas las sesiones del panel: `npx wrangler@4 secret put SESSION_SECRET --config services/analytics/wrangler.jsonc` con un valor aleatorio nuevo.
- Recomendado: `npx wrangler@4 secret put GITHUB_TOKEN --config services/analytics/wrangler.jsonc` con un token de GitHub de **solo lectura de repositorios públicos**. Las IP de salida de Cloudflare comparten el cupo anónimo de GitHub y a veces lo agotan; la métrica aparece entonces como «No disponible».

## Activación de Analytics v2 (29/11/2026, autorizada)

**1.0.12 publicada el 29/11/2026.** Estado, comprobaciones y recuperación: [release-1.0.12-publication.md](historico/release-1.0.12-publication.md).

Requisitos cumplidos (ver `services/analytics/legal-basis.json`):

1. **Responsable identificado:** Javier Yagües (España), duovra.dev@gmail.com.
2. **DPA de Cloudflare:** Customer DPA incorporado al acuerdo de autoservicio. Cubre Workers, D1 y la web (Pages).
3. **Política publicada:** `docs/privacy.md` v2.1 en `https://duovra.pages.dev/privacidad` y `https://duovra.pages.dev/en/privacy`. `privacyPolicyPublished` se marcó tras comprobar ambas URL.
4. **Recopilación autorizada:** sin métricas automáticas. Las 14 métricas del cliente se recogen solo con consentimiento.

Orden ejecutado:

1. Web: retirada de Vercel Analytics y Speed Insights y traslado a Cloudflare Pages (proyecto `duovra`). `duovra.vercel.app` queda como redirección 308. Detalle: `telemetry-analytics.md`, «Cierre de 1.0.12».
2. QA sintética en un entorno aislado: D1 `duovra-analytics-qa` y Workers `duovra-analytics-qa-ingest` / `duovra-analytics-qa` (secretos sintéticos, correo `qa@example.invalid`). Script: `scripts/qa/analytics-synthetic.mjs` (fases `ingest`, `verify`, `purge-seed`, `purge-check`). Resultados en `output/qa/analytics-synthetic/`. El entorno se borra al terminar.
3. Apertura: `INGEST_ENABLED: "true"` en `services/analytics/wrangler.ingest.jsonc` (privado), `node scripts/release/analytics-config.mjs --check-split --open` y `npx wrangler deploy --config services/analytics/wrangler.ingest.jsonc`.
4. Build firmada desde `main` con el workflow *Preparar release firmada de Windows*. El paso «Verificar el régimen jurídico» debe imprimir «Recopilación: autorizada» y «Automáticas: ninguna».
5. Windows Sandbox con los artefactos firmados: antes de decidir, 0 peticiones. Tras aceptar, lotes `schema 2` sin identificadores y solo de días cerrados. Tras rechazar o retirar el consentimiento, 0 peticiones y cola local vacía.

**Corte de emergencia:** `INGEST_ENABLED: "false"` y `wrangler deploy` de la ingestión (503). Los clientes reintentan con backoff y descartan los lotes no confirmados a los 8 días. La app no depende del servicio.

**Web:** `npm run deploy` en `duovra-web-prototype/` (Cloudflare Pages). Si cambia la política, copia `docs/privacy.md` en `src/content/privacy.md` antes de desplegar.
