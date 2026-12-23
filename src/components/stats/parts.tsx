/** Piezas comunes de Estadísticas: cifras clave, barra proporcional, anillo y rankings. */
import { useState, type CSSProperties, type ReactNode } from 'react';
import { tr } from '../../i18n';
import { AGENT_NAME } from '../../lib/format';
import { fmtAvg, fmtDelta, fmtDuration, fmtNum, fmtPct, fmtTokensCompact, fmtUsd } from '../../lib/statsFormat';
import {
  cacheEfficiency, cacheShare, compared, comparedMeasure, coverageOf, durationOf, fmtMeasure, measureOf, modelKey, modelRows, providerSplit, shareOf, tokensOf, turnsOf, valueOf,
  type Compared, type ModelRow, type StatsMeasure, type TokenKind, type TokenRow,
} from '../../lib/statsOverview';
import { modelKeyName } from '../../lib/modelNames';
import type { AgentId } from '../../lib/types';
import { Mascot } from '../mascot/Mascot';
import { Tipped, type TipData, type TipRow } from './Tip';

export const TOKEN_LABEL: Record<TokenKind, () => string> = {
  total: () => tr('Total'),
  input: () => tr('Entrada'),
  fresh: () => tr('Nueva'),
  cache: () => tr('Caché'),
  output: () => tr('Salida'),
};

/** Nombre de la medida elegida. */
export function measureLabel(by: StatsMeasure): string {
  if (by.metric === 'cost') return tr('Coste');
  if (by.metric === 'turns') return tr('Turnos');
  return by.tokens === 'total' ? tr('Tokens') : `${tr('Tokens')} · ${TOKEN_LABEL[by.tokens]()}`;
}

/** Nombre de una serie: proveedor, origen (Chat o Bots) o parte de los tokens. */
export function seriesName(key: string): string {
  if (key === 'chat') return tr('Chat');
  if (key === 'bots') return tr('Bots');
  return key in TOKEN_LABEL ? TOKEN_LABEL[key as TokenKind]() : AGENT_NAME[key as AgentId] ?? key;
}

export const ProviderIcon = ({ agent, size = 22 }: { agent: AgentId; size?: number }) => <Mascot agent={agent} state="idle" size={size} animated={false} />;

/* ── Filas de los detalles flotantes ── */

/** Reparto de los tokens: entrada nueva (y cuánta se guardó en caché, si el proveedor lo dice), caché leída y salida. */
export function tokenRows(rows: readonly TokenRow[]): TipRow[] {
  const t = tokensOf(rows);
  if (!t.measured) return [{ label: tr('Tokens'), value: '—' }];
  return [
    { label: tr('Entrada nueva'), value: fmtTokensCompact(t.fresh), tone: 'fresh' },
    ...(t.stored > 0 ? [{ label: tr('Guardada en caché'), value: fmtTokensCompact(t.stored), sub: true }] : []),
    { label: tr('Caché leída'), value: fmtTokensCompact(t.cache), tone: 'cache' },
    { label: tr('Salida'), value: fmtTokensCompact(t.output), tone: 'output' },
  ];
}

/** Coste (siempre la primera fila) y reparto de los tokens. */
export const usageRows = (rows: readonly TokenRow[]): TipRow[] =>
  [{ label: tr('Coste'), value: fmtUsd(measureOf(rows, { metric: 'cost', tokens: 'total' })) }, ...tokenRows(rows)];

/** Qué parte de los turnos respalda la cifra: sin esto, un hueco parecería un cero. */
export function coverageNotes(models: readonly TokenRow[], metric: 'cost' | 'tokens'): string[] {
  const c = coverageOf(models);
  return [
    ...(c.measured < c.turns ? [tr('Con datos en {n} de {total} turnos.', { n: fmtNum(c.measured, 0), total: fmtNum(c.turns, 0) })] : []),
    ...(metric === 'cost' && c.unpriced.length ? [tr('Sin tarifa conocida: {models}.', { models: c.unpriced.join(', ') })] : []),
    ...(metric === 'cost' ? [tr('Equivalente a tarifa API; no es un cargo.')] : []),
  ];
}

/* ── Cifras clave ── */

/** Variación frente al periodo anterior. Sin base comparable no se dibuja nada. */
export function Change({ data, good, points = false }: {
  data: Compared;
  /** Qué variación es una buena noticia. `none`: trabajar más no es ni bueno ni malo. */
  good: 'up' | 'down' | 'none';
  /** El valor ya es un porcentaje: su variación se expresa en puntos («+3 pts»), no en %. */
  points?: boolean;
}) {
  const diff = data.value != null && data.previous != null ? data.value - data.previous : null;
  const change = points ? diff : data.delta;
  // Una variación que se redondea a cero no es noticia.
  if (diff == null || change == null || Math.abs(change) < 0.5) return null;
  const text = points ? `${diff > 0 ? '+' : '−'}${fmtNum(Math.abs(diff), 0)} ${tr('pts')}` : fmtDelta(change, 0);
  return <span className="sv-change" data-trend={good === 'none' ? undefined : (diff > 0) === (good === 'up') ? 'good' : 'bad'}>{text}</span>;
}

/** Cifra clave: etiqueta corta, número grande y una sola pista. El resto, en el detalle flotante. */
export function Stat({ label, value, tip, primary, clue, figure }: { label: string; value: string; tip: TipData; primary?: boolean; clue?: ReactNode; figure?: ReactNode }) {
  return (
    <Tipped className="sv-stat" tip={tip} aria-label={`${label}: ${value}`} data-primary={primary || undefined}>
      <span className="sv-stat-label">{label}</span>
      <span className="sv-stat-main"><strong>{value}</strong>{clue}</span>
      {figure}
    </Tipped>
  );
}

const before = (text: string | null): TipRow[] => (text ? [{ label: tr('Periodo anterior'), value: text }] : []);

/** Coste, tokens y turnos, iguales en los tres ámbitos. `turns` añade al detalle lo propio de cada uno. */
export function UsageStats({ models, previous, by, turns }: { models: readonly ModelRow[]; previous: readonly ModelRow[] | null; by: StatsMeasure; turns: TipRow[] }) {
  const card = (metric: StatsMeasure['metric']) => {
    const measure = { metric, tokens: metric === 'tokens' ? by.tokens : 'total' } as const;
    const data = comparedMeasure(models, previous, measure);
    return { measure, data, label: measureLabel(measure), value: fmtMeasure(data.value, measure), primary: by.metric === metric, old: before(data.previous == null ? null : fmtMeasure(data.previous, measure)) };
  };
  const [cost, tokens, count] = [card('cost'), card('tokens'), card('turns')];
  const v = valueOf(models);
  const t = tokensOf(models);
  const cached = cacheShare(t);
  return (
    <>
      <Stat {...cost} clue={<Change data={cost.data} good="down" />} tip={{
        rows: v.priced ? [{ label: tr('Sin caché'), value: fmtUsd(v.noCache) }, { label: tr('Ahorro por caché'), value: `${fmtUsd(v.saved)} · ${fmtPct(cacheEfficiency(v), 0)}` }, ...cost.old] : cost.old,
        notes: coverageNotes(models, 'cost'),
      }} />
      <Stat {...tokens} clue={cached != null && <span className="sv-clue">{tr('{pct} caché', { pct: fmtPct(cached, 0) })}</span>}
        tip={{ rows: [...tokenRows(models), ...tokens.old], notes: coverageNotes(models, 'tokens') }}
        figure={t.total > 0 && <Proportion className="sv-stat-bar" parts={[{ key: 'cache', value: t.cache }, { key: 'fresh', value: t.fresh }, { key: 'output', value: t.output }]} />} />
      <Stat {...count} clue={<Change data={count.data} good="none" />} tip={{ rows: [...turns, ...count.old] }} />
    </>
  );
}

export function TimeStat({ models, previous }: { models: readonly ModelRow[]; previous: readonly ModelRow[] | null }) {
  const data = compared(durationOf(models), previous && durationOf(previous));
  const timed = models.reduce((n, m) => n + m.durationCount, 0);
  return (
    <Stat label={tr('Tiempo')} value={fmtDuration(data.value).replace(/ \d+ s$/, '')} clue={<Change data={data} good="none" />}
      tip={{ rows: [{ label: tr('Media por turno'), value: fmtAvg(timed ? data.value! / timed / 1000 : null) }, ...before(data.previous == null ? null : fmtDuration(data.previous))] }} />
  );
}

/* ── Proporciones ── */

/** Barra segmentada sin texto; quien la usa escribe las cifras al lado. */
export function Proportion({ parts, className = '' }: { parts: readonly { key: string; value: number | null }[]; className?: string }) {
  const total = parts.reduce((n, p) => n + (p.value ?? 0), 0);
  return (
    <span className={`sv-proportion ${className}`} aria-hidden>
      {parts.map((p) => ((p.value ?? 0) > 0 ? <span key={p.key} data-agent={p.key} style={{ flexGrow: p.value! / total }} /> : null))}
    </span>
  );
}

export interface SplitPart { key: string; icon: ReactNode; value: number | null; rows: readonly TokenRow[] }

/** Reparto de la medida elegida entre proveedores, o entre Chat y Bots. Con una sola parte no dice nada y no se dibuja. */
export function Split({ parts, by, label }: { parts: readonly SplitPart[]; by: StatsMeasure; label: string }) {
  const total = parts.reduce((n, p) => n + (p.value ?? 0), 0);
  if (parts.length < 2 || total <= 0) return null;
  return (
    <div className="sv-split" role="group" aria-label={label}>
      <div className="sv-split-legend">
        {parts.map((p) => (
          <Tipped key={p.key} className="sv-split-part" aria-label={`${seriesName(p.key)}: ${fmtPct(shareOf(p.value, total), 0)}`}
            tip={{ title: seriesName(p.key), rows: [{ label: tr('Turnos'), value: fmtNum(turnsOf(p.rows), 0) }, ...usageRows(p.rows)] }}>
            <span className="sv-split-icon" data-agent={p.key}>{p.icon}</span>
            <span className="sv-split-name">{seriesName(p.key)}</span>
            <strong>{fmtPct(shareOf(p.value, total), 0)}</strong>
            <span className="sv-split-value">{fmtMeasure(p.value, by)}</span>
          </Tipped>
        ))}
      </div>
      <Proportion parts={parts} />
    </div>
  );
}

export function ProviderSplit({ models, by }: { models: readonly ModelRow[]; by: StatsMeasure }) {
  return <Split by={by} label={tr('Reparto por proveedor')} parts={providerSplit(models, by).map((p) => ({
    key: p.agent, icon: <ProviderIcon agent={p.agent} size={24} />, value: p.measure, rows: models.filter((m) => m.agent === p.agent),
  }))} />;
}

export const toneOf = (rate: number | null) => (rate == null ? undefined : rate >= 90 ? 'ok' : rate >= 70 ? 'warn' : 'bad');

const R = 42;
const C = 2 * Math.PI * R;

/** Anillo de proporciones; el centro lo pone quien lo usa. */
export function Ring({ parts, total, width = 12 }: { parts: readonly { key: string; value: number }[]; total: number; width?: number }) {
  const shown = parts.filter((p) => p.value > 0);
  const gap = shown.length > 1 ? 2.4 : 0;
  let offset = 0;
  return (
    <svg className="sv-ring" viewBox="0 0 100 100" aria-hidden focusable="false" strokeWidth={width}>
      <circle cx="50" cy="50" r={R} />
      {shown.map((p) => {
        const arc = total > 0 ? (p.value / total) * C : 0;
        const at = offset;
        offset += arc;
        return <circle key={p.key} cx="50" cy="50" r={R} data-state={p.key} strokeDasharray={`${Math.max(0.5, arc - gap)} ${C}`} strokeDashoffset={-at} transform="rotate(-90 50 50)" />;
      })}
    </svg>
  );
}

/* ── Paneles y rankings ── */

export function Panel({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="sv-panel" aria-labelledby={id}>
      <header className="sv-panel-head"><h2 id={id}>{title}</h2></header>
      {children}
    </section>
  );
}

/** Aviso cuando la medida elegida no tiene datos pero sí hay turnos. */
export function NoMeasure({ by }: { by: StatsMeasure }) {
  return <p className="sv-note sv-nodata">{by.metric === 'cost' ? tr('Sin coste conocido. Prueba con Turnos.') : tr('Sin tokens registrados. Prueba con Turnos.')}</p>;
}

export interface RankItem {
  id: string;
  name: string;
  icon?: ReactNode;
  value: string;
  /** Tamaño de la barra: la medida de la fila. */
  size: number | null;
  /** Color de la barra: valor de `data-agent`. */
  tone?: string;
  /** Color propio (el de un bot), si la fila no pertenece a una serie. */
  color?: string;
  extra?: ReactNode;
  tip: TipData;
  /** Filtra por esta fila; `active`, si ya está filtrada. */
  onSelect?: () => void;
  active?: boolean;
}

const TOP = 5;

/** Ranking: la barra es el fondo de la fila, la cifra va a la derecha y el detalle aparece al señalarla. */
export function RankList({ items, empty }: { items: readonly RankItem[]; empty: string }) {
  const [all, setAll] = useState(false);
  if (!items.length) return <p className="sv-note">{empty}</p>;
  const max = Math.max(0, ...items.map((i) => i.size ?? 0));
  // Un botón para enseñar una sola fila más ocupa lo mismo que la fila.
  const rest = items.length > TOP + 1 ? items.length - TOP : 0;
  return (
    <>
      <ol className="sv-rank" data-extra={items.some((i) => i.extra) || undefined}>
        {(all || !rest ? items : items.slice(0, TOP)).map((item) => (
          <li key={item.id}>
            <Tipped className="sv-rank-row" tip={item.tip} data-agent={item.tone} style={item.color ? { '--series': item.color } as CSSProperties : undefined} onSelect={item.onSelect}
              aria-label={item.onSelect ? tr('Filtrar por {name}: {value}', { name: item.name, value: item.value }) : `${item.name}: ${item.value}`}
              aria-pressed={item.onSelect && !!item.active}>
              <span className="sv-rank-fill" aria-hidden style={{ '--size': max > 0 ? (item.size ?? 0) / max : 0 } as CSSProperties} />
              {item.icon && <span className="sv-rank-icon" aria-hidden>{item.icon}</span>}
              <span className="sv-rank-name">{item.name}</span>
              {item.extra}
              <span className="sv-rank-value">{item.value}</span>
            </Tipped>
          </li>
        ))}
      </ol>
      {rest > 0 && <button type="button" className="sv-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? tr('Ver menos') : tr('Ver {n} más', { n: fmtNum(rest, 0) })}</button>}
    </>
  );
}

/** Modelos por la medida elegida; al pulsar uno se filtra por él. */
export function ModelRank({ models, by, active, onModel }: { models: readonly ModelRow[]; by: StatsMeasure; active: string | null; onModel: (model: string | null) => void }) {
  const keys = models.map(modelKey);
  return <RankList empty={tr('Sin modelos en este periodo.')} items={modelRows(models, by).map((r): RankItem => {
    const key = modelKey(r);
    const name = modelKeyName(key, (agent) => AGENT_NAME[agent], keys);
    return {
      id: key, name, icon: <ProviderIcon agent={r.agent} />, tone: r.agent, size: r.measure,
      value: (r.estimated && by.metric === 'cost' ? '≈ ' : '') + fmtMeasure(r.measure, by),
      active: active === key, onSelect: r.model ? () => onModel(active === key ? null : key) : undefined,
      tip: {
        title: name,
        rows: [{ label: tr('Peso'), value: fmtPct(r.share, 1) }, { label: tr('Turnos'), value: fmtNum(r.turns, 0) }, { label: tr('Éxito'), value: fmtPct(r.successRate, 0) }, { label: tr('Media por turno'), value: fmtAvg(r.avgSeconds) }],
        more: usageRows(models.filter((m) => modelKey(m) === key)),
        notes: r.tokens && r.cost == null ? [tr('Sin tarifa conocida.')] : undefined,
      },
    };
  })} />;
}
