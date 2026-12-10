# Duovra 1.0.23 — Fluidez (notas técnicas)

Publicada el 10 de diciembre de 2026 como `v1.0.23` (Windows). Notas de usuario: [CHANGELOG](../CHANGELOG.md#1023).

Convención: **[V]** = comprobado en el repositorio o en GitHub al redactar estas notas (10/12/2026, rama `feat/duovra-1.0.24`). Estas notas se escriben a posteriori a partir del código y de los commits.

## Procedencia

| Dato | Valor |
|---|---|
| Commit de funcionalidad | `c48be51` — «feat: icono squircle, editar y reenviar, arrastrar/pegar, atajos y Live Preview (1.0.23)» (67 archivos) [V] |
| Commit de versión | `d40dd6c` — versión 1.0.23 y notas [V] |
| Integración | merge `--no-ff` `ec502a4` en `main` («Release Duovra 1.0.23 — Flow») [V] |
| Release | `v1.0.23`, publicada el 2026-12-10 11:20 UTC con 6 adjuntos, firmada por `release.yml` (run `48528932414`) [V] |
| CI de `main` | run `48528912926` en verde [V] |
| Analytics | la ingestión acepta 1.0.23 desde la versión `f9b42790`, desplegada desde `analytics/production` |

## Novedades

| Área | Notas |
|---|---|
| Editar y reenviar | Edición en el sitio de un mensaje propio; `truncate_conversation` → `Db::truncate_for_edit` descarta ese mensaje y los posteriores. Se bloquea con un turno activo o con mensajes en cola. |
| Arrastrar y pegar | Archivos e imágenes soltados sobre el chat (`chatDrop`, `workbenchDrag`); imágenes del portapapeles con `save_pasted_image` (PNG, JPEG o WebP, hasta 25 MB). |
| Atajos | Atajos personalizables en el ajuste `ui.shortcuts`, sin duplicados ni combinaciones reservadas; nuevos Ctrl+J, Ctrl+Shift+G, Ctrl+Shift+L y Alt+M. |
| Live Preview | La WebView2 se oculta bajo menús y diálogos; chip del servidor con «Detener servidor» (cierra el árbol de procesos) y parada automática opcional. |
| Títulos y preguntas | Títulos automáticos sin código, etiquetas, URLs largas ni rutas; las preguntas que Duovra no puede mostrar reciben un rechazo explícito en Claude y Codex. |
| Icono | Maestro `assets/brand/duovra-app-icon.svg` (squircle) y regeneración de los iconos. |
| Pruebas | Pruebas intermitentes de `agents::sim_tests` estabilizadas (pendiente de 1.0.22). |

## Pendientes que quedaron abiertos

- Panel de Analytics con textos del rango anterior: sin desplegar.
- La web oficial no se sincronizó por petición expresa.
- Corregidos en 1.0.24: mascota en la esquina al volver de Estadísticas, tooltip dentro del flujo del documento y diffs «no disponibles» en archivos fuera de Git.
