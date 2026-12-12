import { Check, CheckCircle2, ImagePlus, Loader2, Send, TriangleAlert, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { distribution, type DistributionInfo } from '../../lib/distribution';
import { errorText } from '../../lib/ipc';
import { CATEGORIES, categoryLabel, type Category, confirmedReport, MAX_CAPTURE_BYTES, REPORT_LIMITS, validateReportDraft, type ReportDraft, type ReportValidationIssue } from '../../lib/report';
import { useStore } from '../../state/store';
import { DistributionDialog } from './DistributionDialog';
import { Select } from '../ui/Controls';
import { tr } from '../../i18n';

const EMPTY: ReportDraft = { title: '', description: '', steps: '', expected: '', category: 'funcional', consent: false };
/** Borrador local (solo texto y categoría; nunca la captura ni el consentimiento). */
const DRAFT_KEY = 'report.draft';

type SavedDraft = Partial<ReportDraft> & { id?: string; attempted?: boolean };

function persistDraft(draft: ReportDraft, id: string, attempted: boolean, requirePersistence = false) {
  const { consent: _consent, ...text } = draft;
  return useStore.getState().setSetting(DRAFT_KEY, { ...text, id, attempted }, requirePersistence);
}

function savedDraft(): ReportDraft {
  const raw = useStore.getState().settings[DRAFT_KEY] as Partial<ReportDraft> | undefined;
  if (!raw || typeof raw !== 'object') return EMPTY;
  const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  return {
    title: text(raw.title, REPORT_LIMITS.title),
    description: text(raw.description, REPORT_LIMITS.description),
    steps: text(raw.steps, REPORT_LIMITS.steps),
    expected: text(raw.expected, REPORT_LIMITS.expected),
    category: raw.category && Object.hasOwn(CATEGORIES, raw.category) ? raw.category : 'funcional',
    consent: false,
  };
}
const fields = () => ({
  title: tr('Título del problema'),
  description: tr('Descripción'),
  steps: tr('Pasos para reproducirlo'),
  expected: tr('Resultado esperado (opcional)'),
});

async function prepareCapture(file: File) {
  if (!['image/png', 'image/jpeg'].includes(file.type) || file.size > 8_000_000) throw new Error(tr('Elige una imagen PNG o JPEG de hasta 8 MB.'));
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d', { alpha: false });
  try {
    if (!ctx) throw new Error(tr('No se pudo preparar la imagen.'));
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }
  const image = canvas.toDataURL('image/jpeg', 0.82);
  if (!image.startsWith('data:image/jpeg;base64,') || image.length > MAX_CAPTURE_BYTES / 3 * 4) throw new Error(tr('La captura preparada supera 1 MB.'));
  return image;
}

export function ReportDialog({ info, onClose }: { info?: DistributionInfo; onClose: () => void }) {
  const uid = useId();
  const [draft, setDraft] = useState(savedDraft);
  const [invalid, setInvalid] = useState<keyof ReportDraft>();
  const [capture, setCapture] = useState<string>();
  const [preparing, setPreparing] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [issue, setIssue] = useState<number>();
  const [locked, setLocked] = useState(false);
  const [id, setId] = useState(() => {
    const saved = useStore.getState().settings[DRAFT_KEY] as SavedDraft | undefined;
    return saved?.id ?? crypto.randomUUID();
  });
  const sent = useRef((useStore.getState().settings[DRAFT_KEY] as SavedDraft | undefined)?.attempted === true);
  const pending = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const receiptRef = useRef<HTMLHeadingElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const consentRef = useRef<HTMLInputElement>(null);
  const [consentVisible, setConsentVisible] = useState(true);
  const validation = validateReportDraft(draft);
  const firstIssue = validation.issues[0];
  const fieldLabel = (field: keyof ReportDraft) => field === 'consent' ? tr('Autorización') : field === 'category' ? tr('Categoría') : fields()[field];
  const issueText = (item: ReportValidationIssue) => item.reason === 'length'
    ? tr('{field}: el texto revisado ocupa {length} caracteres; el máximo es {limit}. Acorta el contenido.', { field: fieldLabel(item.field), length: item.length, limit: item.limit })
    : item.reason === 'consent' ? tr('Confirma tu consentimiento para continuar.')
    : item.reason === 'category' ? tr('Elige una categoría válida.')
    : tr('Completa el campo {field} con texto válido.', { field: fieldLabel(item.field) });
  const visibleIssue = (field: keyof ReportDraft) => validation.issues.find((item) => item.field === field && (field === invalid || (field in REPORT_LIMITS && String(draft[field]).length > 0)));
  const focusField = (field: keyof ReportDraft) => {
    setInvalid(field);
    const node = document.getElementById(`${uid}-${field}`);
    node?.scrollIntoView({ block: 'center', behavior: 'instant' });
    node?.focus({ preventScroll: true });
  };

  useEffect(() => {
    const scroll = scrollRef.current;
    const consent = consentRef.current;
    if (!scroll || !consent) return;
    const measure = () => {
      const area = scroll.getBoundingClientRect();
      const box = consent.getBoundingClientRect();
      setConsentVisible(box.top >= area.top && box.bottom <= area.bottom);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(scroll);
    observer.observe(scroll.firstElementChild!);
    observer.observe(consent.closest('fieldset')!);
    scroll.addEventListener('scroll', measure, { passive: true });
    measure();
    return () => { observer.disconnect(); scroll.removeEventListener('scroll', measure); };
  }, [issue, capture, error]);

  useEffect(() => {
    if (issue) receiptRef.current?.focus();
  }, [issue]);

  // Un cambio de adjunto o datos técnicos requiere autorizar de nuevo el contenido efectivo.
  useEffect(() => {
    setDraft((old) => old.consent ? { ...old, consent: false } : old);
  }, [capture, info?.version, info?.platform, info?.reportingEnabled]);

  // El borrador sobrevive a cerrar el formulario, a un fallo de red y a reiniciar Duovra.
  useEffect(() => {
    if (issue || pending.current) return;
    const t = window.setTimeout(() => {
      if (!pending.current) void persistDraft(draft, id, sent.current);
    }, 500);
    return () => window.clearTimeout(t);
  }, [draft, id, issue]);

  function renewAttempt() {
    if (!sent.current) return;
    setId(crypto.randomUUID());
    sent.current = false;
  }

  function update<K extends keyof ReportDraft>(field: K, value: ReportDraft[K]) {
    if (field !== 'consent') renewAttempt();
    setDraft((old) => ({ ...old, [field]: value, consent: field === 'consent' ? value === true : false }));
    if (invalid === field) {
      setInvalid(undefined);
      setError('');
    }
  }

  function dismiss() {
    if (pending.current) return;
    if (!issue) void persistDraft(draft, id, sent.current);
    onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current || preparing || !info) return;
    const { clean, issues } = validateReportDraft(draft);
    if (issues.length) {
      focusField(issues[0].field);
      return;
    }
    if (!info.reportingEnabled) {
      setError(tr('El servicio de reportes no está configurado en esta compilación. Tu borrador queda guardado en este equipo.'));
      return;
    }
    pending.current = true;
    setBusy(true);
    setError('');
    const report = { ...clean, id, version: info.version, platform: info.platform, capture: capture?.split(',')[1] };
    try {
      // El ID se conserva entre reintentos: el servicio no crea duplicados.
      setLocked(true);
      await persistDraft(draft, id, true, true);
      sent.current = true;
      const receipt = await distribution.submitReport(report);
      if (!confirmedReport(receipt, id)) throw new Error(tr('El servicio devolvió una confirmación no válida.'));
      setIssue(receipt.issueNumber);
      void useStore.getState().setSetting(DRAFT_KEY, null);
    } catch (cause) {
      setLocked(false);
      setError(tr('No se pudo confirmar el reporte. {error} Tu texto se conserva: puedes reintentar.', { error: errorText(cause) }));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function pickCapture(file: File | undefined, input: HTMLInputElement) {
    if (!file) return;
    renewAttempt();
    setPreparing(true);
    setCaptureError('');
    setCapture(undefined);
    update('consent', false);
    try {
      setCapture(await prepareCapture(file));
    } catch (cause) {
      input.value = '';
      setCaptureError(errorText(cause));
    } finally {
      setPreparing(false);
    }
  }

  function removeCapture() {
    renewAttempt();
    setCapture(undefined);
    update('consent', false);
    if (fileRef.current) fileRef.current.value = '';
    requestAnimationFrame(() => document.getElementById(`${uid}-capture`)?.focus());
  }

  const meta = (
    <>
      <span>Duovra {info?.version ?? '…'}</span>
      <span aria-hidden>·</span>
      <span>{info?.platform ?? 'Windows'}</span>
    </>
  );
  const unavailable = !!info && !info.reportingEnabled;

  return (
    <DistributionDialog title={tr('Reportar un error')} subtitle={meta} className="report-dialog" onClose={dismiss} busy={busy}>
      {issue ? (
        <div className="report-form">
          <div className="report-scroll">
            <div className="report-success">
              <span className="report-success-badge" aria-hidden><CheckCircle2 size={26} /></span>
              <h3 role="status" ref={receiptRef} tabIndex={-1}>{tr('Reporte recibido · n.º {n}', { n: issue })}</h3>
              <p className="studio-dialog-note">{tr('Se ha registrado en el repositorio privado de Duovra. Gracias por ayudar a mejorar Duovra.')}</p>
              <p className="report-receipt selectable">{id}</p>
            </div>
          </div>
          <div className="report-footer">
            <span className="flex-1" />
            <button type="button" className="btn btn-primary" data-dialog-focus onClick={onClose}>{tr('Cerrar')}</button>
          </div>
        </div>
      ) : (
        <form className="report-form" noValidate onSubmit={(event) => void submit(event)}>
          <div className="report-scroll" ref={scrollRef}>
            <p className="report-intro">{tr('Cuéntanos qué ha pasado. Correos, tokens y rutas de usuario se ocultan automáticamente.')}</p>
            <fieldset disabled={busy || locked}>
              <div className="studio-report-row">
                <div className="studio-field">
                  <label htmlFor={`${uid}-title`}>{fields().title}</label>
                  <input id={`${uid}-title`} data-dialog-focus className="studio-input" required maxLength={REPORT_LIMITS.title} value={draft.title} placeholder={tr('Resumen breve')} aria-invalid={!!visibleIssue('title') || undefined} aria-describedby={visibleIssue('title') ? `${uid}-title-error` : undefined} onChange={(e) => update('title', e.target.value)} />
                  {visibleIssue('title') && <span id={`${uid}-title-error`} className="studio-error">{issueText(visibleIssue('title')!)}</span>}
                </div>
                <div className="studio-field">
                  <label htmlFor={`${uid}-category`}>{tr('Categoría')}</label>
                  <Select id={`${uid}-category`} label={tr('Categoría')} className="report-category" align="start" value={draft.category}
                    onChange={(v) => update('category', v as ReportDraft['category'])}
                    options={(Object.keys(CATEGORIES) as Category[]).map((value) => ({ value, label: categoryLabel(value) }))} />
                </div>
              </div>
              {(['description', 'steps', 'expected'] as const).map((field) => (
                <div className="studio-field" key={field}>
                  <label htmlFor={`${uid}-${field}`}>{fields()[field]}</label>
                  <textarea id={`${uid}-${field}`} className="studio-input" required={field !== 'expected'} rows={field === 'expected' ? 2 : 3} maxLength={REPORT_LIMITS[field]} value={draft[field]} aria-invalid={!!visibleIssue(field) || undefined} aria-describedby={visibleIssue(field) ? `${uid}-${field}-error` : undefined} onChange={(e) => update(field, e.target.value)} />
                  {visibleIssue(field) && <span id={`${uid}-${field}-error`} className="studio-error">{issueText(visibleIssue(field)!)}</span>}
                </div>
              ))}
              <p className="report-send-summary" id={`${uid}-summary`}>
                {capture
                  ? tr('Se enviarán el texto, la categoría, la versión, la plataforma, el identificador del reporte y la captura adjunta.')
                  : tr('Se enviarán el texto, la categoría, la versión, la plataforma y el identificador del reporte. Sin captura adjunta.')}
              </p>
              <details className="report-preview">
                <summary>{tr('Qué se enviará')}</summary>
                <dl>
                  <dt>{tr('Título')}</dt><dd>{draft.title.trim() || '—'}</dd>
                  <dt>{tr('Categoría')}</dt><dd>{categoryLabel(draft.category)}</dd>
                  <dt>{tr('Texto')}</dt><dd>{draft.expected.trim() ? tr('Descripción, pasos y resultado esperado, con datos sensibles ocultados.') : tr('Descripción y pasos, con datos sensibles ocultados.')}</dd>
                  <dt>{tr('Sistema')}</dt><dd>Duovra {info?.version ?? '…'} · {info?.platform ?? '…'}</dd>
                  <dt>{tr('Identificador')}</dt><dd className="selectable">{id}</dd>
                  <dt>{tr('Captura')}</dt><dd>{capture ? tr('Sí, privada') : tr('No')}</dd>
                  <dt>{tr('No se envía')}</dt><dd>{tr('Duovra solo adjunta los datos indicados arriba. Revisa el texto y la captura para evitar incluir información sensible.')}</dd>
                </dl>
              </details>
              <div className="studio-field">
                <span>{tr('Captura (opcional)')}</span>
                <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="sr-only" tabIndex={-1} aria-hidden onChange={(event) => void pickCapture(event.currentTarget.files?.[0], event.currentTarget)} />
                {capture ? (
                  <div className="report-capture">
                    <img src={capture} alt={tr('Vista previa de la captura que se adjuntará')} />
                    <div className="min-w-0 flex-1">
                      <div className="report-capture-title">{tr('Captura preparada')}</div>
                      <div className="studio-dialog-note">{tr('JPEG sin metadatos. Se guarda de forma privada.')}</div>
                    </div>
                    <button type="button" id={`${uid}-capture`} className="btn-icon" aria-label={tr('Quitar la captura')} onClick={removeCapture}><X size={15} /></button>
                  </div>
                ) : (
                  <button type="button" id={`${uid}-capture`} className="report-drop" disabled={preparing} onClick={() => fileRef.current?.click()}>
                    {preparing ? <Loader2 size={17} className="animate-spin" aria-hidden /> : <ImagePlus size={17} aria-hidden />}
                    <span className="min-w-0">
                      <span className="report-drop-title">{preparing ? tr('Preparando la captura…') : tr('Añadir una captura')}</span>
                      <span className="report-drop-note">{tr('PNG o JPEG · solo se envía si lo autorizas')}</span>
                    </span>
                  </button>
                )}
                {captureError && <span className="studio-error" role="alert">{captureError}</span>}
              </div>
              <label className="report-consent">
                <input ref={consentRef} id={`${uid}-consent`} type="checkbox" required disabled={preparing} checked={draft.consent} aria-invalid={invalid === 'consent' || undefined} aria-describedby={invalid === 'consent' ? `${uid}-availability` : undefined} onChange={(e) => update('consent', e.target.checked)} />
                <span className="report-check" aria-hidden><Check size={12} strokeWidth={3} /></span>
                <span>{capture ? tr('Autorizo enviar este reporte y la captura al equipo de Duovra. El texto y los datos técnicos se registran en su repositorio privado y la captura se guarda en almacenamiento privado.') : tr('Autorizo enviar este reporte al equipo de Duovra. El texto y los datos técnicos se registran en su repositorio privado.')}</span>
              </label>
            </fieldset>
            {(error || unavailable) && (
              <div role="alert" id={`${uid}-error`} className="report-alert">
                <TriangleAlert size={15} aria-hidden />
                <span>{error || tr('Esta compilación no puede enviar reportes. Tu borrador se guarda en este equipo.')}</span>
              </div>
            )}
          </div>
          <div className="report-footer report-send-actions">
              <div className="report-feedback">
                <span role="status" id={`${uid}-availability`} className="report-status">
                  {busy ? <><Loader2 size={14} className="animate-spin" aria-hidden /> {tr('Enviando de forma segura…')}</>
                    : preparing ? tr('Preparando la captura…')
                    : unavailable ? tr('Esta compilación no puede enviar reportes. Tu borrador se guarda en este equipo.')
                    : !info ? tr('Cargando datos del reporte…')
                    : firstIssue ? issueText(firstIssue) : tr('Listo para enviar.')}
                </span>
                {!busy && !preparing && !unavailable && firstIssue && firstIssue.field !== 'consent' && <button type="button" className="report-locate" onClick={() => focusField(firstIssue.field)}>{tr('Revisar {field}', { field: fieldLabel(firstIssue.field) })}</button>}
                {!busy && !preparing && !draft.consent && !consentVisible && <button type="button" className="report-locate" onClick={() => focusField('consent')}>{tr('Ir a autorización')}</button>}
              </div>
              <button type="button" className="btn" onClick={dismiss} disabled={busy}>{tr('Cancelar')}</button>
              <button className="btn btn-primary" disabled={!info || busy || preparing || unavailable || validation.issues.length > 0} aria-describedby={`${uid}-availability ${uid}-summary`} aria-busy={busy || undefined}>
                <Send size={14} aria-hidden />
                {busy ? tr('Enviando…') : error && !unavailable ? tr('Reintentar') : tr('Enviar reporte')}
              </button>
          </div>
        </form>
      )}
    </DistributionDialog>
  );
}
