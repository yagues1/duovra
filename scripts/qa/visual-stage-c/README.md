# Reanudación visual C — QA web supervisada

Estado 1.0.12 (28/11/2026, noche): auditoría Light `audit-finished` **17/17** (`output/qa/visual-stage-c/run-20261128-181428-232`), incluidos los recorridos 0073, 0074 y 0052 (cuenta `qa-codex-b`, retenciones `__DUOVRA_STAGE_C_HOLD__/RELEASE__` y registro de llamadas). Perfil Light en ejecución adaptado a un equipo de 8 GB: la paginación y las tendencias no detienen con >= 384 MiB y < 1.000 escrituras/s; sí el suelo, el compromiso crítico y las escrituras intensas sostenidas. Política 70/70; regresiones 16/16.

Estado anterior (28/11/2026, tarde): auditoría Light completa `audit-finished` 14/14 (`output/qa/visual-stage-c/run-20261128-134259-461`). Las tipografías se sirven con `fsAllowList` (solo las carpetas `files` reales de los paquetes `@fontsource-variable`, aunque `node_modules` sea una junction). Los selectores de modo rápido deshabilitado y de «Vista previa» se corrigieron tras la primera ejecución real. Esta auditoría web no sustituye a una prueba de la aplicación compilada (el recorrido nativo de entonces, `scripts/qa/native-isolated`, se retiró en la 1.0.39 junto con el Workbench; de esa carpeta queda el supervisor de procesos). Detalle en docs/stability-1.0.12.md.

Estado anterior (27/11/2026): arnés heredado y endurecido; sin navegador por falta de memoria.

## Ejecución

Desde el worktree, en PowerShell:

```powershell
& .\scripts\qa\visual-stage-c\launch.ps1 -Audit -Scene inicio -Projects 3 -Size 1366x768 -Lang es
```

Solo para la excepción web ligera autorizada, añadir `-Light`. No utilizar para Tauri ni rebajar las guardas tras un bloqueo. El perfil estándar exige 1.536 MiB disponibles en las siete muestras; light, 1.024 MiB; ambos paran durante ejecución a menos de 750 MiB. CPU media preflight ≤50 %, compromiso <80 %, paginación grave a partir de 10.000 Pages/sec o 1.500 PageReads/sec, paginación sostenida en dos muestras ≥2.000 Pages/sec o ≥300 PageReads/sec, caída de RAM ≥512 MiB, aumento de compromiso ≥512 MiB o ≥5 puntos, y tres muestras runtime CPU ≥95 %. El monitor comprueba CIM aproximadamente cada 5 s, la RAM se vigila adicionalmente cada segundo y se detiene ante falta de muestra durante 15 s. Exit 2 = bloqueo preventivo.

La auditoría progresiva y el perfil Light requieren inicio y tres proyectos. La ampliación 3/20/30/60 es secuencial y solo en auditoría supervisada. Sin -Audit se deja el escenario abierto bajo supervisión hasta cerrar la pestaña o Ctrl+C. Tamaños CSS, no DPI nativo.

## Aislamiento y evidencias

El lanzador comprueba el commit base, la rama y el worktree 1.0.12, y exige ticket reciente del lanzador propio. Usa Vite en loopback estricto 14733, overlay en memoria, Playwright con perfil efímero y una sola página. Exige origen exacto y bloqueo efectivo de una sonda única antes de los recorridos; rechaza recursos externos, WebSockets, service workers, descargas y acciones nativas no soportadas. No es un sandbox de red del SO. Cuentas ficticias, actualización y reportes deshabilitados; no hay SQLite, ni ejecutables de proveedor ni transporte nativo. La limpieza fallida impide el éxito. Falta acreditar estas garantías con navegador real. Las rutas QA nativas históricas están bloqueadas preventivamente hasta disponer de un lanzador propio que acredite todos los requisitos de aislamiento. No usar cuentas ni CLIs reales.

Fixture-state y overlay proporcionan persistencia sintética por conversación y agente de borrador, adjuntos, preferencias, permisos y modo de trabajo; escenarios de planes, preguntas, contexto/objetivo, errores, visualizaciones y widgets; handlers parciales de Workbench y Live Preview. Los comandos desconocidos se rechazan. Las capacidades nativas y operaciones no implementadas permanecen pendientes, no deben confundirse con defectos de producción.

capture.mjs exige intro ausente, bootstrap mock, conversación e historial correctos, main, título y compositor; verifica el escenario antes y después de la captura y confirma el PNG antes de registrar evidencia operativa. audit-session.mjs prepara el recorrido secuencial, sin PASS automático; faltan validación dinámica de selectores y recorridos completos.

## Regresiones aisladas

```powershell
& .\scripts\qa\visual-stage-c\resources.test.ps1
```

Última ejecución: 70 comprobaciones PowerShell (`resources.test.ps1`). Los 16 grupos Node de `regressions.mjs` se retiraron en la 1.0.39: `overlay.mjs` está anclado a un `mockTauri.ts` que ya no existe y no llegaban a arrancar. Los escenarios no se declaran observados por estas pruebas aisladas.

## Último intento real (histórico, 1.0.11)

Preflight: preflight-20261127-182514-783.json, 1.176–1.252 MiB disponibles, compromiso 64 %, paginación máxima 452/s. Ejecución: run-2026-11-27T18-25-15-648Z/session.json y resources.jsonl; se inició Vite y Chromium, pero el monitor detuvo la sesión con 871 MiB y 25.809 Pages/sec. Exit 2; captura/escenarios vacíos. Chrome y monitor propios cerrados, puerto 14733 sin listener. No se deja instancia activa. No repetir mientras exista presión; conservar toda la evidencia previa. Vite optimizó dependencias automáticamente durante el intento, sin un build completo explícito.

