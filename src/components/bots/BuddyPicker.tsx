import { Dices } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  BUDDY_COLORS,
  BUDDY_DETAILS,
  BUDDY_SHAPES,
  buddyTone,
  randomAvatar,
  type Avatar,
  type BuddyColor,
  type BuddyDetail,
  type BuddyShape,
} from '../../lib/bots/buddy';
import { tr } from '../../i18n';
import { segmentedTarget } from '../ui/Controls';
import { Buddy } from './Buddy';

export const SHAPE_NAME: Record<BuddyShape, () => string> = {
  circle: () => tr('Capucha'),
  capsule: () => tr('Osito'),
  arch: () => tr('Gatito'),
  pebble: () => tr('Mochi'),
  egg: () => tr('Búho'),
  clover: () => tr('Trébol'),
  triangle: () => tr('Duende'),
  wave: () => tr('Espíritu'),
};

export const COLOR_NAME: Record<BuddyColor, () => string> = {
  bone: () => tr('Crema'),
  slate: () => tr('Pizarra'),
  pink: () => tr('Rosa'),
  coral: () => tr('Coral'),
  mustard: () => tr('Ámbar'),
  olive: () => tr('Salvia'),
  jade: () => tr('Menta'),
  lagoon: () => tr('Cielo'),
  indigo: () => tr('Índigo'),
  plum: () => tr('Violeta'),
};

export const DETAIL_NAME: Record<BuddyDetail, () => string> = {
  none: () => tr('Sin detalle'),
  antenna: () => tr('Antena'),
  ears: () => tr('Orejitas'),
  tuft: () => tr('Brote'),
  freckles: () => tr('Halo'),
  cheeks: () => tr('Bufanda'),
};

/** Rejilla de muestras con el patrón de grupo de radio: un punto de entrada y flechas para elegir. */
export function BuddySwatches<T extends string>({
  className = '',
  label,
  value,
  options,
  name,
  render,
  onChange,
}: {
  className?: string;
  label: string;
  value: T;
  options: readonly T[];
  name: (v: T) => string;
  render: (v: T) => ReactNode;
  onChange: (v: T) => void;
}) {
  return (
    <div className={`bot-swatches ${className}`.trim()} role="radiogroup" aria-label={label}>
      {options.map((option, i) => (
        <button
          key={option}
          type="button"
          role="radio"
          aria-checked={option === value}
          aria-label={name(option)}
          tabIndex={option === value ? 0 : -1}
          onClick={() => onChange(option)}
          onKeyDown={(event) => {
            const next = segmentedTarget(event.key, i, options.length);
            if (next < 0) return;
            event.preventDefault();
            (event.currentTarget.parentElement?.children[next] as HTMLElement | undefined)?.focus();
            onChange(options[next]);
          }}
        >
          {render(option)}
        </button>
      ))}
    </div>
  );
}

/** Selector compacto reutilizable de forma, color y detalle `<Buddy>` (modal de bot y ficha de sala). */
export function BuddyLookRows({
  value,
  onChange,
  showRandom = false,
  className = '',
}: {
  value: Avatar;
  onChange: (next: Avatar) => void;
  showRandom?: boolean;
  className?: string;
}) {
  return (
    <div className={`bot-look-rows ${className}`.trim()}>
      <div className="bot-swatch-group">
        <div className="bot-swatch-head">
          <span className="bot-label">{tr('Forma')}</span>
          {showRandom ? (
            <button
              type="button"
              className="btn-link room-random-link"
              aria-label={tr('Aspecto aleatorio')}
              onClick={() => onChange(randomAvatar(value))}
            >
              <Dices size={12} aria-hidden /> {SHAPE_NAME[value.shape]()}
            </button>
          ) : null}
        </div>
        <BuddySwatches
          className="bot-swatches-shapes"
          label={tr('Forma')}
          value={value.shape}
          options={BUDDY_SHAPES}
          name={(v) => SHAPE_NAME[v]()}
          onChange={(shape) => onChange({ ...value, shape })}
          render={(shape) => <Buddy avatar={{ ...value, shape, detail: 'none' }} variant="full" size={28} still />}
        />
      </div>
      <div className="bot-swatch-group">
        <span className="bot-label">{tr('Color')}</span>
        <BuddySwatches
          className="bot-swatches-colors"
          label={tr('Color')}
          value={value.color}
          options={Object.keys(BUDDY_COLORS) as BuddyColor[]}
          name={(v) => COLOR_NAME[v]()}
          onChange={(color) => onChange({ ...value, color })}
          render={(color) => {
            const tone = buddyTone(color);
            return (
              <span
                className="bot-dot"
                style={{
                  background: `radial-gradient(circle at 34% 28%, ${tone.light}, ${tone.base} 56%, ${tone.shadow} 100%)`,
                  boxShadow: `inset 0 0 0 1px ${tone.deep}66`,
                }}
              />
            );
          }}
        />
      </div>
      <div className="bot-swatch-group">
        <span className="bot-label">{tr('Detalle')}</span>
        <BuddySwatches
          className="bot-swatches-details"
          label={tr('Detalle')}
          value={value.detail}
          options={BUDDY_DETAILS}
          name={(v) => DETAIL_NAME[v]()}
          onChange={(detail) => onChange({ ...value, detail })}
          render={(detail) => <Buddy avatar={{ ...value, detail }} variant="avatar" size={24} still />}
        />
      </div>
    </div>
  );
}
