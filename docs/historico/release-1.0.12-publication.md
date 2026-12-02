# Duovra 1.0.12: publicación (29/11/2026)

**Estado: publicada.** GitHub Release [v1.0.12](https://github.com/yagues1/duovra/releases/tag/v1.0.12) estable y *latest*, publicada el 29/11/2026 a las 20:29 UTC. Etiqueta `v1.0.12` sobre `205361b` (merge del PR 24).

## URLs públicas

| Recurso | URL |
| --- | --- |
| Release | https://github.com/yagues1/duovra/releases/tag/v1.0.12 |
| Canal del actualizador | https://github.com/yagues1/duovra/releases/latest/download/latest.json |
| Web (ES / EN) | https://duovra.pages.dev · https://duovra.pages.dev/en |
| Política de privacidad (ES / EN) | https://duovra.pages.dev/privacidad · https://duovra.pages.dev/en/privacy |
| Dirección anterior | https://duovra.vercel.app → 308 a duovra.pages.dev (se conserva para versiones anteriores) |

## Artefactos publicados

Generados por el workflow *Preparar release firmada de Windows* (run 46293512271, commit 205361b). Son idénticos byte a byte a los validados en Windows Sandbox y a los descargados de la release publicada.

| Archivo | SHA-256 (inicio) |
| --- | --- |
| `Duovra-1.0.12-windows-x64-setup.exe` | `9fc91c70610cf392` |
| `Duovra-1.0.12-windows-x64-portable.zip` | `f22ee1c9abdebe5c` |
| `Duovra-1.0.12-windows-x64-setup.exe.sig` | `d49b2c2ba3951a2a` |
| `latest.json` | `30e35c5247710856` |
| `SHA256SUMS.txt` | `e9e1b682f112a2f0` |
| `build.json` (versión 1.0.12, commit 205361b, `modified: false`) | `d23eeb6c8ce56115` |

## Comprobaciones posteriores a la publicación

- **Descargas públicas:** los seis artefactos descargados de la release coinciden con `SHA256SUMS.txt` y con los validados. El `latest.json` del canal público anuncia la 1.0.12 con la URL del instalador (200).
- **Firma del actualizador:** minisign (Ed25519 sobre BLAKE2b-512) y firma global válidas con la clave pública de `tauri.conf.json`, la misma que en 1.0.11. El comentario firmado indica `version:1.0.12`.
- **Actualización real desde 1.0.11 por el canal público:** Windows Sandbox con red, sin tocar ninguna instalación personal.
  - 1.0.11 detecta «Actualización disponible · 1.0.12» y muestra las notas de 1.0.12.
  - Con «Actualizar ahora», descarga, verifica, instala y se relanza en 10 s. El `duovra.exe` instalado es el firmado (`b929ba34…`).
  - Base de datos: esquema 1 → 2, 92/92 filas sin pérdidas ni duplicados, conversación y respuesta conservadas, respaldo `studio.pre-1.0.12.sqlite3.bak` idéntico al estado previo.
  - Aparece el aviso de estadísticas; tras rechazarlo, 0 agregados y sin cola. Al reabrir, el aviso no se repite.
- **Web:**
  - `qa:release` correcta en ES/EN (versión 1.0.12, instalador y ZIP). `/`, `/en`, `/privacidad` y `/en/privacy` responden 200 y `/lab` responde 404.
  - Sin errores de consola, peticiones a terceros ni desbordamiento horizontal en escritorio y móvil.
  - La redirección desde Vercel se conserva.
- **Servicios:**
  - Reportes: 400 ante un cuerpo inválido, sin crear incidencias.
  - Ingestión de Analytics abierta: 400 ante un lote inválido y 405 ante GET.
  - Panel: 403 sin sesión y redirección al inicio de sesión de Google.
  - D1 de producción vacía. Es lo esperado: solo se envían días cerrados y solo con consentimiento.
- **Versiones anteriores:** los instaladores de v1.0.10 y v1.0.11 siguen disponibles.

## Escenarios no concluyentes (no se cuentan como superados)

1. **Mensaje en la instalación limpia con asistente (Sandbox, escenario A).** El texto quedó en el compositor sin enviarse. Causa probable: el asistente NSIS sigue abierto tras «Terminar» en la automatización y recibió la tecla Intro (igual que con el candidato). El envío en perfil nuevo sí está comprobado con instalación silenciosa (T1 y U1).
2. **Mensaje tras apagar el sumidero de red (escenario U5).** El mensaje se envió por automatización, pero no apareció en la interfaz en 20 s. El funcionamiento sin red sí está cubierto por todo el recinto, que no tiene red.

**Nota del arnés:** en 1.0.11, el indicador «Actualización disponible» de la barra lateral no responde al `Invoke` de UI Automation, pero sí al teclado (Intro), que es lo que se usó.

## Procedimiento de recuperación

- **Release o actualizador:**
  - `gh release edit v1.0.11 --repo yagues1/duovra --latest` y `gh release edit v1.0.12 --repo yagues1/duovra --prerelease`. El canal `releases/latest` vuelve a servir 1.0.11, y las instalaciones de 1.0.11 dejan de ofrecer la 1.0.12.
  - Quien ya tenga 1.0.12 la conserva. Para volver a 1.0.11 hay que restaurar `studio.pre-1.0.12.sqlite3.bak` con Duovra cerrada (verificado en Sandbox, escenario C2).
  - Si el defecto es corregible, publica 1.0.13 en lugar de retirar la release.
- **Web:** en Cloudflare Pages (proyecto `duovra`), vuelve a promover el despliegue anterior: `358367d4` (web con 1.0.11) o `52a646e1`. También se puede redesplegar con `npm run deploy` desde el commit `dbc3c85` de `duovra-web-prototype`.
- **Analytics:** corte inmediato con `INGEST_ENABLED: "false"` en `services/analytics/wrangler.ingest.jsonc` y `npx wrangler deploy --config services/analytics/wrangler.ingest.jsonc`. La ingestión responde 503; los clientes reintentan con backoff y descartan lo no confirmado a los 8 días. La app no depende del servicio.
- **Reportes:** sin cambios en 1.0.12. Se aplica el procedimiento de `docs/production-setup-1.0.12.md`.

## Pendiente

- Retirar la redirección de `duovra.vercel.app` cuando 1.0.12 sea la versión mayoritaria (la política lo declara mientras exista).
- No verificados con la cuenta real:
  - Recepción del primer lote real en producción y su visualización en el panel. Requiere que algún usuario acepte y que su día se cierre.
  - Inicio de sesión real en el panel tras la publicación.
- Descargas de GitHub en el panel: dependen del cupo anónimo de la API (secreto opcional `GITHUB_TOKEN`).
