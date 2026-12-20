import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { FixtureWorker } from './m2.js';
import type { ChronoFinding } from './chrono.js';
import { caseDir, claim, itemDir, load, save } from './state.js';
import { runItem } from './workflow.js';

const minute = 60_000;
export const fixtureQueue = ['fixture-1', 'fixture-2'] as const;
export type Task = string;
export type ShiftPlan = { mode: 'chrono-local' | 'chrono-azure' | 'chrono-azure-probe'; tasks: ChronoFinding[] };
const kinds = ['opened', 'resumed', 'task-started', 'task-completed', 'heartbeat', 'idle-observation', 'closed'] as const;
type Kind = typeof kinds[number];
export type ShiftEvent = { kind: Kind; at: number; task?: Task };
export type Journal = { id: string; deadline: number; events: ShiftEvent[]; plan?: ShiftPlan };
export const shiftTasks = (plan?: ShiftPlan): readonly Task[] => plan?.tasks.map(task => task.id) ?? fixtureQueue;

const endsAfterQueue = (plan?: ShiftPlan) => plan?.mode === 'chrono-local' || plan?.mode === 'chrono-azure-probe';

function validatePlan(plan: ShiftPlan) {
  if (!['chrono-local', 'chrono-azure', 'chrono-azure-probe'].includes(plan.mode) || !Array.isArray(plan.tasks) || plan.tasks.length !== 3 ||
      new Set(plan.tasks.map(task => task?.id)).size !== 3 || plan.tasks.some(task => !task ||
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
  if (state.plan !== undefined) validatePlan(state.plan);
  const queue = shiftTasks(state.plan);
  let previous = -1;
  let active: Task | undefined;
  let cursor = 0;
  let closed = false;
  for (const [index, e] of state.events.entries()) {
    if (!kinds.includes(e.kind) || !Number.isSafeInteger(e.at) || e.at < previous || closed || (index > 0 && e.kind === 'opened')) throw Error('Invalid shift event');
    previous = e.at;
    if (e.kind === 'task-started') {
      if (active || !e.task || e.task !== queue[cursor] || e.at >= state.deadline) throw Error('Invalid task start');
      active = e.task;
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
  clock = wallClock, minutes = 450, work, plan,
}: { clock?: Clock; minutes?: number; work?: (dir: string, task: Task) => Promise<void>; plan?: ShiftPlan } = {}) {
  if (plan) {
    validatePlan(plan);
    if (!work) throw Error('Chrono shift requires a worker');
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
    const started = clock.now();
    const state: Journal = existing ?? { id, deadline: started + minutes * minute, events: [], plan };
    const last = (kind: Kind) => state.events.filter(e => e.kind === kind).at(-1)?.at;
    const append = (kind: Kind, task?: Task) => {
      const at = clock.now();
      if (!Number.isSafeInteger(at) || at < (state.events.at(-1)?.at ?? 0)) throw Error('Shift clock moved backwards');
      state.events.push(task === undefined ? { kind, at } : { kind, at, task });
      save(journalPath(id), state);
    };
    append(existing ? 'resumed' : 'opened');
    const opened = state.events[0].at;
    const heartbeatAfter = () => (last('heartbeat') ?? opened) + 5 * minute;
    for (const task of shiftTasks(state.plan)) {
      if (state.events.some(e => e.kind === 'task-completed' && e.task === task)) continue;
      if (clock.now() >= state.deadline) break;
      if (!state.events.some(e => e.kind === 'task-started' && e.task === task)) append('task-started', task);
      await execute(itemDir(dir, task), task);
      append('task-completed', task);
      if (clock.now() >= heartbeatAfter() && clock.now() < state.deadline) append('heartbeat');
    }
    // A successful rehearsal ends with the third result; it is not an overnight run.
    if (endsAfterQueue(state.plan) && state.events.filter(e => e.kind === 'task-completed').length === shiftTasks(state.plan).length) {
      append('closed');
      return;
    }
    const idleSince = clock.now();
    while (clock.now() < state.deadline) {
      const observedAfter = (last('idle-observation') ?? idleSince) + 15 * minute;
      if (clock.now() >= heartbeatAfter()) append('heartbeat');
      if (clock.now() >= observedAfter) append('idle-observation');
      const next = Math.min(state.deadline, heartbeatAfter(), (last('idle-observation') ?? idleSince) + 15 * minute);
      await clock.wait(Math.max(0, next - clock.now()));
    }
    append('closed');
  } finally { release(); }
}
