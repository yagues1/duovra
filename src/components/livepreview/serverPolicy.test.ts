import { describe, expect, it } from 'vitest';
import { projectOfSpace, serverLabel, serversToStop } from './serverPolicy';

const worktrees = [{ id: 'wt-a', projectId: 'p1' }, { id: 'wt-b', projectId: 'p2' }];

describe('parada automática de servidores de Live Preview', () => {
  it('el espacio de un worktree pertenece a su proyecto', () => {
    expect(projectOfSpace('wt-a', worktrees)).toBe('p1');
    expect(projectOfSpace('p3', worktrees)).toBe('p3');
  });

  it('al cambiar de proyecto solo se detienen los servidores de otros proyectos', () => {
    expect(serversToStop(['p1', 'wt-a', 'p2', 'wt-b'], 'p1', worktrees)).toEqual(['p2', 'wt-b']);
    expect(serversToStop(['p1'], null, worktrees)).toEqual(['p1']);
  });

  it('la barra muestra el puerto del servidor', () => {
    expect(serverLabel(['http://localhost:5173/'])).toBe(':5173');
    expect(serverLabel([])).not.toBe('');
  });
});
