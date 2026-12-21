// Types for the report inputs, following docs/report-contract.md (draft).
// Field names are snake_case exactly as in the contract.

export type StepNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type EventOutcome =
  | 'started'
  | 'finished'
  | 'reused'
  | 'blocked'
  | 'failed'
  | 'accept'
  | 'retry'
  | 'reject'
  | 'needs_human'
  | 'unknown';

/** One line of runs/<shift_id>/events.jsonl. */
export interface ReportEvent {
  event_id: string;
  timestamp: string;
  elapsed_ms: number;
  shift_id: string;
  run_id: string;
  task_id: string;
  omega_run_id: string;
  previous_omega_run_id: string | null;
  process_change: boolean;
  stage: string;
  step: StepNumber | null;
  step_name: string | null;
  outcome: EventOutcome;
  attempt: 'a1' | 'a2';
  checkpoint: string | null;
  revision: string | null;
  evidence: string | null;
}

export interface ReportGap {
  from: string;
  to: string;
  event_id: string;
}

export interface ReportAction {
  timestamp: string;
  event_id: string;
}

export interface ReportFailure {
  event_id: string;
  summary: string;
}

/** Cost in US dollars; each number is null when unknown. */
export interface ReportCost {
  spent: number | null;
  reserved_open: number | null;
  budget: number | null;
}

export interface ReportNextAction {
  text: string;
  event_id: string;
}

/** Optional backend summary of the waiting period; heartbeats are recorded outside events.jsonl. */
export interface ReportWaiting {
  from: string;
  to: string;
  heartbeats: number;
  idle_observations: number;
  longest_silence_ms: number;
}

/**
 * runs/<shift_id>/summary.json. Every count is a number or null (unknown).
 * The contract leaves open whether the backend writes the Tirion actions,
 * next_action and cost_usd, so those may be null.
 */
export interface ReportSummary {
  shift_id: string;
  kind: 'night' | 'drill';
  started_at: string;
  ended_at: string | null;
  duration_ms: number | null;
  interventions: number | null;
  gaps: ReportGap[] | null;
  first_tirion_action: ReportAction | null;
  last_tirion_action: ReportAction | null;
  attempts: number | null;
  checks: number | null;
  restarts: number | null;
  proposed: number | null;
  verified: number | null;
  merged: number | null;
  confirmed_fixed: number | null;
  failures: ReportFailure[] | null;
  cost_usd: ReportCost | null;
  next_action: ReportNextAction | null;
  waiting?: ReportWaiting | null;
}
