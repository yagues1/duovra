import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { formatSemver, isNewerSemver, parseSemver } from './cliUpdates';
import { buildCliDiagnosticRows, CliDiagnosticsView } from '../components/chat/CliDiagnostics';
import { api } from './ipc';
import { useStore } from '../state/store';
import type { AgentDetection, CliUpdateInfo } from './types';

const originalStore = useStore.getState();

afterEach(() => {
  useStore.setState(originalStore, true);
  vi.restoreAllMocks();
});

describe('1.0.32 · extracción y comparación semver de CLIs (claude, codex, agy)', () => {
  it('extrae X.Y.Z de formatos reales de claude, codex y agy y compara correctamente', () => {
    expect(parseSemver('2.1.337 (Claude Code)')).toEqual({ major: 2, minor: 1, patch: 337 });
    expect(parseSemver('codex-cli 0.173.0')).toEqual({ major: 0, minor: 173, patch: 0 });
    expect(parseSemver('rust-v0.174.0')).toEqual({ major: 0, minor: 174, patch: 0 });
    expect(parseSemver('v1.5.30')).toEqual({ major: 1, minor: 5, patch: 30 });
    expect(parseSemver('1.5.30')).toEqual({ major: 1, minor: 5, patch: 30 });
    expect(parseSemver('sin-version')).toBeNull();

    expect(formatSemver('2.1.337 (Claude Code)')).toBe('2.1.337');
    expect(formatSemver('codex-cli 0.173.0')).toBe('0.173.0');
    expect(formatSemver('v1.5.31')).toBe('1.5.31');

    expect(isNewerSemver('2.1.337 (Claude Code)', '2.1.338')).toBe(true);
    expect(isNewerSemver('2.1.337 (Claude Code)', '2.1.337')).toBe(false);
    expect(isNewerSemver('codex-cli 0.173.0', 'rust-v0.174.0')).toBe(true);
    expect(isNewerSemver('codex-cli 0.174.0', '0.173.9')).toBe(false);
    expect(isNewerSemver('1.5.30', 'v1.5.31')).toBe(true);
    expect(isNewerSemver('1.5.30', '2.0.0')).toBe(true);
    expect(isNewerSemver('1.5.30', null)).toBe(false);
  });
});

describe('1.0.32 · CliDiagnostics UI (actualización disponible, en curso, error y Actualizar todo)', () => {
  const detectedAll: AgentDetection[] = [
    { agent: 'claude', installed: true, path: 'C:/Users/x/.local/bin/claude.exe', version: '2.1.337 (Claude Code)', working: true },
    { agent: 'codex', installed: true, path: 'C:/Users/x/AppData/Roaming/npm/codex.cmd', version: 'codex-cli 0.173.0', working: true },
    { agent: 'google', installed: true, path: 'C:/Users/x/AppData/Local/agy/bin/agy.exe', version: '1.5.30', working: true },
  ];

  it('muestra estado limpio cuando están actualizados y muestra versión + Actualizar / Actualizar todo cuando hay novedades', () => {
    const upToDate: Partial<Record<'claude' | 'codex' | 'google', CliUpdateInfo>> = {
      claude: { agent: 'claude', installedVersion: '2.1.337', latestVersion: '2.1.337', updateAvailable: false, installSource: 'native', manualCommand: 'claude update' },
      codex: { agent: 'codex', installedVersion: '0.173.0', latestVersion: '0.173.0', updateAvailable: false, installSource: 'npm', manualCommand: 'npm install -g @openai/codex@latest' },
      google: { agent: 'google', installedVersion: '1.5.30', latestVersion: '1.5.30', updateAvailable: false, installSource: 'native', manualCommand: 'agy update' },
    };
    const htmlUpToDate = renderToStaticMarkup(
      <CliDiagnosticsView detection={detectedAll} cliUpdates={upToDate} />,
    );
    expect(htmlUpToDate).toContain('Instalado · 2.1.337 (Claude Code)');
    expect(htmlUpToDate).not.toContain('Actualizar todo');
    expect(htmlUpToDate).not.toContain('cli-diag-update"');

    // Dos CLIs desactualizadas → muestra flecha X.Y.Z → A.B.C, botón Actualizar y botón Actualizar todo.
    const outdated: Partial<Record<'claude' | 'codex' | 'google', CliUpdateInfo>> = {
      claude: { agent: 'claude', installedVersion: '2.1.337', latestVersion: '2.1.338', updateAvailable: true, installSource: 'native', manualCommand: 'claude update' },
      codex: { agent: 'codex', installedVersion: '0.173.0', latestVersion: '0.174.0', updateAvailable: true, installSource: 'npm', manualCommand: 'npm install -g @openai/codex@latest' },
      google: { agent: 'google', installedVersion: '1.5.30', latestVersion: '1.5.30', updateAvailable: false, installSource: 'native', manualCommand: 'agy update' },
    };
    const rows = buildCliDiagnosticRows(detectedAll, outdated, {}, {});
    expect(rows[0]).toMatchObject({ updateAvailable: true, cleanVersion: '2.1.337', latestVersion: '2.1.338' });
    expect(rows[1]).toMatchObject({ updateAvailable: true, cleanVersion: '0.173.0', latestVersion: '0.174.0' });
    expect(rows[2]).toMatchObject({ updateAvailable: false, cleanVersion: '1.5.30', latestVersion: '1.5.30' });

    const htmlOutdated = renderToStaticMarkup(
      <CliDiagnosticsView detection={detectedAll} cliUpdates={outdated} />,
    );
    expect(htmlOutdated).toContain('2.1.337 → 2.1.338');
    expect(htmlOutdated).toContain('0.173.0 → 0.174.0');
    expect(htmlOutdated).toContain('Actualizar todo');
    expect(htmlOutdated).toContain('Actualizar Claude Code a 2.1.338');
    expect(htmlOutdated).toContain('Actualizar Codex a 0.174.0');
  });

  it('muestra estado Actualizando… en la fila en curso y aviso compacto con comando manual al fallar', () => {
    const outdated: Partial<Record<'claude' | 'codex' | 'google', CliUpdateInfo>> = {
      claude: { agent: 'claude', installedVersion: '2.1.337', latestVersion: '2.1.338', updateAvailable: true, installSource: 'native', manualCommand: 'claude update' },
      codex: { agent: 'codex', installedVersion: '0.173.0', latestVersion: '0.174.0', updateAvailable: true, installSource: 'npm', manualCommand: 'npm install -g @openai/codex@latest' },
    };

    const html = renderToStaticMarkup(
      <CliDiagnosticsView
        detection={detectedAll}
        cliUpdates={outdated}
        cliUpdating={{ claude: true }}
        cliUpdateErrors={{
          codex: {
            message: 'Permiso denegado al actualizar. Ejecuta el comando manualmente en tu terminal.',
            manualCommand: 'npm install -g @openai/codex@latest',
          },
        }}
      />,
    );
    expect(html).toContain('Actualizando…');
    expect(html).toContain('Permiso denegado al actualizar.');
    expect(html).toContain('Copiar comando');
    expect(html).toContain('npm install -g @openai/codex@latest');
    // Con una sola fila pendiente fuera de actualización, no aparece «Actualizar todo».
    expect(html).not.toContain('Actualizar todo');
  });

  it('impide actualizar una CLI si hay una ejecución activa de ese agente y actualiza versión al completar', async () => {
    const updateSpy = vi.spyOn(api, 'updateCli');
    useStore.setState({
      detection: detectedAll,
      runs: {
        c1: {
          runId: 'r1',
          conversationId: 'c1',
          messageId: 'm1',
          agent: 'claude',
          model: 'claude-haiku-5-5',
          items: [],
          usage: null,
          approvals: [],
          ready: true,
          startedAt: 1,
        },
      },
      cliUpdates: {
        claude: { agent: 'claude', installedVersion: '2.1.337', latestVersion: '2.1.338', updateAvailable: true, installSource: 'native', manualCommand: 'claude update' },
      },
      cliUpdating: {},
      cliUpdateErrors: {},
    });

    const blocked = await useStore.getState().updateCli('claude');
    expect(blocked).toBeNull();
    expect(updateSpy).not.toHaveBeenCalled();
    expect(useStore.getState().cliUpdateErrors.claude?.message).toContain('ejecución activa');

    // Al quedar libre, actualiza y sincroniza versión verificada.
    useStore.setState({ runs: {}, cliUpdateErrors: {} });
    vi.spyOn(api, 'detectAgents').mockResolvedValue([
      { ...detectedAll[0], version: '2.1.338' },
      detectedAll[1],
      detectedAll[2],
    ]);
    vi.spyOn(api, 'checkCliUpdates').mockResolvedValue([
      { agent: 'claude', installedVersion: '2.1.338', latestVersion: '2.1.338', updateAvailable: false, installSource: 'native', manualCommand: 'claude update' },
    ]);
    vi.spyOn(api, 'agentModels').mockResolvedValue({ models: [] } as never);
    updateSpy.mockResolvedValue({
      ok: true,
      agent: 'claude',
      previousVersion: '2.1.337',
      version: '2.1.338',
      latestVersion: '2.1.338',
      updateAvailable: false,
      installSource: 'native',
      manualCommand: 'claude update',
      error: null,
      blockedByActiveRun: false,
    });

    const result = await useStore.getState().updateCli('claude');
    expect(result?.ok).toBe(true);
    expect(useStore.getState().cliUpdates.claude?.updateAvailable).toBe(false);
    expect(useStore.getState().detection?.find((d) => d.agent === 'claude')?.version).toBe('2.1.338');
    expect(useStore.getState().cliUpdateErrors.claude).toBeUndefined();
  });
});
