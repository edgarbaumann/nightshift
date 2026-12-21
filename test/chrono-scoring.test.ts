import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { chronoEdit } from '../src/chrono.js';
import { chronoShiftFindings } from '../src/chrono-shift.js';
import { checkChronoCall, chronoMaxTaskCents, planChronoQueue } from '../src/chrono-queue.js';
import { chronoModel, LocalAzureAdapter } from '../src/azure-local.js';
import { morningReport } from '../src/shift-report.js';
import { readShift, runShift } from '../src/shift.js';
import { caseDir } from '../src/state.js';

const minute = 60_000;
const findings = chronoShiftFindings.map(task => ({ ...task, rule: 'typescript:S7773', status: 'OPEN' }));
const queue = { project: 'edgarbaumann_nightshift-chrono', branch: 'master', findings };

test('queue rejects unconfirmed, duplicate and unaffordable findings before scheduling', () => {
  expect(planChronoQueue(queue)).toMatchObject({ lateFrom: 1 });
  expect(chronoMaxTaskCents).toBe(66);
  expect(() => planChronoQueue({ ...queue, findings: findings.slice(0, 2) })).toThrow('at least three');
  expect(() => planChronoQueue({ ...queue, findings: [{ ...findings[0], status: 'FIXED' }, ...findings.slice(1)] })).toThrow('open S7773');
  expect(() => planChronoQueue({ ...queue, findings: [...findings, { ...findings[0], id: 'alternate' }] })).toThrow('distinct locations');
  expect(() => planChronoQueue({ ...queue, findings: Array.from({ length: 54 }, (_, index) => ({ ...findings[0], id: `next-${index}`, line: index + 10 })) })).toThrow('budget');
});

test('eligibility requires a call to the global parser and a global Number receiver', () => {
  const task = { ...findings[0], line: 2, column: 11 };
  const original = 'export function read() {\n  return (parseInt("2"));\n}\n';
  expect(() => checkChronoCall(original, task)).not.toThrow();
  expect(chronoEdit(original, task).candidate).toContain('Number.parseInt');
  for (const binding of ['parseInt', 'Number']) {
    const shadowed = original.replace('read()', `read(${binding}: (text: string) => number)`);
    expect(() => checkChronoCall(shadowed, task)).toThrow('global parser call');
  }
}, 15_000);

test('450-minute scoring shift resumes after early work and releases two real tasks at hour six', async () => {
  const id = `scoring-${randomUUID()}`;
  const dir = caseDir(id);
  const plan = planChronoQueue(queue);
  const adapter = new LocalAzureAdapter(join(dir, 'azure-budget.json'));
  const opened = Date.UTC(2026, 11, 20);
  let now = opened;
  let pause = true;
  const order: Array<[string, number]> = [];
  const options = {
    plan, budget: () => adapter.snapshot(),
    clock: { now: () => now, wait: async (ms: number) => {
      now += ms;
      if (pause && now >= opened + 180 * minute) throw Error('simulated restart');
    } },
    work: async (_dir: string, task: string) => {
      order.push([task, now]);
      await adapter.requestVerified(chronoModel, async () => ({
        content: 'replacement', priceUsd: 0.01, usage: { promptTokens: 1, completionTokens: 1 },
      }));
      now += 4 * minute;
    },
  };
  try {
    await expect(runShift(id, options)).rejects.toThrow('simulated restart');
    expect(order).toEqual([[findings[0].id, opened]]);
    const originalDeadline = readShift(id)?.deadline;
    pause = false;
    await runShift(id, options);
    expect(order).toEqual([[findings[0].id, opened], [findings[1].id, opened + 360 * minute], [findings[2].id, opened + 364 * minute]]);
    const state = readShift(id)!;
    expect(state.deadline).toBe(originalDeadline);
    expect(state.events.filter(event => event.kind === 'resumed')).toHaveLength(1);
    expect(state.events.some(event => event.kind === 'idle-observation' && event.at < opened + 360 * minute)).toBe(true);
    expect(state.events.at(-1)).toMatchObject({ kind: 'closed', at: opened + 450 * minute,
      budget: { limitCents: 200, spentCents: 3, reservedCents: 0, requests: 3 } });
    expect(morningReport(id)).toContain('0.03 USD verrechnet');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('large scoring queue spreads early work over six hours and continues after a failed task', async () => {
  const id = `paced-${randomUUID()}`;
  const dir = caseDir(id);
  const many = Array.from({ length: 12 }, (_, index) => ({ ...findings[0], id: `paced-${index}`, line: index + 10 }));
  const plan = planChronoQueue({ ...queue, findings: many });
  const opened = Date.UTC(2026, 11, 20);
  let now = opened;
  const order: Array<[string, number]> = [];
  try {
    await runShift(id, {
      plan, budget: () => ({ limitCents: 1500, reservedCents: 0, spentCents: 0, requests: 0 }),
      clock: { now: () => now, wait: async (ms: number) => { now += ms; } },
      work: async (_dir: string, task: string) => {
        order.push([task, now]);
        now += minute;
        if (task === 'paced-3') throw Error('candidate rejected');
      },
    });
    expect(order.map(([task]) => task)).toEqual(many.map(task => task.id));
    expect(order.slice(0, 10).map(([, at]) => at - opened)).toEqual(Array.from({ length: 10 }, (_, index) => index * 36 * minute));
    expect(order[10][1]).toBe(opened + 360 * minute);
    const state = readShift(id)!;
    expect(state.events.filter(event => event.kind === 'task-failed').map(event => event.task)).toEqual(['paced-3']);
    expect(state.events.filter(event => event.kind === 'task-completed')).toHaveLength(11);
    expect(state.events.at(-1)).toMatchObject({ kind: 'closed', at: opened + 450 * minute });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
