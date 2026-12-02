# Duovra 1.0.13: publicación (01/12/2026)

**Estado: publicada.** GitHub Release [v1.0.13](https://github.com/yagues1/duovra/releases/tag/v1.0.13) estable y *latest*, publicada el 01/12/2026 a las 08:19 UTC. Etiqueta `v1.0.13` sobre `39cf633` (merge del PR 26). Novedad principal: **Duo Mode** ([documentación](../duo-mode-1.0.13.md)).

## URLs públicas

| Recurso | URL |
| --- | --- |
| Release | https://github.com/yagues1/duovra/releases/tag/v1.0.13 |
| Canal del actualizador | https://github.com/yagues1/duovra/releases/latest/download/latest.json |
| Web (ES / EN) | https://duovra.pages.dev · https://duovra.pages.dev/en |

## Cierre del PR 26

Último commit `dc7a2a6` (solo documentación sobre `5bfb406`). Verde antes del merge: CI *Frontend · typecheck, tests, build* (TypeScript, Vitest, build y pruebas Node), *Windows · Rust tests and unsigned build* y CodeQL (actions, C#, JavaScript/TypeScript y Rust). La QA nativa WebView2 13/13 del run [46515099608](https://github.com/yagues1/duovra/actions/runs/46515099608) se conserva: los commits posteriores solo cambian documentación. El diff no contiene secretos (solo valores ficticios de las pruebas de redacción), configuraciones privadas ni temporales.

## Artefactos publicados

Generados por *Preparar release firmada de Windows* (run [46600324829](https://github.com/yagues1/duovra/actions/runs/46600324829), commit `39cf633`, entorno `release`). En el run: régimen de Analytics «autorizada / automáticas: ninguna» y 270 pruebas Rust correctas. Los adjuntos publicados son idénticos byte a byte a los del workflow y a los validados en Windows Sandbox.

| Archivo | SHA-256 (inicio) |
| --- | --- |
| `Duovra-1.0.13-windows-x64-setup.exe` | `ac541601dbcd5316` |
| `Duovra-1.0.13-windows-x64-portable.zip` | `7637a2db3ce4f4de` |
| `Duovra-1.0.13-windows-x64-setup.exe.sig` | `c78f646f3d9c83e0` |
| `latest.json` | `62c1ee82614d095b` |
| `SHA256SUMS.txt` | — (contiene los cuatro anteriores) |
| `build.json` (versión 1.0.13, commit 39cf633, `modified: false`) | — |

Comprobaciones de integridad (24/24, con la clave pública de `tauri.conf.json` de 1.0.12):

- Firma minisign (Ed25519 sobre BLAKE2b-512) y firma global válidas; comentario firmado con `version:1.0.13`.
- `latest.json` anuncia 1.0.13, solo `windows-x86_64`, con la URL del instalador de `v1.0.13` (200) y la misma firma que el `.sig`.
- Distribución sin puente QA ni simuladores: el código de aislamiento de QA solo se compila con la *feature* `qa-isolation`, desactivada en la release, igual que en 1.0.12. Sin credenciales ni rutas locales en el ejecutable.

## Windows Sandbox (artefactos definitivos)

Datos sintéticos, App Server de Codex simulado (no es verificación de proveedor), sin cuentas reales y sin tocar la instalación personal. Evidencias en `output/qa/sandbox/` (ignorado por Git).

| Escenario | Resultado |
| --- | --- |
| Instalación limpia con asistente y silenciosa | exit 0, `duovra.exe` 1.0.13, sin puertos en escucha ni `remote-debugging`, aviso de estadísticas sin preselección, sin errores de Windows. |
| Desinstalar con la app abierta y reinstalar | Perfil conservado (0 diferencias) y reutilizado. |
| Actualización desde 1.0.12 firmada (`/S` y `/P /R /UPDATE`) | 99/99 filas conservadas antes del primer arranque; tras abrir solo cambian `ui.last*`. Esquema 2 sin cambios, `duo_runs` y `duo_phases` creadas, `integrity_check` ok, 0 errores de clave externa. Conversaciones, cuentas (A, B y sin cuenta), memorias, instrucciones, borrador y preferencias conservados. Mensajes normales tras actualizar con respuesta. |
| Duo Mode | Botón disponible; las tres modalidades se eligen desde el menú; Ajustes → Duo Mode muestra modalidad, aprobación, modelos y límites, y la modalidad predeterminada se guarda (`duo.modality`). Al desactivar Duo, la conversación normal sigue funcionando. Sin CLI reales, la cadena muestra los modelos como no disponibles (esperado). |
| Recuperación de ejecuciones persistidas | Una ejecución sembrada en `building` con la fase de Codex en curso queda `awaitingIntervention`, paso `build`, fase `interrupted` y aviso de revisar Git; la que esperaba aprobación no cambia. El simulador no recibe ningún turno nuevo. Una segunda apertura no cambia nada. |
| ZIP portátil | Arranca, envía y recibe; no crea registro de desinstalación. |
| Actualización real por el canal público (recinto con red) | 1.0.12 muestra «Actualización disponible · 1.0.13» con las notas de Duo Mode; «Actualizar ahora» descarga, verifica, instala y relanza en 10 s. `DisplayVersion` 1.0.13, conversación previa intacta, mensaje nuevo enviado, aviso de estadísticas no repetido. |

### No concluyentes (no se cuentan como superados)

1. **Primer envío en un perfil nuevo.** Con 1.0.13, en 3 de 6 primeros envíos automatizados en un perfil nuevo (instalación con asistente, instalación silenciosa y la primera prueba de un recinto nuevo) el texto quedó en el compositor sin enviarse; un segundo Intro lo envió. No se pierde texto. En una comparación directa, 1.0.12 envió bien en su única prueba y 1.0.13 envió bien en dos de tres, así que no hay evidencia de regresión. En 1.0.12 ya se registró el mismo síntoma en el escenario A.
2. **Tarjeta Duo tras la recuperación.** La recuperación se comprobó en la base de datos. La tarjeta se ancla a los mensajes de la ejecución, y la siembra sintética no los tiene, así que no se pudo ver en la interfaz.
3. **Ejecución completa de Duo con proveedores reales en la versión publicada.** No se ha probado, por decisión expresa del propietario. Las pruebas reales anteriores (Haiku/Luna y Opus/Sol, `completedWithNotes`) se hicieron sobre la rama, no con el instalador publicado.

## Web oficial

Rama `main` de `duovra-web-prototype`, commit `674cf76`. Desplegada en Cloudflare Pages (despliegue `bb17959d`):

- Versión 1.0.13 y enlaces al instalador y al ZIP de `v1.0.13`.
- Duo Mode como novedad principal en ES/EN, con el mensaje y las tres modalidades, y capturas reales de la build de QA de 1.0.13.
- `qa:release` correcta en `/` y `/en`. `/`, `/en`, `/privacidad` y `/en/privacy` responden 200 y `/lab` 404. Sin errores de consola ni desbordamiento en móvil. `duovra.vercel.app` sigue con 308.

**Pendiente del propietario:** el dominio de producción sirve el *beacon* de Cloudflare Web Analytics (`static.cloudflareinsights.com`). No está en el código de la web: Cloudflare lo inyecta en los despliegues nuevos y no aparece en los anteriores (`fbe9723f`, `358367d4`). Contradice la política, que declara que la web no usa analítica ni recursos de terceros. Para desactivarlo: Cloudflare → Workers & Pages → `duovra` → Metrics → Web Analytics → *Disable*. Después, redespliega con `npm run deploy` y comprueba que la portada ya no lo incluye.

## Analytics

- **Ingestión:** sin cambios en esta publicación. Ya admitía 1.0.12 y 1.0.13 (versión `8b01fddb`, rollback `3ac5cbf9`).
- **Panel:** desplegado el 01/12 desde la rama local `feat/analytics-1.0.13-dashboard` (`c4737af`, que incluye la autenticación nativa de iOS y la caché de descargas). Versión `a3734c4c`, rollback `55dd6bfb`. Contrato `VERSIONS = ["1.0.12", "1.0.13"]`. Antes del despliegue: 40/40 pruebas Node y *dry-run* correcto.
- **Comprobaciones posteriores:** `/` redirige al inicio de sesión, `/auth/login` va a Google con PKCE, `/api/v1/stats` sin sesión da 403 y `/auth/native/token` existe (400 ante un cuerpo vacío). No se ha iniciado sesión con la cuenta real.

## Procedimiento de recuperación

- **Release o actualizador:** `gh release edit v1.0.12 --repo yagues1/duovra --latest`. Las instalaciones de 1.0.12 dejan de ver 1.0.13. Quien ya la tenga la conserva. La base no cambia de versión de esquema; la vuelta atrás con el instalador de 1.0.12 no se ha probado, así que conviene restaurar una copia hecha antes de actualizar.
- **Web:** en Cloudflare Pages, promueve el despliegue anterior `fbe9723f` (web con 1.0.12) o redespliega el commit `942dfe4` de `duovra-web-prototype`.
- **Panel de Analytics:** `npx wrangler rollback 55dd6bfb-ba8a-44c2-b128-8fb8343a2317 --config services/analytics/wrangler.jsonc`.
- **Versiones anteriores:** los instaladores de v1.0.11 y v1.0.12 siguen disponibles (200).
