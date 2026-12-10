import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { ActivityView } from '../../hooks/useActivity';
import { TURN_LABEL } from '../../lib/activity';
import type { AgentId } from '../../lib/types';
import { useTr } from '../../i18n';
import { Mascot } from './Mascot';
import { usableViewport } from '../../lib/viewport';
import type { Brain } from './engine/brain';
import { fromActivity, STATES, type MascotState } from './engine/states';

/** Tamaño de la mascota en la conversación vacía (debe coincidir con `.mascot-hero-anchor`). */
export const HERO_SIZE = 176;
const STAGE_MAX = 150;
const STAGE_MIN = 96;
const PERCH = 84;
const FLOOR_BASE = Math.round(HERO_SIZE * 1.7);
/** Fracción del alto del SVG en la que el personaje apoya los pies (y ≈ 108/120). */
const FEET = .905;

/**
 * Anfitrión (1.0.7): una sola mascota viva y grande por conversación.
 * - Conversación vacía: preside el centro, sobre el hueco `[data-mascot-anchor]` del estado vacío.
 * - Con mensajes: vive en un escenario a la derecha del compositor, de pie sobre un suelo de luz del
 *   color del estado, y cuenta lo que hace en un bocadillo. Si no hay sitio (ventana estrecha o
 *   Workbench abierto), se posa en el borde del compositor.
 * La posición y el escalado se escriben en el DOM con transformaciones GPU (sin renders de React ni
 * animaciones de geometría) y viajan con un muelle CSS.
 */
export const MascotHost = memo(function MascotHost({ view, agent, empty, ready = true, stage, input }: {
  view: ActivityView;
  agent: AgentId;
  empty: boolean;
  /** Falso mientras el historial de la conversación aún carga: la mascota no se muestra todavía. */
  ready?: boolean;
  stage: RefObject<HTMLElement | null>;
  input: RefObject<HTMLTextAreaElement | null>;
}) {
  const tr = useTr();
  const layer = useRef<HTMLDivElement>(null);
  const actor = useRef<HTMLDivElement>(null);
  const floor = useRef<HTMLDivElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const brain = useRef<Brain | null>(null);
  const [typing, setTyping] = useState(false);
  const [selected, setSelected] = useState(false);

  const active = view.activity !== 'idle' && view.agent !== null;
  const who = active ? view.agent! : agent;
  const state: MascotState = active
    ? fromActivity(view.activity, { phase: view.label === TURN_LABEL.preparing ? 'starting' : undefined, stopping: view.stopping })
    : selected ? 'selected' : typing ? 'typing' : 'idle';
  const tone = STATES[state].tone;
  const speech = active ? { label: view.label, detail: view.detail } : typing ? { label: tr('Te escucho…'), detail: null } : null;

  useEffect(() => {
    if (active) setTyping(false);
  }, [active]);

  // Escritura del usuario: atención y un asentimiento de vez en cuando.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    let timer = 0;
    const onInput = () => {
      brain.current?.keystroke();
      setTyping(el.value.trim().length > 0);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setTyping(false), 1600);
    };
    el.addEventListener('input', onInput);
    return () => { el.removeEventListener('input', onInput); window.clearTimeout(timer); };
  }, [input]);

  // Cambio de agente en el compositor: saludo breve del recién elegido.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setSelected(true);
    const timer = window.setTimeout(() => setSelected(false), 900);
    return () => window.clearTimeout(timer);
  }, [agent]);

  // Colocación (solo transformaciones GPU; sin reflow ni remontaje). 1.0.22: la mascota permanece
  // oculta hasta la primera medición válida (historial cargado, compositor y ancla con tamaño), y esa
  // primera colocación no lleva transición: nunca asoma en la esquina izquierda (x = 0) ni viaja
  // desde el centro al abrir un chat. Las transiciones solo animan los cambios posteriores.
  const placed = useRef(false);
  useLayoutEffect(() => {
    const host = layer.current;
    if (!host) return;
    if (!placed.current) host.style.visibility = 'hidden';
    // 1.0.24: al montarse la conversación entera (p. ej. al volver de Estadísticas) este efecto corre
    // antes de que React enlace la ref del escenario padre. Se reintenta en un microtask, aún antes del
    // primer pintado, en lugar de quedarse sin colocar (mascota en la esquina superior izquierda).
    let cleanup: (() => void) | undefined;
    let cancelled = false;
    const start = () => {
      if (cancelled) return;
      const root = stage.current;
      if (root) cleanup = attach(root, host);
    };
    if (stage.current) start();
    else queueMicrotask(start);
    return () => { cancelled = true; cleanup?.(); };
  }, [stage, empty, ready]);

  function attach(root: HTMLElement, host: HTMLDivElement): () => void {
    let frame = 0;
    let restore = 0;
    const place = () => {
      frame = 0;
      if (!ready || !usableViewport()) return;
      const el = actor.current, fl = floor.current, bb = bubble.current;
      const composer = root.querySelector<HTMLElement>('.composer');
      if (!el || !fl || !bb || !composer) return;
      const sr = root.getBoundingClientRect();
      const cr = composer.getBoundingClientRect();
      if (sr.width <= 0 || cr.width <= 0) return;
      const anchor = empty ? root.querySelector<HTMLElement>('[data-mascot-anchor]') : null;
      if (empty && !anchor) return;
      let s: number, x: number, y: number, ground = true;
      if (anchor) {
        const ar = anchor.getBoundingClientRect();
        if (ar.width <= 0 || ar.height <= 0) return;
        s = HERO_SIZE;
        x = ar.left - sr.left + (ar.width - s) / 2;
        y = ar.top - sr.top + (ar.height - s) / 2;
      } else {
        const room = sr.right - cr.right;
        if (room >= STAGE_MIN + 28) {
          s = Math.min(STAGE_MAX, room - 28);
          x = cr.right - sr.left + (room - s) / 2;
          y = cr.bottom - sr.top - s * FEET;
        } else {
          // Posada: sobre lo más alto de la pila del compositor (cola o avisos incluidos), nunca
          // encima de ellos (1.0.9).
          const top = [...root.querySelectorAll<HTMLElement>('.composer-wrap > .execution-queue, .composer-wrap > .composer-notice')]
            .reduce((min, item) => Math.min(min, item.getBoundingClientRect().top), cr.top);
          s = PERCH;
          x = cr.right - sr.left - s - 18;
          y = top - sr.top - s * FEET;
          ground = false;
        }
      }
      const scale = s / HERO_SIZE;
      el.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) scale(${scale.toFixed(4)})`;
      fl.hidden = !ground;
      fl.style.transform = `translate3d(${Math.round(x + s / 2 - s * .85)}px, ${Math.round(y + s * FEET - 13)}px, 0) scaleX(${((s * 1.7) / FLOOR_BASE).toFixed(4)})`;
      bb.style.translate = `${-Math.round(sr.width - (x + s * .3))}px calc(${Math.round(y + s * .12)}px - 100%)`;
      if (!placed.current) reveal(el, fl, bb);
    };
    // Primera colocación válida: sin viaje. Se fija la posición con las transiciones anuladas, se
    // fuerza el estilo y solo entonces se muestra; las transiciones vuelven dos fotogramas después.
    const reveal = (...els: HTMLElement[]) => {
      placed.current = true;
      for (const e of els) e.style.transition = 'none';
      void host.offsetWidth;
      host.style.visibility = '';
      restore = requestAnimationFrame(() => {
        restore = requestAnimationFrame(() => { for (const e of els) e.style.transition = ''; });
      });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };
    place();
    const ro = new ResizeObserver(schedule);
    ro.observe(root);
    window.addEventListener('resize', schedule);
    const composer = root.querySelector('.composer');
    if (composer) ro.observe(composer);
    // La pila completa (cola, avisos) cambia de alto sin que cambie el compositor.
    const wrap = root.querySelector('.composer-wrap');
    if (wrap) ro.observe(wrap);
    const scroller = empty ? root.querySelector('.chat-scroll') : null;
    scroller?.addEventListener('scroll', schedule, { passive: true });
    return () => { ro.disconnect(); window.removeEventListener('resize', schedule); scroller?.removeEventListener('scroll', schedule); cancelAnimationFrame(frame); cancelAnimationFrame(restore); };
  }

  return (
    <div ref={layer} className="mascot-host" data-agent={who} data-tone={tone} data-empty={empty || undefined} aria-hidden>
      <div ref={floor} className="mascot-floor" style={{ opacity: active ? 1 : state === 'idle' ? .55 : .7 }} />
      <div ref={actor} className="mascot-actor">
        <Mascot agent={who} state="idle" override={state} size={HERO_SIZE} brainRef={brain} />
      </div>
      <div ref={bubble} className="mascot-bubble" data-empty={speech ? undefined : ''}>
        {speech && <strong>{speech.label}</strong>}
        {speech?.detail && <span>{speech.detail}</span>}
      </div>
    </div>
  );
});
