import { describe, expect, it } from 'vitest';
import { alternativeMode, asDuringRun, effectiveMode, primaryAction, redirectBlock, runModes, type PrimaryActionInput } from './primaryAction';
import type { QueueView } from '../../lib/types';

const base: PrimaryActionInput = { running: false, queuePending: false, hasDraft: false, canSend: false, mode: 'redirect' };
const run = { agent: 'claude' as const, stopping: false, persistencePending: false, steerable: false, approvals: [] as unknown[] };
const queue = (over: Partial<QueueView> = {}) => ({ entries: [], pauseReason: null, reviewMessageId: null, ...over }) as unknown as QueueView;

describe('acción de envío', () => {
  it('en reposo: enviar, deshabilitado sin borrador; encolar si hay una cola pendiente', () => {
    expect(primaryAction(base)).toEqual({ action: 'send', disabled: true });
    expect(primaryAction({ ...base, hasDraft: true, canSend: true })).toEqual({ action: 'send', disabled: false });
    expect(primaryAction({ ...base, queuePending: true, hasDraft: true, canSend: true })?.action).toBe('queue');
  });

  it('con un turno en marcha: solo detener sin borrador; la acción elegida con él', () => {
    expect(primaryAction({ ...base, running: true })).toBeNull();
    for (const mode of ['redirect', 'queue', 'steer'] as const) {
      expect(primaryAction({ ...base, running: true, hasDraft: true, canSend: true, mode })).toEqual({ action: mode, disabled: false });
    }
  });

  it('con un envío en curso no envía ni redirige dos veces', () => {
    expect(primaryAction({ ...base, hasDraft: true })?.disabled).toBe(true);
    expect(primaryAction({ ...base, running: true, hasDraft: true })?.disabled).toBe(true);
  });
});

describe('qué admite el turno activo', () => {
  it('Claude y Codex admiten redirigir; la intervención es solo de Codex', () => {
    expect(runModes(run, 'claude', queue())).toEqual({ redirect: null, steer: 'provider', offersSteer: false });
    expect(runModes({ ...run, agent: 'codex', steerable: true }, 'codex', queue())).toEqual({ redirect: null, steer: null, offersSteer: true });
  });

  it('decide el agente del turno, no el elegido para el próximo mensaje', () => {
    expect(runModes({ ...run, agent: 'google' }, 'claude', queue()).redirect).toBe('provider');
    expect(runModes(run, 'google', queue()).redirect).toBeNull();
    expect(runModes({ ...run, agent: 'codex', steerable: true }, 'claude', queue()).steer).toBe('agent');
  });

  it('Google no admite redirigir, salvo que el turno ya se esté deteniendo', () => {
    expect(redirectBlock({ ...run, agent: 'google' }, queue())).toBe('provider');
    expect(redirectBlock({ ...run, agent: 'google', stopping: true }, queue())).toBeNull();
  });

  it('una cola por revisar o un resultado sin guardar impiden redirigir, igual que en el backend', () => {
    expect(redirectBlock(run, queue({ entries: [{ state: 'review' }] as never }))).toBe('queue');
    expect(redirectBlock(run, queue({ pauseReason: 'restart' }))).toBe('queue');
    expect(redirectBlock(run, queue({ pauseReason: 'manual' }))).toBeNull();
    expect(redirectBlock({ ...run, persistencePending: true }, queue())).toBe('saving');
  });

  it('la intervención espera a que el turno esté listo, sin autorizaciones y sin detenerse', () => {
    const codex = { ...run, agent: 'codex' as const, steerable: true };
    expect(runModes({ ...codex, steerable: false }, 'codex', queue()).steer).toBe('starting');
    expect(runModes({ ...codex, approvals: [{}] }, 'codex', queue()).steer).toBe('approval');
    expect(runModes({ ...codex, stopping: true }, 'codex', queue()).steer).toBe('stopping');
  });
});

describe('modo elegido', () => {
  it('si lo elegido no se puede, encola: nunca corta un turno sin pedirlo', () => {
    const google = runModes({ ...run, agent: 'google' }, 'google', queue());
    expect(effectiveMode('redirect', google)).toBe('queue');
    expect(effectiveMode('steer', runModes(run, 'claude', queue()))).toBe('queue');
    expect(effectiveMode('redirect', runModes(run, 'claude', queue()))).toBe('redirect');
    expect(effectiveMode('queue', runModes(run, 'claude', queue()))).toBe('queue');
  });

  it('Mod+Enter hace la acción contraria y un ajuste desconocido vuelve al valor de siempre', () => {
    expect([alternativeMode('redirect'), alternativeMode('steer'), alternativeMode('queue')]).toEqual(['queue', 'queue', 'redirect']);
    expect([asDuringRun('queue'), asDuringRun('steer'), asDuringRun(undefined), asDuringRun('otro')]).toEqual(['queue', 'steer', 'redirect', 'redirect']);
  });
});
