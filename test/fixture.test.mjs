import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { runFixture } from '../scripts/fixture-process.mjs';
import { recordProcess } from '../scripts/process-record.mjs';

const before = 'export const parse = (input) => parseInt(input, 10);\n';
const after = 'export const parse = (input) => Number.parseInt(input, 10);\n';

test('fixture rejects unsafe inputs, times out a missed drill and verifies the repaired candidate', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-fixture-'));
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const file = join(dir, 'fixture.mjs');
    const report = join(dir, 'result.json');
    const tested = join(dir, 'tested.json');
    const argv = ['--cd', dir, '--result-file', report, '--prompt', '-', '--timeout', '900', '--no-subagents'];
    const prompt = ['typescript:S7773'];
    const delay = vi.fn(async () => {});
    writeFileSync(file, before);
    await expect(runFixture(['fix'], [])).rejects.toThrow('Missing stdin');
    await expect(runFixture(['unknown'], prompt)).rejects.toThrow('Unknown');
    await expect(runFixture(['fix'], prompt)).rejects.toThrow('Missing fixture paths');
    await expect(runFixture(['fix', 'normal', ...argv, '--allow-network=all'], prompt)).rejects.toThrow('Unsafe');
    await expect(runFixture(['fix', 'pause', ...argv], prompt, delay)).rejects.toThrow('Drill expired');
    expect(delay).toHaveBeenCalledWith(30_000);
    expect(readFileSync(file, 'utf8')).toBe(before);
    expect(existsSync(report)).toBe(false);
    await expect(runFixture(['test', 'normal', dir, tested], prompt)).rejects.toThrow('Wrong candidate');
    await expect(runFixture(['fix', 'normal', ...argv], ['another rule'])).rejects.toThrow('Unexpected fixture package');
    await runFixture(['fix', 'slow', ...argv], prompt, delay);
    expect(delay).toHaveBeenCalledWith(121_000);
    expect(readFileSync(file, 'utf8')).toBe(after);
    expect(JSON.parse(readFileSync(report, 'utf8')).outcome.status).toBe('completed');
    await runFixture(['test', 'normal', dir, tested], prompt);
    expect(JSON.parse(readFileSync(tested, 'utf8')).outcome.status).toBe('completed');
    await expect(runFixture(['test', 'normal', dir, tested], prompt)).rejects.toMatchObject({ code: 'EEXIST' });
  } finally { log.mockRestore(); rmSync(dir, { recursive: true, force: true }); }
});

test('PID recorder rejects a non-leader and atomically records the proven leader', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-record-'));
  try {
    const record = { pid: 123, pgid: 123, start: '1:234' };
    const path = join(dir, 'pid.json');
    expect(() => recordProcess(dir, '123', () => ({ ...record, pgid: 124 }))).toThrow('leader');
    expect(existsSync(path)).toBe(false);
    recordProcess(dir, '123', () => record);
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual(record);
    expect(existsSync(join(dir, 'pid.tmp'))).toBe(false);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
