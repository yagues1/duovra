import { RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { maxZoom } from '../../hooks/usePreferences';
import { tr } from '../../i18n';
import { readingOptions, type MascotMotion, type ReadingSize } from '../../lib/appearance';
import { DEFAULT_BACKGROUND } from '../../lib/background';
import { asHue, HUE_IDS, HUES, hueLabel, type HueId } from '../../lib/hues';
import { errorText } from '../../lib/ipc';
import { platform } from '../../lib/platform';
import type { Intensity } from '../../lib/types';
import { saveBackgroundPreferences } from '../../state/backgroundPreferences';
import { useStore } from '../../state/store';
import { Card, Segmented, segmentedTarget, Switch } from '../ui/Controls';
import { confirmDialog } from '../ui/Dialog';
import { BackgroundSettings } from './BackgroundSettings';
import { Row, useSetting } from './parts';
import { setting } from './settingsIndex';

/** Claves de Apariencia: «Restablecer» las devuelve a sus valores predeterminados. */
export const APPEARANCE_KEYS = [
  'appearance.intensity', 'appearance.animations', 'appearance.background', 'appearance.backdrop', 'ui.contrast',
  'appearance.hue', 'ui.density', 'ui.textScale', 'ui.readingSize',
  'appearance.fieldIntensity', 'appearance.ambient', 'appearance.mascots',
];

/** Acento como muestras de color: un grupo de radio con flechas, Inicio y Fin. */
function HuePicker({ value, onChange }: { value: HueId; onChange: (hue: HueId) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <div className="hue-picker" role="radiogroup" aria-label={setting('accent').label}>
      {HUE_IDS.map((id, index) => (
        <button key={id} ref={(el) => { refs.current[index] = el; }} type="button" role="radio" aria-checked={id === value} aria-label={hueLabel(id)}
          tabIndex={id === value ? 0 : -1} className="hue-dot" style={{ background: `rgb(${HUES[id].hue.join(' ')})` }}
          onClick={() => onChange(id)}
          onKeyDown={(event) => {
            const next = segmentedTarget(event.key, index, HUE_IDS.length);
            if (next < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
            event.preventDefault();
            refs.current[next]?.focus();
            onChange(HUE_IDS[next]);
          }} />
      ))}
    </div>
  );
}

/**
 * Cada control modifica algo real: variables CSS, el zoom del WebView, la configuración del campo de luz o las
 * animaciones de las mascotas. Se guardan en los ajustes de Duovra (SQLite), nunca en las configuraciones de
 * Claude Code o Codex.
 */
export function AppearanceSection({ effectiveIntensity, onPeek }: { effectiveIntensity: Intensity; onPeek: () => void }) {
  const [backgroundReset, setBackgroundReset] = useState(0);
  const [intensity, setIntensity] = useSetting<'auto' | 'reduced' | 'balanced' | 'full'>('appearance.intensity', 'auto');
  const [animations, setAnimations] = useSetting('appearance.animations', true);
  const legacyContrast = useStore((st) => !Object.hasOwn(st.settings, 'ui.contrast') && st.settings['glass.contrast'] === 'high' ? 'high' : 'normal');
  const [contrast, setContrast] = useSetting<'normal' | 'high'>('ui.contrast', legacyContrast);
  const [rawHue, setHue] = useSetting<unknown>('appearance.hue', null);
  const [density, setDensity] = useSetting<'compact' | 'normal' | 'spacious'>('ui.density', 'normal');
  const [textScale, setTextScale] = useSetting('ui.textScale', 1);
  const [reading, setReading] = useSetting<ReadingSize>('ui.readingSize', 'normal');
  const [mascots, setMascots] = useSetting<MascotMotion>('appearance.mascots', 'full');
  const setSetting = useStore((s) => s.setSetting);
  const [zoomCap, setZoomCap] = useState(maxZoom);
  useEffect(() => {
    const r = () => setZoomCap(maxZoom());
    window.addEventListener('resize', r);
    return () => window.removeEventListener('resize', r);
  }, []);
  const hue = asHue(rawHue);
  const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const reset = async () => {
    if (!(await confirmDialog({ title: tr('¿Restablecer la apariencia?'), body: tr('Se recuperan los valores predeterminados de interfaz, fondo, mascotas, movimiento y acento. Se descartan los cambios pendientes del fondo y se conservan los presets personales.'), confirmLabel: tr('Restablecer') }))) return;
    try {
      await saveBackgroundPreferences((current) => ({ ...current, active: DEFAULT_BACKGROUND }));
    } catch (error) {
      useStore.getState().toast(tr('No se pudo restablecer el fondo. {error}', { error: errorText(error) }), 'error');
      return;
    }
    for (const k of APPEARANCE_KEYS) await setSetting(k, null);
    setBackgroundReset((count) => count + 1);
  };
  return (
    <>
      <Card title={setting('density').group}>
        <Row id="accent" hint={hueLabel(hue)}><HuePicker value={hue} onChange={setHue} /></Row>
        <Row id="density">
          <Segmented id="density" value={density} onChange={setDensity} options={[
            { value: 'compact', label: tr('Compacta') },
            { value: 'normal', label: tr('Normal') },
            { value: 'spacious', label: tr('Amplia') },
          ]} />
        </Row>
        <Row id="readingSize"><Segmented id="reading-size" value={reading} onChange={setReading} options={readingOptions()} /></Row>
        <Row id="textScale" hint={textScale > zoomCap + 0.001 ? tr('Limitada al {pct} % mientras la ventana sea tan pequeña.', { pct: Math.round(zoomCap * 100) }) : undefined}>
          <Segmented id="text-scale" value={String(textScale)} onChange={(v) => setTextScale(Number(v))} options={[
            { value: '0.9', label: '90 %' },
            { value: '1', label: '100 %' },
            { value: '1.1', label: '110 %' },
            { value: '1.2', label: '120 %' },
          ]} />
        </Row>
        <Row id="contrast"><Switch label={setting('contrast').label} checked={contrast === 'high'} onChange={(on) => setContrast(on ? 'high' : 'normal')} /></Row>
      </Card>

      <BackgroundSettings key={backgroundReset} intensity={effectiveIntensity} onPeek={onPeek} />

      <Card title={setting('animations').group}>
        <Row id="animations" hint={reduced ? (platform() === 'windows' ? tr('Windows pide reducir el movimiento y Duovra lo respeta.') : tr('El sistema pide reducir el movimiento y Duovra lo respeta.')) : undefined}>
          <Switch label={setting('animations').label} checked={animations} onChange={setAnimations} />
        </Row>
        <Row id="intensity">
          <Segmented id="intensity" value={intensity} onChange={setIntensity} options={[
            { value: 'auto', label: tr('Automático') },
            { value: 'reduced', label: tr('Reducido') },
            { value: 'balanced', label: tr('Equilibrado') },
            { value: 'full', label: tr('Completo') },
          ]} />
        </Row>
        <Row id="mascots">
          <Segmented id="mascots" value={mascots} onChange={setMascots} options={[
            { value: 'full', label: tr('Completas') },
            { value: 'subtle', label: tr('Discretas') },
            { value: 'off', label: tr('Desactivadas') },
          ]} />
        </Row>
      </Card>
      <Card>
        <Row id="resetAppearance"><button type="button" className="btn" onClick={() => void reset()}><RotateCcw size={13} aria-hidden /> {tr('Restablecer')}</button></Row>
      </Card>
    </>
  );
}
