import { describe, expect, it } from 'vitest';
import { parseEvents, parseSummary, renderReportHtml } from '../src/report/index.js';
import type { ReportSummary } from '../src/report/index.js';

function render(summary: unknown, events: unknown[] = []): string {
  const timeline = { events: events as never[], unreadable: 0 };
  return renderReportHtml(summary as ReportSummary, timeline);
}

const BAD_TEXT = /undefined|null|\[object/;

/** The page without its stylesheet, so CSS keywords do not match. */
function body(html: string): string {
  return html.replace(/<style>[\s\S]*<\/style>/, '');
}

describe('missing fields in the summary', () => {
  it('reads "unknown" for a failure without text and shows no event id without one', () => {
    const html = body(render({ failures: [{ event_id: 'e2' }, { summary: 'broke' }, { summary: 7, event_id: 5 }] }));
    expect(html).toContain('<li>unknown (event e2)</li>');
    expect(html).toContain('<li>broke</li>');
    expect(html).toContain('<li>unknown</li>');
    expect(html).not.toMatch(BAD_TEXT);
  });

  it.each([['review PR'], [42], [null], [['x']]])('reads "unknown" for next_action %j', (next) => {
    const html = body(render({ next_action: next }));
    expect(html).toContain('<h2 id="next-action">Next action</h2>\n<p>unknown</p>');
    expect(html).not.toMatch(BAD_TEXT);
  });

  it('shows only the text when next_action has no event id', () => {
    const html = body(render({ next_action: { text: 'Review PR 13' } }));
    expect(html).toContain('<p>Review PR 13</p>');
    expect(html).not.toMatch(BAD_TEXT);
  });

  it('reads "unknown" for a next_action without text', () => {
    const html = body(render({ next_action: { event_id: 'e1' } }));
    expect(html).toContain('<p>unknown (event e1)</p>');
  });

  it('handles gaps without an event id', () => {
    const html = body(render({ gaps: [{ from: '2026-01-01T00:00:00Z' }, 'x'] }));
    expect(html).toContain('<li>2026-01-01 00:00 UTC to unknown</li>');
    expect(html).not.toMatch(BAD_TEXT);
  });

  it.each([['text'], [7], [{}]])('handles the Tirion action %j', (action) => {
    const html = body(render({ first_tirion_action: action, last_tirion_action: action }));
    expect(html).toContain('<dt>First action</dt><dd>unknown</dd>');
    expect(html).toContain('<dt>Last action</dt><dd>unknown</dd>');
    expect(html).not.toMatch(BAD_TEXT);
  });
});

describe('timeline anchors', () => {
  const ids = (html: string) => [...html.matchAll(/<li id="([^"]+)"/g)].map((m) => m[1]);

  it('gives sanitized colliding event ids different anchors', () => {
    const html = render({ failures: [{ summary: 'a', event_id: 'run/1' }, { summary: 'b', event_id: 'run_1' }] }, [
      { event_id: 'run/1' },
      { event_id: 'run_1' },
    ]);
    const [first, second] = ids(html);
    expect(first).not.toBe(second);
    expect(html).toContain(`<li>a (<a href="#${first}">event run/1</a>)</li>`);
    expect(html).toContain(`<li>b (<a href="#${second}">event run_1</a>)</li>`);
  });

  it('keeps every id unique for duplicate event ids and links to the first one', () => {
    const html = render({ failures: [{ summary: 'a', event_id: 'dup' }] }, [
      { event_id: 'dup' },
      { event_id: 'dup' },
      { event_id: 'dup-1' },
      { event_id: 'dup-1' },
    ]);
    const all = ids(html);
    expect(all).toHaveLength(4);
    expect(new Set(all).size).toBe(4);
    expect(all[0]).toBe('event-dup');
    expect(html).toContain('<a href="#event-dup">event dup</a>');
  });

  it('does not link an event that is not on the page', () => {
    const html = render({ failures: [{ summary: 'a', event_id: 'gone' }] }, [{ event_id: 'other' }]);
    expect(html).toContain('<li>a (event gone)</li>');
  });
});

describe('byte-order mark', () => {
  it('is stripped by parseSummary', () => {
    expect(parseSummary('\uFEFF{"shift_id":"s1"}')).toEqual({ shift_id: 's1' });
  });

  it('is stripped by parseEvents, so the first line is not unreadable', () => {
    expect(parseEvents('\uFEFF{"event_id":"e1"}\n{"event_id":"e2"}\n')).toEqual({
      events: [{ event_id: 'e1' }, { event_id: 'e2' }],
      unreadable: 0,
    });
  });

  it('strips only one mark', () => {
    expect(parseSummary('\uFEFF\uFEFF{}')).toBeNull();
  });
});
