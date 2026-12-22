import { FolderOpen } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  botsApi,
  BOT_AGENTS,
  type BotGlobalSettings,
  type BotsStorageInfo,
  type PermissionLevel,
} from '../../lib/bots/api';
import { LEVELS, levelName, levelSummary } from '../../lib/bots/present';
import { AGENT_NAME, effortLabel } from '../../lib/format';
import { errorText } from '../../lib/ipc';
import { useBots } from '../../state/bots';
import { useStore } from '../../state/store';
import { tr, useTr } from '../../i18n';
import { formatModelName, Stepper, useBotModels } from '../bots/fields';
import { Card, Field, Segmented, Select, Switch } from '../ui/Controls';
import { LoadError, LoadingState } from '../ui/LoadState';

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

      <Card title={tr('Almacenamiento local')}>
        <Field
          label={tr('Carpeta de archivos de Bots')}
          hint={storage
            ? tr('{size} en {files} archivos ({bots} bots).', {
                size: fmtBytes(storage.bytes),
                files: storage.fileCount,
                bots: storage.botCount,
              })
            : tr('Calculando espacio ocupado en disco…')}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="mono-path selectable">{storage?.path ?? '…'}</span>
            <button
              type="button"
              className="btn"
              disabled={openingFolder}
              onClick={() => void openFolder()}
            >
              <FolderOpen size={13} aria-hidden /> {tr('Abrir carpeta')}
            </button>
          </div>
        </Field>
        <p className="mb-0 mt-2 text-[12.5px] faint">
          {tr('En Copias de seguridad se guardan la configuración, el SOUL y la memoria de tus bots, pero no los archivos de esta carpeta: cópialos aparte si los necesitas.')}
        </p>
      </Card>
    </>
  );
}

/** Controles sobre los ajustes ya leídos. Solo se montan entonces: guardar parte de los predeterminados los pisaría. */
export function BotsSettingsForm() {
  useTr();
  const uid = useId();
  const globalSettings = useBots((s) => s.globalSettings);
  const saveGlobalSettings = useBots((s) => s.saveGlobalSettings);
  const list = useBotModels();

  const update = (patch: Partial<BotGlobalSettings>) => {
    const next: BotGlobalSettings = { ...globalSettings, ...patch };
    void saveGlobalSettings(next);
  };

  const agentModels = list[globalSettings.defaultAgent] ?? [];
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

  return (
    <>
      <Card title={tr('Predeterminados al crear bots')}>
        <Field
          label={tr('Proveedor principal')}
          hint={tr('Se preselecciona automáticamente cada vez que abres el creador de un nuevo bot.')}
        >
          <Segmented
            id={`bs-agent-${uid}`}
            label={tr('Proveedor principal')}
            value={globalSettings.defaultAgent}
            onChange={(agent) => {
              const nextModels = list[agent] ?? [];
              const keepModel = nextModels.some((m) => m.id === globalSettings.defaultModel) ? globalSettings.defaultModel : '';
              update({ defaultAgent: agent, defaultModel: keepModel, defaultEffort: null });
            }}
            options={BOT_AGENTS.map((a) => ({ value: a, label: AGENT_NAME[a] }))}
          />
        </Field>

        <Field
          label={tr('Modelo concreto')}
          hint={agentModels.length ? tr('Puedes fijar un modelo concreto o dejar el recomendado por el proveedor.') : tr('Sin catálogo de modelos disponible todavía.')}
        >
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
        </Field>

        {!!selectedModelInfo?.efforts.length && (
          <Field
            label={tr('Esfuerzo de razonamiento')}
            hint={tr('Nivel de razonamiento inicial para los nuevos bots con este modelo.')}
          >
            <Select
              label={tr('Esfuerzo de razonamiento')}
              value={globalSettings.defaultEffort ?? ''}
              onChange={(val) => update({ defaultEffort: val || null })}
              options={[
                { value: '', label: effortLabel(null) },
                ...selectedModelInfo.efforts.map((e) => ({ value: e, label: effortLabel(e) })),
              ]}
            />
          </Field>
        )}

        <Field
          label={tr('Autonomía inicial')}
          hint={levelSummary(globalSettings.defaultPermission)}
        >
          <Segmented<PermissionLevel>
            id={`bs-perm-${uid}`}
            label={tr('Autonomía inicial')}
            value={globalSettings.defaultPermission}
            onChange={(defaultPermission) => update({ defaultPermission })}
            options={LEVELS.map((value) => ({ value, label: levelName(value) }))}
          />
        </Field>
      </Card>

      <Card title={tr('Cuota y límites')}>
        <Field
          label={tr('Corte de cuota para bots')}
          hint={tr('Detiene los turnos automáticos de bots cuando el proveedor supera el porcentaje configurado para reservar cuota para ti.')}
        >
          <Switch
            label={tr('Corte de cuota para bots')}
            checked={globalSettings.quotaStopEnabled}
            onChange={(quotaStopEnabled) => update({ quotaStopEnabled })}
          />
        </Field>

        {globalSettings.quotaStopEnabled && (
          <Field
            label={tr('Umbral de corte de cuota')}
            hint={tr('Por defecto 85 %. Se aplica a nuevos bots y a los que conservan el umbral estándar.')}
          >
            <Stepper
              label={tr('Parar con la cuota al (%)')}
              value={globalSettings.quotaStopPercent}
              min={10}
              max={100}
              step={5}
              onChange={(quotaStopPercent) => update({ quotaStopPercent })}
            />
          </Field>
        )}

        <Field
          label={tr('Pausar rutinas programadas')}
          hint={tr('Detiene los disparos automáticos por horario o vigilancia de carpetas sin afectar a tus mensajes manuales.')}
        >
          <Switch
            label={tr('Pausar rutinas programadas')}
            checked={globalSettings.routinesPaused}
            onChange={(routinesPaused) => update({ routinesPaused })}
          />
        </Field>

        <Field
          label={tr('Profundidad máxima de delegación')}
          hint={tr('Número máximo de delegaciones encadenadas entre bots (rango seguro 1–6, por defecto 4). Los ciclos siempre quedan bloqueados.')}
        >
          <Stepper
            label={tr('Profundidad máxima de delegación')}
            value={globalSettings.maxDelegationDepth}
            min={1}
            max={6}
            step={1}
            onChange={(maxDelegationDepth) => update({ maxDelegationDepth })}
          />
        </Field>
      </Card>

      <Card title={tr('Notificaciones de Bots')}>
        <Field
          label={tr('Avisos nativos de Bots')}
          hint={tr('Sincronizado con el botón de campana en la barra lateral de Bots. Nunca muestra prompts ni respuestas privadas.')}
        >
          <Switch
            label={tr('Avisos nativos de Bots')}
            checked={globalSettings.notificationsEnabled}
            onChange={(notificationsEnabled) => update({ notificationsEnabled })}
          />
        </Field>

        <Field
          label={tr('Encargos y equipos completados')}
          hint={tr('Avisa al terminar tareas largas, rutinas programadas, delegaciones o encargos de equipo.')}
        >
          <Switch
            label={tr('Encargos y equipos completados')}
            checked={globalSettings.notificationsEnabled && globalSettings.notifyCompleted}
            disabled={!globalSettings.notificationsEnabled}
            onChange={(notifyCompleted) => update({ notifyCompleted })}
          />
        </Field>

        <Field
          label={tr('Permisos y preguntas pendientes')}
          hint={tr('Avisa cuando un bot necesita tu permiso, una respuesta o confirmar una delegación.')}
        >
          <Switch
            label={tr('Permisos y preguntas pendientes')}
            checked={globalSettings.notificationsEnabled && globalSettings.notifyPending}
            disabled={!globalSettings.notificationsEnabled}
            onChange={(notifyPending) => update({ notifyPending })}
          />
        </Field>

        <Field
          label={tr('Errores de Bots')}
          hint={tr('Avisa cuando un turno, encargo de equipo o rutina se detiene por un error o límite de cuota.')}
        >
          <Switch
            label={tr('Errores de Bots')}
            checked={globalSettings.notificationsEnabled && globalSettings.notifyErrors}
            disabled={!globalSettings.notificationsEnabled}
            onChange={(notifyErrors) => update({ notifyErrors })}
          />
        </Field>
      </Card>
    </>
  );
}
