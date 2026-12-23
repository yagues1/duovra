/** `<Buddy>`: 8 formas, 6 detalles y 6 estados legibles quietos, con los IDs guardados intactos (redibujado en 1.0.37). */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { setLocale } from '../../i18n';
import { BUDDY_DETAILS, BUDDY_SHAPES, buddyShape, isValidAvatar, leaderAvatar, type Avatar } from '../../lib/bots/buddy';
import { Buddy, type BuddyMood } from './Buddy';
import { BuddyLookRows, DETAIL_NAME, SHAPE_NAME } from './BuddyPicker';

const MOODS: BuddyMood[] = ['idle', 'working', 'waiting', 'paused', 'error', 'walking'];
const look = (extra: Partial<Avatar> = {}): Avatar => ({ v: 1, shape: 'circle', color: 'lagoon', detail: 'none', ...extra });
const svg = (props: Parameters<typeof Buddy>[0]) => renderToStaticMarkup(<Buddy {...props} />);
/** El dibujo sin IDs ni atributos de estado: solo lo que se ve. */
const drawing = (html: string) => html.replace(/bd[\w-]+/g, '#').replace(/^<svg[^>]*>/, '').replace(/ (?:data|class)[\w-]*="[^"]*"/g, '');

describe('compatibilidad de lo guardado', () => {
  it('conserva los IDs persistidos y acepta avatares antiguos con freckles y cheeks', () => {
    expect(BUDDY_SHAPES).toEqual(['circle', 'capsule', 'arch', 'pebble', 'egg', 'clover', 'triangle', 'wave']);
    expect(BUDDY_DETAILS).toEqual(['none', 'antenna', 'ears', 'tuft', 'freckles', 'cheeks']);
    for (const detail of ['freckles', 'cheeks'] as const) {
      const saved = JSON.parse(`{"v":1,"shape":"wave","color":"plum","detail":"${detail}"}`) as Avatar;
      expect(isValidAvatar(saved)).toBe(true);
      expect(leaderAvatar({ id: 'r', leaderAppearance: saved })).toEqual(saved);
    }
    // `freckles` pinta el halo dorado y `cheeks`, la bufanda con su propio degradado.
    expect(svg({ avatar: look({ detail: 'freckles' }), size: 40 })).toContain('#FFCA47');
    expect(svg({ avatar: look({ detail: 'cheeks' }), size: 40 })).toMatch(/id="[^"]+-scarf"/);
  });

  it('las etiquetas ES/EN describen lo que se dibuja', () => {
    expect(BUDDY_DETAILS.map((d) => DETAIL_NAME[d]())).toEqual(['Sin accesorio', 'Antena', 'Orejitas', 'Brote', 'Halo', 'Bufanda']);
    expect(BUDDY_SHAPES.map((s) => SHAPE_NAME[s]())).toEqual(['Capucha', 'Osito', 'Gatito', 'Mochi', 'Búho', 'Trébol', 'Duende', 'Espíritu']);
    setLocale('en');
    expect(BUDDY_DETAILS.map((d) => DETAIL_NAME[d]())).toEqual(['No accessory', 'Antenna', 'Ears', 'Sprout', 'Halo', 'Scarf']);
    expect(BUDDY_SHAPES.map((s) => SHAPE_NAME[s]())).toEqual(['Hood', 'Bear', 'Kitty', 'Mochi', 'Owl', 'Clover', 'Elf', 'Spirit']);
    const html = renderToStaticMarkup(<BuddyLookRows value={look()} onChange={() => undefined} />);
    expect(html).toContain('aria-label="Scarf"');
  });
  afterEach(() => setLocale('es'));
});

describe('dibujo', () => {
  // Una prueba por forma: 6 detalles × 6 estados × cuerpo entero y busto × 3 tamaños en un solo pintado.
  it.each(BUDDY_SHAPES)('%s: 6 detalles × 6 estados, en cuerpo entero y busto, sin valores rotos ni referencias colgantes', (shape) => {
    const html = renderToStaticMarkup(<>{BUDDY_DETAILS.flatMap((detail) => MOODS.flatMap((mood) => (['full', 'avatar'] as const).flatMap((variant) => [96, 24, 16].map((size) => (
      <Buddy key={detail + mood + variant + size} avatar={look({ shape, detail })} mood={mood} variant={variant} size={size} />)))))}</>);
    expect(html.match(/<svg/g)).toHaveLength(6 * 6 * 2 * 3);
    expect(html).not.toMatch(/NaN|undefined|<title|<filter/);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]), known = new Set(ids);
    expect(known.size).toBe(ids.length);
    expect([...html.matchAll(/url\(#([^)]+)\)/g)].filter(([, ref]) => !known.has(ref))).toEqual([]);
  });

  it('Trébol, Mochi y Espíritu tienen barriga y el copete de Mochi sobresale de la cabeza', () => {
    for (const shape of ['clover', 'pebble', 'wave'] as const) expect(svg({ avatar: look({ shape }), size: 18 })).toContain('data-belly');
    for (const size of [96, 18]) expect(svg({ avatar: look({ shape: 'pebble' }), variant: 'avatar', size })).toContain('data-crest');
    expect(svg({ avatar: look({ shape: 'pebble', detail: 'tuft' }) })).not.toContain('data-crest');
    const geo = buddyShape('pebble');
    const top = Math.min(...geo.head.match(/-?\d+(\.\d+)?/g)!.map(Number).filter((_, i) => i % 2 === 1));
    expect(geo.topY - top).toBeGreaterThan(5);
  });

  it('las instancias que conviven en pantalla no comparten IDs', () => {
    const html = renderToStaticMarkup(<>{BUDDY_SHAPES.flatMap((shape) => MOODS.map((mood) => <Buddy key={shape + mood} avatar={look({ shape, detail: 'cheeks' })} mood={mood} variant="avatar" size={18} />))}</>);
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(48 * 5 + 8); // body, edge, face, scarf y clip; el portátil de `working` añade el metal.
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('accesorios', () => {
  it('el halo y la bufanda se dibujan en dos capas, con el personaje en medio', () => {
    for (const shape of BUDDY_SHAPES) for (const detail of ['freckles', 'cheeks'] as const) {
      const html = svg({ avatar: look({ shape, detail }), size: 96 });
      const [back, body, front] = ['data-layer="back"', 'data-part="body"', 'data-layer="front"'].map((s) => html.indexOf(s));
      expect(back, shape).toBeGreaterThan(0);
      expect(body).toBeGreaterThan(back);
      expect(front).toBeGreaterThan(body);
    }
  });

  it('cada silueta tiene sus propios anclajes', () => {
    expect(new Set(BUDDY_SHAPES.map((s) => { const { crown, halo, scarf } = buddyShape(s); return JSON.stringify([crown, halo, scarf]); })).size).toBe(8);
  });

  it.each(BUDDY_SHAPES)('%s: cambia de dibujo con cada detalle', (shape) => {
    for (const size of [96, 24, 16]) {
      expect(new Set(BUDDY_DETAILS.map((detail) => drawing(svg({ avatar: look({ shape, detail }), variant: 'avatar', size })))).size, `${shape}/${size}`).toBe(6);
    }
  });

  it('la cola del Gatito no deja una esquirla en el busto', () => {
    expect(svg({ avatar: look({ shape: 'arch' }), size: 96 })).toContain('data-part="tail"');
    expect(svg({ avatar: look({ shape: 'arch' }), variant: 'avatar', size: 40 })).not.toContain('data-part="tail"');
  });
});

describe('estados quietos', () => {
  it.each(BUDDY_SHAPES)('%s: cada estado se dibuja distinto a cualquier tamaño, sin depender de la animación', (shape) => {
    for (const variant of ['full', 'avatar'] as const) for (const size of [44, 24, 18]) {
      const seen = MOODS.map((mood) => drawing(svg({ avatar: look({ shape }), variant, size, mood, still: true })));
      expect(new Set(seen).size, `${shape}/${variant}/${size}`).toBe(MOODS.length);
    }
  });

  it('trabajando, esperando y caminando llevan postura, mirada y objeto propios; libre, ninguno', () => {
    const at = (mood: BuddyMood) => svg({ avatar: look(), variant: 'avatar', size: 18, mood });
    expect(at('idle')).not.toMatch(/data-prop|data-sign|data-brow/);
    expect(at('working')).toContain('data-prop="laptop"');
    expect(at('waiting')).toContain('data-prop="hand"');
    expect(at('waiting')).toContain('var(--warning, #e8bf7f)');
    expect(at('walking')).toContain('data-prop="steps"');
    expect(at('walking')).toContain('buddy-eyes-walking');
    expect(at('error')).toContain('var(--danger, #f39ca7)');
    expect(at('paused')).toContain('buddy-eyes-closed');
  });

  it('en un icono no hay boca y los ojos conservan su brillo', () => {
    for (const shape of BUDDY_SHAPES) for (const mood of MOODS) for (const size of [16, 18, 20]) {
      const html = svg({ avatar: look({ shape }), variant: 'avatar', size, mood });
      expect(html).not.toContain('data-mouth');
      expect(html.match(/data-glint/g)?.length ?? 0).toBe(mood === 'paused' ? 0 : 2);
    }
    expect(svg({ avatar: look(), size: 36 })).toContain('data-mouth');
  });

  it('en pequeño pierde la sombra, se ciñe a la silueta y agranda los ojos', () => {
    const eye = (html: string) => Number(/data-eye=""[^>]*? rx="([\d.]+)"/.exec(html)![1]);
    const big = svg({ avatar: look(), size: 96 }), tiny = svg({ avatar: look(), size: 18 });
    expect(big).toContain('data-part="shadow"');
    expect(tiny).not.toContain('data-part="shadow"');
    expect(eye(tiny)).toBeGreaterThan(eye(big) * 1.3);
    expect(Number(/viewBox="[\d.]+ [\d.]+ ([\d.]+)/.exec(tiny)![1])).toBeLessThan(64);
  });
});
