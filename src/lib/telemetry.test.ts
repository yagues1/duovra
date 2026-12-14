import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock('./tauriTransport', () => ({ invoke }));
vi.mock('../i18n', () => ({ getLocale: () => 'es', tr: (key: string) => key }));

beforeEach(() => {
  vi.resetModules();
  invoke.mockReset();
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_DUOVRA_QA', '0');
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('telemetría de interfaz', () => {
  it('no atribuye una operación anterior al consentimiento o a una nueva participación', async () => {
    invoke.mockImplementation(async (command: string, args?: { enabled?: boolean }) => {
      if (command === 'telemetry_status') return { decision: 'pending', available: true };
      if (command === 'telemetry_set_consent') return { decision: args?.enabled ? 'enabled' : 'disabled', available: true };
    });
    const t = await import('./telemetry');
    await t.initTelemetry();
    let complete!: (v: string) => void;
    const before=t.trackOperation(new Promise<string>(r=>{complete=r;}),'backup');
    await t.setTelemetryConsent(true);
    complete('fixture');await before;
    let completeAgain!: (v: string) => void;
    const previous=t.trackOperation(new Promise<string>(r=>{completeAgain=r;}),'backup');
    await t.setTelemetryConsent(false);
    await t.setTelemetryConsent(true);
    completeAgain('fixture');await previous;
    expect(invoke.mock.calls.some(c=>c[0]==='telemetry_record')).toBe(false);
  });
  it('no consulta ni registra nada en QA', async () => {
    const t = await import('./telemetry');
    await t.initTelemetry('native');
    await t.setTelemetryConsent(true);
    t.recordTelemetryFeature('chat');
    expect(invoke).not.toHaveBeenCalled();
  });

  it('no registra eventos antes de consentir ni después de revocar', async () => {
    invoke.mockImplementation(async (command: string, args?: { enabled?: boolean }) => {
      if (command === 'telemetry_status') return { decision: 'pending', available: true };
      if (command === 'telemetry_set_consent') return { decision: args?.enabled ? 'enabled' : 'disabled', available: true };
    });
    const t = await import('./telemetry');
    await t.initTelemetry();
    t.recordTelemetryFeature('chat');
    expect(invoke.mock.calls.map(c => c[0])).toEqual(['telemetry_status']);
    await t.setTelemetryConsent(true);
    expect(invoke).toHaveBeenCalledWith('telemetry_ready', { locale: 'es', startupMs: null });
    t.recordTelemetryFeature('chat');
    expect(invoke).toHaveBeenCalledWith('telemetry_record', { event: { kind: 'feature', feature: 'chat' } });
    await t.setTelemetryConsent(false);
    const n = invoke.mock.calls.length;
    t.recordTelemetryInternalError();
    expect(invoke.mock.calls).toHaveLength(n);
  });

  it('los fallos se traducen a etiquetas y no transportan mensajes ni resultados', async () => {
    invoke.mockImplementation(async (command: string) =>
      command === 'telemetry_status' ? { decision: 'enabled', available: true } : undefined);
    const t = await import('./telemetry');
    await t.initTelemetry();
    const error = new Error('private synthetic path');
    await expect(t.trackOperation(Promise.reject(error), undefined, 'backup')).rejects.toBe(error);
    await expect(t.trackOperation(Promise.resolve('private synthetic result'), 'backup')).resolves.toBe('private synthetic result');
    expect(invoke).toHaveBeenCalledWith('telemetry_record', { event: { kind: 'failed_operation', operation: 'backup' } });
    expect(invoke).toHaveBeenCalledWith('telemetry_record', { event: { kind: 'feature', feature: 'backup' } });
    expect(JSON.stringify(invoke.mock.calls)).not.toContain('private synthetic');
  });
});

describe('aviso de consentimiento: una sola vez por perfil', () => {
  const statusOf = (decision: string, available = true) => async (command: string, args?: { enabled?: boolean }) => {
    if (command === 'telemetry_status') return { decision, available };
    if (command === 'telemetry_set_consent') return { decision: args?.enabled ? 'enabled' : 'disabled', available };
  };
  const visible = async (decision: string, available = true) => {
    invoke.mockImplementation(statusOf(decision, available));
    const t = await import('./telemetry');
    await t.initTelemetry();
    return { t, shown: t.shouldShowTelemetryNotice(t.__statusForTest(), false) };
  };

  it('aparece en una instalación nueva o una actualización sin decisión, con Analytics configurado', async () => {
    expect((await visible('pending')).shown).toBe(true);
  });
  it('no aparece si la compilación no tiene Analytics configurado', async () => {
    expect((await visible('pending', false)).shown).toBe(false);
    vi.resetModules();
    expect((await visible('unavailable', false)).shown).toBe(false);
  });
  it('no reaparece tras aceptar o rechazar, ni al reiniciar con la decisión guardada', async () => {
    for (const decision of ['enabled', 'disabled']) {
      vi.resetModules();
      expect((await visible(decision)).shown).toBe(false);
    }
    vi.resetModules();
    const { t } = await visible('pending');
    await t.setTelemetryConsent(false);
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(false);
    expect(t.__statusForTest()?.decision).toBe('disabled');
  });
  it('un rechazo no se interpreta como pendiente aunque el servicio deje de estar disponible', () => {
    return import('./telemetry').then(t => {
      expect(t.shouldShowTelemetryNotice({ decision: 'disabled', available: false }, false)).toBe(false);
      expect(t.shouldShowTelemetryNotice({ decision: 'disabled', available: true }, false)).toBe(false);
      expect(t.shouldShowTelemetryNotice(null, false)).toBe(false);
    });
  });
  it('Escape solo lo oculta en esta sesión: no decide, no envía nada y la decisión sigue pendiente', async () => {
    const { t } = await visible('pending');
    t.dismissTelemetryNoticeForSession();
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), true)).toBe(false);
    expect(t.__statusForTest()?.decision).toBe('pending');
    expect(invoke.mock.calls.map(c => c[0])).toEqual(['telemetry_status']);
  });
  it('un fallo al guardar no acepta ni oculta la decisión pendiente', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'telemetry_status') return { decision: 'pending', available: true };
      if (command === 'telemetry_set_consent') throw new Error('disk full');
    });
    const t = await import('./telemetry');
    await t.initTelemetry();
    await expect(t.setTelemetryConsent(true)).rejects.toThrow();
    expect(t.__statusForTest()?.decision).toBe('pending');
    expect(invoke.mock.calls.some(c => c[0] === 'telemetry_ready' || c[0] === 'telemetry_record')).toBe(false);
  });
  it('revocar y volver a activar desde Ajustes no vuelve a mostrar el aviso', async () => {
    const { t } = await visible('enabled');
    await t.setTelemetryConsent(false);
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(false);
    await t.setTelemetryConsent(true);
    expect(t.__statusForTest()?.decision).toBe('enabled');
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(false);
  });
});

describe('régimen automático: aviso informativo, no consentimiento', () => {
  const automaticMetrics = [
    'opens', 'new_installations', 'active_installations', 'messages', 'provider_outcomes',
    'turn_duration_ms', 'session_seconds', 'startup_ms', 'models', 'features',
    'activation', 'install_age_bucket', 'cli_combo', 'multi_agent',
  ];
  const consentMetrics = ['unexpected_closes', 'updater', 'language', 'errors', 'failed_operations', 'ram_mib', 'cpu_percent'];
  type State = { decision: string; notice: string; automatic: string; service?: string; excluded?: boolean; excludedBySetting?: boolean; excludedByEnv?: boolean };
  const backend = (initial: State, opts: { failNotice?: boolean } = {}) => {
    const state = { excluded: false, excludedBySetting: false, excludedByEnv: false, ...initial };
    const snapshot = () => ({ ...state, available: true, service: state.service ?? 'configured', mode: 'hybrid', automaticMetrics, consentMetrics, noticeRevision: 2, pendingAggregates: state.excluded ? 0 : 2, pendingBatches: 0, pendingDays: state.excluded ? 0 : 1 });
    invoke.mockImplementation(async (command: string, args?: { enabled?: boolean; objected?: boolean; excluded?: boolean }) => {
      if (command === 'telemetry_status') return snapshot();
      if (command === 'telemetry_acknowledge_notice') {
        if (opts.failNotice) throw new Error('disk full');
        state.notice = 'shown';
        if (state.automatic !== 'objected') state.automatic = 'active';
        return snapshot();
      }
      if (command === 'telemetry_set_objection') { state.automatic = args?.objected ? 'objected' : 'active'; return snapshot(); }
      if (command === 'telemetry_set_consent') { state.decision = args?.enabled ? 'enabled' : 'disabled'; return snapshot(); }
      if (command === 'telemetry_set_excluded') {
        state.excludedBySetting = Boolean(args?.excluded);
        state.excluded = state.excludedBySetting || state.excludedByEnv;
        return snapshot();
      }
    });
    return state;
  };
  const load = async () => { const t = await import('./telemetry'); await t.initTelemetry(); return t; };

  it('el aviso pendiente es informativo y «Continuar» no registra consentimiento', async () => {
    const state = backend({ decision: 'pending', notice: 'pending', automatic: 'inactive' });
    const t = await load();
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(true);
    expect(t.telemetryNoticeKind(t.__statusForTest())).toBe('informative');
    expect(t.telemetryCollecting(t.__statusForTest())).toBe(false);
    t.recordTelemetryFeature('chat');
    expect(invoke.mock.calls.map(c => c[0])).toEqual(['telemetry_status']);
    await t.acknowledgeTelemetryNotice();
    expect(invoke.mock.calls.some(c => c[0] === 'telemetry_set_consent')).toBe(false);
    expect(state.decision).toBe('pending');
    expect(t.__statusForTest()?.decision).toBe('pending');
    // Registrado el aviso, sigue pendiente la elección explícita sobre las opcionales.
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(true);
    expect(invoke).toHaveBeenCalledWith('telemetry_ready', { locale: 'es', startupMs: null });
    t.recordTelemetryFeature('chat');
    expect(invoke).toHaveBeenCalledWith('telemetry_record', { event: { kind: 'feature', feature: 'chat' } });
  });
  it('rechazar las opcionales registra el aviso y el rechazo, y no vuelve a preguntar', async () => {
    const state = backend({ decision: 'pending', notice: 'pending', automatic: 'inactive' });
    const t = await load();
    await t.completeTelemetryNotice(false);
    expect(invoke.mock.calls.filter(c => c[0] !== 'telemetry_status' && c[0] !== 'telemetry_ready').map(c => [c[0], c[1]]))
      .toEqual([['telemetry_acknowledge_notice', {}], ['telemetry_set_consent', { enabled: false }]]);
    expect(state).toMatchObject({ notice: 'shown', decision: 'disabled', automatic: 'active' });
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(false);
    vi.resetModules();
    const again = await load();
    expect(again.shouldShowTelemetryNotice(again.__statusForTest(), false)).toBe(false);
  });
  it('aceptar las opcionales es una decisión explícita con el mismo número de pasos', async () => {
    const state = backend({ decision: 'pending', notice: 'pending', automatic: 'inactive' });
    const t = await load();
    await t.completeTelemetryNotice(true);
    expect(invoke.mock.calls.filter(c => c[0] !== 'telemetry_status' && c[0] !== 'telemetry_ready').map(c => c[0]))
      .toEqual(['telemetry_acknowledge_notice', 'telemetry_set_consent']);
    expect(state).toMatchObject({ notice: 'shown', decision: 'enabled' });
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(false);
  });
  it('si falla guardar la elección, el aviso vuelve a pedir solo la decisión opcional', async () => {
    const state = backend({ decision: 'pending', notice: 'shown', automatic: 'active' });
    const t = await load();
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(true);
    await t.completeTelemetryNotice(false);
    expect(invoke.mock.calls.some(c => c[0] === 'telemetry_acknowledge_notice')).toBe(false);
    expect(state.decision).toBe('disabled');
  });
  it('no reaparece al reiniciar con el aviso ya mostrado y la decisión guardada, ni con oposición', async () => {
    for (const [automatic, decision] of [['active', 'disabled'], ['active', 'enabled'], ['objected', 'disabled']]) {
      vi.resetModules();
      backend({ decision, notice: 'shown', automatic });
      const t = await load();
      expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(false);
    }
  });
  it('un cambio material (nueva revisión pendiente) vuelve a informar una sola vez', async () => {
    backend({ decision: 'pending', notice: 'pending', automatic: 'inactive' });
    const t = await load();
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(true);
    await t.completeTelemetryNotice(false);
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(false);
  });
  it('un rechazo anterior se conserva como oposición y no activa nada', async () => {
    backend({ decision: 'disabled', notice: 'not_applicable', automatic: 'objected' });
    const t = await load();
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(false);
    expect(t.telemetryCollecting(t.__statusForTest())).toBe(false);
    t.recordTelemetryFeature('chat');
    expect(invoke.mock.calls.map(c => c[0])).toEqual(['telemetry_status']);
  });
  it('oponerse detiene el registro y no atribuye operaciones en curso', async () => {
    backend({ decision: 'pending', notice: 'shown', automatic: 'active' });
    const t = await load();
    let complete!: (v: string) => void;
    const running = t.trackOperation(new Promise<string>(r => { complete = r; }), 'backup');
    await t.setTelemetryObjection(true);
    complete('fixture'); await running;
    t.recordTelemetryFeature('chat');
    expect(invoke.mock.calls.some(c => c[0] === 'telemetry_record')).toBe(false);
    expect(t.__statusForTest()?.automatic).toBe('objected');
    await t.setTelemetryObjection(false);
    expect(t.telemetryCollecting(t.__statusForTest())).toBe(true);
  });
  it('un fallo al registrar el aviso no lo da por mostrado ni recopila', async () => {
    backend({ decision: 'pending', notice: 'pending', automatic: 'inactive' }, { failNotice: true });
    const t = await load();
    await expect(t.acknowledgeTelemetryNotice()).rejects.toThrow();
    expect(t.__statusForTest()?.notice).toBe('pending');
    expect(invoke.mock.calls.some(c => c[0] === 'telemetry_ready' || c[0] === 'telemetry_record')).toBe(false);
  });
  it('un servicio temporalmente inaccesible no bloquea ni cambia el régimen', async () => {
    backend({ decision: 'disabled', notice: 'shown', automatic: 'active', service: 'unreachable' });
    const t = await load();
    expect(t.__statusForTest()?.service).toBe('unreachable');
    expect(t.telemetryCollecting(t.__statusForTest())).toBe(true);
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(false);
  });
  it('sin servicio configurado no hay aviso informativo', async () => {
    invoke.mockImplementation(async (command: string) => command === 'telemetry_status'
      ? { decision: 'pending', available: false, service: 'unconfigured', mode: 'consent', notice: 'not_applicable', automatic: 'inactive', automaticMetrics: [], consentMetrics, noticeRevision: 1 }
      : undefined);
    const t = await load();
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(false);
  });
  it('un estado con métricas o regímenes desconocidos se trata como no disponible', async () => {
    const t = await import('./telemetry');
    expect(t.normalizeTelemetryStatus({ decision: 'pending', available: true, mode: 'hybrid', automaticMetrics: ['prompts'] })).toBeNull();
    expect(t.normalizeTelemetryStatus({ decision: 'pending', available: true, mode: 'silent' })).toBeNull();
    expect(t.normalizeTelemetryStatus({ decision: 'pending', available: true })?.notice).toBe('pending');
    expect(t.TELEMETRY_METRICS).toHaveLength(21);
    expect([...automaticMetrics, ...consentMetrics].sort()).toEqual([...t.TELEMETRY_METRICS].sort());
  });
  it('trackSteer registra la función steer en lugar de contaminar messages/total', async () => {
    backend({ decision: 'enabled', notice: 'shown', automatic: 'active' });
    const t = await load();
    const res = await t.trackSteer(Promise.resolve('confirmed' as const));
    expect(res).toBe('confirmed');
    expect(invoke).toHaveBeenCalledWith('telemetry_record', { event: { kind: 'feature', feature: 'steer' } });
    expect(invoke).not.toHaveBeenCalledWith('telemetry_record', { event: { kind: 'message' } });
  });
  it('excluir este equipo bloquea aviso, recopilación y cola, y se revierte si no hay variable de entorno', async () => {
    backend({ decision: 'enabled', notice: 'shown', automatic: 'active' });
    const t = await load();
    expect(t.telemetryCollecting(t.__statusForTest())).toBe(true);
    await t.setTelemetryExcluded(true);
    expect(t.__statusForTest()?.excluded).toBe(true);
    expect(t.__statusForTest()?.pendingAggregates).toBe(0);
    expect(t.telemetryCollecting(t.__statusForTest())).toBe(false);
    expect(t.shouldShowTelemetryNotice(t.__statusForTest(), false)).toBe(false);
    expect(t.telemetryStateLabel(t.__statusForTest())).toBe('Excluido en este equipo');
    t.recordTelemetryFeature('handoff');
    expect(invoke.mock.calls.some(c => c[0] === 'telemetry_record')).toBe(false);
    await t.setTelemetryExcluded(false);
    expect(t.telemetryCollecting(t.__statusForTest())).toBe(true);
    const normalized = t.normalizeTelemetryStatus({
      decision: 'enabled',
      available: true,
      excludedByEnv: true,
      pendingAggregates: 4,
      pendingBatches: 1,
      pendingDays: 2,
    });
    expect(normalized).toMatchObject({
      excluded: true,
      excludedByEnv: true,
      excludedBySetting: false,
      pendingAggregates: 4,
      pendingBatches: 1,
      pendingDays: 2,
    });
  });
});
