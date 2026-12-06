/**
 * Ajustes → Duo Mode (1.0.13; rediseño 1.0.18). Mismo panel que el botón Duo del compositor, en su
 * variante amplia: modo predeterminado, equipo con las tres fases y configuración avanzada. Los
 * permisos del constructor son de cada conversación y se cambian desde el compositor.
 */
import type { ReactNode } from 'react';
import { useTr } from '../../i18n';
import { DuoConfigPanel } from '../duo/DuoConfigPanel';

export function DuoSettings({ header }: { header: ReactNode }) {
  useTr();
  return (
    <>
      {header}
      <DuoConfigPanel variant="settings" />
    </>
  );
}
