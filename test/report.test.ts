import { describe, expect, it } from 'vitest';
import { escapeHtml, formatCount, formatStep, renderReportHtml } from '../src/report/index.js';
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

describe('renderReportHtml', () => {
  it('renders a complete document with lang and color-scheme', () => {
    const html = renderReportHtml(makeSummary());
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('name="viewport"');
    expect(html).toContain('<meta name="color-scheme" content="light dark">');
    expect(html).toContain('prefers-color-scheme: dark');
    expect(html).toContain('<title>Nightshift report shift-1</title>');
    expect(html).toContain('<main>');
    expect(html).toContain('<h1>');
    expect(html).not.toContain('<script');
  });

  it('lists all counts', () => {
    const html = renderReportHtml(makeSummary());
    expect(html).toContain('<dt>proposed</dt><dd>5</dd>');
    expect(html).toContain('<dt>verified</dt><dd>2</dd>');
    expect(html).toContain('<dt>merged</dt><dd>1</dd>');
    expect(html).toContain('<dt>confirmed_fixed</dt><dd>1</dd>');
    expect(html).toContain('<dt>attempts</dt><dd>3</dd>');
    expect(html).toContain('<dt>checks</dt><dd>4</dd>');
    expect(html).toContain('<dt>restarts</dt><dd>1</dd>');
    expect(html).toContain('<dt>interventions</dt><dd>0</dd>');
  });

  it('shows unknown, not 0, for a null count', () => {
    const html = renderReportHtml(makeSummary({ merged: null }));
    expect(html).toContain('<dt>merged</dt><dd>unknown</dd>');
    expect(html).not.toContain('<dt>merged</dt><dd>0</dd>');
  });

  it('escapes a hostile shift_id', () => {
    const html = renderReportHtml(makeSummary({ shift_id: '<script>alert(1)</script>' }));
    expect(html).not.toContain('<script>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
});
