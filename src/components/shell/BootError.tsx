import { useState } from 'react';
import { tr } from '../../i18n';
import { useStore } from '../../state/store';

/** La aplicación no pudo arrancar: muestra el motivo y permite volver a intentarlo sin cerrarla. */
export function BootError({ error }: { error: string }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    await useStore.getState().init();
    setBusy(false);
  };
  return (
    <div className="relative grid flex-1 place-items-center p-8">
      <div className="surface-panel max-w-[520px] rounded-[22px] p-6" role="alert">
        <h1 className="m-0 text-[17px] font-semibold">{tr('No se pudo iniciar la aplicación')}</h1>
        <p className="selectable mb-0 mt-2 text-[13px] muted">{error}</p>
        <button type="button" className="btn btn-primary mt-4" disabled={busy} onClick={() => void retry()}>{tr('Reintentar')}</button>
      </div>
    </div>
  );
}
