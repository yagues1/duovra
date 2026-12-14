# Duovra Analytics · Dashboard privado

PWA estática, sin dependencias de ejecución ni instalación de paquetes. Debe servirse desde el mismo origen que GET /api/v1/stats, detrás de Cloudflare Access (incluidos HTML, recursos, manifest y service worker). Configurar la ruta de la PWA con barra final y conservar su ámbito relativo. El botón de cierre de sesión navega a /cdn-cgi/access/logout; el proveedor de identidad puede requerir su propio cierre de sesión.

El servidor y el CDN deben enviar Cache-Control: private, no-store para el dashboard y la API, sin caché compartida. El cliente usa fetch con cache: no-store y credenciales same-origin; no persiste respuestas, identificadores ni credenciales en localStorage, sessionStorage, IndexedDB o CacheStorage. El service worker no registra un manejador fetch; no hay datos disponibles sin conexión. Al navegar o cerrar sesión se borran los datos privados del DOM y se cancela la consulta. Cloudflare Access y la API deben comprobar el acceso en cada petición: el frontend no constituye una barrera de autenticación.

## Datos

- Filtros de 7, 30, 90 días o rango personalizado; fechas inclusivas por día UTC y versión. La cobertura en vivo puede ser inferior a la retención máxima total; se indica cuando la fecha inicial precede a la cobertura informada por la API.
- Las cifras se publican exactas, sin umbral mínimo de aportaciones.
- Datos ausentes = no disponible, cero explícito = cero, una única observación = tendencia insuficiente. Las series muestran los días ausentes sin rellenarlos artificialmente. Las métricas de arranque, RAM y CPU muestran value / samples, sin percentiles inferidos. Las categorías de RAM y CPU se presentan por componente, sin sumar medias. El tiempo de sesión es acumulado.
- Las descargas acumuladas de GitHub se muestran separadas, sin aplicarles filtros de fecha ni versión; no representan instalaciones. Si la fuente no está disponible, el valor se indica como ausente.
- El panel no contiene ni necesita datos personales, identificadores de instalación o eventos individuales.

## Validación local

Desde la raíz del repositorio:

    node services/analytics/dashboard/build.mjs
    node --test services/analytics/dashboard/model.test.mjs

El build genera `dashboard/dist`, la ruta indicada en `wrangler.example.jsonc`, con una lista cerrada de recursos de ejecución y dos iconos PNG. Rechaza entradas inesperadas en el directorio de salida. No instala paquetes ni despliega.

No invoca proveedores, API de producción ni GitHub. Pruebas sintéticas de filtros, estados, traducciones, allowlists, medias ponderadas y formato del contrato. El despliegue, la instalación efectiva de la PWA y el flujo real Cloudflare Access requieren verificación en un entorno autorizado.

