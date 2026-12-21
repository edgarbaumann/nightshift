import { describe, expect, it } from 'vitest';
import {
  escapeHtml,
  formatCount,
  formatDuration,
  formatStep,
  formatTimestamp,
  formatUsd,
  renderReportHtml,
} from '../src/report/index.js';
import { parseSummary } from '../src/report/index.js';
import type { ReportEvent, ReportSummary } from '../src/report/index.js';

function makeEvent(overrides: Partial<ReportEvent> = {}): ReportEvent {
  return {
    event_id: 'e1',
    timestamp: '2026-01-01T00:00:00Z',
    elapsed_ms: 0,
    shift_id: 'shift-1',
    run_id: 'run-1',
    task_id: 'task-1',
    omega_run_id: 'omega-1',
    previous_omega_run_id: null,
    process_change: false,
    stage: 'fixer',
    step: 2,
    step_name: 'fix',
    outcome: 'finished',
    attempt: 'a1',
    checkpoint: null,
    revision: null,
    evidence: null,
    ...overrides,
  };
}

function renderWith(events: ReportEvent[], unreadable = 0, summary = makeSummary()): string {
  return renderReportHtml(summary, { events, unreadable });
}

function makeSummary(overrides: Partial<ReportSummary> = {}): ReportSummary {
  return {
    shift_id: 'shift-1',
    kind: 'night',
    started_at: '2026-01-01T00:00:00Z',
    ended_at: null,
    duration_ms: null,
    interventions: 0,
    gaps: [],
    first_tirion_action: { timestamp: '2026-01-01T00:00:01Z', event_id: 'e1' },
    last_tirion_action: { timestamp: '2026-01-01T00:00:02Z', event_id: 'e2' },
    attempts: 3,
    checks: 4,
    restarts: 1,
    proposed: 5,
    verified: 2,
    merged: 1,
    confirmed_fixed: 1,
    failures: [],
    cost_usd: { spent: 0.15, reserved_open: 1, budget: 20 },
    next_action: { text: 'none', event_id: 'e2' },
    ...overrides,
  };
}

describe('formatCount', () => {
  it('shows unknown for null and undefined', () => {
    expect(formatCount(null)).toBe('unknown');
    expect(formatCount(undefined)).toBe('unknown');
  });

  it.each([-1, 0.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, true, false, '12'])('rejects %s as a count', (value) => {
    expect(formatCount(value as number)).toBe('unknown');
  });

  it('keeps 0 as "0"', () => {
    expect(formatCount(Number.MAX_SAFE_INTEGER)).toBe('9007199254740991');
    expect(formatCount(0)).toBe('0');
    expect(formatCount(12)).toBe('12');
  });
});

describe('formatStep', () => {
  it('returns null outside the seven steps', () => {
    expect(formatStep(null, 'fix')).toBeNull();
    expect(formatStep(null, null)).toBeNull();
  });

  it('formats steps 1 to 7', () => {
    expect(formatStep(1, 'prepare')).toBe('step 1 of 7 · prepare');
    expect(formatStep(7, 'finalize')).toBe('step 7 of 7 · finalize');
  });

  it.each([null, '', 42, false])('shows unknown for step name %j', (name) => {
    expect(formatStep(3, name)).toBe('step 3 of 7 · unknown');
  });

  it('shows unknown for invalid step numbers', () => {
    expect(formatStep(0, 'fix')).toBe('unknown');
    expect(formatStep(8, 'fix')).toBe('unknown');
    expect(formatStep(2.5, 'fix')).toBe('unknown');
    expect(formatStep(Number.NaN, 'fix')).toBe('unknown');
  });
});

describe('escapeHtml', () => {
  it('escapes & < > " and \'', () => {
    expect(escapeHtml(`&<>"'`)).toBe('&amp;&lt;&gt;&quot;&#39;');
  });

  it('leaves plain text unchanged', () => {
    expect(escapeHtml('plain text')).toBe('plain text');
  });
});

describe('formatDuration', () => {
  it('shows unknown for missing, negative and non-finite values', () => {
    for (const value of [null, undefined, -1, Number.NaN, Infinity]) {
      expect(formatDuration(value)).toBe('unknown');
    }
  });

  it.each([1.5, Number.MAX_SAFE_INTEGER + 1, 1e300])('rejects invalid milliseconds: %s', (ms) => {
    expect(formatDuration(ms)).toBe('unknown');
  });

  it('formats hours and minutes', () => {
    expect(formatDuration(Number.MAX_SAFE_INTEGER)).toBe('2501999792 h 59 min');
    expect(formatDuration(22_320_000)).toBe('6 h 12 min');
    expect(formatDuration(59_000)).toBe('0 h 0 min');
    expect(formatDuration(0)).toBe('0 h 0 min');
  });
});

describe('formatUsd', () => {
  it('shows unknown for missing and non-finite values', () => {
    for (const value of [null, undefined, Number.NaN, Infinity]) {
      expect(formatUsd(value)).toBe('unknown');
    }
  });

  it('rejects negative costs before rounding', () => {
    expect(formatUsd(-0.001)).toBe('unknown');
  });

  it.each([Number.MAX_SAFE_INTEGER + 1, 1e21])('rejects excessive costs: %s', (amount) => {
    expect(formatUsd(amount)).toBe('unknown');
  });

  it('formats two decimals and keeps 0 as $0.00', () => {
    expect(formatUsd(Number.MAX_SAFE_INTEGER)).toBe('$9007199254740991.00');
    expect(formatUsd(0.15)).toBe('$0.15');
    expect(formatUsd(0)).toBe('$0.00');
    expect(formatUsd(12)).toBe('$12.00');
  });
});

describe('formatTimestamp', () => {
  it('shows unknown for missing and unparsable values', () => {
    expect(formatTimestamp(null)).toBe('unknown');
    expect(formatTimestamp(undefined)).toBe('unknown');
    expect(formatTimestamp('not a date')).toBe('unknown');
  });

  it('shows unknown for offset-less, non-ISO and invalid values', () => {
    for (const value of ['2026-12-21T22:00:00', '2026', 'Dec 21 2026', '2026-12-21', '2026-13-01T00:00:00Z']) {
      expect(formatTimestamp(value)).toBe('unknown');
    }
    expect(formatTimestamp(42 as unknown as string)).toBe('unknown');
  });

  it.each([
    '2026-02-31T12:00:00Z',
    '2026-02-29T00:15:00+02:00',
    '1900-02-29T12:00Z',
    '2026-04-31T01:00:00.500-03:00',
    '2026-01-01T25:00Z',
    '2026-12-20T24:00Z',
    '2026-12-20T24:00:00.000+01:00',
    '2026-12-20T24:30Z',
    '2026-12-20T23:59:60Z',
  ])('rejects invalid input before UTC conversion: %s', (value) => {
    expect(formatTimestamp(value)).toBe('unknown');
  });

  it.each(['0000-01-01T00:00+01:00', '1970-01-01T00:00+00:01', '9999-12-31T23:59-01:00'])(
    'rejects dates outside 1970–9999 after UTC conversion: %s', (iso) => {
      expect(formatTimestamp(iso)).toBe('unknown');
    },
  );

  it('accepts both ends of the UTC year range', () => {
    expect(formatTimestamp('1969-12-31T23:00-01:00')).toBe('1970-01-01 00:00 UTC');
    expect(formatTimestamp('9999-12-31T23:59Z')).toBe('9999-12-31 23:59 UTC');
  });

  it('validates leap days in the input calendar rather than the resulting UTC date', () => {
    expect(formatTimestamp('2000-02-29T00:15:30.123+02:00')).toBe('2000-02-28 22:15 UTC');
    expect(formatTimestamp('2024-02-29T23:59-01:00')).toBe('2024-03-01 00:59 UTC');
  });

  it('accepts optional seconds and fractions and converts offsets to UTC', () => {
    expect(formatTimestamp('2026-12-21T22:00Z')).toBe('2026-12-21 22:00 UTC');
    expect(formatTimestamp('2026-12-21T22:00:30.5+01:00')).toBe('2026-12-21 21:00 UTC');
    expect(formatTimestamp('2026-12-21T22:00:00-05:30')).toBe('2026-12-22 03:30 UTC');
  });

  it('formats the same instant in UTC', () => {
    expect(formatTimestamp('2026-01-01T00:00:00Z')).toBe('2026-01-01 00:00 UTC');
    expect(formatTimestamp('2026-03-04T23:59:59.999Z')).toBe('2026-03-04 23:59 UTC');
    expect(formatTimestamp('2026-01-01T01:30:00+02:00')).toBe('2025-12-31 23:30 UTC');
  });
});

describe('renderReportHtml', () => {
  it('renders a complete document with lang and color-scheme', () => {
    const html = renderReportHtml(makeSummary());
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('name="viewport"');
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain('prefers-color-scheme: dark');
    expect(html).toContain(':focus-visible');
    expect(html).toContain('overflow-wrap: anywhere');
    expect(html).toContain('<title>Nightshift report shift-1</title>');
    expect(html).toContain('<main>');
    expect(html).toContain('<h1 id="report-title">Nightshift morning report</h1>');
    expect(html).not.toMatch(/<script|<img|<link|https?:\/\//);
  });

  it('has every section heading, labelled and in order', () => {
    const html = renderReportHtml(makeSummary());
    const headings = ['Next action', 'Results', 'Tasks', 'Recovery', 'Failures', 'Gaps', 'Tirion activity', 'Timeline', 'Cost'];
    let last = html.indexOf('Nightshift morning report');
    for (const [index, title] of headings.entries()) {
      const id = title.toLowerCase().replace(' ', '-');
      expect(html).toContain(`<section aria-labelledby="${id}">`);
      expect(html).toContain(`<h2 id="${id}">${title}</h2>`);
      const position = html.indexOf(`<h2 id="${id}">`);
      expect(position, `heading ${index}`).toBeGreaterThan(last);
      last = position;
    }
    expect(html).toContain('<section aria-labelledby="report-title">');
  });

  it('shows shift id, kind badge and times in the header', () => {
    const html = renderReportHtml(
      makeSummary({ ended_at: '2026-01-01T06:12:00Z', duration_ms: 22_320_000 }),
    );
    expect(html).toContain('<p class="shift-id">shift-1</p>');
    expect(html).toContain('<p class="badge">Night run</p>');
    expect(html).toContain('<dt>Started</dt><dd>2026-01-01 00:00 UTC</dd>');
    expect(html).toContain('<dt>Ended</dt><dd>2026-01-01 06:12 UTC</dd>');
    expect(html).toContain('<dt>Duration</dt><dd>6 h 12 min</dd>');
  });

  it('shows unknown for a missing end and duration', () => {
    const html = renderReportHtml(makeSummary());
    expect(html).toContain('<dt>Ended</dt><dd>unknown</dd>');
    expect(html).toContain('<dt>Duration</dt><dd>unknown</dd>');
  });

  it('labels a drill as a test, not a night-run crash', () => {
    const html = renderReportHtml(makeSummary({ kind: 'drill' }));
    expect(html).toContain('<p class="badge">Crash drill (test, not a night-run crash)</p>');
    expect(html).not.toContain('>Night run<');
  });

  it('shows "Kind unknown" for an unexpected, inherited or missing kind', () => {
    for (const kind of ['weekend', 'toString', '__proto__', undefined, null]) {
      const html = renderReportHtml(makeSummary({ kind: kind as unknown as ReportSummary['kind'] }));
      expect(html).toContain('<p class="badge">Kind unknown</p>');
      expect(html).not.toContain('undefined');
    }
  });

  it('shows the next action with its evidence', () => {
    const html = renderReportHtml(makeSummary({ next_action: { text: 'Review PR', event_id: 'e9' } }));
    expect(html).toContain('<p>Review PR (event e9)</p>');
    expect(html).not.toContain('<a href="#');
  });

  it('gives the kind badge and the label column of both Results lists room', () => {
    const html = renderReportHtml(makeSummary());
    expect(html).toContain('.badge { display: inline-block; margin: 0 0 1.25rem;');
    expect(html).toContain('grid-template-columns: 10rem 1fr;');
    expect(html).not.toContain('max-content');
  });

  it('shows unknown for a null next action', () => {
    const html = renderReportHtml(makeSummary({ next_action: null }));
    expect(html).toMatch(/<h2 id="next-action">Next action<\/h2>\n<p>unknown<\/p>/);
  });

  it('lists all results with readable labels and the success hint', () => {
    const html = renderReportHtml(makeSummary());
    expect(html).toContain('<dt>Proposed</dt><dd>5</dd>');
    expect(html).toContain('<dt>Verified</dt><dd>2</dd>');
    expect(html).toContain('<dt>Merged</dt><dd>1</dd>');
    expect(html).toContain('<dt>Confirmed fixed</dt><dd>1</dd>');
    expect(html).toContain('<dt>Attempts</dt><dd>3</dd>');
    expect(html).toContain('<dt>Checks</dt><dd>4</dd>');
    expect(html).toContain('<dt>Restarts</dt><dd>1</dd>');
    expect(html).toContain('<dt>Interventions</dt><dd>0</dd>');
    expect(html).toContain('Only “Confirmed fixed” counts as a maintenance success.');
  });

  it('shows unknown, not 0, for a null count', () => {
    const html = renderReportHtml(makeSummary({ merged: null }));
    expect(html).toContain('<dt>Merged</dt><dd>unknown</dd>');
    expect(html).not.toContain('<dt>Merged</dt><dd>0</dd>');
  });

  it('says so when there are no failures and no gaps', () => {
    const html = renderReportHtml(makeSummary());
    expect(html).toContain('<p>No failures recorded.</p>');
    expect(html).toContain('<p>No gaps recorded.</p>');
  });

  it('shows unknown, not "none recorded", for null or missing failures and gaps', () => {
    const missing = { failures: undefined, gaps: undefined } as unknown as Partial<ReportSummary>;
    for (const overrides of [{ failures: null, gaps: null }, missing]) {
      const html = renderReportHtml(makeSummary(overrides));
      expect(html).toMatch(/<h2 id="failures">Failures<\/h2>\n<p>unknown<\/p>/);
      expect(html).toMatch(/<h2 id="gaps">Gaps<\/h2>\n<p>unknown<\/p>/);
      expect(html).not.toContain('recorded.');
    }
  });

  it('lists failures and gaps with evidence', () => {
    const html = renderReportHtml(
      makeSummary({
        failures: [{ event_id: 'e5', summary: 'Tests failed' }],
        gaps: [{ from: '2026-01-01T01:00:00Z', to: '2026-01-01T02:30:00Z', event_id: 'e6' }],
      }),
    );
    expect(html).toContain('<li>Tests failed (event e5)</li>');
    expect(html).toContain('<li>2026-01-01 01:00 UTC to 2026-01-01 02:30 UTC (event e6)</li>');
    expect(html).not.toContain('No failures recorded.');
    expect(html).not.toContain('No gaps recorded.');
  });

  it('shows Tirion actions with timestamp and event id', () => {
    const html = renderReportHtml(makeSummary());
    expect(html).toContain('<dt>First action</dt><dd>2026-01-01 00:00 UTC (event e1)</dd>');
    expect(html).toContain('<dt>Last action</dt><dd>2026-01-01 00:00 UTC (event e2)</dd>');
  });

  it('shows unknown for null Tirion actions', () => {
    const html = renderReportHtml(
      makeSummary({ first_tirion_action: null, last_tirion_action: null }),
    );
    expect(html).toContain('<dt>First action</dt><dd>unknown</dd>');
    expect(html).toContain('<dt>Last action</dt><dd>unknown</dd>');
  });

  it('shows the cost with two decimals', () => {
    const html = renderReportHtml(makeSummary());
    expect(html).toContain('<dt>Spent</dt><dd>$0.15</dd>');
    expect(html).toContain('<dt>Reserved open</dt><dd>$1.00</dd>');
    expect(html).toContain('<dt>Budget</dt><dd>$20.00</dd>');
  });

  it('shows unknown for a null cost_usd and for null cost values', () => {
    const none = renderReportHtml(makeSummary({ cost_usd: null }));
    for (const label of ['Spent', 'Reserved open', 'Budget']) {
      expect(none).toContain(`<dt>${label}</dt><dd>unknown</dd>`);
    }
    const partial = renderReportHtml(
      makeSummary({ cost_usd: { spent: null, reserved_open: 0, budget: null } }),
    );
    expect(partial).toContain('<dt>Spent</dt><dd>unknown</dd>');
    expect(partial).toContain('<dt>Reserved open</dt><dd>$0.00</dd>');
  });

  it('escapes a hostile shift_id', () => {
    const html = renderReportHtml(makeSummary({ shift_id: '<script>alert(1)</script>' }));
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });

  it('renders a summary without shift_id and shows it as unknown', () => {
    const parsed = parseSummary('{"kind":"night"}');
    expect(parsed).not.toBeNull();
    const html = renderReportHtml(parsed as ReportSummary);
    expect(html).toContain('<p class="shift-id">unknown</p>');
    expect(html).toContain('<title>Nightshift report unknown</title>');
    for (const shiftId of [null, 42, '']) {
      const odd = renderReportHtml(makeSummary({ shift_id: shiftId as unknown as string }));
      expect(odd).toContain('<p class="shift-id">unknown</p>');
      expect(odd).toContain('<title>Nightshift report unknown</title>');
    }
  });

  it('turns non-object failure and gap entries into "unknown" items next to valid ones', () => {
    const html = renderReportHtml(
      makeSummary({
        failures: [null, { event_id: 'e5', summary: 'Tests failed' }, 'x'] as unknown as ReportSummary['failures'],
        gaps: [42, { from: '2026-01-01T01:00:00Z', to: '2026-01-01T02:30:00Z', event_id: 'e6' }] as unknown as ReportSummary['gaps'],
      }),
    );
    expect(html).toContain('<li>unknown</li>\n<li>Tests failed (event e5)</li>\n<li>unknown</li>');
    expect(html).toContain('<li>unknown</li>\n<li>2026-01-01 01:00 UTC to 2026-01-01 02:30 UTC (event e6)</li>');
    expect(html).not.toContain('recorded.');
  });

  it('shows invalid counts, costs and dates as unknown instead of echoing or normalizing them', () => {
    const summary = parseSummary(JSON.stringify({
      merged: '<b>', restarts: false, checks: '0', started_at: '2026-02-31T12:00:00Z', cost_usd: { spent: -1 },
    }));
    const html = renderReportHtml(summary as ReportSummary);
    for (const label of ['Merged', 'Restarts', 'Checks', 'Started', 'Spent']) {
      expect(html).toContain(`<dt>${label}</dt><dd>unknown</dd>`);
    }
    expect(html).not.toContain('<b>');
  });

  it('escapes hostile text in next_action, failures and event ids', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const html = renderReportHtml(
      makeSummary({
        next_action: { text: evil, event_id: evil },
        failures: [{ event_id: evil, summary: evil }],
        gaps: [{ from: '2026-01-01T00:00:00Z', to: '2026-01-01T01:00:00Z', event_id: evil }],
        first_tirion_action: { timestamp: '2026-01-01T00:00:00Z', event_id: evil },
      }),
    );
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; (event &lt;img src=x onerror=alert(1)&gt;)');
  });
});

describe('timeline', () => {
  const timelineSection = (html: string): string =>
    html.slice(html.indexOf('<section aria-labelledby="timeline">'), html.indexOf('<section aria-labelledby="cost">'));

  it('sits between Tirion activity and Cost', () => {
    const html = renderWith([makeEvent()]);
    const positions = ['tirion-activity', 'timeline', 'cost'].map((id) => html.indexOf(`<h2 id="${id}">`));
    expect(positions[0]).toBeGreaterThan(-1);
    expect(positions[1]).toBeGreaterThan(positions[0]);
    expect(positions[2]).toBeGreaterThan(positions[1]);
  });

  it('shows unknown without the events argument or with a broken one', () => {
    const pattern = /<h2 id="timeline">Timeline<\/h2>\n<p>unknown<\/p>/;
    expect(renderReportHtml(makeSummary())).toMatch(pattern);
    const broken = { events: undefined, unreadable: 2 } as unknown as { events: ReportEvent[]; unreadable: number };
    expect(renderReportHtml(makeSummary(), broken)).toMatch(pattern);
    expect(renderReportHtml(makeSummary(), broken)).not.toContain('could not be read');
  });

  it('says so when there are no events', () => {
    const section = timelineSection(renderWith([]));
    expect(section).toContain('<p>No events recorded.</p>');
    expect(section).not.toContain('<ol>');
    expect(section).not.toContain('could not be read');
  });

  it('shows the count of unreadable lines above the list', () => {
    const section = timelineSection(renderWith([makeEvent()], 3));
    expect(section).toContain('<p>3 event lines could not be read.</p>');
    expect(section.indexOf('could not be read')).toBeLessThan(section.indexOf('<ol>'));
  });

  it('uses the singular for exactly one unreadable line', () => {
    const section = timelineSection(renderWith([], 1));
    expect(section).toContain('<p>1 event line could not be read.</p>');
    expect(section).not.toContain('1 event lines');
  });

  it('lists one item per event, in order, with time, task, step, outcome and attempt', () => {
    const section = timelineSection(
      renderWith([makeEvent({ event_id: 'b' }), makeEvent({ event_id: 'a', outcome: 'failed', attempt: 'a2' })]),
    );
    expect(section.match(/<li /g)).toHaveLength(2);
    expect(section.indexOf('id="event-b"')).toBeLessThan(section.indexOf('id="event-a"'));
    expect(section).toContain(
      '<li id="event-b" value="1">ID: b; <strong>Finished</strong>; 2026-01-01 00:00 UTC; task task-1; step 2 of 7 · fix; attempt a1</li>',
    );
    expect(section).toContain('<strong>Failed</strong>');
    expect(section).toContain('attempt a2');
  });

  it('leaves the step out for events outside the steps', () => {
    const section = timelineSection(renderWith([makeEvent({ step: null, step_name: null })]));
    expect(section).not.toContain('step ');
    expect(section).toContain('task task-1; attempt a1');
  });

  it('shows unknown for missing or odd values, never 0 or undefined', () => {
    const odd = makeEvent({
      timestamp: 'yesterday',
      task_id: undefined as unknown as string,
      step: 99 as unknown as null,
      attempt: '' as unknown as 'a1',
    });
    const section = timelineSection(renderWith([odd]));
    expect(section).toContain('; unknown; task (no task ID); unknown; attempt unknown</li>');
    expect(section).not.toContain('undefined');
  });

  it('labels every outcome as readable text', () => {
    const labels: Record<string, string> = {
      started: 'Started',
      finished: 'Finished',
      reused: 'Reused (already done)',
      blocked: 'Blocked',
      failed: 'Failed',
      accept: 'Accepted',
      retry: 'Retry',
      reject: 'Rejected',
      needs_human: 'Needs a human',
      unknown: 'Unknown',
    };
    for (const [outcome, label] of Object.entries(labels)) {
      const section = timelineSection(renderWith([makeEvent({ outcome: outcome as ReportEvent['outcome'] })]));
      expect(section, outcome).toContain(`<strong>${label}</strong>`);
    }
  });

  it('labels other outcomes, inherited keys and missing outcomes as "Unknown outcome"', () => {
    for (const outcome of ['exploded', 'toString', '__proto__', undefined, null, 7]) {
      const event = makeEvent({ outcome: outcome as unknown as ReportEvent['outcome'] });
      expect(timelineSection(renderWith([event])), String(outcome)).toContain('<strong>Unknown outcome</strong>');
    }
  });

  it('shows a process restart and the previous Omega run', () => {
    const section = timelineSection(
      renderWith([
        makeEvent({ event_id: 'r1', process_change: true, previous_omega_run_id: 'omega-0' }),
        makeEvent({ event_id: 'r2', process_change: true, previous_omega_run_id: null }),
        makeEvent({ event_id: 'r3', process_change: false, previous_omega_run_id: 'omega-0' }),
      ]),
    );
    const items = section.split('\n').filter((line) => line.startsWith('<li'));
    expect(items[0]).toContain('Process restart · ID: r1;');
    expect(items[0]).toContain('; previous Omega run omega-0');
    expect(items[0]).not.toContain('Process restarted');
    expect(items[1]).toContain('Process restart · ID: r2;');
    expect(items[1]).not.toContain('Process restarted');
    expect(items[1]).not.toContain('previous Omega run');
    expect(items[2]).not.toContain('Process restarted');
    expect(items[2]).not.toContain('previous Omega run');
  });

  it('prints the escaped ID first and a valid commit after evidence', () => {
    const revision = 'Ab09'.repeat(10);
    const section = timelineSection(renderWith([
      makeEvent({ event_id: '<a&b>', revision, evidence: 'diff.patch' }),
      makeEvent({ event_id: undefined, revision: 'g'.repeat(40) }),
      makeEvent({ event_id: '', revision: revision.slice(1) }),
    ]));
    expect(section).toContain('id="event-_a_b_" value="1">ID: &lt;a&amp;b&gt;; <strong>Finished</strong>');
    expect(section).toContain(`<code>diff.patch</code>; commit <code>${revision}</code></li>`);
    expect(section.match(/commit /g)).toHaveLength(1);
    expect(section.match(/ID: unknown;/g)).toHaveLength(2);
  });

  it('makes event ids safe for the id attribute', () => {
    const hostile = ['a b"<x>&', 'ok-1_2.3', 'ä/#?'];
    const section = timelineSection(renderWith(hostile.map((event_id) => makeEvent({ event_id }))));
    expect(section).toContain('id="event-a_b__x__"');
    expect(section).toContain('id="event-ok-1_2.3"');
    expect(section).toContain('id="event-____"');
    for (const [, id] of section.matchAll(/id="([^"]*)"/g)) {
      expect(id).toMatch(/^[A-Za-z0-9_.-]+$/);
    }
    expect(section).not.toContain('<x>');
  });

  it('links evidence only for http and https URLs', () => {
    const link = timelineSection(renderWith([makeEvent({ evidence: 'https://example.com/a?x=1&y="2"' })]));
    expect(link).toContain('<a href="https://example.com/a?x=1&amp;y=%222%22" rel="noopener noreferrer">evidence</a>');
    expect(timelineSection(renderWith([makeEvent({ evidence: 'http://example.com/d' })]))).toContain(
      '<a href="http://example.com/d"',
    );
  });

  it('shows other evidence as code text, never as a link', () => {
    const items = [
      'runs/shift-1/diff.patch',
      'javascript:alert(1)',
      'data:text/html,<b>x</b>',
      'ftp://example.com/file',
      '<script>alert(1)</script>',
    ];
    for (const evidence of items) {
      const section = timelineSection(renderWith([makeEvent({ evidence })]));
      expect(section, evidence).toContain(`<code>${evidence.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</code>`);
      expect(section, evidence).not.toContain('<a ');
      expect(section, evidence).not.toContain('<script>');
    }
  });

  it('shows nothing for null, empty or missing evidence', () => {
    for (const evidence of [null, '', undefined, 5]) {
      const section = timelineSection(renderWith([makeEvent({ evidence: evidence as unknown as string })]));
      expect(section).not.toContain('<a ');
      expect(section).not.toContain('<code>');
      expect(section).not.toContain('evidence');
    }
  });

  it('escapes hostile text from events', () => {
    const evil = '<img src=x onerror=alert(1)>';
    const section = timelineSection(
      renderWith([
        makeEvent({
          event_id: evil,
          task_id: evil,
          step_name: evil,
          attempt: evil as unknown as 'a1',
          process_change: true,
          previous_omega_run_id: evil,
        }),
      ]),
    );
    expect(section).not.toContain('<img');
    expect(section).toContain('task &lt;img src=x onerror=alert(1)&gt;;');
  });
});

describe('shift evidence', () => {
  const night = makeSummary({
    shift_id: 'EXAMPLE-night',
    restarts: 0,
    next_action: { text: 'Review', event_id: 'check' },
  });
  const check = makeEvent({
    shift_id: night.shift_id, event_id: 'check', task_id: 'EXAMPLE-night-task', step: 3, step_name: 'test',
  });
  const drill = makeEvent({
    ...check, shift_id: 'EXAMPLE-drill', task_id: 'EXAMPLE-drill-task', process_change: true, evidence: 'drill.patch',
  });

  it('filters a drill before assigning the shared anchor and keeps the remaining order', () => {
    const last = makeEvent({ ...check, event_id: 'last', task_id: 'last-task' });
    const html = renderWith([drill, check, last], 2, night);
    expect(html).not.toMatch(/EXAMPLE-drill|drill\.patch|Process restarted/);
    expect(html).toContain('<dt>Restarts</dt><dd>0</dd>');
    expect(html).toContain('<p>Review (<a href="#event-check">event check</a>)</p>');
    expect(html).toMatch(/<li id="event-check" value="1">[^\n]*EXAMPLE-night-task.*<\/li>\n<li id="event-last" value="2">/);
    expect(html).toContain('Report input');
    expect(html).toContain('Excluded 1 event');
    expect(html).toContain('2 event lines could not be read.');
  });

  it('treats padded IDs as one shift and keeps older unidentified entries', () => {
    const legacy = makeEvent({ ...check, shift_id: ' ', task_id: 'unidentified' });
    const padded = makeEvent({ ...check, shift_id: ` ${night.shift_id}`, task_id: 'padded' });
    const html = renderWith([legacy, padded, check], 0, night);
    expect(html).not.toContain('Excluded');
    expect(html).toContain('href="#event-check"');
    expect(html).toMatch(/<li id="event-check" value="1">[^\n]*unidentified/);
    expect(html).toMatch(/<li id="event-check-1" value="2">[^\n]*padded/);
    expect(html).toMatch(/<li id="event-check-2" value="3">[^\n]*EXAMPLE-night-task/);
  });

  it('does not use legacy evidence when all identified events conflict', () => {
    const html = renderWith([drill, makeEvent({ ...check, shift_id: '' })], 1, night);
    expect(html).toContain('<p>Review (event check)</p>');
    expect(html).toContain('<h2 id="timeline">Timeline</h2>\n<p>1 event line could not be read.</p>\n<p>unknown</p>');
    expect(html).not.toMatch(/No events recorded|<ol>|drill\.patch/);
  });

  it('does not pick a shift when the summary id is blank', () => {
    const html = renderWith([check, drill], 0, makeSummary({ shift_id: '  ' }));
    expect(html).toContain('multiple shifts');
    expect(html).toContain('<h2 id="timeline">Timeline</h2>\n<p>unknown</p>');
    expect(html).not.toMatch(/EXAMPLE-|No events recorded|Process restarted/);
  });

  it('keeps single-source partial logs, genuine restarts and the drill label', () => {
    const restart = makeEvent({ ...check, process_change: true, previous_omega_run_id: 'old', omega_run_id: 'new' });
    const legacy = makeEvent({ ...check, shift_id: '', event_id: 'partial' });
    for (const summary of [night, makeSummary({ shift_id: '' })]) {
      const html = renderWith([restart, legacy], 0, summary);
      expect(html).toContain('Process restart · ID: check;');
      expect(html).toContain('; previous Omega run old');
      expect(html).not.toContain('Process restarted');
      expect(html).toContain('id="event-partial"');
      expect(html).not.toContain('Report input');
    }
    const html = renderWith([drill], 0, makeSummary({ kind: 'drill', shift_id: drill.shift_id }));
    expect(html).toContain('Crash drill (test, not a night-run crash)');
    expect(html).toContain('EXAMPLE-drill-task');
    expect(html).not.toContain('Report input');
  });
});

describe('event links in other sections', () => {
  const summary = makeSummary({
    next_action: { text: 'Review', event_id: 'n 1' },
    failures: [{ event_id: 'f1', summary: 'Broke' }],
    gaps: [{ from: '2026-01-01T01:00:00Z', to: '2026-01-01T02:00:00Z', event_id: 'g1' }],
    first_tirion_action: { timestamp: '2026-01-01T00:00:01Z', event_id: 'e1' },
    last_tirion_action: { timestamp: '2026-01-01T00:00:02Z', event_id: 'e2' },
  });

  it('links every known event id to its timeline item', () => {
    const ids = ['n 1', 'f1', 'g1', 'e1', 'e2'];
    const html = renderReportHtml(summary, { events: ids.map((event_id) => makeEvent({ event_id })), unreadable: 0 });
    expect(html).toContain('<p>Review (<a href="#event-n_1">event n 1</a>)</p>');
    expect(html).toContain('<li>Broke (<a href="#event-f1">event f1</a>)</li>');
    expect(html).toContain('(<a href="#event-g1">event g1</a>)</li>');
    expect(html).toContain('<dd>2026-01-01 00:00 UTC (<a href="#event-e1">event e1</a>)</dd>');
    expect(html).toContain('<dd>2026-01-01 00:00 UTC (<a href="#event-e2">event e2</a>)</dd>');
    for (const id of ['event-n_1', 'event-f1', 'event-g1', 'event-e1', 'event-e2']) {
      expect(html).toContain(`id="${id}"`);
    }
  });

  it('keeps plain text for ids that are not in the events', () => {
    const html = renderReportHtml(summary, { events: [makeEvent({ event_id: 'other' })], unreadable: 0 });
    expect(html).toContain('<li>Broke (event f1)</li>');
    expect(html).toContain('<p>Review (event n 1)</p>');
    expect(html).not.toContain('href="#event-f1"');
  });

  it('keeps plain text without events, with no events and with a broken events list', () => {
    expect(renderReportHtml(summary)).toContain('<li>Broke (event f1)</li>');
    expect(renderWith([], 0, summary)).toContain('<li>Broke (event f1)</li>');
    const broken = { events: null, unreadable: 0 } as unknown as { events: ReportEvent[]; unreadable: number };
    expect(renderReportHtml(summary, broken)).toContain('<li>Broke (event f1)</li>');
    expect(renderReportHtml(summary, broken)).not.toContain('<a href="#');
  });

  it('escapes event ids inside link attributes and text', () => {
    const evil = '"><script>alert(1)</script>';
    const html = renderReportHtml(makeSummary({ failures: [{ event_id: evil, summary: 's' }] }), {
      events: [makeEvent({ event_id: evil })],
      unreadable: 0,
    });
    expect(html).not.toContain('<script>');
    expect(html).toContain('<a href="#event-___script_alert_1___script_">event &quot;&gt;&lt;script&gt;');
  });
});
