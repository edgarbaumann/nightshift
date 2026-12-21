// Acceptance tests for Morning Call P11 (the page shows the Omega eval result under the briefing).
// Written before the implementation as the specification for Tirion.
import { request } from 'node:http';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  buildBriefing,
  CALL_PAGE_SCRIPT,
  loadRunEvidence,
  renderCallPage,
  runMorningCallEval,
  startMorningCallServer,
  type MorningCallServer,
} from '../src/call/index.js';
import { night } from './call-fixtures.js';

// Test data from a simulated night (not a real night), see test/call-honesty.test.ts.
const SIM_DIR = join(import.meta.dirname, 'fixtures', 'call-sim-night-restart');

describe('page · Omega eval line', () => {
  it('shows a placeholder under the briefing sources until the eval has run', () => {
    const page = renderCallPage(night(), buildBriefing(night()));
    expect(page).toContain('<p class="muted" id="omega-eval">Omega eval: checking…</p>');
    expect(page.indexOf('id="omega-eval"')).toBeGreaterThan(page.indexOf('id="briefing-sources"'));
    expect(page.match(/<script/g)).toHaveLength(1);
  });

  it('loads the result with a small script that never writes HTML', () => {
    for (const part of ["fetch('/eval')", "getElementById('omega-eval')", 'Omega eval unavailable.']) {
      expect(CALL_PAGE_SCRIPT).toContain(part);
    }
    expect(CALL_PAGE_SCRIPT).not.toContain('innerHTML');
  });
});

describe('server · GET /eval', () => {
  let server: MorningCallServer | undefined;

  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  it('answers with the Omega eval report of the run, with the same strict headers', async () => {
    server = await startMorningCallServer({ runDir: SIM_DIR, port: 0 });
    const response = await fetch(`${server.url}/eval`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('no-store');
    const expected = JSON.parse(JSON.stringify(await runMorningCallEval(loadRunEvidence(SIM_DIR))));
    expect(await response.json()).toEqual(expected);
    expect(expected.text).toBe('Omega eval: 12 of 12 cases passed.');
  });

  it('runs the suite once per server and reuses the result', async () => {
    server = await startMorningCallServer({ runDir: SIM_DIR, port: 0 });
    const [first, second] = await Promise.all([fetch(`${server.url}/eval`), fetch(`${server.url}/eval`)]);
    const third = await fetch(`${server.url}/eval`);
    expect([first.status, second.status, third.status]).toEqual([200, 200, 200]);
    const bodies = [await first.text(), await second.text(), await third.text()];
    expect(new Set(bodies).size).toBe(1);
  });

  it('only allows GET and only for the local host', async () => {
    server = await startMorningCallServer({ runDir: SIM_DIR, port: 0 });
    expect((await fetch(`${server.url}/eval`, { method: 'POST' })).status).toBe(405);
    const port = new URL(server.url).port;
    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/eval', headers: { host: `evil.example:${port}` } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(403);
  });
});
