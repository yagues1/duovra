# Duovra Telemetry & Analytics — 1.0.12

**Estado (29/11/2026, tarde): arquitectura v2 «anonimización desde el origen», implementada, desplegada con la recepción cerrada y con la recopilación bloqueada por requisitos jurídicos pendientes.** Sustituye a la aceptación obligatoria decidida esa misma mañana y al diseño v1 con identificador de instalación (conservado al final como histórico). La build firmada de 1.0.12 solo incrusta el endpoint de Analytics cuando `services/analytics/legal-basis.json` declara cumplidos todos los requisitos generales; hoy no lo están, de modo que **una 1.0.12 firmada hoy se publicaría con Analytics inerte** (sin aviso, sin base local, sin envíos). Este documento es una revisión técnica documental, **no una certificación jurídica**.

## 0. Telemetría v3 (13/12/2026, implementada y sin desplegar)

Lo que sigue a este apartado describe el diseño de 1.0.12. La versión posterior a 1.0.32 lo cambia así; donde haya contradicción, rige este apartado:

- **Contrato.** Sigue siendo `schema: 2`. Se añaden `channel` (`release`/`dev`), `platform` y `provider` como campos opcionales, siete métricas (`provider_outcomes`, `turn_duration_ms`, `activation`, `install_age_bucket`, `cli_combo`, `multi_agent`, `updater`) y códigos de error cerrados. Las versiones se aceptan por semver desde 1.0.12, sin lista. Los lotes de 1.0.12–1.0.32 conservan su hash y se guardan como `release`/`unknown`.
- **Turnos.** Una sola definición (`buildTurnsSummary`): Resumen = suma de Proveedores = desenlaces + turnos sin cierre = suma de la serie diaria. `messages/total` de 1.0.32 solo contaba mensajes de dirección y ya no se usa como total. Los modelos que 1.0.32 envió como `other` no conservan el original: siguen en «Otros».
- **Sin umbral de publicación.** Se elimina la supresión de cifras con menos de 3 lotes; `threshold: 1` se mantiene en la respuesta por compatibilidad.
- **Día en curso.** Se envía como total parcial, un lote por categoría cada 3 horas como máximo, también entre reinicios (`activity.live_sent_at`, solo local); los días cerrados, como antes.
- **Consentimiento versionado.** `consent.consent_version` guarda la versión de la política (`CONSENT_VERSION`, hoy `2.4`). Una aceptación sin versión o de otra versión pasa a pendiente: se borra la cola sin enviarla, no se recopila nada y el aviso explica qué cambia (`consentRenewal`). Un rechazo se conserva siempre. Al cambiar materialmente la política hay que subir `CONSENT_VERSION` y actualizar la lista `changes()` de `TelemetryPrivacy.tsx`.
- **Capacidad.** Tope de 50 000 filas y 3000 lotes al día (antes 5000 y 1000, también fijados por un `CHECK` de D1). El límite real es la cuota gratuita de D1: 100 000 filas escritas al día por cuenta ([precios de D1](https://developers.cloudflare.com/d1/platform/pricing/)). `analytics_totals` pasa a `WITHOUT ROWID` y sin índices secundarios: una fila nueva cuesta 1 escritura en vez de 4. Medido con D1 local: 92 escrituras por equipo con 4 envíos y 72 filas al día. Los rechazos se cuentan hasta 200 por hora en total.
- **Sesiones.** 24 h como máximo y sin contar la suspensión. Los 2160 h anteriores eran el límite del último intervalo abierto, no una medida.
- **GitHub.** Instantánea diaria (`github_download_snapshots`, 90 días) con delta del día, del periodo y por release.
- **Salud de ingesta.** `ingest_meta` (último lote aceptado) e `ingest_rejections` (recuento por hora y motivo, 10 días), sin IP ni contenido.
- **Despliegue.** Primero la migración `0004_telemetry_v3_product_metrics.sql`, después la ingesta, después el panel y por último la app de escritorio.

## 1. Decisión del responsable (29/11/2026, tarde)

- Conservar las 15 métricas y obtener automáticamente todas las que puedan recopilarse legítimamente sin consentimiento.
- Eliminar el seguimiento individual y los identificadores persistentes; agregar en el equipo.
- Sustituye expresamente el requisito anterior de aceptación obligatoria (que se retira: ya no existe un aviso sin opción de rechazo).
- Evitar, si es jurídicamente posible, publicar nombre, apellidos, domicilio y correo personales del desarrollador.
- No retrasar innecesariamente 1.0.12; no activar estadísticas reales ni publicar una política incompleta o engañosa.

## 2. Arquitectura v2

### 2.1 Cliente (`src-tauri/src/telemetry.rs`)

- **Sin identificadores.** No existe identificador de instalación, usuario, sesión ni equipo; no se usan hashes persistentes, identificadores rotatorios, IP ni huellas. Las columnas heredadas del formato v1 (`installation_id`, `id_day`, `session_*`) quedan siempre a NULL.
- **Agregación local diaria.** Contadores y categorías cerradas por **día UTC** (sin hora ni marcas de tiempo). Las medidas (duración de sesión, arranque, RAM, CPU) solo existen como **histogramas de 9 intervalos**; no se envían valores exactos ni sumas.
- **Solo días cerrados.** El día UTC en curso no sale del equipo hasta que termina (`SEND_LAG_DAYS = 1`). Consecuencia: un dispositivo envía como máximo un lote por categoría y día, y los datos de hoy aparecen en el panel a partir de mañana.
- **Contribución local limitada por periodo** para instalaciones activas: cada perfil aporta como máximo `active_installations/day = 1` por día UTC y `active_installations/month = 1` por mes natural (el primer día activo del mes), y `new_installations = 1` una sola vez. La memoria de lo ya aportado (`activity`: último día, último mes, ya contada) **nunca sale del equipo** y se conserva aunque se retire la participación, para no contar dos veces el mismo perfil; no contiene identificadores.
- **Separación técnica de categorías.** Cada lote es `automatic` u `optional` y solo contiene métricas de su categoría; hay un lote pendiente por categoría; oponerse borra solo lo automático y retirar el consentimiento solo lo opcional.
- **Transporte.** HTTPS obligatorio, cola SQLite limitada (32 MiB, 82 días), funcionamiento sin conexión, envíos agrupados (≤ 100 filas), reintentos con backoff de hasta 2 h, cierre con un intento acotado. El lote pendiente es inmutable y se reenvía con su mismo `batchId` (UUID v4 aleatorio) para que el servidor lo deduplique; tras el acuse (HTTP 202) se borra. Un lote sin acuse se reintenta como máximo **8 días** y después se descarta sin enviar (pérdida de datos aceptada frente al riesgo de duplicarlo cuando el servidor ya no recuerde su UUID).
- **Migración de perfiles v1** (`PRAGMA user_version` 2): se eliminan la cola y el lote pendiente v1 (con identificador y horas) sin enviarlos; los identificadores se borran; un **rechazo previo se conserva** (y, si aparece el régimen automático, se trata como oposición); una aceptación previa **no se reutiliza**, porque las condiciones cambian materialmente, y se vuelve a preguntar una vez. `NOTICE_REVISION` pasa a 2.

Contrato del lote (`schema: 2`): `{ schema, batchId, version, scope, events[] }`; cada fila `{ day, metric, key, value }` (contadores) o `{ day, metric, key, counts[9] }` (medidas). Nada más.

### 2.2 Recepción, D1 y panel (`services/analytics`)

- `contract.mjs` rechaza el formato v1 y cualquier campo identificativo (`installationId`, `userId`, `sessionId`, `deviceId`, `machineId`, `hostname`, `ip`, `email`, `hour`, `timestamp`, `samples`), métricas opcionales en lotes `automatic`, horas, días fuera de la ventana y duplicados.
- `migrations/0002_anonymous_aggregates.sql` elimina el esquema v1 y crea:
  - `analytics_totals(day, version, scope, metric, category, value, reports, c0..c8)`: cada lote se **suma al recibirlo** a la fila de su día; no se conservan filas por lote, así que no se puede reconstruir qué aportó cada envío. `reports` cuenta cuántos lotes contribuyeron.
  - `analytics_receipts(batch_id, payload_hash, received_day, receipt_nonce)`: solo para deduplicar reintentos; **10 días** de conservación; no guarda contenido ni datos del emisor.
- Presupuesto global diario (5.000 filas, 1.000 lotes), limitadores, transacción única y defensa en profundidad (`ingest` revalida el contrato).
- `readStats`: **umbral mínimo de publicación** de 3 lotes contribuyentes (configurable solo al alza, 3-20): por debajo, la cifra se devuelve como `suppressed`. Las versiones con menos de 3 aportaciones no se ofrecen como filtro. Sin consulta horaria.
- Panel: mismo diseño. Se retira el filtro «Últimas 24 horas», las medias de medidas se presentan como **aproximadas** (punto medio de cada intervalo; el último, abierto, por su límite inferior) y la tarjeta de instalaciones activas pasa a «Instalaciones activas (media diaria)», con el mes natural cuando el periodo lo cubre desde su primer día.

### 2.3 Publicación (`scripts/release/telemetry-regime.mjs`)

`legal-basis.json` (esquema 2) declara por métrica `external`, `automatic`, `automatic_candidate` u `optional`, y cuatro requisitos generales: `controllerIdentified`, `processorAgreement`, `privacyPolicyPublished`, `collectionAuthorized` (además, `docs/privacy.md` sin `[PENDIENTE]`).

| Situación | Build firmada |
| --- | --- |
| Falta algún requisito general (estado actual) | Sin endpoint de Analytics: inerte. Sin aviso, sin base local, sin envíos. La release puede firmarse. |
| Requisitos cumplidos, ninguna métrica acreditada como automática | Endpoint incrustado; las 14 métricas del cliente, solo con consentimiento. |
| Requisitos cumplidos y métricas `automatic` acreditadas con evidencia | Esas métricas, automáticas tras el aviso informativo; el resto, opcionales. |
| Manifiesto incoherente, métrica no elegible marcada como automática, automática sin acreditar o con requisitos pendientes | La build firmada falla. |

Esto no elimina bloqueos jurídicos: los convierte en un estado seguro (inerte) en lugar de un fallo de compilación, y sigue impidiendo cualquier activación no acreditada.

## 3. Análisis jurídico

### 3.1 Fuentes consultadas el 29/11/2026

- **LSSI** (BOE-A-2002-13758, texto consolidado; leído hoy): art. 2-4 (ámbito), art. 10.1 (información general: nombre o denominación social, residencia o domicilio, correo electrónico, NIF…), art. 22.2 (dirigido a «los prestadores de servicios»; consentimiento informado salvo almacenamiento o acceso técnico «al solo fin de efectuar la transmisión de una comunicación» o estrictamente necesario para un servicio «expresamente solicitado por el destinatario»), Anexo a) (servicios no remunerados «en la medida en que constituyan una actividad económica»).
- **CEPD, Directrices 2/2023 sobre el alcance técnico del art. 5.3 de la Directiva ePrivacy, v2.0 (7/10/2024)** (PDF oficial leído hoy): ap. 12 (la «información» incluye datos personales y no personales), ap. 32-33 (distribuir software que llama proactivamente a una API con información del equipo entra «claramente» en el art. 5.3), ap. 42 (identificadores de enrutamiento como la IP), ap. 44 (el uso local no es acceso mientras la información, «o cualquier derivación», no salga del equipo).
- **AEPD, «Uso de cookies para herramientas de medición de audiencia» (v. enero de 2024)** (PDF oficial leído hoy): exención del art. 22.2 LSSI solo para medición «estrictamente limitada» a la audiencia «del sitio o de la aplicación», en nombre exclusivo del editor, para «datos estadísticos anónimos», sin cotejo ni cesión; lista cerrada de mediciones (audiencia; tiempo de carga agregado por hora; tiempo dedicado, acciones de los usuarios —clics, selecciones— y otras agregadas diariamente); «cualquier otro tratamiento» requiere consentimiento; garantías: informar (p. ej. en la política), vida útil de 13 meses sin prórroga, conservación máxima de 25 meses, revisión periódica y, con proveedor, contrato del art. 28 RGPD que prohíba reutilizar los datos.
- **CEPD, Directrices 01/2025 sobre seudonimización**: consulta pública cerrada (17/1-14/3/2025); no he localizado una versión final adoptada. El CEPD no ha publicado unas directrices finales de anonimización; la referencia sigue siendo el Dictamen 05/2014 del GT29 (WP216), que no he vuelto a leer hoy.
- **RGPD** (Reglamento (UE) 2016/679): EUR-Lex no respondió hoy; se citan cdo. 26, 30 y art. 2.2.c, 4.1, 4.2, 4.5, 6, 7, 11 y 13 según el texto oficial (DOUE L 119) ya consultado el 28-29/11 para la versión anterior de este documento.
- **Cloudflare** (leído hoy): cabeceras `CF-Connecting-IP`/`X-Forwarded-For`; `request.cf` (país, ciudad, ASN… disponibles para el Worker); Workers Logs (Free: 3 días si se activan; en el despliegue están desactivados); `wrangler tail` (en directo, no almacena); métricas agregadas por Worker (hasta 3 meses; no consta si dependen de la observabilidad); limitador nativo (clave elegida por el desarrollador, local por ubicación, aproximado, periodos de 10 o 60 s; no consta dónde ni cuánto se guardan los contadores); D1 Time Travel 7 días en Free; DPA de clientes v6.4 (aplica cuando Cloudflare actúa como encargado; forma parte del acuerdo self-serve y se describe como efectivo al firmarse o aceptarse —**no consta de forma literal su incorporación automática a una cuenta Free**—; SCC y DPF); política de privacidad (Cloudflare es responsable de los «Network Data» que observa para operar y proteger su red; no publica un plazo fijo de conservación de esos registros).

### 3.2 Distinciones

| Concepto | Aplicación en Duovra v2 |
| --- | --- |
| **Dato personal** (art. 4.1, cdo. 30) | La **dirección IP** de cada envío (y los metadatos de red asociados) mientras se transporta y se procesa en Cloudflare. Es dato personal del usuario para quien dispone de medios razonables de identificarlo (cdo. 26; jurisprudencia Breyer). |
| **Seudonimizado** (art. 4.5) | El formato v1 (UUID de instalación). **Eliminado** en v2. |
| **Anónimo** (cdo. 26) | Objetivo para los **totales diarios** almacenados: sin identificadores, fundidos con los de otros lotes, sin horas y con publicación limitada por umbral. No se afirma anonimato absoluto: con muy pocos usuarios, un total diario puede corresponder a una sola persona, aunque nadie pueda vincularlo con ella sin información adicional; el umbral de 3 lo reduce en el panel, no en la base. |
| **Agregado** | Los totales del panel. Agregado no implica anónimo por sí solo. |
| **IP en el transporte** | Inevitable para entregar la petición. La ven Cloudflare (como encargado del Worker y como responsable de sus Network Data) y el Worker (`CF-Connecting-IP`), que la usa solo como clave efímera del limitador. No se guarda en D1 ni se registra (observabilidad desactivada), no se combina con el contenido y no genera estadísticas. **Es un tratamiento de datos personales**, aunque sea breve. |
| **Acceso al equipo** (art. 5.3 ePrivacy / 22.2 LSSI) | Existe en todas las métricas del cliente: la aplicación genera información derivada del equipo y la envía a un servidor (CEPD 2/2023, ap. 33 y 44). Se aplica aunque la información no sea dato personal (ap. 12). **Anonimizar no lo evita.** |
| **Exenciones de consentimiento** | Art. 22.2 LSSI: transmisión de una comunicación o estrictamente necesario para un servicio solicitado. La AEPD encuadra en la segunda la medición de audiencia que cumple sus condiciones. Ni el interés legítimo ni el carácter agregado o anónimo crean una exención distinta. |
| **Identificación del responsable** | Art. 13.1.a RGPD (si hay tratamiento de datos personales) y art. 10 LSSI (si Duovra es un prestador de servicios de la sociedad de la información). Ver 3.5. |

### 3.3 Base jurídica y consentimiento por métrica

- **Métricas candidatas al régimen automático** (aperturas, instalaciones nuevas, instalaciones activas, mensajes, duración de sesiones, tiempo de arranque, familias de modelos, funciones): encajan en la lista de la AEPD (audiencia, tiempo dedicado, acciones/selecciones, tiempo de carga). El acceso al equipo podría quedar exento del art. 22.2 LSSI **si se acreditan todas las condiciones**: aplicación por analogía a una aplicación de escritorio (la guía cita sitios web y aplicaciones móviles), información previa al usuario con identificación del responsable, contrato del art. 28 con Cloudflare con prohibición de reutilización, revisión periódica. Para el tratamiento de la IP en el transporte, la base del RGPD sería el interés legítimo (art. 6.1.f) con su ponderación documentada; el interés legítimo **no** sustituye por sí solo al art. 22.2. Mientras no se acredite, solo pueden recopilarse con consentimiento.
- **Métricas opcionales** (idioma, RAM, CPU, cierres inesperados, códigos de errores internos, operaciones fallidas): no figuran en la lista de la AEPD → consentimiento (art. 22.2 LSSI; art. 6.1.a RGPD para la IP del envío). El consentimiento debe ser libre: rechazar no limita ninguna función, con aceptación y rechazo equivalentes (art. 4.11 y 7.4 RGPD).
- **Descargas de GitHub**: fuente externa agregada; no accede a equipos ni trata datos personales.
- **Aviso informativo**: cumple el deber de información; **no es base jurídica ni consentimiento** y no se registra como tal.

### 3.4 ¿Está Duovra sujeta a la LSSI?

- El art. 22.2 se dirige a los **prestadores de servicios de la sociedad de la información**. Según el Anexo a), lo son también los servicios no remunerados por sus destinatarios **en la medida en que constituyan una actividad económica** para el prestador.
- Actividad efectiva observada: aplicación gratuita y de código abierto, sin publicidad, sin venta ni suscripción, distribuida en GitHub, con web en Vercel y una **sección de apoyo económico voluntario** en la web (publicada en 1.0.10). No he encontrado ingresos u otra contraprestación.
- Conclusión prudente: **no puede descartarse con seguridad** que la LSSI sea aplicable. Las donaciones y la vocación de difundir un producto podrían interpretarse como actividad económica; no conozco un criterio oficial que lo resuelva para este supuesto, y no invento una excepción. Además, la obligación del art. 5.3 de la Directiva ePrivacy, que el art. 22.2 LSSI transpone, protege el equipo del usuario con independencia del carácter del proyecto. **Por eso la arquitectura se diseña como si el art. 22.2 fuera aplicable**: ninguna métrica se recopila sin consentimiento salvo las acreditadas bajo la exención de la AEPD.
- Si la LSSI es aplicable, el art. 10.1 exige poner a disposición, entre otros, **nombre o denominación social, residencia o domicilio y correo electrónico**. Esta obligación no depende de Analytics, sino de la condición de prestador (web, servicio de reportes, Analytics).

### 3.5 Privacidad del desarrollador: ¿puede evitarse publicar su identidad?

1. **Tratamiento personal residual inevitable.** Cualquier servicio en red operado por el desarrollador recibe la IP de quien lo usa. En Analytics v2 la IP solo se usa unos segundos como clave del limitador, pero sigue siendo un tratamiento de datos personales del que el desarrollador es responsable (decide medios y fines). Lo mismo ocurre, con más intensidad, en el **servicio de reportes** (texto libre y capturas que pueden contener datos personales, publicados como incidencias de GitHub, e IP en su limitador) y en la **web** (Vercel Analytics y Speed Insights).
2. **Art. 13.1.a RGPD.** Exige facilitar «la identidad y los datos de contacto del responsable». Para una persona física, la identidad es su nombre: **un alias o la marca «Duovra» no sustituyen esa identidad**. No existe una excepción para proyectos gratuitos o personales (la excepción doméstica del art. 2.2.c no cubre la distribución pública de software y servicios), y el art. 11 RGPD reduce obligaciones de identificar a los interesados, no las de información del responsable.
3. **Qué sí puede evitarse:**
   - **Correo personal:** basta un **correo específico de contacto y privacidad** (p. ej. un buzón dedicado a Duovra) que se atienda de verdad.
   - **Domicilio particular:** el art. 13 RGPD pide «datos de contacto», no una dirección postal; un correo dedicado es suficiente para el RGPD. La dirección solo sería exigible por el **art. 10 LSSI**, y solo si Duovra es prestador de servicios de la sociedad de la información (incertidumbre del apartado 3.4). En ese caso, el texto admite «residencia o domicilio o, en su defecto, la dirección de uno de sus establecimientos permanentes en España»; no he verificado que un apartado de correos o un domicilio de notificaciones cumpla ese requisito y no lo afirmo.
   - **Otros datos** (teléfono, NIF): el NIF solo lo exige el art. 10.1.e LSSI si esta se aplica.
4. **Conclusión:** con la arquitectura actual **no es jurídicamente posible** que Duovra trate datos personales (aunque sea solo la IP) sin identificar al responsable. Mientras esa identificación no exista, ninguna estadística del cliente puede activarse legítimamente, y el mismo problema afecta ya a los reportes y a la web.

**Alternativas concretas (decisión del responsable, antes de publicar):**

| Opción | Qué se publica | Efecto |
| --- | --- | --- |
| A. Identificarse como persona física con datos mínimos | Nombre y apellidos + correo específico de Duovra. Sin domicilio salvo que se concluya que la LSSI es aplicable. | Desbloquea Analytics (opcionales) y regulariza reportes y web. Es la vía más rápida. |
| B. Constituir una persona jurídica (p. ej. una asociación o una sociedad) como responsable | Denominación, domicilio social y correo de la entidad. El nombre del desarrollador puede figurar en registros públicos de la entidad (p. ej. como representante). | Minimiza la exposición personal, pero exige trámites, tiempo y posibles costes; retrasa 1.0.12. No se ha creado ninguna entidad. |
| C. Publicar 1.0.12 con Analytics inerte | Nada nuevo sobre Analytics. | Release sin estadísticas del cliente (solo descargas de GitHub). **No resuelve** las obligaciones ya existentes de reportes y web, que conviene regularizar o suspender. |
| D. Suspender también los servicios con datos personales | — | Retirar el envío de reportes (o redirigirlos a incidencias que el usuario abre por sí mismo en GitHub, donde GitHub es responsable) y desactivar Vercel Analytics/Speed Insights de la web. Combinable con C para no publicar identidad. |

La recomendación técnica, si el objetivo es no retrasar 1.0.12 sin publicar la identidad, es **C + D** ahora y **A o B** cuando se decida activar Analytics. Requiere confirmación del responsable y, en caso de duda, asesoramiento jurídico.

### 3.6 Otras obligaciones independientes de Analytics

| Servicio | Tratamiento | Obligaciones |
| --- | --- | --- |
| Reportes (`duovra-bug-reports`) | Texto libre, metadatos técnicos y captura opcional elegidos por el usuario; se publican como incidencias de GitHub; IP como clave del limitador; capturas en D1 | Información del art. 13 (identidad y contacto del responsable, finalidad, base —probablemente la ejecución de lo solicitado o el consentimiento al enviar—, destinatario GitHub, conservación, transferencias), aviso de que lo enviado puede ser público, contrato con Cloudflare. Hoy no existe política para este servicio. |
| Actualizaciones | El actualizador consulta `latest.json` y descarga desde GitHub Releases; GitHub recibe la IP | Es una comunicación técnica solicitada por el usuario (art. 22.2 LSSI, servicio solicitado); conviene informar en la política. GitHub trata los datos como responsable propio. |
| Web (Vercel) | Alojamiento, Vercel Web Analytics y Speed Insights | Política de privacidad y, si la LSSI es aplicable, aviso legal del art. 10. Las analíticas de la web requieren su propio análisis de consentimiento o exención. **La web no publica hoy una política de privacidad.** |
| Panel privado (Google) | Inicio de sesión del propio responsable | Afecta solo a la cuenta del responsable; no hay datos de usuarios. |

## 4. Las 15 métricas en v2

Leyenda de régimen: **Externa** · **Candidata automática** (recopilable sin consentimiento solo tras acreditar la exención de la AEPD; hasta entonces, opcional) · **Opcional** (consentimiento).

| # | Métrica (nombre v2) | Régimen | Método e información local | Transmitido | Granularidad y precisión | Riesgo de identificación | Base y consentimiento | Limitaciones |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Descargas de GitHub | Externa | API pública de GitHub en el servidor; nada en el equipo | Nada desde el equipo | Total acumulado en el momento de la consulta | Ninguno | No aplica; sin consentimiento | Incluye descargas repetidas y de actualizaciones; sin serie histórica |
| 2 | Aperturas | Candidata automática | +1 al hidratar la interfaz | `opens/total` por día | Recuento exacto por día UTC | Bajo | Exención AEPD (audiencia) si se acredita; si no, consentimiento | Excluye procesos auxiliares |
| 3 | Instalaciones nuevas → **«Perfiles que aportan por primera vez»** | Candidata automática | Marca local `installed` | `new_installations/total = 1` una vez por perfil | Recuento por día | Bajo | Ídem | No es la fecha real de instalación; una reinstalación limpia vuelve a contar; un perfil que nunca participa no cuenta |
| 4 | Instalaciones activas → **«Instalaciones activas por día» y «por mes natural»** | Candidata automática | Último día y mes aportados (local) | `active_installations/day = 1` (1 por día) y `/month = 1` (1 por mes) | Exacta por día y por mes **bajo el supuesto** de que el perfil local se conserva; el panel muestra la **media diaria** del periodo y el mes natural solo si el periodo lo cubre desde el día 1 | Bajo (un 1 por lote, sin identificador) | Ídem | No hay usuarios únicos de periodos arbitrarios (no se suman días). Borrar el perfil o reinstalar en limpio puede contar dos veces en el mismo día/mes; el lote se envía al día siguiente: un perfil que no vuelve a abrirse no aporta ese día |
| 5 | Modelos utilizados | Candidata automática | Familia cerrada al iniciar turno | `models/<familia>` | Recuento por día | Bajo; categorías raras suprimidas por el umbral | Ídem (selecciones) | Sin alias ni modelo exacto; desconocidos → `other` |
| 6 | Mensajes enviados | Candidata automática | +1 al iniciar turno o steering confirmado, sin texto | `messages/total` | Recuento por día | Bajo | Ídem (acciones) | Una cola aún no iniciada no cuenta |
| 7 | Duración de sesiones | Candidata automática | Segundos monotónicos; punto de control periódico | Histograma de 9 intervalos (60 s … 8 h, abierto) | Media **aproximada** (puntos medios) y percentiles por intervalos | Bajo | Ídem (tiempo dedicado) | Incluye inactividad; se atribuye al día de inicio; pérdida máxima de un intervalo en cierres no limpios |
| 8 | Funcionalidades utilizadas | Candidata automática | Identificadores estáticos de función | `features/<función>` | Recuento por día | Bajo; categorías raras suprimidas | Ídem (acciones) | Solo puntos instrumentados |
| 9 | Idioma | Opcional | ES/EN al empezar y al cambiar | `language/<es|en>` | Recuento por día | Bajo | Consentimiento | Observaciones, no usuarios |
| 10 | Tiempo de arranque | Candidata automática | Reloj monotónico del WebView | Histograma (250 ms … 32 s) | Aproximada por intervalos; diaria (la AEPD admitiría horaria) | Bajo | Ídem (tiempo de carga) | No incluye el arranque del sistema |
| 11 | Consumo de RAM | Opcional | Working set del proceso propio y de los procesos de Duovra | Histograma por componente (32 MiB … 4 GiB) | Aproximada por intervalos | Bajo (sin datos del equipo) | Consentimiento | Sin muestras si el componente no es medible |
| 12 | Consumo de CPU | Opcional | Tiempo de CPU del proceso propio / tiempo de pared / núcleos (el nº de núcleos no se envía) | Histograma por componente (1 % … 90 %) | Aproximada por intervalos | Bajo | Consentimiento | Aproximación agregada |
| 13 | Cierres inesperados | Opcional | Sesión sin cierre limpio detectada en la apertura siguiente | `unexpected_closes/unclean` | Recuento por día | Bajo | Consentimiento | Incluye apagados y cierres forzados; no son crashes confirmados |
| 14 | Códigos de errores internos | Opcional | Categoría cerrada | `errors/<categoría>` | Recuento por día | Bajo | Consentimiento | Nunca mensajes ni trazas; no exhaustivo |
| 15 | Operaciones fallidas | Opcional | Familia cerrada | `failed_operations/<familia>` | Recuento por día | Bajo | Consentimiento | Cancelar no cuenta como fallo |

**Pérdidas de precisión declaradas:** sin horas; medias de medidas estimadas por intervalos; instalaciones activas sin conteo único de periodos arbitrarios; datos del día en curso visibles al día siguiente; cifras con menos de 3 aportaciones ocultas; lotes no confirmados en 8 días descartados. Ninguna métrica queda desactivada: todas tienen una vía lícita (consentimiento) y 8 pueden pasar a automáticas cuando se acredite la exención.

## 5. Riesgos residuales

- **IP en el transporte y limitador** (apartado 3.2). Cloudflare puede conservar metadatos de red bajo su propia política sin plazo publicado. Mitigación: observabilidad, Logpush y Tail Workers desactivados; la IP no se escribe ni se combina con el contenido.
- **`batchId`**: aleatorio, uno por lote, sin relación entre lotes; vive en el equipo hasta el acuse (≤ 8 días) y en `analytics_receipts` 10 días junto al hash del contenido. Quien conociera el contenido exacto de un lote podría confirmar que llegó; no permite vincular lotes entre sí ni con una persona.
- **Correlación por contenido o por momento de llegada**: un mismo dispositivo envía como mucho un lote por categoría y día; la IP no se almacena y los totales se funden al recibirlos, de modo que la base no conserva la secuencia. Durante la recepción, Cloudflare ve IP y hora de cada petición.
- **Pocos usuarios**: con muy poca audiencia, un total diario puede proceder de un solo perfil. El umbral de 3 lo oculta en el panel y la API; D1 sí lo conserva (sin identificadores) hasta 82 días.
- **Manipulación**: la recepción es pública y no autentica instalaciones; cualquiera puede fabricar lotes válidos o inflar «instalaciones activas». Mitigación: limitadores por IP (10/min) y global (120/min), presupuesto diario, validación estricta y recepción cerrada por defecto. No es una prueba de autenticidad; no se usa la IP para recuperar funciones eliminadas.

## 6. Cloudflare: tratamiento por capa

| Capa | Qué se trata | Estado en Duovra |
| --- | --- | --- |
| Red y proxy (Cloudflare como responsable de sus Network Data) | IP, cabeceras, metadatos de conexión, puntuación de amenazas | Inevitable. Fuera del control del Worker. |
| Cabeceras al Worker | `CF-Connecting-IP`, `X-Forwarded-For`, `request.cf` (país, ciudad, ASN…) | El Worker solo lee `CF-Connecting-IP` para el limitador; no lee `request.cf`. |
| Rate limiting | Clave = IP, ventanas de 60 s, local a cada ubicación | Necesario para frenar abusos; no consta el almacenamiento de los contadores. |
| D1 | Totales, recibos (10 días), presupuesto | Sin IP ni identificadores. Time Travel 7 días. |
| Workers Logs / observabilidad / Logpush / Tail | — | Desactivados (`observability.enabled = false`); `wrangler tail` solo en directo y no se usa en producción. |
| Métricas del panel de Cloudflare | Recuentos agregados por Worker (hasta 3 meses) | Agregados de Cloudflare, sin acceso a IP desde la cuenta. |
| Errores | — | El Worker devuelve 503 sin registrar cuerpo, IP ni error SQL. |
| DPA y transferencias | — | **Pendiente de confirmar** la aceptación del DPA v6.4 en la cuenta (no consta su incorporación automática a Free) y la base de transferencias (SCC/DPF). |

Coste: 0 €/mes (Workers Free, D1 Free).

## 7. Validación (29/11/2026, tarde)

| Prueba | Resultado | Evidencia |
| --- | --- | --- |
| Contratos Node (Worker 13, Google 5, modelo del panel 12, endpoints 3, régimen 6, configuración 6) | 45/45 | `node --test …` |
| Worker con SQL real: rechazo del formato v1 y de campos identificativos, agregación al recibir, imposibilidad de reconstruir lotes, IP ausente de D1, umbral, mes natural, presupuesto, concurrencia, retención de totales y recibos | Incluido en 13/13 | `services/analytics/worker.test.mjs` |
| Smoke del panel en Edge (móvil 390×844, sin filtro horario, ES/EN, sin caché, cierre de sesión) | Correcto | `services/analytics/dashboard/browser.test.mjs` |
| Vitest (suite completa) | 346/346 | `npx vitest run` |
| TypeScript | 0 errores | `npx tsc --noEmit` |
| QA visual del aviso (solo opcionales y mixto; ES/EN; Dominó, Menta, Violeta, alto contraste; 8 tamaños/escalas; redimensionado; teclado; Escape; opciones de igual tamaño y estilo; lima exacta `rgb(196, 242, 90)`; política) | 258/258 | `output/qa/telemetry-notice/2026-11-29T15-21-02/` |
| Rust en GitHub Actions (suite completa, incluido el extremo a extremo cliente real ↔ Worker real con SQL de producción por loopback) | Ver apartado 8 | PR #24 |
| Producción: D1 vacía antes de migrar (0 lotes, 0 eventos, 0 presupuesto); migración 0002 aplicada; Workers v2 desplegados; ingestión 503; panel 302/403 sin sesión; ingestión en el panel 404; tablas v1 eliminadas | Correcto | `wrangler d1 execute`, `curl` |

## 8. Rust en GitHub Actions (PR #24, commit cb18c5b)

- `cargo test --lib`: **219/219**, 0 fallos, 2 mediciones `#[ignore]` (run 46278488439). Incluye las 22 pruebas unitarias del cliente v2 (sin identificadores en los lotes y lotes no vinculables, contribución 1/día y 1/mes, solo días cerrados, histogramas, caducidad del lote pendiente, migración v1, separación automático/opcional, aviso que no es consentimiento, oposición, cambio material) y `telemetry::e2e_tests::el_cliente_real_y_el_worker_real_comparten_contrato_reintento_y_revocacion` (cliente Rust real ↔ Worker real con las migraciones 0001+0002 sobre SQLite por loopback: 503 inyectado y reintento idéntico aceptado una vez, ningún lote rechazado, claves `batchId/events/schema/scope/version`, instalaciones activas 1/1, un recibo por lote aceptado, revocación con cola vacía).
- Paso «Pruebas del cliente de telemetría»: 27/27.
- Build sin firmar: correcta.
- Intermitencia ajena: en el primer intento falló `qa_isolation::tests::el_puente_cdp_autentica_y_sirve_una_sola_sesion` (límite de 4 s en el runner); pasó al repetir el job sin cambios. No se modificó.

No verificado: CPU por petición frente al límite de 10 ms (sin `tail`), instalación PWA en iPhone, artefactos firmados en Windows Sandbox con la build v2.

## Histórico — diseño v1 y aceptación obligatoria (sustituidos el 29/11/2026)

> Todo lo que sigue describe el diseño anterior (identificador de instalación, granularidad horaria, régimen de consentimiento y, por la mañana del 29/11, aceptación obligatoria). Se conserva como evidencia; **no describe el comportamiento actual**.

Estado (29/11/2026): **Analytics forma parte del lanzamiento público de 1.0.12**; no se aplaza a otra versión. Cliente, Worker, D1, dashboard y política están preparados en local; la infraestructura de producción (fase C de [release-1.0.12-plan.md](historico/release-1.0.12-plan.md)) aún no se ha desplegado y requiere autorización. La build firmada no puede generarse sin el endpoint de producción (`scripts/release/production-endpoints.mjs`) ni con un régimen jurídico incoherente o no acreditado (`scripts/release/telemetry-regime.mjs`). La [política pública](privacy.md) debe completarse con los datos del responsable antes de abrir la recepción.

**Cambio de requisitos (29/11/2026).** El objetivo pasa a ser la recopilación **automática y obligatoria** de las 15 métricas, con un aviso informativo mostrado una vez, *en la medida en que exista una base jurídica válida*. El cliente, el frontend, Ajustes, la política y la release quedan preparados para un **régimen por métrica** (automático o con consentimiento). Tras la revisión de fuentes oficiales (apartado «Régimen jurídico por métrica»), ninguna métrica del cliente tiene hoy acreditada una base que permita recopilarla sin consentimiento, así que la activación automática en producción **permanece bloqueada** y 1.0.12 funciona, si se publica así, con el régimen de consentimiento: Analytics operativo desde el lanzamiento, todas las métricas conservadas y ninguna automática hasta acreditarla. Ver «Modelo de recopilación por régimen».

### Arquitectura y límites

React comunica exclusivamente eventos tipados a Rust mediante IPC. El motor Rust registra contadores y sumas/muestras por categoría y periodo UTC; las mediciones de rendimiento emplean histogramas de intervalos cerrados. La cola SQLite independiente del workspace conserva un lote inmutable pendiente con UUID v4; se reintenta con el mismo UUID para deduplicar. Cada 15 minutos se intenta enviar por HTTPS, con backoff hasta dos horas tras fallos. Cierre: intento acotado y no se da por entregado un lote sin HTTP 202. La aplicación no depende del servidor. Se excluyen QA, debug, desarrollo y perfiles no productivos. Sin endpoint y decisión afirmativa no se generan identificadores ni eventos.

El Worker recibe exclusivamente POST /api/v1/ingest, valida campos, versiones, categorías, fechas, tamaños y valores, aplica limitadores de IP y servicio y escribe el lote con sus filas de forma transaccional. D1 compara hash canónico para aceptar el reenvío exacto y rechaza un UUID reutilizado con contenido diferente. GET /api/v1/stats solo acepta JWT de Access con firma RS256, audiencia, emisor, caducidad y correo autorizado; no acepta cabeceras de identidad no verificadas. El panel PWA usa exclusivamente la API del mismo origen, sin almacenar datos privados en cachés o service worker. El dashboard agrega consultas de las métricas, no expone UUIDs ni filas individuales.

### Catálogo y decisión jurídica

Definiciones técnicas de las métricas. El régimen jurídico de cada una (automático o con consentimiento) y su fundamentación están en «Régimen jurídico por métrica»; la columna «Base / limitación» describe el régimen vigente mientras no se acredite el automático. Las comunicaciones técnicas indispensables (operaciones solicitadas con proveedores, actualizador, reportes explícitos, transporte de red) son separadas y no justifican Analytics.

| Métrica | Definición y cálculo | Base / limitación |
| --- | --- | --- |
| Descargas GitHub | Suma de download_count de assets de releases públicas mediante API GitHub; sin serie histórica local | Datos agregados públicos; no corresponde a terminales ni personas únicas. Incluye descargas repetidas, actualizaciones y assets auxiliares. No se filtra por fecha o versión de telemetría. |
| Aperturas | Una sesión de UI lista por proceso principal participante | Consentimiento; no equivale a actividad sostenida; excluye auxiliares. La primera aceptación puede contar como apertura. |
| Instalaciones activas únicas | COUNT DISTINCT de UUID de participación con eventos en el intervalo | Consentimiento; aproximación a instalaciones activas, no usuarios únicos. Ausencia de lote no demuestra inactividad. |
| Nuevas instalaciones | Creación de UUID al empezar participación | Consentimiento; no es fecha real de instalación. Actualizaciones y reinstalaciones que preservan perfil no generan un ID nuevo; revocación, borrado de perfil o reinstalación limpia pueden generar otro. |
| Modelos | Familias cerradas de modelo seleccionado/resuelto al iniciar turno | Consentimiento; no identifica modelo exacto utilizado o alias arbitrario; desconocidos se agrupan en other. |
| Mensajes | Contador al iniciar turno y steering confirmado, sin acceder al texto | Consentimiento; cola aún no iniciada no cuenta; reenvío confirmado cuenta como nuevo mensaje. |
| Sesiones | Segundos monotónicos transcurridos desde UI lista/consentimiento hasta cierre; checkpoint periódico para cierres no limpios | Consentimiento; incluye tiempo abierto/inactivo; pérdida máxima aproximada de un intervalo en un cierre no limpio; se atribuye al periodo de comienzo. No es tiempo frente a la pantalla. |
| Funciones | Recuentos de acciones y aperturas seleccionadas mediante identificadores estáticos | Consentimiento; uso observado de puntos instrumentados, no inventario exhaustivo de cada interacción. |
| Idioma | Idioma ES/EN al comenzar y al cambiar | Consentimiento; distribución de observaciones, no nacionalidad ni localización. |
| Arranque | Tiempo monotónico desde inicio del documento WebView hasta hidratación de interfaz con consentimiento anterior | Consentimiento; no incluye arranque del SO o creación previa del proceso. No se toma retrospectivamente al aceptar por primera vez. |
| RAM | Working set aproximado en MiB del proceso backend propio, muestreo periódico; media ponderada por muestras | Consentimiento; WebView y agentes quedan sin muestra si no hay medición aislada acreditada. No sumar ceros ficticios ni identificar procesos personales. |
| CPU | Delta de tiempo CPU del backend propio dividido por tiempo de pared y capacidad lógica | Consentimiento; porcentaje aproximado agregado, no monitor global. No representa toda la aplicación si faltan componentes. |
| Cierres inesperados | Marcador de sesión previa sin cierre limpio detectado en apertura siguiente | Consentimiento; incluye cierres forzados, pérdida de energía y posibles fallos, no crashes confirmados. |
| Errores internos | Recuentos por categorías cerradas de error instrumentadas | Consentimiento; jamás textos, excepciones o trazas. No exhaustivo. |
| Operaciones fallidas | Recuentos de fallos de operaciones instrumentadas, por familia cerrada | Consentimiento; cancelación normal no equivale a fallo; cobertura según operación. |

La fecha UTC y versión pública son dimensiones, no métricas adicionales. Las medias son suma / número de observaciones, no media de medias. Las medianas y P95 aproximadas emplean histogramas de 9 cubetas, con umbral mínimo de muestra; los intervalos no deben presentarse como valores exactos. La resolución temporal se limita a cubetas UTC, nunca marcas precisas de cada interacción. Un filtro puede incluir periodos parciales; no implica cobertura continua. No se obtiene crecimiento cuando no hay referencia válida o la referencia es cero.

Referencias jurídicas consultadas el 28/11/2026:

- RGPD: https://eur-lex.europa.eu/eli/reg/2016/679/oj
- LSSI: https://www.boe.es/buscar/act.php?id=BOE-A-2002-13758
- AEPD, herramientas de medición de audiencia: https://www.aepd.es/guias/guia-cookies-analiticas-externas.pdf
- CEPD, directrices finales 2/2023: https://www.edpb.europa.eu/documents/guideline/guidelines-22023-on-technical-scope-of-art-53-of-eprivacy-directive_en

La decisión es conservadora, no una certificación jurídica. Antes del despliegue deben resolverse identidad/contacto del responsable, derechos, información del art. 13, DPA/transferencias, evaluación de riesgos y configuración real de Cloudflare.

### Esquema y seguridad

Fuentes normativas del contrato: src-tauri/src/telemetry.rs y services/analytics/contract.mjs. Lote máximo 100 filas, 32 KiB de JSON, UUID aleatorio v4 de lote e instalación, versión en allowlist pública, fecha/hora UTC y métrica/categoría cerradas. Los contadores y muestras son enteros limitados; no hay atributos adicionales, texto libre ni nombres de modelo. Las cubetas de rendimiento permiten distribuir valores sin enviar muestras individuales. Las categorías de errores/operaciones no incorporan sus mensajes. La versión debe ampliarse explícitamente al preparar una release nueva. La recepción pública no autentica instalaciones: cualquiera que reproduzca el contrato puede fabricar eventos, generar UUIDs o rotar IP; los límites, validación, deduplicación y cierre por defecto reducen abuso, no constituyen prueba de autenticidad. No se distribuye ningún secreto administrativo.

### Conservación

La retención máxima objetivo es 90 días. Se limita el almacenamiento vivo a 82 días UTC y se ejecuta purga cada 15 minutos para dejar margen a los siete días de recuperación D1 Free. Se eliminan filas y lotes/identificadores antiguos; las consultas excluyen datos expirados aun antes del cron. No se conservan agregados históricos separados. La cola local usa la misma ventana. Revocar borra datos pendientes y el UUID de participación local; no puede retirar peticiones que ya hayan llegado al servidor. La recuperación de un backup antiguo requiere purgar de nuevo antes de reabrir la recepción. No activar exportaciones, backups adicionales, logs de peticiones ni trazas. Un equipo apagado no puede purgar su disco hasta el siguiente inicio; una interrupción prolongada de infraestructura puede impedir cumplir el objetivo, y debe tratarse como incidente.

### Despliegue inicial previsto (histórico; sustituido por el procedimiento definitivo)

1. Crear una cuenta/proyecto Free y una D1 dedicada, distintos de reportes y actualizaciones. Usar entornos y bases separados para pruebas/producción; no copiar datos reales a desarrollo.
2. Generar dashboard con node services/analytics/dashboard/build.mjs. Copiar wrangler.example.jsonc a wrangler.jsonc local ignorado, configurar ID de D1 y dominio administrado. Mantener workers_dev y preview_urls desactivados y run_worker_first activado; servir solo dashboard/dist. No publicar assets por separado.
3. Configurar Google como IdP de Cloudflare Zero Trust. Crear aplicación Access para todo el dominio con Allow exclusivamente al correo autorizado y sesión de duración limitada. Excluir únicamente /api/v1/ingest mediante política específica de bypass; Worker acepta solo POST en esa ruta. No usar comodines que excluyan endpoints privados.
4. Configurar ACCESS_ISSUER, ACCESS_AUDIENCE y ACCESS_EMAIL_ALLOWLIST (un único correo). No incluir credenciales en Git. Si se necesita token GitHub, configurarlo como secreto de lectura exclusivamente; la API pública funciona sin token dentro de su cuota.
5. Aplicar migraciones mediante Wrangler a base local primero. Verificar JWT correcto e incorrecto, acceso sin login a todos los assets/API, dominio alternativo, logout, cachés no-store, tamaño de solicitud, cron y cuota real. Configurar observabilidad sin IP ni payloads; revisar registros de Access, WAF, Workers y contratos. No exportar registros personales.
6. Completar y publicar la política de privacidad; documentar el procedimiento de derechos y transferencias. Mantener INGEST_ENABLED=false hasta resolver esos requisitos. Después, solo mediante autorización expresa, habilitar recepción y fijar STUDIO_TELEMETRY_ENDPOINT en la compilación de distribución revisada. El empaquetador actual elimina esta variable heredada, por lo que incluso un entorno con una configuración antigua no activará accidentalmente Analytics. La activación requerirá cambio explícito y revisión del proceso de release.
7. Probar extremo a extremo con identidad sintética y navegador aislado; verificar que la instalación personal no se toca. No habilitar en producción ni publicar artefactos desde esta misión.

### Capacidad Free

Límites consultados el 28/11/2026: Workers 100.000 solicitudes/día y 10 ms CPU por HTTP; D1 5 millones de filas leídas y 100.000 escritas/día, 500 MB por base, recuperación de 7 días. Access Free hasta 50 usuarios (aquí solo uno). El dominio puede tener coste si no existe ya uno adecuado; no se contrata ninguno. Los límites son compartidos por cuenta/plan y pueden cambiar.

> Sustituido por el apartado 0 («Capacidad»): esta estimación y el presupuesto de 5.000 filas corresponden a 1.0.12.

Estimación ilustrativa, no medición: 4 horas de uso por día, hasta 16 lotes, 6 filas por lote de media, unas 21 escrituras contabilizadas incluyendo índices por lote (3 por fila de evento y 3 por lote). Para purga en régimen estable se estima otro volumen equivalente de escrituras, antes de consultas, reintentos y otros servicios.

| Instalaciones participantes/día | Solicitudes de recepción/día | Escrituras estimadas incl. purga/día |
| ---: | ---: | ---: |
| 10 | 160 | 6.720 |
| 50 | 800 | 33.600 |
| 100 | 1.600 | 67.200 |
| 500 | 8.000 | 336.000 |
| 1.000 | 16.000 | 672.000 |

La capacidad efectiva depende de actividad, categorías, lotes vacíos omitidos, índices, lecturas agregadas, tamaño del JSON y CPU. La recepción impone además un presupuesto global transaccional de 5.000 filas de eventos y 1.000 lotes nuevos por día UTC, configurable a la baja. En el escenario ilustrativo, 50 participantes generan 4.800 filas y 800 lotes; 100 o más superarían el límite y sus envíos se aplazarían mediante HTTP 429. Las cifras de la tabla superiores al límite representan demanda teórica, no capacidad admitida. Los reintentos idempotentes no consumen presupuesto de nuevos lotes. Los limitadores por ubicación no son una cuota global de D1. Medir meta.rows_read/rows_written, tamaño y CPU con fixtures antes de abrir producción; si se agotan recursos desactivar recepción, no contratar automáticamente un plan. Vigilar cron incluso cuando se alcance la cuota; reservar margen de purga.

Fuentes: https://developers.cloudflare.com/workers/platform/limits/ ; https://developers.cloudflare.com/d1/platform/pricing/ ; https://developers.cloudflare.com/d1/platform/limits/ ; https://developers.cloudflare.com/d1/reference/time-travel/ ; https://www.cloudflare.com/products/zero-trust/access/

### Mantenimiento y validaciones

Ejecutar pruebas de contrato, SQLite real en memoria, JWT sintético, dashboard, Rust y suite de Duovra. Conservar resultados en output/qa y docs/stability-1.0.12.md. No se consideran verificadas la instalación PWA en iPhone, la política Access real, la capacidad Free en producción ni las mediciones de impacto nativo sin ejecución acreditada. El código de pruebas no utiliza datos privados ni proveedores reales.

Validación local 28/11/2026: API 12/12, modelo de dashboard 10/10, smoke Edge aislado con viewport móvil 390×844 y datos sintéticos correcto (filtros diarios y horarios, comparativa previa, percentiles, ES/EN, navegación inferior, caché vacía y cierre de sesión). TypeScript correcto; Vitest 303/303. Actualización 28/11/2026 (relevo Claude Code): suite Rust integrada ejecutada con el arnés gestionado (`rust-compile` + `rust-run` sobre artefacto acreditado), 185/185, incluidas las 8 pruebas del cliente de telemetría (bucle real por loopback con reintento y revocación, cola en disco tras reinicio, presupuesto de páginas, consentimiento, lote inmutable, validación estricta, cubetas horarias, retención UTC y cierre no limpio, HTTPS obligatorio y exclusión de debug). Paquete de distribución sin firmar regenerado: el binario no contiene endpoint de telemetría, por lo que la aplicación publicada informa «no disponible» y no genera identificadores ni eventos. No se presentan cifras de rendimiento nativo: faltan mediciones A/B con el servicio habilitado en un recinto sintético.

El catálogo de versiones del servidor empieza en 1.0.12. Para versiones posteriores debe ampliarse la allowlist y migrar la cola local para conservar la versión original de filas acumuladas o descartar explícitamente la cola de la versión anterior; nunca relabelar eventos históricos. El tamaño de cola de esta versión está acotado por la cardinalidad de métricas/categorías por hora y la retención de 82 días, además del lote inmutable de 100 filas.

### Validación extremo a extremo local — 28/11/2026 (tarde)

Contrato comprobado entre el cliente Rust real y la recepción real, sin desplegar nada: `telemetry::e2e_tests::el_cliente_real_y_el_worker_real_comparten_contrato_reintento_y_revocacion` arranca `scripts/qa/analytics-loopback.mjs`, que ejecuta `services/analytics/worker.mjs` con su SQL de producción (`migrations/0001_initial.sql`) sobre SQLite en memoria y escucha solo en `127.0.0.1`. La ruta `GET /__qa/stats` pertenece al arnés, no al Worker. Ejecutada en la suite Rust acreditada (198/198, `rust-run` `output/qa/managed/preflight-20261128-122418-062-session.json`).

| Aspecto | Qué acredita la ejecución |
|---|---|
| Ausencia de recopilación previa | Con la decisión pendiente, un evento no produce envío, base local ni identificador. |
| Consentimiento | Tras aceptar, `ready` cuenta una apertura, el idioma y el arranque (histograma de 9 cubetas). |
| Reintento y deduplicación | El primer envío recibe un 503 inyectado; el reintento lleva el mismo lote byte a byte y el Worker lo acepta (202) una sola vez. |
| Validación de entradas | Ningún lote del cliente es rechazado por el Worker (sin 400/409/413/415). |
| Agregación | Mensajes (2), modelo, función, error, operación fallida, idioma, aperturas, RAM y CPU con muestras; una instalación activa. |
| Ausencia de datos personales | Cada lote solo contiene `batchId`, `events`, `installationId` y `version`, y cada evento solo `day`, `hour`, `metric`, `key`, `value`, `samples` y `counts`. |
| Revocación | Tras revocar no hay más envíos y las tablas locales `events` y `pending` quedan vacías con la decisión «disabled». |

Siguen sin verificarse: despliegue real en Cloudflare (Workers, D1, Access, dashboard público o privado), PWA en iPhone y capacidad Free en producción. Requieren autorización expresa y no forman parte de los defectos locales pendientes. En distribución la telemetría sigue desactivada: el empaquetador elimina `STUDIO_TELEMETRY_ENDPOINT` y el binario no incrusta ningún endpoint.

### Cierre local — 28/11/2026 (noche)

- **Distribución:** el módulo de telemetría está compilado pero inerte. Sin `STUDIO_TELEMETRY_ENDPOINT` en compilación no hay transporte, la decisión queda «no disponible», no arranca el temporizador de envío, no se genera identificador ni eventos. No es ausencia de código.
- **Rendimiento:** la A/B (15,6 ms frente a 500 ms en 60 s) es una carga acelerada (5 eventos/s y envío cada 5 s). Costes unitarios medidos (`output/qa/telemetry-ab/costs-20261128.json`): reposo 0 ms en 30 s, evento aislado 5,4 ms, ráfaga de 5 eventos 6,2 ms, ciclo de envío completo 25,8 ms, 20 KiB en disco. El coste lo marca la durabilidad SQLite por evento real; no se optimiza para no alterar persistencia ni integridad. Detalle e interpretación en `docs/stability-1.0.12.md`.
- **Validación ejecutada en este cierre:** Rust 204/204 (incluidas las 9 pruebas del cliente y el extremo a extremo con el Worker real por loopback), Worker 12/12, modelo del dashboard 12/12.
- **Pendiente de autorización:** fase C del plan de lanzamiento. Nada de esto se ha desplegado.

### Procedimiento definitivo de despliegue (1.0.12)

Preparado y sin ejecutar. Forma parte de la fase C del lanzamiento de 1.0.12, antes del commit final y de la firma.

Consolida «Despliegue futuro» en una secuencia revisable. Cada fase necesita autorización expresa. No se ha creado ni modificado infraestructura y la telemetría de producción sigue desactivada.

**Mediciones A/B.** Están contextualizadas y no se repiten. 15,6 ms frente a 500 ms es CPU del proceso durante 60 s de **carga acelerada**: 300 eventos sintéticos (5 por segundo) y 12 envíos forzados cada 5 s, frente a un envío cada 15 minutos en producción. Los ≈ 484 ms adicionales corresponden a unas 120 transacciones SQLite durables, no a un coste en reposo, que es de 0 ms en 30 s. Con los costes unitarios medidos, una hora de 60 eventos y 4 envíos supone ≈ 0,43 s de CPU (extrapolación, no medición). RAM adicional ≈ 0,5 MiB. No se optimiza.

| Fase | Operación | Comprobación para avanzar |
| --- | --- | --- |
| 0. Requisitos legales | Completar en `docs/privacy.md` identidad y contacto del responsable, procedimiento privado de derechos, DPA de Cloudflare, transferencias y retención. Retirar «Borrador». | Política publicada en `main` en ES/EN. Sin esto no se pasa de la fase 5. |
| 1. Dominio y Worker | Elegir un subdominio de una zona propia en Cloudflare (p. ej. `analytics.<dominio>`); `workers.dev` y `pages.dev` los rechaza el propio Worker. Worker dedicado `duovra-analytics`, separado del de reportes. Copiar `wrangler.example.jsonc` a `wrangler.jsonc` (ignorado) y añadir `"routes": [{ "pattern": "analytics.<dominio>", "custom_domain": true }]`. | `workers_dev=false`, `preview_urls=false`, `run_worker_first=true`, `observability` desactivada. |
| 2. D1 | `npx wrangler@4 d1 create duovra-analytics-private` (plan Free: Time Travel de 7 días) y copiar su `database_id`. Migraciones: `npx wrangler@4 d1 migrations apply ANALYTICS --local --config services/analytics/wrangler.jsonc` y después `--remote`. | `d1 migrations list` sin pendientes; tablas de `0001_initial.sql`. Nunca reutilizar `studio-bug-reports`. |
| 3. Access con Google | Zero Trust → Settings → Authentication: Google como IdP (cliente OAuth propio con redirección `https://<equipo>.cloudflareaccess.com/cdn-cgi/access/callback`). Aplicación self-hosted para **todo** el dominio: política Allow con un único correo, solo Google, sesión corta. Segunda aplicación, exclusivamente para la ruta `/api/v1/ingest`, con política Bypass/Everyone. Sin comodines. | Ventana privada: `/`, cada asset y `/api/v1/stats` redirigen a Access. Otra cuenta de Google, denegada. |
| 4. Variables y secretos | `ANALYTICS_ORIGIN=https://analytics.<dominio>` (sin barra final), `ACCESS_ISSUER=https://<equipo>.cloudflareaccess.com`, `ACCESS_AUDIENCE=<AUD de la aplicación del panel>`, `ACCESS_EMAIL_ALLOWLIST=<un correo>`, `MAX_DAILY_EVENTS=50000`, `MAX_DAILY_BATCHES=3000`, `INGEST_ENABLED=false`. Secreto opcional `GITHUB_TOKEN` de solo lectura con `wrangler secret put`; sin él se usa la cuota pública. | Ningún valor privado en Git. No hay secreto administrativo en la aplicación. |
| 5. Despliegue cerrado | `node services/analytics/dashboard/build.mjs`; `node --test services/analytics/worker.test.mjs services/analytics/dashboard/model.test.mjs` (12/12 y 12/12); `wrangler deploy --dry-run`; `wrangler deploy`. | `POST /api/v1/ingest` → **503** con la recepción cerrada; `GET` → 405; otro host → 403; panel con sesión válida y datos vacíos; JWT alterado → 403; `Cache-Control: private, no-store`; cron `*/15` ejecutado sin error. |
| 6. Recepción controlada | En un entorno y una D1 de **pruebas** separados: `INGEST_ENABLED=true`, lotes sintéticos con `curl`. | 202 al aceptar; 202 al repetir el mismo lote sin duplicar; 409 con el mismo UUID y otro contenido; 400, 413 y 415 en entradas inválidas; 429 al superar límites. Medir `rows_read`, `rows_written` y CPU frente a los 10 ms de Workers Free. Purgar después. |
| 7. Abrir producción | Con las fases 0-6 cerradas y autorización: `INGEST_ENABLED=true` y `wrangler deploy`. | Aún no llega nada: ninguna aplicación publicada tiene endpoint. Vigilar cuotas y cron 48 h. |
| 8. Endpoint en Desktop 1.0.12 | Fijar `TELEMETRY_ENDPOINT='https://analytics.<dominio>/api/v1/ingest'` en `scripts/release/production-endpoints.mjs`. `build-windows.mjs` lo exporta como `STUDIO_TELEMETRY_ENDPOINT` solo en la build firmada (las `--unsigned` no lo llevan y el entorno heredado se descarta). | `node --test scripts/release/production-endpoints.test.mjs`. La allowlist del Worker ya admite `1.0.12`; para versiones posteriores hay que ampliar `VERSIONS` y desplegar antes de publicarlas. Validar en Sandbox con red los artefactos firmados: sin consentimiento, 0 peticiones; con consentimiento, 202; tras revocar, 0 peticiones y cola local vacía. |

**Retención.** 82 días activos + 7 de Time Travel ≤ 90; purga cada 15 minutos y las consultas excluyen lo expirado. **Capacidad.** Presupuesto transaccional de 5.000 filas y 1.000 lotes por día UTC, unas 50 instalaciones participantes en el escenario ilustrativo; el exceso recibe 429 y se aplaza. **Consentimiento y revocación.** Opcional, sin selección previa; revocar borra cola e identificador locales y no retira lo ya recibido.

**Parada y rollback.** Corte inmediato: `INGEST_ENABLED=false` y `wrangler deploy` (503; los clientes reintentan con backoff de hasta dos horas). Código: `wrangler rollback`. Datos: restaurar D1 con Time Travel obliga a purgar antes de reabrir. Las aplicaciones no dependen del servicio.

**Histórico — comportamiento del paquete sin endpoint antes del rediseño (Windows Sandbox, 28/11/2026). Corregido: ver «Aviso de consentimiento (1.0.12)».** Sin endpoint, el estado es `available=false` con decisión `pending`: el primer arranque **sí muestra** el aviso, indica «Esta compilación no tiene el servicio de estadísticas activado» y solo ofrece «Continuar sin estadísticas». Al pulsarlo se crea `telemetry-v1.sqlite3` con la decisión `disabled`, sin identificador, sin eventos y sin lotes. La frase anterior «la decisión queda «no disponible»» era imprecisa. Consecuencia: quien pulse ese botón en 1.0.12 no volverá a ver el aviso cuando el servicio exista. Ya no ocurre: sin servicio configurado el aviso no aparece y no se guarda ninguna decisión.

### Aviso de consentimiento (1.0.12)

> 29/11/2026: este apartado describe el modo **solicitud de consentimiento**, vigente mientras ninguna métrica tenga acreditado el régimen automático. El modo **informativo** y su persistencia están en «Modelo de recopilación por régimen».

Rediseño del 28/11/2026 (noche) sobre `src/components/settings/TelemetryPrivacy.tsx` y `src/styles/telemetry-notice.css`.

**Diseño.** Panel compacto de 440 px con icono de estadísticas, título «Ayúdanos a mejorar Duovra» / «Help us improve Duovra», una frase, tres puntos con iconos (uso y rendimiento con identificador aleatorio; sin conversaciones ni archivos; desactivable desde Ajustes), dos botones del mismo tamaño y el enlace «Política de privacidad». Reutiliza superficies, radios, la sombra `--shadow-glass-lift`, `--font-display`/Geist, la animación `settings-dialog-in`, `.btn` y `.btn-primary`. «Aceptar estadísticas» usa la lima de marca Dominó `--brand-lime` (#C4F25A, valor por defecto de `--accent`) aunque el usuario haya elegido otro matiz; «Continuar sin estadísticas» usa el estilo secundario gris `.btn`. Sin colores literales salvo el velo del fondo.

**Información antes de decidir.** El enlace abre dentro del propio aviso, sin conexión, el resumen de la política (categorías, lo que nunca se envía, identificador seudónimo y no anónimo, Cloudflare como infraestructura e IP, 90 días, revocación) y desde ahí la política completa (`docs/privacy.md` en `main`). El aviso no afirma anonimato.

**Cuándo aparece.** Solo si la compilación tiene Analytics configurado (`available`) y no hay decisión guardada (`pending`): instalación nueva o primera apertura tras actualizar desde una versión sin Analytics. La decisión pertenece al perfil local (`%APPDATA%\dev.duovra.studio.beta\telemetry-v1.sqlite3`), no a proyectos, conversaciones, cuentas de IA, modelos, idioma o tema, así que nada de eso la reinicia, ni tampoco reiniciar Windows o actualizar (el instalador conserva el perfil). Una caída del servidor no modifica una decisión guardada. Sin servicio configurado no se muestra y `set_consent(false)` no escribe nada (no queda un «no» ficticio que oculte el aviso cuando exista el servicio).

| Situación | Resultado |
| --- | --- |
| Analytics no configurado | Sin aviso, sin base local, sin identificador. En Ajustes solo se puede retirar una participación previa. |
| Configurado, sin decisión | Aviso. Nada se recoge ni se envía hasta aceptar. |
| Aceptado | Se guarda; identificador aleatorio y envíos cada 15 min. No vuelve a preguntar. |
| Rechazado o revocado | Se guarda `disabled`; nunca se trata como pendiente ni se vuelve a mostrar el aviso. Revocar borra cola e identificador locales. Se puede reactivar desde Ajustes. |
| Configurado pero servidor caído | La decisión no cambia; los lotes se reintentan con backoff. |
| Escape o cerrar Duovra sin elegir | Nunca equivale a aceptar ni a rechazar. Escape oculta el aviso **solo en esta sesión** (estado de módulo: no reaparece al volver a montar la interfaz); la decisión sigue pendiente y se vuelve a preguntar en el siguiente arranque. |
| Fallo al guardar | Mensaje de error; «Continuar sin estadísticas» cierra el aviso en esta sesión sin decidir. No se acepta nada. |

**Teclado y foco.** El foco inicial va al panel (`tabIndex=-1`), no a un botón: Intro o Espacio al aparecer no deciden nada. Orden de tabulación: rechazar, aceptar, política. El `<dialog>` modal deja inerte el resto de la ventana. Anillo de foco visible.

**Centrado.** `.telemetry-notice` declara `position: fixed; inset: 0; margin: auto; height: fit-content; max-height: calc(100dvh - 32px)` (el reset de Tailwind anula el `margin: auto` nativo); el panel interior se desplaza y sus bloques no se comprimen. La corrección de `.lp-capture-dialog` se conserva y `dialogPlacement.test.ts` cubre ambos.

**Validación (28/11/2026, noche).**

| Prueba | Resultado | Evidencia |
| --- | --- | --- |
| Rust `telemetry::tests`, incluidas `unconfigured_service_records_no_fictitious_decision` y `explicit_decisions_survive_restart_and_service_outage` (aceptación y rechazo persisten tras reiniciar con el servidor devolviendo 503 en todos los intentos; tras rechazar no se envía nada) | Suite completa 206/206 | `output/qa/managed/preflight-20261128-222714-406-session.json` (compilación) → `…222835-081-session.json` (ejecución) |
| Vitest `src/lib/telemetry.test.ts` (aparición en instalación y actualización, ausencia sin servicio, persistencia, rechazo no pendiente, Escape, fallo al guardar, revocación y reactivación) y `src/components/settings/telemetryNotice.test.ts` (acento reutilizado, sin colores propios, centrado, botones iguales, sin preselección, Escape, política) | Suite completa 331/331 | `npx vitest run` |
| QA visual en recinto web aislado (`scripts/qa/telemetry-notice/capture.mjs`: Vite en 127.0.0.1, Chrome con perfil efímero, red externa abortada, sin Tauri ni backend) | 107/107: centrado y dentro de la ventana en 1920×1040, 1280×720, 800×600, 560×420, 360×640 y escalas 125/150/200 %, ES y EN; redimensionado abierto; botones iguales; lima exacta `rgb(196, 242, 90)` con Dominó, Menta, Violeta y alto contraste; teclado y foco; Escape; política | `output/qa/telemetry-notice/2026-11-28T22-23-01/` (capturas y `results.json`) |

No acreditado todavía en la aplicación nativa: el recinto web monta la vista real con los estilos reales, pero no WebView2 ni el backend. Queda para la validación de los artefactos firmados en Windows Sandbox (fase E, pasos 32-35), que además es la única que puede mostrar el aviso con servicio configurado.

### Configuración del cliente de producción

- `scripts/release/production-endpoints.mjs` concentra los endpoints públicos de la build firmada: reportes (sin cambios) y Analytics (vacío hasta la fase C). `telemetryEndpointProblem` replica las reglas de `validated_endpoint` (HTTPS, sin credenciales, consulta, fragmento ni puerto, ruta `/api/v1/ingest`) y además rechaza `workers.dev`, `pages.dev`, loopback y hosts de pruebas.
- `build-windows.mjs` descarta cualquier `STUDIO_*_ENDPOINT` heredado y fija los de producción solo sin `--unsigned`; con el de Analytics vacío, la build firmada falla.
- `release.yml` comprueba el endpoint antes de instalar dependencias y ejecuta los contratos de Analytics; `ci.yml` también los ejecuta en cada PR.
- El binario solo contiene la URL pública de ingestión y, si hay métricas acreditadas, su lista (`STUDIO_TELEMETRY_AUTOMATIC`, calculada por `scripts/release/telemetry-regime.mjs` y descartada si viene heredada del entorno): ninguna credencial, token ni secreto administrativo. Con el manifiesto actual la lista está vacía y la recopilación sigue desactivada en cada instalación hasta que el usuario acepta.
- `release.yml` verifica el régimen antes de instalar dependencias y `ci.yml`/`release.yml` ejecutan `scripts/release/telemetry-regime.test.mjs`.
- Sin conexión o con respuestas de error: el lote queda en disco y se reintenta con el mismo UUID (deduplicación en D1) con backoff de hasta 2 h; un cierre intenta un envío acotado; la cola caduca a los 82 días.

### Rendimiento: conclusión para 1.0.12

Las mediciones ya estaban contextualizadas y no se repiten (ver «Procedimiento definitivo», párrafo *Mediciones A/B*): los 500 ms frente a 15,6 ms son 60 s de carga acelerada (300 eventos y 12 envíos), no uso normal; reposo 0 ms en 30 s; evento 5,4 ms; envío completo 25,8 ms; ≈ 0,5 MiB de RAM; 20 KiB en disco. El coste dominante es la durabilidad SQLite por evento y se mantiene por integridad. El rediseño del aviso no añade trabajo en segundo plano: sin consentimiento no hay temporizador, base ni eventos.

### Modelo de recopilación por régimen (cambio de requisitos, 29/11/2026)

Sustituye, en la medida en que exista base jurídica válida, el requisito anterior de recopilación exclusivamente voluntaria. No cambia las categorías de datos, el contrato del Worker, D1, el dashboard ni las 15 métricas: cambia **cuándo** se registra cada métrica.

**Dos regímenes, por métrica.**

- **Consentimiento** (por defecto para todas): igual que antes. Nada se registra hasta aceptar; revocable; revocar borra la cola y el identificador locales.
- **Automático**: solo para las métricas que la build firmada declara en `STUDIO_TELEMETRY_AUTOMATIC`. El empaquetador lo calcula a partir de `services/analytics/legal-basis.json` (métricas con `regime: "exempt"`, `accredited: true` y evidencia) y el cliente Rust lo vuelve a filtrar contra `AUTOMATIC_ELIGIBLE` (fallo cerrado: un nombre no elegible o desconocido anula toda la lista). Empieza cuando el aviso informativo vigente se ha mostrado y se ha cerrado con «Continuar»; se detiene con la oposición.

Con el manifiesto actual **no hay ninguna métrica automática**: la build firmada se comporta exactamente como el régimen de consentimiento ya validado.

**Estados que distingue el cliente** (`telemetry_status`):

| Campo | Valores | Significado |
| --- | --- | --- |
| `service` | `unconfigured` / `configured` / `unreachable` | Sin endpoint en la build; configurado; configurado pero el último envío falló (se reintenta con backoff; nada se bloquea). |
| `mode` | `consent` / `automatic` / `hybrid` | Régimen de la build: ninguna, todas o algunas métricas automáticas. Con `AUTOMATIC_ELIGIBLE` (7 de 13) el máximo posible es `hybrid`. |
| `notice` | `pending` / `shown` / `not_applicable` | En `consent` es la solicitud de consentimiento (pendiente sin decisión). En `hybrid`, el aviso informativo: pendiente hasta «Continuar» con la revisión vigente. |
| `decision` | `pending` / `enabled` / `disabled` / `unavailable` | **Solo** el consentimiento. El aviso informativo nunca lo modifica. |
| `automatic` | `inactive` / `active` / `objected` | Régimen automático sin aviso (o sin régimen), activo, o con oposición. |
| `automaticMetrics` / `consentMetrics` | listas cerradas | Qué métricas corresponden a cada régimen en esta build. |

**Persistencia** (`%APPDATA%\dev.duovra.studio.beta\telemetry-v1.sqlite3`, por perfil local):

- `consent`: decisión de consentimiento (sin cambios). «Continuar» no escribe aquí.
- `automatic` (nueva): `notice_revision` (aviso mostrado: registro de información, no de consentimiento), `objected`, identificador automático y su fecha de creación.
- `session` (nueva): sesión en curso, común a ambos regímenes (antes en columnas de `consent`, que se conservan sin uso por compatibilidad).
- Marcadores `telemetry-v1.revoked` (ya existente) y `telemetry-v1.objected` (nuevo): si SQLite falla al revocar u oponerse, el siguiente arranque no reactiva nada.

**Aparición única.** El aviso depende solo del perfil local: no lo reinician reiniciar Duovra o Windows, actualizar (el instalador conserva el perfil y las tablas se crean con `CREATE TABLE IF NOT EXISTS`), cambiar de proyecto, conversación, modelo, cuenta, idioma o tema, ni una caída del servicio. `NOTICE_REVISION` (Rust) y `noticeRevision` (manifiesto) permiten informar de nuevo una sola vez ante un cambio material; mientras tanto, el régimen automático se pausa. Escape o un fallo al guardar ocultan el aviso solo en esa sesión, sin registrar nada ni recopilar.

**Sin autorización ficticia.**

- «Continuar» llama a `telemetry_acknowledge_notice`, nunca a `telemetry_set_consent`; las pruebas lo comprueban en Rust, Vitest y en el recinto visual.
- Una preferencia de rechazo anterior (o el marcador de revocación) se conserva como **oposición** al régimen automático cuando este aparece por primera vez; nunca como autorización.
- Revocar el consentimiento no equivale a oponerse: en una build mixta, el régimen automático sigue (si no hay oposición) y se borran la cola de métricas con consentimiento y el lote pendiente.
- Oponerse borra la cola, la sesión y el identificador automático (salvo lo amparado por un consentimiento vigente) y detiene el muestreo de procesos al instante.

**Identificador.** Uno por perfil aunque convivan los regímenes (el consentimiento reutiliza el automático y viceversa, sin contar dos instalaciones). El automático se rota al cumplir 390 días (≤ 13 meses, AEPD) o si el reloj lo sitúa en el futuro, nunca con un lote pendiente y sin contarlo como instalación nueva. Sin huella digital del equipo.

**Interfaz.** `TelemetryNotice` conserva el diseño validado; en modo informativo muestra el título, la descripción y los tres puntos acordados y un único «Continuar» de ancho completo en `--brand-lime`. Ajustes → Datos y diagnóstico → «Privacidad y estadísticas» informa del estado del servicio, métricas por régimen, servidor, finalidad, conservación, identificadores, derechos y contacto. Para lo automático ofrece **oposición** (no un interruptor de consentimiento); el consentimiento solo aparece para las métricas que lo requieren.

### Régimen jurídico por métrica (revisión del 29/11/2026)

Revisión técnica documental, **no certificación jurídica**. Fuentes oficiales leídas el 29/11/2026:

- LSSI, art. 22.2 (texto consolidado, BOE): https://www.boe.es/buscar/act.php?id=BOE-A-2002-13758 — exige consentimiento informado para almacenar o acceder a información en el equipo, con dos únicas excepciones: la transmisión de una comunicación y lo estrictamente necesario para un servicio expresamente solicitado. No menciona el interés legítimo.
- AEPD, «Uso de cookies para herramientas de medición de audiencia» (v. enero de 2024): https://www.aepd.es/guias/guia-cookies-analiticas-externas.pdf — admite la exención del art. 22.2 para la medición **estrictamente limitada a la audiencia del sitio o de la aplicación**, en nombre exclusivo del editor, para producir estadísticas anónimas, sin cruces ni transmisión a terceros. Lista como estrictamente necesarias: audiencia, referente, tipo de dispositivo/navegador/pantalla, **tiempo de carga** (agregado por hora), **tiempo dedicado**, **acciones de los usuarios (clics, selecciones)** y zona geográfica, todas agregadas diariamente salvo el tiempo de carga; «cualquier otro tratamiento» requiere consentimiento. Garantías mínimas: informar (p. ej. en la política), vida del identificador hasta 13 meses sin prórroga automática, conservación máxima de 25 meses, revisión periódica; con proveedor, contrato del art. 28 RGPD, sin reutilización y transferencias conformes. Se refiere a sitios web y aplicaciones móviles.
- AEPD, «Guía sobre el uso de las cookies» (actualizada en mayo de 2024): https://www.aepd.es/guias/guia-cookies.pdf — recuerda que, según el GT29, las cookies de análisis no están exentas del consentimiento aunque sea poco probable que supongan un riesgo si son de primera parte, agregadas, informadas y con posibilidad de negativa.
- CEPD, Directrices 2/2023 sobre el alcance técnico del art. 5.3 de la Directiva ePrivacy (v2.0, 7/10/2024): https://www.edpb.europa.eu/documents/guideline/guidelines-22023-on-technical-scope-of-art-53-of-eprivacy-directive_en — apartado 33: distribuir software que llama de forma proactiva a una API con información del equipo entra «claramente» en el ámbito del art. 5.3; apartado 44: el uso local no lo es mientras la información no salga del equipo.
- RGPD (DOUE L 119, 4/5/2016): https://www.boe.es/doue/2016/119/L00001-00088.pdf — art. 6.1.a y 6.1.f (bases), art. 13 (información), art. 21 (oposición al interés legítimo), art. 11 (tratamiento que no requiere identificación), art. 28 (encargado).
- GT29, Dictamen 04/2012 (WP194) sobre la exención del consentimiento de cookies.

**Conclusiones comunes.**

1. La telemetría de Duovra envía información derivada del equipo a un servidor: según el CEPD (ap. 33) está sujeta al art. 5.3 ePrivacy, transpuesto en el art. 22.2 LSSI, además del RGPD por el identificador seudónimo.
2. El interés legítimo (art. 6.1.f RGPD) **no sustituye** el consentimiento del art. 22.2 LSSI: es la base del RGPD solo si el acceso al equipo ya está exento por la LSSI.
3. El aviso informativo no es base jurídica: cumple el deber de información (art. 13 RGPD, garantía 1 de la AEPD) pero no habilita el acceso.
4. La única vía sin consentimiento identificada es la exención de medición de audiencia de la AEPD, para las métricas que encajan en su lista y con todas sus garantías. Su aplicación a una aplicación de **escritorio** es por analogía (la guía cita sitios web y aplicaciones móviles) y debe confirmarla quien asesore al responsable.

| # | Métrica | Datos técnicos | Finalidad | Necesidad y proporcionalidad | Identificadores | Retención | Base jurídica aplicable | Art. 22.2 LSSI | Excepción de medición de audiencia | Oposición | ¿Consentimiento? |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Descargas de GitHub | `download_count` público de los assets | Medir la difusión de las releases | No accede a equipos ni trata datos personales | Ninguno | Sin serie local; consulta en vivo | No aplica (datos públicos agregados) | No aplica | No aplica | No aplica | No. **Automática ya** |
| 2 | Instalaciones activas | Recuento distinto de UUID por intervalo, en el servidor | Audiencia | Derivada de los lotes recibidos; no añade datos | UUID de instalación | 82 + 7 días | La del régimen de cada lote | Sí, a través de los lotes | Sí, como audiencia | Vía régimen del lote | Según el régimen del lote |
| 3 | Aperturas | Recuento por hora UTC | Audiencia | Equivale a «medición de audiencia» | UUID | 82 + 7 días | 6.1.f RGPD **si** se acredita la exención; si no, 6.1.a | Sí | Candidata (audiencia) | Art. 21 RGPD en Ajustes | Hasta acreditar la exención |
| 4 | Instalaciones nuevas | Alta del UUID | Audiencia (crecimiento) | Un evento por identificador; la rotación no cuenta | UUID | 82 + 7 días | Ídem | Sí | Candidata (audiencia) | Ídem | Hasta acreditar |
| 5 | Mensajes | Recuento sin contenido | Uso de la función principal | «Acciones de los usuarios», sin texto | UUID | 82 + 7 días | Ídem | Sí | Candidata (acciones) | Ídem | Hasta acreditar |
| 6 | Duración de las sesiones | Segundos monotónicos por sesión | Uso | «Tiempo dedicado» | UUID | 82 + 7 días | Ídem | Sí | Candidata (tiempo dedicado) | Ídem | Hasta acreditar |
| 7 | Tiempo de arranque | ms en 9 cubetas, por hora | Rendimiento percibido | «Tiempo de carga» agregado por hora | UUID | 82 + 7 días | Ídem | Sí | Candidata (tiempo de carga) | Ídem | Hasta acreditar |
| 8 | Familias de modelos | Familia cerrada al iniciar turno | Uso de funciones | «Acciones/selecciones»; sin alias ni modelo exacto | UUID | 82 + 7 días | Ídem | Sí | Candidata (selecciones) | Ídem | Hasta acreditar |
| 9 | Funciones utilizadas | Identificadores estáticos de función | Uso de funciones | «Acciones de los usuarios» | UUID | 82 + 7 días | Ídem | Sí | Candidata (acciones) | Ídem | Hasta acreditar |
| 10 | Idioma | ES/EN | Priorizar traducciones | No figura en la lista de la AEPD | UUID | 82 + 7 días | 6.1.a RGPD | Sí | No | Retirada del consentimiento | **Sí** |
| 11 | Memoria RAM | Working set del proceso propio en MiB, cubetas | Estabilidad y rendimiento | Rendimiento distinto del tiempo de carga: fuera de la lista | UUID | 82 + 7 días | 6.1.a | Sí | No | Retirada | **Sí** |
| 12 | Uso de CPU | Porcentaje del proceso propio, cubetas | Estabilidad y rendimiento | Fuera de la lista | UUID | 82 + 7 días | 6.1.a | Sí | No | Retirada | **Sí** |
| 13 | Cierres inesperados | Marcador de sesión no cerrada | Estabilidad | Fuera de la lista | UUID | 82 + 7 días | 6.1.a | Sí | No | Retirada | **Sí** |
| 14 | Errores internos | Categoría cerrada, sin mensajes | Estabilidad | Fuera de la lista | UUID | 82 + 7 días | 6.1.a | Sí | No | Retirada | **Sí** |
| 15 | Operaciones fallidas | Familia cerrada, sin argumentos | Estabilidad | Fuera de la lista | UUID | 82 + 7 días | 6.1.a | Sí | No | Retirada | **Sí** |

Las 15 se conservan íntegras; las que requieren consentimiento mantienen su implementación y su activación (aviso de consentimiento o Ajustes). `AUTOMATIC_ELIGIBLE` en Rust contiene exactamente las métricas 3-9.

**Impedimentos pendientes antes de activar el régimen automático** (cada uno bloquea la build firmada a través de `regimeProblems`, salvo los marcados como revisión humana):

1. Identidad y contacto del responsable en `docs/privacy.md` (`controllerIdentified`; ningún `[PENDIENTE]`).
2. Acuerdo de encargado con Cloudflare (art. 28 RGPD), compromiso de no reutilización y base de las transferencias (`processorAgreement`).
3. Confirmación jurídica de que la exención de la AEPD se aplica a una aplicación de escritorio (revisión humana).
4. Granularidad: la AEPD indica agregación **diaria** para audiencia, tiempo dedicado y acciones (horaria solo para el tiempo de carga). Duovra agrega por hora todas las métricas para el panel; o se acredita que la hora es proporcional o se agregan por día esas métricas en régimen automático (revisión humana; no se ha cambiado para no reducir el panel).
5. «Datos estadísticos anónimos» como resultado: el panel solo muestra agregados, pero D1 conserva el UUID durante 82 días; debe valorarse en la ponderación del interés legítimo (revisión humana).
6. Ponderación documentada del interés legítimo (art. 6.1.f) y, si procede, evaluación de impacto (revisión humana).
7. Marcar `regime: "exempt"`, `accredited: true` y la evidencia en el manifiesto para cada métrica acreditada, y actualizar la política con la fecha de activación.

Mientras no se cumplan, `automaticMetrics(legalBasis)` devuelve una lista vacía y la build firmada lleva `STUDIO_TELEMETRY_AUTOMATIC` vacío.

### Validación del cambio de modelo (29/11/2026)

| Prueba | Resultado | Evidencia |
| --- | --- | --- |
| TypeScript (`tsc --noEmit`) | 0 errores | ejecución local |
| Vitest (suite completa) | 344/344 (331 anteriores + 13 nuevas: aviso informativo no es consentimiento, no reaparece tras reiniciar o con oposición, cambio material, rechazo previo como oposición, oposición sin atribuir operaciones en curso, fallo al registrar, servicio inaccesible, sin servicio, estados desconocidos; diseño: botón único de ancho completo en `--brand-lime`, «Continuar» sin consentimiento, textos acordados sin afirmar anonimato, Ajustes sin interruptor de consentimiento para lo automático) | `npx vitest run` |
| Contratos Node (Worker, dashboard, endpoints y régimen) | 33/33 (27 anteriores + 6 del régimen: manifiesto coherente sin automáticas, 15 métricas alineadas con Rust, métricas no elegibles bloqueadas, bloqueo sin acreditación/responsable/encargado/política, activación parcial acreditada, empaquetador) | `node --test …` |
| QA visual del aviso (consentimiento + informativo) | 182/182 (107 anteriores + 75 del modo informativo: ES/EN, Dominó, Menta, Violeta, alto contraste, política, error, 5 tamaños, escala 150 %, centrado, botón único de ancho completo, lima exacta `rgb(196, 242, 90)`, teclado, Escape, «Continuar» nunca acepta) | `output/qa/telemetry-notice/2026-11-29T00-41-12/` |
| Contratos Node con el validador de configuración de producción (`scripts/release/analytics-config.test.mjs`) | 36/36 (33 + 3) | `node --test …` |
| Rust (cliente de telemetría y suite) | **216/216** (206 anteriores + las 10 del régimen), 0 fallos, 2 mediciones `#[ignore]` excluidas a propósito. Ejecutado en local el 29/11 tras liberar memoria; detalle en `docs/stability-1.0.12.md` | `output/qa/managed/preflight-20261129-010029-445-session.json` (compilación) → `…010220-999-session.json` (ejecución) |

### Configuración de producción preparada (29/11/2026)

`scripts/release/analytics-config.mjs --write …` genera `services/analytics/wrangler.jsonc` (privado) desde la plantilla con el dominio propio, Access (equipo, AUD y un único correo) y la D1 real, y `--check` lo valida con las mismas reglas que `configuredOrigin`/`accessConfig` del Worker y `telemetryEndpointProblem` del cliente: recepción cerrada, sin `workers.dev`, sin observabilidad, cron `*/15`, limitadores, presupuestos máximos, sin secretos en `vars` y sin reutilizar la D1 de reportes. Procedimiento completo para el responsable: [production-setup-1.0.12.md](production-setup-1.0.12.md).

### Despliegue de producción (29/11/2026)

Ejecutado con autorización expresa. Coste: 0 €/mes. Se usan Workers Free, D1 Free y Google OAuth en modo de prueba. No hay dominio, ni Zero Trust (su activación exigía registrar un método de pago), ni otros servicios facturables.

| Pieza | Valor |
| --- | --- |
| Ingestión pública | `https://duovra-analytics-ingest.duovra.workers.dev/api/v1/ingest` (Worker `duovra-analytics-ingest`, `ANALYTICS_ROLE=ingest`). **Cerrada** (`INGEST_ENABLED=false` → 503). |
| Panel privado (PWA) | `https://duovra-analytics.duovra.workers.dev/` (Worker `duovra-analytics`, `ANALYTICS_ROLE=dashboard`, `AUTH_MODE=google`). |
| D1 | `duovra-analytics`, compartida por ambos Workers; vacía. Purga `*/15` desde el panel. |
| Endpoint del cliente | `scripts/release/production-endpoints.mjs` → `TELEMETRY_ENDPOINT` (la build firmada ya no falla por falta de endpoint). |

**Cambios de código** (sin cambios en Rust ni en el contrato):

- `worker.mjs`: rol de despliegue (`combined` | `ingest` | `dashboard`). `workers.dev` solo se admite en roles separados, con el origen exacto. Cada rol devuelve 404 en las rutas del otro.
- `google-auth.mjs`: OIDC con PKCE, `state` y `nonce`. Verificación RS256 del `id_token` y del correo autorizado. Cookie de sesión firmada (`__Host-`, `HttpOnly`, `Secure`, `SameSite=Strict`, 8 h). Cierre de sesión con `Clear-Site-Data`. La redirección no incluye `login_hint` para no revelar el correo autorizado.
- En las llamadas salientes, `redirect: "error"` pasa a `"manual"`: el runtime de Workers no admite `error`, y una redirección se trata como fallo.
- La página de vuelta usa `Refresh` en lugar de un 302 para que la cookie `SameSite=Strict` viaje en la primera carga.
- Panel: «Iniciar sesión» y «Cerrar sesión» apuntan a `/auth/login` y `/auth/logout`.

**Validación real (29/11/2026).** Evidencias en `output/qa/analytics-deploy-1012/`.

| Comprobación | Resultado |
| --- | --- |
| Acceso con la cuenta autorizada (navegador integrado) | Panel visible; `/api/v1/stats` 200, `private, no-store`, sin UUID, correos ni hashes; cookie no accesible desde JS; 0 cachés |
| Sin sesión | `/` y `/index.html` → 302 a `/auth/login`; recursos (`app.mjs`, `sw.js`, manifest, iconos) y API → 403 |
| Sesión falsificada, callback sin flujo, JWT de Access falso | 403 |
| Rutas alternativas | URLs de versión 404; ingestión en el panel 404; panel y estadísticas en la ingestión 404; `/cdn-cgi/access/*` 404 |
| Cierre de sesión | Service worker eliminado, 0 cachés; estadísticas 403 y `/` vuelve a Google |
| Recepción sintética (Worker y D1 QA aislados, borrados después) | 16/16: 202, reintento idéntico y reordenado 202 sin duplicar, 409, 400 (campos, métrica, versión, histograma, fecha, clave duplicada), 415, 413, 405, presupuesto 429, ráfaga por IP 429 |
| Agregación sobre los datos QA reales | 9/9: 13 métricas del cliente más instalaciones activas, sumas sin duplicados, histogramas por cubeta, muestras, purga a 83 días |
| Unidad y contrato | Node 45/45 (Worker 13, Google 5, modelo 12, configuración 6, endpoints 3, régimen 6); smoke del panel en Edge, móvil 390×844 |

**No verificado todavía:**

- Rechazo de **otra cuenta de Google real**. Está cubierto por pruebas sintéticas, y Google, en modo «Prueba», solo admite al usuario de prueba.
- Instalación y uso en **iPhone** (Safari y aplicación instalada).
- Ejecución del cron en producción.
- CPU por petición frente al límite de 10 ms.
- Descargas de GitHub: la API respondió 403 por el cupo anónimo agotado en algunas IP de Cloudflare. Se resuelve con el secreto opcional `GITHUB_TOKEN` de solo lectura.

### Aceptación obligatoria (decisión del responsable, 29/11/2026)

El responsable decidió que las 13 estadísticas del cliente sean **obligatorias**: el aviso inicial se muestra una sola vez por perfil con un único botón «Aceptar y continuar», sin opción de rechazo, y Escape no lo cierra. Nada se recoge ni se envía antes de aceptar; la aceptación se guarda (`setTelemetryConsent(true)`) y el aviso no reaparece. La retirada del consentimiento en Ajustes se conserva (art. 7.3 RGPD) y no vuelve a mostrar el aviso. El régimen automático sigue sin métricas (`legal-basis.json` sin cambios) y el modo informativo no se usa en esta build.

**Riesgo comunicado y asumido expresamente por el responsable.** Condicionar el uso de la aplicación a aceptar estadísticas que no son necesarias para prestar el servicio puede invalidar el consentimiento por no ser libre (art. 4.11 y 7.4 y considerando 43 del RGPD; Directrices 05/2020 del CEPD, apartados 13-41) y, con ello, la base exigida por el art. 22.2 LSSI. La política describe el comportamiento real sin presentarlo como consentimiento libre ni optativo. No es una certificación jurídica.

Validación: Vitest 346/346, TypeScript 0 errores, contratos Node 50/50 y QA visual del aviso 183/183 (`output/qa/telemetry-notice/2026-11-29T13-16-32/`: un único botón de ancho completo en ES/EN, Escape no cierra ni decide, reintento tras fallo, tamaños, escalas y contraste). Sin cambios en Rust.

#### Purga programada en producción (29/11/2026)

`wrangler tail` no pudo conectar desde el equipo de desarrollo (ETIMEDOUT hacia Cloudflare). Comprobación alternativa: una fila de `telemetry_budget` con `day='2000-01-01'` (no es una estadística ni aparece en el panel) se insertó en la D1 de producción a las 13:57:43 UTC y a las 14:01:37 UTC ya no existía: la ejecución `*/15` de las 14:00 aplicó `purge()`. La base volvió a quedar vacía.

Sin verificar: CPU por petición frente al límite de 10 ms del plan Free (sin acceso a `tail`). Las peticiones del panel esperan sobre todo a D1, que no cuenta como CPU.

## Cierre de 1.0.12: web, alojamiento, LSSI y apertura de la recepción (29/11/2026)

Revisión técnica documental, no asesoramiento jurídico.

### Web oficial

- **Vercel Analytics y Speed Insights retirados.** Se eliminan `@vercel/analytics` y `@vercel/speed-insights` del proyecto web y de su `layout.tsx`. Web Analytics queda desactivado en el proyecto de Vercel (`disabledAt` registrado); Speed Insights no estaba activo (`changed: false`). En la web publicada no hay peticiones a dominios externos (Playwright, `/` y `/privacidad`: 0 peticiones fuera del origen).
- **Alojamiento.** El acuerdo de encargado de Vercel (DPA, versión en vigor desde el 31/03/2026) solo cubre los planes Pro y Enterprise, y el proyecto estaba en Hobby, limitado además a uso personal no comercial. Por decisión del responsable, la web se traslada a **Cloudflare Pages** (proyecto `duovra`, `https://duovra.pages.dev`), cubierta por el mismo Cloudflare Customer DPA que los Workers y D1. Exportación estática (`output: "export"`), sin funciones, sin cookies, sin Web Analytics de Cloudflare y con cabeceras de seguridad (`public/_headers`).
- **Dirección anterior.** `duovra.vercel.app` queda como redirección 308 que conserva la ruta, sin contenido ni scripts, para no romper los enlaces de 1.0.11 y anteriores. Vercel trata la IP para responder la redirección; la política lo declara. Se recomienda retirarla cuando 1.0.12 sea la versión mayoritaria.
- **Política publicada.** `/privacidad` y `/en/privacy` se generan al compilar desde `docs/privacy.md` (copiada en `src/content/privacy.md`). La app abre la URL según el idioma de la interfaz (`PRIVACY_POLICY_URL`). Comprobado: ambas rutas responden 200 con el contenido completo, el responsable identificado y la versión 2.1.

### LSSI y donaciones

- La LSSI se aplica a los «servicios de la sociedad de la información», es decir, a los prestados normalmente a título oneroso. Los no remunerados también entran si constituyen una actividad económica para el prestador (anexo, letra a). El art. 10 exige entonces publicar el nombre, el domicilio y el correo electrónico.
- Duovra es gratuito, de código abierto y sin publicidad. La web no vende nada, y las aportaciones de Ko-fi y Giveth son **donaciones voluntarias sin contraprestación**: no dan acceso a funciones, ventajas ni contenidos. El responsable lo confirmó el 29/11/2026 para Ko-fi. Una liberalidad sin contraprestación no convierte por sí sola el servicio en oneroso. Con este alcance, la interpretación razonable es que la web y la app no constituyen una actividad económica a efectos de la LSSI. Por tanto, no es obligatorio publicar un domicilio. Se publican igualmente el nombre y el correo, que exige el art. 13 RGPD.
- **Cuándo cambiaría:** membresías con ventajas, venta, publicidad, patrocinios con contraprestación o ingresos habituales y relevantes. En ese caso habría que publicar un domicilio. Alternativas legítimas: la dirección de un domicilio profesional real, como una oficina o un coworking con contrato de domiciliación, o una entidad, como una asociación, con domicilio social. Un apartado de correos no se considera domicilio. La sección de donaciones se conserva sin cambios.
- **Consentimiento para Analytics (art. 22.2 LSSI).** Es independiente de lo anterior y se aplica siempre: las 14 métricas del dispositivo solo se recogen tras aceptar el aviso.

### Apertura de la recepción

`legal-basis.json` marca `privacyPolicyPublished` solo después de comprobar las dos URL públicas. Con los cuatro requisitos cumplidos y ninguna métrica automática, la build firmada incrusta el endpoint, y todas las métricas del cliente requieren consentimiento. La validación en modo separado admite la recepción abierta solo de forma explícita: `analytics-config.mjs --check-split --open`.
