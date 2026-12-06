import { mergeGitObservations } from '../components/panel/RightPanel';
import { afterEach, describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseFragment, type DefaultTreeAdapterTypes } from 'parse5';
import { Markdown } from '../components/chat/Markdown';
import { WorkspaceGit } from '../components/panel/WorkspaceViews';
import { normalizeTelemetryStatus, telemetryStateLabel } from './telemetry';
import { claudeWindows, summarize, quotaReadingLabel } from './quota';
import { editRolePreference, hasReviewer, resolveRole, roleFallback, switchRoleProvider, type DuoRun } from './duo';
import { setLocale } from '../i18n';
import { trBackend } from '../i18n/backend';
import type { Settings } from './types';

// Texto visible del marcado, obtenido del árbol DOM de parse5 (sin expresiones regulares sobre HTML).
const textOf = (markup: string) => {
  const walk = (nodes: DefaultTreeAdapterTypes.ChildNode[]): string => nodes.map((node) =>
    node.nodeName === '#text' ? (node as DefaultTreeAdapterTypes.TextNode).value
      : node.nodeName === 'br' ? '\n'
        : 'childNodes' in node ? walk(node.childNodes) : '').join('');
  return walk(parseFragment(markup).childNodes);
};

afterEach(() => setLocale('es'));
describe('Fase 5 · contratos de presentación', () => {
  it.each(['[normal](docs/a.ts#L12)', '[`a.ts`](docs/a.ts#L12)', '[`a.ts`](https://example.test)', '`docs/a.ts:12`'])('DX-11: un solo control por referencia %s', (text) => {
    const markup = renderToStaticMarkup(<Markdown text={text} />);
    expect((markup.match(/<(?:button|a)\b/g) ?? [])).toHaveLength(1);
    if (text.includes('`')) expect(markup).toContain('<code>');
    if (text.includes('docs/a.ts#')) expect(markup).toContain('data-tip="docs/a.ts"');
  });
  it.each(['es', 'en'] as const)('DX-13: cuatro causas reales compartidas en %s', (locale) => {
    setLocale(locale);
    const now = 2_000_000;
    const windows = claudeWindows({ accountId: null, accountLabel: null, receivedAt: now, windows: {
      five_hour: { usedPercent: 20, receivedAt: now - 11 * 60_000, resetsAt: (now + 3600_000) / 1000 },
      seven_day: { usedPercent: 30, receivedAt: now, resetsAt: now / 1000 },
    } });
    const status = summarize(windows, { now });
    expect(status.reasons).toEqual({ five_hour: 'aged', seven_day: 'reset' });
    expect(quotaReadingLabel(status,'five_hour')).toBe(locale === 'es' ? 'Lectura desactualizada' : 'Outdated reading');
    expect(quotaReadingLabel(status,'seven_day')).toBe(locale === 'es' ? 'Fecha de renovación alcanzada' : 'Reset date reached');
    const aged = quotaReadingLabel(summarize(windows.slice(0, 1), { now }));
    expect(aged).toBe(locale === 'es' ? 'Lectura desactualizada' : 'Outdated reading');
    expect(quotaReadingLabel(summarize(windows, { now, error: true }))).toBe(locale === 'es' ? 'Consulta fallida' : 'Query failed');
    expect(quotaReadingLabel(summarize([], { now }))).toBe(locale === 'es' ? 'Datos no disponibles' : 'Data unavailable');
    expect(status.windows).toEqual(windows);
  });
  it('DX-15: carga, nulo, error, pendiente, rechazo, aceptación y ramas híbridas', () => {
    expect(telemetryStateLabel(null)).toBe('Cargando…');
    expect(normalizeTelemetryStatus(null)).toBeNull();
    expect(telemetryStateLabel(normalizeTelemetryStatus({ available: false, decision: 'unavailable' }))).toBe('No disponible');
    for (const [decision, label] of [['pending', 'Decisión pendiente'], ['disabled', 'Desactivadas'], ['enabled', 'Activadas']]) {
      const state = normalizeTelemetryStatus({ available: true, decision })!;
      expect(telemetryStateLabel(state)).toBe(label);
      expect(telemetryStateLabel(state, 'consent')).toBe(label);
    }
    const hybrid = normalizeTelemetryStatus({ available: true, decision: 'disabled', mode: 'hybrid', automatic: 'active' })!;
    expect(telemetryStateLabel(hybrid)).toBe('Automáticas: Activadas · Opcionales: Desactivadas');
    expect(telemetryStateLabel(hybrid, 'consent')).toBe('Desactivadas');
    expect(telemetryStateLabel(hybrid, 'automatic')).toBe('Activadas');
  });
  it('DX-16: A/AM/D/MM, ignorados ausentes, transición 4/996 → 5/995, rutas únicas', () => {
    const tracked = ['A', 'AM', 'D', 'MM'].map((xy, i) => ({ path: `tracked${i}`, index: xy[0], worktree: xy[1] ?? '.' }));
    const entries = [...tracked, ...Array.from({ length: 996 }, (_, i) => ({ path: `new${i}`, index: '.', worktree: '?' }))];
    const render = (limited = false) => textOf(renderToStaticMarkup(<WorkspaceGit projectId="p" result={{ data: { repository: true, branch: 'qa', entries, limited, initial: false }, pending: false }} refresh={() => {}} />));
    // 1.0.18: el recuento principal es de rutas seguidas; lo sin seguimiento va aparte, nunca sumado.
    expect(render()).toContain('Cambios en Git4');
    expect(render()).toContain('Sin seguimiento996');
    entries[4] = { path: 'new0', index: 'A', worktree: '.' };
    expect(render()).toContain('Cambios en Git5');
    expect(render()).toContain('Sin seguimiento995');
    expect(render()).not.toContain('1000');
    expect(render(true)).toContain('Cambios en GitAl menos 5');
    expect(render()).not.toContain('ignored');
  });
});

describe('Fase 5 · Duo', () => {
  it.each(['architect', 'builder', 'reviewer'] as const)('DX-03: ambos proveedores y alternativas persisten por rol %s', (role) => {
    let settings: Settings = { [`duo.${role}`]: { agent: 'claude', model: 'haiku', effort: 'medium' }, 'duo.fallback': { [role]: { model: 'opus', effort: 'high' } }, 'duo.maxCycles': 2 };
    settings[`duo.${role}`] = switchRoleProvider(role, settings);
    expect(roleFallback(role, settings)).toBeNull();
    settings[`duo.${role}`] = editRolePreference(role, settings, { model: 'gpt-6-luna', effort: 'high', fallback: { model: 'gpt-6-sol', effort: 'low' } });
    settings = JSON.parse(JSON.stringify(settings)); // reinicio: solo datos durables
    settings[`duo.${role}`] = switchRoleProvider(role, settings);
    expect(settings[`duo.${role}`]).toMatchObject({ agent: 'claude', model: 'haiku', effort: 'medium' });
    expect(roleFallback(role, settings)).toEqual({ model: 'opus', effort: 'high' });
    settings[`duo.${role}`] = switchRoleProvider(role, settings);
    expect(settings[`duo.${role}`]).toMatchObject({ agent: 'codex', model: 'gpt-6-luna', effort: 'high' });
    expect(roleFallback(role, settings)).toEqual({ model: 'gpt-6-sol', effort: 'low' });
    expect(settings['duo.maxCycles']).toBe(2);
  });
  it('DX-03: esfuerzo obsoleto no se sustituye en silencio', () => {
    expect(resolveRole('builder', [{ id: 'm', efforts: ['low'] } as never], { 'duo.builder': { agent: 'codex', model: 'm', effort: 'high' } }).status).toBe('unavailable');
  });
  it('DX-17: Rápido nunca ofrece revisión; vacío o agente inválido tampoco', () => {
    const run = (modality: string, model = 'haiku', agent = 'claude') => ({ modality, config: { reviewer: { model, agent } } }) as DuoRun;
    expect(hasReviewer(run('quick'))).toBe(false);
    expect(hasReviewer(run('verified', ''))).toBe(false);
    expect(hasReviewer(run('verified', 'm', 'invalid'))).toBe(false);
    expect(hasReviewer(run('verified'))).toBe(true);
    setLocale('en');
    expect(trBackend('La modalidad Rápido no dispone de revisión.')).toBe('Quick mode does not include review.');
    expect(trBackend('No hay un plan validado para revisar.')).toBe('There is no validated plan to review.');
  });
});

it('F6-07: una imagen dentro de un enlace deja un único control exterior', () => {
  const render = (text: string) => renderToStaticMarkup(<Markdown basePath="docs/readme.md" text={text} />);
  const local = render('[![Miniatura](./a.png)](../other.md#L7)');
  expect(local.match(/<button\b/g)).toHaveLength(1);
  expect(local).toContain('<span>Miniatura</span>');
  const web = render('[![Miniatura](./a.png)](https://example.test)');
  expect(web).toContain('<a href="https://example.test"><span>Miniatura</span></a>');
  expect(web).not.toContain('<button');
  expect(render('![Miniatura](./a.png)')).toContain('<button');
  expect(render('![Reservada](../../outside.png)')).not.toContain('<button');
  expect(render('[`Código`](../other.md#L7)').match(/<button\b/g)).toHaveLength(1);
});

it('F6-06: una observación A. posterior gana a .? y el solapamiento pide reconciliación', () => {
  const snapshot = (started: number, finished: number, index: string, worktree: string) => ({
    started, finished, status: { repository: true, branch: 'test', initial: false, limited: false, entries: [{ path: 'note.txt', index, worktree }] },
  });
  const untracked = snapshot(1, 2, '.', '?');
  const staged = snapshot(3, 4, 'A', '.');
  expect(mergeGitObservations(staged, untracked).data?.entries).toEqual(staged.status.entries);
  expect(mergeGitObservations(snapshot(1, 2, 'A', '.'), snapshot(3, 4, '.', '?')).data?.entries).toEqual(untracked.status.entries);
  for (const [trackedEnd, newEnd] of [[4, 3], [3, 4]]) {
    const merged = mergeGitObservations(snapshot(2, trackedEnd, 'A', '.'), snapshot(1, newEnd, '.', '?'));
    expect(merged.conflicts).toEqual(['note.txt']);
    expect(merged.data?.entries).toEqual([]);
  }
});
