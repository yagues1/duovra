import { describe, expect, it } from 'vitest';
import { cleanAgyPath, extractAgyFileChanges, extractAgyToolPath, isFileMutationItem, shouldRefreshWorktreeDiffs } from './agyDiff';
import { resolveTurnChanges } from './changes';
import { buildHandoffSummary, handoffTargets } from './handoff';
import { globalPermissions, permissionSummary, permissionsFor, riskOf } from './permissions';
import { extractClipboardImages, recallPromptStep, sentPromptsOf } from './promptHistory';
import { moveTargetBefore, queuePreviewLine, recallDraft } from './queueShortcuts';
import { buildCliDiagnosticRows } from '../components/chat/CliDiagnostics';
import { primaryAction } from '../components/composer/primaryAction';
import type { AgentDetection, Message, QueueEntry, TimelineItem } from './types';

describe('1.0.31 · parser y refresco de diffs de Google Antigravity (agy)', () => {
  it('mapea nombres y campos nativos de write_file, edit_file (Edits y Target/Replacement) y delete_file', () => {
    expect(cleanAgyPath('file:///C:/repo/src/App.tsx')).toBe('C:/repo/src/App.tsx');
    expect(cleanAgyPath('file:///home/dev/app.ts')).toBe('/home/dev/app.ts');
    expect(extractAgyToolPath({ Path: 'file:///C:/repo/a.ts' })).toBe('C:/repo/a.ts');

    const writeItem: TimelineItem = {
      id: 'g-1',
      kind: 'tool',
      status: 'completed',
      tool: 'Write',
      providerTool: 'write_file',
      input: { Path: 'C:/repo/src/newFile.ts', Content: 'export const x = 1;\n', Overwrite: false },
    };
    expect(extractAgyFileChanges(writeItem)).toEqual([
      { path: 'C:/repo/src/newFile.ts', kind: 'add', newText: 'export const x = 1;\n' },
    ]);

    const editSingle: TimelineItem = {
      id: 'g-2',
      kind: 'tool',
      status: 'completed',
      tool: 'Edit',
      providerTool: 'edit_file',
      input: { Path: 'C:/repo/src/App.tsx', Target: 'oldLine', Replacement: 'newLine' },
    };
    expect(extractAgyFileChanges(editSingle)).toEqual([
      { path: 'C:/repo/src/App.tsx', kind: 'update', oldText: 'oldLine', newText: 'newLine' },
    ]);

    const editMulti: TimelineItem = {
      id: 'g-3',
      kind: 'tool',
      status: 'completed',
      tool: 'Edit',
      providerTool: 'edit_file',
      input: {
        Path: 'C:/repo/src/App.tsx',
        Edits: [
          { Target: 'a', Replacement: 'b' },
          { Target: 'c', Replacement: 'd' },
        ],
      },
    };
    expect(extractAgyFileChanges(editMulti)).toEqual([
      { path: 'C:/repo/src/App.tsx', kind: 'update', oldText: 'a', newText: 'b' },
      { path: 'C:/repo/src/App.tsx', kind: 'update', oldText: 'c', newText: 'd' },
    ]);

    const deleteItem: TimelineItem = {
      id: 'g-4',
      kind: 'tool',
      status: 'completed',
      tool: 'Edit',
      providerTool: 'delete_file',
      input: { Path: 'C:/repo/src/obsolete.ts' },
    };
    expect(extractAgyFileChanges(deleteItem)).toEqual([
      { path: 'C:/repo/src/obsolete.ts', kind: 'delete' },
    ]);
  });

  it('resolveTurnChanges integra cambios de herramientas agy y diff de worktree con archivos modificados y untracked', () => {
    const items: TimelineItem[] = [
      {
        id: 'g-1',
        kind: 'tool',
        status: 'completed',
        tool: 'Edit',
        providerTool: 'edit_file',
        input: { Path: 'C:/repo/src/app.ts', Target: 'v1', Replacement: 'v2' },
      },
      {
        id: 'turn-diff',
        kind: 'diff',
        status: 'completed',
        diff: [
          'diff --git a/src/app.ts b/src/app.ts',
          '--- a/src/app.ts',
          '+++ b/src/app.ts',
          '@@ -1 +1 @@',
          '-v1',
          '+v2',
          'diff --git a/src/created.ts b/src/created.ts',
          'new file mode 100644',
          '--- /dev/null',
          '+++ b/src/created.ts',
          '@@ -0,0 +1,2 @@',
          '+export const ok = true;',
          '+export const v = 31;',
          '',
        ].join('\n'),
      },
    ];
    const resolved = resolveTurnChanges(items, 'C:/repo');
    expect(resolved.changes.map((c) => c.path)).toEqual(['C:/repo/src/app.ts', 'src/created.ts']);
    expect(resolved.total.stats).toEqual({ added: 3, removed: 1 });
  });

  it('dispara refresco de diffs al terminar turno y al completar escrituras/ediciones/comandos, no en lecturas ni deltas', () => {
    expect(shouldRefreshWorktreeDiffs({ type: 'finished' })).toBe(true);
    expect(shouldRefreshWorktreeDiffs({
      type: 'item',
      item: { id: '1', kind: 'file_change', status: 'completed', changes: [{ path: 'a.ts', kind: 'update' }] },
    })).toBe(true);
    expect(shouldRefreshWorktreeDiffs({
      type: 'item',
      item: { id: '2', kind: 'tool', status: 'completed', tool: 'Write', providerTool: 'write_file' },
    })).toBe(true);
    expect(shouldRefreshWorktreeDiffs({
      type: 'item',
      item: { id: '3', kind: 'command', status: 'completed', command: 'touch new.txt' },
    })).toBe(true);
    expect(shouldRefreshWorktreeDiffs({
      type: 'item',
      item: { id: '4', kind: 'file_change', status: 'running' },
    })).toBe(false);
    expect(shouldRefreshWorktreeDiffs({
      type: 'item',
      item: { id: '5', kind: 'tool', status: 'completed', tool: 'Read', providerTool: 'view_file' },
    })).toBe(false);
    expect(isFileMutationItem({ id: '6', kind: 'diff', status: 'completed', diff: '@@' })).toBe(true);
    expect(shouldRefreshWorktreeDiffs({ type: 'delta' })).toBe(false);
  });
});

describe('1.0.31 · redirección (steer), cola editable y atajos del compositor', () => {
  const makeEntry = (id: string, state: QueueEntry['state'], text: string): QueueEntry => ({
    id,
    projectId: 'p1',
    position: 0,
    state,
    detail: null,
    messageId: null,
    createdAt: 0,
    input: {
      request: { conversationId: 'c1', agent: 'google', model: 'gemini-4-neon', effort: null, text, attachments: [] },
      target: { accountId: null, label: 'CLI' },
      attachments: [],
      captureError: null,
      effectiveEffort: null,
    },
  });

  it('elige Redirigir (steer) cuando hay ejecución activa y texto en el compositor', () => {
    expect(primaryAction({ running: true, queuePending: false, hasDraft: true, canSend: true, stopping: false }))
      .toEqual({ action: 'steer', disabled: false });
    expect(primaryAction({ running: true, queuePending: true, hasDraft: true, canSend: true, stopping: false }))
      .toEqual({ action: 'steer', disabled: false });
    expect(primaryAction({ running: true, queuePending: false, hasDraft: true, canSend: true, stopping: true }))
      .toEqual({ action: 'steer', disabled: true });
  });

  it('calcula vista previa en una línea, reordenación y devolución al compositor', () => {
    const entries = [
      makeEntry('a', 'pending', '\n  Primera línea útil\nsegunda línea'),
      makeEntry('b', 'pending', '   '),
      makeEntry('c', 'pending', 'Tercero'),
      makeEntry('d', 'blocked', 'Bloqueado'),
    ];
    expect(queuePreviewLine(entries[0])).toBe('Primera línea útil');
    expect(queuePreviewLine(entries[1], 'Adjuntos')).toBe('Adjuntos');

    expect(moveTargetBefore(entries, 0, -1)).toBeUndefined();
    expect(moveTargetBefore(entries, 1, -1)).toBe('a');
    expect(moveTargetBefore(entries, 0, 1)).toBe('c');
    expect(moveTargetBefore(entries, 1, 1)).toBe('d');
    expect(moveTargetBefore(entries, 2, 1)).toBeUndefined();
    expect(recallDraft('Desde la cola', 'borrador actual')).toBe('Desde la cola\n\nborrador actual');
  });

  it('extrae imágenes pegadas desde items y files sin duplicar', () => {
    const png = new File(['abc'], 'captura.png', { type: 'image/png', lastModified: 10 });
    const txt = new File(['hi'], 'nota.txt', { type: 'text/plain', lastModified: 11 });
    const data = {
      files: [png, txt] as unknown as FileList,
      items: [
        { kind: 'file', type: 'image/png', getAsFile: () => png },
        { kind: 'string', type: 'text/plain', getAsFile: () => null },
      ] as unknown as DataTransferItemList,
    };
    const extracted = extractClipboardImages(data);
    expect(extracted).toHaveLength(1);
    expect(extracted[0].name).toBe('captura.png');
  });

  it('recupera el último prompt enviado con ArrowUp cuando el campo está vacío y navega con ArrowDown', () => {
    const messages = [
      { role: 'user' as const, content: 'Primer prompt' },
      { role: 'assistant' as const, content: 'Respuesta' },
      { role: 'user' as const, content: 'Segundo prompt' },
    ];
    const prompts = sentPromptsOf(messages);
    expect(prompts).toEqual(['Primer prompt', 'Segundo prompt']);

    const up1 = recallPromptStep(prompts, null, 'up');
    expect(up1).toEqual({ index: 1, text: 'Segundo prompt' });
    const up2 = recallPromptStep(prompts, up1!.index, 'up');
    expect(up2).toEqual({ index: 0, text: 'Primer prompt' });
    const down1 = recallPromptStep(prompts, up2!.index, 'down');
    expect(down1).toEqual({ index: 1, text: 'Segundo prompt' });
    const down2 = recallPromptStep(prompts, down1!.index, 'down');
    expect(down2).toEqual({ index: null, text: '' });
  });
});

describe('1.0.31 · relevo (handoff), permisos nativos (v1.0.30) y diagnóstico CLI', () => {
  it('genera contexto estructurado de handoff con objetivo, archivos modificados y pendientes', () => {
    expect(handoffTargets('google')).toEqual(['claude', 'codex']);
    expect(handoffTargets('claude')).toEqual(['codex', 'google']);

    const messages: Message[] = [
      {
        id: 'm1', conversationId: 'c1', seq: 1, role: 'user', agent: 'google', model: 'gemini-4-neon', effort: null,
        content: 'Corrige los diffs de Antigravity y añade tests', items: null, status: 'done', error: null,
        usage: null, contextNote: null, attachments: null, createdAt: 1, completedAt: 1,
      },
      {
        id: 'm2', conversationId: 'c1', seq: 2, role: 'assistant', agent: 'google', model: 'gemini-4-neon', effort: null,
        content: 'Ya corregí el mapeo de herramientas y falta rematar los tests.',
        items: [
          {
            id: 'fc-1', kind: 'file_change', status: 'completed',
            changes: [{ path: 'C:/repo/src-tauri/src/agents/google.rs', kind: 'update', oldText: 'a', newText: 'b' }],
          },
          {
            id: 'plan-1', kind: 'plan', status: 'completed',
            tasks: [
              { content: 'Actualizar parser de google.rs', status: 'completed' },
              { content: 'Añadir tests unitarios en Vitest', status: 'in_progress' },
            ],
          } as unknown as TimelineItem,
        ],
        status: 'interrupted', error: null, usage: null, contextNote: null, attachments: null, createdAt: 2, completedAt: 3,
      },
    ];

    const summary = buildHandoffSummary({
      fromAgent: 'google',
      toAgent: 'claude',
      title: 'Actualización 1.0.31',
      messages,
      gitEntries: [
        { path: 'src/lib/agyDiff.ts', index: '.', worktree: '?' },
        { path: 'src-tauri/src/agents/google.rs', index: '.', worktree: 'M' },
      ],
      worktreeLabel: 'feat/1.0.31',
      branch: 'feat/1.0.31',
      root: 'C:/repo',
    });

    expect(summary.objective).toContain('Corrige los diffs de Antigravity');
    expect(summary.modifiedFiles).toEqual(['src-tauri/src/agents/google.rs', 'src/lib/agyDiff.ts']);
    expect(summary.pendingItems.some((p) => p.includes('Añadir tests unitarios'))).toBe(true);
    expect(summary.pendingItems.some((p) => p.includes('interrumpió'))).toBe(true);
    expect(summary.prompt).toContain('## Objetivo');
    expect(summary.prompt).toContain('## Archivos modificados');
    expect(summary.prompt).toContain('## Pendientes');
    expect(summary.prompt).toContain('feat/1.0.31');
  });

  it('mantiene los permisos nativos por proveedor del estado v1.0.30 sin presets sintéticos', () => {
    expect(globalPermissions('claude', {})).toEqual({ mode: 'manual' });
    expect(globalPermissions('codex', {})).toEqual({ sandbox: 'workspace-write', approval: 'on-request' });
    expect(globalPermissions('google', {})).toEqual({ mode: 'acceptEdits' });

    expect(permissionSummary('claude', { mode: 'manual' })).toBe('Manual');
    expect(permissionSummary('claude', { mode: 'bypassPermissions' })).toBe('Omitir permisos');
    expect(permissionSummary('codex', { sandbox: 'workspace-write', approval: 'on-request' }))
      .toBe('Escritura en el proyecto · Cuando lo pida');
    expect(permissionSummary('google', { mode: 'acceptEdits' })).toBe('Aceptar ediciones');

    expect(riskOf('claude', { mode: 'bypassPermissions' })).toBe('danger');
    expect(riskOf('google', { mode: 'auto' })).toBe('danger');
    expect(riskOf('codex', { sandbox: 'read-only', approval: 'untrusted' })).toBe('safe');
    // Un valor heredado no perteneciente a GOOGLE_MODES vuelve al perfil global predeterminado.
    expect(permissionsFor({ permissionPrefs: { google: { mode: 'ask' } } } as never, 'google', {}))
      .toEqual({ mode: 'acceptEdits' });
  });

  it('muestra el diagnóstico de las 3 CLIs sin bloquear si solo una está instalada', () => {
    const checking = buildCliDiagnosticRows(null);
    expect(checking.map((r) => [r.binary, r.status])).toEqual([
      ['claude', 'checking'],
      ['codex', 'checking'],
      ['agy', 'checking'],
    ]);

    const detected: AgentDetection[] = [
      { agent: 'claude', installed: true, path: 'C:/bin/claude.exe', version: '2.1.325', working: true },
      { agent: 'codex', installed: false, path: null, version: null, working: false },
      { agent: 'google', installed: false, path: null, version: null, working: false },
    ];
    const rows = buildCliDiagnosticRows(detected);
    expect(rows[0]).toMatchObject({ agent: 'claude', binary: 'claude', status: 'installed', version: '2.1.325' });
    expect(rows[1]).toMatchObject({ agent: 'codex', binary: 'codex', status: 'missing' });
    expect(rows[2]).toMatchObject({ agent: 'google', binary: 'agy', status: 'missing' });
    expect(rows[2].guide).toContain('agy');
  });
});
