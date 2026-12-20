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
import type { ReportSummary } from '../src/report/index.js';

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

  it('keeps 0 as "0"', () => {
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

  it('shows unknown for a missing step name', () => {
    expect(formatStep(3, null)).toBe('step 3 of 7 · unknown');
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

  it('formats hours and minutes', () => {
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

  it('formats two decimals and keeps 0 as $0.00', () => {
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
    const headings = ['Next action', 'Results', 'Failures', 'Gaps', 'Tirion activity', 'Cost'];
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
