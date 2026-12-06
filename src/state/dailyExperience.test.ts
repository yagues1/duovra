import { afterEach, describe, expect, it, vi } from 'vitest';
import { useStore } from './store';
import { useLivePreview } from './livePreview';
import { useQuota } from './quota';
import { api } from '../lib/ipc';
import { contextText, refAttachments, type ElementInfo } from '../lib/livePreview';
import { claudeWindows, mergeClaudeSnapshots, summarize } from '../lib/quota';
import { duoReviewStatus, goalLabel, goalOf, resolveRole, roleAgent, type DuoView } from '../lib/duo';

const original = useStore.getState(), lpOriginal = useLivePreview.getState(), quotaOriginal = useQuota.getState();
const info: ElementInfo = { tag: 'button', id: null, classes: ['submit'], text: 'Registrarse', selector: 'button.submit', unique: true, attrs: {}, styles: {}, html: '<button>Registrarse</button>', rect: { x: 1, y: 1, width: 100, height: 30 }, viewport: { width: 760, height: 520, dpr: 1 }, hasParent: false, hasChild: false, frameworks: [], component: null, source: null, url: 'http://localhost:3000/' };
function prepare() {
  useStore.setState({ conversations: [{ id: 'c', projectId: 'p', draft: 'Borrador previo' } as never], activeConversationId: 'c', closePanel: vi.fn() });
  const lp = useLivePreview.getState();
  lp.setLive({ space: 'p', alive: true, instance: 'i', document: 1, inspecting: true });
  lp.prepareNote('p', 'i', 1, info);
  return lp;
}
afterEach(() => { useStore.setState(original); useLivePreview.setState(lpOriginal); useQuota.setState(quotaOriginal); vi.restoreAllMocks(); });

describe('Daily Experience · selección ligada al borrador', () => {
  it('DX-01: navegación, cancelación, cierre y eventos tardíos no recuperan elementos', () => {
    const lp = prepare();
    lp.setElement('p', { node: 1, info, instance: 'i', document: 1, generation: 0 });
    lp.setLive({ space: 'p', alive: true, instance: 'i', document: 2, generation: 1, inspecting: false });
    expect(useLivePreview.getState().element.p).toBeNull();
    lp.setLive({ space: 'p', alive: true, instance: 'i', document: 2, generation: 2, inspecting: true });
    expect(lp.setElement('p', { node: 1, info, instance: 'i', document: 1, generation: 0 })).toBe(false);
    expect(lp.addRef({ kind: 'element', space: 'p', instance: 'i', document: 2, info, capture: null })).toBe(false);
    lp.cancelNote();
    expect(lp.setElement('p', { node: 1, info, instance: 'i', document: 2, generation: 2 })).toBe(false);
    lp.setOpen('p', false);
    lp.setLive({ space: 'p', alive: true, instance: 'new', document: 1, generation: 1, inspecting: true });
    expect(lp.setElement('p', { node: 1, info, instance: 'i', document: 2, generation: 2 })).toBe(false);
    lp.setLive({ space: 'p', alive: true, instance: 'i', document: 8, generation: 8, inspecting: true });
    expect(useLivePreview.getState().live.p.instance).toBe('new');
  });
  it('DX-01: navegación iniciada y reemplazo de selección invalidan también capturas y eventos pendientes', () => {
    const lp=prepare(), selected=useLivePreview.getState().selection!;
    lp.updateNote('c',selected.id,{text:'Conservar',confirmed:true});
    lp.setLive({space:'p',alive:true,instance:'i',document:1,generation:1,selecting:true});
    expect(useLivePreview.getState().selection).toBeNull();
    expect(useLivePreview.getState().notes.c).toMatchObject({text:'Conservar',confirmed:false,invalidated:true});
    expect(lp.setElement('p',{node:1,info,instance:'i',document:1,generation:0})).toBe(false);
    expect(lp.setElement('p',{node:2,info,instance:'i',document:1,generation:1})).toBe(true);
    lp.prepareNote('p','i',1,info,1);
    lp.addRef({kind:'element',space:'p',instance:'i',document:1,info,capture:null});
    lp.setLive({space:'p',alive:true,instance:'i',document:1,generation:1,nav:{url:info.url,title:'QA',loading:true,canGoBack:false,canGoForward:false}});
    expect(useLivePreview.getState().element.p).toBeNull();
    expect(useLivePreview.getState().selection).toBeNull();
    expect(useLivePreview.getState().refs.c).toEqual([]);
  });
  it.each([false, true])('DX-02: nota y captura sobreviven al cambio de conversación (captura=%s)', (include) => {
    const lp = prepare(), selection = useLivePreview.getState().selection!;
    const capture = include ? { path: 'qa.png', dataUrl: 'data:image/png;base64,fixture', width: 1, height: 1, bytes: 1, kind: 'element' as const } : null;
    lp.updateNote('c', selection.id, { text: 'Nota escrita', include, capture, confirmed: include });
    useStore.setState({ activeConversationId: 'other' });
    expect(useLivePreview.getState().notes.other).toBeUndefined();
    useStore.setState({ activeConversationId: 'c' });
    expect(useLivePreview.getState().notes.c).toMatchObject({ text: 'Nota escrita', include, capture, confirmed: include });
    expect(useStore.getState().conversations[0].draft).toBe('Borrador previo');
    lp.setLive({ space: 'p', alive: true, instance: 'i', document: 2 });
    expect(useLivePreview.getState().notes.c).toMatchObject({ text: 'Nota escrita', invalidated: true, capture: null, confirmed: false });
    lp.updateNote('c', selection.id + 1, { confirmed: true });
    expect(useLivePreview.getState().notes.c.confirmed).toBe(false);
  });
  it('prepara, añade y retira contexto sin enviar ni perder el borrador', () => {
    const send = vi.spyOn(api, 'sendMessage'); const lp = prepare();
    expect(useLivePreview.getState().selection?.conversationId).toBe('c');
    expect(lp.addRef({ kind: 'element', space: 'p', instance: 'i', document: 1, info, note: 'Se corta en móvil', capture: null })).toBe(true);
    const refs = useLivePreview.getState().refs.c;
    expect(contextText(refs, { label: 'Fixture', root: undefined })).toContain('Se corta en móvil');
    expect(refAttachments(refs)).toEqual([]);
    expect(useStore.getState().conversations[0].draft).toBe('Borrador previo');
    lp.removeRef('c', refs[0].id); lp.cancelNote();
    expect(useLivePreview.getState().refs.c).toEqual([]); expect(send).not.toHaveBeenCalled();
  });
  it('un documento nuevo invalida selección y contexto, incluso con la misma URL', () => {
    const lp = prepare(); lp.addRef({ kind: 'element', space: 'p', instance: 'i', document: 1, info, capture: null });
    lp.setLive({ space: 'p', alive: true, instance: 'i', document: 2 });
    expect(useLivePreview.getState().selection).toBeNull(); expect(useLivePreview.getState().refs.c).toEqual([]);
    expect(lp.addRef({ kind: 'element', space: 'p', instance: 'i', document: 1, info, capture: null })).toBe(false);
  });
  it('una selección tardía no pasa a otra conversación del mismo proyecto', () => {
    const lp = prepare(); lp.cancelNote();
    useStore.setState({ conversations: [...useStore.getState().conversations, { id: 'd', projectId: 'p' } as never], activeConversationId: 'd' });
    lp.prepareNote('p', 'i', 1, info); expect(useLivePreview.getState().selection).toBeNull();
  });
});

describe('Daily Experience · cuotas y responsables', () => {
  it('retiene ventanas ausentes con su antigüedad y eventos desordenados', () => {
    const old = { a: { accountId: 'a', accountLabel: null, receivedAt: 10, windows: { five_hour: { usedPercent: 70, resetsAt: null, receivedAt: 10 }, seven_day: { usedPercent: 20, resetsAt: null, receivedAt: 1 } } } };
    const merged = mergeClaudeSnapshots(old, { a: { ...old.a, receivedAt: 5, windows: { five_hour: { usedPercent: 0, resetsAt: null, receivedAt: 5 } } } });
    expect(merged.a.windows.five_hour.usedPercent).toBe(70);
    expect(merged.a.windows.seven_day.receivedAt).toBe(1);
    expect(summarize(claudeWindows(merged.a), { now: 700_000 }).state).toBe('stale');
    expect(summarize([], { now: 1 }).remaining).toBeNull();
  });
  it('no extrapola la cuota de un modelo al conjunto del plan', () => {
    const windows = claudeWindows({ accountId: null, accountLabel: null, receivedAt: Date.now(), windows: { five_hour: { usedPercent: 20, resetsAt: null }, seven_day_opus: { usedPercent: 100, resetsAt: null } } });
    expect(summarize(windows, { now: Date.now() }).remaining).toBe(80);
    expect(summarize(windows.slice(1), { now: Date.now() }).remaining).toBeNull();
  });
  it('agrupa consultas simultáneas y descarta el estado de otra cuenta', async () => {
    let done!: (value: { status: string }) => void;
    const call = vi.spyOn(api, 'claudeQuotaRefresh').mockImplementation(() => new Promise((resolve) => { done = resolve; }));
    useStore.setState({ settings: { 'accounts.active.claude': 'a' } });
    const first = useQuota.getState().refreshClaude(); await vi.waitFor(() => expect(call).toHaveBeenCalledOnce());
    await useQuota.getState().refreshClaude(); expect(call).toHaveBeenCalledOnce();
    useStore.setState({ settings: { 'accounts.active.claude': 'b' } }); done({ status: 'failed' }); await first;
    expect(useQuota.getState().claude.loading).toBe(false); expect(useQuota.getState().claude.status).toBeNull();
  });
  it('cambiar proveedor exige elegir un modelo y conserva la identidad de fase', () => {
    const settings = { 'duo.architect': { agent: 'codex', model: '', effort: null } };
    expect(roleAgent('architect', settings)).toBe('codex');
    expect(resolveRole('architect', [{ id: 'gpt-6-luna', label: 'Luna', efforts: [] }], settings).status).toBe('unavailable');
  });
  it('objetivo parcial y revisión aprobada con notas son estados independientes', () => {
    const view = { run: { state: 'incomplete', modality: 'verified', summary: { goal: 'partial' } }, phases: [{ kind: 'build', status: 'done' }, { kind: 'review', status: 'done', contract: { verdict: 'approved_with_notes' } }] } as unknown as DuoView;
    expect(goalLabel(goalOf(view.run.summary!))).toBe('Objetivo parcialmente cumplido');
    expect(duoReviewStatus(view).label).toBe('Revisión aprobada con observaciones no bloqueantes');
  });
});

it('F6-01: el manejador ignora el cierre de A y acepta el elemento y cierre de B', async () => {
  prepare();
  const { applyPreviewElement, applyPreviewSummary } = await import('../components/livepreview/previewEvents');
  const a = { space: 'p', alive: true, instance: 'A', instanceEpoch: 1, document: 1, generation: 1, summaryRevision: 1 };
  const b = { ...a, instance: 'B', instanceEpoch: 2, generation: 2, inspecting: true };
  applyPreviewSummary(a);
  useLivePreview.getState().setOpen('p', true);
  applyPreviewSummary(b);
  applyPreviewSummary({ space: 'p', alive: false });
  applyPreviewSummary({ ...a, alive: false, summaryRevision: 5 });
  expect(useLivePreview.getState().open.p).toBe(true);
  applyPreviewElement({ ...b, node: 1, info });
  expect(useLivePreview.getState().element.p?.instance).toBe('B');
  const selection = useLivePreview.getState().selection!;
  useLivePreview.getState().updateNote(selection.conversationId, selection.id, { text: 'Nota conservada' });
  applyPreviewSummary({ ...b, document: 2, generation: 3, summaryRevision: 3, inspecting: false });
  applyPreviewSummary({ ...b, alive: false, summaryRevision: 2 });
  expect(useLivePreview.getState().open.p).toBe(true);
  applyPreviewSummary({ ...b, document: 2, generation: 3, summaryRevision: 4, alive: false });
  applyPreviewSummary(b);
  expect(useLivePreview.getState().open.p).toBe(false);
  expect(useLivePreview.getState().selection).toBeNull();
  expect(useLivePreview.getState().notes[selection.conversationId]).toMatchObject({ text: 'Nota conservada', invalidated: true, capture: null });
});

it('F6-01: un cierre recibido antes de la apertura impide restaurar esa instancia', async () => {
  const { applyPreviewSummary } = await import('../components/livepreview/previewEvents');
  const current = { space: 'p', instance: 'B', instanceEpoch: 2, generation: 1, document: 1 };
  applyPreviewSummary({ ...current, alive: false, summaryRevision: 2 });
  applyPreviewSummary({ ...current, alive: true, summaryRevision: 1 });
  expect(useLivePreview.getState().live.p).toBeUndefined();
  applyPreviewSummary({ ...current, instance: 'C', instanceEpoch: 3, alive: true, summaryRevision: 1 });
  useLivePreview.getState().setOpen('p', true);
  applyPreviewSummary({ ...current, alive: false, summaryRevision: 3 });
  expect(useLivePreview.getState().live.p.instance).toBe('C');
  expect(useLivePreview.getState().open.p).toBe(true);
});
