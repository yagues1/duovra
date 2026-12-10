# Duovra 1.0.21 — Clarity (notas técnicas)

Publicada el 9 de diciembre de 2026 como `v1.0.21` (Windows). Notas de usuario: [CHANGELOG](../CHANGELOG.md#1021).

Convención: **[V]** = comprobado en el repositorio o en GitHub al redactar estas notas (9/12/2026, rama `feat/duovra-1.0.23`). Estas notas se escriben a posteriori a partir del código y de los commits; no repiten pruebas que no se volvieron a ejecutar.

## Procedencia

| Dato | Valor |
|---|---|
| Commit de funcionalidad | `f27d636` — «feat: cuotas automáticas, Estadísticas con coste real y Ajustes en nueve bloques (1.0.21)» [V] |
| Commit de versión | `c4c02ba` — versión 1.0.21 y notas (`package.json`, `Cargo.toml`, `tauri.conf.json`, `release-notes.json`, contrato de Analytics) [V] |
| Integración | merge `--no-ff` `143afa5` en `main` («Release Duovra 1.0.21 — Clarity») [V] |
| Release | `v1.0.21`, publicada el 2026-12-09 16:48 UTC con 6 adjuntos, firmada por `release.yml` (run `48351059360`) [V] |
| Analytics | la ingestión acepta 1.0.21 desde la versión `d6635a7c` del Worker (`contract.mjs`: lista `VERSIONS`) |

## Cuotas automáticas

| Pieza | Dónde | Comportamiento |
|---|---|---|
| Planificador único | `src/state/quotaAuto.ts` (+ `quotaAuto.test.ts`) | Refresco al terminar o abortar un turno (antirrebote 1,5 s), al recuperar el foco si la lectura tiene más de 15 s y sondeo cada 45 s solo con la ventana visible. |
| Independencia por proveedor | `src/state/quota.ts` | Claude, Codex y Google se consultan en paralelo. Un fallo automático conserva el último valor válido y reintenta en silencio a los 4 s y 12 s. |
| Hidratación de Codex | `src/state/quota.ts` | Muestra al instante la última lectura persistida (patrón SWR) mientras llega la nueva. |
| Lectura forzada | `src/components/shell/HaloQuota.tsx` | Clic en el orbe = lectura nueva; el tooltip indica la antigüedad del dato. |
| Backend | `src-tauri/src/agents/mod.rs` (`QUOTA_TIMEOUT` = 4,5 s), `claude_quota.rs`, `google.rs` | Límite de 4,5 s por proveedor. Las lecturas de menos de 10 s se reutilizan sin arrancar `claude` ni `agy`. |

## Estadísticas

- `src/components/stats/StatsView.tsx` y `src/styles/stats-view.css`: vista a todo el ancho, sin la lista de proyectos y conversaciones.
- `src/lib/statsOverview.ts`: el importe principal es el coste real con caché; el ahorro pasa a dato secundario.
- KPI con minigráfica, barras diarias con guías y eje en dólares, leyenda interactiva, tooltip por día, gráfico circular por proveedor y tabla por modelo con barra y tasa de éxito.

## Ajustes en nueve bloques

- `src/components/settings/SettingsView.tsx`: nueve secciones agrupadas (General, Agentes, Espacio de trabajo, Sistema).
- Los identificadores de sección anteriores se redirigen a su nuevo lugar (`src/state/settingsSection.test.ts`).

## Pruebas añadidas o adaptadas

`quotaAuto.test.ts` (nuevo), `statsFormat.test.ts`, `settingsSection.test.ts` y `aud001-repro.test.tsx` (adaptadas) [V].

## Pendientes que quedaron abiertos

- El panel de Analytics seguía mostrando «1.0.12–1.0.19»; se actualizó a «1.0.12–1.0.22» en `analytics/production` (`026322f`) durante la preparación de 1.0.23, sin desplegar.
- La web oficial no se sincronizó por petición expresa.
