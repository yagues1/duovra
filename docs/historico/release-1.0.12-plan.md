# Duovra 1.0.12 — plan de publicación y despliegues

**Stability & Quality · Telemetry & Analytics.** Revisado el 28/11/2026 (noche). **Nada de las fases B a E se ha ejecutado.** Cada operación externa (despliegue, Git remoto, firma, publicación) requiere autorización expresa. Procedimiento general: [RELEASE-WEB-SYNC.md](../RELEASE-WEB-SYNC.md). Evidencias del instalador: [qa/installer-validation-1.0.12.md](../qa/installer-validation-1.0.12.md). Analytics: [telemetry-analytics.md](../telemetry-analytics.md).

**Requisito vigente (29/11/2026, tarde):** Analytics v2, anonimizado desde el origen ([telemetry-analytics.md](../telemetry-analytics.md)). La build firmada solo incrusta el endpoint cuando `legal-basis.json` declara cumplidos los requisitos generales; si no, 1.0.12 se publica con Analytics **inerte**, sin aviso ni envíos. La decisión sobre la identidad del responsable (§3.5) determina si se activa en 1.0.12. Lo que sigue en este apartado es el requisito anterior, sustituido.

**Requisito anterior (29/11/2026, mañana, sustituido):** se publica una única 1.0.12 con Analytics operativo desde el primer día y las 15 métricas. El objetivo es la recopilación automática con un aviso informativo único **en la medida en que exista base jurídica acreditada**; las métricas sin ella siguen con consentimiento. Con el manifiesto actual (`services/analytics/legal-basis.json`) ninguna métrica del cliente está acreditada, así que 1.0.12 se comporta con el régimen de consentimiento. No se publica ninguna 1.0.12 sin Analytics ni se aplaza a 1.0.13. Desplegar la infraestructura es una etapa previa al lanzamiento, no una funcionalidad aplazada.

## 0. Hechos que condicionan el orden

| Hecho | Consecuencia |
| --- | --- |
| El endpoint de Analytics se incrusta al compilar (`option_env!("STUDIO_TELEMETRY_ENDPOINT")`) y solo lo fija la build **firmada**, desde `scripts/release/production-endpoints.mjs`. Mientras `TELEMETRY_ENDPOINT` esté vacío, `build-windows.mjs` y el paso «Verificar los endpoints de producción» de `release.yml` **fallan a propósito**. | La fase C (Worker, D1, dominio, Access) debe terminar **antes** del commit final y de la firma: el valor del endpoint forma parte del commit que se compila. |
| El régimen por métrica se incrusta al compilar (`option_env!("STUDIO_TELEMETRY_AUTOMATIC")`) y solo lo fija la build **firmada**, desde `scripts/release/telemetry-regime.mjs`. Un manifiesto incoherente o una métrica automática sin base acreditada, sin responsable identificado, sin acuerdo de encargado o con la política incompleta **bloquea** `build-windows.mjs` y el paso «Verificar el régimen jurídico de Analytics» de `release.yml`. | Activar una métrica automática exige cerrar antes los impedimentos de [telemetry-analytics.md](../telemetry-analytics.md#régimen-jurídico-por-métrica-revisión-del-29112026), actualizar el manifiesto y la política, y que el cambio forme parte del commit que se firma. |
| El Worker de Analytics acepta solo su dominio propio (`ANALYTICS_ORIGIN`); rechaza `workers.dev` y `pages.dev`. Access protege todo el dominio salvo `POST /api/v1/ingest`. | Hace falta una zona (dominio) propia en la cuenta de Cloudflare. Si no existe, es la única decisión con posible coste (fase C). |
| El paquete local es `--unsigned`: sin clave pública ni endpoints del actualizador, sin reportes y sin Analytics. | No es el binario que se publica. Lo publicable lo genera **Preparar release firmada de Windows** desde `main`; se valida otra vez en Windows Sandbox. |
| `main` remoto sigue en `04f0281` (comprobado el 28/11 por la noche con `git fetch public main`): PR 23, solo documentación de 1.0.11 (`docs/distribution.md`, `release-1.0.11-validation.md`, `release-1.0.11-web-plan.md`). | Sin cambios de código, CI, migraciones, reportes, actualizador ni privacidad. Fusión simulada (`git merge-file`, finales de línea normalizados) sin conflictos: el único archivo común es `docs/distribution.md` y los cambios están en párrafos distintos. No invalida pruebas ni artefactos. |
| La rama no tiene commits propios: todo el trabajo está en el árbol del worktree. El remoto se llama `public`, no `origin`. | El primer paso de la fase D es el commit. |
| 1.0.12 migra la base al esquema 2. | Retirar 1.0.12 de un equipo exige restaurar el respaldo previo (bloque «Rollback»). |

## Fase A — Cierre local (completada el 28/11/2026, noche)

1. Aviso de privacidad rediseñado (compacto, tres puntos con iconos, dos botones equivalentes, política resumida dentro del aviso). Detalle y evidencias en [telemetry-analytics.md](../telemetry-analytics.md#aviso-de-consentimiento-1012).
2. Aparición única por perfil: solo con Analytics configurado y decisión pendiente; aceptar o rechazar se guarda en `telemetry-v1.sqlite3`; Escape o un fallo al guardar no deciden.
3. Persistencia, rechazo, aceptación, revocación y caída del servicio: Rust 206/206, Vitest 331/331, QA visual 107/107.
4. Comprobaciones locales: TypeScript sin errores; contratos Node 27/27 (Worker 12, dashboard 12, endpoints 3); `git diff --check`.
5. Integración de `main` preparada (sin ejecutar): ver fase D.
6. CI y producción revisadas: endpoints fijados solo en la build firmada; pruebas de Analytics añadidas a `ci.yml` y `release.yml`.

### Cambio de modelo de telemetría (29/11/2026, local)

7a. Régimen por métrica en el cliente Rust (consentimiento / automático tras aviso informativo / oposición), aviso informativo con un único «Continuar», Ajustes con oposición e información completa, política ES/EN, manifiesto de base jurídica y bloqueo de release. Detalle en [telemetry-analytics.md](../telemetry-analytics.md#modelo-de-recopilación-por-régimen-cambio-de-requisitos-29112026).
7b. Validación: TypeScript sin errores; Vitest 344/344; contratos Node 33/33; QA visual 182/182. **Rust no ejecutado** sobre el código nuevo: la guarda de recursos detuvo `rust-compile` en todos los intentos por falta de memoria ajena a la tarea. Validación preparada en GitHub Actions (`ci.yml`, job de Windows, con un paso dedicado a `telemetry::`) para cuando se autorice el push; alternativa local con margen de RAM. Ver [production-setup-1.0.12.md](../production-setup-1.0.12.md#0-validación-rust-pendiente).
7d. Configuración de producción preparada: `scripts/release/analytics-config.mjs` genera y valida la configuración privada del Worker de Analytics con las reglas del Worker y del cliente (contratos Node 36/36). Guía ordenada para el responsable: [production-setup-1.0.12.md](../production-setup-1.0.12.md).
7c. Si alguna métrica llega a acreditarse antes de publicar: actualizar `legal-basis.json`, `docs/privacy.md` (fecha de activación) y las notas de `CHANGELOG.md`, que hoy describen el régimen de consentimiento.

**Decisión anterior resuelta.** Sin servicio configurado el aviso ya no aparece y no se guarda ninguna decisión (`unconfigured_service_records_no_fictitious_decision`). Antes, la compilación sin endpoint mostraba un aviso con un único botón y guardaba un «no» que habría ocultado el aviso en la versión con servicio.

## Fase B — Servicio de reportes (DUO-AUD-0060)

> **Completada el 29/11/2026.** Versión `97f86d14` al 100 %, validada en producción (ver [stability-1.0.12.md](../stability-1.0.12.md)). Rollback `aa52f627…` no usado.

7. **Autorización** para desplegar.
8. **Desplegar** el Worker corregido.
9. **Validar** DUO-AUD-0060 en producción.
10. **Confirmar** que 1.0.10 y 1.0.11 siguen enviando reportes (mismo contrato, misma ruta).

| Aspecto | Valor (leído con Wrangler el 28/11/2026, solo lecturas) |
| --- | --- |
| Cuenta | Cuenta personal de Cloudflare del responsable (sesión OAuth de Wrangler ya iniciada en este equipo; falta solo el alcance `billing:write`, que no se usa). |
| Worker | `duovra-bug-reports` → `https://duovra-bug-reports.duovra.workers.dev/report`. Versión activa `aa52f627-5c62-4036-90d9-22b89dd9f134` (11/11/2026): **destino del rollback**. |
| D1 | `studio-bug-reports`, `database_id` `f1279f8f-8bc2-4e03-8a67-137808c3efc0`, binding `REPORTS`. Esquema sin cambios: no hay migraciones. |
| R2 | **No se usa**: R2 no está habilitado en la cuenta. La configuración privada omite `r2_buckets` (el Worker trata `CAPTURES` como opcional). |
| Bindings | `REPORT_LIMITER` (3/60 s), `SERVICE_LIMITER` (20/60 s), variable `GITHUB_REPOSITORY="yagues1/duovra-reports"`. |
| Secretos | `GITHUB_ISSUES_TOKEN` (existe; no se lee ni se reescribe). |
| Configuración | `services/bug-reports/wrangler.jsonc` (privada, ignorada por Git) **ya preparada**. `--dry-run` local: bindings idénticos a la versión activa (`output/qa/reports-0060/dry-run`). |
| Cambio | `releaseClaim` libera la reserva aunque falle el borrado de la captura. Evidencia local: SQLite real, base 502 → 409; 1.0.12 502 → 201; casos ambiguos intactos (`output/qa/reports-0060/check.mjs`, `result.log`). |

```powershell
# Desde el worktree. Despliegue atómico: subir sin tráfico y promover.
npx wrangler@4 versions upload --config services/bug-reports/wrangler.jsonc --message "DUO-AUD-0060"
npx wrangler@4 versions deploy --config services/bug-reports/wrangler.jsonc
```

Verificación: `GET /report` → 405; `POST {}` → 400 (no crea nada); reporte sintético con `node scripts/qa/update-flow-lifecycle.mjs --live-report` → 201 con número de incidencia; reenvío del mismo UUID → 200 con el mismo número; cerrar la incidencia sintética en `yagues1/duovra-reports`. Vigilar 5xx durante 15 minutos con `npx wrangler@4 tail duovra-bug-reports` (sin guardar el registro). El fallo de borrado de D1 no se provoca en producción: esa rama queda acreditada en local.

Rollback: `npx wrangler@4 rollback aa52f627-5c62-4036-90d9-22b89dd9f134 --name duovra-bug-reports`. No hay datos que revertir; las reservas bloqueadas antes del despliegue (`issue_number IS NULL`) se concilian buscando el UUID en GitHub ([distribution.md](../distribution.md)).

## Fase C — Infraestructura de Analytics

> **29/11/2026: desplegada sin dominio propio y sin Zero Trust** (Zero Trust Free exige registrar un método de pago). Dos Workers en `duovra.workers.dev` con D1 `duovra-analytics`; panel privado con inicio de sesión de Google verificado por el propio Worker; recepción **cerrada** (`INGEST_ENABLED=false`) hasta cumplir la fase 0 legal. Endpoint fijado en `scripts/release/production-endpoints.mjs`. Detalle: [telemetry-analytics.md](../telemetry-analytics.md#despliegue-de-producción-29112026). Los pasos 11-12 siguientes describen la variante anterior con dominio propio y Access, que el código sigue admitiendo.

Procedimiento técnico detallado y comprobaciones de cada paso: [telemetry-analytics.md](../telemetry-analytics.md#procedimiento-definitivo-de-despliegue-1012). Recursos **separados** de reportes y actualizaciones.

11. **Autorizaciones**: dominio, despliegue y datos de la política.
12. Worker dedicado `duovra-analytics` (`workers_dev=false`, `preview_urls=false`, observabilidad desactivada).
13. D1 dedicada `duovra-analytics-private` (plan Free).
14. Migraciones (`0001_initial.sql`), primero en local y después en remoto.
15. Dominio y endpoint: `analytics.<dominio>` como *custom domain* del Worker.
16. Google como IdP de Cloudflare Zero Trust; aplicación Access para todo el dominio (un único correo) y aplicación con *Bypass* exclusivamente para `/api/v1/ingest`.
17. Dashboard privado (`node services/analytics/dashboard/build.mjs`, servido por el mismo Worker) con `INGEST_ENABLED=false`.
18. Política de privacidad completa en ES/EN publicada en `main` (`docs/privacy.md`) y enlazada desde la aplicación antes de aceptar.
19. Garantías: ventana privada redirigida a Access en `/`, assets y `/api/v1/stats`; otra cuenta de Google denegada; JWT alterado → 403; `Cache-Control: private, no-store`; otro host → 403.
20. Recepción controlada: `INGEST_ENABLED=true` solo tras 19.
21. Extremo a extremo con datos sintéticos: lote válido 202, repetido 202 sin duplicar, mismo UUID con otro contenido 409, entradas inválidas 400/413/415, límites 429; el dashboard los muestra; después se purgan (`DELETE` de los lotes sintéticos o restauración Time Travel previa a la prueba seguida de purga).
22. Fijar `TELEMETRY_ENDPOINT='https://analytics.<dominio>/api/v1/ingest'` en `scripts/release/production-endpoints.mjs` (`node --test scripts/release/production-endpoints.test.mjs` lo valida).

## Fase D — Integración y CI

23. **Commit** autorizado en `feat/duovra-1.0.12` (antes: `git status`, barrido de secretos, sin binarios ni `output/`; `services/*/wrangler.jsonc` siguen ignorados).
24. **Integrar `main`**: `git fetch public` y `git merge public/main` (sin conflictos previstos).
25. Comprobaciones: `npm test`, `npx tsc --noEmit`, `node --test services/analytics/worker.test.mjs services/analytics/dashboard/model.test.mjs scripts/release/production-endpoints.test.mjs`, suite Rust con el arnés gestionado.
26. **Push** a `public`.
27. **PR** hacia `main`.
28. **CI** (`frontend` con los contratos de Analytics y `windows`, sin secretos).
29. **Merge** con CI verde.
30. **Firma**: *Preparar release firmada de Windows* con `version=1.0.12` sobre el commit fusionado (entorno protegido `release`). El workflow verifica primero que el endpoint de Analytics es de producción.

## Fase E — Validación y publicación

31. Integridad: `build.json` (`modified: false`, commit fusionado), `SHA256SUMS.txt`, `.exe.sig` igual a la firma de `latest.json`, URL HTTPS del instalador, firma y versión válidas con la clave pública de 1.0.11. Comprobar en el binario: endpoint de reportes, endpoint de Analytics de producción y ausencia de puente CDP, depuración remota, simuladores, fixtures y endpoints de prueba.
32. Windows Sandbox con los paquetes **firmados** (`output/qa/sandbox`): instalación limpia, 1.0.10 y 1.0.11 → 1.0.12, rollback, copia y restauración, desinstalación y ZIP.
33. Analytics operativo según el régimen incrustado: con el manifiesto actual (sin métricas automáticas), en Sandbox **con red**, sin consentimiento 0 peticiones al dominio de Analytics. Si la build lleva métricas automáticas: antes de «Continuar» 0 peticiones; después solo esas métricas; tras oponerse 0 peticiones y cola local vacía; un rechazo previo se mantiene como oposición.
34. Aviso una sola vez (de consentimiento o informativo, según el régimen): aparece en instalación limpia y en actualización; tras decidir o pulsar «Continuar» no reaparece al reiniciar ni al volver a instalar encima.
35. Tras aceptar, 202 y datos visibles en el dashboard; tras revocar, 0 peticiones y cola local vacía; sin conexión, sin errores visibles y reintento posterior.
36. Tag `v1.0.12` y **borrador** de GitHub Release «Duovra 1.0.12 — Stability & Quality · Telemetry & Analytics» con las notas ES/EN y los seis adjuntos.
37. **Publicar** como *latest*.
38. Actualizador real: descargar los paquetes públicos, contrastar hashes, leer `releases/latest/download/latest.json` y actualizar en Sandbox con red una 1.0.11 y una 1.0.10 oficiales.
39. **Web** ES/EN (bloque siguiente).
40. Seguimiento: cuotas D1/Workers, cron de purga y 5xx de ambos Workers durante 48 h.

## Web ES/EN

`duovra-web-prototype/` anuncia 1.0.11 (`src/lib/site.ts`, commit `448390b`, rama `main`). Su árbol tiene cambios locales previos sin relación (`.vercelignore` y borrados en `src/app/lab`): no incluirlos sin revisarlos.

1. Tras publicar Desktop, `version` → `1.0.12` y comprobar las URLs del instalador y el ZIP.
2. Novedades ES/EN desde `CHANGELOG.md`, incluida Analytics opcional (consentimiento, sin conversaciones ni archivos, revocable). Enlazar la política de privacidad.
3. `npm run build`, servir en 3218 y `npm run qa:release -- http://localhost:3218`.
4. `vercel deploy --prod --skip-domain --scope yagues`, verificar `/` y `/en`, y `vercel promote`.
5. Comprobar versión, descargas, 404 de `/lab` y 308 del alias. Rollback: promover el despliegue anterior.

## Compatibilidad con el actualizador

Identificador `dev.duovra.studio.beta`, clave pública, endpoint y `requireSignedVersion` no cambian respecto a 1.0.11. El instalador se ha probado con los argumentos del actualizador (`/P /R /UPDATE`) sobre 1.0.10 cerrada y sobre 1.0.12 abierta. La descarga y la verificación de firma reales solo se prueban con la release firmada.

## Rollback

| Qué se revierte | Cómo | Límite |
| --- | --- | --- |
| **Código** | `git revert` del merge en `main`. | No afecta a instalaciones ni a datos. |
| **Publicación** | `gh release edit v1.0.11 --latest` y pasar `v1.0.12` a borrador o *prerelease*. | El actualizador no degrada: quien tenga 1.0.12 sigue en ella. Para corregir, publicar 1.0.13. |
| **Reportes** | `wrangler rollback aa52f627-…` (fase B). | Sin datos que revertir. |
| **Analytics** | Corte inmediato: `INGEST_ENABLED=false` y `wrangler deploy` (503; los clientes reintentan con backoff de hasta 2 h y la app no depende del servicio). Código: `wrangler rollback`. | Restaurar D1 con Time Travel obliga a purgar antes de reabrir. |
| **Instalación y datos de un usuario** | Procedimiento siguiente. | Se pierde lo creado después de migrar. |

Volver a 1.0.11 o 1.0.10 conservando los datos anteriores a la migración (validado en Sandbox):

1. Cierra todas las ventanas de Duovra.
2. **Mueve** la carpeta `%APPDATA%\dev.duovra.studio.beta` completa a otro lugar. No la borres: contiene lo creado con 1.0.12.
3. Crea la carpeta vacía y copia en ella `studio.pre-1.0.12.sqlite3.bak` con el nombre `studio.sqlite3`. No copies `-wal` ni `-shm`.
4. Instala la versión anterior encima y ábrela.

**No** instales una versión anterior sobre la base migrada. 1.0.10 y 1.0.11 no comprueban el esquema: la abren sin avisar y aceptan mensajes, pero 1.0.11 deja de registrar las entregas de memoria, porque la restricción única que usa ya no existe. Un `.duovra` creado con 1.0.12 tampoco sirve para una versión anterior. Si se deja el `.bak` antiguo en el perfil y se vuelve a actualizar, 1.0.12 **no** lo sustituye; con el paso 2 se genera uno nuevo (validado).
