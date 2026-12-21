import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import * as evals from '../src/call/evals.js';
import { CALL_PAGE_SCRIPT, startMorningCallServer } from '../src/call/index.js';

const unavailable = 'Omega eval unavailable.';

describe('Morning Call eval on page load', () => {
  it.each([
    ['report', Response.json({ text: 'Omega eval: 12 of 12 cases passed.' }), 'Omega eval: 12 of 12 cases passed.'],
    ['HTTP error', Response.json({ text: 'Internal error' }, { status: 500 }), unavailable],
    ['invalid JSON', new Response('not JSON'), unavailable],
  ] as const)('shows the right text for a %s', async (_name, response, expected) => {
    const line = { textContent: 'Omega eval: checking…' };
    const control = { addEventListener: vi.fn(), querySelectorAll: () => [] };
    const document = { getElementById: (id: string) => id === 'omega-eval' ? line : control };
    const fetch = vi.fn().mockResolvedValue(response);
    runInNewContext(CALL_PAGE_SCRIPT, { document, window: {}, fetch });
    await vi.waitFor(() => expect(line.textContent).toBe(expected));
    expect(fetch).toHaveBeenCalledExactlyOnceWith('/eval');
  });

  it('starts lazily and does not retry or expose a failed evaluation', async () => {
    const runDir = join(import.meta.dirname, 'fixtures', 'call-sim-night-restart');
    const run = vi.spyOn(evals, 'runMorningCallEval').mockRejectedValue(new Error('private details'));
    const server = await startMorningCallServer({ runDir });
    try {
      expect(run).not.toHaveBeenCalled();
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await fetch(`${server.url}/eval`);
        expect(response.status).toBe(500);
        expect(await response.json()).toEqual({ error: 'Internal error' });
      }
      expect(run).toHaveBeenCalledTimes(1);
    } finally {
      run.mockRestore();
      await server.close();
    }
  });
});
