# Duovra 1.0.24 — Precisión (notas técnicas)

Versión de correcciones (Windows). Notas de usuario: [CHANGELOG](../CHANGELOG.md#1024).

Convención: **[V]** = comprobado al redactar estas notas (10/12/2026, rama `feat/duovra-1.0.24`). La integración, la release firmada y el despliegue de Analytics se registran en la GitHub Release `v1.0.24`.

## Procedencia

| Dato | Valor |
|---|---|
| Commit de funcionalidad | `abd3f53` — «fix: diffs completos, contexto 1M, cuota de Google estable, mascota, tarifas Gemini y Live Preview por conversación (1.0.24)» (32 archivos) [V] |
| Pruebas locales | `npm run typecheck`, Vitest, Rust `--lib` y Node en verde [V]. Sin pruebas con proveedores reales: Claude, Codex y `agy` se verificaron con eventos simulados. |

## 1. Diffs del turno

- `Messages.tsx`: `ChangesSummary` solo se monta con el turno terminado (`!live`).
- `claude.rs` (`structured_changes`): con `tool_use_result.structuredPatch` de `Edit`/`MultiEdit`/`Write` se construye un diff unificado con cabeceras `---`/`+++` (o solo los hunks si la ruta no es segura); un `Write` de creación pasa a `add` con su contenido y una sobrescritura usa `originalFile` como texto anterior. Límite de 4 MiB; si falta o es ilegible, se conservan los parámetros de la herramienta.
- `changes.ts` (`normalizeChange`): las altas y bajas de Codex traen el contenido completo en `diff`; se reinterpretan como `newText`/`oldText`. Un `diff` vacío por archivo se descarta.
- `hasDiffContent` decide si una fila se puede abrir. Sin texto (binario o sin fuente), la fila es estática (`data-static`, botón desactivado en Workbench) y desaparece el texto «Diff no disponible». Una sobrescritura sin contenido previo pasa a `partial` sin recuento (contrato C02: sin falsos −0).

## 2. Ventana y ocupación de contexto

- `model_context_window`: Opus/Sonnet ≥ 4.6 (`large_window_family`, que ignora fechas como `claude-3-7-sonnet-20250219`) y los alias `opus`, `sonnet`, `opusplan` → 1 000 000. `init.contextWindow` y `modelUsage[].contextWindow` siguen prevaleciendo.
- `StreamParser::step_tokens`: ocupación = `input + cache_read + cache_creation + output` de la petición más reciente; `message_start` y `message_delta` de la misma petición se combinan. `result.usage` ya no se usa como ocupación.
- Eventos con `parent_tool_use_id` o `isSidechain` no tocan el medidor. `merge_live_usage` sigue impidiendo que baje dentro de un turno sin compactar.

## 3. Cuota de Google (`agy`)

- `google.rs`: `agy usage --json` y, si falla sin timeout, `agy -p /usage --output-format json --print-timeout 20s`; `QUOTA_TIMEOUT` de 20 s por variante; `QUOTA_LOCK` (single-flight); el refresco automático devuelve la lectura guardada si hay un turno de Google activo. `quota_refresh_all` lanza Google aparte para no cortarlo a 4,5 s.
- Fallos 503/429/red se marcan como temporales (`quota_failure_text`, traducidos en `i18n/backend.ts`).
- `quota.ts`: espera de 45 s en la interfaz; un fallo temporal conserva la última lectura también en el refresco manual. `quotaAuto.ts`: backoff 5 s → 15 s → 45 s con ±20 % de jitter (`retryDelay`) y pausa del sondeo con un turno de Google en curso.
- El formato de salida de la variante `-p /usage` no se ha verificado con un `agy` real: `usage_json` lo busca en una línea JSON o dentro de `response`/`result`.

## 4. Mascota

- `MascotHost.tsx`: al montarse `ChatView` entero (p. ej. desde Estadísticas) el efecto de colocación corría antes de que React enlazara la ref del escenario padre y no se repetía. Ahora reintenta en un microtask, antes del primer pintado. Verificado en el navegador con el modo mock.

## 5. Tarifas

- `pricing.ts`: Gemini 4 Neon/Carbon/Argon/Hydrogen (con variantes `-cyber`), 3.6–3.8 Flash y 3.5 Flash-Lite, con las tarifas confirmadas el 10/12/2026.
- Orchestrator agregado: tarifa híbrida `estimate: true`, media a partes iguales entre planificador (Neon o Carbon) y Hydrogen. Estadísticas la muestra con «≈» y una nota.

## 6. Live Preview por conversación

- `src/state/livePreviewHistory.ts` (+ test): por conversación, pila de entradas con índice, recientes (12) y fecha; persistido en el ajuste `ui.livePreview.conversations` (200 conversaciones como máximo).
- `setLive` registra la página cargada en la conversación activa del espacio; Atrás/Adelante de la barra recorren esa pila; el Omnibox muestra sus recientes; al volver a una conversación se restaura su última dirección local.
- La ventana independiente (`LivePreviewBar.tsx`) sigue usando el historial nativo.

## 7. Tooltip

- `controls.css`: `.tooltip` no tenía `position: fixed` y quedaba al final del documento (abajo a la izquierda). Ahora es `fixed`, `width: max-content` y `pointer-events: none`.
- `Tooltip.tsx`: dentro de un `<dialog>` (Workbench) el origen de `fixed` se mide con una sonda en (0, 0) y se descuenta. Verificado en el navegador: el globo queda sobre «Abrir en el navegador» y Live Preview conserva su altura.
