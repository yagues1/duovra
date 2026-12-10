# Duovra 1.0.22 — Workbench (notas técnicas)

Publicada el 9 de diciembre de 2026 como `v1.0.22` (Windows). Notas de usuario: [CHANGELOG](../CHANGELOG.md#1022).

Convención: **[V]** = comprobado en el repositorio o en GitHub al redactar estas notas (9/12/2026, rama `feat/duovra-1.0.23`). Estas notas se escriben a posteriori a partir del código y de los commits.

## Procedencia

| Dato | Valor |
|---|---|
| Commit de funcionalidad | `74c49be` — «feat: Workbench rediseñado, mascota sin saltos y permisos más limpios (1.0.22)» (45 archivos) [V] |
| Commit de versión | `c459069` — versión 1.0.22 y notas [V] |
| Integración | merge `--no-ff` `c4084b2` en `main` («Release Duovra 1.0.22 — Workbench») [V] |
| Release | `v1.0.22`, publicada el 2026-12-09 18:35 UTC con 6 adjuntos, firmada por `release.yml` (run `48371644844`) [V] |
| CI de `main` | run `48371570575`: el primer intento falló en `agents::sim_tests::el_temporizador_de_una_compactacion_codex_no_cierra_la_siguiente` (`sim_tests.rs:422`, temporizadores reales bajo carga) y pasó al reintentar el job [V]. Se estabiliza en 1.0.23. |
| Analytics | la ingestión acepta 1.0.22 desde la versión `cd2cb6de`, desplegada desde `analytics/production` |

## Workbench

| Área | Archivos | Notas |
|---|---|---|
| Estructura | `src/components/panel/PanelResize.tsx`, `src/hooks/useLayout.ts`, `WorkbenchTabs.tsx` | Ancho redimensionable desde el borde izquierdo y persistido; vista amplia al 50 %; badges de errores y cambios en las pestañas. |
| Actividad | `ActivityTimeline.tsx`, `src/lib/activityTimeline.ts` (+ test) | Resumen compacto, filtros (ediciones, comandos, errores), filas con objetivo, duración y estado, lecturas consecutivas agrupadas y detalle desplegable. |
| Archivos | `WorkspaceFiles.tsx`, `fileKinds.tsx`, `CodeLines.tsx` | Búsqueda instantánea, filtro de modificados, iconos por extensión, estado Git (M, U, A), mención `@ruta` y visor con números de línea. |
| Cambios | `WorkspaceGit.tsx`, `DiffViewer.tsx`, `src/lib/splitDiff.ts` (+ test) | Último turno del agente o estado de Git; preparar, quitar del índice y descartar por archivo o grupo; diff con navegación y vista unificada o dividida. |

### Acciones de Git (`workspace_git_apply`)

`src-tauri/src/workspace.rs` (`git_apply`), registrado en `commands.rs` y `lib.rs`:

- **Preparar**: `git add --all -- <rutas>`.
- **Quitar del índice**: `git restore --staged -- <rutas>`; en un repositorio sin commits, `git rm --cached -q -- <rutas>`.
- **Descartar** (la interfaz pide confirmación): `git restore --worktree` para las rutas con seguimiento y `git clean -f -q` para las nuevas.
- Se rechazan las rutas con filtros de Git (`check-attr filter`: LFS, clean/smudge), porque Duovra los neutraliza al leer y escribir sin ellos guardaría contenido distinto. `check-attr` no ejecuta nada.
- Prueba: `duovra_1022_preparar_quitar_y_descartar` (repositorio temporal, con y sin commits) [V: existe en el código].

## Live Preview

- Comprobación de puertos solo en hosts locales (`src/lib/livePreview.ts`): desaparece el falso aviso del puerto 443.
- Barra de direcciones (`Omnibox.tsx`) con puertos, `localhost`, dominios, archivos `.html` e historial.
- Pantalla inicial (`PreviewStart.tsx`, `devServer.ts` + test): servidores que escuchan e «Iniciar servidor dev» del proyecto.
- Tamaños rápidos Escritorio, Tablet y Móvil; auto-recarga al terminar las ediciones del agente (`autoReload.ts`); envío de errores de consola y capturas al chat.

## Mascota y permisos

- `MascotHost.tsx`: la mascota queda oculta hasta la primera medición válida y no anima el montaje, así que ya no aparece a la izquierda ni salta desde el centro.
- `PermissionMenu.tsx` y `composer.css`: sin punto ámbar en el botón de permisos ni bloque «Permiso habitual» en su menú.

## Pendientes que quedaron abiertos

- Test intermitente de `sim_tests` (ver Procedencia): corregido en 1.0.23.
- Panel de Analytics con el rango «1.0.12–1.0.19»: actualizado en `analytics/production` (`026322f`), sin desplegar.
- La web oficial no se sincronizó por petición expresa.
