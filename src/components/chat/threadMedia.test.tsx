// Imágenes, documentos y visor del hilo (1.0.38), montados sobre el DOM mínimo con las lecturas simuladas.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { all, byLabel, fire, hasLabel, installMiniDom, mountPoint, type Mounted } from '../../test/miniDom';
import type { Attachment, Message } from '../../lib/types';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('../../lib/tauriTransport', () => ({ invoke, listen: vi.fn(async () => () => undefined) }));

installMiniDom();
let wheel: ((event: unknown) => void) | undefined;
Object.assign(globalThis, {
  IntersectionObserver: class { constructor(private run: (entries: unknown[]) => void) {} observe() { this.run([{ isIntersecting: true }]); } disconnect() {} },
});
// Visor de 1128 × 928: con el aire de los controles quedan 1000 × 800 para la imagen ajustada.
const create = document.createElement.bind(document);
document.createElement = ((tag: string) => Object.assign(create(tag), { clientWidth: 1128, clientHeight: 928 })) as never;
Object.assign(globalThis.HTMLElement.prototype, {
  setPointerCapture: () => undefined,
  addEventListener(name: string, run: (event: unknown) => void) { if (name === 'wheel') wheel = run; },
  getBoundingClientRect: () => ({ left: 0, top: 0, right: 1128, bottom: 928, width: 1128, height: 928 }),
});

const { createRoot } = await import('react-dom/client');
const { MessageAttachments, DocumentCard } = await import('./MessageAttachments');
const { Lightbox } = await import('./Lightbox');
const { extensionOf } = await import('../../lib/messageAttachments');
const { invalidateToolImages } = await import('../../lib/toolImageReads');
const { useStore } = await import('../../state/store');
const { setLocale } = await import('../../i18n');

const original = useStore.getState();
let root: { unmount: () => void } | undefined;
let messageId = 0;
const file = (name: string, over: Partial<Attachment> = {}): Attachment => ({ path: `C:\\adjuntos\\${name}`, name, image: /\.(png|jpg)$/.test(name), ...over });
const message = (attachments: Attachment[]) => ({ id: `m${++messageId}`, conversationId: 'c1', role: 'user', attachments, items: null }) as unknown as Message;
const mount = async (node: React.ReactNode) => { const next = createRoot(mountPoint() as unknown as Element); root = next; await act(async () => next.render(node)); await act(async () => undefined); };
const byClass = (name: string) => all(document as never).filter((el) => (el.attributes.class ?? '').split(' ').includes(name));
const picture = () => byClass('lightbox-stage')[0].childNodes[0] as Mounted;
const zoom = () => all(document as never).find((el) => el.nodeName === 'OUTPUT')!.textContent;
const counter = () => byClass('lightbox-count')[0]?.textContent;
const loaded = (width = 2000, height = 1000) => act(async () => { Object.assign(picture(), { naturalWidth: width, naturalHeight: height }); fire(picture(), 'onLoad'); });
const key = (name: string) => act(async () => fire(byClass('lightbox')[0], 'onKeyDown', { key: name }));

beforeEach(() => {
  useStore.setState({ conversations: [{ id: 'c1', projectId: 'p1' } as never], activeConversationId: 'c1', activeProjectId: 'p1' });
  invoke.mockImplementation(async (command: string, args: Record<string, unknown>) => (command === 'message_attachments_info'
    ? [{ size: 9e5, width: 1600, height: 900 }, { size: 1_843_000 }, {}, { directory: true }] : { dataUrl: `${args.thumbnail ? 'mini' : 'original'}:${args.index}` }));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  invalidateToolImages();
  invoke.mockReset();
  setLocale('es');
  useStore.setState(original);
});

describe('adjuntos de un mensaje', () => {
  it('las imágenes son miniaturas limpias y los documentos, tarjetas con tipo, nombre, extensión y tamaño', async () => {
    await mount(<MessageAttachments message={message([file('foto.png'), file('Informe.pdf'), file('perdido.csv'), file('carpeta')])} root="C:\\p" />);
    expect(byClass('tool-image')).toHaveLength(1);
    expect(byClass('tool-image')[0].textContent).toBe('');
    expect((byClass('tool-image-open')[0].childNodes[0] as Mounted).attributes.src).toBe('mini:0');
    const cards = byClass('doc-card').map((card) => (card.childNodes as Mounted[]).slice(1).map((el) => el.textContent));
    expect(cards).toEqual([['Informe.pdf', 'PDF · 1.8 MB'], ['perdido.csv', 'CSV'], ['carpeta', 'Carpeta']]);
    expect(all(document as never).filter((el) => el.hasAttribute('title'))).toEqual([]);
  });

  it('una imagen que ya no está en el disco pasa a ser su tarjeta', async () => {
    invoke.mockImplementation(async (command: string) => { if (command === 'message_attachment_read') throw new Error('no está'); return [{}]; });
    await mount(<MessageAttachments message={message([file('foto.png')])} root="C:\\p" />);
    expect(byClass('tool-image')).toHaveLength(0);
    expect(byClass('doc-card')[0].textContent).toBe('foto.pngPNG');
  });

  it('solo se abren los documentos del proyecto, con la aplicación del sistema', async () => {
    await mount(<><DocumentCard attachment={file('a.ts', { projectReference: true })} root="C:\\p" /><DocumentCard attachment={file('b.ts')} root="C:\\p" /></>);
    expect(byClass('doc-card').map((el) => el.nodeName)).toEqual(['BUTTON', 'DIV']);
    expect(hasLabel('Abrir a.ts con la aplicación del sistema')).toBe(true);
  });

  it('la extensión sale del nombre solo si es una extensión', () => {
    expect(['a.PDF', 'copia.tar.gz', 'LICENSE', '.env', 'nota. final larga'].map(extensionOf)).toEqual(['PDF', 'GZ', '', '', '']);
  });

  it('al pulsar una miniatura el visor recorre las imágenes del mensaje, con el original de cada una', async () => {
    await mount(<MessageAttachments message={message([file('a.png'), file('doc.pdf'), file('b.png'), file('c.png')])} root="C:\\p" />);
    await act(async () => fire(byLabel('Ampliar imagen: b.png'), 'onClick'));
    await act(async () => undefined);
    expect(counter()).toBe('2 / 3');
    expect(picture().attributes.src).toBe('original:2');
    await act(async () => fire(byLabel('Imagen siguiente'), 'onClick'));
    await act(async () => undefined);
    expect([counter(), picture().attributes.src]).toEqual(['3 / 3', 'original:3']);
    await act(async () => fire(byLabel('Cerrar'), 'onClick'));
    expect(byClass('lightbox')).toHaveLength(0);
  });
});

describe('visor', () => {
  const onIndex = vi.fn(), onClose = vi.fn();
  const open = async (index = 1, count = 4) => {
    onIndex.mockClear(); onClose.mockClear();
    await mount(<Lightbox images={Array.from({ length: count }, (_, i) => ({ key: String(i), alt: `Imagen ${i}` }))} index={index} load={async (i) => `original:${i}`} onIndex={onIndex} onClose={onClose} />);
    await loaded();
  };

  it('no lleva título ni marco: imagen, contador, flechas y zoom', async () => {
    await open();
    expect(byClass('lightbox')[0].textContent).toBe('2 / 450 %100%Ajustar');
    await act(async () => root?.unmount());
    await open(0, 1);
    expect(counter()).toBeUndefined();
    expect(hasLabel('Imagen siguiente')).toBe(false);
  });

  it('botones, teclado, rueda y doble clic cambian el zoom, y Ajustar vuelve', async () => {
    await open();
    await act(async () => fire(byLabel('Acercar'), 'onClick'));
    expect(zoom()).toBe('70 %');
    await key('1');
    expect(zoom()).toBe('100 %');
    await act(async () => wheel?.({ deltaY: -100, deltaMode: 0, ctrlKey: false, clientX: 700, clientY: 400, preventDefault: () => undefined }));
    expect(parseInt(zoom())).toBeGreaterThan(100);
    await act(async () => fire(byLabel('Ajustar'), 'onClick'));
    expect(zoom()).toBe('50 %');
    expect(byLabel('Alejar').hasAttribute('disabled')).toBe(true);
    const stage = byClass('lightbox-stage')[0];
    await act(async () => fire(stage, 'onDoubleClick', { clientX: 564, clientY: 464 }));
    expect(zoom()).toBe('100 %');
    await act(async () => fire(stage, 'onDoubleClick', { clientX: 564, clientY: 464 }));
    expect(zoom()).toBe('50 %');
  });

  it('ampliada se arrastra sin salirse, y soltar no cierra el visor', async () => {
    await open();
    const stage = byClass('lightbox-stage')[0];
    await key('1');
    await act(async () => fire(stage, 'onPointerDown', { button: 0, pointerId: 1, clientX: 500, clientY: 400 }));
    await act(async () => fire(stage, 'onPointerMove', { pointerId: 1, clientX: 450, clientY: 390 }));
    expect(String(picture().style.transform)).toContain('translate(-50px, -10px) scale(1)');
    await act(async () => fire(stage, 'onPointerMove', { pointerId: 1, clientX: -5000, clientY: 400 }));
    expect(String(picture().style.transform)).toContain('translate(-436px, 0px)');
    await act(async () => { fire(stage, 'onPointerUp', { pointerId: 1 }); fire(stage, 'onClick', { clientX: 5, clientY: 5 }); });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('← y → recorren sin pasarse de los extremos; Escape y el clic fuera cierran', async () => {
    await open(0);
    await key('ArrowLeft');
    expect(onIndex).not.toHaveBeenCalled();
    await key('ArrowRight');
    expect(onIndex).toHaveBeenCalledExactlyOnceWith(1);
    await act(async () => fire(byClass('lightbox')[0], 'onCancel'));
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => { const stage = byClass('lightbox-stage')[0]; fire(stage, 'onPointerDown', { button: 0, pointerId: 1 }); fire(stage, 'onClick', { clientX: 5, clientY: 5 }); });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('en inglés conserva los nombres accesibles', async () => {
    setLocale('en');
    await open();
    for (const label of ['Image viewer', 'Previous image', 'Next image', 'Zoom in', 'Zoom out', 'Actual size', 'Close', 'Image 2 of 4']) expect(hasLabel(label), label).toBe(true);
  });
});
