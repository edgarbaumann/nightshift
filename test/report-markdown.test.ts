import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  parseEvents, parseSummary, readMorningReportMarkdown, renderReportHtml, renderReportMarkdown,
} from '../src/report/index.js';

const summary = parseSummary(JSON.stringify({
  shift_id: 'night-1', kind: 'night', started_at: '2026-02-01T10:00+02:00', ended_at: '2026-02-01T09:05Z',
  duration_ms: 3900000, proposed: 10, verified: 9, merged: 8, confirmed_fixed: 0,
  attempts: 7, checks: 6, restarts: 1, interventions: 2,
  cost_usd: { spent: 0, reserved_open: 0.12, budget: -1 },
  next_action: { text: 'Review', event_id: 'check' }, failures: [{ summary: 'Failed test', event_id: 'missing' }],
  gaps: [{ from: '2026-02-01T08:01Z', to: '2026-02-01T08:02Z', event_id: 'check' }],
  first_tirion_action: { timestamp: '2026-02-01T08:03Z', event_id: 'check' },
}))!;
const revision = 'ab12'.repeat(10);
const event = {
  event_id: 'check', shift_id: 'night-1', task_id: 'tests', timestamp: '2026-02-01T08:04Z',
  outcome: 'needs_human', step: 3, step_name: 'test', attempt: 'a2', revision,
  process_change: true, previous_omega_run_id: 'old', omega_run_id: 'new', evidence: 'runs/test.patch',
};
function log(...entries: unknown[]) {
  return parseEvents(entries.map((entry) => JSON.stringify(entry)).join('\n'));
}

describe('renderReportMarkdown', () => {
  it('renders non-string notices as text without mutating the input', () => {
    const options = { notices: [42] };
    expect(renderReportHtml(summary, log(event), options)).toContain('<li>42</li>');
    expect(renderReportMarkdown(summary, log(event), options)).toContain('## Report input\n\n- 42');
    expect(options.notices).toEqual([42]);
  });

  it('matches trimmed string IDs but excludes non-strings in a mixed log', () => {
    const padded = { ...summary, shift_id: ' 42 ' };
    const timeline = log(
      { ...event, shift_id: '42' }, { ...event, shift_id: '\t42', event_id: 'second' },
      { ...event, shift_id: 42, event_id: 'numeric' }, { ...event, shift_id: 'other', event_id: 'foreign' },
    );
    for (const render of [renderReportHtml, renderReportMarkdown]) {
      const report = render(padded, timeline);
      expect(report).toContain('ID: check');
      expect(report).toContain('ID: second');
      expect(report).toContain('Excluded 2 events');
      expect(report).not.toMatch(/numeric|foreign/);
    }
  });

  it('puts unreadable lines before an unknown timeline in Markdown', () => {
    const timeline = parseEvents('broken\n{"event_id":"a","shift_id":"other"}');
    expect(renderReportMarkdown(summary, timeline)).toContain('## Timeline\n\n1 event line could not be read.\n\nunknown');
  });

  it.each([1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, -1, '2'])('ignores invalid unreadable counts: %s', (value) => {
    const timeline = { events: [], unreadable: value as number };
    for (const render of [renderReportHtml, renderReportMarkdown]) {
      expect(render(summary, timeline)).not.toContain('could not be read');
    }
  });

  it('uses the same normalized evidence destination and preserves ordinary punctuation', () => {
    const timeline = log({ ...event, evidence: 'HTTPS://EXAMPLE.ORG:443/a/../b c!x?q="hi"&z=2' });
    const href = 'https://example.org/b%20c!x?q=%22hi%22&amp;z=2';
    expect.soft(renderReportHtml(summary, timeline)).toContain(`href="${href}"`);
    expect(renderReportMarkdown(summary, timeline)).toContain(`[evidence](${href})`);
  });

  it.each(['https://name@example.org/', 'http://:pass@example.org/'])(
    'shows evidence containing credentials as literal code: %s', (evidence) => {
      const timeline = log({ ...event, evidence });
      expect.soft(renderReportHtml(summary, timeline)).toContain(`<code>${evidence}</code>`);
      expect(renderReportMarkdown(summary, timeline)).toContain('`' + evidence + '`');
    },
  );

  it('aligns the summary with HTML and links statements to a real restart', () => {
    const md = renderReportMarkdown(summary, log(event));
    const html = renderReportHtml(summary, log(event));
    for (const [, label, value] of html.matchAll(/<dt>([^<]+)<\/dt><dd>([^<]+)<\/dd>/g)) {
      if (label !== 'First action') expect(md).toContain(`${label}: ${value}`);
    }
    for (const detail of ['night-1', 'Night run', 'Only “Confirmed fixed”', 'Review ([event check](#event-1))',
      'Failed test (event missing)', '08:01 UTC to 2026-02-01 08:02 UTC', 'First action: 2026-02-01 08:03 UTC',
      '### Event 1', '08:04 UTC', 'Needs a human', 'task tests', 'step 3 of 7 · test', 'attempt a2',
      'Process restart · ID: check;', '; previous Omega run old', '`runs/test.patch`', revision]) expect(md).toContain(detail);
    expect(md).not.toContain('Process restarted');
    const recovery = 'last event before restart: unknown; reused after restart: 0';
    expect(md).toContain(recovery);
    expect(md.replace(recovery, '')).not.toMatch(/before|after|Report input/i);
  });

  it('filters before linking, keeps duplicate IDs distinct, and labels a clean drill', () => {
    const drill = { ...event, shift_id: 'drill', task_id: 'excluded', evidence: 'private.patch' };
    const clean = { ...event, revision: 'short-sha', process_change: 'true', evidence: 'https://example.org/a(b)' };
    const md = renderReportMarkdown(summary, log(drill, clean, clean));
    expect(md).toContain('Excluded 1 event');
    expect(md).toContain('[event check](#event-1)');
    expect(md).toContain('### Event 2');
    expect(md).toContain('[evidence](https://example.org/a%28b%29)');
    expect(md).not.toMatch(/excluded|private.patch|short-sha|Process restarted/);
    expect(renderReportMarkdown({ ...summary, kind: 'drill', shift_id: 'drill' }, log(drill))).toContain('Crash drill (test, not a night-run crash)');
    const ambiguous = renderReportMarkdown(parseSummary('{}')!, log(drill, event));
    expect(ambiguous).toContain('multiple shifts');
    expect(ambiguous).not.toContain('### Event');
  });

  it('distinguishes unknown, empty and unreadable', () => {
    const partial = parseSummary('{"merged":false,"started_at":"2026-02-31T12:00Z"}')!;
    const md = renderReportMarkdown(partial);
    for (const label of ['Timeline', 'Failures', 'Gaps', 'Next action']) expect(md).toContain(`## ${label}\n\nunknown`);
    expect(md).toContain('Merged: unknown');
    expect(md).toContain('Started: unknown');
    const empty = renderReportMarkdown({ ...partial, failures: [], gaps: [] }, parseEvents('broken'));
    expect(empty).toContain('1 event line could not be read.');
    for (const name of ['events', 'failures', 'gaps']) expect(empty).toContain(`No ${name} recorded.`);
  });

  it('handles malformed event fields and preserves a usable HTTP destination', () => {
    const md = renderReportMarkdown(summary, log({
      event_id: '', step: 4, step_name: { toString: null }, revision: 'g'.repeat(40),
      evidence: 'http://[::1]/check?first=1&last=2',
    }));
    expect(md).toContain('ID: unknown');
    expect(md).toContain('step 4 of 7 · unknown');
    expect(md).not.toContain('commit');
    expect(md).toContain('[evidence](http://[::1]/check?first=1&amp;last=2)');
  });

  it('keeps hostile data out of Markdown syntax and limits evidence links to HTTP(S)', () => {
    const bad = 'x\r\n# injected\n![pic](javascript:bad) <img src=x> ``` [go](https://bad)';
    const md = renderReportMarkdown({ ...summary, next_action: { text: bad, event_id: bad } }, log(
      { ...event, event_id: bad, task_id: bad, previous_omega_run_id: bad, step_name: bad, evidence: 'javascript:alert(1)' },
      { event_id: 'b', evidence: 'dir/`name`.txt' }, { event_id: 'c', evidence: 'http://example.org/x)\n![x](bad)' },
      { event_id: 'd', evidence: null }, { event_id: 'e', evidence: '`path`' },
    ), { notices: [bad] });
    expect(md).not.toMatch(/\r|^# injected|!\[|<img|```|\[go\]|\]\(javascript:/m);
    expect(md).toContain('``dir/`name`.txt``');
    expect(md).toContain('`` `path` ``');
    expect(md).toContain('Unknown outcome');
    expect(md).toContain('Report input');
  });
});

describe('read-only Markdown handoff', () => {
  function invoke(...args: string[]) {
    return spawnSync(process.execPath, ['--import', 'tsx', 'scripts/morning-report-md.ts', ...args], { encoding: 'utf8' });
  }

  it('prints only Markdown and leaves both input files untouched', () => {
    const dir = mkdtempSync(join(tmpdir(), 'report-md-'));
    try {
      const missing = readMorningReportMarkdown(dir);
      expect(missing).toContain('summary.json not found.');
      expect(missing).toContain('events.jsonl not found.');
      const files = { 'summary.json': JSON.stringify(summary), 'events.jsonl': JSON.stringify(event) };
      for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
      const result = invoke(dir);
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
      expect(result.stdout).toBe(renderReportMarkdown(summary, log(event)));
      expect(readdirSync(dir).sort()).toEqual(Object.keys(files).sort());
      for (const [file, text] of Object.entries(files)) expect(readFileSync(join(dir, file), 'utf8')).toBe(text);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([[], ['a', 'b'], ['package.json'], ['not-a-run-dir']])('rejects invalid arguments %#', (...args) => {
    const result = invoke(...args);
    expect(result.status).not.toBe(0);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/^(Usage: morning-report-md|Run directory not found:)[^\n]*\n$/);
  });
});
