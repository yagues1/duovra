import { CircleHelp, Clock, Coffee, Lightbulb, Pencil, Search, ShieldAlert, Sparkle, SquareTerminal, TriangleAlert } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { tr } from '../../../i18n';
import { BUDDY_COLORS, type Avatar } from '../../../lib/bots/buddy';
import { BUDDY_SIZE, FEET, handsOn, toBody } from '../../../lib/bots/office/body';
import type { ActKind } from '../../../lib/bots/office/director';
import { facingTo, isBack, type Facing } from '../../../lib/bots/office/facing';
import { botLayer, project, type Box, type Point } from '../../../lib/bots/office/iso';
import type { Phase } from '../../../lib/bots/office/phase';
import { lengthOf, midway, route, walkMs, type Signal } from '../../../lib/bots/office/placement';
import { hash, type Spot } from '../../../lib/bots/office/plan';
import { onKeys, type Pose } from '../../../lib/bots/office/pose';
import { FloatingTip, type TipData } from '../../stats/Tip';
import type { BuddyMood } from '../Buddy';
import { OfficeBuddy } from './OfficeBuddy';

const TURN_MS = 200;

const SIGN: Record<Signal, typeof ShieldAlert> = { permission: ShieldAlert, attention: CircleHelp, error: TriangleAlert, quota: Clock };

/** En qué anda el turno, en pequeño: va en su etiqueta, lejos de caras y portátiles. */
const PHASE: Record<Phase, typeof Search> = { think: Lightbulb, read: Search, edit: Pencil, run: SquareTerminal };
/** Lo que asoma un instante al tocarlo o al pasarle un café. */
const SPARK: Partial<Record<ActKind, typeof Search>> = { hello: Sparkle, treat: Coffee };

export const signText = (signal: Signal) => (
  signal === 'permission' ? tr('Pide permiso')
    : signal === 'error' ? tr('Requiere atención')
      : signal === 'quota' ? tr('Sin cuota')
        : tr('Te necesita')
);

const length = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

/** Punto del recorrido al cabo de `distance`, en qué tramo cae y hacia dónde se mira al andarlo. */
export function along(points: readonly Point[], distance: number): Point & { face: Facing; leg: number } {
  for (let i = 1, rest = distance; i < points.length; i++) {
    const a = points[i - 1], b = points[i], step = length(a, b);
    if (rest <= step || i === points.length - 1) {
      const k = step ? Math.min(1, rest / step) : 1;
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, face: facingTo(a, b), leg: i - 1 };
    }
    rest -= step;
  }
  return { ...points[0], face: 'sw', leg: 0 };
}

export interface OfficeBotProps {
  id: string;
  name: string;
  label: string;
  avatar: Avatar;
  mood: BuddyMood;
  signal: Signal | null;
  ack: boolean;
  spot: Spot;
  /** Qué hace y hacia dónde mira al llegar a su sitio. */
  pose: Pose;
  facing: Facing;
  /** Muebles en orden de pintado, para saber delante de cuál queda. */
  sorted: readonly Box[];
  /** Sin paseos: cambia de sitio en el acto. */
  still: boolean;
  open: boolean;
  phase?: Phase | null;
  /** El aviso de alguien delante cae sobre su nombre: hacia dónde se aparta y cuánto baja el aviso de él. */
  aside?: 'up' | 'down';
  under?: number;
  /** Gesto en curso y su número de orden, para que dos iguales seguidos se distingan. */
  gesture?: ActKind;
  turn?: number;
  /** Lo que dice la tarjeta al pasar el ratón. */
  role?: string;
  status: string;
  step?: string;
  onPick: (id: string, anchor: HTMLButtonElement) => void;
  /** Doble clic: a su conversación. */
  onOpen: (id: string) => void;
  /** Avisa al echar a andar y al llegar: hasta entonces no hay partida ni portátil. */
  onWalk?: (id: string, walking: boolean) => void;
}

export const OfficeBot = memo(function OfficeBot({ id, name, label, avatar, mood, signal, ack, spot, pose, facing, sorted, still, open, phase, aside, under, gesture, turn, role, status, step, onPick, onOpen, onWalk }: OfficeBotProps) {
  const ref = useRef<HTMLDivElement>(null);
  const over = useRef<HTMLDivElement>(null);
  const figure = useRef<HTMLSpanElement>(null);
  /** Dirección de la marcha; `null`, en su sitio. */
  const [course, setCourse] = useState<Facing | null>(null);
  const walking = course !== null, face = course ?? facing;
  /** Dónde está y, si va de camino, lo que necesita para cambiar de rumbo sin atravesar nada. */
  const last = useRef<{ spot: Spot; sorted: readonly Box[]; walk?: { to: Spot; points: Point[]; leg: number; here: Point } } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const put = (x: number, y: number, z: number) => {
      const p = project(x, y, z);
      const move = `translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px)`;
      el.style.transform = move;
      if (over.current) over.current.style.transform = move;
      el.style.zIndex = String(botLayer(sorted, x, y, z));
    };
    const arrive = () => {
      const came = last.current?.walk;
      last.current = { spot, sorted };
      put(spot.x, spot.y, spot.z);
      el.toggleAttribute('data-seated', spot.z > 0);
      setCourse(null);
      if (came) onWalk?.(id, false);
    };
    const prev = last.current, wasWalking = !!prev?.walk;
    const moved = prev && (prev.walk || prev.spot.x !== spot.x || prev.spot.y !== spot.y);
    // Con la ventana en segundo plano nadie ve el paseo: al volver, ya está en su sitio. Si cambia el plano entero, también.
    if (!prev || !moved || prev.sorted !== sorted || still || document.documentElement.hasAttribute('data-away')) { arrive(); return; }
    const origin = prev.walk ? midway(prev.spot, prev.walk.to, prev.walk.points, prev.walk.leg, prev.walk.here) : prev.spot;
    const points = route(origin, spot);
    const total = lengthOf(points), duration = walkMs(total);
    const from = origin.z;
    setCourse(along(points, 0).face);
    if (!wasWalking) onWalk?.(id, true);
    last.current = { spot: origin, sorted, walk: { to: spot, points, leg: 0, here: { x: origin.x, y: origin.y } } };
    el.removeAttribute('data-seated');
    let frame = 0, start = 0;
    const step = (time: number) => {
      start ||= time;
      const t = Math.min(1, (time - start) / duration);
      if (t >= 1 || document.documentElement.hasAttribute('data-away')) { arrive(); return; }
      const eased = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
      const here = along(points, eased * total);
      // Baja del asiento al salir y se sube al llegar.
      const z = t < 0.12 ? from * (1 - t / 0.12) : t > 0.88 ? spot.z * ((t - 0.88) / 0.12) : 0;
      last.current = { spot: origin, sorted, walk: { to: spot, points, leg: here.leg, here: { x: here.x, y: here.y } } };
      setCourse(here.face);
      put(here.x, here.y, z);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [id, spot, sorted, still, onWalk]);

  // Al cambiar de dirección, la figura se estrecha un instante: es un giro, no un salto de dibujo.
  const facedAt = useRef(face);
  useLayoutEffect(() => {
    if (facedAt.current === face) return;
    facedAt.current = face;
    if (!still && !document.documentElement.hasAttribute('data-away')) figure.current?.animate?.([{ transform: 'scaleX(.62)' }, { transform: 'none' }], { duration: TURN_MS, easing: 'cubic-bezier(.23, 1, .32, 1)' });
  }, [face, still]);

  // De espaldas teclea la propia mascota: sus manos van al teclado de este sitio. De frente las pone el portátil.
  const hands = useMemo(() => {
    if (!onKeys(pose) || !spot.keys || !isBack(facing)) return undefined;
    const on = handsOn(spot.keys, facing), seat = [spot.x, spot.y, spot.z] as const;
    return { near: toBody(seat, facing, on.near), far: toBody(seat, facing, on.far) };
  }, [pose, spot, facing]);

  const Sign = signal && SIGN[signal], Phase = !signal && phase ? PHASE[phase] : null, Spark = !walking && gesture ? SPARK[gesture] : undefined;
  /** Al quedarse encima, qué está haciendo. Se cierra si algo se mueve: el plano, el bot o su ficha. */
  const [hover, setHover] = useState<DOMRect | null>(null);
  const hovered = hover && !open && !walking ? hover : null;
  const tip = useMemo((): TipData => ({
    title: name,
    rows: [...(role ? [{ label: tr('Rol'), value: role }] : []), { label: tr('Estado'), value: status }, ...(step ? [{ label: tr('Ahora'), value: step }] : [])],
  }), [name, role, status, step]);
  useEffect(() => {
    if (!hover) return;
    const close = () => setHover(null), events = ['wheel', 'pointerdown', 'keydown', 'resize', 'blur'];
    for (const event of events) window.addEventListener(event, close, true);
    return () => { for (const event of events) window.removeEventListener(event, close, true); };
  }, [hover]);
  return <>
    <div ref={ref} className="of-bot" data-signal={signal ?? undefined} data-open={open || undefined} style={{ '--bot': BUDDY_COLORS[avatar.color], '--beat': `${-0.8 * (hash(id) % 8)}s` } as CSSProperties}>
      <span className="of-halo" aria-hidden />
      <button type="button" className="of-bot-btn" data-spot data-bot={id} aria-label={label} aria-haspopup="dialog" aria-expanded={open}
        style={{ width: BUDDY_SIZE, height: BUDDY_SIZE, left: -BUDDY_SIZE / 2, top: -BUDDY_SIZE * FEET }}
        onPointerEnter={(event) => { if (event.pointerType !== 'touch') setHover(event.currentTarget.getBoundingClientRect()); }}
        onPointerLeave={() => setHover(null)}
        onFocus={(event) => { if (event.currentTarget.matches(':focus-visible')) setHover(event.currentTarget.getBoundingClientRect()); }}
        onBlur={() => setHover(null)}
        // El segundo clic de un doble clic no vuelve a abrir ni a cerrar su ficha.
        onClick={(event) => { if (event.detail < 2) onPick(id, event.currentTarget); }}
        onDoubleClick={() => onOpen(id)}>
        <span ref={figure} className="of-figure">
          <OfficeBuddy avatar={avatar} size={BUDDY_SIZE} mood={walking ? 'walking' : mood} facing={face} pose={walking ? 'walk' : pose} hands={walking ? undefined : hands} ack={ack && !walking} />
        </span>
      </button>
    </div>
    {/* Nombre y señal, por encima de los muebles: se leen aunque una mesa tape al bot. */}
    <div ref={over} className="of-over" data-label data-up={(!walking && spot.tagUp) || undefined} data-signal={signal ?? undefined} data-phase={(!signal && phase) || undefined} data-aside={(!walking && !signal && aside) || undefined}
      style={{ '--bot': BUDDY_COLORS[avatar.color], '--under': under === undefined ? undefined : `${under}px` } as CSSProperties} aria-hidden>
      {Sign && <span className="of-sign"><span><Sign size={12} strokeWidth={2.2} /><b>{signText(signal)}</b></span></span>}
      {Spark && <span key={turn} className="of-spark"><span><Spark size={13} strokeWidth={2.2} />{gesture === 'treat' && <Sparkle size={8} />}</span></span>}
      <span className="of-tag"><span>{Phase ? <Phase size={11} strokeWidth={2.4} /> : <i />}<b>{name}</b></span></span>
    </div>
    {hovered && <FloatingTip anchor={hovered} tip={tip} side="beside" />}
  </>;
});
