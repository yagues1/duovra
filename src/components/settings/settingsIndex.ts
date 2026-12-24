// Índice de Ajustes (1.0.38): una entrada por fila. La fila (`Row`) y el buscador leen de aquí la etiqueta y la
// descripción, así que no pueden desincronizarse. `settingsIndex.test.tsx` comprueba que cada entrada se pinta
// en su sección y que no hay filas sin entrada.
import { tr } from '../../i18n';
import { shortcutDefaults } from '../../lib/actions';
import { useStore, type SettingsSection } from '../../state/store';
import { shortcutName } from './shortcutName';

export interface SettingEntry {
  section: SettingsSection;
  /** Título del bloque donde está la fila; en los resultados sirve de ruta. */
  group: string;
  label: string;
  hint?: string;
  /** Palabras con las que también se busca, separadas por espacios. No se muestran. */
  keywords?: string;
  /** Falso si la fila no existe ahora (por ejemplo, sin conversación abierta). */
  available?: () => boolean;
}

const conversationOpen = () => useStore.getState().conversations.some((c) => c.id === useStore.getState().activeConversationId && c.started);

// Getters: se traducen al leerlos, así cambian de idioma sin reiniciar.
export const SETTINGS = {
  // ── General ──
  language: { section: 'general', get group() { return tr('Idioma e inicio'); }, get label() { return tr('Idioma de la interfaz'); }, get hint() { return tr('No traduce respuestas, código ni rutas.'); }, keywords: 'language idioma español english inglés' },
  startView: { section: 'general', get group() { return tr('Idioma e inicio'); }, get label() { return tr('Pantalla inicial'); }, get hint() { return tr('Se aplica en el próximo inicio.'); } },
  restore: { section: 'general', get group() { return tr('Idioma e inicio'); }, get label() { return tr('Restaurar la última conversación'); }, get hint() { return tr('Desactivado, se abre el último proyecto sin elegir conversación.'); } },
  noticeToast: { section: 'general', get group() { return tr('Avisos de tareas'); }, get label() { return tr('Aviso al terminar una tarea'); }, get hint() { return tr('Dentro de Duovra, si estás viendo otra conversación.'); }, get keywords() { return tr('notificaciones'); } },
  noticeAttention: { section: 'general', get group() { return tr('Avisos de tareas'); }, get label() { return tr('Resaltar en la barra de tareas'); }, get hint() { return tr('El icono parpadea si Duovra está en segundo plano.'); }, get keywords() { return tr('notificaciones'); } },
  noticeNative: { section: 'general', get group() { return tr('Avisos de tareas'); }, get label() { return tr('Notificaciones de Windows'); }, get hint() { return tr('Al terminar, fallar o pedir permiso. Sin prompts ni respuestas.'); } },
  noticeSound: { section: 'general', get group() { return tr('Avisos de tareas'); }, get label() { return tr('Aviso sonoro'); }, get hint() { return tr('Un tono breve si Duovra está en segundo plano.'); }, get keywords() { return tr('sonido audio notificaciones'); } },

  // ── Apariencia ──
  accent: { section: 'appearance', get group() { return tr('Interfaz'); }, get label() { return tr('Color de acento'); }, get keywords() { return tr('tema matiz'); } },
  density: { section: 'appearance', get group() { return tr('Interfaz'); }, get label() { return tr('Densidad'); }, get hint() { return tr('Espacio entre mensajes, filas y listas.'); } },
  readingSize: { section: 'appearance', get group() { return tr('Interfaz'); }, get label() { return tr('Texto de la conversación'); }, get keywords() { return tr('letra fuente tamaño'); } },
  textScale: { section: 'appearance', get group() { return tr('Interfaz'); }, get label() { return tr('Escala de la interfaz'); }, keywords: 'zoom' },
  contrast: { section: 'appearance', get group() { return tr('Interfaz'); }, get label() { return tr('Contraste alto'); }, get hint() { return tr('Refuerza bordes y aclara los textos secundarios.'); }, get keywords() { return tr('accesibilidad'); } },
  background: { section: 'appearance', get group() { return tr('Fondo'); }, get label() { return tr('Fondo de la conversación'); }, get keywords() { return tr('imagen patrón preset papel tapiz'); } },
  animations: { section: 'appearance', get group() { return tr('Movimiento'); }, get label() { return tr('Animaciones'); }, get keywords() { return tr('accesibilidad'); } },
  intensity: { section: 'appearance', get group() { return tr('Movimiento'); }, get label() { return tr('Nivel de efectos'); }, get hint() { return tr('Automático baja un nivel si cae el rendimiento.'); }, get keywords() { return tr('rendimiento intensidad'); } },
  mascots: { section: 'appearance', get group() { return tr('Movimiento'); }, get label() { return tr('Mascotas'); }, get hint() { return tr('Discretas conserva los gestos y quita el movimiento continuo.'); }, keywords: 'Aura Flujo Nexo' },
  resetAppearance: { section: 'appearance', get group() { return tr('Apariencia'); }, get label() { return tr('Restablecer la apariencia'); }, get hint() { return tr('Tus presets de fondo se conservan.'); } },

  // ── Atajos ──
  shortcuts: { section: 'shortcuts', get group() { return tr('Atajos de teclado'); }, get label() { return tr('Navegación'); }, get hint() { return tr('Pulsa un atajo y después la nueva combinación. Esc cancela.'); } },
  shortcutsComposer: { section: 'shortcuts', get group() { return tr('Atajos de teclado'); }, get label() { return tr('Cuadro de escritura'); } },

  // ── Proveedores ──
  accountClaude: { section: 'providers', group: 'Claude Code', get label() { return tr('Cuenta de {agent}', { agent: 'Claude Code' }); }, get keywords() { return tr('iniciar sesión suscripción perfil'); } },
  modelClaude: { section: 'providers', group: 'Claude Code', get label() { return tr('Modelo predeterminado de {agent}', { agent: 'Claude Code' }); }, get keywords() { return tr('razonamiento esfuerzo'); } },
  thinking: { section: 'providers', group: 'Claude Code', get label() { return tr('Resúmenes de razonamiento'); }, get hint() { return tr('Solo en las sesiones que abre Duovra. Algunos modelos no los entregan.'); }, keywords: 'showThinkingSummaries thinking' },
  catalogClaude: { section: 'providers', group: 'Claude Code', get label() { return tr('Modelos de {agent}', { agent: 'Claude Code' }); }, get keywords() { return tr('catálogo'); } },
  pathClaude: { section: 'providers', group: 'Claude Code', get label() { return tr('Ejecutable de {agent}', { agent: 'Claude Code' }); }, get keywords() { return tr('ruta instalación versión CLI PATH'); } },
  accountCodex: { section: 'providers', group: 'Codex', get label() { return tr('Cuenta de {agent}', { agent: 'Codex' }); }, get keywords() { return tr('iniciar sesión suscripción perfil'); } },
  modelCodex: { section: 'providers', group: 'Codex', get label() { return tr('Modelo predeterminado de {agent}', { agent: 'Codex' }); }, get keywords() { return tr('razonamiento esfuerzo'); } },
  catalogCodex: { section: 'providers', group: 'Codex', get label() { return tr('Modelos de {agent}', { agent: 'Codex' }); }, get keywords() { return tr('catálogo'); } },
  pathCodex: { section: 'providers', group: 'Codex', get label() { return tr('Ejecutable de {agent}', { agent: 'Codex' }); }, get keywords() { return tr('ruta instalación versión CLI PATH'); } },
  accountGoogle: { section: 'providers', group: 'Google', get label() { return tr('Cuenta de {agent}', { agent: 'Google' }); }, get keywords() { return tr('iniciar sesión suscripción perfil'); } },
  modelGoogle: { section: 'providers', group: 'Google', get label() { return tr('Modelo predeterminado de {agent}', { agent: 'Google' }); }, get keywords() { return tr('razonamiento esfuerzo'); } },
  catalogGoogle: { section: 'providers', group: 'Google', get label() { return tr('Modelos de {agent}', { agent: 'Google' }); }, get keywords() { return tr('catálogo'); } },
  pathGoogle: { section: 'providers', group: 'Google', get label() { return tr('Ejecutable de {agent}', { agent: 'Google' }); }, get keywords() { return tr('ruta instalación versión CLI PATH'); } },

  // ── Permisos ──
  claudePermission: { section: 'permissions', get group() { return tr('Permisos por agente'); }, get label() { return tr('Permisos de {agent}', { agent: 'Claude Code' }); }, get keywords() { return tr('aprobaciones autorizar herramientas'); } },
  codexApproval: { section: 'permissions', get group() { return tr('Permisos por agente'); }, get label() { return tr('Aprobaciones de Codex'); }, get keywords() { return tr('permisos autorizar herramientas'); } },
  codexSandbox: { section: 'permissions', get group() { return tr('Permisos por agente'); }, get label() { return tr('Sandbox de Codex'); }, get keywords() { return tr('permisos archivos escritura'); } },
  googlePermission: { section: 'permissions', get group() { return tr('Permisos por agente'); }, get label() { return tr('Permisos de {agent}', { agent: 'Google' }); }, keywords: 'Antigravity agy' },
  capabilities: { section: 'permissions', get group() { return tr('Avanzado'); }, get label() { return tr('Capacidades de los agentes'); }, get hint() { return tr('Lo que comunica cada CLI instalada y lo que Duovra integra hoy.'); } },

  // ── Contexto y memoria ──
  contextShare: { section: 'context', get group() { return tr('Contexto compartido'); }, get label() { return tr('Compartir contexto entre agentes'); } },
  contextMode: { section: 'context', get group() { return tr('Contexto compartido'); }, get label() { return tr('Modo de transferencia'); } },
  autoCompact: { section: 'context', get group() { return tr('Compactación'); }, get label() { return tr('Compactación automática'); }, get hint() { return tr('Resume la sesión de Claude Code o Codex al llegar al umbral.'); } },
  compactThreshold: { section: 'context', get group() { return tr('Compactación'); }, get label() { return tr('Umbral de tokens'); } },
  compactResend: { section: 'context', get group() { return tr('Compactación'); }, get label() { return tr('Recordar la memoria tras compactar'); }, get hint() { return tr('Reenvía instrucciones y recuerdos con el siguiente mensaje.'); } },
  conversationMode: { section: 'context', get group() { return tr('Conversación actual'); }, get label() { return tr('Modo de esta conversación'); }, available: conversationOpen },
  conversationMemory: { section: 'context', get group() { return tr('Conversación actual'); }, get label() { return tr('Memoria compartida'); }, get keywords() { return tr('recuerdos'); }, available: conversationOpen },

  // ── Conversaciones ──
  defaultAgent: { section: 'agents', get group() { return tr('Conversaciones nuevas'); }, get label() { return tr('Agente predeterminado'); }, get hint() { return tr('Puedes cambiarlo en cada mensaje.'); } },
  worktrees: { section: 'agents', get group() { return tr('Conversaciones nuevas'); }, get label() { return tr('Ubicación de los worktrees'); }, get keywords() { return tr('carpeta'); } },
  enterSends: { section: 'agents', get group() { return tr('Escritura y lectura'); }, get label() { return tr('Enviar mensajes con'); }, keywords: 'Enter Ctrl' },
  chatWidth: { section: 'agents', get group() { return tr('Escritura y lectura'); }, get label() { return tr('Anchura de la conversación'); } },
  codeScale: { section: 'agents', get group() { return tr('Escritura y lectura'); }, get label() { return tr('Tamaño del código'); }, get keywords() { return tr('letra fuente tamaño'); } },
  snippets: { section: 'agents', group: 'Snippets', label: 'Snippets', get hint() { return tr('Escribe /disparador en el compositor para insertar una plantilla. Nunca envía nada.'); }, get keywords() { return tr('plantillas variables'); } },

  // ── Bots ──
  botsAgent: { section: 'bots', get group() { return tr('Al crear un bot'); }, get label() { return tr('Proveedor'); }, get keywords() { return tr('agente'); } },
  botsModel: { section: 'bots', get group() { return tr('Al crear un bot'); }, get label() { return tr('Modelo'); } },
  botsPermission: { section: 'bots', get group() { return tr('Al crear un bot'); }, get label() { return tr('Permisos'); } },
  botsQuota: { section: 'bots', get group() { return tr('Uso'); }, get label() { return tr('Corte de cuota para bots'); }, get hint() { return tr('Se paran al llegar a ese uso y te guardan el resto.'); } },
  botsRoutines: { section: 'bots', get group() { return tr('Uso'); }, get label() { return tr('Pausar rutinas programadas'); }, get hint() { return tr('Tus mensajes siguen funcionando.'); } },
  botsNotices: { section: 'bots', get group() { return tr('Uso'); }, get label() { return tr('Avisos de Bots'); }, get hint() { return tr('Nunca muestran mensajes ni respuestas.'); }, get keywords() { return tr('notificaciones'); } },
  botsAdvanced: { section: 'bots', get group() { return tr('Uso'); }, get label() { return tr('Límites avanzados de Bots'); }, get keywords() { return tr('razonamiento delegaciones simultáneos concurrencia'); } },
  botsFiles: { section: 'bots', get group() { return tr('Archivos de los bots'); }, get label() { return tr('Carpeta de los bots'); }, get hint() { return tr('No se incluyen en las copias de seguridad: cópialos aparte.'); }, get keywords() { return tr('espacio disco almacenamiento'); } },

  // ── Cuotas y uso ──
  quota: { section: 'usage', get group() { return tr('Cuotas y uso'); }, get label() { return tr('Cuota restante'); }, get hint() { return tr('Se actualiza sola al terminar cada turno y con la ventana activa.'); }, get keywords() { return tr('límites consumo'); } },
  statistics: { section: 'usage', get group() { return tr('Cuotas y uso'); }, get label() { return tr('Estadísticas'); }, get hint() { return tr('Coste real con caché por proveedor, modelo y proyecto.'); }, get keywords() { return tr('coste consumo tokens'); } },

  // ── Privacidad y datos ──
  telemetryExclude: { section: 'data', get group() { return tr('Privacidad y estadísticas'); }, get label() { return tr('Excluir este equipo de las estadísticas'); }, get keywords() { return tr('telemetría envío'); } },
  telemetryOptional: { section: 'data', get group() { return tr('Privacidad y estadísticas'); }, get label() { return tr('Estadísticas opcionales'); }, get keywords() { return tr('telemetría consentimiento'); } },
  telemetryDetails: { section: 'data', get group() { return tr('Privacidad y estadísticas'); }, get label() { return tr('Tratamiento de datos'); }, get keywords() { return tr('telemetría política derechos conservación'); } },
  telemetryQueue: { section: 'data', get group() { return tr('Privacidad y estadísticas'); }, get label() { return tr('Diagnóstico de envío local'); }, get keywords() { return tr('telemetría cola'); } },
  backupCreate: { section: 'data', get group() { return tr('Copias de seguridad'); }, get label() { return tr('Crear copia'); }, get hint() { return tr('Proyectos, conversaciones y ajustes. Sin código ni credenciales.'); }, get keywords() { return tr('exportar respaldo'); } },
  backupRestore: { section: 'data', get group() { return tr('Copias de seguridad'); }, get label() { return tr('Restaurar copia'); }, get hint() { return tr('Verás su contenido antes de cambiar nada. Duovra se reinicia.'); }, get keywords() { return tr('importar respaldo'); } },
  dataLocation: { section: 'data', get group() { return tr('Datos locales'); }, get label() { return tr('Ubicación de los datos'); }, keywords: 'studio.sqlite3 SQLite' },

  // ── Actualizaciones y soporte ──
  updateVersion: { section: 'about', get group() { return tr('Actualizaciones'); }, get label() { return tr('Versión instalada'); } },
  updateCheck: { section: 'about', get group() { return tr('Actualizaciones'); }, get label() { return tr('Buscar actualizaciones'); } },
  updateAuto: { section: 'about', get group() { return tr('Actualizaciones'); }, get label() { return tr('Comprobar al iniciar'); }, get hint() { return tr('También cada 4 horas. No descarga nada sin tu confirmación.'); } },
  updateNotify: { section: 'about', get group() { return tr('Actualizaciones'); }, get label() { return tr('Avisar de versiones nuevas'); } },
  updateCli: { section: 'about', get group() { return tr('Actualizaciones'); }, get label() { return tr('Comprobar versiones de las CLIs'); }, get hint() { return tr('Consulta npm y GitHub en segundo plano.'); } },
  report: { section: 'about', get group() { return tr('Soporte'); }, get label() { return tr('Reportar un problema'); }, get hint() { return tr('Ves todo lo que se envía antes de enviarlo.'); }, get keywords() { return tr('error fallo ayuda'); } },
  documentation: { section: 'about', get group() { return tr('Soporte'); }, get label() { return tr('Enlaces del proyecto'); }, get keywords() { return tr('ayuda documentación código fuente licencia historial de cambios'); } },
  diagnostics: { section: 'about', get group() { return tr('Soporte'); }, get label() { return tr('Diagnóstico técnico'); }, get keywords() { return tr('rendimiento sistema registro') + ' WebView2 fps'; } },
} satisfies Record<string, SettingEntry>;

export type SettingId = keyof typeof SETTINGS;
export const setting = (id: SettingId): SettingEntry => SETTINGS[id];

export interface SearchHit { id: string; section: SettingsSection; group: string; label: string; hint?: string }

/** Minúsculas y sin tildes: «grafico» encuentra «Gráfico». */
export const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function entries(): (SearchHit & { keywords?: string })[] {
  const rows = (Object.keys(SETTINGS) as SettingId[]).filter((id) => setting(id).available?.() !== false).map((id) => {
    const { section, group, label, hint, keywords } = setting(id);
    return { id: id as string, section, group, label, hint, keywords };
  });
  const shortcuts = Object.keys(shortcutDefaults()).map((id) => ({ id: `shortcut-${id}`, section: 'shortcuts' as const, group: tr('Atajos de teclado'), label: shortcutName(id), hint: undefined, keywords: undefined }));
  return [...rows, ...shortcuts];
}

/**
 * Ajustes que contienen todas las palabras de la consulta en el nombre, la descripción, el bloque o la sección.
 * Primero los que empiezan por ella, después los que la llevan en el nombre y al final el resto.
 */
export function searchSettings(query: string, sectionLabel: (id: SettingsSection) => string): SearchHit[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const rank = (label: string) => (label.startsWith(words.join(' ')) ? 0 : words.every((w) => label.includes(w)) ? 1 : 2);
  return entries()
    .map((entry) => ({ entry, label: fold(entry.label), all: fold([entry.label, entry.hint, entry.group, entry.keywords, sectionLabel(entry.section)].filter(Boolean).join(' ')) }))
    .filter(({ all }) => words.every((w) => all.includes(w)))
    .map(({ entry: { keywords: _, ...hit }, label }) => ({ hit, rank: rank(label) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ hit }) => hit);
}
