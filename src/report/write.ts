import { randomUUID } from 'node:crypto';
import {
  closeSync, constants, fstatSync, fsyncSync, lstatSync, openSync, readFileSync, renameSync, rmSync, statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { renderWithNotices } from './html.js';
import { renderReportMarkdown } from './markdown.js';
import { parseEvents, parseSummary } from './parse.js';
import type { ReportSummary } from './types.js';

const SUMMARY_FILE = 'summary.json';
const EVENTS_FILE = 'events.jsonl';
const REPORT_FILE = 'morning-report.html';
const CALL_FILE = 'morning-call.html';
const USAGE = 'Usage: morning-report <run-dir>';

/** Where console-like output goes. */
export interface ReportOutput {
  log(message: string): void;
  error(message: string): void;
}

/** The text of an input file, or why it is not available. */
type InputRead = { text: string } | { problem: 'missing' | 'unreadable' };

function readInput(path: string): InputRead {
  try {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) return { problem: 'unreadable' };
      return { text: readFileSync(fd, 'utf8') };
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
    return { problem: missing ? 'missing' : 'unreadable' };
  }
}

function unreadableFileNotice(file: string): string {
  return `${file} could not be read.`;
}

function problemNotice(file: string, problem: 'missing' | 'unreadable'): string {
  return problem === 'missing' ? `${file} not found.` : unreadableFileNotice(file);
}

export function loadSummary(runDir: string, notices: string[]): ReportSummary | null {
  const input = readInput(join(runDir, SUMMARY_FILE));
  if ('problem' in input) {
    notices.push(problemNotice(SUMMARY_FILE, input.problem));
    return null;
  }
  const summary = parseSummary(input.text);
  if (summary === null) notices.push(unreadableFileNotice(SUMMARY_FILE));
  return summary;
}

export function loadEventsText(runDir: string, notices: string[]): string | undefined {
  const input = readInput(join(runDir, EVENTS_FILE));
  if ('problem' in input) {
    notices.push(problemNotice(EVENTS_FILE, input.problem));
    return undefined;
  }
  return input.text;
}

function readInputs(runDir: string) {
  const notices: string[] = [];
  const summary = loadSummary(runDir, notices) ?? ({} as ReportSummary);
  const text = loadEventsText(runDir, notices);
  const timeline = text === undefined ? undefined : parseEvents(text);
  return { summary, timeline, notices };
}

/** True only for a regular file; a symlink, directory or missing path is not a call page. */
function hasCallPage(runDir: string): boolean {
  try {
    return lstatSync(join(runDir, CALL_FILE)).isFile();
  } catch {
    return false;
  }
}

/** Read the two sanitized inputs without creating or replacing any files. */
export function readMorningReportMarkdown(runDir: string): string {
  const { summary, timeline, notices } = readInputs(runDir);
  return renderReportMarkdown(summary, timeline, { notices, callPage: hasCallPage(runDir) });
}

/** Writes the page to a temporary file next to the target, then renames it over the target. */
function writeAtomically(target: string, runDir: string, content: string): void {
  const temporary = join(runDir, `.${REPORT_FILE}.tmp-${process.pid}-${randomUUID()}`);
  // "wx" fails if the path exists (also as a symlink). It runs before the try block, so a
  // file this call did not create is never removed.
  const fd = openSync(temporary, 'wx');
  try {
    try {
      writeFileSync(fd, content, 'utf8');
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(temporary, target);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  const dir = openSync(runDir, 'r');
  try { fsyncSync(dir); } finally { closeSync(dir); }
}

/**
 * Writes `<runDir>/morning-report.html` from summary.json and events.jsonl.
 * Missing or broken input never stops the page; it is reported in the returned notices
 * and in the page itself. Only a failure to write the page throws.
 */
export function writeMorningReport(runDir: string): { path: string; notices: string[] } {
  const { summary, timeline, notices } = readInputs(runDir);
  const path = join(runDir, REPORT_FILE);
  writeAtomically(path, runDir, renderWithNotices(summary, timeline, notices, hasCallPage(runDir)));
  return { path, notices };
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Command line entry: `morning-report <run-dir>`. Returns the process exit code. */
export function runMorningReport(args: string[], out: ReportOutput): number {
  if (args.length !== 1) {
    out.error(USAGE);
    return 2;
  }
  const [runDir] = args;
  if (!isDirectory(runDir)) {
    out.error(`Run directory not found: ${runDir}`);
    return 1;
  }
  try {
    const { path, notices } = writeMorningReport(runDir);
    out.log(`Morning report written: ${path}`);
    for (const notice of notices) out.log(notice);
    return 0;
  } catch {
    out.error('Morning report could not be written.');
    return 1;
  }
}
