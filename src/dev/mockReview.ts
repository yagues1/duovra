// Escena `?escena=revision` (Bloque C, 1.0.38): dos turnos con pasos agrupados, un comando que falla, uno
// rechazado, Markdown completo y varios archivos con su diff, para revisar el chat y las tres vistas de
// Workbench. Datos inventados: no representa la salida de ningún proveedor.
const now = Date.now();
const P = 'C:\\Users\\Demo\\Proyectos\\Demo';
const at = (minutes: number) => now - minutes * 60_000;
const base = { conversationId: 'c1', status: 'done', error: null, usage: null, contextNote: null, attachments: null, effort: null, model: null, items: null };

const CARRITO = `--- a/src/carrito.ts
+++ b/src/carrito.ts
@@ -1,15 +1,18 @@
 import { formato } from './formato';
+import { redondea } from './moneda';
 
 export interface Linea {
   producto: string;
   precio: number;
   cantidad: number;
+  /** Entre 0 y 1. Sin descuento, se omite. */
+  descuento?: number;
 }
 
+const neto = (linea: Linea) => redondea(linea.precio * linea.cantidad * (1 - (linea.descuento ?? 0)));
+
 export function total(lineas: Linea[]) {
-  let suma = 0;
-  for (const linea of lineas) suma += linea.precio * linea.cantidad;
-  return suma;
+  return redondea(lineas.reduce((suma, linea) => suma + neto(linea), 0));
 }
 
 export function resumen(lineas: Linea[]) {
@@ -22,5 +30,5 @@ export function resumen(lineas: Linea[]) {
   return lineas.map((linea) => ({
     producto: linea.producto,
-    importe: formato(linea.precio * linea.cantidad),
+    importe: formato(neto(linea)),
   }));
 }
`;
const MONEDA = `--- /dev/null
+++ b/src/moneda.ts
@@ -0,0 +1,4 @@
+/** Redondea a céntimos sin arrastrar el error binario de los decimales. */
+export function redondea(importe: number) {
+  return Math.round((importe + Number.EPSILON) * 100) / 100;
+}
`;
const PRUEBAS = `--- a/src/carrito.test.ts
+++ b/src/carrito.test.ts
@@ -8,4 +8,12 @@ describe('total', () => {
   it('suma las líneas', () => {
     expect(total([{ producto: 'Taza', precio: 12.5, cantidad: 2 }])).toBe(25);
   });
+
+  it('aplica el descuento de cada línea', () => {
+    expect(total([{ producto: 'Taza', precio: 12.5, cantidad: 2, descuento: 0.1 }])).toBe(22.5);
+  });
+
+  it('no arrastra decimales', () => {
+    expect(total([{ producto: 'Pin', precio: 0.1, cantidad: 3 }])).toBe(0.3);
+  });
 });
`;
const LEEME = `--- a/README.md
+++ b/README.md
@@ -3,3 +3,5 @@
 Calcula el importe de una compra.
 
-Los precios se suman sin redondear.
+Los precios se redondean a céntimos. Cada línea admite un \`descuento\` entre 0 y 1.
+
+Ejecuta las pruebas con \`npm test\`.
`;

const FALLO = ` RUN  v4.1.2 ${P}

 ❯ src/carrito.test.ts (3 tests | 1 failed) 14ms
   ✓ total > suma las líneas 2ms
   ✓ total > aplica el descuento de cada línea 1ms
   × total > no arrastra decimales 6ms

AssertionError: expected 0.30000000000000004 to be 0.3

- Expected
+ Received

- 0.3
+ 0.30000000000000004

 ❯ src/carrito.test.ts:17:71

 Test Files  1 failed (1)
      Tests  1 failed | 2 passed (3)
   Duration  612ms
`;
const BIEN = ` RUN  v4.1.2 ${P}

 ✓ src/carrito.test.ts (3 tests) 9ms

 Test Files  1 passed (1)
      Tests  3 passed (3)
   Duration  588ms
`;

const RESPUESTA = `El total ya aplica el descuento de cada línea y redondea a céntimos.

## Qué cambia

- \`total\` y \`resumen\` parten del mismo importe neto, así que nunca muestran cifras distintas.
- El redondeo vive en \`src/moneda.ts\`, por si otra pantalla lo necesita.
- El descuento es opcional: los carritos guardados siguen funcionando sin tocarlos.

| Caso | Antes | Ahora |
| --- | ---: | ---: |
| 2 tazas a 12,50 € | 25,00 € | 25,00 € |
| 2 tazas con un 10 % | no admitido | 22,50 € |
| 3 pines a 0,10 € | 0,30000000000000004 € | 0,30 € |

### Cómo se calcula

\`\`\`ts
const neto = (linea: Linea) =>
  redondea(linea.precio * linea.cantidad * (1 - (linea.descuento ?? 0)));

export function total(lineas: Linea[]) {
  return redondea(lineas.reduce((suma, linea) => suma + neto(linea), 0));
}
\`\`\`

Las tres pruebas pasan. No he publicado la versión porque rechazaste ese paso; puedes revisar el resultado en \`README.md\` y el icono nuevo en \`assets/taza.svg\`.`;

export const reviewMessages = [
  { ...base, id: 'r1', seq: 1, role: 'user', agent: 'codex', content: '¿Dónde se calcula el total del carrito?', createdAt: at(26), completedAt: null },
  { ...base, id: 'r2', seq: 2, role: 'assistant', agent: 'codex', model: 'gpt-6-luna', effort: 'high', content: 'En `src/carrito.ts`, dentro de `total`. Suma precio por cantidad y no redondea.',
    items: [
      { id: 'a1', kind: 'command', status: 'completed', command: 'rg -n "total\\(" src', output: 'src/carrito.ts:9:export function total(lineas: Linea[]) {\nsrc/pantalla.tsx:31:      <strong>{formato(total(lineas))}</strong>\n', exitCode: 0, durationMs: 180, cwd: P, startedAt: at(26) },
      { id: 'a2', kind: 'text', status: 'completed', text: 'En `src/carrito.ts`, dentro de `total`. Suma precio por cantidad y no redondea.' },
    ], usage: { inputTokens: 5400, outputTokens: 120, durationMs: 9_400 }, createdAt: at(26), completedAt: at(25) },
  { ...base, id: 'r3', seq: 3, role: 'user', agent: 'claude', createdAt: at(8), completedAt: null, contextNote: { mode: 'shared', messages: 2, agents: ['codex'] },
    content: 'Añade un descuento opcional por línea y arregla los decimales del total.\n\nQue no cambie nada en los carritos que ya están guardados, y añade pruebas para los dos casos.' },
  { ...base, id: 'r4', seq: 4, role: 'assistant', agent: 'claude', model: 'claude-haiku-5-5', effort: 'medium', content: RESPUESTA,
    items: [
      { id: 'b1', kind: 'reasoning', status: 'completed', text: 'El total suma en coma flotante y no redondea. Conviene separar el importe neto de cada línea para que `total` y `resumen` no diverjan.', durationMs: 6_000 },
      { id: 'b2', kind: 'tool', tool: 'Read', status: 'completed', input: { file_path: `${P}\\src\\carrito.ts` }, durationMs: 40 },
      { id: 'b3', kind: 'command', status: 'completed', command: 'git log --oneline -5 -- src/carrito.ts', output: '4f1c2ab feat: resumen del carrito\n90be771 feat: total del carrito\n', exitCode: 0, durationMs: 95, cwd: P, startedAt: at(7.8) },
      { id: 'b4', kind: 'file_change', status: 'completed', durationMs: 60, changes: [{ path: `${P}\\src\\carrito.ts`, kind: 'update', diff: CARRITO }, { path: `${P}\\src\\moneda.ts`, kind: 'add', diff: MONEDA }] },
      { id: 'b5', kind: 'text', status: 'completed', text: 'El cálculo está hecho. Añado las pruebas y las ejecuto.' },
      { id: 'b6', kind: 'file_change', status: 'completed', durationMs: 50, changes: [{ path: `${P}\\src\\carrito.test.ts`, kind: 'update', diff: PRUEBAS }] },
      { id: 'b7', kind: 'command', status: 'failed', command: 'npm test -- src/carrito.test.ts', description: 'Ejecutar las pruebas del carrito', output: FALLO, exitCode: 1, durationMs: 3_400, cwd: P, startedAt: at(7) },
      { id: 'b8', kind: 'reasoning', status: 'completed', text: 'Falta redondear la suma, no solo cada línea.', durationMs: 3_000 },
      { id: 'b9', kind: 'file_change', status: 'completed', durationMs: 45, changes: [{ path: `${P}\\README.md`, kind: 'update', diff: LEEME }] },
      { id: 'b10', kind: 'command', status: 'completed', command: 'npm test -- src/carrito.test.ts', description: 'Repetir las pruebas del carrito', output: BIEN, exitCode: 0, durationMs: 3_100, cwd: P, startedAt: at(6.5) },
      { id: 'b11', kind: 'command', status: 'declined', command: 'npm publish --access public', description: 'Publicar el paquete', output: '', exitCode: null, durationMs: null, cwd: P, startedAt: at(6.2) },
      { id: 'b12', kind: 'text', status: 'completed', text: RESPUESTA },
    ], usage: { inputTokens: 38_200, freshInputTokens: 6_100, cachedInputTokens: 32_100, outputTokens: 1_840, costUsd: 0.021, durationMs: 134_000 }, createdAt: at(8), completedAt: at(6) },
];

export const reviewGit = [
  { path: 'src/carrito.ts', index: '.', worktree: 'M' },
  { path: 'src/carrito.test.ts', index: '.', worktree: 'M' },
  { path: 'README.md', index: 'M', worktree: '.' },
  { path: 'src/moneda.ts', index: '.', worktree: '?' },
  { path: 'assets/taza.svg', index: '.', worktree: '?' },
];

const TAZA = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 200" width="240" height="200">
  <path d="M50 60h110v70a40 40 0 0 1-40 40H90a40 40 0 0 1-40-40z" fill="#d9dcd6"/>
  <path d="M160 78h14a26 26 0 0 1 0 52h-14" fill="none" stroke="#d9dcd6" stroke-width="12"/>
  <path d="M84 44c-8-10 8-14 0-26M112 44c-8-10 8-14 0-26" fill="none" stroke="#c6f36b" stroke-width="6" stroke-linecap="round"/>
</svg>
`;
const DOCUMENTO = `# Carrito

Calcula el importe de una compra.

Los precios se redondean a céntimos. Cada línea admite un \`descuento\` entre 0 y 1.

Ejecuta las pruebas con \`npm test\`.

## Uso

\`\`\`ts
import { total } from './src/carrito';

total([{ producto: 'Taza', precio: 12.5, cantidad: 2, descuento: 0.1 }]); // 22.5
\`\`\`

## Límites

1. No convierte entre monedas.
2. Los impuestos se aplican al pagar, no aquí.
3. Un descuento mayor que 1 daría un importe negativo: valídalo en el formulario.

| Archivo | Para qué |
| --- | --- |
| \`src/carrito.ts\` | Líneas, total y resumen |
| \`src/moneda.ts\` | Redondeo a céntimos |
`;
const CODIGO = `import { formato } from './formato';
import { redondea } from './moneda';

export interface Linea {
  producto: string;
  precio: number;
  cantidad: number;
  /** Entre 0 y 1. Sin descuento, se omite. */
  descuento?: number;
}

const neto = (linea: Linea) => redondea(linea.precio * linea.cantidad * (1 - (linea.descuento ?? 0)));

export function total(lineas: Linea[]) {
  return redondea(lineas.reduce((suma, linea) => suma + neto(linea), 0));
}

export function resumen(lineas: Linea[]) {
  return lineas.map((linea) => ({
    producto: linea.producto,
    importe: formato(neto(linea)),
  }));
}
`;

const FILES: Record<string, string> = {
  'README.md': DOCUMENTO, 'assets/taza.svg': TAZA, 'src/carrito.ts': CODIGO,
  'src/moneda.ts': MONEDA.split('\n').filter((l) => /^\+[^+]/.test(l)).map((l) => l.slice(1)).join('\n') + '\n',
};

/** Archivo de la escena, con la forma de `workspace_read`. */
export function reviewFile(path: string) {
  const relative = path.replace(P + '\\', '').replaceAll('\\', '/').replace(/^\.\//, '');
  const content = FILES[relative];
  if (content == null) throw new Error('El archivo ya no existe.');
  return { path: `${P}\\${relative.replaceAll('/', '\\')}`, relative, revision: null, size: content.length, truncated: false, binary: false, content };
}

export function reviewDiff(path: string) {
  const known: Record<string, string> = { 'src/carrito.ts': CARRITO, 'src/carrito.test.ts': PRUEBAS, 'src/moneda.ts': MONEDA, 'README.md': LEEME };
  const added = TAZA.trimEnd().split('\n');
  return { diff: known[path] ?? `--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${added.length} @@\n${added.map((l) => '+' + l).join('\n')}\n`, limited: false };
}
