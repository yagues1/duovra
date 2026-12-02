# Validación del instalador 1.0.12 en Windows Sandbox

Estado: **ejecutada el 28/11/2026** en Windows Sandbox (Windows 11 24H2, `es-ES`, WebView2 158.0.4370.45 incluido), con datos sintéticos y sin red, proveedores reales ni perfiles reales. Ningún instalador se ejecutó en el Windows anfitrión, donde siguen la Duovra 1.0.10 y la Beta reales con su perfil compartido. Evidencias: `output/qa/sandbox/` (ignorado por Git).

## Paquetes probados

| Paquete | SHA-256 | Origen |
| --- | --- | --- |
| Duovra 1.0.10 setup | `e3e0b1dd…d246c` | GitHub Release `v1.0.10`, verificado con su `SHA256SUMS.txt` |
| Duovra 1.0.11 setup | `c0091514…51c83` | GitHub Release `v1.0.11`, verificado con su `SHA256SUMS.txt` |
| 1.0.12 sin firmar (paquete anterior) | setup `790d809f…aace`, ZIP `e3c7f8cc…8346` | `output/distribution/Duovra-1.0.12-unsigned` (sourceDigest `85e04a92`) |
| **1.0.12 candidato** | setup `fae50123…9d83` | `src-tauri/target/release/bundle/nsis`, compilado con el código actual (ver «Candidato») |

**Candidato.** Contiene la corrección de los diálogos (siguiente apartado). El arnés gestionado no pudo regenerar el paquete definitivo: siete intentos se detuvieron de forma legítima por falta de RAM física o de margen de compromiso (ver `docs/stability-1.0.12.md`). Este instalador procede de la compilación del segundo intento, que terminó sin vigilancia por un defecto del arnés ya corregido, así que **no es un paquete definitivo**: no tiene ZIP, `SHA256SUMS`, `build.json` ni procedencia acreditada. Su `duovra.exe` (`5d00f054…`, instalado `b13d56b5…`) incrusta exactamente los 148 recursos con hash de contenido del `dist/` actual. El ejecutable de `790d809f` no contiene `index-D0ABhxS6.js` ni `live-preview-F2I7NC2r.css`, que llevan la corrección. Ningún archivo fuente es posterior a él.

## Defecto encontrado y corregido

**El aviso «Tu privacidad en Duovra» aparecía pegado a la esquina superior izquierda.** Es lo primero que ve cualquier usuario al instalar o actualizar. El reset de Tailwind (`margin: 0`) anula el `margin: auto` con el que el navegador centra un `<dialog>` modal, y `TelemetryNotice` no lo restablecía. El texto «Esta compilación no tiene el servicio…» quedaba además pegado al botón. La regresión nueva encontró otro diálogo con la misma causa: la captura de Live Preview (`.lp-capture-dialog`, desde 1.0.9).

- Corrección: `m-auto` y `mt-3` en `TelemetryPrivacy.tsx`; `margin: auto` en `.lp-capture-dialog` (`src/styles/live-preview.css`).
- Regresión: `src/components/ui/dialogPlacement.test.ts` comprueba que cada `<dialog>` de la aplicación declara su colocación (clase `m-*` o una regla propia con `margin` o `inset`). Antes de la corrección fallaba exactamente en esos dos diálogos.
- Verificación en el candidato instalado: desviación del centro de **0 px** en el aviso (560×438 en una ventana de 1080×584) y en Ajustes.

## Resultados por escenario

Cada escenario automatiza la aplicación real por UI Automation (selector nativo de carpetas incluido) y compara SQLite fila a fila antes y después (`dbcheck.mjs` y `dbdiff.mjs`: `integrity_check`, `foreign_key_check`, `user_version`, filas por tabla, filas perdidas, cambiadas o duplicadas). Los mensajes se envían a un **App Server de Codex simulado** (`fixture/codex.mjs`), que registra cada petición con su `CODEX_HOME`. No es una verificación de proveedor.

### A. Instalación limpia

Paquete anterior y candidato, en recintos nuevos.

| Comprobación | Resultado |
| --- | --- |
| Instalación silenciosa (`/S`) | exit 0. `%LOCALAPPDATA%\Duovra` con `duovra.exe` 1.0.12, `WebView2Loader.dll`, licencias y `uninstall.exe`. `HKCU\…\Uninstall\Duovra` con `DisplayVersion 1.0.12` y Publisher `duovra`. `HKCU\Software\duovra\Duovra`. Accesos en el menú Inicio y en el escritorio. Nada en HKLM. |
| Asistente interactivo (candidato) | Bienvenida → carpeta → instalación → «Completando»; «Crear acceso directo en el escritorio» desmarcado por defecto (solo menú Inicio); «Terminar» cierra el asistente (Intro). |
| Arranque | Ventana en ≈ 0,5 s. Aviso de privacidad centrado (candidato). Sin puertos en escucha. El WebView no lleva `remote-debugging`. F12 y Ctrl+Mayús+I no abren DevTools. |
| Uso básico | Proyecto añadido con el selector nativo, mensaje enviado y respuesta del simulador, preferencias (densidad, tamaño, contraste) conservadas al reabrir desde el menú Inicio. |
| Telemetría | «Esta compilación no tiene el servicio de estadísticas activado». Antes de decidir no existe `telemetry-v1.sqlite3`. Tras «Continuar sin estadísticas»: `consent` con `enabled=0`, `installation_id=null`, 0 eventos y 0 lotes. El aviso no se repite. |
| Ajustes → Datos | Versión 1.0.12; WebView2 158; servicio de reportes «No configurado» (esperado en la compilación sin firmar). |
| Segunda instancia | Muestra «No se pudo iniciar la aplicación… Cierra otras ventanas de Duovra» y no toca los datos. |
| Errores de Windows | Ninguno de Duovra ni WebView2 en el registro de aplicaciones. |

### B. Actualización desde versiones oficiales

Secuencia: instalar la versión oficial → abrirla → sembrar con Duovra cerrada (`seed.mjs`) → usarla de verdad (proyecto nuevo por el selector, mensajes, mensaje en la conversación de la cuenta B, preferencias) → instalar 1.0.12 encima → abrir, revisar, enviar y reabrir dos veces. Datos sembrados: 2 proyectos, 3 conversaciones (fijada, borrador «Borrador sintético sin enviar €»), 18 mensajes con acentos y emoji, cuentas Codex A y B y Claude C con carpetas propias, cuenta activa B, sesiones por agente y cuenta (incluida una sin cuenta), uso, *insights*, un fondo personalizado y, en 1.0.11, memorias, revisiones, 12 entregas de memoria (`confirmed`, `uncertain`, `retracted`; cuentas A, C y NULL), instrucciones y prompts.

| | Desde 1.0.10 (actualizador: `/P /R /UPDATE`) | Desde 1.0.11 (`/S`) |
| --- | --- | --- |
| Instalador | exit 0; cierra y **relanza** la aplicación | exit 0; base intacta hasta el primer arranque (0 diferencias) |
| Migración | `user_version` 1 → **2**; `integrity_check` ok; 0 errores de clave externa; tablas nuevas de 1.0.11 y 1.0.12 creadas | `user_version` 1 → **2**; ok; 0 errores; tabla nueva `pending_result_owner` |
| Conservación | 61/61 filas; 0 perdidas y 0 duplicadas. Solo cambian `ui.lastConversationId` y `ui.lastProjectId` al navegar | 98/98 filas; 0 perdidas y 0 duplicadas (mismas dos claves de interfaz) |
| `memory_deliveries` | — (no existe en 1.0.10) | 12/12 entregas intactas con su cuenta (incluidas NULL y `retracted`); columna `account_key` generada; 2 entregas nuevas tras migrar |
| Respaldo premigración | `studio.pre-1.0.12.sqlite3.bak`, `user_version` 1, idéntico al estado previo en ambos sentidos (61/61) | idéntico (98/98) |
| Proyectos, conversaciones, borrador, preferencias | Visibles; borrador conservado; densidad, tamaño y contraste conservados | Igual |
| Aislamiento de cuentas | La conversación de B reanuda `thread-c-alfa-2` con `CODEX_HOME=C:\qa\home-B`. La de A, con B activa, **no** reanuda el hilo de A: abre uno nuevo con el contexto compartido | Igual |
| Reaperturas | 2 reaperturas sin cambios (0 diferencias) | Igual |

Ambos se ejecutaron con el paquete anterior y con el candidato, con los mismos resultados.

### C. Recuperación y rollback

Hay tres operaciones distintas, detalladas en [release-1.0.12-plan.md](../historico/release-1.0.12-plan.md#6-rollback).

| Caso | Resultado |
| --- | --- |
| C1. **Inseguro**: instalar 1.0.11 o 1.0.10 sobre la base migrada | Ninguna lo impide: abren la base de esquema 2 sin avisar y envían mensajes. **1.0.11 deja de registrar entregas de memoria** (C1b: tras dos turnos en un hilo nuevo, 0 entregas nuevas y la `uncertain` sigue igual), porque su `ON CONFLICT` usa una clave única que ya no existe. Por eso el procedimiento exige restaurar el respaldo. |
| C2. **Seguro**: mover el perfil, restaurar `studio.pre-1.0.12.sqlite3.bak` como `studio.sqlite3` e instalar la versión anterior | 1.0.11 y 1.0.10 abren el estado previo exacto (`user_version` 1) y siguen funcionando. Solo cambian la conversación usada y su sesión. |
| C3. Volver a actualizar tras C2 | Migra otra vez sin pérdidas y crea un respaldo nuevo idéntico al estado restaurado. |
| C3b. Respaldo antiguo dejado en el perfil | 1.0.12 **no lo sustituye** (comportamiento del código: si existe, no se rehace). Lo escrito entre las dos migraciones no queda en ese respaldo. Por eso el procedimiento dice *mover* el perfil. |
| C4. Base de una versión futura (`user_version` 99) | No se toca (0 diferencias). Mensaje genérico «No se pudo iniciar… Cierra otras ventanas…»; no indica que se necesita una versión más reciente (observación menor, sin corregir). |
| C5. Base dañada | No se sobrescribe (hash idéntico) y se muestra el mismo mensaje. |
| C6. Copia y restauración `.duovra` (Ajustes → Datos) | Copia idéntica al estado (107/107 filas + `duovra_backup`). La restauración muestra el resumen exacto («3 proyectos, 4 conversaciones, 26 mensajes y 1 fondo»), reinicia en 1 s y vuelve al estado copiado. El mensaje posterior a la copia queda en `backups\antes-de-restaurar-*.duovra`. Solo cambia el propietario de resultados pendientes (nueva generación, previsto). |

### D. Desinstalación

| Caso | Resultado |
| --- | --- |
| Silenciosa con la aplicación **abierta** | exit 0; la cierra; retira binarios, `Uninstall\Duovra` y accesos directos; **conserva** el perfil (0 diferencias) y `HKCU\Software\duovra\Duovra`. Sin procesos residuales de Duovra. |
| Reinstalación | Reutiliza el perfil conservado (0 diferencias, preferencias intactas). |
| Interactiva marcando «Eliminar los datos de aplicación» | Retira además `%APPDATA%\dev.duovra.studio.beta`, `%LOCALAPPDATA%\dev.duovra.studio.beta` (WebView) y `HKCU\Software\duovra`. |
| Instalador con la aplicación abierta (`/P /R /UPDATE` y `/S`) | La cierra, instala y, con `/R`, la relanza; datos intactos. |

### E. ZIP portátil (paquete anterior; el candidato no tiene ZIP)

`e3c7f8cc…` íntegro según `SHA256SUMS.txt`; 7 archivos, incluido `PORTABLE.txt`. Su `duovra.exe` difiere del instalado solo en 3 bytes: la marca del tipo de paquete de Tauri (`UNK` frente a `NSS`). Arranca sin instalar nada ni escribir en el registro, y la carpeta del ZIP no cambia. **No aísla datos**: usa `%APPDATA%\dev.duovra.studio.beta`, y el instalado abre después ese mismo perfil (0 diferencias). Con ambos abiertos a la vez, el segundo muestra el aviso de datos en uso. Se cierra sin procesos residuales y la carpeta se retira por completo.

## Qué no cubre esta validación

- La release **firmada**: actualizador con descarga y verificación de firma, `latest.json` y servicio de reportes configurado. Se repite con los artefactos del workflow (plan de publicación, paso 7).
- Proveedores reales: el App Server es simulado y Claude Code no está instalado en el recinto.
- Otros idiomas de Windows y pantallas de alta densidad (el recinto es `es-ES`, 1076×573).

## Reproducción

Entrada de solo lectura `output/qa/sandbox/in` (paquetes, `node.exe` portátil, simulador, scripts); salida `output/qa/sandbox/out`. Configuración `duovra-1.0.12.wsb`: red, vGPU, audio, vídeo, impresoras y portapapeles desactivados, 2.560 MiB. `scripts/agent.ps1` ejecuta en orden los `.ps1` que aparecen en `in\queue`; desde el anfitrión, `push.sh <nombre> [segundos]` encola un script y espera su resultado. Escenarios: `clean.ps1`, `upgrade.ps1 -From 1.0.10|1.0.11 [-Mode …] [-New …]`, `rollback.ps1`, `rest.ps1` y `c6.ps1`. Las evidencias del paquete anterior están en `out-790d809f/`; las del candidato, en `out/`. Los intentos descartados, por fallos del propio script, se conservan en `out-790d809f/descartado*/` y `out/C6-*-intento/`.

## Pendiente sobre los artefactos firmados (fase E)

El rediseño del aviso de consentimiento y la regla «sin servicio no hay aviso ni decisión» (28/11/2026, noche) cambian el comportamiento descrito arriba en la fila «Telemetría»: con un paquete sin endpoint ya **no** aparece el aviso ni se crea `telemetry-v1.sqlite3`. Ningún paquete local incluye estos cambios. Con los artefactos firmados (que sí llevan el endpoint de producción) hay que repetir la batería de Sandbox y añadir, en Sandbox **con red**:

1. Instalación limpia: el aviso aparece una vez, centrado, en el idioma de Windows; Escape lo oculta sin decidir y reaparece en el siguiente arranque.
2. Rechazar: `consent.enabled=0`, sin identificador; reiniciar Duovra y reinstalar encima no lo muestran; 0 peticiones al dominio de Analytics.
3. Aceptar (perfil aparte): 202 en `/api/v1/ingest` y datos en el panel; reiniciar no lo muestra.
4. Revocar en Ajustes → Datos y diagnóstico: cola e identificador locales vacíos y 0 peticiones; volver a activar crea otro identificador.
5. Actualización desde 1.0.11 y 1.0.10: el aviso aparece una vez tras actualizar.
6. Sin red: sin errores visibles; el lote se envía al recuperar la conexión.
7. Ajustes muestra reportes y Analytics configurados y el actualizador habilitado; el binario no contiene el puente CDP, depuración remota, simuladores, fixtures ni endpoints de prueba.

## Cambio de modelo de telemetría (29/11/2026)

Los pasos anteriores corresponden al régimen de **consentimiento**, que es el que incrustan los artefactos firmados mientras `services/analytics/legal-basis.json` no acredite ninguna métrica (hoy, ninguna). No se ha generado ni validado ningún paquete con este cambio: se validará sobre los artefactos firmados de la CI (fase E). Si la build firmada llega a incluir métricas automáticas (`STUDIO_TELEMETRY_AUTOMATIC` no vacío), añadir en Sandbox **con red**:

8. Instalación limpia: aparece una vez el aviso **informativo** (un único «Continuar», textos acordados, centrado); antes de pulsarlo 0 peticiones y sin `telemetry-v1.sqlite3`; Escape lo oculta sin registrar y reaparece en el siguiente arranque.
9. Tras «Continuar»: la tabla `automatic` tiene `notice_revision` vigente y `objected=0`; la tabla `consent` **sigue sin fila** (no hay aceptación ficticia); 202 en `/api/v1/ingest` con solo las métricas automáticas.
10. Reiniciar Duovra, reiniciar Windows y reinstalar encima: el aviso no reaparece y la tabla `automatic` se conserva.
11. Actualización desde 1.0.11 y 1.0.10 con un perfil que **rechazó** el consentimiento en un candidato de 1.0.12: la oposición se conserva (`objected=1`), sin aviso y 0 peticiones.
12. Ajustes → Datos y diagnóstico: «Oponerme a las estadísticas automáticas» deja 0 peticiones, cola e identificador automáticos vacíos y el marcador `telemetry-v1.objected`; «Retirar la oposición» crea otro identificador.
13. «Permitir estadísticas opcionales» añade solo las métricas con consentimiento, sin un segundo identificador ni otra instalación nueva.

## Artefactos firmados definitivos (29/11/2026)

Workflow *Preparar release firmada de Windows*, run 46293512271, commit `205361b` de `main` (merge del PR 24, mismo árbol que `b76c666`, con CI y CodeQL en verde). El régimen jurídico del log indica «Recopilación: autorizada» y «Automáticas: ninguna». Rust 219/219.

| Comprobación | Resultado |
| --- | --- |
| Versión | `build.json`: 1.0.12, `dev.duovra.studio.beta`, commit 205361b, `modified: false`. `duovra.exe` ProductVersion 1.0.12 |
| Hashes | `SHA256SUMS.txt` OK para setup, ZIP, `.sig` y `latest.json`. Setup `9fc91c70…a421` |
| Actualizador | `latest.json` 1.0.12, `windows-x86_64`, URL `releases/download/v1.0.12/…-setup.exe`; firma idéntica al `.sig`. Firma minisign (Ed25519 sobre BLAKE2b-512) y firma global verificadas con la clave pública de `tauri.conf.json`, igual que en v1.0.11 (ID 8B4DC93E1778B3DF). El canal `releases/latest` solo se puede probar tras publicar |
| Secretos y QA | ZIP: ejecutable, WebView2Loader y licencias. Sin `TAURI_SIGNING`, `GITHUB_TOKEN`, `SESSION_SECRET`, `ghp_`/`github_pat_` reales, `STUDIO_QA*`, puente CDP (`CallDevToolsProtocolMethod`, `Runtime.evaluate`) ni `remote-debugging-port`. `qa_isolation` solo aparece como guarda que falla cerrada («QA: instancia no aislada»). `PRIVATE KEY` y `ghp_` son la tabla de etiquetas PEM y los patrones de redacción |
| Endpoints incrustados | Ingestión de Analytics y servicio de reportes. Ajustes muestra «Servicio de estadísticas configurado». Reportes en producción: 400 ante un cuerpo inválido (no crea incidencias) |

### Windows Sandbox con los artefactos firmados

Recinto sin red (`Networking=Disable`), 2.560 MiB y carpetas `in` (solo lectura) y `out`. Evidencias en `output/qa/sandbox/out/` (cola `in/queue`, scripts `in/scripts`). Nada se ejecutó en el Windows anfitrión.

| Escenario | Resultado |
| --- | --- |
| A. Instalación limpia (asistente) | exit 0, 1.0.12 instalada, ventana en ≈ 0,55 s, sin remote-debugging, F12 y Ctrl+Mayús+I sin DevTools. Aviso «Ayúdanos a mejorar Duovra» con «Continuar sin estadísticas» y «Compartir estadísticas»; antes de decidir no existe `telemetry-v1.sqlite3` |
| A. Rechazo | `consent.enabled=0`, `installation_id=null`, 0 agregados y 0 lotes. El aviso no se repite al reabrir |
| D. Desinstalar y reinstalar | Desinstalar con la app abierta o cerrada: exit 0, perfil conservado (0 diferencias). La reinstalación reutiliza el perfil |
| B. Actualización desde 1.0.10 (`/P /R /UPDATE`) | Relanza la app; `user_version` 1 → 2; 61 filas sin pérdidas ni duplicados (solo cambian las 2 claves de interfaz); respaldo premigración idéntico en ambos sentidos; borrador conservado; aislamiento de cuentas A/B correcto |
| B. Actualización desde 1.0.11 (`/S`) | Base intacta hasta el primer arranque; 98 filas sin pérdidas; respaldo idéntico; tercera apertura sin cambios |
| C. Rollback | Inseguro (1.0.11/1.0.10 sobre esquema 2) y seguro (restaurar `studio.pre-1.0.12.sqlite3.bak`); volver a actualizar tras el rollback sin pérdidas |
| C6. Copia y restauración | Copia creada; la restauración devuelve el estado copiado. Reinstalar con la app abierta, desinstalación interactiva con borrado de datos, ZIP portátil y convivencia con la versión instalada: sin diferencias |
| Sin conexión | Todo el recinto funciona sin red: instalaciones, migraciones, mensajes con el simulador, copias y reaperturas |

### Consentimiento y red controlada

En el recinto, `duovra-analytics-ingest.duovra.workers.dev` se resuelve a 127.0.0.1 mediante `hosts`. Un sumidero local (`listen443.mjs`) registra cada intento de conexión y su SNI y no responde TLS. Así, ningún envío llega a la producción.

| Escenario | Resultado |
| --- | --- |
| T1. Rechazo y ciclo completo | Tras rechazar, en 16 min no hay intentos de conexión, agregados ni cola |
| U1. Aceptación | `enabled=1`, `installation_id=null`. Agregados del día solo en el equipo; la tabla `activity` recuerda lo ya aportado (día/mes) |
| U2. Día cerrado (reloj +1 día, sincronización de hora desactivada) | 1 intento hacia el sumidero con SNI del host de ingestión (21:02:53). Lote pendiente con `schema, batchId, version, scope, events`; 12 eventos `day/metric/key/value\|counts` del día cerrado; sin identificadores, horas ni valores exactos |
| U3. Retirada en Ajustes | «Estadísticas opcionales desactivadas» al instante; 0 agregados y la cola vaciada; 0 intentos en el ciclo siguiente |
| U4. Reapertura | Sin aviso; sigue desactivada |

**Incidencias del arnés, no del producto:**

- En A, el mensaje de prueba no se envió. Como en el candidato, el asistente sigue abierto tras «Terminar» y la tecla Intro fue a su ventana. En T1 y U1, con instalación silenciosa y perfil nuevo, el envío funciona.
- El primer intento de T2/T3 no es válido: la sincronización de hora de Hyper-V devolvió el reloj a la fecha real. Además, PowerShell contó mal el registro UTF-8. Se repitió como U1-U4 con la sincronización detenida, y el recuento sale del propio registro.
- U5 (mensaje tras apagar el sumidero) no es concluyente: el mensaje no apareció en 20 s. Se registra sin darlo por superado.

No verificado aquí: la actualización desde Ajustes por el canal público `releases/latest`, que solo sirve releases publicadas. Hay que comprobarla tras publicar, como en 1.0.11.

## Tras la publicación (29/11/2026): actualización real desde 1.0.11 por el canal público

Recinto con red (`duovra-1.0.12-update-channel.wsb`, carpetas `in-upd`/`out-upd`). 1.0.11 oficial con datos sintéticos. El indicador «Actualización disponible · 1.0.12» aparece solo. Con Intro se abre «Novedades de Duovra» con las notas de 1.0.12 y «Actualizar ahora». La aplicación descarga, verifica, instala y se relanza en 10 s. `duovra.exe` instalado: 1.0.12, `b929ba34…`, idéntico al firmado. Esquema 1 → 2, 92/92 filas, respaldo idéntico. Aviso de estadísticas rechazado: 0 agregados y sin cola. Al reabrir no se repite. Intentos 1 y 2 del arnés, no válidos (el patrón `^Ajustes$` no coincidió y el indicador no responde a `Invoke` de UI Automation): `out-upd-intento1/` y `out-upd-intento2/`.
