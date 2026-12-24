import { memo, useId } from 'react';
import { BUDDY_SHAPES, buddyShape, type Avatar, type BuddyGeometry, type BuddyShape } from '../../../lib/bots/buddy';
import type { Hands, XY } from '../../../lib/bots/office/body';
import { isBack, isLeft, type Facing } from '../../../lib/bots/office/facing';
import type { Pose } from '../../../lib/bots/office/pose';
import { BuddyDefs, buddyPaint, type BuddyMood } from '../Buddy';
import { BEAK, BOOT, BehindLayer, CLAW, HeadLayer, TorsoLayer } from '../buddyBody';
import { BackDetail, FrontDetail, NeckDetail } from '../buddyDetails';
import { EyesLayer, gazeOf } from '../buddyFace';
import { Form } from '../buddyPaint';
import { BackEars, BackHead, BackScarf, BackTail, BackTorso, Cheek } from './buddyBack';
import { posedArms } from './buddyPose';

/** Tres cuartos: lo que mira al frente se estrecha un poco y se corre hacia donde mira el bot. */
const turnBy = (dx: number, k: number, dy = 0) => `matrix(${k} 0 0 1 ${(32 * (1 - k) + dx).toFixed(2)} ${dy})`;
const FACE_TURN = { dx: 4.7, k: 0.87 }, EYES_TURN = { dx: 5.9, k: 0.86 };
const FACE = turnBy(FACE_TURN.dx, FACE_TURN.k), EYES = turnBy(EYES_TURN.dx, EYES_TURN.k), CHEST = turnBy(3.4, 0.86), EARS = turnBy(-0.9, 0.93);

/**
 * El eje de la cara es el de los ojos y la boca, que se acercan más que la máscara: esto es lo que la nariz y el centro
 * de la máscara, dibujados dentro de `FACE`, tienen que adelantar para caer justo en él. Vale para todas las especies.
 */
const leadOf = (mood: BuddyMood) => (EYES_TURN.dx + EYES_TURN.k * gazeOf(mood) - FACE_TURN.dx) / FACE_TURN.k;

/** Al levantar el brazo de ese lado, la cola del Gatito cae un poco: así no se funden. */
const TAIL_DROOP = 16;
const DROOPS: readonly Pose[] = ['fail', 'oops', 'cheer', 'stretch'];

const LEAN: Partial<Record<Pose, string>> = { walk: 'translate(1 0) rotate(4 32 54)', fail: 'translate(0 1) rotate(4 32 54)', think: 'rotate(-4 32 54)', scan: 'rotate(4 32 54)', await: 'rotate(-3 32 54)', oops: 'translate(0 .6) rotate(3 32 54)', hello: 'rotate(-2 32 54)', joystick: 'rotate(3 32 54)', ask: 'rotate(-2 32 54)' };

/** De una pieza no hay cuello: la bufanda sube hasta justo debajo de la cara, donde la barbilla la pisa. */
const NECK: Partial<Record<BuddyShape, BuddyGeometry['scarf']>> = { pebble: { y: 36.6, half: 17.8 }, egg: { y: 36, half: 17 }, wave: { y: 35.8, half: 16.8 } };
/** En el Trébol las orejitas se apoyan en el hueco entre pétalos, algo mayores para no quedar hundidas bajo el de arriba. */
const PERKED = { x: 20, y: 14.2, rot: -34, k: 1.06 };
/** La misma silueta que en el resto de la aplicación, con esos dos ajustes de colocación. */
const FIT = Object.fromEntries(BUDDY_SHAPES.map((shape) => { const geo = buddyShape(shape); return [shape, { ...geo, scarf: NECK[shape] ?? geo.scarf, ears: shape === 'clover' ? PERKED : geo.ears }]; })) as Record<BuddyShape, BuddyGeometry>;
/** Cuánto se corre el nudo de la bufanda hacia donde mira. */
const KNOT = 2.6;

interface OfficeBuddyProps { avatar: Avatar; size: number; mood: BuddyMood; facing: Facing; pose: Pose; /** Tecleando de espaldas, dónde cae cada mano, en su lienzo de 64. */ hands?: Hands<XY>; ack?: boolean }

/**
 * El `<Buddy>` dentro de la Oficina: la misma mascota, con sus mismas piezas, vista en las cuatro direcciones
 * isométricas. `se` y `ne` se dibujan; `sw` y `nw` son su reflejo. Fuera de la Oficina se usa siempre `<Buddy>`.
 */
export const OfficeBuddy = memo(function OfficeBuddy({ avatar, size, mood, facing, pose, hands, ack }: OfficeBuddyProps) {
  const pid = 'ob' + useId().replace(/\W/g, '');
  const { shape, detail, color } = avatar;
  const geo = FIT[shape] ?? FIT.circle;
  const paint = buddyPaint(avatar, 'large', pid);
  const back = isBack(facing);
  const part = { shape, detail, geo, paint, mood, bust: false };
  const accessory = { detail, geo, paint, color, id: pid };
  const view = { avatar, geo, paint };
  const arms = posedArms(pose, back, avatar, geo, paint, hands);
  // El pie del lado de la cámara queda un poco más abajo.
  const feet = geo.feet && ([['left', -1], ['right', 1]] as const).map(([side, s]) => (
    <g key={side} data-foot={side}>
      <g transform={`translate(${(32 + s * geo.feet! * 0.9 + (back ? 0 : 1)).toFixed(1)} ${(s > 0) === back ? 56 : 54.2})`}>
        {shape === 'egg' ? <path d={CLAW} fill={BEAK} stroke="#A8620F" strokeOpacity="0.7" strokeWidth="0.8" strokeLinejoin="round" /> : <Form d={BOOT} paint={paint} fill={paint.tone.shadow} flat />}
      </g>
    </g>
  ));
  return (
    <svg className="buddy" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" data-shape={shape} data-mood={mood} data-facing={facing} data-pose={pose} data-ack={ack || undefined}>
      <defs><BuddyDefs pid={pid} paint={paint} detail={detail} color={color} metal={detail === 'antenna'} grounded /></defs>
      <g transform={isLeft(facing) ? 'translate(64 0) scale(-1 1)' : undefined}>
        <ellipse data-part="shadow" cx="32" cy="58.4" rx={geo.feet ? 14.6 : 10.5} ry={geo.feet ? 2.7 : 1.9} fill={`url(#${pid}-shadow)`} />
        {feet}
        <g data-rig="">
          <g transform={LEAN[pose]}>
            {arms.behind}
            <g data-head-back=""><BackDetail {...accessory} detail={detail === 'cheeks' && back ? 'none' : detail} /></g>
            {back ? (
              <>
                <Cheek {...view} />
                <BackEars {...view} />
                <BackTorso {...view} />
                <BackScarf avatar={avatar} geo={geo} id={pid} piece="end" />
                {arms.front}
                <BackScarf avatar={avatar} geo={geo} id={pid} piece="wrap" />
                <BackTail {...view} />
                <g data-head=""><BackHead {...view} /><FrontDetail {...accessory} /></g>
              </>
            ) : (
              <>
                {/* `waiting` pasa la cola del Gatito al otro lado: de tres cuartos sale por detrás, no por donde mira. */}
                <g transform={EARS}><BehindLayer {...part} mood="waiting" droop={DROOPS.includes(pose) ? TAIL_DROOP : undefined} /></g>
                <TorsoLayer {...part} turn={CHEST} />
                <NeckDetail {...accessory} turn={{ by: KNOT, piece: 'end' }} />
                {arms.front}
                <NeckDetail {...accessory} turn={{ by: KNOT, piece: 'wrap' }} />
                {arms.held}
                <g data-head="">
                  <HeadLayer {...part} turn={FACE} lead={leadOf(mood)} />
                  <g transform={EYES}><EyesLayer mood={mood} ack={ack} geo={geo} lod="large" /></g>
                  <FrontDetail {...accessory} />
                </g>
              </>
            )}
            {arms.over}
          </g>
        </g>
      </g>
    </svg>
  );
});
