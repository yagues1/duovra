// El mismo muestreo se ejecuta en Chromium y en el puente CDP de WebView2.
export function startWorkbenchCapture(anchorSelector) {
  const elements = {
    workbench: '#workbench', slot: '.workbench-slot', chat: '.chat-stage',
    messages: '.chat-scroll .chat-column', scroll: '.chat-scroll',
    text: '.chat-scroll .turn-prose p, .chat-scroll .bubble .whitespace-pre-wrap',
    composer: '.composer', capsule: '.title-capsule',
    aura: '.mascot-host[data-agent="claude"] .mascot-actor',
    flujo: '.mascot-host[data-agent="codex"] .mascot-actor',
  };
  const rect = r => ({ x: r.x, y: r.y, width: r.width, height: r.height });
  const locate = selector => document.querySelector(selector);
  const surface = () => locate('#workbench');
  const mode = () => locate('.app-body')?.dataset.panel;
  const samples = [], observations = [], actions = [];
  let previousObservation = null;
  let frame;
  let task;
  const observer = new ResizeObserver(entries => {
    previousObservation = { at: performance.now(), mode: mode(), sizes: entries.map(entry => ({
      target: entry.target.className, width: entry.contentRect.width, height: entry.contentRect.height,
    })) };
    observations.push(previousObservation);
  });
  for (const selector of [elements.chat, elements.composer, elements.capsule]) {
    const element = locate(selector);
    if (element) observer.observe(element);
  }
  const sample = t => {
    // Solo se consulta la última entrega de RO antes de leer rectángulos que pueden forzar layout.
    const beforeGeometry = { at: performance.now(), lastResizeAt: previousObservation?.at ?? null, mode: mode() };
    const geometry = Object.fromEntries(Object.entries(elements).map(([name, selector]) => {
      const element = locate(selector);
      return [name, element?.getClientRects().length ? rect(element.getBoundingClientRect()) : null];
    }));
    const currentText = locate(elements.text);
    const range = document.createRange();
    if (currentText) range.selectNodeContents(currentText);
    const focused = document.activeElement;
    const panel = surface();
    const head = panel?.querySelector('.panel-head');
    const control = focused instanceof HTMLElement && panel?.contains(focused) ? rect(focused.getBoundingClientRect()) : null;
    const hit = control && document.elementFromPoint(control.x + control.width / 2, control.y + control.height / 2);
    const panelRect = geometry.workbench;
    const focusedControlVisible = !!(hit && panelRect && focused.contains(hit) && !panel.inert
      && control.width > 0 && control.height > 0
      && control.x >= Math.max(0, panelRect.x) - 1 && control.y >= Math.max(0, panelRect.y) - 1
      && control.x + control.width <= Math.min(innerWidth, panelRect.x + panelRect.width) + 1
      && control.y + control.height <= Math.min(innerHeight, panelRect.y + panelRect.height) + 1);
    const anchors = anchorSelector ? [...document.querySelectorAll(anchorSelector)] : [];
    const scroll = locate(elements.scroll);
    samples.push({
      frameCallback: t, beforeGeometry, afterGeometry: performance.now(), geometry, mode: mode(),
      viewport: [innerWidth, innerHeight], modal: !!panel?.matches(':modal'), inert: !!panel?.inert,
      focus: focused?.id || focused?.getAttribute('aria-label') || focused?.tagName,
      focusedControl: control, focusedControlVisible, readingAnchorY: anchors[2]?.getBoundingClientRect().top ?? null, titleOverflow: head ? head.scrollWidth - head.clientWidth : null,
      textFragments: currentText ? [...range.getClientRects()].map(rect) : [],
      scroll: scroll && { top: scroll.scrollTop, gap: scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop },
    });
    frame = requestAnimationFrame(sample);
  };
  const mark = event => actions.push({ at: performance.now(), type: event.type, key: event.key, mode: mode(), viewport: [innerWidth, innerHeight] });
  const toggle = locate('#workbench-toggle');
  toggle?.addEventListener('click', mark);
  window.addEventListener('resize', mark);
  frame = requestAnimationFrame(sample);
  window.phase6dFinish = () => {
    cancelAnimationFrame(frame);
    clearTimeout(task);
    observer.disconnect();
    toggle?.removeEventListener('click', mark);
    window.removeEventListener('resize', mark);
    return { timeOrigin: performance.timeOrigin, dpr: devicePixelRatio,
      reduced: matchMedia('(prefers-reduced-motion: reduce)').matches, userAgent: navigator.userAgent,
      samples, observations, actions };
  };
  task = setTimeout(() => { cancelAnimationFrame(frame); observer.disconnect(); }, 20_000);
}

export const stopWorkbenchCapture = () => window.phase6dFinish();
