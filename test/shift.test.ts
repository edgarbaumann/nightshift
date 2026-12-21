import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { FixtureWorker } from '../src/m2.js';
import { runShift, readShift, type Clock, type Task } from '../src/shift.js';
import { morningReport } from '../src/shift-report.js';
import { caseDir, itemDir, load } from '../src/state.js';
import { runItem } from '../src/workflow.js';
import { chronoModel, LocalAzureAdapter, startAzureReplacement } from '../src/azure-local.js';
import { startChronoForwarder, startLiveChronoAzure } from '../src/chrono-forwarder.js';
import { chronoBase, chronoEdit, ChronoWorker, type ChronoFinding } from '../src/chrono.js';
import { chronoShiftFindings } from '../src/chrono-shift.js';
import { runCli } from '../src/cli.js';

const minute = 60_000;
test('one-hour rehearsal: serial work, interrupted task resumes, report comes from the journal', async () => {
  const id = `shift-${randomUUID()}`;
  const dir = caseDir(id);
  const begin = Date.UTC(2026, 11, 19, 20);
  let now = begin;
  let running = 0;
  let stop = true;
  const order: Task[] = [];
  const clock: Clock = { now: () => now, wait: async (ms) => { expect(ms).toBeGreaterThan(0); now += ms; } };
  const work = async (item: string, task: Task) => {
    expect(running++).toBe(0);
    order.push(task);
    try {
      await runItem(item, task, new FixtureWorker(item, task), async step => {
        if (task === 'fixture-2' && step === 'fix' && stop) throw Error('simulated interruption');
      });
      now += 2 * minute;
    } finally { running--; }
  };
  try {
    await expect(runShift(id, { clock, minutes: 60, work })).rejects.toThrow();
    const first = itemDir(dir, 'fixture-1');
    const saved = load(join(first, 'checkpoint.json'));
    expect(saved).toBeDefined();
    expect(morningReport(id)).toContain('| fixture-2 | Offen, begonnen |');
    const deadline = readShift(id)?.deadline;
    expect(deadline).toBe(begin + 60 * minute);
    now += 8 * minute;
    stop = false;
    await runShift(id, { clock, work }); // default duration must not replace the saved deadline
    expect(order).toEqual(['fixture-1', 'fixture-2', 'fixture-2']);
    expect(load(join(first, 'checkpoint.json'))).toEqual(saved);
    expect(readShift(id)?.deadline).toBe(deadline);
    expect(now).toBe(deadline);
    expect(readShift(id)?.events.filter(e => e.kind === 'idle-observation')).toHaveLength(3);
    const report = morningReport(id);
    expect(report).toContain('Wiederaufnahmen: 1');
    expect(report).toContain('| fixture-2 | Ersatzprozess abgeschlossen |');
    expect(report).toContain('beobachtete Zeitspanne: 3600000 ms');
    rmSync(join(dir, 'items'), { recursive: true });
    expect(morningReport(id)).toBe(report);
    await runShift(id, { clock, work });
    expect(morningReport(id)).toBe(report);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}, 30_000);

test('three synthetic Chrono findings settle serially against one budget and appear in the report', async () => {
  const id = `chrono-shift-${randomUUID()}`;
  const dir = caseDir(id);
  const budgetPath = join(dir, 'azure-budget.json');
  const tasks: ChronoFinding[] = [
    { id: 'test-int', file: 'src/first.ts', base: 'a'.repeat(40), line: 2, column: 8, parser: 'parseInt' },
    { id: 'test-float', file: 'src/second.ts', base: 'a'.repeat(40), line: 2, column: 8, parser: 'parseFloat' },
    { id: 'test-last', file: 'src/third.ts', base: 'a'.repeat(40), line: 2, column: 8, parser: 'parseInt' },
  ];
  let now = minute;
  let active = false;
  const order: string[] = [];
  try {
    await runShift(id, {
      plan: { mode: 'chrono-local', tasks }, minutes: 1,
      clock: { now: () => now, wait: async ms => { now += ms; } },
      work: async (_item, task) => {
        expect(active).toBe(false);
        active = true;
        const finding = tasks.find(candidate => candidate.id === task)!;
        const original = `// fixture\nreturn ${finding.parser}(text);\n`;
        const edit = chronoEdit(original, finding);
        const adapter = new LocalAzureAdapter(budgetPath);
        expect(adapter.snapshot()).toMatchObject({ limitCents: 200, requests: order.length * 3 });
        const replacement = await startAzureReplacement(undefined, 'chrono-repair', { path: finding.file, line: finding.line, ...edit });
        const forwarder = await startChronoForwarder(adapter, replacement.url, 'synthetic-only');
        try {
          const send = async () => {
            const response = await fetch(`${forwarder.url}/openai/v1/chat/completions`, {
              method: 'POST', headers: { authorization: `Bearer ${forwarder.token}` },
              body: JSON.stringify({ model: chronoModel, tools: [{ function: { name: 'read_slice' } }, { function: { name: 'apply_patch' } }] }),
            });
            expect(response.ok).toBe(true);
            return (await response.json()).choices[0];
          };
          const read = await send();
          expect(JSON.parse(read.message.tool_calls[0].function.arguments)).toEqual({ path: finding.file });
          const patch = await send();
          expect(JSON.parse(patch.message.tool_calls[0].function.arguments).operations[0]).toMatchObject({
            path: finding.file, start_line: 2, search: `return ${finding.parser}(text);`, replace: `return Number.${finding.parser}(text);`,
          });
          expect((await send()).finish_reason).toBe('stop');
          order.push(task);
        } finally {
          await forwarder.close();
          await replacement.close();
          active = false;
        }
      },
    });
    expect(order).toEqual(tasks.map(task => task.id));
    expect(new LocalAzureAdapter(budgetPath).snapshot()).toEqual({ limitCents: 200, spentCents: 9, reservedCents: 0, requests: 9 });
    const report = morningReport(id);
    for (const task of tasks) expect(report).toContain(`| ${task.id} · \`${task.file}\` | Ersatzantworten und exakter Diff geprüft |`);
    expect(report).toContain('Kein Azure-Aufruf');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test.each([false, true])('Azure probe CLI reports persisted evidence without calling Azure (Docker failure: %s)', async failDocker => {
  const id = `azure-probe-${randomUUID()}`;
  const dir = caseDir(id);
  const bin = mkdtempSync(join(tmpdir(), 'nightshift-probe-'));
  const executable = join(bin, 'tirion');
  writeFileSync(executable, '', { mode: 0o700 });
  vi.stubEnv('NIGHTSHIFT_TIRION', executable);
  const budgetPath = join(dir, 'azure-budget.json');
  const commits = ['1'.repeat(40), '2'.repeat(40), '3'.repeat(40)];
  const order: string[] = [];
  vi.spyOn(ChronoWorker.prototype, 'prepare').mockResolvedValue(chronoBase);
  vi.spyOn(ChronoWorker.prototype, 'review', 'get').mockReturnValue(async () => 'accept');
  vi.spyOn(ChronoWorker.prototype, 'fix').mockImplementation(async function (this: ChronoWorker) {
    const index = order.length;
    const finding = chronoShiftFindings[index];
    expect(this).toMatchObject({ finding, budgetPath, liveTransport: startLiveChronoAzure, diffOnlyRehearsal: false });
    order.push(finding.id);
    await new LocalAzureAdapter(budgetPath).requestVerified(chronoModel, async () => ({
      content: 'replacement', priceUsd: 0.01, usage: { promptTokens: 1, completionTokens: 1 },
    }));
    return commits[index];
  });
  vi.spyOn(ChronoWorker.prototype, 'test').mockImplementation(async revision => {
    if (failDocker && revision === commits[1]) throw Error('simulated Docker failure');
    return `passed:${revision}`;
  });
  try {
    const run = runCli(['shift', '--id', id, '--chrono-azure-probe']);
    if (failDocker) await expect(run).rejects.toThrow();
    else await run;
    const count = failDocker ? 2 : 3;
    expect(order).toEqual(chronoShiftFindings.slice(0, count).map(finding => finding.id));
    const shift = readShift(id)!;
    expect(shift.plan?.mode).toBe('chrono-azure-probe');
    expect(shift.events.some(event => event.kind === 'idle-observation')).toBe(false);
    expect(shift.events.at(-1)?.kind).toBe(failDocker ? 'task-started' : 'closed');
    expect(shift.events.at(-1)!.at).toBeLessThan(shift.deadline);
    const report = morningReport(id);
    expect(report).toContain(`0.0${count} USD verrechnet, 0.00 USD offen reserviert, Limit 2.00 USD; ${count} abgerechnete Anfragen`);
    for (const [index, finding] of chronoShiftFindings.entries()) {
      const label = `${finding.id} · \`${finding.file}\``;
      if (failDocker && index === 1) expect(report).toContain(`| ${label} | Offen, begonnen | \`${commits[index]}\` | Nicht bestätigt |`);
      else if (failDocker && index === 2) expect(report).toContain(`| ${label} | Nicht begonnen | — | Nicht ausgeführt |`);
      else expect(report).toContain(`| ${label} | Abgeschlossen | \`${commits[index]}\` | Bestanden |`);
    }
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(bin, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('does not start a second task once the persisted deadline passes', async () => {
  const id = `shift-${randomUUID()}`;
  let now = minute;
  const done: Task[] = [];
  try {
    await runShift(id, { minutes: 1, clock: { now: () => now, wait: async () => { throw Error('unexpected wait'); } },
      work: async (_dir, task) => { done.push(task); now += 2 * minute; } });
    expect(done).toEqual(['fixture-1']);
    expect(morningReport(id)).toContain('| fixture-2 | Nicht begonnen |');
  } finally { rmSync(caseDir(id), { recursive: true, force: true }); }
});
