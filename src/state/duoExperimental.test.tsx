import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { setLocale, tr } from '../i18n';
import { api } from '../lib/ipc';
import { DUO_EXPERIMENTAL_KEY, isDuoExperimentalEnabled, type DuoPhase, type DuoRun, type DuoSummary, type DuoView } from '../lib/duo';
import type { Conversation, Settings } from '../lib/types';
import { DuoCard } from '../components/duo/DuoCard';
import { DuoComposerControl, setDuoEnabled, useDuoEnabled } from '../components/duo/DuoComposerControl';
import { ExperimentalSettings } from '../components/settings/ExperimentalSettings';
import { SettingsDialog } from '../components/settings/SettingsView';
import { useDuo } from './duo';
import { useStore } from './store';

const originalStore = { ...useStore.getState() };
const originalDuo = { ...useDuo.getState() };

function seedStore(patch: Partial<ReturnType<typeof useStore.getState>>) {
  Object.assign(useStore.getInitialState(), patch);
  useStore.setState(patch);
}

function makeConv(id: string, extra: Partial<Conversation> = {}): Conversation {
  return {
    id,
    projectId: 'p1',
    title: 'Prueba',
    createdAt: 1,
    updatedAt: 1,
    lastAgent: 'codex',
    lastModel: 'gpt-6-luna',
    lastEffort: 'high',
    draft: '',
    draftAttachments: [],
    started: true,
    ...extra,
  };
}

function makeSummary(over: Partial<DuoSummary> = {}): DuoSummary {
  return {
    outcome: 'completedWithNotes',
    objective: 'Validar cambios pendientes',
    modality: 'verified',
    phases: [],
    changes: [],
    tests: [],
    requirements: [{ id: 'R1', status: 'partial', evidence: 'Falta caso borde' }],
    detected: 1,
    fixed: 0,
    pending: [{ id: 'F1', severity: 'minor', description: 'Detalle menor' }],
    cycles: 1,
    durationMs: 1200,
    usage: [],
    verification: 'reviewedWithNotes',
    goal: 'partial',
    ...over,
  };
}

function makeRun(over: Partial<DuoRun> = {}): DuoRun {
  return {
    id: 'duo-1',
    conversationId: 'c1',
    projectId: 'p1',
    worktreeId: null,
    root: 'C:\\demo',
    modality: 'verified',
    state: 'completedWithNotes',
    config: {
      architect: { agent: 'claude', model: 'haiku', effort: 'medium' },
      builder: { agent: 'codex', model: 'gpt-6-luna', effort: 'high' },
      reviewer: { agent: 'claude', model: 'haiku', effort: 'medium' },
      approval: 'manual',
      maxCycles: 3,
      maxMinutes: null,
      maxRetries: 1,
      tokenBudget: null,
    },
    request: 'Implementa y revisa',
    anchorMessageId: 'u1',
    plan: {
      contract: '1',
      objective: 'Implementa y revisa',
      phases: [{ id: 'p1', title: 'Fase 1', tasks: [{ id: 't1', title: 'Tarea 1' }] }],
      acceptanceCriteria: [{ id: 'R1', text: 'Funciona' }],
    },
    planVersion: 1,
    planWarnings: [],
    approval: null,
    instructions: [],
    cycles: 1,
    retries: 0,
    currentPhase: 'ph-2',
    resume: null,
    detail: null,
    pauseRequested: false,
    limitReached: null,
    baseline: null,
    summary: makeSummary(),
    revision: 4,
    createdAt: 100,
    updatedAt: 200,
    deadline: null,
    finishedAt: 1300,
    ...over,
  };
}

function makePhase(id: string, kind: DuoPhase['kind'], status: DuoPhase['status']): DuoPhase {
  return {
    id,
    duoId: 'duo-1',
    seq: 1,
    kind,
    cycle: 0,
    attempt: 0,
    agent: kind === 'build' || kind === 'fix' ? 'codex' : 'claude',
    model: kind === 'build' || kind === 'fix' ? 'gpt-6-luna' : 'haiku',
    effort: kind === 'build' || kind === 'fix' ? 'high' : 'medium',
    status,
    runId: null,
    userMessageId: null,
    messageId: null,
    contract: null,
    problems: null,
    warnings: null,
    evidence: null,
    instructions: null,
    error: null,
    startedAt: 100,
    finishedAt: status === 'done' ? 500 : null,
  };
}

afterEach(() => {
  setLocale('es');
  Object.assign(useStore.getInitialState(), originalStore);
  useStore.setState(originalStore);
  Object.assign(useDuo.getInitialState(), originalDuo);
  useDuo.setState(originalDuo);
  vi.restoreAllMocks();
});

describe('Modo Duo experimental', () => {
  it('está deshabilitado por defecto y solo se habilita con true explícito', () => {
    expect(isDuoExperimentalEnabled({})).toBe(false);
    expect(isDuoExperimentalEnabled({ [DUO_EXPERIMENTAL_KEY]: false })).toBe(false);
    expect(isDuoExperimentalEnabled({ [DUO_EXPERIMENTAL_KEY]: null })).toBe(false);
    expect(isDuoExperimentalEnabled({ [DUO_EXPERIMENTAL_KEY]: 'true' })).toBe(false);
    expect(isDuoExperimentalEnabled({ [DUO_EXPERIMENTAL_KEY]: true })).toBe(true);
  });

  it('persiste la preferencia y conserva configuraciones previas de Duo al reiniciar', async () => {
    const saved: Settings = {
      'duo.modality': 'autonomous',
      'duo.architect': { agent: 'claude', model: 'haiku', effort: 'medium' },
      'duo.builder': { agent: 'codex', model: 'gpt-6-luna', effort: 'high' },
      'duo.reviewer': { agent: 'claude', model: 'haiku', effort: 'medium' },
    };
    const setSettingSpy = vi.spyOn(api, 'setSetting').mockImplementation(async (key, value) => {
      saved[key] = value;
    });

    seedStore({ settings: { ...saved } });
    await useStore.getState().setSetting(DUO_EXPERIMENTAL_KEY, true);

    expect(setSettingSpy).toHaveBeenCalledWith('experimental.duo', true);
    expect(isDuoExperimentalEnabled(useStore.getState().settings)).toBe(true);

    // Simula reinicio cargando desde lo persistido en backend y luego deshabilitando sin borrar duo.*
    const persistedAfterEnable: Settings = JSON.parse(JSON.stringify(saved));
    seedStore({ settings: persistedAfterEnable });
    expect(isDuoExperimentalEnabled(useStore.getState().settings)).toBe(true);
    expect(useStore.getState().settings['duo.modality']).toBe('autonomous');

    await useStore.getState().setSetting(DUO_EXPERIMENTAL_KEY, false);
    const persistedAfterDisable: Settings = JSON.parse(JSON.stringify(saved));
    seedStore({ settings: persistedAfterDisable });
    expect(isDuoExperimentalEnabled(useStore.getState().settings)).toBe(false);
    expect(useStore.getState().settings['duo.modality']).toBe('autonomous');
    expect(useStore.getState().settings['duo.architect']).toEqual({ agent: 'claude', model: 'haiku', effort: 'medium' });
    expect(useStore.getState().settings['duo.builder']).toEqual({ agent: 'codex', model: 'gpt-6-luna', effort: 'high' });
  });

  it('oculta la pestaña Duo Mode y redirige a Funciones experimentales cuando está deshabilitado', () => {
    seedStore({
      settings: {},
      settingsOpen: true,
      settingsSection: 'experimental',
      accounts: [],
      detection: [],
    });

    const disabledMarkup = renderToStaticMarkup(<SettingsDialog intensity="balanced" />);
    expect(disabledMarkup).toContain('Funciones experimentales');
    expect(disabledMarkup).not.toContain('Duo Mode');

    useStore.getState().setView('settings', 'duo');
    expect(useStore.getState().settingsSection).toBe('experimental');

    const experimentalDisabled = renderToStaticMarkup(<ExperimentalSettings header={null} />);
    expect(experimentalDisabled).toContain('Habilitar Modo Duo');
    expect(experimentalDisabled).toContain('aria-checked="false"');
    expect(experimentalDisabled).not.toContain('Abrir Duo Mode');

    seedStore({ settings: { [DUO_EXPERIMENTAL_KEY]: true }, settingsSection: 'duo' });
    const enabledMarkup = renderToStaticMarkup(<SettingsDialog intensity="balanced" />);
    expect(enabledMarkup).toContain('Funciones experimentales');
    expect(enabledMarkup).toContain('Duo Mode');

    useStore.getState().setView('settings', 'duo');
    expect(useStore.getState().settingsSection).toBe('duo');

    const experimentalEnabled = renderToStaticMarkup(<ExperimentalSettings header={null} />);
    expect(experimentalEnabled).toContain('aria-checked="true"');
    expect(experimentalEnabled).toContain('Abrir Duo Mode');
  });

  it('oculta el selector Duo del compositor sin borrar workModes.duo de la conversación', () => {
    const conv = makeConv('c1', { workModes: { duo: 'on' } });
    seedStore({
      conversations: [conv],
      settings: {},
      catalogs: {
        claude: { models: [{ id: 'haiku', label: 'Haiku 5.5', efforts: ['medium'] }] } as never,
        codex: { models: [{ id: 'gpt-6-luna', label: 'GPT-6-Luna', efforts: ['high'] }] } as never,
      },
    });

    const Probe = () => {
      const enabled = useDuoEnabled(conv);
      return (
        <div>
          <span data-duo={String(enabled)} />
          <DuoComposerControl conv={conv} onFocus={() => undefined} />
        </div>
      );
    };

    const whenDisabled = renderToStaticMarkup(<Probe />);
    expect(whenDisabled).toContain('data-duo="false"');
    expect(whenDisabled).not.toContain('duo-btn');
    expect(useStore.getState().conversations[0].workModes?.duo).toBe('on');

    const setConversationDuo = vi.spyOn(api, 'setConversationDuo').mockResolvedValue(undefined);
    setDuoEnabled(conv, true);
    expect(setConversationDuo).not.toHaveBeenCalled();

    seedStore({ settings: { [DUO_EXPERIMENTAL_KEY]: true } });
    const whenEnabled = renderToStaticMarkup(<Probe />);
    expect(whenEnabled).toContain('data-duo="true"');
    expect(whenEnabled).toContain('duo-btn');
  });

  it('conserva ejecuciones históricas consultables sin permitir relanzarlas y permite detener o finalizar activas', () => {
    const phases = [makePhase('ph-1', 'plan', 'done'), makePhase('ph-2', 'build', 'done'), makePhase('ph-3', 'review', 'done')];
    const finishedView: DuoView = { run: makeRun({ state: 'completedWithNotes' }), phases };
    const activeView: DuoView = {
      run: makeRun({ id: 'duo-2', state: 'building', finishedAt: null, summary: null }),
      phases: [makePhase('ph-1', 'plan', 'done'), makePhase('ph-2', 'build', 'running')],
    };

    seedStore({ settings: {} });
    const historyDisabled = renderToStaticMarkup(<DuoCard view={finishedView} />);
    expect(historyDisabled).toContain('Revisar plan');
    expect(historyDisabled).toContain('Ver resultado');
    expect(historyDisabled).not.toContain('Continuar y resolver lo pendiente');
    expect(historyDisabled).not.toContain('Repetir la revisión');

    const activeDisabled = renderToStaticMarkup(<DuoCard view={activeView} />);
    expect(activeDisabled).toContain('Detener Duo');
    expect(activeDisabled).toContain('Pausar');

    const pausedDisabled = renderToStaticMarkup(
      <DuoCard view={{ run: makeRun({ id: 'duo-3', state: 'paused', resume: 'build', finishedAt: null, summary: null }), phases }} />,
    );
    expect(pausedDisabled).toContain('Terminar aquí');
    expect(pausedDisabled).toContain('Detener Duo');

    seedStore({ settings: { [DUO_EXPERIMENTAL_KEY]: true } });
    const historyEnabled = renderToStaticMarkup(<DuoCard view={finishedView} />);
    expect(historyEnabled).toContain('Continuar y resolver lo pendiente');
  });

  it('traduce la nueva interfaz experimental en ES y EN', () => {
    setLocale('es');
    seedStore({ settings: { [DUO_EXPERIMENTAL_KEY]: true } });
    const esMarkup = renderToStaticMarkup(<ExperimentalSettings header={<h2>{tr('Funciones experimentales')}</h2>} />);
    expect(esMarkup).toContain('Funciones experimentales');
    expect(esMarkup).toContain('Habilitar Modo Duo');
    expect(esMarkup).toContain('Abrir Duo Mode');

    setLocale('en');
    const enMarkup = renderToStaticMarkup(<ExperimentalSettings header={<h2>{tr('Funciones experimentales')}</h2>} />);
    expect(enMarkup).toContain('Experimental features');
    expect(enMarkup).toContain('Enable Duo Mode');
    expect(enMarkup).toContain('Open Duo Mode');
  });
});
