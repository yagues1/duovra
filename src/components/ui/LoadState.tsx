import { RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { tr } from '../../i18n';

/** Datos que todavía no han llegado. Aparece con un leve retraso: una lectura rápida no parpadea. */
export function LoadingState({ label }: { label: string }) {
  return <p className="load-state load-pending" role="status">{label}</p>;
}

/** Datos que no se pudieron leer: nunca se confunden con que no haya nada. */
export function LoadError({ title, detail, onRetry }: { title: string; detail: string; onRetry: () => unknown }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      await onRetry();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="load-state" role="alert">
      <strong>{title}</strong>
      <p className="selectable">{detail}</p>
      <button type="button" className="btn" disabled={busy} onClick={() => void retry()}>
        <RefreshCw size={13} aria-hidden /> {tr('Reintentar')}
      </button>
    </div>
  );
}
