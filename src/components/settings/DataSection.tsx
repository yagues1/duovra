import { revealItemInDir } from '@tauri-apps/plugin-opener';
import { Download, FolderOpen, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { tr } from '../../i18n';
import { restoreConfirmBody } from '../../lib/backups';
import { api, errorText } from '../../lib/ipc';
import { useStore } from '../../state/store';
import { Card } from '../ui/Controls';
import { confirmDialog } from '../ui/Dialog';
import { Note, Row } from './parts';
import { setting } from './settingsIndex';
import { TelemetryPrivacyCard } from './TelemetryPrivacy';

export function DataSection() {
  const toast = useStore((s) => s.toast);
  const [dataDir, setDataDir] = useState<string>();
  useEffect(() => {
    void import('@tauri-apps/api/path')
      .then(({ appDataDir }) => appDataDir())
      .then(setDataDir, () => setDataDir(undefined));
  }, []);
  return (
    <>
      <BackupCard />
      <Card title={setting('dataLocation').group}>
        <Row id="dataLocation" hint={<span className="mono-path selectable">{dataDir ?? '…'}</span>}>
          <button type="button" className="btn" aria-label={tr('Mostrar en el Explorador')} disabled={!dataDir} onClick={() => dataDir && void revealItemInDir(dataDir).catch((e) => toast(errorText(e), 'error'))}>
            <FolderOpen size={13} aria-hidden /> {tr('Abrir carpeta')}
          </button>
        </Row>
        <Note>{tr('Se conservan al actualizar o desinstalar, salvo que lo elijas en el desinstalador.')}</Note>
      </Card>
      <TelemetryPrivacyCard />
    </>
  );
}

/**
 * Copias de seguridad de los datos personales. La restauración se valida antes de cambiar nada,
 * requiere confirmación y se aplica al reiniciar Duovra (con una copia previa del estado actual).
 */
function BackupCard() {
  const toast = useStore((s) => s.toast);
  const flushDrafts = useStore((s) => s.flushDrafts);
  const [busy, setBusy] = useState<'create' | 'restore' | null>(null);
  const create = async () => {
    setBusy('create');
    try {
      await flushDrafts();
      const path = await api.backupCreate();
      if (path) toast(tr('Copia de seguridad guardada como «{file}».', { file: path.split(/[\\/]/).pop() }));
    } catch (error) {
      toast(errorText(error), 'error');
    } finally {
      setBusy(null);
    }
  };
  const restore = async () => {
    setBusy('restore');
    try {
      await flushDrafts();
      const summary = await api.backupPickRestore();
      if (!summary) return;
      const confirmed = await confirmDialog({
        title: tr('¿Restaurar esta copia de seguridad?'),
        body: restoreConfirmBody(summary),
        confirmLabel: tr('Restaurar y reiniciar'),
        danger: true,
      });
      if (confirmed) await api.backupConfirmRestore();
    } catch (error) {
      toast(errorText(error), 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card title={setting('backupCreate').group}>
      <Row id="backupCreate">
        <button type="button" className="btn" disabled={busy !== null} onClick={() => void create()}><Download size={13} aria-hidden /> {tr('Crear copia…')}</button>
      </Row>
      <Row id="backupRestore">
        <button type="button" className="btn" disabled={busy !== null} onClick={() => void restore()}><RotateCcw size={13} aria-hidden /> {tr('Restaurar copia…')}</button>
      </Row>
      <Note>{tr('Incluye los bots y su memoria, pero no los archivos de sus carpetas.')}</Note>
    </Card>
  );
}
