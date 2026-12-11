import { Globe, Loader2, Play, Radio, Server } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useStore } from '../../state/store';
import { useLivePreview } from '../../state/livePreview';
import { spaceOf } from '../../lib/worktrees';
import { api, errorText } from '../../lib/ipc';
import { detectedUrls, lpApi, shortUrl } from '../../lib/livePreview';
import { confirmDialog } from '../ui/Dialog';
import { assignedPort, serverCandidates } from './serverCandidates';
import { devScripts, packageManager, scanTargets, type DevScript } from './devServer';
import { tr } from '../../i18n';

const native = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const SCAN_MS = 5000;
const WAIT_MS = 90_000;
const NONE: string[] = [];

/**
 * Estado inicial de Live Preview (1.0.22). Solo muestra servidores locales que escuchan de verdad
 * (comprobación TCP acotada, sin peticiones HTTP), como chips de un clic. Sin ninguno, ofrece
 * arrancar el script `dev`/`start`/`preview` del `package.json` del espacio y abre la vista previa
 * en cuanto el servidor anuncia su dirección o el puerto empieza a escuchar.
 */
export function PreviewStart({ space, navigate, failure, busy }: {
  space: string; navigate: (url: string) => Promise<boolean>; failure: string | null; busy: boolean;
}) {
  const conversationId = useStore((s) => s.activeConversationId);
  const messages = useStore((s) => (conversationId ? s.messages[conversationId] : undefined));
  const sameSpace = useStore((s) => s.conversations.some((c) => c.id === conversationId && spaceOf(c) === space));
  const server = useLivePreview((s) => s.live[space]?.server);
  const announced = server?.urls ?? NONE;
  // Clave estable: el streaming del chat cambia `messages` a menudo, pero no las direcciones.
  // 1.0.27: primero el puerto asignado al espacio (el que reciben el servidor y los scripts como PORT).
  const port = server?.port ?? assignedPort(space);
  const candidateKey = useMemo(() => scanTargets(serverCandidates(announced, sameSpace ? detectedUrls(messages) : [], port)).join('|'), [messages, sameSpace, announced, port]);
  const [listening, setListening] = useState<string[] | null>(null);
  const [tick, setTick] = useState(0);
  const [waiting, setWaiting] = useState<number | null>(null);

  // Comprobación ligera mientras el estado inicial está visible (se detiene al ocultarse la vista).
  useEffect(() => {
    if (!native) return;
    let alive = true;
    void Promise.all(candidateKey.split('|').filter(Boolean).map(async (url) => (await lpApi.portOpen(url).catch(() => false)) ? url : null))
      .then((open) => { if (alive) setListening(dedupePorts(open.filter((u): u is string => !!u))); });
    const timer = window.setTimeout(() => { if (document.visibilityState === 'visible') setTick((n) => n + 1); }, waiting ? 1500 : SCAN_MS);
    return () => { alive = false; window.clearTimeout(timer); };
  }, [candidateKey, tick, waiting]);

  // Tras «Iniciar servidor dev», se abre la primera dirección anunciada o el primer puerto activo.
  useEffect(() => {
    if (waiting === null) return;
    const target = announced[0] ?? listening?.[0];
    if (target) { setWaiting(null); void navigate(target); return; }
    if (Date.now() - waiting > WAIT_MS) setWaiting(null);
  }, [waiting, announced, listening, navigate]);

  const scripts = useDevScripts(space, !listening?.length);
  if (!native) return <div className="lp-empty"><p className="workspace-note">{tr('Live Preview necesita la aplicación de escritorio.')}</p></div>;

  const start = async (script: DevScript) => {
    const command = `${scripts.data?.manager ?? 'npm'} run ${script.name}`;
    const ok = await confirmDialog({
      title: tr('¿Iniciar el servidor de desarrollo?'),
      body: tr('Duovra ejecutará «{command}» ({script}) en este espacio. No instala dependencias ni ejecuta nada más. Puedes detenerlo desde Diagnóstico › Servidor.', { command, script: script.command }),
      confirmLabel: tr('Iniciar'),
    });
    if (!ok) return;
    try {
      useLivePreview.getState().setConfig(space, { command });
      await lpApi.serverStart(space, command);
      setWaiting(Date.now());
    } catch (e) {
      useStore.getState().toast(errorText(e), 'error');
    }
  };

  const running = !!server?.running;
  return (
    <div className="lp-empty lp-start">
      <Globe size={22} aria-hidden className="lp-empty-icon" />
      <h3>Live Preview</h3>
      {listening === null ? <p className="lp-hint" role="status">{tr('Buscando servidores locales…')}</p>
        : listening.length ? <div className="lp-live-ports">
          <p className="lp-start-label"><Radio size={12} aria-hidden />{tr('Servidores escuchando')}</p>
          <div className="lp-chips">
            {listening.map((url) => <button key={url} type="button" className="lp-chip lp-chip-live" disabled={busy} onClick={() => void navigate(url)}>
              <i aria-hidden />{shortUrl(url, 34)}
            </button>)}
          </div>
        </div>
        : waiting !== null || running ? <p className="lp-hint" role="status"><Loader2 size={12} aria-hidden className="lp-spin" />{tr('Esperando a que el servidor escuche…')}</p>
          : <>
            <p>{tr('No hay ningún servidor local activo.')}</p>
            {scripts.data?.scripts.length ? <div className="lp-start-actions">
              {scripts.data.scripts.slice(0, 1).map((script) => <button key={script.name} type="button" className="lp-primary" disabled={busy} onClick={() => void start(script)}>
                <Play size={12} aria-hidden />{tr('Iniciar servidor dev')}
              </button>)}
              <code className="lp-start-cmd" data-tip={scripts.data.scripts[0].command}>{scripts.data.manager} run {scripts.data.scripts[0].name}</code>
              {scripts.data.scripts.length > 1 && <div className="lp-chips">
                {scripts.data.scripts.slice(1).map((script) => <button key={script.name} type="button" className="lp-chip" disabled={busy}
                  data-tip={script.command} onClick={() => void start(script)}>{script.name}</button>)}
              </div>}
            </div> : scripts.data ? <p className="lp-hint">{tr('Este espacio no tiene scripts dev, start ni preview en package.json. Escribe un puerto o una dirección arriba.')}</p> : null}
          </>}
      <button type="button" className="lp-link" onClick={() => document.getElementById(`lp-address-${space}`)?.focus()}>
        <Server size={11} aria-hidden />{tr('Escribir un puerto o una dirección')}
      </button>
      {failure && <p className="lp-error" role="alert">{tr('No se pudo abrir la página.')} {failure}</p>}
    </div>
  );
}

/** Un mismo servidor anunciado como localhost y 127.0.0.1 aparece una sola vez. */
function dedupePorts(urls: string[]) {
  const seen = new Set<string>();
  return urls.filter((url) => {
    let port = url;
    try { const u = new URL(url); port = u.port || (u.protocol === 'https:' ? '443' : '80'); } catch { /* se conserva tal cual */ }
    if (seen.has(port)) return false;
    seen.add(port);
    return true;
  });
}

function useDevScripts(space: string, enabled: boolean) {
  const [state, setState] = useState<{ space: string; data: { manager: string; scripts: DevScript[] } | null }>();
  useEffect(() => {
    if (!enabled || state?.space === space) return;
    let alive = true;
    void Promise.all([
      api.workspaceRead(space, 'package.json').catch(() => null),
      api.workspaceList(space, '').catch(() => null),
    ]).then(([doc, listing]) => {
      if (!alive) return;
      const scripts = doc && !doc.binary ? devScripts(doc.content) : [];
      setState({ space, data: { manager: packageManager(listing?.entries.map((e) => e.name) ?? []), scripts } });
    });
    return () => { alive = false; };
  }, [space, enabled, state?.space]);
  return { data: state?.space === space ? state.data : null };
}
