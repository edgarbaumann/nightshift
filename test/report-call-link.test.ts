import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  readMorningReportMarkdown, renderReportHtml, renderReportMarkdown, writeMorningReport,
} from '../src/report/index.js';
import type { ReportSummary } from '../src/report/index.js';

const SENTENCE = 'Ask Morning Call what happened in this run. Every answer names its evidence.';
const DOCS = '../../docs/morning-call.md';
const CALL_LINK = 'morning-call.html';

function summaryFor(shiftId: unknown): ReportSummary {
  return { shift_id: shiftId, kind: 'night' } as ReportSummary;
}

function command(runPath: string): string {
  return `node --import tsx scripts/morning-call.ts serve ${runPath}`;
}

describe('Ask this run section', () => {
  it('names the real shift ID and the docs in HTML', () => {
    const html = renderReportHtml(summaryFor('night-1.a_b'));
    expect(html).toContain('<h2 id="ask">Ask this run</h2>');
    expect(html).toContain(SENTENCE);
    expect(html).toContain(`<code>${command('runs/night-1.a_b')}</code>`);
    expect(html).toContain(`<a href="${DOCS}">How Morning Call works</a>`);
    expect(html).not.toContain(CALL_LINK);
    expect(html.indexOf('id="ask"')).toBeGreaterThan(html.indexOf('id="cost"'));
  });

  it('shows the command in its own pre/code block that scrolls horizontally', () => {
    const html = renderReportHtml(summaryFor('night-1.a_b'));
    expect(html).toContain(`<pre><code>${command('runs/night-1.a_b')}</code></pre>`);
    expect(html).not.toContain(`<p><code>${command('runs/night-1.a_b')}</code></p>`);
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? '';
    expect(css).toMatch(/(^|\n)pre\s*\{[^}]*overflow-x:\s*auto/);
    expect(css).toMatch(/(^|\n)pre\s*\{[^}]*white-space:\s*pre;/);
    expect(css).toMatch(/(^|\n)pre\s*\{[^}]*background:\s*var\(--code-bg\)/);
    expect(css).toMatch(/(^|\n)pre\s*\{[^}]*border:\s*1px solid var\(--line\)/);
    expect(css).toMatch(/pre code\s*\{[^}]*white-space:\s*pre/);
    expect(css).toMatch(/pre code\s*\{[^}]*overflow-wrap:\s*normal/);
    expect(css).toMatch(/--code-bg:[^;]+;[\s\S]*@media \(prefers-color-scheme: dark\)[\s\S]*--code-bg:/);
  });

  it('names the real shift ID and the docs in Markdown', () => {
    const md = renderReportMarkdown(summaryFor('night-1.a_b'));
    expect(md).toContain(`## Ask this run\n\n${SENTENCE}\n\n\`${command('runs/night-1.a_b')}\``);
    expect(md).toContain(`[How Morning Call works](${DOCS})`);
    expect(md).not.toContain(CALL_LINK);
    expect(md.indexOf('## Ask this run')).toBeGreaterThan(md.indexOf('## Cost'));
    expect(md.endsWith('\n')).toBe(true);
  });

  it('adds the extra link in both formats only when callPage is true', () => {
    const summary = summaryFor('night-1');
    const html = renderReportHtml(summary, undefined, { callPage: true });
    const md = renderReportMarkdown(summary, undefined, { callPage: true });
    expect(html).toContain(`<a href="${CALL_LINK}">Open Morning Call</a>`);
    expect(md).toContain(`[Open Morning Call](${CALL_LINK})`);
    expect(renderReportHtml(summary, undefined, { callPage: false })).not.toContain(CALL_LINK);
    expect(renderReportMarkdown(summary, undefined, { callPage: false })).not.toContain(CALL_LINK);
  });

  it.each([
    'a b/../x', '<script>alert(1)</script>', '<script>', '..', '.', '', 'a/b', 'a\\b', 'ü', 'x\ny', ' x', 42, undefined,
  ])('falls back to the placeholder for the shift ID %j', (shiftId) => {
    const html = renderReportHtml(summaryFor(shiftId));
    const md = renderReportMarkdown(summaryFor(shiftId));
    expect(html).toContain(`<code>${command('runs/&lt;shift_id&gt;')}</code>`);
    expect(md).toContain(`\`${command('runs/<shift_id>')}\``);
    expect(html).not.toContain('<script>');
  });

  it('keeps dotted but safe IDs', () => {
    expect(renderReportMarkdown(summaryFor('..a'))).toContain(command('runs/..a'));
    expect(renderReportMarkdown(summaryFor('a..'))).toContain(command('runs/a..'));
  });
});

describe('call page detection when writing', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'report-call-'));
    writeFileSync(join(dir, 'summary.json'), JSON.stringify({ shift_id: 'shift-42', kind: 'night' }));
    writeFileSync(join(dir, 'events.jsonl'), '');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  function outputs(): { html: string; md: string } {
    const { path } = writeMorningReport(dir);
    return { html: readFileSync(path, 'utf8'), md: readMorningReportMarkdown(dir) };
  }

  it('adds no link without the file', () => {
    const { html, md } = outputs();
    expect(html).toContain('How Morning Call works');
    expect(html).not.toContain(CALL_LINK);
    expect(md).not.toContain(CALL_LINK);
  });

  it('adds the link for a regular file', () => {
    writeFileSync(join(dir, CALL_LINK), '<html></html>');
    const { html, md } = outputs();
    expect(html).toContain(`<a href="${CALL_LINK}">Open Morning Call</a>`);
    expect(md).toContain(`[Open Morning Call](${CALL_LINK})`);
  });

  it('adds no link for a symlink, even to a regular file', () => {
    writeFileSync(join(dir, 'target.html'), '<html></html>');
    symlinkSync('target.html', join(dir, CALL_LINK));
    const { html, md } = outputs();
    expect(html).not.toContain(CALL_LINK);
    expect(md).not.toContain(CALL_LINK);
  });

  it('adds no link for a dangling symlink or a directory', () => {
    symlinkSync('missing.html', join(dir, CALL_LINK));
    expect(outputs().md).not.toContain(CALL_LINK);
    rmSync(join(dir, CALL_LINK));
    mkdirSync(join(dir, CALL_LINK));
    expect(outputs().md).not.toContain(CALL_LINK);
  });
});
