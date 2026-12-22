import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { chronoRepairDirectory, recoverChronoFix } from '../../src/chrono-recovery.js';
import { chronoShiftFindings } from '../../src/chrono-shift.js';
import { runShift, type ShiftPlan } from '../../src/shift.js';
import { runItem } from '../../src/workflow.js';

const [id, mode, pause] = process.argv.slice(2);
const plan: ShiftPlan = {
  mode: mode === 'chrono-azure' ? mode : 'chrono-local', tasks: chronoShiftFindings,
  ...(mode === 'chrono-azure' ? { lateFrom: 1 } : {}),
};
let now = 100;
const revision = 'a'.repeat(40);
const first = plan.tasks[0].id;
await runShift(id, {
  plan, clock: { now: () => now, wait: async ms => { now += ms; } },
  budget: () => ({ limitCents: 3500, spentCents: 0, reservedCents: 0, requests: 0 }),
  work: async (item, task, record) => {
    if (task !== first) return;
    const retry = await recoverChronoFix(item, { stop: async () => {}, allow: () => {}, reset: () => {}, record });
    const interrupt = async (step: string) => {
      if (pause !== step) return;
      console.log(`READY ${step}`);
      await setTimeout(20_000);
      throw Error('test harness was not interrupted');
    };
    await runItem(item, task, {
      prepare: async () => 'b'.repeat(40),
      fix: async () => {
        mkdirSync(retry ?? join(item, chronoRepairDirectory));
        await interrupt('fix');
        return revision;
      },
      test: async rev => { await interrupt('test'); return `passed:${rev}`; },
      review: async () => { await interrupt('verify'); return 'accept'; },
    });
  },
});
