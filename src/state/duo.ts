/**
 * Estado de Duo Mode en la interfaz (1.0.13). Es un reflejo del backend: cada cambio llega por el
 * evento `duo-event` con la ejecución completa y sus fases. Nada de la coordinación vive aquí.
 */
import { create } from 'zustand';
import { api } from '../lib/ipc';
import { listen } from '../lib/tauriTransport';
import { tr } from '../i18n';
import { trBackend } from '../i18n/backend';
import { catalogModels, useStore } from './store';
import { permissionsFor } from '../lib/permissions';
import {
  duoLimits, duoModality, isDuoExperimentalEnabled, isTerminal, resolveRole, roleAgent,
  type DuoAction, type DuoConfig, type DuoModality, type DuoRole, type DuoView, type RoleResolution,
} from '../lib/duo';

interface DuoStore {
  /** Ejecuciones por conversación, en orden de creación. */
  byConversation: Record<string, DuoView[]>;
  /** Ejecuciones recientes de todas las conversaciones (Activity Center). */
  recent: DuoView[];
  /** Modalidad elegida en el compositor por conversación (sin ella, la de Ajustes). */
  modality: Record<string, DuoModality>;
  busy: Record<string, boolean>;
  /** 1.0.14: transferencias internas visibles por ejecución (ocultas por defecto). */
  showTransfers: Record<string, boolean>;
  toggleTransfers: (duoId: string) => void;
  load: (conversationId: string) => Promise<void>;
  loadRecent: () => Promise<void>;
  upsert: (view: DuoView) => void;
  setModality: (conversationId: string, modality: DuoModality) => void;
  start: (conversationId: string, text: string, attachments: string[]) => Promise<boolean>;
  act: (duoId: string, action: DuoAction) => Promise<boolean>;
}

function errorText(err: unknown): string {
  return trBackend(err instanceof Error ? err.message : String(err));
}

export const useDuo = create<DuoStore>((set, get) => ({
  byConversation: {},
  recent: [],
  modality: {},
  busy: {},
  showTransfers: {},
  toggleTransfers(duoId) {
    set((s) => ({ showTransfers: { ...s.showTransfers, [duoId]: !s.showTransfers[duoId] } }));
  },

  async load(conversationId) {
    try {
      const views = await api.duoList(conversationId);
      set((s) => ({ byConversation: { ...s.byConversation, [conversationId]: views ?? [] } }));
    } catch {
      // Sin datos de Duo la conversación se muestra igual.
    }
  },

  async loadRecent() {
    try {
      const views = await api.duoRecent();
      set({ recent: views ?? [] });
    } catch {
      set({ recent: [] });
    }
  },

  upsert(view) {
    const cid = view.run.conversationId;
    set((s) => {
      const list = s.byConversation[cid] ?? [];
      const at = list.findIndex((v) => v.run.id === view.run.id);
      // Los eventos pueden llegar desordenados: nunca se sustituye una revisión más reciente.
      if (at >= 0 && list[at].run.revision > view.run.revision) return s;
      const next = at >= 0 ? list.map((v, i) => (i === at ? view : v)) : [...list, view];
      const recentAt = s.recent.findIndex((v) => v.run.id === view.run.id);
      const recent = recentAt >= 0
        ? s.recent.map((v, i) => (i === recentAt && v.run.revision <= view.run.revision ? view : v))
        : [view, ...s.recent].slice(0, 50);
      return { byConversation: { ...s.byConversation, [cid]: next }, recent };
    });
  },

  setModality(conversationId, modality) {
    set((s) => ({ modality: { ...s.modality, [conversationId]: modality } }));
  },

  async start(conversationId, text, attachments) {
    const state = useStore.getState();
    if (!isDuoExperimentalEnabled(state.settings)) {
      state.toast(tr('Activa Modo Duo en Ajustes → Funciones experimentales para iniciar una ejecución Duo.'), 'error');
      return false;
    }
    const conv = state.conversations.find((c) => c.id === conversationId);
    if (!conv) return false;
    if (attachments.length) {
      state.toast(tr('Duo Mode no admite adjuntos en esta versión. Quítalos o usa un agente individual.'), 'error');
      return false;
    }
    const roles = duoRoles(state.settings);
    const modality = get().modality[conversationId] ?? duoModality(state.settings);
    const missing = (Object.entries(roles) as [DuoRole, RoleResolution][]).find(([role, r]) => (role !== 'reviewer' || modality !== 'quick') && r.status !== 'ok');
    if (missing) {
      const [, r] = missing;
      state.toast(r.status === 'loading' ? tr('Consultando los modelos de Claude Code y Codex…') : r.status === 'unavailable' ? r.reason : '', 'error');
      return false;
    }
    const pick = (r: RoleResolution) => (r.status === 'ok' ? { model: r.model.id, effort: r.effort } : { model: '', effort: null });
    const limits = duoLimits(state.settings);
    const config: DuoConfig = {
      architect: { ...pick(roles.architect), agent: roleAgent('architect', state.settings) }, builder: { ...pick(roles.builder), agent: roleAgent('builder', state.settings) }, reviewer: { ...pick(roles.reviewer), agent: roleAgent('reviewer', state.settings) },
      ...limits,
      builderPermissions: permissionsFor(conv, 'codex', state.settings),
      claudePermissions: permissionsFor(conv, 'claude', state.settings),
    };
    set((s) => ({ busy: { ...s.busy, [conversationId]: true } }));
    try {
      const view = await api.duoStart({ conversationId, text, modality, config });
      get().upsert(view);
      // Igual que un envío normal: el chat provisional pasa a definitivo. Sin esto no aparecía en la
      // lista y «Nueva conversación» lo reutilizaba como vacío (QA nativa, 30-11-2026).
      useStore.setState((s) => ({
        conversations: s.conversations.map((c) => (c.id === conversationId ? { ...c, started: true, updatedAt: Date.now() } : c)),
      }));
      return true;
    } catch (err) {
      state.toast(errorText(err), 'error');
      return false;
    } finally {
      set((s) => ({ busy: { ...s.busy, [conversationId]: false } }));
    }
  },

  async act(duoId, action) {
    try {
      const view = await api.duoAction(duoId, action);
      get().upsert(view);
      if (action.kind === 'instruct') useStore.getState().toast(tr('Instrucción guardada: Duovra la entregará en la siguiente fase.'));
      return true;
    } catch (err) {
      useStore.getState().toast(errorText(err), 'error');
      return false;
    }
  },
}));

/** Ejecución Duo activa (sin terminar) de una conversación. */
export function activeDuo(views: DuoView[] | undefined): DuoView | undefined {
  return views?.find((v) => !isTerminal(v.run.state));
}

/** Configuración efectiva de los tres papeles según los catálogos reales y los Ajustes. */
export function duoRoles(settings: Record<string, unknown>): Record<DuoRole, RoleResolution> {
  const s = useStore.getState();
  const claude = s.catalogs.claude;
  const models = (c: typeof claude) => (!c || c === 'loading' ? null : 'error' in c ? [] : catalogModels(c));
  return {
    architect: resolveRole('architect', models(s.catalogs[roleAgent('architect', settings)]), settings),
    builder: resolveRole('builder', models(s.catalogs[roleAgent('builder', settings)]), settings),
    reviewer: resolveRole('reviewer', models(s.catalogs[roleAgent('reviewer', settings)]), settings),
  };
}

let subscribed = false;
/** Suscripción única al evento del backend. */
export async function subscribeDuoEvents(): Promise<() => void> {
  if (subscribed) return () => undefined;
  subscribed = true;
  const off = await listen<DuoView>('duo-event', ({ payload }) => {
    if (payload?.run) useDuo.getState().upsert(payload);
  });
  return () => { subscribed = false; off(); };
}
