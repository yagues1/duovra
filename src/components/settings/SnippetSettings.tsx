// Ajustes → Conversaciones → Snippets (1.0.26): crear, editar y eliminar plantillas del compositor.
// 1.0.27: ámbito «Solo este proyecto», filtro de la lista y variables dinámicas al expandir.
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import { useStore } from '../../state/store';
import {
  CURSOR_MARK, filterSnippets, MAX_BODY, MAX_DESCRIPTION, MAX_TRIGGER, newSnippetId, normalizeTrigger, parseSnippets, snippetPreview,
  snippetProblem, SNIPPETS_SETTING, type Snippet, type SnippetFilter,
} from '../../lib/snippets';
import { Card, Segmented, Select } from '../ui/Controls';
import { confirmDialog } from '../ui/Dialog';
import { tr } from '../../i18n';
import { Fold } from './parts';
import { setting } from './settingsIndex';

type Draft = { id?: string; trigger: string; description: string; body: string; projectId?: string };
const EMPTY: Draft = { trigger: '', description: '', body: '' };

export function SnippetSettings() {
  const stored = useStore((s) => s.settings[SNIPPETS_SETTING]);
  const setSetting = useStore((s) => s.setSetting);
  const projectId = useStore((s) => s.activeProjectId);
  const projects = useStore((s) => s.projects);
  const project = projects.find((p) => p.id === projectId);
  const snippets = useMemo(() => parseSnippets(stored), [stored]);
  const [filter, setFilter] = useState<SnippetFilter>('all');
  const visible = useMemo(() => filterSnippets(snippets, filter, projectId), [snippets, filter, projectId]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId();
  const projectName = (pid?: string) => projects.find((p) => p.id === pid)?.name ?? tr('Proyecto eliminado');

  const save = (next: Snippet[]) => void setSetting(SNIPPETS_SETTING, next);
  const submit = () => {
    if (!draft) return;
    const issue = snippetProblem(draft, snippets, draft.id);
    if (issue) { setProblem(issue); return; }
    const snippet: Snippet = {
      id: draft.id ?? newSnippetId(), trigger: normalizeTrigger(draft.trigger),
      description: draft.description.trim().slice(0, MAX_DESCRIPTION), body: draft.body,
      ...(draft.projectId ? { projectId: draft.projectId } : {}),
    };
    save(draft.id ? snippets.map((s) => (s.id === draft.id ? snippet : s)) : [...snippets, snippet]);
    setDraft(null);
    setProblem(null);
  };
  const remove = async (snippet: Snippet) => {
    const ok = await confirmDialog({
      title: tr('¿Eliminar /{trigger}?', { trigger: snippet.trigger }),
      body: tr('El snippet dejará de aparecer en el compositor. Los mensajes ya enviados no cambian.'),
      confirmLabel: tr('Eliminar'), danger: true,
    });
    if (ok) save(snippets.filter((s) => s.id !== snippet.id));
  };
  const edit = (next: Partial<Draft>) => { setDraft((d) => (d ? { ...d, ...next } : d)); setProblem(null); };
  const startNew = () => {
    setDraft({ ...EMPTY, ...(filter === 'project' && projectId ? { projectId } : {}) });
    setProblem(null);
  };

  return (
    <Card name="snippets" title={setting('snippets').label} description={setting('snippets').hint}
      actions={!draft && <button type="button" className="btn" onClick={startNew}><Plus size={13} aria-hidden />{tr('Nuevo snippet')}</button>}>
      {snippets.length > 0 && <div className="snippet-filter">
        <Segmented id={id + '-filter'} label={tr('Mostrar snippets')} value={filter} onChange={setFilter} options={[
          { value: 'all', label: tr('Todos') },
          { value: 'global', label: tr('Globales') },
          ...(projectId ? [{ value: 'project' as const, label: tr('Este proyecto') }] : []),
        ]} />
      </div>}
      {snippets.length === 0 && !draft && <p className="setting-note">{tr('Todavía no tienes snippets.')}</p>}
      {snippets.length > 0 && visible.length === 0 && <p className="setting-note">{tr('Ningún snippet en este filtro.')}</p>}
      {visible.length > 0 && <ul className="snippet-list">
        {visible.map((snippet) => (
          <li key={snippet.id} className="snippet-row" data-editing={draft?.id === snippet.id || undefined}>
            <div className="snippet-text">
              <code>/{snippet.trigger}</code>
              <span>{snippet.description || snippetPreview(snippet.body)}</span>
            </div>
            {snippet.projectId && <span className="snippet-scope">{projectName(snippet.projectId)}</span>}
            <button type="button" className="btn-icon" aria-label={tr('Editar /{trigger}', { trigger: snippet.trigger })}
              onClick={() => { setDraft({ ...snippet }); setProblem(null); }}><Pencil size={14} aria-hidden /></button>
            <button type="button" className="btn-icon" aria-label={tr('Eliminar /{trigger}', { trigger: snippet.trigger })}
              onClick={() => void remove(snippet)}><Trash2 size={14} aria-hidden /></button>
          </li>
        ))}
      </ul>}
      {draft && <form className="snippet-form" aria-label={draft.id ? tr('Editar snippet') : tr('Nuevo snippet')}
        onSubmit={(event) => { event.preventDefault(); submit(); }}>
        <div className="snippet-form-row">
          <label htmlFor={id + '-trigger'}>{tr('Disparador')}</label>
          <div className="snippet-trigger">
            <span aria-hidden>/</span>
            <input id={id + '-trigger'} className="input" autoFocus required maxLength={MAX_TRIGGER + 1} value={draft.trigger}
              placeholder={tr('revision')} spellCheck={false} autoComplete="off" onChange={(e) => edit({ trigger: e.target.value })} />
          </div>
        </div>
        <div className="snippet-form-row">
          <label htmlFor={id + '-scope'}>{tr('Ámbito')}</label>
          <Select id={id + '-scope'} label={tr('Ámbito')} align="start" value={draft.projectId ?? ''} onChange={(next) => edit({ projectId: next || undefined })} options={[
            { value: '', label: tr('Todos los proyectos') },
            ...(project ? [{ value: project.id, label: tr('Solo este proyecto ({project})', { project: project.name }) }] : []),
            ...(draft.projectId && draft.projectId !== project?.id ? [{ value: draft.projectId, label: tr('Solo en {project}', { project: projectName(draft.projectId) }) }] : []),
          ]} />
        </div>
        <div className="snippet-form-row">
          <label htmlFor={id + '-description'}>{tr('Descripción breve')}</label>
          <input id={id + '-description'} className="input" maxLength={MAX_DESCRIPTION} value={draft.description}
            placeholder={tr('Opcional')} onChange={(e) => edit({ description: e.target.value })} />
        </div>
        <div className="snippet-form-row">
          <label htmlFor={id + '-body'}>{tr('Texto a insertar')}</label>
          <textarea id={id + '-body'} className="input snippet-body selectable" rows={5} maxLength={MAX_BODY} value={draft.body}
            placeholder={tr('Revisa los cambios de {mark} y señala riesgos.', { mark: CURSOR_MARK })} onChange={(e) => edit({ body: e.target.value })} />
        </div>
        {problem && <p className="snippet-problem" role="alert">{problem}</p>}
        <div className="settings-actions">
          <button type="button" className="btn" onClick={() => { setDraft(null); setProblem(null); }}>{tr('Cancelar')}</button>
          <button type="submit" className="btn btn-primary">{tr('Guardar')}</button>
        </div>
      </form>}
      <Fold title={tr('Variables')}>
        <dl className="snippet-vars">
          <div><dt>{CURSOR_MARK}</dt><dd>{tr('posición del cursor')}</dd></div>
          <div><dt>{'{branch}'}</dt><dd>{tr('rama actual')}</dd></div>
          <div><dt>{'{file}'}</dt><dd>{tr('último archivo mencionado')}</dd></div>
          <div><dt>{'{selection}'}</dt><dd>{tr('texto seleccionado')}</dd></div>
          <div><dt>{'{clipboard}'}</dt><dd>{tr('portapapeles')}</dd></div>
        </dl>
      </Fold>
    </Card>
  );
}
