/**
 * Ajustes → Funciones experimentales. Activa capacidades en evolución desactivadas por defecto sin
 * borrar configuraciones, conversaciones ni resultados guardados al desactivarlas.
 */
import type { ReactNode } from 'react';
import { tr, useTr } from '../../i18n';
import { DUO_EXPERIMENTAL_KEY, isDuoExperimentalEnabled } from '../../lib/duo';
import { useStore } from '../../state/store';
import { DuoGlyph } from '../duo/DuoGlyph';
import { Badge, Card, Field, Switch } from '../ui/Controls';

export function ExperimentalSettings({ header }: { header: ReactNode }) {
  useTr();
  const duoEnabled = useStore((s) => isDuoExperimentalEnabled(s.settings));
  const setSetting = useStore((s) => s.setSetting);
  const setView = useStore((s) => s.setView);

  return (
    <>
      {header}
      <Card title={tr('Funciones disponibles')}>
        <Field
          label={
            <span className="flex items-center gap-2">
              <DuoGlyph size={16} active={duoEnabled} />
              <span>{tr('Modo Duo')}</span>
              <Badge tone="neutral">{tr('Experimental')}</Badge>
            </span>
          }
          hint={tr('Coordina dos agentes por fases (planificación, construcción y revisión) dentro de una misma conversación. Cuando está activo aparece en el compositor y en Ajustes.')}
        >
          <Switch
            label={tr('Habilitar Modo Duo')}
            checked={duoEnabled}
            onChange={(on) => void setSetting(DUO_EXPERIMENTAL_KEY, on)}
          />
        </Field>
        {duoEnabled && (
          <Field
            label={tr('Configuración de Modo Duo')}
            hint={tr('Elige la modalidad predeterminada y el proveedor, modelo y esfuerzo de cada fase.')}
          >
            <button type="button" className="btn" onClick={() => setView('settings', 'duo')}>
              {tr('Abrir Duo Mode')}
            </button>
          </Field>
        )}
      </Card>
    </>
  );
}
