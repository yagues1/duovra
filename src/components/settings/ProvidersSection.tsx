import { openUrl } from '@tauri-apps/plugin-opener';
import { ExternalLink, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAgentCatalog } from '../../hooks/useAgentCatalog';
import { tr } from '../../i18n';
import { trBackend } from '../../i18n/backend';
import { normalizeCatalog } from '../../lib/catalog';
import { AGENT_NAME, effortLabel, fmtRelative } from '../../lib/format';
import { api, errorText } from '../../lib/ipc';
import { defaultConfigDir } from '../../lib/platform';
import { PROVIDER_IDS } from '../../lib/providers';
import { RequestEpoch } from '../../lib/requestEpoch';
import type { AgentId } from '../../lib/types';
import { accountSelectionPending, catalogModels, useStore } from '../../state/store';
import { Mascot } from '../mascot/Mascot';
import { Badge, Select, Switch } from '../ui/Controls';
import { confirmDialog, promptDialog } from '../ui/Dialog';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { Fold, Row, useSetting } from './parts';
import { setting } from './settingsIndex';

const KEY = { claude: 'Claude', codex: 'Codex', google: 'Google' } as const satisfies Record<AgentId, string>;
type AccountStatus = Record<string, unknown> | { error: string } | null;

/** Una tarjeta por proveedor: instalación, cuenta y modelo por defecto a la vista; lo demás, plegado. */
export function ProvidersSection() {
  const refresh = useStore((s) => s.refreshDetection);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <div className="settings-intro">
        <p>{tr('Duovra usa las CLIs instaladas y sus sesiones. No guarda ni reutiliza credenciales.')}</p>
        <button type="button" className="btn" disabled={busy} onClick={async () => { setBusy(true); await refresh(true); setBusy(false); }}>
          <RefreshCw size={13} className={busy ? 'animate-spin' : ''} aria-hidden /> {tr('Volver a detectar')}
        </button>
      </div>
      {PROVIDER_IDS.map((agent) => (
        <section key={agent} className="settings-group" aria-label={AGENT_NAME[agent]}>
          <div className="settings-card provider-card" data-agent={agent}>
            <ProviderHead agent={agent} />
            {agent === 'google' ? <><GoogleAccount /><DefaultModel agent={agent} /></> : (
              <Account agent={agent}>
                <DefaultModel agent={agent} />
                {agent === 'claude' && <ThinkingSummaries />}
              </Account>
            )}
            <ErrorBoundary area={tr('los modelos de {agent}', { agent: AGENT_NAME[agent] })} compact>
              <Catalog agent={agent} />
            </ErrorBoundary>
            <Executable agent={agent} />
          </div>
        </section>
      ))}
    </>
  );
}

// ---------- Instalación ----------

function ProviderHead({ agent }: { agent: AgentId }) {
  const detection = useStore((s) => s.detection);
  const d = detection?.find((x) => x.agent === agent);
  const updateInfo = useStore((s) => s.cliUpdates[agent]);
  const updating = useStore((s) => !!s.cliUpdating[agent]);
  const updateError = useStore((s) => s.cliUpdateErrors[agent]);
  const updateCli = useStore((s) => s.updateCli);
  const [copied, setCopied] = useState(false);
  const canUpdate = d?.installed && updateInfo?.updateAvailable && updateInfo.latestVersion;
  return (
    <>
      <header className="provider-head">
        <span className="provider-mark" aria-hidden><Mascot agent={agent} state="idle" size={28} animated={false} /></span>
        <div className="min-w-0 flex-1">
          <h3>{AGENT_NAME[agent]}{d?.version && <span className="provider-version">{/\d+\.\d+\S*/.exec(d.version)?.[0] ?? d.version}</span>}</h3>
          <p className="mono-path selectable">{d?.path ?? (detection ? tr('No está en el PATH ni en las rutas habituales.') : '…')}</p>
        </div>
        {updating ? <Badge tone="neutral">{tr('Actualizando…')}</Badge> : canUpdate && (
          <button type="button" className="btn" onClick={() => void updateCli(agent)}
            aria-label={tr('Actualizar {agent} a {version}', { agent: AGENT_NAME[agent], version: updateInfo.latestVersion! })}>
            {tr('Actualizar a {version}', { version: updateInfo.latestVersion! })}
          </button>
        )}
        {!detection ? <Badge tone="neutral">{tr('Comprobando')}</Badge> : !d?.installed ? <Badge tone="error">{tr('No encontrado')}</Badge>
          : d.version ? <Badge tone="ok">{tr('Instalado')}</Badge> : <Badge tone="warn">{tr('No responde')}</Badge>}
      </header>
      {updateError && (
        <div className="setting-problem" role="alert">
          <span className="selectable">{trBackend(updateError.message)}</span>
          {updateError.manualCommand && (
            <button type="button" className="btn" onClick={() => {
              void navigator.clipboard.writeText(updateError.manualCommand!).then(
                () => { setCopied(true); window.setTimeout(() => setCopied(false), 2000); },
                () => useStore.getState().toast(tr('No se pudo copiar el comando.'), 'error'),
              );
            }}>{copied ? tr('Copiado') : tr('Copiar comando')}</button>
          )}
        </div>
      )}
    </>
  );
}

function Executable({ agent }: { agent: AgentId }) {
  const id = `path${KEY[agent]}` as const;
  const [custom, setCustom] = useSetting<string>(`agents.${agent}.path`, '');
  const [draft, setDraft] = useState(custom);
  const apply = () => {
    if (draft === custom) return;
    setCustom(draft.trim());
    setDraft(draft.trim());
    void useStore.getState().refreshDetection(true);
    void useStore.getState().refreshCatalog(agent, true);
  };
  return (
    <Fold name={id} title={tr('Avanzado')} note={custom ? tr('Ruta personalizada') : undefined}>
      <form className="path-form" onSubmit={(event) => { event.preventDefault(); apply(); }}>
        <input className="input" aria-label={setting(id).label} placeholder={tr('Ruta personalizada del ejecutable (opcional)')} spellCheck={false} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button type="submit" className="btn" disabled={draft === custom}>{tr('Aplicar')}</button>
      </form>
    </Fold>
  );
}

// ---------- Modelo por defecto y catálogo ----------

function DefaultModel({ agent }: { agent: AgentId }) {
  const catalog = useAgentCatalog(agent);
  // El catálogo puede venir corrupto (AUD-001): se normaliza antes de leerlo.
  const loaded = useMemo(() => catalogModels(catalog && catalog !== 'loading' ? normalizeCatalog(catalog) : catalog), [catalog]);
  // Al volver a consultar la cuenta el catálogo pasa por «cargando»: las opciones anteriores siguen a la vista.
  const last = useRef(loaded);
  if (catalog && catalog !== 'loading') last.current = loaded;
  const models = last.current;
  const [model, setModel] = useSetting<string>(`defaults.model.${agent}`, '');
  const [effort, setEffort] = useSetting<string>(`defaults.effort.${agent}`, '');
  const current = models.find((m) => m.id === model) ?? models.find((m) => m.isDefault) ?? models[0];
  const failed = !models.length && !!catalog && catalog !== 'loading';
  return (
    <Row id={`model${KEY[agent]}`} label={tr('Modelo predeterminado')} hint={failed ? tr('Sin catálogo de modelos disponible todavía.') : undefined}>
      <Select
        label={tr('Modelo de {agent}', { agent: AGENT_NAME[agent] })}
        value={model}
        onChange={(next) => {
          setModel(next);
          const nextModel = models.find((m) => m.id === next) ?? models.find((m) => m.isDefault) ?? models[0];
          if (effort && (!nextModel || !nextModel.efforts?.includes(effort))) setEffort('');
        }}
        options={[{ value: '', label: tr('El recomendado') }, ...models.map((m) => ({ value: m.id, label: m.label }))]}
      />
      {current && (current.efforts?.length ?? 0) > 0 && (
        <Select
          label={tr('Razonamiento')}
          value={effort}
          onChange={setEffort}
          options={[{ value: '', label: tr('Razonamiento predeterminado') }, ...current.efforts.map((e) => ({ value: e, label: effortLabel(e) }))]}
        />
      )}
    </Row>
  );
}

function ThinkingSummaries() {
  const [summaries, setSummaries] = useSetting('claude.thinkingSummaries', true);
  return <Row id="thinking"><Switch label={setting('thinking').label} checked={summaries} onChange={setSummaries} /></Row>;
}

function Catalog({ agent }: { agent: AgentId }) {
  const raw = useStore((s) => s.catalogs[agent]);
  const refresh = useStore((s) => s.refreshCatalog);
  // Defensa adicional: aunque el almacén ya normaliza, la vista no confía en la forma de los datos.
  const c = useMemo(() => (raw && raw !== 'loading' ? normalizeCatalog(raw) : raw), [raw]);
  const loading = c === 'loading' || !c;
  const note = loading ? tr('Consultando…') : 'error' in c ? tr('No disponible') : String(c.models.length);
  return (
    <Fold name={`catalog${KEY[agent]}`} title={tr('Modelos disponibles')} note={note}>
      {loading ? (
        <p className="setting-note">{tr('Consultando a {agent}…', { agent: AGENT_NAME[agent] })}</p>
      ) : 'error' in c ? (
        <div className="setting-problem">
          <span>{tr('No se pudo obtener el catálogo de {agent}.', { agent: AGENT_NAME[agent] })} <span className="selectable">{c.error}</span></span>
        </div>
      ) : c.models.length === 0 ? (
        <p className="setting-note">{tr('{agent} no ha informado ningún modelo para esta cuenta. Pulsa «Actualizar» para volver a consultarlo.', { agent: AGENT_NAME[agent] })}</p>
      ) : (
        <ul className="model-list">
          {c.models.map((m) => (
            <li key={m.id}>
              <div className="min-w-0 flex-1">
                <div className="model-name">
                  {m.label}
                  {m.isDefault && <span className="chip">{tr('Predeterminado')}</span>}
                  {m.alias && <span className="chip">{tr('Alias')}</span>}
                  {m.fast && <span className="chip">{tr('Rápido')}</span>}
                </div>
                <div className="model-id selectable">{m.id}{m.exact && m.exact !== m.id ? ` → ${m.exact}` : ''}</div>
                {m.description && <div className="setting-hint">{m.description}</div>}
              </div>
              <div className="model-efforts">
                {m.efforts.length
                  ? m.efforts.map((e, i) => <span key={e}>{i > 0 && ' · '}<span data-default={e === m.defaultEffort || undefined}>{effortLabel(e)}</span></span>)
                  : tr('Sin niveles de razonamiento informados')}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="settings-actions">
        {!loading && !('error' in c) && c.models.length > 0 && <p>
          {tr('Que aparezca aquí no garantiza que tu plan lo incluya.')} {tr('Fuente:')} {c.source}{c.version ? ' ' + tr('(versión {version})', { version: c.version }) : ''}
          {c.stale ? ' · ' + tr('datos desactualizados') : c.checkedAt ? ' · ' + fmtRelative(c.checkedAt) : ''}
          {c.skipped ? ' · ' + tr('{n} entradas sin identificador válido o duplicadas omitidas', { n: c.skipped }) : ''}
        </p>}
        <button type="button" className="btn" disabled={loading} onClick={() => void refresh(agent, true)}>
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} aria-hidden /> {tr('Actualizar')}
        </button>
      </div>
    </Fold>
  );
}

// ---------- Cuentas ----------

const defaultAccount = () => tr('Configuración predeterminada del usuario');

/** Cuenta activa con su estado y, bajo `children`, el cambio y la gestión de cuentas. */
function Account({ agent, children }: { agent: AgentId; children: ReactNode }) {
  const allAccounts = useStore((s) => s.accounts);
  const accounts = useMemo(() => allAccounts.filter((a) => a.agent === agent), [allAccounts, agent]);
  const setAccounts = useStore((s) => s.setAccounts);
  const active = useStore((s) => (s.settings[`accounts.active.${agent}`] as string | null | undefined) || null);
  const switching = useStore((s) => !!s.accountChanges[agent]);
  const [status, setStatus] = useState<AccountStatus>(null);
  const reads = useRef(new RequestEpoch()).current;
  const operation = useRef(false);
  const activeSummary = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const toast = useStore((s) => s.toast);
  const selectedNow = () => useStore.getState().settings[`accounts.active.${agent}`] || null;

  const load = async () => {
    if (accountSelectionPending(agent)) return;
    const token = reads.begin();
    const current = () => reads.isCurrent(token) && selectedNow() === active && !accountSelectionPending(agent);
    setStatus(null);
    try {
      const result = await api.agentAccount(agent, active);
      if (current()) {
        setStatus(result);
        if (agent === 'claude') void useStore.getState().refreshCatalog('claude', true);
      }
    } catch (e) {
      if (current()) setStatus({ error: errorText(e) });
    } finally {
      reads.finish(token);
    }
  };
  useLayoutEffect(() => {
    setStatus(null);
    void load();
    return () => reads.invalidate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agent, active, switching, reload]);

  const choose = async (id: string | null) => {
    if (operation.current || accountSelectionPending(agent) || id === selectedNow()) return;
    const trigger = document.activeElement;
    operation.current = true;
    setBusy(true);
    reads.invalidate();
    setStatus(null);
    try {
      await useStore.getState().setSetting(`accounts.active.${agent}`, id, true);
      // La alternativa activada deja la lista: el resumen estable es el destino de foco.
      requestAnimationFrame(() => activeSummary.current?.focus());
    } catch (e) {
      toast(tr('No se pudo guardar el ajuste: {error}', { error: errorText(e) }), 'error');
      setReload((n) => n + 1);
      requestAnimationFrame(() => { if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus(); });
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };

  const add = async () => {
    const label = await promptDialog({ title: tr('Nueva cuenta de {agent}', { agent: AGENT_NAME[agent] }), body: tr('Ponle un nombre y elige después una carpeta vacía donde la CLI guardará su configuración.'), confirmLabel: tr('Elegir carpeta'), placeholder: tr('Trabajo, personal…') });
    if (!label) return;
    try {
      const dir = await api.pickAccountDir(tr('Carpeta de configuración de la cuenta'));
      if (!dir) return;
      const r = await api.addAccount(agent, label, dir);
      setAccounts(r.accounts);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const remove = async (id: string, label: string) => {
    if (!(await confirmDialog({ title: tr('¿Quitar «{label}»?', { label }), body: tr('Solo se quita de la aplicación. La carpeta y su configuración no se borran.'), confirmLabel: tr('Quitar cuenta'), danger: true }))) return;
    if (operation.current || accountSelectionPending(agent)) return;
    if (selectedNow() === id) {
      toast(tr('Selecciona otra cuenta antes de quitar la cuenta activa.'), 'error');
      return;
    }
    operation.current = true;
    setBusy(true);
    try {
      const r = await api.removeAccount(id);
      setAccounts(r.accounts);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };

  const login = async () => {
    if (operation.current || accountSelectionPending(agent) || selectedNow() !== active) return;
    operation.current = true;
    setBusy(true);
    const label = accounts.find((account) => account.id === active)?.label ?? defaultAccount();
    try {
      const r = await api.startLogin(agent, active);
      if (selectedNow() !== active || accountSelectionPending(agent)) {
        toast(tr('La cuenta seleccionada ha cambiado. Comprueba la cuenta antes de continuar.'), 'error');
        return;
      }
      if (typeof r.authUrl === 'string') {
        await openUrl(r.authUrl);
        toast(tr('Completa el inicio de sesión de Codex para «{account}» en el navegador y pulsa «Comprobar» en esa cuenta.', { account: label }));
      } else toast(tr('Completa el inicio de sesión de Claude Code para «{account}» en la consola y pulsa «Comprobar» en esa cuenta.', { account: label }));
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  };

  const current = accounts.find((a) => a.id === active);
  const name = current?.label ?? defaultAccount();
  const view = accountView(agent, status);
  return (
    <>
      <Row id={`account${KEY[agent]}`}
        label={<span ref={activeSummary} className="account-active" role="group" tabIndex={-1} aria-label={tr('Cuenta activa de {agent}: {account}', { agent: AGENT_NAME[agent], account: name })}>{name}</span>}
        hint={<span className={view.tone === 'error' ? 'selectable' : undefined}>{view.text}</span>} tone={view.tone === 'error' ? 'danger' : undefined}>
        <Badge tone={view.tone}>{view.state}</Badge>
        <button type="button" className="btn-icon" aria-label={tr('Comprobar la cuenta de {agent}', { agent: AGENT_NAME[agent] })} disabled={busy || switching} onClick={() => void load()}><RefreshCw size={14} aria-hidden /></button>
        <button type="button" className="btn" disabled={busy || switching} onClick={() => void login()}>{tr('Iniciar sesión')}<ExternalLink size={12} aria-hidden /></button>
      </Row>
      {children}
      <Fold className="account-management" title={tr('Cambiar o gestionar cuentas')} note={accounts.length ? String(accounts.length + 1) : undefined}>
        <div className="account-list">
          <div className="account-option" data-on>
            <span className="account-identity"><strong>{name}</strong><span className="mono-path selectable">{current?.configDir ?? defaultConfigDir(agent)}</span></span>
            <span className="chip">{tr('Activa')}</span>
          </div>
          {!!active && <AccountOption label={defaultAccount()} sub={defaultConfigDir(agent)} disabled={busy || switching} onSelect={() => void choose(null)} />}
          {accounts.filter((a) => a.id !== active).map((a) => (
            <AccountOption key={a.id} label={a.label} sub={a.configDir ?? ''} disabled={busy || switching} onSelect={() => void choose(a.id)} onRemove={() => void remove(a.id, a.label)} />
          ))}
        </div>
        <div className="settings-actions"><button type="button" className="btn" onClick={() => void add()}><Plus size={13} aria-hidden /> {tr('Añadir cuenta')}</button></div>
      </Fold>
    </>
  );
}

export function AccountOption({ label, sub, disabled, onSelect, onRemove }: { label: string; sub: string; disabled?: boolean; onSelect: () => void; onRemove?: () => void }) {
  return (
    <div className="account-option">
      <span className="account-identity"><strong>{label}</strong><span className="mono-path selectable">{sub}</span></span>
      <button type="button" className="btn" aria-label={tr('Activar cuenta «{account}»', { account: label })} disabled={disabled} onClick={onSelect}>{tr('Activar')}</button>
      {onRemove && (
        <button type="button" className="btn-icon" aria-label={tr('Quitar {name}', { name: label })} disabled={disabled} onClick={onRemove}>
          <Trash2 size={14} aria-hidden />
        </button>
      )}
    </div>
  );
}

/** Lo que la CLI comunica de la cuenta, en una línea y con su estado. */
function accountView(agent: AgentId, status: AccountStatus): { tone: 'ok' | 'warn' | 'error' | 'neutral'; state: string; text: string } {
  if (!status) return { tone: 'neutral', state: tr('Comprobando'), text: tr('Comprobando…') };
  if ('error' in status && typeof status.error === 'string') return { tone: 'error', state: tr('Sin conexión'), text: status.error };
  const raw = status as Record<string, unknown>;
  const connected = (on: boolean, text: string) => ({ tone: on ? 'ok' as const : 'warn' as const, state: on ? tr('Conectada') : tr('Desconectada'), text });
  if (agent === 'codex') {
    const acc = raw.account as { type?: string; email?: string; planType?: string } | null;
    if (!acc) return connected(false, tr('Sin sesión iniciada'));
    return connected(true, [acc.type === 'chatgpt' ? 'ChatGPT' : tr('Clave de API de OpenAI'), acc.email, acc.planType && tr('Plan {plan}', { plan: acc.planType })].filter(Boolean).join(' · '));
  }
  const st = raw.status as { loggedIn?: boolean; authMethod?: string; apiProvider?: string; email?: string; subscriptionType?: string } | undefined;
  if (!st?.loggedIn) return connected(false, tr('Sin sesión iniciada'));
  const method = st.authMethod;
  const kind = method === 'claude.ai' || method === 'oauth' ? tr('Suscripción de Claude') : method?.toLowerCase().includes('api') ? tr('Clave de API de Anthropic (facturación por uso)') : tr('Método: {method}', { method });
  return connected(true, [kind, st.email, st.subscriptionType && tr('Plan {plan}', { plan: st.subscriptionType }), st.apiProvider && st.apiProvider !== 'firstParty' ? tr('Proveedor {provider}', { provider: st.apiProvider }) : null].filter(Boolean).join(' · '));
}

/** Google usa la sesión de Antigravity CLI del usuario: sin perfiles. */
function GoogleAccount() {
  return <Row id="accountGoogle" label={tr('Sesión de Antigravity CLI')} hint={tr('Inicia sesión ejecutando «agy» en una terminal.')} />;
}
