// Duovra 1.0.18 · Mediciones dentro de la página. Se serializan con `toString()` y se ejecutan igual
// en Chromium (Playwright) y en WebView2 (puente CDP del arnés nativo): deben ser autocontenidas.

/** Una transición de Workbench, muestreada por cuadro hasta 8 cuadros con la geometría estable. */
export async function measureTransition(action) {
  const store = window.__qaStore ?? window.phase6dFixture?.useStore;
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  await raf(); await raf();
  const rect = (sel) => { const el = document.querySelector(sel); if (!el || !el.getClientRects().length) return null; const r = el.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)]; };
  const sample = () => {
    const panel = document.getElementById('workbench');
    const ps = panel && getComputedStyle(panel);
    const active = document.activeElement;
    const ar = active instanceof HTMLElement ? active.getBoundingClientRect() : null;
    return {
      main: rect('#workspace-main'), composer: rect('.composer'), slot: rect('.workbench-slot'),
      panel: panel && ps.display !== 'none' ? [...rect('#workbench'), +(+ps.opacity).toFixed(2)] : null,
      mascot: document.querySelector('.mascot-actor')?.style.transform ?? null, inert: !!panel?.inert,
      modal: !!panel?.matches(':modal'),
      focus: active?.getAttribute?.('aria-label') || active?.id || active?.tagName,
      focusVisible: !!(ar && ar.width > 0 && ar.height > 0 && ar.right <= innerWidth + 1 && ar.left >= -1 && active.checkVisibility?.() !== false),
    };
  };
  const longs = window.__longs ?? [];
  const longsBefore = longs.length;
  const commits0 = window.__commits?.() ?? 0;
  const t0 = performance.now();
  const toggle = document.getElementById('workbench-toggle');
  if (action === 'toggle') toggle.click();
  else if (action === 'flip') { toggle.click(); await new Promise((r) => setTimeout(r, 60)); toggle.click(); }
  const frames = [];
  let stable = 0, last = '';
  for (let i = 0; i < 240 && stable < 8; i++) {
    await raf();
    const s = sample();
    const key = JSON.stringify([s.main, s.composer, s.panel, s.mascot, s.inert]);
    stable = key === last ? stable + 1 : 0;
    last = key;
    frames.push({ t: +(performance.now() - t0).toFixed(1), ...s });
  }
  const end = frames.at(-1 - stable)?.t ?? 0;
  const first = frames.findIndex((f, i) => i > 0 && JSON.stringify([f.main, f.panel]) !== JSON.stringify([frames[0].main, frames[0].panel]));
  const distinct = (k) => new Set(frames.map((f) => JSON.stringify(f[k]))).size;
  const gaps = frames.slice(1).map((f, i) => f.t - frames[i].t);
  const open = store.getState().panel.open;
  const interactive = frames.find((f) => !f.inert && (open ? f.panel : true))?.t ?? null;
  // Cuadros en que el chat y el compositor cambian: deben coincidir (sin reajustes tardíos).
  const changeAt = (k) => frames.findIndex((f, i) => i > 0 && JSON.stringify(f[k]) !== JSON.stringify(frames[i - 1][k]));
  return { open, settleMs: end, firstChangeFrame: first, firstChangeMs: frames[Math.max(0, first)]?.t ?? null, interactiveMs: interactive,
    mainWidths: distinct('main'), composerPositions: distinct('composer'), panelStates: distinct('panel'), mascotPositions: distinct('mascot'),
    mainChangeFrame: changeAt('main'), composerChangeFrame: changeAt('composer'), mascotChangeFrame: changeAt('mascot'),
    maxFrameGap: +Math.max(0, ...gaps).toFixed(1), commits: (window.__commits?.() ?? 0) - commits0,
    longFrames: longs.slice(longsBefore).map((l) => +l.d.toFixed(0)), focus: frames.find((f) => open ? f.panel : true)?.focus,
    focusVisibleEveryFrame: frames.every((f) => !open || !f.focus || f.focusVisible), final: frames.at(-1), frames };
}

/** Cambio a una pestaña de Workbench: respuesta del selector, contenido inicial y vista operativa. */
export async function measureTab({ title, sel, op }) {
  const raf = () => new Promise((r) => requestAnimationFrame(r));
  await raf();
  const tab = [...document.querySelectorAll('#workbench [role="tab"]')].find((t) => (t.getAttribute('aria-label') ?? '').startsWith(title) || t.textContent.trim().startsWith(title));
  if (!tab) return { title, missing: true };
  const commits0 = window.__commits?.() ?? 0;
  const longs = window.__longs ?? [];
  const longs0 = longs.length;
  const calls = window.__qa1018?.calls ?? [];
  const calls0 = calls.length;
  const t0 = performance.now();
  tab.click();
  let selected = null, content = null, operational = null;
  const view = () => document.getElementById(document.querySelector('#workbench [role="tabpanel"]')?.id);
  const visible = (s) => [...(view()?.querySelectorAll(s) ?? [])].some((e) => e.checkVisibility?.() ?? true);
  for (let i = 0; i < 400 && (selected == null || content == null || operational == null); i++) {
    if (selected == null && tab.getAttribute('aria-selected') === 'true') selected = performance.now() - t0;
    if (content == null && visible(sel)) content = performance.now() - t0;
    if (operational == null && visible(op) && ![...(view()?.querySelectorAll('[aria-busy="true"]') ?? [])].some((e) => e.checkVisibility?.() ?? true)) operational = performance.now() - t0;
    if (selected == null || content == null || operational == null) await raf();
  }
  await raf();
  return { title, selected, content, operational, painted: performance.now() - t0, commits: (window.__commits?.() ?? 0) - commits0,
    calls: calls.slice(calls0).map((c) => c.c + (c.a?.untracked != null ? ':' + c.a.untracked : '')), long: longs.slice(longs0).map((l) => +l.d.toFixed(0)) };
}

export const TAB_READY = {
  Actividad: '.ap-composition, .ap-empty, .activity-panel, .workspace-note, [class^="ap-"]',
  Archivos: '.workspace-tree',
  Cambios: '.git-section, .workspace-group, .workspace-note',
  'Live Preview': '.lp-tools, .lp-empty, .live-preview, .lp-stage',
};
export const TAB_OPERATIONAL = {
  Actividad: TAB_READY.Actividad,
  Archivos: '.workspace-tree .workspace-row',
  Cambios: '.git-count, .workspace-group h4, .workspace-group h5',
  'Live Preview': '.lp-tools, .lp-empty, .lp-stage',
};

/** Ancla de lectura: posición de un turno visible antes y después de abrir/cerrar Workbench. */
export function readAnchor() {
  const box = document.querySelector('.chat-scroll');
  const view = box.getBoundingClientRect();
  const turns = [...document.querySelectorAll('.chat-column > .turn')];
  const anchor = turns.find((t) => { const r = t.getBoundingClientRect(); return r.top > view.top + 40 && r.top < view.bottom - 120; });
  if (!anchor) return null;
  anchor.dataset.qaAnchor = '1';
  return { id: anchor.id, top: anchor.getBoundingClientRect().top - view.top, scrollTop: box.scrollTop };
}
export function anchorOffset() {
  const box = document.querySelector('.chat-scroll');
  const anchor = document.querySelector('[data-qa-anchor="1"]');
  return anchor ? anchor.getBoundingClientRect().top - box.getBoundingClientRect().top : null;
}
