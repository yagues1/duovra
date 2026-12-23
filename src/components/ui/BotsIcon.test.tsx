import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BotsIcon } from './BotsIcon';

const SOURCES = import.meta.glob<string>(['../shell/Dock.tsx', '../bots/BotsView.tsx', '../settings/SettingsView.tsx', '../stats/CombinedStats.tsx'], { query: '?raw', import: 'default', eager: true });

describe('Icono de Bots', () => {
  const html = renderToStaticMarkup(<BotsIcon size={20} strokeWidth={1.6} />);

  it('comparte lienzo, trazo y remates con los iconos de lucide', () => {
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain('width="20"');
    expect(html).toContain('stroke="currentColor"');
    expect(html).toContain('stroke-width="1.6"');
    expect(html).toContain('stroke-linecap="round"');
    expect(html).toContain('aria-hidden="true"');
  });

  it('dibuja un bot delante y a su compañero detrás, con ojos macizos', () => {
    expect([...html.matchAll(/data-part="([\w-]+)"/g)].map((m) => m[1])).toEqual(['mate', 'mate-eye', 'lead', 'antenna', 'eyes']);
    expect(html).not.toMatch(/<circle|<ellipse/);
  });

  it('es el único icono de la sección en el Dock, los menús, Ajustes y Estadísticas', () => {
    expect(Object.keys(SOURCES)).toHaveLength(4);
    for (const [file, code] of Object.entries(SOURCES)) expect(code, file).toContain('<BotsIcon');
    expect(SOURCES['../shell/Dock.tsx']).not.toContain('BuddyDockIcon');
    expect(SOURCES['../settings/SettingsView.tsx']).toMatch(/id: 'bots'.*icon: \(n\) => <BotsIcon/);
  });
});
