import { ExternalLink, Link2 } from 'lucide-react';
import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { api, errorText } from '../../lib/ipc';
import { basename, relativeTo } from '../../lib/format';
import { changeInfo } from '../../lib/changes';
import { useStore } from '../../state/store';
import { CopyButton } from '../chat/Markdown';
import { ChangeStats } from '../panel/ChangeStats';
import { fileKind } from '../panel/fileKinds';
import { WindowedList } from '../panel/WindowedList';
import { beginWorkbenchDrag, mentionInChat } from '../../lib/workbenchDrag';
import type { TouchedFile } from './model';
import { useSize } from './useDesk';
import { tr } from '../../i18n';

const ROW = 30;
/** Desde este ancho la lista y el detalle van uno al lado del otro. */
const SIDE_BY_SIDE = 760;

/**
 * Lista arriba y detalle debajo, o en dos columnas si el panel es ancho: el mismo armazón para Cambios y
 * Salidas. El detalle se queda con todo el espacio que no necesita la lista. Flechas arriba y abajo
 * recorren la lista sin soltar el teclado.
 */
export function ListDetail<T>({ items, selected, onSelect, row, label, children }: {
  items: T[]; selected: number; onSelect: (index: number) => void; row: (item: T, index: number) => ReactNode; label: string; children: ReactNode;
}) {
  const { ref, width, height } = useSize<HTMLDivElement>();
  const list = useRef<HTMLDivElement>(null);
  const wide = width >= SIDE_BY_SIDE;
  const room = wide ? Math.max(ROW, height - 12) : Math.max(ROW * 3, Math.min(ROW * 7, Math.round(height * .36)));
  const move = (event: KeyboardEvent) => {
    const next = event.key === 'ArrowDown' ? selected + 1 : event.key === 'ArrowUp' ? selected - 1
      : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : -1;
    if (next < 0 || next >= items.length || !(event.target as HTMLElement).closest('button')) return;
    event.preventDefault();
    onSelect(next);
    requestAnimationFrame(() => {
      const scroller = list.current?.querySelector<HTMLElement>('.windowed-list');
      if (scroller && (next * ROW < scroller.scrollTop || (next + 1) * ROW > scroller.scrollTop + scroller.clientHeight)) scroller.scrollTop = next * ROW - scroller.clientHeight / 2;
      requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-window-row="${next}"] button`)?.focus({ preventScroll: true }));
    });
  };
  return <div ref={ref} className="desk-split" data-wide={wide || undefined}>
    <div ref={list} className="desk-list" onKeyDown={move}>
      <WindowedList items={items} rowHeight={ROW} height={room} label={label} render={row} />
    </div>
    <div className="desk-detail">{children}</div>
  </div>;
}

/**
 * Fila de archivo: icono, nombre, carpeta y cifras. Una sola línea; el nombre es lo último en recortarse.
 * Arrastrada sobre la conversación, menciona el archivo en el borrador.
 */
export function FileRow({ path, root, current, onClick, children }: { path: string; root?: string; current?: boolean; onClick: () => void; children?: ReactNode }) {
  const relative = relativeTo(path, root).replaceAll('\\', '/');
  const name = basename(relative);
  const folder = relative.slice(0, Math.max(0, relative.length - name.length - 1));
  const { Icon, tone } = fileKind(name);
  return <button type="button" className="desk-row" aria-current={current || undefined} onClick={onClick}
    onPointerDown={(event) => beginWorkbenchDrag(event, relative, name, mentionInChat)}>
    <Icon size={14} aria-hidden className="desk-ic" data-tone={tone} />
    <span className="desk-name">{name}</span>
    {folder && <span className="desk-folder">{folder}</span>}
    <span className="desk-figures">{children}</span>
  </button>;
}

/** Abre un archivo fuera de Duovra. El backend decide cómo: nunca ejecuta lo que un agente haya escrito. */
export function openOutside(projectId: string, path: string) {
  const { toast } = useStore.getState();
  void api.openExternal(projectId, path).then(
    (how) => { if (how === 'reveal') toast(tr('Se muestra en su carpeta: abrir este tipo de archivo podría ejecutarlo.')); },
    (error) => toast(errorText(error), 'error'),
  );
}

export function OpenOutsideButton({ projectId, path }: { projectId: string; path: string }) {
  return <button type="button" className="btn-icon" aria-label={tr('Abrir {name} en el editor del sistema', { name: basename(path) })} onClick={() => openOutside(projectId, path)}>
    <ExternalLink size={14} aria-hidden />
  </button>;
}

/** Copiar la ruta lleva su propio icono para no confundirse con copiar el contenido. */
export function CopyPathButton({ path }: { path: string }) {
  return <CopyButton text={path} label={tr('Copiar ruta')} announcement={tr('Ruta copiada')} icon={<Link2 size={14} aria-hidden />} />;
}

/** Estado vacío: una línea que dice por qué y, si los hay, los últimos archivos tocados. */
export function DeskEmpty({ text, touched, root, open, children }: { text: string; touched: readonly TouchedFile[]; root?: string; open: (file: TouchedFile) => void; children?: ReactNode }) {
  return <div className="desk-empty">
    <p>{text}</p>
    {children}
    {touched.length > 0 && <section aria-label={tr('Últimos archivos tocados')}>
      <h3>{tr('Últimos archivos tocados')}</h3>
      {touched.map((file) => <FileRow key={file.change.path} path={file.change.path} root={root} onClick={() => open(file)}>
        <ChangeStats info={changeInfo(file.change)} />
      </FileRow>)}
    </section>}
  </div>;
}
