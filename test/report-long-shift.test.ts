import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  checkRunDirectory, parseEvents, renderReportHtml, renderReportMarkdown,
} from '../src/report/index.js';
import type { ReportSummary } from '../src/report/index.js';

const START = Date.parse('2026-03-01T21:30:00Z');
const MINUTE = 60_000;
const at = (minute: number) => new Date(START + minute * MINUTE).toISOString();

const summary = {
  shift_id: 'long', kind: 'night', started_at: at(0), ended_at: at(450), duration_ms: 450 * MINUTE,
  confirmed_fixed: 1, gaps: null,
} as unknown as ReportSummary;

function ev(minute: number, extra: Record<string, unknown> = {}) {
  return {
    event_id: `e${minute}`, shift_id: 'long', task_id: 'T', timestamp: at(minute), outcome: 'finished',
    step: 1, step_name: 'prepare', attempt: 'a1', process_change: false, ...extra,
  };
}
function log(...entries: unknown[]) {
  return parseEvents(entries.map((entry) => JSON.stringify(entry)).join('\n'));
}
const longShift = log(
  ev(0), ev(10), ev(19, { process_change: true, previous_omega_run_id: 'old', omega_run_id: 'new' }),
  ev(30), ev(41), ev(360), ev(370), ev(380), ev(389),
);
const html = (s: unknown, t?: ReturnType<typeof log>) => renderReportHtml(s as ReportSummary, t);
const md = (s: unknown, t?: ReturnType<typeof log>) => renderReportMarkdown(s as ReportSummary, t);
const row = (text: string, label: string) => text.match(new RegExp(`(?:<dt>${label}</dt><dd>|- ${label}: )([^<\\n]*)`))?.[1];
const SEPARATOR = '5 h 19 min without exported events (22:11–03:30 UTC)';
const count = (text: string, needle: string) => text.split(needle).length - 1;

describe('quiet stretches', () => {
  it('summarises a 450-minute shift and marks the long stretch once in both formats', () => {
    const quiet = '2 over 15 min · longest 5 h 19 min (22:11–03:30 UTC) · no exported events in between';
    for (const render of [html, md]) {
      const report = render(summary, longShift);
      expect(row(report, 'Quiet stretches')).toBe(quiet);
      expect(count(report, 'without exported events')).toBe(1);
      expect(report).toContain(SEPARATOR);
      expect(report).not.toMatch(/alive|idle|running/);
    }
  });

  it('places the separator between the early and late events without an ID or anchor', () => {
    const page = html(summary, longShift);
    const items = page.split('\n').filter((line) => line.startsWith('<li'));
    const index = items.findIndex((item) => item.includes('without exported events'));
    expect(items[index]).not.toContain('id=');
    expect(items[index]).not.toContain('ID:');
    expect(items[index - 1]).toContain('ID: e41');
    expect(items[index + 1]).toContain('ID: e360');
    const text = md(summary, longShift);
    expect(text).toContain(`### Event 5\n\n`);
    expect(text).toMatch(/ID: e41[^\n]*\n\n[^\n]*5 h 19 min without exported events[^\n]*\n\n### Event 6\n\nID: e360/);
    expect(count(text, '### Event')).toBe(9);
  });

  it('counts the lead-in from started_at and ignores invalid or open bounds', () => {
    const lead = log(ev(20), ev(25));
    expect(row(html(summary, lead), 'Quiet stretches'))
      .toBe('2 over 15 min · longest 7 h 5 min (21:55–05:00 UTC) · no exported events in between');
    expect(count(html(summary, lead), 'without exported events')).toBe(0);
    const open = { ...summary, started_at: 'bad', ended_at: null };
    expect(row(md(open, lead), 'Quiet stretches')).toBe('None over 15 min');
    expect(row(md({ ...open, ended_at: 'bad' }, lead), 'Quiet stretches')).toBe('None over 15 min');
  });

  it('returns no quiet stretches when the computed stretches array is empty', () => {
    const noSpan = { ...summary, ended_at: at(0) };
    const singleEvent = log(ev(0));
    for (const render of [html, md]) {
      expect(row(render(noSpan, singleEvent), 'Quiet stretches')).toBe('None over 15 min');
    }
  });

  it('is quiet-free when events are closer than 15 minutes', () => {
    const dense = log(ev(0), ev(14), ev(28), ev(42));
    const closed = { ...summary, ended_at: at(42) };
    for (const render of [html, md]) {
      const report = render(closed, dense);
      expect(row(report, 'Quiet stretches')).toBe('None over 15 min');
      expect(report).not.toContain('without exported events');
    }
  });

  it.each([
    ['no timeline', undefined],
    ['an empty timeline', log()],
    ['only invalid timestamps', log(ev(0, { timestamp: 'later' }), ev(1, { timestamp: null }))],
  ])('shows unknown for %s', (_name, timeline) => {
    for (const render of [html, md]) expect(row(render(summary, timeline), 'Quiet stretches')).toBe('unknown');
  });

  it('sorts timestamps and uses the first event for a separator when the log is out of order', () => {
    const shuffled = log(ev(360), ev(0), ev(10));
    expect(count(md(summary, shuffled), 'without exported events')).toBe(1);
    expect(row(md(summary, shuffled), 'Quiet stretches')).toContain('longest 5 h 50 min (21:40–03:30 UTC)');
  });
});

describe('waiting summary', () => {
  const waiting = { from: at(71), to: at(420), heartbeats: 70, idle_observations: 23, longest_silence_ms: 5 * MINUTE };
  const wide = { ...waiting, from: at(30), to: at(400) };

  it('shows the Waiting row in both formats without the suffix for a stretch that sticks out', () => {
    for (const render of [html, md]) {
      const report = render({ ...summary, waiting }, longShift);
      expect(row(report, 'Waiting')).toBe('22:41–04:30 UTC · 70 heartbeats, 23 idle observations · longest silence 5 min');
      expect(report).not.toContain('heartbeats recorded in this period');
    }
  });

  it('adds the suffix to a separator inside the waiting period', () => {
    for (const render of [html, md]) {
      const report = render({ ...summary, waiting: wide }, longShift);
      expect(report).toContain(`${SEPARATOR} · heartbeats recorded in this period (see Waiting)`);
    }
    const late = { ...waiting, from: at(30), to: at(359) };
    expect(md({ ...summary, waiting: late }, longShift)).not.toContain('heartbeats recorded');
  });

  it('formats long silences with hours', () => {
    const long = { ...wide, longest_silence_ms: 90 * MINUTE };
    expect(row(md({ ...summary, waiting: long }, longShift), 'Waiting')).toContain('longest silence 1 h 30 min');
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['not an object', 'x'],
    ['an invalid start', { ...wide, from: 'bad' }],
    ['an invalid end', { ...wide, to: null }],
    ['from after to', { ...wide, from: at(401) }],
    ['a negative count', { ...wide, heartbeats: -1 }],
    ['a fractional count', { ...wide, idle_observations: 1.5 }],
    ['a missing silence', { ...wide, longest_silence_ms: undefined }],
  ])('shows unknown and no suffix when waiting is %s', (_name, value) => {
    for (const render of [html, md]) {
      const report = render({ ...summary, waiting: value }, longShift);
      expect(row(report, 'Waiting')).toBe('unknown');
      expect(report).not.toContain('heartbeats recorded');
    }
  });
});

describe('visible restarts', () => {
  it('starts a restart entry with the text in HTML and Markdown', () => {
    const page = html(summary, longShift);
    const item = page.split('\n').find((line) => line.includes('ID: e19'))!;
    expect(item).toContain('class="restart"');
    expect(item).toMatch(/^<li id="[^"]+" value="3" class="restart"><span aria-hidden="true">↻<\/span> Process restart · ID: e19;/);
    expect(page).toMatch(/\.restart\s*\{[^}]*border-left/);
    expect(count(page, '↻')).toBe(1);
    expect(md(summary, longShift)).toContain('### Event 3\n\nProcess restart · ID: e19;');
    expect(md(summary, longShift)).not.toContain('↻');
    expect(page.split('\n').find((line) => line.includes('ID: e10'))).not.toContain('Process restart ·');
  });
});

describe('timeline numbering and restart wording', () => {
  it('gives every event an explicit value, so a separator never skips a number', () => {
    const page = html(summary, longShift);
    const items = page.split('\n').filter((line) => line.startsWith('<li id="event-'));
    expect(items.map((item) => Number(item.match(/ value="(\d+)"/)?.[1]))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const quiet = page.split('\n').find((line) => line.startsWith('<li class="quiet"'))!;
    expect(quiet).not.toMatch(/value=|id=/);
    expect(items[5]).toContain('ID: e360');
    expect(items[5]).toContain('value="6"');
  });

  it('does not repeat the restart in a trailing detail', () => {
    for (const render of [html, md]) {
      const report = render(summary, longShift);
      expect(report).toContain('Process restart · ID: e19;');
      expect(report).toContain('attempt a1; previous Omega run old');
      expect(report).not.toContain('Process restarted');
    }
  });
});

describe('checkRunDirectory waiting', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'report-long-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  function problems(extra: Record<string, unknown>) {
    writeFileSync(join(dir, 'summary.json'), JSON.stringify({ ...summary, ...extra }));
    writeFileSync(join(dir, 'events.jsonl'), `${JSON.stringify(ev(0))}\n`);
    return checkRunDirectory(dir).problems;
  }
  const good = { from: at(71), to: at(420), heartbeats: 70, idle_observations: 23, longest_silence_ms: 300_000 };

  it.each([[{}], [{ waiting: null }], [{ waiting: good }]])('accepts %j', (extra) => {
    expect(problems(extra)).toEqual([]);
  });

  it('flags each defect', () => {
    expect(problems({ waiting: { ...good, heartbeats: -1 } })).toEqual(['waiting.heartbeats must be a nonnegative safe integer.']);
    expect(problems({ waiting: { ...good, idle_observations: 1.5 } })).toEqual(['waiting.idle_observations must be a nonnegative safe integer.']);
    expect(problems({ waiting: { ...good, longest_silence_ms: 'x' } })).toEqual(['waiting.longest_silence_ms must be a nonnegative safe integer.']);
    expect(problems({ waiting: { ...good, from: 'bad' } })).toEqual(['waiting.from is not a valid ISO timestamp with a time zone.']);
    expect(problems({ waiting: { ...good, to: undefined } })).toEqual(['waiting.to is not a valid ISO timestamp with a time zone.']);
    expect(problems({ waiting: { ...good, from: at(421) } })).toEqual(['waiting.from is after waiting.to.']);
    expect(problems({ waiting: 5 })).toEqual(['waiting must be an object or null.']);
  });
});
