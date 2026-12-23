/** Escena `?escena=imagenes` del IPC simulado: un mensaje con imágenes y documentos, y capturas del agente. */
const now = Date.now();
const SIZES: [number, number][] = [[1920, 1080], [1080, 1440], [1440, 900], [2400, 800]];
const PALETTES = [['#16324f', '#5fb3c9'], ['#41295a', '#e88f9c'], ['#1f4037', '#a8d08d'], ['#4a2c1a', '#f0c27b']];
const A = 'C:\\Users\\Demo\\Adjuntos\\';
const FILES: [string, number | null][] = [['captura-inicio.png', null], ['móvil.jpg', null], ['Informe trimestral de resultados y previsiones 2026.pdf', 1_843_000],
  ['panel.webp', null], ['cabecera.png', null], ['ventas.csv', 48_200], ['LICENSE', 1_070]];

const picture = (n: number) => {
  const [w, h] = SIZES[n % 4], [a, b] = PALETTES[n % 4];
  const dots = Array.from({ length: 9 }, (_, i) => `<circle cx="${(w / 10) * (i + 1)}" cy="${h * (0.3 + 0.4 * ((i * 7) % 5) / 5)}" r="${h / 16}" fill="#fff" fill-opacity="${0.12 + (i % 3) * 0.1}"/>`).join('');
  return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/>${dots}<text x="50%" y="54%" fill="#fff" font-family="sans-serif" font-size="${h / 5}" text-anchor="middle">${n + 1}</text></svg>`);
};
const isImage = (name: string) => /\.(png|jpe?g|webp)$/.test(name);
const imageNumber = (index: number) => FILES.slice(0, index).filter(([name]) => isImage(name)).length;

const base = { effort: null, items: null, status: 'done', error: null, usage: null, contextNote: null, attachments: null };
export const imageMessages = [
  { ...base, id: 'im1', conversationId: 'c1', seq: 1, role: 'user', agent: 'claude', model: null, content: 'Compara estas pantallas con el informe y dime qué cambiarías.', createdAt: now - 90_000, completedAt: null,
    attachments: FILES.map(([name]) => ({ path: A + name, name, image: isImage(name) })) },
  { ...base, id: 'im2', conversationId: 'c1', seq: 2, role: 'assistant', agent: 'claude', model: 'claude-haiku-5-5', effort: 'medium', createdAt: now - 80_000, completedAt: now - 60_000,
    content: 'La cabecera pesa demasiado frente al contenido. La reduciría un tercio.', usage: { source: 'claude', inputTokens: 137_513, freshInputTokens: 6, cachedInputTokens: 108_472, cacheWriteInputTokens: 29_035, outputTokens: 322 },
    items: [0, 1].map((group) => ({ id: `it${group}`, kind: 'tool', tool: 'Read', title: 'Read', status: 'completed', durationMs: 400,
      artifacts: [0, 1].map((n) => ({ id: `art${group * 2 + n}`, mime: 'image/png', width: SIZES[group * 2 + n][0], height: SIZES[group * 2 + n][1], provenance: 'opened' })) })) },
];
export const attachmentInfo = () => FILES.map(([name, size], i) => (isImage(name) ? { size: 240_000, width: SIZES[imageNumber(i)][0], height: SIZES[imageNumber(i)][1] } : { size }));
export const attachmentImage = (index: number) => ({ dataUrl: picture(imageNumber(index)) });
export const artifactImage = (id: string) => ({ dataUrl: picture(Number(id.slice(3)) || 0) });
