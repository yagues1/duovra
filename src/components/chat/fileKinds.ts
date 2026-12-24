import { File, FileCode2, FileCog, FileImage, FileJson, FileTerminal, FileText, FileType2, type LucideIcon } from 'lucide-react';

const CODE = /^(tsx?|jsx?|mjs|cjs|rs|py|go|java|kt|swift|c|cc|cpp|h|hpp|cs|rb|php|vue|svelte|astro|html?|sql|lua|dart|zig)$/;
const STYLE = /^(css|scss|sass|less|styl)$/;
const DATA = /^(json|jsonc|json5|ya?ml|toml|xml|csv)$/;
const IMAGE = /^(png|jpe?g|gif|webp|svg|ico|bmp|avif)$/;
const SHELL = /^(sh|bash|zsh|ps1|psm1|bat|cmd)$/;
const DOC = /^(md|mdx|markdown|txt|rst|adoc)$/;
const CONFIG = /^(lock|env|ini|cfg|conf|editorconfig|gitignore|gitattributes|npmrc|nvmrc|prettierrc|eslintrc)$/;

/** Icono y tono por extensión (el tono colorea el icono con un matiz sobrio, nunca el nombre). */
export function fileKind(name: string): { Icon: LucideIcon; tone: string } {
  const lower = name.toLowerCase();
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : lower.replace(/^\./, '');
  if (/^(tsx?|mts|cts)$/.test(ext)) return { Icon: FileCode2, tone: 'ts' };
  if (/^(jsx?|mjs|cjs)$/.test(ext)) return { Icon: FileCode2, tone: 'js' };
  if (ext === 'rs') return { Icon: FileCode2, tone: 'rs' };
  if (CODE.test(ext)) return { Icon: FileCode2, tone: 'code' };
  if (STYLE.test(ext)) return { Icon: FileType2, tone: 'style' };
  if (DATA.test(ext)) return { Icon: FileJson, tone: 'data' };
  if (IMAGE.test(ext)) return { Icon: FileImage, tone: 'image' };
  if (SHELL.test(ext)) return { Icon: FileTerminal, tone: 'shell' };
  if (DOC.test(ext)) return { Icon: FileText, tone: 'doc' };
  if (CONFIG.test(ext) || lower.startsWith('.')) return { Icon: FileCog, tone: 'config' };
  return { Icon: File, tone: 'plain' };
}
