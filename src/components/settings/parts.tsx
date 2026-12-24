// Piezas comunes de Ajustes (1.0.38): fila con texto del índice, desplegable y lectura/escritura de una clave.
import { ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useStore } from '../../state/store';
import { Field } from '../ui/Controls';
import { setting, type SettingId } from './settingsIndex';

/** Lee y guarda una clave de `settings`. Guardar confirma con el aviso discreto de `SavedIndicator`. */
export function useSetting<T>(key: string, fallback: T): [T, (v: T) => void] {
  const v = useStore((s) => s.settings[key] as T | undefined);
  const set = useStore((s) => s.setSetting);
  return [v ?? fallback, (x: T) => void set(key, x)];
}

/** Fila de un ajuste del índice. `label` y `hint` sustituyen a los suyos cuando dependen del estado. */
export function Row({ id, label, hint, tone, children }: { id: SettingId; label?: ReactNode; hint?: ReactNode; tone?: 'warn' | 'danger'; children?: ReactNode }) {
  const entry = setting(id);
  return <Field name={id} label={label ?? entry.label} hint={hint === undefined ? entry.hint : hint} tone={tone}>{children}</Field>;
}

/**
 * Desplegable dentro de una tarjeta para lo técnico o poco frecuente. `note` resume su estado sin abrirlo;
 * `lazy` no monta el contenido hasta abrirlo (consultas a una CLI, medidas periódicas).
 */
export function Fold({ title, note, name, lazy = false, className = '', children }: { title: ReactNode; note?: ReactNode; name?: string; lazy?: boolean; className?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <details className={`settings-fold ${className}`.trim()} data-setting={name} onToggle={(e) => { if (e.target === e.currentTarget) setOpen(e.currentTarget.open); }}>
      <summary>
        <ChevronRight size={13} className="settings-fold-chev" aria-hidden />
        <span className="settings-fold-title">{title}</span>
        {note && <span className="settings-fold-note">{note}</span>}
      </summary>
      {(!lazy || open) && <div className="settings-fold-body">{children}</div>}
    </details>
  );
}

/** Texto secundario dentro de una tarjeta, solo cuando informa de algo que la fila no puede decir. */
export function Note({ children }: { children: ReactNode }) {
  return <p className="setting-note">{children}</p>;
}
