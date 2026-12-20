import { describe, expect, it } from 'vitest';
import { parseEvents, parseSummary, renderReportHtml, renderReportMarkdown } from '../src/report/index.js';

const summary = { shift_id: 'S', kind: 'night', confirmed_fixed: 2, failures: [{ summary: 'failed' }], restarts: 9 };
const revision = 'abCD'.repeat(10);
const drillNote = 'This is the separate crash drill, not a night-run crash.';
const first = {
  event_id: 'start', task_id: 'B', timestamp: '2026-12-20T08:00Z', step: 2, step_name: 'fix',
  process_change: true, omega_run_id: 'new', outcome: 'blocked', revision: '1'.repeat(40),
};
const events = [
  first,
  { event_id: 'other', task_id: 'A', step: 1, step_name: 'prepare', outcome: 'reused', revision: 'short' },
  { event_id: 'gate1', task_id: 'B', step: 6, outcome: 'retry', revision },
  { event_id: 'gate2', task_id: 'B', step: 6, outcome: 'accept' },
  { event_id: 'partial', task_id: '', process_change: 'true', timestamp: '2026-12-20T08:05Z' },
  { ...first, event_id: 'foreign', shift_id: 'other', task_id: 'excluded', omega_run_id: 'foreign-run' },
  { ...first, event_id: 'again', timestamp: '2026-12-20T08:07Z', previous_omega_run_id: 'new',
    omega_run_id: null, outcome: 'reused', revision: 'x'.repeat(40) },
  { event_id: 'last', task_id: 'B', step: 7, step_name: 'finalize', outcome: 'reused' },
  { event_id: 'end', task_id: 'B', step: null, outcome: 'finished' },
  { event_id: 'missing', step: null, outcome: 'needs_human' },
].map((event) => ({ shift_id: 'S', ...event }));

function render(entries?: unknown[], data: unknown = summary) {
  const parsed = parseSummary(JSON.stringify(data))!;
  const timeline = entries && parseEvents(entries.map((item) => JSON.stringify(item)).join('\n'));
  return { html: renderReportHtml(parsed, timeline), md: renderReportMarkdown(parsed, timeline) };
}

function section({ html, md }: ReturnType<typeof render>, title: string) {
  const id = title.toLowerCase();
  const heading = `<section aria-labelledby="${id}">\n<h2 id="${id}">${title}</h2>\n`;
  expect(html).toContain(heading);
  expect(md).toContain(`## ${title}\n\n`);
  return {
    html: html.split(heading)[1].split('\n</section>')[0],
    md: md.split(`## ${title}\n\n`)[1].split('\n\n## ')[0],
  };
}

// Compare visible text independently of list markup, character references and link destinations.
function expectEntries(title: string, expected: string[], log: unknown[] = events) {
  const { html, md } = section(render(log), title);
  expect(html).toMatch(/^<ul>\n/);
  const items = html.split('\n').slice(1, -1).map((line) =>
    line.split('<').map((part) => part.slice(part.indexOf('>') + 1)).join(''));
  expect(items).toEqual(expected);
  const bullets = md.split('[').map((part) => {
    const link = part.indexOf('](#event-');
    return link < 0 ? part : part.slice(0, link) + part.slice(part.indexOf(')', link) + 1);
  }).join('').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
  expect(bullets).toBe(expected.map((item) => `- ${item}`).join('\n'));
}

describe('morning overview', () => {
  it('places the selected-event headline below the shift and leaves the summary restart count alone', () => {
    const { html, md } = render(events);
    const headline = 'Confirmed fixed: 2 · Failures: 1 · Process restarts: 2 · Needs a human: 1';
    expect(html).toContain(`<p class="shift-id">S</p>\n<p>${headline}</p>`);
    expect(md).toContain(`Shift: S · Night run\n\n${headline}`);
    expect(html).toContain('<dt>Restarts</dt><dd>9</dd>');
    expect(md).toContain('- Restarts: 9');
    for (const report of [html, md]) {
      expect(report).not.toMatch(/foreign|task excluded|unattended/i);
      expect(report).not.toContain(drillNote);
    }
    expect(md.match(/^## (?:Results|Tasks|Recovery|Failures)$/gm)).toEqual(['## Results', '## Tasks', '## Recovery', '## Failures']);
  });

  it('counts each task once and only if its latest selected outcome needs attention in both formats', () => {
    const report = render([
      { event_id: 'offline', task_id: 'A', outcome: 'blocked' },
      { event_id: 'done', task_id: 'A', outcome: 'finished' },
      { event_id: 'wait', task_id: 'B', outcome: 'blocked' },
      { event_id: 'again', task_id: 'B', outcome: 'blocked' },
      { event_id: 'review', task_id: 'C', outcome: 'needs_human' },
      { event_id: 'foreign', task_id: 'C', outcome: 'finished', shift_id: 'other' },
    ].map((event) => ({ shift_id: 'S', ...event })));
    for (const text of Object.values(report)) {
      expect(text).toContain('Confirmed fixed: 2 · Failures: 1 · Process restarts: 0 · Needs a human: 2');
    }
  });

  it('distinguishes an empty timeline and genuine zeroes from unknowns', () => {
    const empty = render([], { confirmed_fixed: 0, failures: [] });
    for (const report of Object.values(empty)) {
      expect(report).toContain('Confirmed fixed: 0 · Failures: 0 · Process restarts: 0 · Needs a human: 0');
    }
    expect(section(empty, 'Tasks')).toEqual({ html: '<p>No tasks recorded.</p>', md: 'No tasks recorded.' });
    expect(section(empty, 'Recovery')).toEqual({ html: '<p>No process restarts recorded.</p>', md: 'No process restarts recorded.' });
    for (const unknown of [render(undefined, {}), render([{ ...first, shift_id: 'other' }], {
      shift_id: 'S', confirmed_fixed: 1.5, failures: { length: 1 },
    })]) {
      for (const report of Object.values(unknown)) {
        expect(report).toContain('Confirmed fixed: unknown · Failures: unknown · Process restarts: unknown · Needs a human: unknown');
      }
      for (const title of ['Tasks', 'Recovery']) expect(section(unknown, title)).toEqual({ html: '<p>unknown</p>', md: 'unknown' });
    }
  });

  it('keeps task order, last recorded step and outcome, latest gate, valid revision and latest reference', () => {
    expectEntries('Tasks', [
      `Task B; step 7 of 7 · finalize; Reused (already done); gate: Accepted; revision: ${revision}; now: Finished (event end)`,
      'Task A; step 1 of 7 · prepare; Reused (already done); gate: unknown; revision: unknown (event other)',
      'Task (no task ID); unknown; Needs a human; gate: unknown; revision: unknown (event missing)',
    ]);
    const tasks = section(render(events), 'Tasks');
    expect(tasks.html).toContain('<a href="#event-end">event end</a>');
    expect(tasks.md).toContain('[event end](#event-8)');
  });

  it('shows the current outcome in both formats only when an event follows the last step', () => {
    expectEntries('Tasks', [
      'Task A; step 3 of 7 · test; Failed; gate: unknown; revision: unknown; now: Needs a human (event review)',
      'Task B; step 3 of 7 · test; Failed; gate: unknown; revision: unknown (event stop)',
    ], [
      { event_id: 'fail', task_id: 'A', step: 3, step_name: 'test', outcome: 'failed' },
      { event_id: 'stop', task_id: 'B', step: 3, step_name: 'test', outcome: 'failed' },
      { event_id: 'review', task_id: 'A', step: null, outcome: 'needs_human' },
    ]);
  });

  it('counts reuse on the restart itself but not earlier reuse in either format', () => {
    expectEntries('Recovery', [
      '2026-12-20 08:00 UTC; task B; step 2 of 7 · fix; previous Omega run: unknown; new Omega run: new; last event before restart: 2026-12-20 07:55 UTC; reused after restart: 1 (event start)',
    ], [
      { event_id: 'earlier', task_id: 'B', timestamp: '2026-12-20T07:55Z', outcome: 'reused' },
      { ...first, outcome: 'reused' },
      { event_id: 'different', task_id: 'A', outcome: 'reused' },
    ]);
  });

  it('uses the preceding selected event and stops counting reuse at the next restart of that task', () => {
    expectEntries('Recovery', [
      '2026-12-20 08:00 UTC; task B; step 2 of 7 · fix; previous Omega run: unknown; new Omega run: new; last event before restart: unknown; reused after restart: 0 (event start)',
      '2026-12-20 08:07 UTC; task B; step 2 of 7 · fix; previous Omega run: new; new Omega run: unknown; last event before restart: 2026-12-20 08:05 UTC; reused after restart: 2 (event again)',
    ]);
    const recovery = section(render(events), 'Recovery');
    expect(recovery.html).toContain('<a href="#event-again">event again</a>');
    expect(recovery.md).toContain('[event again](#event-6)');
  });

  it('does not credit a task named unknown with reuse from unidentified events', () => {
    const report = render([
      { ...first, task_id: 'unknown' },
      { event_id: 'orphan', process_change: true, outcome: 'reused' },
      { event_id: 'orphan2', task_id: 17, outcome: 'reused' },
    ]);
    expect(section(report, 'Recovery').md).toContain('reused after restart: 0');
    const tasks = section(report, 'Tasks').md;
    expect(tasks.match(/^- Task unknown;/gm)).toHaveLength(1);
    expect(tasks).toContain('Task &#40;no task ID&#41;');
    for (const title of ['Timeline', 'Recovery']) {
      const { html, md } = section(report, title);
      expect(html).toContain('task (no task ID);');
      expect(md).toContain('task &#40;no task ID&#41;;');
      for (const text of [html, md]) expect(text).toContain('task unknown;');
    }
    expect(tasks).toContain('[event start](#event-1)');
    expect(tasks).toContain('[event orphan2](#event-3)');
  });

  it('distinguishes the separate drill even with missing or empty logs', () => {
    for (const log of [[{ ...first, step: null }], [], undefined]) {
      const recovery = section(render(log, { kind: 'drill' }), 'Recovery');
      expect(recovery.html.startsWith(`<p>${drillNote}</p>\n`)).toBe(true);
      expect(recovery.md.startsWith(`${drillNote}\n\n`)).toBe(true);
      if (log?.length) {
        expect(recovery.md).toContain('task B; unknown; previous Omega run: unknown');
        expect(recovery.md).toContain('reused after restart: 0');
      }
    }
  });

  it('keeps task, step and both Omega IDs inert in each format', () => {
    const attack = '<img>\n# [x](bad)';
    const report = render([{ ...first, task_id: `task${attack}`, step_name: `step${attack}`,
      previous_omega_run_id: `old${attack}`, omega_run_id: `new${attack}` }]);
    for (const title of ['Tasks', 'Recovery']) {
      const { html, md } = section(report, title);
      expect(html).not.toContain('<img>');
      expect(md).not.toMatch(/<img>|^# |\[x\]\(bad\)/m);
      for (const field of title === 'Tasks' ? ['task', 'step'] : ['task', 'step', 'old', 'new']) {
        expect(html).toContain(`${field}&lt;img&gt;`);
        expect(md).toContain(`${field}&#60;img&#62; &#35; &#91;x&#93;`);
      }
    }
  });
});

describe('Tirion active span', () => {
  it.each([
    ['2026-12-20T08:00:59+01:00', '2026-12-20T08:06:01Z', '1 h 5 min'],
    ['2026-12-20T08:00Z', '2026-12-20T08:00Z', '0 h 0 min'],
    [undefined, '2026-12-20T08:00Z', 'unknown'],
    ['2026-12-20T08:00Z', undefined, 'unknown'],
    ['2026-12-20T08:00Z', '2026-12-20T07:59Z', 'unknown'],
    ['2026-02-29T00:00Z', '2026-12-20T08:00Z', 'unknown'],
    ['2026-12-20T08:00Z', '2026-12-20T24:00Z', 'unknown'],
  ])('from %s to %s is %s', (start, end, expected) => {
    const { html, md } = render(undefined, {
      first_tirion_action: { timestamp: start }, last_tirion_action: { timestamp: end },
    });
    const label = 'Active span (first to last action)';
    expect(html).toContain(`<dt>${label}</dt><dd>${expected}</dd>`);
    expect(md).toContain(`- ${label}: ${expected}`);
  });
});
