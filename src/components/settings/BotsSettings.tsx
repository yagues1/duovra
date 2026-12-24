import { FolderOpen } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  botsApi,
  BOT_AGENTS,
  type BotGlobalSettings,
  type BotsStorageInfo,
  type PermissionLevel,
} from '../../lib/bots/api';
import { LEVELS, levelName } from '../../lib/bots/present';
import { AGENT_NAME, effortLabel } from '../../lib/format';
import { errorText } from '../../lib/ipc';
import { useBots } from '../../state/bots';
import { useStore } from '../../state/store';
import { tr, useTr } from '../../i18n';
import { Advanced, formatModelName, Stepper, useBotModels } from '../bots/fields';
import { Card, Field, Segmented, Select, Switch } from '../ui/Controls';
import { LoadError, LoadingState } from '../ui/LoadState';
import { Row } from './parts';
import { setting } from './settingsIndex';

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${Math.max(0, Math.round(bytes))} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function BotsSettingsSection() {
  useTr();
  const toast = useStore((s) => s.toast);
  const [storage, setStorage] = useState<BotsStorageInfo | null>(null);
  const [openingFolder, setOpeningFolder] = useState(false);
  const [settings, setSettings] = useState<{ ready: boolean; error: string | null }>({ ready: false, error: null });
  const alive = useRef(true);

  const loadSettings = useCallback(async () => {
    try {
      const loaded = await botsApi.getSettings();
      if (!alive.current) return;
      useBots.setState({ globalSettings: loaded, notificationsEnabled: loaded.notificationsEnabled });
      setSettings({ ready: true, error: null });
    } catch (error) {
      if (alive.current) setSettings({ ready: false, error: errorText(error) });
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void loadSettings();
    void botsApi.storageInfo().then((info) => {
      if (alive.current) setStorage(info);
    }, () => undefined);
    return () => { alive.current = false; };
  }, [loadSettings]);

  const openFolder = async () => {
    if (openingFolder) return;
    setOpeningFolder(true);
    try {
      await botsApi.openStorageFolder();
    } catch (error) {
      toast(errorText(error), 'error');
    } finally {
      setOpeningFolder(false);
    }
  };

  return (
    <>
      {settings.error !== null && (
        <LoadError title={tr('No se pudieron leer los ajustes de Bots')} detail={settings.error} onRetry={loadSettings} />
      )}
      {!settings.ready && settings.error === null && <LoadingState label={tr('Cargando los ajustes de Bots…')} />}
      {settings.ready && <BotsSettingsForm />}

      <Card title={setting('botsFiles').group}>
        <Row id="botsFiles" label={storage
          ? tr('{size} en {files} archivos ({bots} bots).', { size: fmtBytes(storage.bytes), files: storage.fileCount, bots: storage.botCount })
          : tr('Calculando espacio ocupado en disco…')}>
          <button type="button" className="btn" disabled={openingFolder} onClick={() => void openFolder()}>
            <FolderOpen size={13} aria-hidden /> {tr('Abrir carpeta')}
          </button>
        </Row>
        {storage && <p className="setting-note mono-path selectable">{storage.path}</p>}
      </Card>
    </>
  );
}

const LEVEL_HINT: Record<PermissionLevel, () => string> = {
  ask: () => tr('Pide permiso antes de cambiar archivos o lanzar comandos.'),
  workspace: () => tr('Trabaja en su carpeta y consulta lo externo o arriesgado.'),
  autonomous: () => tr('No te interrumpe; solo bloquea acciones catastróficas.'),
};

/** Controles sobre los ajustes ya leídos. Solo se montan entonces: guardar parte de los predeterminados los pisaría. */
export function BotsSettingsForm() {
  useTr();
  const uid = useId();
  const globalSettings = useBots((s) => s.globalSettings);
  const saveGlobalSettings = useBots((s) => s.saveGlobalSettings);
  const maxConcurrent = useBots((s) => s.maxConcurrent);
  const setMaxConcurrent = useBots((s) => s.setMaxConcurrent);
  const detection = useStore((s) => s.detection);
  const list = useBotModels();

  const update = (patch: Partial<BotGlobalSettings>) => {
    const next: BotGlobalSettings = { ...globalSettings, ...patch };
    // Estos ajustes no pasan por `setSetting`: se confirman aquí con el mismo aviso discreto.
    void saveGlobalSettings(next).then((ok) => { if (ok) useStore.setState((s) => ({ savedPulse: s.savedPulse + 1 })); });
  };

  const agentModels = list[globalSettings.defaultAgent] ?? [];
  const selectedMissing = detection?.some((d) => d.agent === globalSettings.defaultAgent && !d.installed) ?? false;
  const modelHint = agentModels.length
    ? undefined
    : selectedMissing && globalSettings.defaultAgent === 'google'
      ? tr('Antigravity CLI no está instalada en este equipo.')
      : tr('Sin catálogo de modelos disponible todavía.');
  const selectedModelInfo = agentModels.find((m) => m.id === globalSettings.defaultModel)
    ?? agentModels.find((m) => m.isDefault)
    ?? agentModels[0];

  const modelOptions = [
    { value: '', label: tr('El recomendado por el proveedor') },
    ...agentModels.map((m) => ({ value: m.id, label: formatModelName(m.id, m.label) })),
  ];
  if (globalSettings.defaultModel && !modelOptions.some((o) => o.value === globalSettings.defaultModel)) {
    modelOptions.push({ value: globalSettings.defaultModel, label: formatModelName(globalSettings.defaultModel) });
  }

  const notices: { key: 'notifyCompleted' | 'notifyPending' | 'notifyErrors'; label: string }[] = [
    { key: 'notifyCompleted', label: tr('Trabajo terminado') },
    { key: 'notifyPending', label: tr('Permisos y preguntas') },
    { key: 'notifyErrors', label: tr('Errores') },
  ];
  const noticeNote = notices.every(({ key }) => globalSettings[key])
    ? tr('Todo')
    : notices.filter(({ key }) => globalSettings[key]).map(({ label }) => label).join(' · ') || tr('Nada');

  return (
    <>
      <Card title={setting('botsAgent').group}>
        <Row id="botsAgent">
          <Segmented
            id={`bs-agent-${uid}`}
            label={tr('Proveedor')}
            value={globalSettings.defaultAgent}
            onChange={(agent) => {
              const nextModels = list[agent] ?? [];
              const keepModel = nextModels.some((m) => m.id === globalSettings.defaultModel) ? globalSettings.defaultModel : '';
              update({ defaultAgent: agent, defaultModel: keepModel, defaultEffort: null });
            }}
            options={BOT_AGENTS.map((a) => ({ value: a, label: AGENT_NAME[a] }))}
          />
        </Row>

        <Row id="botsModel" hint={modelHint}>
          <Select
            label={tr('Modelo predeterminado para Bots')}
            value={globalSettings.defaultModel}
            onChange={(nextModel) => {
              const nextInfo = agentModels.find((m) => m.id === nextModel);
              const nextEffort = globalSettings.defaultEffort && nextInfo?.efforts.includes(globalSettings.defaultEffort)
                ? globalSettings.defaultEffort
                : null;
              update({ defaultModel: nextModel, defaultEffort: nextEffort });
            }}
            options={modelOptions}
          />
        </Row>

        <Row id="botsPermission" hint={LEVEL_HINT[globalSettings.defaultPermission]()}>
          <Segmented<PermissionLevel>
            id={`bs-perm-${uid}`}
            label={tr('Permisos')}
            value={globalSettings.defaultPermission}
            onChange={(defaultPermission) => update({ defaultPermission })}
            options={LEVELS.map((value) => ({ value, label: levelName(value) }))}
          />
        </Row>
      </Card>

      <Card title={setting('botsQuota').group}>
        <Row id="botsQuota">
          <div className="bots-quota">
            {globalSettings.quotaStopEnabled && (
              <Stepper
                label={tr('Parar con la cuota al (%)')}
                value={globalSettings.quotaStopPercent}
                min={10}
                max={100}
                step={5}
                onChange={(quotaStopPercent) => update({ quotaStopPercent })}
              />
            )}
            <Switch
              label={tr('Corte de cuota para bots')}
              checked={globalSettings.quotaStopEnabled}
              onChange={(quotaStopEnabled) => update({ quotaStopEnabled })}
            />
          </div>
        </Row>

        <Row id="botsRoutines">
          <Switch
            label={tr('Pausar rutinas programadas')}
            checked={globalSettings.routinesPaused}
            onChange={(routinesPaused) => update({ routinesPaused })}
          />
        </Row>

        <Row id="botsNotices">
          <Switch
            label={tr('Avisos de Bots')}
            checked={globalSettings.notificationsEnabled}
            onChange={(notificationsEnabled) => update({ notificationsEnabled })}
          />
        </Row>

        {globalSettings.notificationsEnabled && (
          <Advanced label={tr('Qué avisar')} note={noticeNote}>
            {notices.map(({ key, label }) => (
              <Field key={key} label={label}>
                <Switch label={label} checked={globalSettings[key]} onChange={(on) => update({ [key]: on })} />
              </Field>
            ))}
          </Advanced>
        )}

        <div data-setting="botsAdvanced"><Advanced>
          {!!selectedModelInfo?.efforts.length && (
            <Field label={tr('Razonamiento inicial')}>
              <Select
                label={tr('Razonamiento inicial')}
                value={globalSettings.defaultEffort ?? ''}
                onChange={(val) => update({ defaultEffort: val || null })}
                options={[
                  { value: '', label: effortLabel(null) },
                  ...selectedModelInfo.efforts.map((e) => ({ value: e, label: effortLabel(e) })),
                ]}
              />
            </Field>
          )}
          <Stepper label={tr('Bots trabajando a la vez')} value={maxConcurrent} min={1} max={4} onChange={setMaxConcurrent} />
          <Stepper
            label={tr('Delegaciones encadenadas')}
            hint={tr('Cuántas veces puede pasar un encargo de bot a bot.')}
            value={globalSettings.maxDelegationDepth}
            min={1}
            max={6}
            onChange={(maxDelegationDepth) => update({ maxDelegationDepth })}
          />
        </Advanced></div>
      </Card>
    </>
  );
}
