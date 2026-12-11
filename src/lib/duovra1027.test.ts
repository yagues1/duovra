// Duovra 1.0.27: pegados largos como adjunto, atajos de la cola, snippets por proyecto con variables,
// puerto por espacio y limpieza de ramas fusionadas por squash/rebase (lógica de la interfaz).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { INLINE_PASTE_MS, isLongPaste, LONG_PASTE_BYTES, pasteTreatment, utf8Bytes } from './attachments';
import { composerShortcutLabel, matchesComposerShortcut } from './shortcuts';
import { setPlatform } from './platform';
import { lastQueued, oldestQueued, promoteProblem, recallDraft } from './queueShortcuts';
import {
  applySnippet, CURSOR_MARK, expandSnippet, filterSnippets, lastMentionedFile, parseSnippets, snippetProblem, snippetsFor, snippetVariables, type Snippet,
} from './snippets';
import { assignedPort, PORT_BASE, PORT_SPAN, serverCandidates } from '../components/livepreview/serverCandidates';
import { cleanupVerdict } from './worktreeCleanup';
import { parseIncludePatterns, validHookCommand, type RemovalCheck } from './worktrees';
import type { QueueEntry } from './types';

const key = (k: string, mods: Partial<{ ctrl: boolean; meta: boolean; shift: boolean; alt: boolean; code: string }> = {}) => ({
  key: k, code: mods.code ?? (k.length === 1 && /[a-z]/i.test(k) ? `Key${k.toUpperCase()}` : ''),
  ctrlKey: !!mods.ctrl, metaKey: !!mods.meta, shiftKey: !!mods.shift, altKey: !!mods.alt,
});

afterEach(() => setPlatform(null));

describe('pegado largo como adjunto de texto', () => {
  beforeEach(() => setPlatform('windows'));
  it('el umbral es 32 KiB en UTF-8, no en caracteres', () => {
    expect(LONG_PASTE_BYTES).toBe(32 * 1024);
    expect(isLongPaste('a'.repeat(LONG_PASTE_BYTES - 1))).toBe(false);
    expect(isLongPaste('a'.repeat(LONG_PASTE_BYTES))).toBe(true);
    // «ñ» ocupa 2 bytes: 16 384 caracteres ya son 32 KiB.
    expect(utf8Bytes('ñ'.repeat(16_384))).toBe(LONG_PASTE_BYTES);
    expect(isLongPaste('ñ'.repeat(16_384))).toBe(true);
    expect(isLongPaste('ñ'.repeat(16_383))).toBe(false);
  });

  it('≥ 32 KiB se adjunta; Mod+Shift+V justo antes lo pega en línea', () => {
    const big = 'línea de registro\n'.repeat(2000);
    const now = 10_000;
    expect(pasteTreatment(big, 0, now)).toBe('attach');
    expect(pasteTreatment('corto', 0, now)).toBe('text');
    expect(pasteTreatment(big, now - 50, now)).toBe('text');
    // Un Mod+Shift+V antiguo ya no cuenta.
    expect(pasteTreatment(big, now - INLINE_PASTE_MS - 1, now)).toBe('attach');
  });

  it('Mod+Shift+V: Ctrl+Shift+V en Windows y Linux, ⇧⌘V en macOS', () => {
    for (const platform of ['windows', 'linux'] as const) {
      setPlatform(platform);
      expect(matchesComposerShortcut(key('V', { ctrl: true, shift: true }), 'pasteInline')).toBe(true);
      expect(matchesComposerShortcut(key('v', { ctrl: true }), 'pasteInline')).toBe(false);
      expect(matchesComposerShortcut(key('V', { meta: true, shift: true }), 'pasteInline')).toBe(false);
      expect(composerShortcutLabel('pasteInline')).toBe('Ctrl+Shift+V');
    }
    setPlatform('macos');
    expect(matchesComposerShortcut(key('V', { meta: true, shift: true }), 'pasteInline')).toBe(true);
    expect(matchesComposerShortcut(key('V', { ctrl: true, shift: true }), 'pasteInline')).toBe(false);
    expect(composerShortcutLabel('pasteInline')).toBe('⇧⌘V');
  });
});

const entry = (id: string, state: QueueEntry['state'], text = id, agent: 'codex' | 'claude' = 'codex'): QueueEntry => ({
  id, projectId: 'p', position: 0, state, detail: null, messageId: null, createdAt: 0,
  input: { request: { text, agent, attachments: [`/tmp/${id}.txt`] } as unknown as QueueEntry['input']['request'], target: { accountId: null, label: '' }, attachments: [], captureError: null, effectiveEffort: null },
});

describe('atajos de la cola', () => {
  beforeEach(() => setPlatform('windows'));
  it('Alt+↑ y Mod+Shift+Enter en cada sistema', () => {
    expect(matchesComposerShortcut(key('ArrowUp', { alt: true }), 'queueRecall')).toBe(true);
    expect(matchesComposerShortcut(key('ArrowUp', {}), 'queueRecall')).toBe(false);
    expect(matchesComposerShortcut(key('ArrowUp', { alt: true, shift: true }), 'queueRecall')).toBe(false);
    expect(matchesComposerShortcut(key('Enter', { ctrl: true, shift: true }), 'queuePromote')).toBe(true);
    expect(matchesComposerShortcut(key('Enter', { ctrl: true }), 'queuePromote')).toBe(false);
    expect(matchesComposerShortcut(key('Enter', { shift: true }), 'queuePromote')).toBe(false);
    expect(composerShortcutLabel('queueRecall')).toBe('Alt+↑');
    expect(composerShortcutLabel('queuePromote')).toBe('Ctrl+Shift+Enter');
    setPlatform('macos');
    expect(matchesComposerShortcut(key('Enter', { meta: true, shift: true }), 'queuePromote')).toBe(true);
    expect(composerShortcutLabel('queueRecall')).toBe('⌥↑');
    expect(composerShortcutLabel('queuePromote')).toBe('⇧⌘Enter');
  });

  it('recupera el último pendiente y adelanta el más antiguo, nunca uno en ejecución o por revisar', () => {
    const entries = [entry('run', 'running'), entry('a', 'pending'), entry('rev', 'review'), entry('b', 'pending'), entry('blk', 'blocked')];
    expect(lastQueued(entries)?.id).toBe('b');
    expect(oldestQueued(entries)?.id).toBe('a');
    expect(lastQueued([entry('run', 'running')])).toBeUndefined();
    expect(oldestQueued(undefined)).toBeUndefined();
  });

  it('el texto recuperado va delante del borrador sin perder nada', () => {
    expect(recallDraft('encolado', '')).toBe('encolado');
    expect(recallDraft('encolado', '  ')).toBe('encolado');
    expect(recallDraft('encolado', 'lo que escribía')).toBe('encolado\n\nlo que escribía');
  });

  it('adelantar exige un turno de Codex que admita intervenir y un encargo para Codex', () => {
    expect(promoteProblem(undefined, 'run-1')).toEqual({ kind: 'empty' });
    expect(promoteProblem(entry('a', 'pending'), null)).toEqual({ kind: 'noSteer' });
    expect(promoteProblem(entry('a', 'pending', 'x', 'claude'), 'run-1')).toEqual({ kind: 'agent', agent: 'claude' });
    expect(promoteProblem(entry('a', 'pending'), 'run-1')).toBeNull();
  });
});

const sn = (trigger: string, body = 'Texto', projectId?: string): Snippet => ({ id: `${projectId ?? 'g'}-${trigger}`, trigger, description: '', body, ...(projectId ? { projectId } : {}) });

describe('snippets por proyecto', () => {
  it('conserva el ámbito y admite el mismo disparador en ámbitos distintos', () => {
    const parsed = parseSnippets([sn('pr'), sn('pr', 'Del proyecto', 'p1'), sn('pr', 'Duplicado', 'p1'), { ...sn('qa'), projectId: '' }]);
    expect(parsed.map((s) => [s.trigger, s.projectId ?? null])).toEqual([['pr', null], ['pr', 'p1'], ['qa', null]]);
  });

  it('en un proyecto se ven los globales y los suyos; el del proyecto gana', () => {
    const all = [sn('pr', 'Global'), sn('fix'), sn('pr', 'Proyecto 1', 'p1'), sn('solo2', 'x', 'p2')];
    expect(snippetsFor(all, 'p1').map((s) => s.body)).toEqual(['Texto', 'Proyecto 1']);
    expect(snippetsFor(all, 'p2').map((s) => s.trigger)).toEqual(['pr', 'fix', 'solo2']);
    expect(snippetsFor(all, null).map((s) => s.trigger)).toEqual(['pr', 'fix']);
  });

  it('filtra la lista de Ajustes por ámbito', () => {
    const all = [sn('pr'), sn('pr', 'x', 'p1'), sn('otro', 'x', 'p2')];
    expect(filterSnippets(all, 'all', 'p1')).toHaveLength(3);
    expect(filterSnippets(all, 'global', 'p1').map((s) => s.id)).toEqual(['g-pr']);
    expect(filterSnippets(all, 'project', 'p1').map((s) => s.id)).toEqual(['p1-pr']);
    expect(filterSnippets(all, 'project', null)).toEqual([]);
  });

  it('valida duplicados solo dentro del mismo ámbito', () => {
    const all = [sn('pr'), sn('qa', 'x', 'p1')];
    expect(snippetProblem({ trigger: 'pr', body: 'x', projectId: 'p1' }, all)).toBeNull();
    expect(snippetProblem({ trigger: 'qa', body: 'x' }, all)).toBeNull();
    expect(snippetProblem({ trigger: 'qa', body: 'x', projectId: 'p1' }, all)).toMatch(/\/qa/);
    expect(snippetProblem({ trigger: 'pr', body: 'x' }, all)).toMatch(/\/pr/);
  });
});

describe('variables dinámicas de los snippets', () => {
  const vars = { branch: 'feat/pagos', file: 'src/app.ts', selection: 'código elegido', clipboard: 'del portapapeles' };

  it('sustituye {branch}, {file}, {selection} y {clipboard} y mantiene $CURSOR', () => {
    const body = `Rama {branch} · {file}\n${CURSOR_MARK}\n> {selection}\n{clipboard}`;
    const out = expandSnippet(body, vars);
    expect(out.text).toBe('Rama feat/pagos · src/app.ts\n\n> código elegido\ndel portapapeles');
    expect(out.cursor).toBe('Rama feat/pagos · src/app.ts\n'.length);
    expect(snippetVariables(body).sort()).toEqual(['branch', 'clipboard', 'file', 'selection']);
    expect(snippetVariables('Sin variables {otra}')).toEqual([]);
  });

  it('sin valor queda vacío; un $CURSOR dentro de un valor es texto literal', () => {
    expect(expandSnippet('[{branch}]').text).toBe('[]');
    expect(expandSnippet('{clipboard}|fin', { clipboard: `a${CURSOR_MARK}b` })).toEqual({ text: `a${CURSOR_MARK}b|fin`, cursor: `a${CURSOR_MARK}b|fin`.length });
    expect(expandSnippet('{nada} {branch}', vars).text).toBe('{nada} feat/pagos');
  });

  it('expande en mitad del texto con las variables', () => {
    expect(applySnippet('Hola /rv y', 5, 8, `Revisa {file}${CURSOR_MARK}`, vars)).toEqual({ text: 'Hola Revisa src/app.ts y', caret: 5 + 'Revisa src/app.ts'.length });
  });

  it('{file} sin archivo abierto: el último @"ruta" mencionado', () => {
    expect(lastMentionedFile('mira @"src/a.ts" y @"docs/b c.md" ahora')).toBe('docs/b c.md');
    expect(lastMentionedFile('sin menciones ni correo@x.com')).toBeUndefined();
  });
});

describe('puerto por espacio en Live Preview', () => {
  it('mismos valores que assigned_port de Rust y dentro del intervalo', () => {
    expect([assignedPort(''), assignedPort('a'), assignedPort('proyecto-1'), assignedPort('wt-feat')]).toEqual([26_261, 22_220, 28_360, 25_349]);
    for (const space of ['x', 'proyecto', '0b9f6e2c-1111-4a7e-9a3c-000000000000', 'ñandú']) {
      const port = assignedPort(space);
      expect(port).toBeGreaterThanOrEqual(PORT_BASE);
      expect(port).toBeLessThan(PORT_BASE + PORT_SPAN);
    }
  });

  it('prueba primero el puerto asignado', () => {
    expect(serverCandidates(['http://localhost:5173'], ['http://127.0.0.1:3000'], 24_000))
      .toEqual(['http://localhost:24000', 'http://localhost:5173', 'http://127.0.0.1:3000']);
    expect(serverCandidates(['http://localhost:24000'], [], 24_000)).toEqual(['http://localhost:24000']);
    expect(serverCandidates([], [])).toEqual([]);
  });
});

describe('preparación y limpieza de worktrees', () => {
  it('patrones y comandos de la configuración del proyecto', () => {
    expect(parseIncludePatterns('.env*\n\n# comentario\n  config/*.local.json \r\n.env*')).toEqual(['.env*', 'config/*.local.json']);
    expect(validHookCommand('npm ci')).toBe(true);
    expect(validHookCommand('npm ci\nrm -rf /')).toBe(false);
    expect(validHookCommand('x'.repeat(401))).toBe(false);
  });

  it('una rama fusionada por squash o rebase se marca como fusionada', () => {
    const check: RemovalCheck = {
      exists: true, branch: 'feat/x', canRemoveDir: true, blockers: [], warnings: [], canDeleteBranch: true,
      branchNote: null, exclusiveCommits: 3, conversations: 0, integrated: 'squash', branchTip: 'abc',
    };
    expect(cleanupVerdict(check)).toMatchObject({ removable: true, merged: true, integrated: 'squash', deleteBranch: true });
    expect(cleanupVerdict({ ...check, integrated: null, canDeleteBranch: false })).toMatchObject({ merged: false, integrated: null, deleteBranch: false });
  });
});
