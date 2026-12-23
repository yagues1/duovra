/** Cabecera de Estadísticas: ámbito, periodo y métrica a la vista; el resto de filtros, en un desplegable. */
import { RefreshCw, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { useState, type Ref } from 'react';
import { tr } from '../../i18n';
import { AGENT_NAME } from '../../lib/format';
import { modelKeyName } from '../../lib/modelNames';
import { PROVIDER_IDS } from '../../lib/providers';
import { DEFAULT_FILTER, type StatsFilter, type StatsMeasure, type StatsMetric, type StatsRange, type StatsScope, type TokenKind } from '../../lib/statsOverview';
import type { Project } from '../../lib/types';
import { Segmented, Select } from '../ui/Controls';
import { Popover } from '../ui/Popover';
import { TOKEN_LABEL } from './parts';
import { Tipped } from './Tip';

const SCOPES: { value: StatsScope; label: () => string }[] = [
  { value: 'all', label: () => tr('Todo') },
  { value: 'chat', label: () => tr('Chat') },
  { value: 'bots', label: () => tr('Bots') },
];
const RANGES: { value: StatsRange; label: () => string }[] = [
  { value: '7d', label: () => tr('7d') },
  { value: '30d', label: () => tr('30d') },
  { value: 'all', label: () => tr('Todo') },
];
const METRICS: { value: StatsMetric; label: () => string }[] = [
  { value: 'cost', label: () => tr('Coste') },
  { value: 'tokens', label: () => tr('Tokens') },
  { value: 'turns', label: () => tr('Turnos') },
];
const TOKENS: TokenKind[] = ['total', 'fresh', 'cache', 'output'];
const options = <T extends string>(list: { value: T; label: () => string }[]) => list.map((o) => ({ value: o.value, label: o.label() }));

export interface FilterChip { id: string; label: string; clear: () => void }

/** Filtros avanzados en vigor. Los bots no tienen proyecto: en su ámbito ese filtro no se aplica ni se enseña. */
export function activeChips({ scope, filter, by, projects, onFilter, onMeasure }: Pick<Props, 'scope' | 'filter' | 'by' | 'projects' | 'onFilter' | 'onMeasure'>): FilterChip[] {
  const project = scope !== 'bots' && filter.projectId;
  return [
    ...(filter.provider !== 'all' ? [{ id: 'provider', label: AGENT_NAME[filter.provider], clear: () => onFilter({ provider: 'all' }) }] : []),
    ...(filter.model ? [{ id: 'model', label: modelKeyName(filter.model, (agent) => AGENT_NAME[agent]), clear: () => onFilter({ model: null }) }] : []),
    ...(project ? [{ id: 'project', label: projects.find((p) => p.id === project)?.name ?? tr('Proyecto'), clear: () => onFilter({ projectId: null }) }] : []),
    ...(by.metric === 'tokens' && by.tokens !== 'total' ? [{ id: 'tokens', label: TOKEN_LABEL[by.tokens](), clear: () => onMeasure({ metric: 'tokens', tokens: 'total' }) }] : []),
  ];
}

interface Props {
  heading: Ref<HTMLHeadingElement>;
  scope: StatsScope; filter: StatsFilter; by: StatsMeasure;
  projects: readonly Pick<Project, 'id' | 'name'>[]; models: readonly string[]; loading: boolean;
  onScope: (scope: StatsScope) => void; onFilter: (patch: Partial<StatsFilter>) => void; onMeasure: (by: StatsMeasure) => void; onRefresh: () => void;
}

export function StatsFilters(props: Props) {
  const { heading, scope, filter, by, projects, models, loading, onScope, onFilter, onMeasure, onRefresh } = props;
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const chips = activeChips(props);
  const chatOnly = scope === 'all' && filter.projectId != null;
  return (
    <header className="sv-head">
      <div className="sv-bar">
        <h1 id="sv-title" ref={heading} tabIndex={-1}>{tr('Estadísticas')}</h1>
        <Segmented id="sv-scope" className="sv-scope" label={tr('Ámbito de estadísticas')} value={scope} onChange={onScope} options={options(SCOPES)} />
        <div className="sv-controls">
          <Segmented id="sv-range" label={tr('Periodo')} value={filter.range} onChange={(range) => onFilter({ range })} options={options(RANGES)} />
          <Segmented id="sv-metric" label={tr('Métrica')} value={by.metric} onChange={(metric) => onMeasure({ metric, tokens: 'total' })} options={options(METRICS)} />
          <button ref={setAnchor} type="button" className="btn sv-filter-btn" aria-haspopup="dialog" aria-expanded={open} data-on={chips.length > 0 || undefined} onClick={() => setOpen(!open)}>
            <SlidersHorizontal size={14} aria-hidden />{tr('Filtros')}
          </button>
        </div>
      </div>
      {(chips.length > 0 || chatOnly) && (
        <div className="sv-chips">
          {chips.map((c) => (
            <button key={c.id} type="button" className="sv-chip" aria-label={tr('Quitar filtro: {name}', { name: c.label })} onClick={c.clear}><span>{c.label}</span><X size={12} aria-hidden /></button>
          ))}
          {chatOnly && <Tipped className="sv-only" aria-label={tr('Solo Chat')} tip={{ notes: [tr('Los bots no pertenecen a ningún proyecto.')] }}>{tr('Solo Chat')}</Tipped>}
        </div>
      )}
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} placement="bottom-end" role="dialog" ariaLabel={tr('Filtros de estadísticas')} width={272} className="sv-filters">
        <Row label={tr('Proveedor')}>
          <Select label={tr('Proveedor')} value={filter.provider}
            // Un modelo es de un solo proveedor: al cambiar de proveedor deja de tener sentido.
            onChange={(v) => onFilter({ provider: v as StatsFilter['provider'], model: v === 'all' || filter.model?.startsWith(`${v}/`) ? filter.model : null })}
            options={[{ value: 'all', label: tr('Todos') }, ...PROVIDER_IDS.map((id) => ({ value: id, label: AGENT_NAME[id] }))]} />
        </Row>
        <Row label={tr('Modelo')}>
          <Select label={tr('Modelo')} value={filter.model ?? ''} onChange={(v) => onFilter({ model: v || null })}
            options={[{ value: '', label: tr('Todos') }, ...models.map((m) => ({ value: m, label: modelKeyName(m, (agent) => AGENT_NAME[agent], models) }))]} />
        </Row>
        {scope !== 'bots' && (
          <Row label={tr('Proyecto')}>
            <Select label={tr('Proyecto')} value={filter.projectId ?? ''} onChange={(v) => onFilter({ projectId: v || null })}
              options={[{ value: '', label: tr('Todos') }, ...projects.map((p) => ({ value: p.id, label: p.name }))]} />
          </Row>
        )}
        {by.metric === 'tokens' && (
          <div className="sv-filter-tokens">
            <Segmented id="sv-tokens" label={tr('Tipo de tokens')} value={by.tokens} onChange={(tokens) => onMeasure({ metric: 'tokens', tokens })}
              options={TOKENS.map((t) => ({ value: t, label: TOKEN_LABEL[t]() }))} />
          </div>
        )}
        <div className="sv-filter-foot">
          <button type="button" className="btn btn-ghost" disabled={!chips.length}
            onClick={() => { onFilter({ ...DEFAULT_FILTER, range: filter.range }); onMeasure({ ...by, tokens: 'total' }); }}>
            <RotateCcw size={13} aria-hidden />{tr('Restablecer')}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onRefresh}><RefreshCw size={13} aria-hidden className={loading ? 'sv-spin' : undefined} />{tr('Actualizar')}</button>
        </div>
      </Popover>
    </header>
  );
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => <div className="sv-filter-row"><span aria-hidden>{label}</span>{children}</div>;
