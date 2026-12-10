import type { AgentId } from './types';

/**
 * Planes y preguntas de los agentes (1.0.11, fase 4 · Planning & Decisions). Solo se muestran los que
 * el proveedor comunica mediante sus mecanismos nativos; Duovra no añade pasos, archivos ni tiempos.
 */
export type WorkMode = 'build' | 'plan';

export type PlanStatus =
  | 'pending' | 'approved' | 'changes_requested' | 'rejected' | 'superseded' | 'interrupted' | 'cancelled' | 'historical';
export type QuestionStatus = 'pending' | 'answered' | 'dismissed' | 'interrupted' | 'cancelled' | 'historical';

export interface QuestionOption {
  label: string;
  description: string | null;
}

export interface Question {
  id: string;
  question: string;
  header: string | null;
  options: QuestionOption[];
  multiSelect: boolean;
  /** Admite una respuesta escrita por el usuario. */
  custom: boolean;
  /** Codex: la respuesta no se guarda en el historial. */
  secret: boolean;
}

export interface Answer {
  selected: string[];
  custom?: string | null;
}

interface Base {
  id: string;
  conversationId: string;
  messageId: string;
  runId: string | null;
  agent: AgentId;
  itemId: string | null;
  version: number;
  native: boolean;
  createdAt: number;
  resolvedAt: number | null;
}

export interface PlanInteraction extends Base {
  kind: 'plan';
  status: PlanStatus;
  payload: { text: string; title: string | null; source: string; planFile?: string | null };
  response: { action?: 'approve' | 'changes' | 'reject'; agent?: AgentId; version?: number; feedback?: string } | null;
}

export interface QuestionInteraction extends Base {
  kind: 'question';
  status: QuestionStatus;
  payload: { questions: Question[]; source: string };
  response: { answers?: Answer[] } | null;
}

export type Interaction = PlanInteraction | QuestionInteraction;

export type PlanAction = 'approve' | 'changes' | 'reject';

/** Un plan admite decisiones mientras espera o si su solicitud nativa se interrumpió. */
export function planActionable(plan: PlanInteraction): boolean {
  return plan.status === 'pending' || plan.status === 'interrupted';
}

/** Solo una pregunta con su solicitud nativa abierta se puede responder. */
export function questionAnswerable(q: QuestionInteraction): boolean {
  return q.status === 'pending' && q.native;
}

/** Algo de la conversación espera al usuario (indicador de la barra lateral). */
export function waitsForUser(i: Interaction): boolean {
  return i.status === 'pending';
}

/** Texto del plan para la tarjeta: sin el encabezado inicial cuando ya se muestra como título. */
export function planBody(text: string, title: string | null): string {
  if (!title) return text;
  const lines = text.split('\n');
  const first = lines.findIndex((l) => l.trim());
  if (first >= 0 && /^#{1,6}\s/.test(lines[first].trim()) && lines[first].replace(/^\s*#+\s*/, '').trim() === title) {
    return lines.slice(first + 1).join('\n').replace(/^\s*\n/, '');
  }
  return text;
}

/** Resumen de una respuesta para la tarjeta ya respondida. */
export function answerText(answer: Answer | undefined): string {
  if (!answer) return '';
  return [...answer.selected, ...(answer.custom ? [answer.custom] : [])].join(', ');
}

/** Comprueba en la interfaz lo mismo que valida el backend antes de enviar. */
export function answerComplete(q: Question, a: Answer | undefined): boolean {
  if (!a) return false;
  const custom = !!a.custom?.trim();
  const count = a.selected.length + (custom ? 1 : 0);
  if (count === 0) return false;
  if (!q.multiSelect && count > 1) return false;
  if (custom && !q.custom) return false;
  return a.selected.every((s) => q.options.some((o) => o.label === s));
}

/** Pregunta asíncrona de Codex (`request_user_input_async`, 1.0.14): título y opciones de texto. */
export interface AsyncQuestion {
  title: string;
  options: string[];
}

/** Adapta las preguntas asíncronas al formato común de la tarjeta (siempre admiten texto libre). */
export function asyncQuestions(list: AsyncQuestion[] | null | undefined): Question[] {
  return (list ?? []).map((q, i) => ({
    id: `async-${i}`,
    question: q.title,
    header: null,
    options: q.options.map((label) => ({ label, description: null })),
    multiSelect: false,
    custom: true,
    secret: false,
  }));
}

/**
 * Mensaje con el que se responde a Codex. Con una pregunta, solo la respuesta; con varias, cada pregunta
 * con su respuesta para que el modelo las asocie sin ambigüedad.
 */
export function asyncAnswerText(questions: Question[], answers: Answer[]): string {
  const values = answers.map((a) => answerText({ selected: a.selected, custom: a.custom?.trim() || null }));
  if (questions.length === 1) return values[0] ?? '';
  return questions.map((q, i) => `${q.question}\n→ ${values[i] ?? ''}`).join('\n\n');
}

/**
 * Recupera la respuesta de cada pregunta a partir del mensaje enviado con `asyncAnswerText`, para que
 * la tarjeta respondida se resuma igual que las preguntas nativas (pregunta → respuesta). `null` si el
 * mensaje posterior no es una respuesta con ese formato (el usuario escribió otra cosa).
 */
export function parseAsyncAnswer(questions: Question[], content: string): string[] | null {
  const text = content.trim();
  if (!questions.length || !text) return null;
  if (questions.length === 1) return [text];
  const blocks = text.split(/\n\n(?=[^\n]*\n→ )/);
  if (blocks.length !== questions.length) return null;
  const out: string[] = [];
  for (const [i, block] of blocks.entries()) {
    const at = block.lastIndexOf('\n→ ');
    if (at < 0 || block.slice(0, at) !== questions[i].question) return null;
    out.push(block.slice(at + 3));
  }
  return out;
}

/** Estado mínimo del turno activo de una conversación que decide cómo se entrega la respuesta. */
export interface AsyncAnswerRun {
  runId: string;
  messageId: string;
  steerable?: boolean;
  stopping?: boolean;
  approvals: unknown[];
}

/**
 * Cómo se entrega la respuesta a una pregunta asíncrona de Codex (`request_user_input_async`):
 * - `steer`: el turno que preguntó sigue activo y admite intervenciones; la respuesta entra en ese turno
 *   con `turn/steer`, que es lo que prescribe el protocolo (la herramienta no termina el turno).
 * - `wait`: ese turno sigue activo pero ahora no admite intervenciones (autorización pendiente, parada).
 *   Encolarla la retrasaría hasta el final del turno, así que se espera.
 * - `send`: el turno ya terminó (u otro turno ocupa la conversación): mensaje nuevo en el mismo hilo.
 */
export function asyncAnswerRoute(run: AsyncAnswerRun | null | undefined, messageId: string): 'steer' | 'wait' | 'send' {
  if (!run || run.messageId !== messageId) return 'send';
  return run.steerable && !run.stopping && !run.approvals.length ? 'steer' : 'wait';
}
