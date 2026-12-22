import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { ChronoWorker } from '../src/chrono.js';
import { chronoRepairDirectory } from '../src/chrono-recovery.js';
import { chronoShiftFindings, preflightChronoShift, runChronoShift } from '../src/chrono-shift.js';
import * as queue from '../src/chrono-queue.js';
import * as transport from '../src/chrono-forwarder.js';
import * as tools from '../src/host-tools.js';
import * as agents from '../src/omega-agents.js';
import * as workflow from '../src/workflow.js';
import { caseDir, itemDir, load, save } from '../src/state.js';
import { readShift } from '../src/shift.js';

const queueManifest = {
  project: 'edgarbaumann_nightshift-chrono', branch: 'master',
  findings: chronoShiftFindings.map(task => ({ ...task, rule: 'typescript:S7773', status: 'OPEN' })),
};

test.each([{ spent: 100, retry: true }, { spent: 3300, retry: false }])(
  'scoring resume protects later first attempts with $spent cents already spent', async ({ spent, retry }) => {
    const id = `budget-resume-${randomUUID()}`;
    const dir = caseDir(id);
    const temp = mkdtempSync(join(tmpdir(), 'nightshift-preflight-'));
    const executable = join(temp, 'tirion');
    const path = join(temp, 'queue.json');
    const item = itemDir(dir, chronoShiftFindings[0].id);
    mkdirSync(join(item, chronoRepairDirectory), { recursive: true });
    writeFileSync(executable, '', { mode: 0o700 });
    save(path, queueManifest);
    const budget = join(dir, 'azure-budget.json');
    save(budget, { limitCents: 3500, spentCents: spent, reservedCents: 6, requests: 1 });
    vi.stubEnv('NIGHTSHIFT_CHRONO_QUEUE', path);
    vi.spyOn(queue, 'checkChronoQueue').mockImplementation(() => {});
    vi.spyOn(transport, 'readChronoAzureSettings').mockReturnValue({ subscription: 'test', resourceGroup: 'test', resource: 'test' });
    vi.spyOn(tools, 'hostTool').mockReturnValue('/usr/bin/true');
    const close = vi.fn(async () => {});
    vi.spyOn(transport, 'startLiveChronoAzure').mockResolvedValue({
      url: 'http://127.0.0.1:1', token: 'test', requests: () => 0, log: () => [], close,
    });
    const ask = vi.spyOn(agents, 'askAgent').mockResolvedValue('Recorded results only.');
    const work = vi.spyOn(workflow, 'runItem').mockResolvedValue(undefined);
    let checked = false;
    vi.spyOn(ChronoWorker.prototype, 'recoverFix').mockImplementation(async function (this: ChronoWorker, allow, record) {
      if (checked) return;
      checked = true;
      expect(load(budget)).toMatchObject({ spentCents: spent + 6, reservedCents: 0 });
      allow();
      record();
    });
    let now = 100;
    try {
      expect(preflightChronoShift(id, executable)).toMatchObject({ pending: 3, worstCents: 150 });
      await runChronoShift(id, { mode: 'chrono-azure', executable,
        clock: { now: () => now, wait: async ms => { now += ms; } } });
      expect(work.mock.calls.map(([, task]) => task)).toEqual(chronoShiftFindings.slice(retry ? 0 : 1).map(task => task.id));
      const events = readShift(id)!.events;
      expect(events.filter(event => event.kind === 'task-retried')).toHaveLength(retry ? 1 : 0);
      if (!retry) expect(events.find(event => event.kind === 'task-failed')?.reason).toContain('retry budget exhausted');
      expect(events.at(-1)?.kind).toBe('closed');
      expect(ask).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(load(join(dir, 'morning-summary.json'))).toMatchObject({ text: 'Recorded results only.' });
    } finally {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
      rmSync(dir, { recursive: true, force: true });
      rmSync(temp, { recursive: true, force: true });
    }
  });
