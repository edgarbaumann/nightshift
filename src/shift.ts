import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { FixtureWorker } from './m2.js';
import type { ChronoFinding } from './chrono.js';
import { ChronoRecoveryBlocked, ChronoRetryFailed } from './chrono-recovery.js';
import { SonarFindingCheckFailed } from './sonar-live.js';
import { caseDir, claim, itemDir, load, save } from './state.js';
import { runItem } from './workflow.js';

const minute = 60_000;
export const fixtureQueue = ['fixture-1', 'fixture-2'] as const;
export type Task = string;
export type ShiftPlan = { mode: 'chrono-local' | 'chrono-azure' | 'chrono-azure-probe'; tasks: ChronoFinding[]; lateFrom?: number };
const kinds = ['opened', 'resumed', 'task-started', 'task-retried', 'task-completed', 'task-failed', 'heartbeat', 'idle-observation', 'closed'] as const;
type Kind = typeof kinds[number];
type BudgetReceipt = { limitCents: number; reservedCents: number; spentCents: number; requests: number };
export type ShiftEvent = { kind: Kind; at: number; task?: Task; budget?: BudgetReceipt; attempt?: 'a2'; reason?: string };
const lateDelay = 360 * minute;
const taskTime = 25 * minute;
export const earlySlot = (plan: ShiftPlan, index: number) => Math.floor(index * lateDelay / plan.lateFrom!);
export type Journal = { id: string; deadline: number; events: ShiftEvent[]; plan?: ShiftPlan };
export const shiftTasks = (plan?: ShiftPlan): readonly Task[] => plan?.tasks.map(task => task.id) ?? fixtureQueue;

const endsAfterQueue = (plan?: ShiftPlan) => plan?.mode === 'chrono-local' || plan?.mode === 'chrono-azure-probe';

export function validateShiftPlan(plan: ShiftPlan) {
  if (!['chrono-local', 'chrono-azure', 'chrono-azure-probe'].includes(plan.mode) || !Array.isArray(plan.tasks) ||
      (plan.lateFrom === undefined ? plan.tasks.length !== 3 : plan.mode !== 'chrono-azure' ||
        !Number.isSafeInteger(plan.lateFrom) || plan.lateFrom < 1 || plan.tasks.length - plan.lateFrom < 2) ||
      new Set(plan.tasks.map(task => task?.id)).size !== plan.tasks.length || plan.tasks.some(task => !task ||
        !/^[a-zA-Z0-9_-]+$/.test(task.id) || !/^src\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_.-]+\.ts$/.test(task.file) ||
        !/^[a-f0-9]{40}$/.test(task.base) || !['parseInt', 'parseFloat'].includes(task.parser) ||
        !Number.isSafeInteger(task.line) || task.line < 1 || !Number.isSafeInteger(task.column) || task.column < 1)) {
    throw Error('Invalid Chrono shift plan');
  }
}
export interface Clock { now(): number; wait(ms: number, signal?: AbortSignal): Promise<void> }
const wallClock: Clock = { now: Date.now, wait: (ms, signal) => setTimeout(ms, undefined, { signal }) };
const journalPath = (id: string) => join(caseDir(id), 'shift.json');

export function readShift(id: string): Journal | undefined {
  const state = load<Journal>(journalPath(id));
  if (!state) return undefined;
  if (state.id !== id || !Array.isArray(state.events) || state.events[0]?.kind !== 'opened' ||
      !Number.isSafeInteger(state.deadline) || state.deadline <= state.events[0].at) throw Error('Invalid shift journal');
  if (state.plan !== undefined) validateShiftPlan(state.plan);
  const queue = shiftTasks(state.plan);
  let previous = -1;
  let active: Task | undefined;
  let cursor = 0;
  let closed = false;
  const retried = new Set<Task>();
  for (const [index, e] of state.events.entries()) {
    if (!kinds.includes(e.kind) || !Number.isSafeInteger(e.at) || e.at < previous || closed || (index > 0 && e.kind === 'opened')) throw Error('Invalid shift event');
    previous = e.at;
    if (e.kind === 'task-started') {
      if (active || !e.task || e.task !== queue[cursor] || e.at >= state.deadline) throw Error('Invalid task start');
      if (state.plan?.lateFrom !== undefined && ((cursor >= state.plan.lateFrom && e.at < state.events[0].at + lateDelay) ||
          (cursor < state.plan.lateFrom && e.at < state.events[0].at + earlySlot(state.plan, cursor)) ||
          state.deadline - e.at < taskTime)) throw Error('Task started outside its scoring window');
      active = e.task;
    } else if (e.kind === 'task-retried') {
      if (!active || active !== e.task || e.attempt !== 'a2' || retried.has(active)) throw Error('Invalid task retry');
      retried.add(active);
    } else if (e.kind === 'task-failed') {
      if (!active || active !== e.task) throw Error('Invalid failed task');
      if (state.plan?.lateFrom !== undefined || state.plan?.mode === 'chrono-local') {
        active = undefined;
        cursor++;
      }
    } else if (e.kind === 'task-completed') {
      if (!active || active !== e.task) throw Error('Invalid task completion');
      active = undefined;
      cursor++;
    } else if (e.task !== undefined) throw Error('Unexpected task field');
    if (e.kind === 'closed') {
      if (e.at < state.deadline && !(endsAfterQueue(state.plan) && cursor === queue.length)) throw Error('Premature shift close');
      closed = true;
    }
  }
  return state;
}

export async function runShift(id: string, {
  clock = wallClock, minutes = 450, work, plan, budget, beforeWork,
}: { clock?: Clock; minutes?: number; work?: (dir: string, task: Task, recordRetry: () => void) => Promise<void>;
  plan?: ShiftPlan; budget?: () => BudgetReceipt; beforeWork?: () => Promise<void> } = {}) {
  if (plan) {
    validateShiftPlan(plan);
    if (!work) throw Error('Chrono shift requires a worker');
    if (plan.lateFrom !== undefined && (minutes !== 450 || !budget)) throw Error('Scoring shift requires 450 minutes and a shared budget ledger');
  }
  const execute = work ?? (async (dir: string, task: Task) => runItem(dir, task, new FixtureWorker(dir, task)));
  if (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 450) throw Error('Invalid shift duration');
  const dir = caseDir(id);
  const release = claim(dir);
  try {
    if (load(join(dir, 'mode.json')) !== undefined) throw Error('Case already belongs to run-one');
    const existing = readShift(id);
    if (existing && JSON.stringify(existing.plan) !== JSON.stringify(plan)) throw Error('Shift plan does not match the saved journal');
    if (existing?.events.at(-1)?.kind === 'closed') return;
    await beforeWork?.();
    const started = clock.now();
    const state: Journal = existing ?? { id, deadline: started + minutes * minute, events: [], plan };
    const last = (kind: Kind) => state.events.filter(e => e.kind === kind).at(-1)?.at;
    const append = (kind: Kind, task?: Task, reason?: string) => {
      const at = clock.now();
      if (!Number.isSafeInteger(at) || at < (state.events.at(-1)?.at ?? 0)) throw Error('Shift clock moved backwards');
      const receipt = budget && ['opened', 'resumed', 'task-started', 'task-retried', 'task-completed', 'task-failed', 'closed'].includes(kind) ? budget() : undefined;
      state.events.push({ kind, at, ...(task === undefined ? {} : { task }), ...(receipt ? { budget: receipt } : {}),
        ...(kind === 'task-retried' ? { attempt: 'a2' as const } : {}), ...(reason ? { reason } : {}) });
      save(journalPath(id), state);
    };
    append(existing ? 'resumed' : 'opened');
    const opened = state.events[0].at;
    const heartbeatAfter = () => (last('heartbeat') ?? opened) + 5 * minute;
    const observeUntil = async (target: number) => {
      const idleSince = clock.now();
      const observedAfter = () => Math.max(last('idle-observation') ?? idleSince, idleSince) + 15 * minute;
      while (clock.now() < target) {
        if (clock.now() >= heartbeatAfter()) append('heartbeat');
        if (clock.now() >= observedAfter()) append('idle-observation');
        const next = Math.min(target, heartbeatAfter(), observedAfter());
        await clock.wait(Math.max(0, next - clock.now()));
      }
    };
    for (const [index, task] of shiftTasks(state.plan).entries()) {
      if (state.events.some(e => (e.kind === 'task-completed' || e.kind === 'task-failed') && e.task === task)) continue;
      if (state.plan?.lateFrom !== undefined) await observeUntil(Math.min(opened + (index >= state.plan.lateFrom ? lateDelay : earlySlot(state.plan, index)), state.deadline));
      const active = state.events.some(e => e.kind === 'task-started' && e.task === task);
      if (clock.now() >= state.deadline || (!active && state.plan?.lateFrom !== undefined && state.deadline - clock.now() < taskTime)) break;
      if (!active) append('task-started', task);
      try {
        await execute(itemDir(dir, task), task, () => {
          if (!state.events.some(e => e.kind === 'task-retried' && e.task === task)) append('task-retried', task);
        });
      } catch (error) {
        const terminalRetry = error instanceof ChronoRetryFailed;
        if (error instanceof ChronoRecoveryBlocked || (state.plan?.lateFrom === undefined && !(state.plan?.mode === 'chrono-local' && terminalRetry))) throw error;
        append('task-failed', task, terminalRetry || error instanceof SonarFindingCheckFailed ? error.message : undefined);
        console.error(`task ${task} failed: ${error instanceof Error ? error.message : String(error)}`);
        continue;
      }
      append('task-completed', task);
      if (clock.now() >= heartbeatAfter() && clock.now() < state.deadline) append('heartbeat');
    }
    // A successful rehearsal ends with the third result; it is not an overnight run.
    if (endsAfterQueue(state.plan) && state.events.filter(e => e.kind === 'task-completed' || e.kind === 'task-failed').length === shiftTasks(state.plan).length) {
      append('closed');
      return;
    }
    await observeUntil(state.deadline);
    append('closed');
  } finally { release(); }
}
