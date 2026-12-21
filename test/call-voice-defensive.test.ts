import { Server } from 'node:http';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildBriefing, CALL_PAGE_STYLE, renderCallPage, startMorningCallServer } from '../src/call/index.js';
import { makeEvent, makeSummary, night } from './call-fixtures.js';

// Simulate a voice turn that resolves without ever invoking its agent callback.
vi.mock('@future-agi/omega-core', async (importOriginal) => ({
  ...await importOriginal<typeof import('@future-agi/omega-core')>(),
  runOmegaVoiceTurn: async () => ({ transcript: '', responseText: '' }),
}));

const runDir = join(import.meta.dirname, 'fixtures', 'call-e2e-drill-macos');

describe('Morning Call with incomplete inputs', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('does not infer a night, zero duration or a gate result from an incomplete export', () => {
    const summary = makeSummary({ duration_ms: null });
    Reflect.deleteProperty(summary, 'kind');
    const evidence = night({ summary, events: [makeEvent('E1', { step_name: 'gate', outcome: 'started' })] });
    const briefing = buildBriefing(evidence);
    expect(briefing.text).toContain('unknown amount of time');
    expect(briefing.text).toContain('No quality gate result.');
    expect(renderCallPage(evidence, briefing)).toContain('Unknown run');
  });

  it('fails startup if the listener has no TCP address', async () => {
    vi.spyOn(Server.prototype, 'address').mockReturnValue(null);
    await expect(startMorningCallServer({ runDir })).rejects.toThrow('no TCP address');
  });

  it('serves the stylesheet and reports a missing agent answer without leaking diagnostics', async () => {
    const server = await startMorningCallServer({ runDir });
    try {
      const css = await fetch(`${server.url}/app.css`);
      expect(css.headers.get('content-type')).toBe('text/css; charset=utf-8');
      expect(await css.text()).toBe(CALL_PAGE_STYLE);
      const response = await fetch(`${server.url}/ask`, {
        method: 'POST', headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ question: 'What went wrong?' }),
      });
      expect(response.status).toBe(500);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.json()).toEqual({ error: 'Internal error' });
    } finally {
      await server.close();
    }
  });
});
