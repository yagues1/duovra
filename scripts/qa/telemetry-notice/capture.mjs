// QA visual del aviso de Analytics (1.0.12, arquitectura sin identificadores): solo opcionales
// (kind=consent) y régimen mixto (kind=informative), ambos con dos opciones equivalentes. Sirve el recinto con Vite solo en 127.0.0.1 y lo
// abre en Chrome con perfil efímero y sin red externa. No hay backend, Tauri, SQLite ni telemetría.
// Uso: node scripts/qa/telemetry-notice/capture.mjs  → output/qa/telemetry-notice/<fecha>/
import { createServer } from 'vite';
import { launchBrowser, own } from '../_browser.mjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { realpathSync } from 'node:fs';

const port = 14734;
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const out = join('output/qa/telemetry-notice', stamp);
mkdirSync(out, { recursive: true });

const server = own(await createServer({ configFile: 'vite.config.ts', logLevel: 'error', server: { host: '127.0.0.1', port, strictPort: true, hmr: false,
  // node_modules puede ser una junction: solo se añaden las carpetas reales de las tipografías.
  fs: { allow: [resolve('.'), ...['geist', 'geist-mono', 'funnel-display'].map((f) => realpathSync(`node_modules/@fontsource-variable/${f}/files`))] } } }));
await server.listen();
const base = `http://127.0.0.1:${port}/scripts/qa/telemetry-notice/index.html`;
const browser = await launchBrowser({ args: ['--no-first-run', '--disable-extensions', '--disable-background-networking'] });
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` · ${JSON.stringify(detail)}` : ''}`); };

async function open(query, { width, height, scale = 1 }) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: scale, serviceWorkers: 'block' });
  const external = [];
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1') { external.push(url.href); return route.abort(); }
    return route.continue();
  });
  const page = await context.newPage();
  await page.goto(`${base}?${query}`);
  await page.waitForSelector('.telemetry-notice[open]');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400); // fin de la animación de entrada
  return { context, page, external };
}
const geometry = (page) => page.evaluate(() => {
  const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, bottom: b.bottom, right: b.right }; };
  const mark = document.querySelector('.telemetry-notice-mark');
  const style = (s) => { const e = document.querySelector(s); return e ? ['backgroundColor', 'color', 'borderTopColor', 'fontWeight', 'fontSize'].map((k) => getComputedStyle(e)[k]).join('|') : null; };
  return { vw: innerWidth, vh: innerHeight, dialog: r('.telemetry-notice'), accept: r('[data-choice="accept"]'), decline: r('[data-choice="decline"]'),
    link: r('.telemetry-notice-link'), panel: (() => { const p = document.querySelector('.telemetry-notice-panel'); return p ? { scroll: p.scrollHeight, client: p.clientHeight } : null; })(),
    markColor: mark ? getComputedStyle(mark).color : null, acceptStyle: style('[data-choice="accept"]'), declineStyle: style('[data-choice="decline"]'),
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    active: document.activeElement?.className ?? null };
});
const centered = (g) => Math.abs(g.dialog.x + g.dialog.w / 2 - g.vw / 2) <= 1 && Math.abs(g.dialog.y + g.dialog.h / 2 - g.vh / 2) <= 1;
// La parte desplazable no corta nada: los botones y el enlace siguen dentro de la ventana o del panel.
const reachable = async (page) => page.evaluate(async () => {
  const panel = document.querySelector('.telemetry-notice-panel');
  panel.scrollTop = panel.scrollHeight;
  await new Promise((r) => requestAnimationFrame(r));
  const inside = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight && b.left >= 0 && b.right <= innerWidth; };
  return inside('[data-choice="accept"]') && inside('[data-choice="decline"]') && inside('.telemetry-notice-link');
});

try {
  const actions = (page) => page.evaluate(() => {
    const buttons = [...document.querySelectorAll('.telemetry-notice-actions button')].map((b) => {
      const r = b.getBoundingClientRect();
      return { text: b.textContent.trim(), w: r.width, h: r.height, x: r.x, y: r.y, cls: b.className, choice: b.dataset.choice };
    });
    return { buttons, kind: document.querySelector('.telemetry-notice').dataset.kind,
      lead: document.querySelector('.telemetry-notice-lead')?.textContent, points: [...document.querySelectorAll('.telemetry-notice-points strong')].map((s) => s.textContent),
      title: document.querySelector('.telemetry-notice h1')?.textContent };
  });
  const lime = 'rgb(196, 242, 90)';
  const copy = {
    consent: { es: ['Continuar sin estadísticas', 'Compartir estadísticas'], en: ['Continue without statistics', 'Share statistics'] },
    informative: { es: ['Continuar sin diagnóstico', 'Compartir diagnóstico'], en: ['Continue without diagnostics', 'Share diagnostics'] },
  };
  const equal = (a) => a.buttons.length === 2 && Math.abs(a.buttons[0].w - a.buttons[1].w) < 1 && Math.abs(a.buttons[0].h - a.buttons[1].h) < 1
    && a.buttons[0].cls === a.buttons[1].cls && a.buttons[0].h >= 36;

  for (const kind of ['consent', 'informative']) {
    // 1. Matriz visual: idiomas, matiz por defecto (Dominó), otros matices, alto contraste, política y error.
    for (const [variant, query] of [['es-domino', 'lang=es'], ['en-domino', 'lang=en'], ['es-contraste-alto', 'lang=es&contrast=high'],
      ['es-menta', 'lang=es&hue=menta'], ['en-violeta', 'lang=en&hue=violeta'], ['es-politica', 'lang=es&policy=1'], ['en-politica', 'lang=en&policy=1'],
      ['es-error-guardado', 'lang=es&failed=1']]) {
      const name = `${kind}-${variant}`, lang = query.includes('lang=en') ? 'en' : 'es';
      const { context, page, external } = await open(`kind=${kind}&${query}`, { width: 1366, height: 768, scale: 2 });
      if (query.includes('policy=1')) { await page.click('.telemetry-notice-link'); await page.waitForSelector('.telemetry-notice-policy'); }
      await page.mouse.move(0, 0);
      const g = await geometry(page), a = await actions(page);
      await page.screenshot({ path: join(out, `${name}.png`) });
      check(`${name}: centrado`, centered(g), { dialog: g.dialog });
      check(`${name}: sin recursos externos`, external.length === 0, external);
      check(`${name}: acento lima de marca exacto ${lime}`, g.markColor === lime || query.includes('policy=1'), g.markColor);
      check(`${name}: dos opciones con textos acordados`, a.buttons.map((b) => b.text).join('|') === copy[kind][lang].join('|'), a.buttons.map((b) => b.text));
      check(`${name}: aceptar y rechazar con el mismo tamaño y estilo`, equal(a) && g.acceptStyle === g.declineStyle, { buttons: a.buttons, accept: g.acceptStyle, decline: g.declineStyle });
      check(`${name}: ningún «Continuar» genérico`, !a.buttons.some((b) => /^(Continuar|Continue|Aceptar y continuar|Accept and continue)$/.test(b.text)));
      if (query.includes('policy=1')) {
        const text = await page.textContent('.telemetry-notice-policy');
        check(`${name}: la política describe la ausencia de identificadores y el papel de la IP, sin afirmar anonimato total`,
          (lang === 'es' ? /ningún identificador de instalación/.test(text) && /dirección IP interviene/.test(text) && /Opcionales, solo si las aceptas/.test(text)
            : /no installation, user or device identifier/.test(text) && /IP address is part of the connection/.test(text) && /Optional, only if you accept them/.test(text))
          && (kind === 'consent' || /Automáticas, tras este aviso|Automatic, after this notice/.test(text))
          && !/seudónimo|pseudonymous|totalmente anónim|fully anonymous/i.test(text), text.slice(0, 160));
      }
      await context.close();
    }

    // 2. Tamaños de ventana y escalas de Windows, incluido redimensionar abierto.
    for (const [name, size] of [['maximizada-1920x1080', { width: 1920, height: 1040 }], ['normal-1280x720', { width: 1280, height: 720 }],
      ['minima-800x600', { width: 800, height: 600 }], ['pequena-560x420', { width: 560, height: 420 }], ['estrecha-360x640', { width: 360, height: 640 }],
      ['escala-125', { width: 1536, height: 816, scale: 1.25 }], ['escala-150', { width: 1280, height: 680, scale: 1.5 }], ['escala-200', { width: 960, height: 520, scale: 2 }]]) {
      for (const lang of ['es', 'en']) {
        const { context, page } = await open(`kind=${kind}&lang=${lang}`, size);
        const g = await geometry(page), a = await actions(page);
        check(`${kind} ${name} ${lang}: centrado`, centered(g) || g.dialog.h >= g.vh - 33, { dialog: g.dialog, vh: g.vh });
        check(`${kind} ${name} ${lang}: dentro de la ventana`, g.dialog.x >= 0 && g.dialog.y >= 0 && g.dialog.right <= g.vw && g.dialog.bottom <= g.vh, g.dialog);
        check(`${kind} ${name} ${lang}: opciones equivalentes`, equal(a), a.buttons);
        check(`${kind} ${name} ${lang}: botones y enlace accesibles`, await reachable(page));
        if (lang === 'es' && ['pequena-560x420', 'estrecha-360x640', 'escala-150'].includes(name)) await page.screenshot({ path: join(out, `${kind}-${name}.png`) });
        await context.close();
      }
    }
    {
      const { context, page } = await open(`kind=${kind}&lang=es`, { width: 1366, height: 768 });
      for (const size of [{ width: 700, height: 480 }, { width: 1600, height: 900 }, { width: 380, height: 380 }]) {
        await page.setViewportSize(size);
        await page.waitForTimeout(120);
        const g = await geometry(page);
        check(`${kind} redimensionar abierto ${size.width}x${size.height}: centrado y accesible`, (centered(g) || g.dialog.h >= g.vh - 33) && await reachable(page), g.dialog);
      }
      await context.close();
    }

    // 3. Teclado: sin preselección, orden de tabulación, Escape solo descarta en esta sesión.
    {
      const { context, page } = await open(`kind=${kind}&lang=es`, { width: 1366, height: 768 });
      const g = await geometry(page);
      check(`${kind}: foco inicial en el panel, no en un botón`, g.active === 'telemetry-notice-panel', g.active);
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      check(`${kind}: Intro y Espacio al aparecer no deciden`, (await page.evaluate(() => window.__noticeLog.length)) === 0 && await page.isVisible('.telemetry-notice[open]'));
      const order = [];
      let ring = null;
      for (let i = 0; i < 8; i++) {
        await page.keyboard.press('Tab');
        const at = await page.evaluate(() => { const a = document.activeElement; return { text: a?.textContent?.trim(), inside: !!a?.closest('.telemetry-notice'), body: a === document.body, ring: a ? getComputedStyle(a).outlineStyle : null }; });
        order.push(at);
        if (i === 0) ring = at.ring;
      }
      const labels = order.filter((o) => o.inside).map((o) => o.text);
      check(`${kind}: orden de tabulación rechazar, aceptar, política`, labels.slice(0, 3).join('|') === [...copy[kind].es, 'Política de privacidad'].join('|'), labels);
      check(`${kind}: el foco nunca alcanza la página bajo el aviso`, order.every((o) => o.inside || o.body), order.map((o) => o.inside ? o.text : o.body ? '(navegador)' : 'FUERA'));
      check(`${kind}: anillo de foco visible con teclado`, ring === 'solid', ring);
      await page.keyboard.press('Escape');
      const log = await page.evaluate(() => window.__noticeLog);
      check(`${kind}: Escape solo oculta en esta sesión, sin decidir`, log.join() === 'dismiss' && !(await page.isVisible('.telemetry-notice[open]')), log);
      await context.close();
    }
    for (const [choice, tabs] of [['decline', 1], ['accept', 2]]) {
      const { context, page } = await open(`kind=${kind}&lang=en`, { width: 1366, height: 768 });
      for (let i = 0; i < tabs; i++) await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      check(`${kind}: ${choice === 'accept' ? 'aceptar' : 'rechazar'} con teclado es una acción explícita`, (await page.evaluate(() => window.__noticeLog)).join() === choice);
      await context.close();
    }
    {
      const { context, page } = await open(`kind=${kind}&lang=es`, { width: 1366, height: 768 });
      await page.click('.telemetry-notice-link');
      check(`${kind}: la política se abre dentro del aviso sin decidir`, (await page.evaluate(() => window.__noticeLog.length)) === 0 && await page.isVisible('.telemetry-notice-policy'));
      await page.click('.telemetry-notice-policy-head button');
      check(`${kind}: volver desde la política mantiene la decisión pendiente`, await page.isVisible('.telemetry-notice-points') && (await page.evaluate(() => window.__noticeLog.length)) === 0);
      await page.click('[data-choice="decline"]');
      check(`${kind}: rechazar con el ratón`, (await page.evaluate(() => window.__noticeLog)).join() === 'decline');
      await context.close();
    }
    {
      const { context, page } = await open(`kind=${kind}&lang=es&failed=1`, { width: 1366, height: 768 });
      await page.click('[data-choice="decline"]');
      await page.click('[data-choice="accept"]');
      check(`${kind}: tras un fallo al guardar, las dos opciones siguen disponibles para reintentar`,
        (await page.evaluate(() => window.__noticeLog)).join() === 'decline,accept' && await page.isVisible('.telemetry-notice-error'));
      await context.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
  const failed = results.filter((r) => !r.ok);
  writeFileSync(join(out, 'results.json'), JSON.stringify({ stamp, total: results.length, failed: failed.length, results }, null, 2));
  console.log(`\n${results.length - failed.length}/${results.length} comprobaciones · ${out}`);
  process.exitCode = failed.length ? 1 : 0;
}
