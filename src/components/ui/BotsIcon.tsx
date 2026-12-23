/**
 * Icono de la sección Bots: un bot en primer plano y un compañero asomando detrás, porque la sección
 * es tanto para hablar con uno como para reunirlos en equipo.
 *
 * Mismo lienzo (24 × 24), trazo y remates que los iconos de lucide que lo acompañan, así que admite
 * también su `size` y `strokeWidth`. La profundidad la dan el hueco que deja el primero sobre el
 * segundo y una veladura del propio color; los ojos son trazos macizos para no quedar huecos a 16 px.
 */
export function BotsIcon({ size = 24, strokeWidth = 2, className }: { size?: number; strokeWidth?: number; className?: string }) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-icon="bots">
      <path data-part="mate" d="M12.6 3.9a5 5 0 0 1 2.2-.5H17a5 5 0 0 1 5 5v2.8a5 5 0 0 1-2.8 4.5" />
      <path data-part="mate-eye" d="M18.4 8.6v2" />
      <rect data-part="lead" x="2" y="9" width="13.6" height="12" rx="4.9" fill="currentColor" fillOpacity=".16" />
      <path data-part="antenna" d="M8.8 9V5.2" />
      <path data-part="eyes" d="M6.5 14v2M11.1 14v2" />
    </svg>
  );
}
