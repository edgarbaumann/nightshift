import { join } from 'node:path';
import type { Message } from '@future-agi/omega-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as evals from '../src/call/evals.js';
import { askAgent, morningCallAgent, routerModel, runMain } from '../src/call/index.js';
import { night } from './call-fixtures.js';

function reply(messages: Message[]) {
  const evidence = night();
  return routerModel(evidence).generate({
    agent: morningCallAgent(evidence).spec, messages, tools: [], modalities: ['text'],
  });
}

describe('Morning Call model inputs', () => {
  it('joins only text parts from the last user message', async () => {
    const response = await reply([
      { role: 'user', content: 'Did the gate pass?' },
      { role: 'user', content: [
        { type: 'text', text: 'What is' },
        { type: 'event', name: 'gate', payload: {} },
        { type: 'text', text: 'the weather?' },
      ] },
      { role: 'assistant', content: 'What went wrong?' },
    ]);
    expect(response.toolCalls).toMatchObject([{ name: 'search_evidence', arguments: { question: 'What is the weather?' } }]);
  });

  it('does not route from instructions when there is no user text', async () => {
    const response = await reply([{ role: 'system', content: 'Check the gate' }]);
    expect(response.toolCalls).toMatchObject([{ name: 'search_evidence', arguments: { question: '' } }]);
  });

  it.each(['other', 'topic_cost', 'search_evidence'])('keeps a non-answer from %s as JSON', async (name) => {
    const content = JSON.stringify({ ok: false, error: 'rejected' });
    const response = await reply([{ role: 'tool', name, content }]);
    expect(response.content).toBe(content);
  });

  it('masks a synthetic credential and email together before routing', async () => {
    const evidence = night();
    const model = routerModel(evidence);
    const credential = 'sk-' + 'A'.repeat(48);
    const email = 'night.owl@example.com';
    const answer = await askAgent(evidence, `${credential} ${email} What did the night cost?`, { model });
    expect(answer.toolCalls).toEqual(['topic_cost']);
    const input = JSON.stringify(model.requests);
    expect(input).not.toContain(credential);
    expect(input).not.toContain(email);
    expect(input).toContain('[REDACTED:pii.email]');
  });
});

describe('Morning Call eval failure output', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  it('prints all failed judges grouped by case and exits with status 1', async () => {
    const text = 'Omega eval: 10 of 12 cases passed. Failed: gate, unknown.';
    vi.spyOn(evals, 'runMorningCallEval').mockResolvedValueOnce({
      passed: false, passedCases: 10, total: 12, text,
      failures: [
        { id: 'gate', reasons: ['tool: wrong tool', 'names-sources: missing'] },
        { id: 'unknown', reasons: ['no-guess: guessed'] },
      ],
    });
    const logs: string[] = [];
    const out = { log: (line: string) => logs.push(line), error: vi.fn() };
    const runDir = join(import.meta.dirname, 'fixtures', 'call-sim-night-restart');
    expect(await runMain(['eval', runDir], out)).toBe(1);
    expect(logs).toEqual([text, '  gate: tool: wrong tool; names-sources: missing', '  unknown: no-guess: guessed']);
    expect(out.error).not.toHaveBeenCalled();
  });
});
