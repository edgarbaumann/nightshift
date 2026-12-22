import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { chronoModel, LocalAzureAdapter } from '../src/azure-local.js';
import { startBudgetedChronoTransport } from '../src/chrono-forwarder.js';
import { askAgent, reporterAgent, reviewAgent, skepticAgent, triageAgent } from '../src/omega-agents.js';

async function fakeModel(answer: string) {
  const seen: Array<{ auth?: string; body: { model: string; messages: Array<{ role: string; content: unknown }> } }> = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    seen.push({ auth: request.headers.authorization, body });
    const message = { role: 'assistant', content: answer };
    response.writeHead(200, { 'content-type': body.stream ? 'text/event-stream' : 'application/json' });
    if (body.stream) {
      response.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: chronoModel, choices: [{ index: 0, delta: message, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 } })}\n\n`);
      response.end('data: [DONE]\n\n');
    } else response.end(JSON.stringify({ id: 'c', object: 'chat.completion', created: 1, model: chronoModel, choices: [{ index: 0, message, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 } }));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  return { url: `http://127.0.0.1:${port}/openai/v1`, seen, close: () => new Promise(resolve => server.close(resolve)) };
}

test('triage and review run as separate Omega agents against the budgeted endpoint', async () => {
  const model = await fakeModel('Accept.');
  try {
    expect(await askAgent({ url: model.url, token: 'secret' }, reviewAgent, 'diff', ['accept', 'reject'])).toBe('accept');
    await expect(askAgent({ url: model.url, token: 'secret' }, triageAgent, 'finding', ['repair', 'skip'])).rejects.toThrow('no valid decision');
    expect(model.seen).toHaveLength(2);
    expect(model.seen.every(call => call.auth === 'Bearer secret' && call.body.model === chronoModel)).toBe(true);
    expect(JSON.stringify(model.seen[0].body.messages)).toContain('review one candidate patch');
    expect(JSON.stringify(model.seen[1].body.messages)).toContain('triage one SonarQube finding');
  } finally { await model.close(); }
});

test('agent requests pass the budgeted Chrono proxy and are billed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agents-'));
  const adapter = new LocalAzureAdapter(join(dir, 'azure-budget.json'));
  const forwarder = await startBudgetedChronoTransport(adapter, async () => new Response(JSON.stringify({
    id: 'c', object: 'chat.completion', created: 1, model: chronoModel,
    choices: [{ index: 0, message: { role: 'assistant', content: 'repair' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 100, completion_tokens: 1 },
  }), { status: 200, headers: { 'content-type': 'application/json' } }));
  try {
    expect(await askAgent({ url: `${forwarder.url}/openai/v1`, token: forwarder.token }, triageAgent, 'finding', ['repair', 'skip'])).toBe('repair');
    expect(forwarder.requests()).toBe(1);
    expect(adapter.snapshot()).toMatchObject({ reservedCents: 0, requests: 1 });
  } finally { await forwarder.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('the second reviewer and the morning reporter are their own Omega agents', async () => {
  const model = await fakeModel('Reject');
  try {
    expect(await askAgent({ url: model.url, token: 't' }, skepticAgent, 'diff', ['accept', 'reject'])).toBe('reject');
    expect(await askAgent({ url: model.url, token: 't' }, reporterAgent, 'facts', [])).toBe('Reject');
    expect(JSON.stringify(model.seen[0].body.messages)).toContain('second, independent reviewer');
    expect(JSON.stringify(model.seen[1].body.messages)).toContain('morning note');
    expect(JSON.stringify(model.seen[1].body.messages)).toContain('English');
  } finally { await model.close(); }
});
