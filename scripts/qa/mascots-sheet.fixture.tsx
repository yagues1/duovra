// Lámina visual de Aura, Flujo, Nexo y `<Buddy>`. Solo QA: la sirve `mascots-sheet.mjs`, no entra en producción.
import { createRoot } from 'react-dom/client';
import type { ReactNode } from 'react';
import '../../src/styles/globals.css';
import { Mascot } from '../../src/components/mascot/Mascot';
import { STATES, type MascotState } from '../../src/components/mascot/engine/states';
import { Buddy, type BuddyMood } from '../../src/components/bots/Buddy';
import { BUDDY_COLORS, BUDDY_DETAILS, BUDDY_SHAPES, type Avatar, type BuddyColor } from '../../src/lib/bots/buddy';
import type { AgentId } from '../../src/lib/types';

const query = new URLSearchParams(location.search);
const sheet = query.get('sheet') ?? 'hero';
const agent = (query.get('agent') ?? 'claude') as AgentId;
const AGENTS: AgentId[] = ['claude', 'codex', 'google'];
const NAMES: Record<AgentId, string> = { claude: 'Aura', codex: 'Flujo', google: 'Nexo' };
const MASCOT_STATES = Object.keys(STATES) as MascotState[];
/** Estados que la barra lateral y los selectores enseñan de verdad. */
const ICON_STATES: MascotState[] = ['idle', 'sleep', 'thinking', 'command', 'streaming', 'permission', 'error', 'done', 'cancelled'];
const MOODS: BuddyMood[] = ['idle', 'working', 'waiting', 'walking', 'paused', 'error'];
const COLORS = Object.keys(BUDDY_COLORS) as BuddyColor[];

const Cell = ({ label, children }: { label?: string; children: ReactNode }) => (
  <div style={{ display: 'grid', justifyItems: 'center', alignContent: 'end', gap: 6 }}>
    {children}
    {label && <span style={{ font: '11px var(--font-sans, sans-serif)', color: 'var(--text-secondary)' }}>{label}</span>}
  </div>
);
const Grid = ({ cols, gap = 14, children }: { cols: number; gap?: number; children: ReactNode }) => (
  <div style={{ display: 'grid', gridTemplateColumns: `repeat(${cols}, max-content)`, gap }}>{children}</div>
);
const avatar = (i: number, extra: Partial<Avatar> = {}): Avatar => ({ v: 1, shape: BUDDY_SHAPES[i % 8], color: COLORS[(i * 3 + 2) % COLORS.length], detail: 'none', ...extra });

function Sheet() {
  switch (sheet) {
    // Un personaje en sus 16 estados a 176 px, vivo o en su versión fija.
    case 'hero':
      return <Grid cols={8}>{MASCOT_STATES.map((s) => <Cell key={s} label={s}><Mascot agent={agent} state="idle" override={s} size={176} animated={!query.has('fixed')} /></Cell>)}</Grid>;
    // Los tres personajes × 16 estados a tamaños de interfaz (se amplía píxel a píxel).
    case 'small':
      return <Grid cols={16} gap={5}>{AGENTS.flatMap((a) => [32, 22, 18, 16].flatMap((size) => MASCOT_STATES.map((s) => (
        <Cell key={a + size + s}><Mascot agent={a} state="idle" override={s} size={size} animated={false} /></Cell>))))}</Grid>;
    // Tamaños de icono sobre los fondos reales de la aplicación: lienzo, panel y fila seleccionada.
    case 'icons':
      return <div style={{ display: 'grid', gap: 4 }}>{['#111317', '#181a1f', '#2a2d31'].map((background) => (
        <div key={background} style={{ background, padding: 8, display: 'grid', gap: 5 }}>{[16, 18, 20, 22, 24].map((size) => (
          <div key={size} style={{ display: 'flex', gap: 7 }}>{AGENTS.flatMap((a) => ICON_STATES.map((s) => <Mascot key={a + s} agent={a} state="idle" override={s} size={size} animated={false} />))}</div>))}</div>))}</div>;
    case 'buddy-moods':
      return <Grid cols={12} gap={10}>{BUDDY_SHAPES.flatMap((_, i) => (['full', 'avatar'] as const).flatMap((variant) => MOODS.map((mood) => (
        <Cell key={variant + i + mood} label={i === 7 ? mood : undefined}><Buddy avatar={avatar(i)} variant={variant} size={variant === 'full' ? 112 : 84} mood={mood} still /></Cell>))))}</Grid>;
    case 'buddy-details':
      return <Grid cols={12} gap={10}>{BUDDY_SHAPES.flatMap((_, i) => (['full', 'avatar'] as const).flatMap((variant) => BUDDY_DETAILS.map((detail) => (
        <Cell key={variant + i + detail} label={i === 7 ? detail : undefined}><Buddy avatar={avatar(i, { detail })} variant={variant} size={variant === 'full' ? 112 : 84} mood="idle" still /></Cell>))))}</Grid>;
    // Tamaño del creador de bots: el acabado de cerca, con un accesorio y un color por forma.
    case 'buddy-hero':
      return <Grid cols={8}>{(['idle', 'working', 'waiting'] as const).flatMap((mood, row) => BUDDY_SHAPES.map((_, i) => (
        <Cell key={mood + i}><Buddy avatar={avatar(i, { color: COLORS[(i + row * 4) % COLORS.length], detail: BUDDY_DETAILS[(i + row * 2) % 6] })} size={168} mood={mood} still /></Cell>)))}</Grid>;
    // Bufanda, halo y antena sobre los 10 colores, en cuerpo entero y a tamaño de avatar.
    case 'buddy-colors':
      return <Grid cols={10} gap={10}>{(['cheeks', 'freckles', 'antenna'] as const).flatMap((detail, row) => ([['full', 84], ['avatar', 36], ['avatar', 24]] as const).flatMap(([variant, size]) => COLORS.map((color, i) => (
        <Cell key={detail + size + color}><Buddy avatar={avatar(i + row * 3, { color, detail })} variant={variant} size={size} still /></Cell>))))}</Grid>;
    case 'buddy-small':
      return <Grid cols={18} gap={5}>{BUDDY_SHAPES.flatMap((_, i) => [32, 18].flatMap((size) => [
        ...(['avatar', 'full'] as const).flatMap((variant) => MOODS.map((mood) => <Cell key={variant + i + size + mood}><Buddy avatar={avatar(i)} variant={variant} size={size} mood={mood} still /></Cell>)),
        ...BUDDY_DETAILS.map((detail) => <Cell key={'d' + i + size + detail}><Buddy avatar={avatar(i, { detail })} variant="avatar" size={size} still /></Cell>),
      ]))}</Grid>;
    default:
      return null;
  }
}

createRoot(document.getElementById('root')!).render(
  <main id="sheet" style={{ width: 'max-content', padding: 18, background: 'linear-gradient(180deg, #15171a, #0b0c0e)' }}>
    {sheet === 'hero' && <h1 style={{ margin: '0 0 10px', font: '600 14px sans-serif', color: '#d0d4cc' }}>{NAMES[agent]}{query.has('fixed') ? ' (versión fija)' : ''}</h1>}
    <Sheet />
  </main>,
);
