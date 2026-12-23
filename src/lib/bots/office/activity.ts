/** Cómo se dice lo que hace un bot sin encargos. */
import { tr } from '../../../i18n';
import type { Activity } from './plan';

export function activityLine(activity: Activity): string {
  switch (activity) {
    case 'pingpong': return tr('Jugando al ping-pong');
    case 'arcade': return tr('En la recreativa');
    case 'console': return tr('Jugando a la consola');
    case 'board': return tr('Con un juego de mesa');
    case 'coffee': return tr('Tomando un café');
    case 'read': return tr('Leyendo un rato');
    default: return tr('Descansando');
  }
}
