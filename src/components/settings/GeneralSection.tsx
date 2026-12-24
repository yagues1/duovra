import { asLanguagePref, LANGUAGE_KEY, tr, type LanguagePref } from '../../i18n';
import { playChime, SOUND_SETTING } from '../../lib/chime';
import { platform } from '../../lib/platform';
import { Card, Segmented, Switch } from '../ui/Controls';
import { Row, useSetting } from './parts';
import { setting } from './settingsIndex';

export function GeneralSection() {
  const [language, setLanguage] = useSetting<LanguagePref>(LANGUAGE_KEY, 'system');
  const [startView, setStartView] = useSetting<'last' | 'projects'>('startup.view', 'last');
  const [restore, setRestore] = useSetting('startup.restoreConversation', true);
  return (
    <>
      <Card title={setting('language').group}>
        <Row id="language">
          <Segmented id="language" value={asLanguagePref(language)} onChange={setLanguage} options={[
            { value: 'system', label: platform() === 'windows' ? tr('Idioma de Windows') : tr('Idioma del sistema') },
            { value: 'es', label: 'Español' },
            { value: 'en', label: 'English' },
          ]} />
        </Row>
        <Row id="startView">
          <Segmented id="start-view" value={startView} onChange={setStartView} options={[
            { value: 'last', label: tr('Última conversación') },
            { value: 'projects', label: tr('Proyectos') },
          ]} />
        </Row>
        <Row id="restore">
          <Switch label={setting('restore').label} checked={restore} onChange={setRestore} />
        </Row>
      </Card>
      <TaskNotices />
    </>
  );
}

function TaskNotices() {
  const [toast, setToast] = useSetting('notify.taskToast', true);
  const [attention, setAttention] = useSetting('notify.taskAttention', true);
  const [native, setNative] = useSetting('notify.native', true);
  const [sound, setSound] = useSetting(SOUND_SETTING, false);
  return (
    <Card title={setting('noticeToast').group}>
      <Row id="noticeToast"><Switch label={setting('noticeToast').label} checked={toast} onChange={setToast} /></Row>
      <Row id="noticeAttention"><Switch label={setting('noticeAttention').label} checked={attention} onChange={setAttention} /></Row>
      <Row id="noticeNative"><Switch label={setting('noticeNative').label} checked={native} onChange={setNative} /></Row>
      <Row id="noticeSound">
        <button type="button" className="btn" onClick={() => playChime('finished')}>{tr('Probar')}</button>
        {/* Activarlo es un gesto del usuario: el contexto de audio queda desbloqueado y se oye el tono. */}
        <Switch label={setting('noticeSound').label} checked={sound} onChange={(on) => { setSound(on); if (on) playChime('finished'); }} />
      </Row>
    </Card>
  );
}
