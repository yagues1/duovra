// DOM mínimo para montar componentes reales con `react-dom/client` en el entorno `node` de Vitest.
// El renderizado en servidor no ejecuta efectos ni vuelve a renderizar, así que no detecta un bucle de
// `useSyncExternalStore`, un Hook tras un `return` ni la pérdida de un borrador. No sustituye a un
// navegador: no hay estilos, medidas ni propagación de eventos; los manejadores se llaman uno a uno.
type Listener = (event: unknown) => void;

class MiniNode {
  childNodes: MiniNode[] = [];
  parentNode: MiniNode | null = null;
  nodeValue: string | null = null;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  constructor(readonly nodeType: number, readonly nodeName: string) {}
  get ownerDocument() { return globalThis.document; }
  get firstChild(): MiniNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): MiniNode | null { return this.childNodes.at(-1) ?? null; }
  get nextSibling(): MiniNode | null { return this.parentNode?.childNodes[this.parentNode.childNodes.indexOf(this) + 1] ?? null; }
  get parentElement() { return this.parentNode; }
  get isConnected(): boolean { return this === (globalThis.document as unknown) || !!this.parentNode?.isConnected; }
  get textContent(): string { return this.nodeType === 3 ? this.nodeValue ?? '' : this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(text: string) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    if (text) this.appendChild(textNode(text));
  }
  insertBefore(node: MiniNode, before: MiniNode | null) {
    node.parentNode?.removeChild(node);
    const at = before ? this.childNodes.indexOf(before) : this.childNodes.length;
    this.childNodes.splice(at, 0, node);
    node.parentNode = this;
    return node;
  }
  appendChild(node: MiniNode) { return this.insertBefore(node, null); }
  append(...nodes: MiniNode[]) { for (const node of nodes) this.appendChild(node); }
  remove() { this.parentNode?.removeChild(this); }
  removeChild(node: MiniNode) {
    this.childNodes.splice(this.childNodes.indexOf(node), 1);
    node.parentNode = null;
    return node;
  }
  contains(node: MiniNode | null): boolean { return !!node && (node === this || this.contains(node.parentNode)); }
  addEventListener(_type: string, _listener: Listener) {}
  removeEventListener(_type: string, _listener: Listener) {}
}

class MiniElement extends MiniNode {
  attributes: Record<string, string> = {};
  dataset: Record<string, string> = {};
  style: Record<string, unknown> = { setProperty: () => undefined, removeProperty: () => undefined };
  value = '';
  type = '';
  classList = { add: () => undefined, remove: () => undefined, toggle: () => false, contains: () => false };
  scrollTop = 0;
  scrollHeight = 0;
  clientHeight = 0;
  offsetWidth = 0;
  offsetHeight = 0;
  constructor(tag: string) { super(1, tag.toUpperCase()); }
  get tagName() { return this.nodeName; }
  get children() { return this.childNodes.filter((node) => node instanceof MiniElement); }
  /** React rellena así el valor inicial de un `textarea`. */
  set defaultValue(text: string) { if (this.nodeName === 'TEXTAREA') this.textContent = text; }
  get options() { return [] as unknown[]; }
  get selectionStart() { return this.value.length; }
  get selectionEnd() { return this.value.length; }
  setSelectionRange() {}
  setAttribute(name: string, value: unknown) { this.attributes[name] = String(value); }
  removeAttribute(name: string) { delete this.attributes[name]; }
  getAttribute(name: string) { return this.attributes[name] ?? null; }
  toggleAttribute(name: string, on = !this.hasAttribute(name)) { if (on) this.setAttribute(name, ''); else this.removeAttribute(name); return on; }
  hasAttribute(name: string) { return name in this.attributes; }
  getBoundingClientRect() { return { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 }; }
  matches() { return false; }
  closest() { return null; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  scrollIntoView() {}
  scrollTo() {}
  select() {}
  showModal() {}
  close() {}
  focus() { doc().activeElement = this; }
  /** Como el navegador: si tenía el foco, `onBlur` se ejecuta antes de que `blur()` devuelva. */
  blur() {
    if (doc().activeElement !== this) return;
    doc().activeElement = doc().body;
    fire(this, 'onBlur');
  }
}

class MiniDocument extends MiniNode {
  documentElement = new MiniElement('html');
  body = new MiniElement('body');
  activeElement: MiniElement = this.body;
  visibilityState = 'visible';
  constructor() {
    super(9, '#document');
    this.appendChild(this.documentElement);
    this.documentElement.appendChild(this.body);
  }
  get defaultView() { return globalThis.window; }
  createElement(tag: string) { return new MiniElement(tag); }
  createElementNS(_ns: string, tag: string) { return new MiniElement(tag); }
  createTextNode(text: string) { return textNode(text); }
  createComment(text: string) { const node = new MiniNode(8, '#comment'); node.nodeValue = text; return node; }
  getElementById(id: string) { return all(this).find((el) => el.attributes.id === id) ?? null; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
  hasFocus() { return true; }
}

class MiniFragment extends MiniNode { constructor() { super(11, '#document-fragment'); } }

const doc = () => globalThis.document as unknown as MiniDocument;
function textNode(text: string) { const node = new MiniNode(3, '#text'); node.nodeValue = text; return node; }

class MiniObserver { observe() {} unobserve() {} disconnect() {} }

/** Instala los globales que consulta React. Llamar antes de importar `react-dom/client`. */
export function installMiniDom() {
  const view = globalThis as unknown as Record<string, unknown>;
  Object.assign(view, {
    window: globalThis, HTMLElement: MiniElement, Element: MiniElement, Node: MiniNode, DocumentFragment: MiniFragment, HTMLIFrameElement: class {},
    HTMLFormElement: class {}, HTMLSelectElement: class { get value() { return ''; } set value(_value: string) { /* Radix solo sincroniza su select oculto */ } }, HTMLInputElement: class {}, HTMLTextAreaElement: class {},
    ResizeObserver: MiniObserver, MutationObserver: MiniObserver, IntersectionObserver: MiniObserver,
    requestAnimationFrame: (run: () => void) => setTimeout(run, 0), cancelAnimationFrame: clearTimeout,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    matchMedia: () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }),
    addEventListener: () => undefined, removeEventListener: () => undefined, dispatchEvent: () => true,
    innerWidth: 1440, innerHeight: 900, devicePixelRatio: 1, IS_REACT_ACT_ENVIRONMENT: true,
  });
  view.document = new MiniDocument();
}

export type Mounted = MiniElement;

export function all(node: MiniNode): MiniElement[] {
  return node.childNodes.flatMap((child) => [...(child instanceof MiniElement ? [child] : []), ...all(child)]);
}

function reactProps(el: MiniElement): Record<string, unknown> {
  const key = Object.keys(el).find((name) => name.startsWith('__reactProps$'));
  return key ? (el as unknown as Record<string, Record<string, unknown>>)[key] : {};
}

/** Primer elemento con ese `aria-label` o, si no tiene, con ese texto exacto. Falla si no existe. */
export function byLabel(label: string, root: MiniNode = doc()): MiniElement {
  const found = all(root).find((el) => el.attributes['aria-label'] === label)
    ?? all(root).findLast((el) => el.textContent.trim() === label);
  if (!found) throw new Error(`No se encuentra «${label}» en: ${doc().body.textContent.slice(0, 400)}`);
  return found;
}

export const hasLabel = (label: string) => all(doc()).some((el) => el.attributes['aria-label'] === label);

/** Llama al manejador de React del elemento con un evento mínimo. */
export function fire(el: MiniElement, handler: string, patch: Record<string, unknown> = {}) {
  const run = reactProps(el)[handler] as Listener | undefined;
  run?.({ target: el, currentTarget: el, nativeEvent: {}, preventDefault: () => undefined, stopPropagation: () => undefined, ...patch });
}

/** Escribe en un campo controlado como lo haría el usuario. */
export function type(el: MiniElement, value: string) {
  el.value = value;
  fire(el, 'onChange');
}

export const mountPoint = () => doc().body.appendChild(new MiniElement('div')) as MiniElement;
