import { useEffect, useState } from 'react';
import { BookMarked } from 'lucide-react';
import { useStore } from '../../state/store';
import { useContextStore } from '../../state/context';
import {
  AUTO_COMPACT_DEFAULT_TOKENS,
  AUTO_COMPACT_ENABLED_KEY,
  AUTO_COMPACT_MAX_TOKENS,
  AUTO_COMPACT_MIN_TOKENS,
  AUTO_COMPACT_PRESETS,
  AUTO_COMPACT_THRESHOLD_KEY,
  modeLabel,
  normalizeAutoCompactThreshold,
  prefsOf,
  type TransferMode,
} from '../../lib/context';
import { displayTitle, fmtTokens } from '../../lib/format';
import { Card, Segmented, Select, Switch } from '../ui/Controls';
import { tr } from '../../i18n';
import { Row, useSetting } from './parts';
import { setting } from './settingsIndex';

type GlobalMode = Extract<TransferMode, 'auto' | 'economy' | 'full'>;
const GLOBAL_MODES: GlobalMode[] = ['auto', 'economy', 'full'];
const GLOBAL_HINT: Record<GlobalMode, () => string> = {
  auto: () => tr('Lo que el agente no conoce, con un presupuesto adaptable.'),
  economy: () => tr('Solo objetivos, restricciones y decisiones.'),
  full: () => tr('Más historial; avisa si algo queda fuera.'),
};

export function AutoCompactionCard({
  enabled,
  rawThreshold,
  resend,
  onEnabledChange,
  onThresholdChange,
  onResendChange,
}: {
  enabled: boolean;
  rawThreshold: unknown;
  resend: boolean;
  onEnabledChange: (next: boolean) => void;
  onThresholdChange: (next: number) => void;
  onResendChange: (next: boolean) => void;
}) {
  const threshold = normalizeAutoCompactThreshold(rawThreshold);
  const isPreset = (AUTO_COMPACT_PRESETS as readonly number[]).includes(threshold);
  const [customMode, setCustomMode] = useState(!isPreset);
  const [draft, setDraft] = useState(String(threshold));

  useEffect(() => {
    setDraft(String(threshold));
    if (!isPreset) setCustomMode(true);
  }, [threshold, isPreset]);

  const isCustom = customMode || !isPreset;
  const selectValue = isCustom ? 'custom' : String(threshold);
  const thresholdOptions = [
    ...AUTO_COMPACT_PRESETS.map((n) => ({ value: String(n), label: tr('{n} tokens', { n: fmtTokens(n) }) })),
    { value: 'custom', label: tr('Personalizado') },
  ];
  const commitDraft = () => {
    const next = normalizeAutoCompactThreshold(draft);
    setDraft(String(next));
    onThresholdChange(next);
  };

  return (
    <Card title={setting('autoCompact').group}>
      <Row id="autoCompact"><Switch label={setting('autoCompact').label} checked={enabled} onChange={onEnabledChange} /></Row>
      <Row id="compactThreshold" hint={tr('Entre {min} y {max}. Se comprueba al terminar cada turno.', { min: fmtTokens(AUTO_COMPACT_MIN_TOKENS), max: fmtTokens(AUTO_COMPACT_MAX_TOKENS) })}>
        <Select
          label={setting('compactThreshold').label}
          value={selectValue}
          options={thresholdOptions}
          onChange={(v) => {
            if (v === 'custom') {
              setCustomMode(true);
              setDraft(String(threshold));
            } else {
              setCustomMode(false);
              onThresholdChange(normalizeAutoCompactThreshold(v));
            }
          }}
        />
        {isCustom && (
          <input
            type="number"
            className="input compact-threshold-input tabular-nums"
            aria-label={tr('Umbral personalizado en tokens')}
            min={AUTO_COMPACT_MIN_TOKENS}
            max={AUTO_COMPACT_MAX_TOKENS}
            step={5000}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                commitDraft();
                e.currentTarget.blur();
              }
            }}
          />
        )}
      </Row>
      <Row id="compactResend"><Switch label={setting('compactResend').label} checked={resend} onChange={onResendChange} /></Row>
    </Card>
  );
}

/**
 * Ajustes → Contexto y memoria. Valores globales para todas las conversaciones; la
 * conversación abierta puede conservar su propio modo (las elecciones anteriores no se pierden).
 * El motor decide el resto automáticamente.
 */
export function ContextSettings() {
  const [enabled, setEnabled] = useSetting('context.enabled', true);
  const [mode, setMode] = useSetting<GlobalMode>('context.mode', 'auto');
  const [autoCompact, setAutoCompact] = useSetting(AUTO_COMPACT_ENABLED_KEY, false);
  const [rawThreshold, setRawThreshold] = useSetting<number>(AUTO_COMPACT_THRESHOLD_KEY, AUTO_COMPACT_DEFAULT_TOKENS);
  const [resend, setResend] = useSetting('context.resendAfterCompaction', true);

  const globalMode: GlobalMode = GLOBAL_MODES.includes(mode) ? mode : 'auto';
  const conv = useStore((s) => s.conversations.find((c) => c.id === s.activeConversationId && c.started));
  const memories = useContextStore((s) => (conv ? s.memories[conv.id] : undefined));
  const load = useContextStore((s) => s.loadMemories);
  const setPrefs = useContextStore((s) => s.setPrefs);
  const openDialog = useContextStore((s) => s.open);

  useEffect(() => { if (conv) void load(conv.id).catch(() => undefined); }, [conv?.id, load]);

  const own = conv?.contextPrefs?.mode ? prefsOf(conv.contextPrefs).mode : null;
  const active = (memories ?? []).filter((m) => !m.archived).length;
  const globalLabel = enabled ? modeLabel(globalMode) : modeLabel('off');
  const convOptions = [
    { value: 'global', label: tr('Ajuste global ({mode})', { mode: globalLabel }) },
    ...(['auto', 'economy', 'full', 'off'] as TransferMode[]).map((m) => ({ value: m, label: modeLabel(m) })),
    // Elección de versiones anteriores: se conserva y se muestra, pero no se ofrece.
    ...(own === 'custom' ? [{ value: 'custom', label: modeLabel('custom') }] : []),
  ];

  return (
    <>
      <Card title={setting('contextShare').group}>
        <Row id="contextShare" hint={enabled ? tr('Al cambiar de agente, el nuevo recibe lo que todavía no conoce.') : tr('Cada agente solo conoce su propia sesión.')}>
          <Switch label={setting('contextShare').label} checked={enabled} onChange={setEnabled} />
        </Row>
        <Row id="contextMode" hint={GLOBAL_HINT[globalMode]()}>
          <Segmented id="context-mode" value={globalMode} onChange={(v) => setMode(v)}
            options={GLOBAL_MODES.map((m) => ({ value: m, label: modeLabel(m) }))} />
        </Row>
      </Card>
      <AutoCompactionCard
        enabled={autoCompact}
        rawThreshold={rawThreshold}
        resend={resend}
        onEnabledChange={setAutoCompact}
        onThresholdChange={setRawThreshold}
        onResendChange={setResend}
      />
      {conv && (
        <Card title={setting('conversationMode').group} description={displayTitle(conv.title)}>
          <Row id="conversationMode" hint={own ? tr('Esta conversación usa su propio modo.') : tr('Sigue el ajuste global.')}>
            <Select label={setting('conversationMode').label} value={own ?? 'global'} options={convOptions}
              onChange={(v) => void setPrefs(conv.id, { mode: v === 'global' ? null : (v as TransferMode) })} />
          </Row>
          <Row id="conversationMemory" hint={memories
            ? active === 1 ? tr('1 recuerdo. Solo se usa en esta conversación.') : tr('{n} recuerdos. Solo se usan en esta conversación.', { n: active })
            : tr('Solo se usa en esta conversación.')}>
            <button type="button" className="btn" onClick={() => openDialog({ kind: 'memory', conversationId: conv.id })}>
              <BookMarked size={14} aria-hidden />{tr('Gestionar memoria')}
            </button>
          </Row>
        </Card>
      )}
    </>
  );
}
