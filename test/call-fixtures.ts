// Shared test data for the Morning Call tests. Test data only, not evidence from a real night.
import type { RunEvidence } from '../src/call/index.js';
import type { ReportEvent, ReportSummary } from '../src/report/index.js';

export const BASE = 'b'.repeat(40);
export const PATCH = 'c'.repeat(40);
export const SONAR = 'https://sonarcloud.io/project/overview?id=test-only';

export function makeEvent(event_id: string, overrides: Partial<ReportEvent> = {}): ReportEvent {
  return {
    event_id,
    timestamp: '2026-12-21T22:00:00Z',
    elapsed_ms: 0,
    shift_id: 'test-night',
    run_id: 'test-night',
    task_id: 'task-1',
    omega_run_id: 'omega-1',
    previous_omega_run_id: null,
    process_change: false,
    stage: 'checkpoint',
    step: null,
    step_name: null,
    outcome: 'started',
    attempt: 'a1',
    checkpoint: null,
    revision: null,
    evidence: null,
    ...overrides,
  };
}

export function makeSummary(overrides: Partial<ReportSummary> = {}): ReportSummary {
  return {
    shift_id: 'test-night',
    kind: 'night',
    started_at: '2026-12-21T21:30:00Z',
    ended_at: '2026-12-22T05:00:00Z',
    duration_ms: 27_000_000,
    interventions: 0,
    gaps: [],
    first_tirion_action: null,
    last_tirion_action: null,
    attempts: 2,
    checks: 2,
    restarts: 1,
    proposed: 1,
    verified: 1,
    merged: 0,
    confirmed_fixed: 0,
    failures: [{ event_id: 'E9', summary: 'Tirion patch for task-2 did not compile' }],
    cost_usd: { spent: 0.42, reserved_open: 0, budget: 2 },
    next_action: { text: 'Review the patch for task-1', event_id: 'E8' },
    ...overrides,
  };
}

export function nightEvents(): ReportEvent[] {
  return [
    makeEvent('E1'),
    makeEvent('E2', { step: 1, step_name: 'prepare', outcome: 'finished', revision: BASE }),
    makeEvent('E3', { step: 2, step_name: 'fix', outcome: 'finished', revision: PATCH }),
    makeEvent('E4', { step: 3, step_name: 'test', outcome: 'started' }),
    makeEvent('E5', {
      step: 3, step_name: 'test', outcome: 'started', process_change: true,
      previous_omega_run_id: 'omega-1', omega_run_id: 'omega-2',
    }),
    makeEvent('E6', { step: 2, step_name: 'fix', outcome: 'reused', omega_run_id: 'omega-2' }),
    makeEvent('E7', { step: 3, step_name: 'test', outcome: 'finished', omega_run_id: 'omega-2' }),
    makeEvent('E8', { step: 6, step_name: 'gate', outcome: 'finished', omega_run_id: 'omega-2', evidence: SONAR }),
    makeEvent('E9', { task_id: 'task-2', step: 2, step_name: 'fix', outcome: 'failed' }),
    makeEvent('E10', { task_id: 'task-2', step: 6, step_name: 'gate', outcome: 'blocked', evidence: 'file:///etc/passwd' }),
  ];
}

export function night(overrides: Partial<RunEvidence> = {}): RunEvidence {
  return { summary: makeSummary(), events: nightEvents(), unreadable: 0, notices: [], ...overrides };
}

export function empty(): RunEvidence {
  return { summary: null, events: [], unreadable: 0, notices: [] };
}
