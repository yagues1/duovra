import { describe, expect, it } from 'vitest';
import source from './TelemetryPrivacy.tsx?raw';

// Vitest vacía los CSS importados: se leen del disco (el proyecto no incluye los tipos de Node).
const fs = await import(/* @vite-ignore */ ['node', 'fs'].join(':'));
const css: string = fs.readFileSync('src/styles/telemetry-notice.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const tokens: string = fs.readFileSync('src/styles/tokens.css', 'utf8');
const actions = source.match(/<div className="telemetry-notice-actions"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '';
const buttons = [...actions.matchAll(/<button[^>]*>/g)].map((m) => m[0]);

describe('aviso de Analytics: elección libre y equivalente', () => {
  it('aceptar y rechazar tienen el mismo estilo, tamaño y número de pasos', () => {
    expect(buttons).toHaveLength(2);
    const classes = buttons.map((b) => /className="([^"]+)"/.exec(b)?.[1]);
    expect(classes[0]).toBe('btn telemetry-notice-choice');
    expect(classes[1]).toBe(classes[0]);
    expect(actions).toMatch(/data-choice="decline"[^>]*onClick=\{\(\) => onChoice\(false\)\}/);
    expect(actions).toMatch(/data-choice="accept"[^>]*onClick=\{\(\) => onChoice\(true\)\}/);
    // Ninguna destaca: sin estilo primario en una sola de ellas.
    expect(actions).not.toMatch(/btn-primary/);
    expect(css).toMatch(/\.telemetry-notice-actions\s*\{[^}]*grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
    expect(css).toMatch(/@media \(max-width: 400px\)\s*\{\s*\.telemetry-notice-actions\s*\{\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  });
  it('conserva el acento lima de marca #C4F25A sin colores propios', () => {
    expect(css).toMatch(/\.telemetry-notice\s*\{[^}]*--accent:\s*var\(--brand-lime\)/);
    expect(css).toMatch(/\.telemetry-notice-choice\s*\{[^}]*border-color:\s*var\(--accent-line\)/);
    expect(tokens).toMatch(/--brand-lime:\s*#c4f25a/i);
    const literals = [...css.matchAll(/#[0-9a-f]{3,8}\b|rgba?\((?!var\()[^)]*\)/gi)].map((m) => m[0]);
    expect(literals).toEqual(['rgb(6 7 10 / .58)']);
  });
  it('se centra por sí mismo pese al reset de Tailwind y se desplaza por dentro si falta altura', () => {
    const rule = css.match(/\.telemetry-notice\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/margin:\s*auto/);
    expect(rule).toMatch(/inset:\s*0/);
    expect(rule).toMatch(/max-height:\s*calc\(100dvh - 32px\)/);
    expect(rule).toMatch(/width:\s*min\(440px/);
    expect(css).toMatch(/\.telemetry-notice-panel\s*\{[^}]*overflow-y:\s*auto/);
  });
  it('ninguna opción está preseleccionada: el foco inicial va al panel, no a un botón', () => {
    expect(source).not.toMatch(/autoFocus/);
    expect(source).toMatch(/tabIndex=\{-1\}/);
    expect(source).toMatch(/panel\.current\?\.focus/);
  });
  it('no existe un «Continuar» que valga como consentimiento implícito', () => {
    expect(source).not.toMatch(/tr\('Continuar'\)/);
    expect(source).not.toMatch(/tr\('Aceptar y continuar'\)/);
    expect(source).not.toMatch(/onContinue|onAccept/);
    expect(source).toMatch(/onChoice=\{optional => void choose\(optional\)\}/);
    expect(source).toMatch(/await completeTelemetryNotice\(optional\)/);
  });
  it('Escape solo oculta el aviso en esta sesión, sin decidir', () => {
    const cancel = source.match(/onCancel=\{([^\n]*)\}>/)?.[1] ?? '';
    expect(cancel).toMatch(/preventDefault\(\)/);
    expect(cancel).toMatch(/if \(!busy\) onDismiss\(\)/);
    expect(cancel).not.toMatch(/onChoice|setTelemetryConsent|completeTelemetryNotice/);
  });
  it('un fallo al guardar permite volver a elegir con los mismos botones', () => {
    expect(source).toContain("tr('No se pudo guardar tu elección. Vuelve a intentarlo.')");
    expect(buttons.every((b) => b.includes('disabled={busy}'))).toBe(true);
  });
  it('describe la arquitectura sin identificadores y sin afirmar un anonimato que la IP no permite', () => {
    for (const text of ['Ayúdanos a mejorar Duovra', 'Solo totales diarios', 'Sin recopilar tus conversaciones ni archivos', 'Tú decides',
      'Rechazar no limita ninguna función. Puedes cambiarlo en Ajustes.', 'Política de privacidad'])
      expect(source).toContain(`tr('${text}')`);
    expect(source).toMatch(/Tu dirección IP interviene en la conexión/);
    expect(source).not.toMatch(/seudónimo|identificador aleatorio de instalación|necesario para usar Duovra/);
    expect(source).not.toMatch(/tr\('[^']*(completamente anónim|totalmente anónim|son anónimos)/i);
  });
  it('la política resumida está disponible dentro del aviso antes de decidir', () => {
    expect(source).toMatch(/<PolicyDetails\b[^>]*\/>/);
    expect(source).toMatch(/Opcionales, solo si las aceptas/);
  });
});

describe('Ajustes: controles por régimen', () => {
  const card = source.slice(source.indexOf('export function TelemetryPrivacyCard'));
  it('oposición para lo automático y consentimiento solo para lo opcional', () => {
    expect(card).toMatch(/setTelemetryObjection\(true\)/);
    expect(card).toMatch(/tr\('Oponerme a las estadísticas automáticas'\)/);
    expect(card).toMatch(/consent\.length > 0 && /);
    expect(card).toMatch(/setTelemetryConsent\(false\)/);
    for (const row of ['Estado del servicio', 'Estadísticas opcionales', 'Finalidad', 'Conservación', 'Identificadores', 'Derechos', 'Contacto'])
      expect(card).toContain(`tr('${row}')`);
  });
  it('incluye exclusión del equipo propio y diagnóstico transparente de cola', () => {
    expect(card).toMatch(/setTelemetryExcluded\(/);
    expect(card).toContain("tr('Excluir este equipo de las estadísticas')");
    expect(card).toContain("tr('Envío desde este equipo')");
    expect(card).toContain("tr('Bloques incluidos')");
    expect(card).toContain("tr('Cola local pendiente')");
  });
});
