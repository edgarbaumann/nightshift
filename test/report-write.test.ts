import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderReportHtml, runMorningReport, writeMorningReport } from '../src/report/index.js';
import type { ReportSummary } from '../src/report/index.js';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, fsyncSync: vi.fn(fs.fsyncSync), readFileSync: vi.fn(fs.readFileSync) };
});

// A fixed suffix makes the temporary file name predictable, so a test can plant a symlink there.
vi.mock('node:crypto', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:crypto')>()),
  randomUUID: () => 'fixed-id',
}));

const SUMMARY = { shift_id: 'shift-42', kind: 'night' };
const EVENT = { event_id: 'evt-7', outcome: 'finished', task_id: 'task-9' };

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'report-write-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function writeInput(name: string, content: string): void {
  writeFileSync(join(dir, name), content);
}

function writeValidInput(): void {
  writeInput('summary.json', JSON.stringify(SUMMARY));
  writeInput('events.jsonl', `${JSON.stringify(EVENT)}\n`);
}

function readReport(): string {
  return readFileSync(join(dir, 'morning-report.html'), 'utf8');
}

function temporaryFiles(): string[] {
  return readdirSync(dir).filter((name) => name.includes('.tmp-'));
}

function createOutput() {
  const logs: string[] = [];
  const errors: string[] = [];
  return { logs, errors, log: (m: string) => logs.push(m), error: (m: string) => errors.push(m) };
}

describe('writeMorningReport', () => {
  it('writes the page from valid input without a notice block', () => {
    writeValidInput();
    const result = writeMorningReport(dir);
    expect(result).toEqual({ path: join(dir, 'morning-report.html'), notices: [] });
    const html = readReport();
    expect(html).toContain('shift-42');
    expect(html).toContain('task-9');
    expect(html).not.toContain('Report input');
  });

  it('reports excluded events once in the page, writer result and command output', () => {
    writeInput('summary.json', JSON.stringify({ ...SUMMARY, next_action: { text: 'Review', event_id: 'check' } }));
    writeInput('events.jsonl', [
      '{"event_id":"check","shift_id":"other","process_change":true}',
      'broken',
      '{"event_id":"foreign-id","shift_id":"other","task_id":"foreign-task","evidence":"foreign.patch"}',
    ].join('\n'));
    const { path, notices } = writeMorningReport(dir);
    expect(notices).toEqual([expect.stringContaining('Excluded 2 events')]);
    const html = readReport();
    expect(html.split(`<li>${notices[0]}</li>`)).toHaveLength(2);
    expect(html).toContain('<p>Review (event check)</p>');
    expect(html).toContain('1 event line could not be read.');
    expect(html).not.toMatch(/foreign|Process restarted|No events recorded/);
    const out = createOutput();
    expect(runMorningReport([dir], out)).toBe(0);
    expect(out.logs).toEqual([`Morning report written: ${path}`, ...notices]);
  });

  it('keeps the missing-summary notice alongside the ambiguous timeline warning', () => {
    writeInput('events.jsonl', '{"event_id":"a","shift_id":"one"}\n{"event_id":"b","shift_id":"two"}');
    const { notices } = writeMorningReport(dir);
    expect(notices).toEqual(['summary.json not found.', expect.stringContaining('multiple shifts')]);
    const html = readReport();
    expect(html).toContain(`<li>${notices[1]}</li>`);
    expect(html).not.toContain('<ol>');
  });

  it('reports a missing summary.json and shows unknown values', () => {
    writeInput('events.jsonl', '');
    const { notices } = writeMorningReport(dir);
    expect(notices).toEqual(['summary.json not found.']);
    const html = readReport();
    expect(html).toContain('Report input');
    expect(html).toContain('summary.json not found.');
    expect(html).toContain('<p class="shift-id">unknown</p>');
  });

  it.each([
    ['invalid JSON', 'not json'],
    ['not an object', '[1, 2]'],
  ])('reports a summary.json that is %s', (_name, content) => {
    writeInput('summary.json', content);
    writeInput('events.jsonl', '');
    expect(writeMorningReport(dir).notices).toEqual(['summary.json could not be read.']);
    expect(readReport()).toContain('summary.json could not be read.');
  });

  it('rejects symlinks for both inputs without following their targets', () => {
    writeValidInput();
    const run = join(dir, 'run');
    mkdirSync(run);
    for (const name of ['summary.json', 'events.jsonl']) symlinkSync(join(dir, name), join(run, name));
    const result = writeMorningReport(run);
    expect(result.notices).toEqual(['summary.json could not be read.', 'events.jsonl could not be read.']);
    expect(readFileSync(result.path, 'utf8')).not.toMatch(/shift-42|task-9/);
  });

  it.skipIf(process.platform === 'win32')('does not block on a FIFO input', () => {
    writeInput('summary.json', JSON.stringify(SUMMARY));
    execFileSync('/usr/bin/mkfifo', [join(dir, 'events.jsonl')]);
    // Bound a regression that would otherwise block the test worker in readFileSync.
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'scripts/morning-report-md.ts', dir], {
      encoding: 'utf8', timeout: 3000, killSignal: 'SIGKILL',
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.stdout).toContain('events.jsonl could not be read.');
  });

  it('reads both inputs by descriptor and syncs the directory after publishing', () => {
    writeValidInput();
    vi.mocked(readFileSync).mockClear();
    const synced: string[] = [];
    vi.mocked(fsyncSync).mockImplementationOnce((fd) => {
      if (fstatSync(fd).isFile()) synced.push('file');
    }).mockImplementationOnce((fd) => {
      if (fstatSync(fd).isDirectory() && existsSync(join(dir, 'morning-report.html'))) synced.push('directory');
    });
    writeMorningReport(dir);
    expect.soft(vi.mocked(readFileSync).mock.calls.map(([fd]) => typeof fd)).toEqual(['number', 'number']);
    expect(synced).toEqual(['file', 'directory']);
  });

  it('reports a read failure even when the input is a regular file', () => {
    writeValidInput();
    vi.mocked(readFileSync).mockImplementationOnce(() => { throw new Error('read failed'); });
    expect(writeMorningReport(dir).notices).toEqual(['summary.json could not be read.']);
    expect(readReport()).toContain('task-9');
  });

  it('reports a summary.json that is a directory', () => {
    mkdirSync(join(dir, 'summary.json'));
    writeInput('events.jsonl', '');
    expect(writeMorningReport(dir).notices).toEqual(['summary.json could not be read.']);
  });

  it('reports a missing events.jsonl and shows an unknown timeline', () => {
    writeInput('summary.json', JSON.stringify(SUMMARY));
    expect(writeMorningReport(dir).notices).toEqual(['events.jsonl not found.']);
    const html = readReport();
    expect(html).toContain('events.jsonl not found.');
    expect(html).toContain('shift-42');
    expect(html).not.toContain('No events recorded.');
  });

  it('reports an events.jsonl that is a directory', () => {
    writeInput('summary.json', JSON.stringify(SUMMARY));
    mkdirSync(join(dir, 'events.jsonl'));
    expect(writeMorningReport(dir).notices).toEqual(['events.jsonl could not be read.']);
  });

  it('treats an empty events.jsonl as an empty timeline', () => {
    writeInput('summary.json', JSON.stringify(SUMMARY));
    writeInput('events.jsonl', '');
    expect(writeMorningReport(dir).notices).toEqual([]);
    expect(readReport()).toContain('No events recorded.');
  });

  it('reports both problems and still writes the page', () => {
    expect(writeMorningReport(dir).notices).toEqual(['summary.json not found.', 'events.jsonl not found.']);
    expect(existsSync(join(dir, 'morning-report.html'))).toBe(true);
  });

  it('replaces an existing report and leaves no temporary file', () => {
    writeValidInput();
    writeInput('morning-report.html', 'old content');
    writeMorningReport(dir);
    expect(readReport()).toContain('shift-42');
    expect(temporaryFiles()).toEqual([]);
    expect(readdirSync(dir).sort()).toEqual(['events.jsonl', 'morning-report.html', 'summary.json']);
  });

  it('keeps the previous report if syncing the temporary file fails', () => {
    writeValidInput();
    writeInput('morning-report.html', 'old content');
    vi.mocked(fsyncSync).mockImplementationOnce(() => { throw new Error('sync failed'); });
    expect(() => writeMorningReport(dir)).toThrow('sync failed');
    expect(readReport()).toBe('old content');
    expect(temporaryFiles()).toEqual([]);
  });

  it('throws and removes the temporary file when the target cannot be replaced', () => {
    writeValidInput();
    mkdirSync(join(dir, 'morning-report.html'));
    expect(() => writeMorningReport(dir)).toThrow();
    expect(temporaryFiles()).toEqual([]);
  });

  it('names the temporary file with the process id and a random suffix', () => {
    writeValidInput();
    const planted = join(dir, `.morning-report.html.tmp-${process.pid}-fixed-id`);
    mkdirSync(planted);
    expect(() => writeMorningReport(dir)).toThrow();
    expect(lstatSync(planted).isDirectory()).toBe(true);
  });

  it('does not follow a symlink at the temporary path and does not remove it', () => {
    writeValidInput();
    const victim = join(dir, 'victim.txt');
    writeFileSync(victim, 'keep me');
    const planted = join(dir, `.morning-report.html.tmp-${process.pid}-fixed-id`);
    symlinkSync(victim, planted);
    expect(() => writeMorningReport(dir)).toThrow();
    expect(readFileSync(victim, 'utf8')).toBe('keep me');
    expect(lstatSync(planted).isSymbolicLink()).toBe(true);
    expect(existsSync(join(dir, 'morning-report.html'))).toBe(false);
  });

  it('reads input files that start with a byte-order mark', () => {
    writeInput('summary.json', `\uFEFF${JSON.stringify(SUMMARY)}`);
    writeInput('events.jsonl', `\uFEFF${JSON.stringify(EVENT)}\n`);
    expect(writeMorningReport(dir).notices).toEqual([]);
    expect(readReport()).toContain('task-9');
  });

  it('throws when the run directory does not exist', () => {
    expect(() => writeMorningReport(join(dir, 'missing'))).toThrow();
    expect(readdirSync(dir)).toEqual([]);
  });
});

describe('renderReportHtml notices', () => {
  const summary = SUMMARY as unknown as ReportSummary;

  it('escapes notices and places the block between header and next action', () => {
    const html = renderReportHtml(summary, undefined, { notices: ['<b>"x" & y</b>'] });
    expect(html).toContain('<li>&lt;b&gt;');
    expect(html).not.toContain('<b>"x"');
    expect(html).toContain('role="status"');
    const positions = ['report-title', 'Report input', 'Next action'].map((text) => html.indexOf(text));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
    expect(positions).not.toContain(-1);
  });

  it('is unchanged without notices', () => {
    const timeline = { events: [], unreadable: 0 };
    const plain = renderReportHtml(summary, timeline);
    expect(renderReportHtml(summary, timeline, undefined)).toBe(plain);
    expect(renderReportHtml(summary, timeline, {})).toBe(plain);
    expect(renderReportHtml(summary, timeline, { notices: [] })).toBe(plain);
    expect(plain).not.toContain('Report input');
  });
});

describe('runMorningReport', () => {
  it.each([[[]], [['a', 'b']]])('prints the usage line for %j', (args) => {
    const out = createOutput();
    expect(runMorningReport(args, out)).toBe(2);
    expect(out.errors).toEqual(['Usage: morning-report <run-dir>']);
    expect(out.logs).toEqual([]);
  });

  it('fails for a missing directory', () => {
    const out = createOutput();
    const missing = join(dir, 'nope');
    expect(runMorningReport([missing], out)).toBe(1);
    expect(out.errors).toEqual([`Run directory not found: ${missing}`]);
  });

  it('fails for a file instead of a directory', () => {
    writeInput('file.txt', 'x');
    const out = createOutput();
    const file = join(dir, 'file.txt');
    expect(runMorningReport([file], out)).toBe(1);
    expect(out.errors).toEqual([`Run directory not found: ${file}`]);
  });

  it('logs the written path and one line per notice', () => {
    writeInput('events.jsonl', '');
    const out = createOutput();
    expect(runMorningReport([dir], out)).toBe(0);
    expect(out.logs).toEqual([
      `Morning report written: ${join(dir, 'morning-report.html')}`,
      'summary.json not found.',
    ]);
    expect(out.errors).toEqual([]);
  });

  it('prints a short error when the page cannot be written', () => {
    mkdirSync(join(dir, 'morning-report.html'));
    const out = createOutput();
    expect(runMorningReport([dir], out)).toBe(1);
    expect(out.errors).toEqual(['Morning report could not be written.']);
    expect(out.logs).toEqual([]);
  });
});

describe('scripts/morning-report.ts', () => {
  it('does not run on import', async () => {
    const before = process.exitCode;
    await import('../scripts/morning-report.js');
    expect(process.exitCode).toBe(before);
  });
});
