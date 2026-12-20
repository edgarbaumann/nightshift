import { createServer } from 'node:http';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { chronoModel, LocalAzureAdapter, startAzureReplacement } from '../src/azure-local.js';
import { runChronoProcess } from '../src/m2-process.js';
import { startLiveChronoAzure, startChronoForwarder } from '../src/chrono-forwarder.js';

test('live Azure transport refuses missing local configuration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-azure-config-'));
  vi.stubEnv('NIGHTSHIFT_AZURE_SUBSCRIPTION', '');
  try {
    const adapter = new LocalAzureAdapter(join(dir, 'budget.json'));
    expect(() => startLiveChronoAzure(adapter)).toThrow('Missing local Azure setting: NIGHTSHIFT_AZURE_SUBSCRIPTION');
    expect(existsSync(join(dir, 'budget.json'))).toBe(false);
  } finally {
    vi.unstubAllEnvs();
    rmSync(dir, { recursive: true, force: true });
  }
});

test.each([
  { name: 'the Tirion child completes normally after four requests', count: 4 },
  { name: 'the proxy accepts five requests and rejects the sixth', count: 5 },
])('Azure transport: $name', async ({ count }) => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-live-transport-'));
  const adapter = new LocalAzureAdapter(join(dir, 'budget.json'));
  const loopbackFetch = globalThis.fetch;
  const keyRead = join(dir, 'key-read');
  writeFileSync(join(dir, 'az'), `#!${process.execPath}\n` + `
const assert = require('node:assert/strict');
const fs = require('node:fs');
assert.deepEqual(process.argv.slice(2), ['cognitiveservices', 'account', 'keys', 'list', '--subscription=Dummy Subscription', '--resource-group=dummy-group', '--name=dummy-chrono', '--query', 'key1', '--output', 'tsv']);
assert.equal(JSON.parse(fs.readFileSync(${JSON.stringify(join(dir, 'budget.json'))}, 'utf8')).reservedCents, 6);
fs.writeFileSync(${JSON.stringify(keyRead)}, '', { flag: 'wx' });
console.log('synthetic-only');
`, { mode: 0o700 });
  vi.stubEnv('PATH', dir);
  vi.stubEnv('NIGHTSHIFT_AZURE_SUBSCRIPTION', 'Dummy Subscription');
  vi.stubEnv('NIGHTSHIFT_AZURE_RESOURCE_GROUP', 'dummy-group');
  vi.stubEnv('NIGHTSHIFT_AZURE_RESOURCE_NAME', 'dummy-chrono');
  const upstream = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    expect(url).toBe('https://dummy-chrono.openai.azure.com/openai/v1/chat/completions');
    expect(init).toMatchObject({ redirect: 'error', headers: { 'api-key': 'synthetic-only' } });
    expect(JSON.parse(String(init?.body))).toMatchObject({ model: chronoModel, stream: false, max_completion_tokens: 2000 });
    expect(adapter.snapshot().reservedCents).toBe(6);
    return Response.json({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 3, completion_tokens: 2 } });
  });
  const forwarder = await startLiveChronoAzure(adapter);
  try {
    const send = (model: string) => loopbackFetch(`${forwarder.url}/openai/v1/chat/completions`, {
      method: 'POST', headers: { authorization: `Bearer ${forwarder.token}` },
      body: JSON.stringify({ model, max_completion_tokens: 32000 }),
    });
    expect((await send('other')).status).toBe(402);
    expect(existsSync(keyRead)).toBe(false);
    if (count === 4) {
      const attempt = join(dir, 'attempt');
      mkdirSync(attempt);
      const executable = join(dir, 'tirion');
      writeFileSync(executable, `#!${process.execPath}\n` + `
const assert = require('node:assert/strict');
const fs = require('node:fs');
const arg = (flag) => process.argv[process.argv.indexOf(flag) + 1];
(async () => {
  assert.equal(arg('--max-model-requests'), '5');
  const settings = fs.readFileSync(process.env.TIRION_HOME + '/config/user-settings.toml', 'utf8');
  const url = settings.match(/base_url = "([^"]+)"/)[1];
  for (let i = 0; i < 4; i++) {
    const response = await fetch(url + '/chat/completions', {
      method: 'POST', headers: { authorization: 'Bearer ' + process.env.NIGHTSHIFT_PROXY_TOKEN },
      body: JSON.stringify({ model: '${chronoModel}' }),
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).choices[0].message.content, 'ok');
  }
  fs.writeFileSync(arg('--result-file'), JSON.stringify({ outcome: { status: 'completed' } }));
})().catch(() => { process.exitCode = 1; });
`, { mode: 0o700 });
      await runChronoProcess(attempt, dir, 'test', executable, forwarder.url, forwarder.token, 'azure');
    } else {
      for (let i = 0; i < count; i++) expect((await send(chronoModel)).status).toBe(200);
      expect((await send(chronoModel)).status).toBe(402);
    }
    expect(upstream).toHaveBeenCalledTimes(count);
    expect(adapter.snapshot()).toMatchObject({ limitCents: 200, reservedCents: 0, spentCents: count, requests: count });
    expect(forwarder.log().join()).not.toContain('synthetic-only');
  } finally {
    upstream.mockRestore();
    vi.unstubAllEnvs();
    await forwarder.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('forwards the Chrono request with an adapter-only key and blocks before exceeding two dollars', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-forward-'));
  const adapter = new LocalAzureAdapter(join(dir, 'budget.json'));
  await adapter.request('seed', 1.94, async () => ({ content: '', priceUsd: 1.94, usage: { promptTokens: 1, completionTokens: 1 } }));
  const received: Array<{ key: string | undefined; authorization: string | undefined; body: unknown; reserved: number }> = [];
  const upstream = createServer(async (request, response) => {
    let body = '';
    for await (const chunk of request) body += chunk;
    received.push({ key: request.headers['api-key'] as string | undefined, authorization: request.headers.authorization,
      body: JSON.parse(body), reserved: adapter.snapshot().reservedCents });
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'forwarded' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 } }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const address = upstream.address();
  if (!address || typeof address === 'string') throw Error('missing test server address');
  const forwarder = await startChronoForwarder(adapter, `http://127.0.0.1:${address.port}`, 'synthetic-azure-key');
  const send = (body: unknown, token = forwarder.token) => fetch(`${forwarder.url}/openai/v1/chat/completions`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'api-key': 'untrusted-client-key' },
    body: JSON.stringify(body),
  });
  const request = { model: chronoModel, messages: [{ role: 'user', content: 'repair Chrono' }], max_completion_tokens: 20 };
  try {
    expect((await send(request, 'wrong')).status).toBe(401);
    expect((await send({ ...request, model: 'other' })).status).toBe(402);
    expect((await send({ ...request, stream: 'invalid' })).status).toBe(402);
    expect((await send({ ...request, max_completion_tokens: -1 })).status).toBe(402);
    expect((await send({ ...request, n: 2 })).status).toBe(402);
    expect((await send({ ...request, messages: [{ content: 'x'.repeat(128001) }] })).status).toBe(402);
    expect(received).toHaveLength(0);
    const response = await send(request);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ choices: [{ message: { content: 'forwarded' } }], usage: { total_tokens: 5 } });
    expect(received).toEqual([{ key: 'synthetic-azure-key', authorization: undefined, body: { ...request, stream: false }, reserved: 6 }]);
    expect(adapter.snapshot()).toMatchObject({ limitCents: 200, spentCents: 195, reservedCents: 0, requests: 2 });
    expect((await send(request)).status).toBe(402);
    expect(received).toHaveLength(1);
    expect(forwarder.requests()).toBe(1);
    expect(JSON.stringify(forwarder.log())).not.toContain('synthetic-azure-key');
  } finally {
    await forwarder.close();
    await new Promise<void>((resolve, reject) => upstream.close((error) => error ? reject(error) : resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scripted Chrono read, edit and final responses pass through the forwarder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-forward-repair-'));
  const adapter = new LocalAzureAdapter(join(dir, 'budget.json'));
  const replacement = await startAzureReplacement(undefined, 'chrono-repair');
  const forwarder = await startChronoForwarder(adapter, replacement.url, 'local-replacement-key');
  try {
    const send = () => fetch(`${forwarder.url}/openai/v1/chat/completions`, {
      method: 'POST', headers: { authorization: `Bearer ${forwarder.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: chronoModel, tools: [{ function: { name: 'read_slice' } }, { function: { name: 'apply_patch' } }] }),
    });
    for (const name of ['read_slice', 'apply_patch']) {
      const response = await send();
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ function: { name } }] } }] });
    }
    expect(await (await send()).json()).toMatchObject({ choices: [{ finish_reason: 'stop' }] });
    expect(forwarder.requests()).toBe(3);
    expect(replacement.requests()).toBe(3);
    expect(adapter.snapshot()).toMatchObject({ spentCents: 3, reservedCents: 0, requests: 3 });
  } finally {
    await forwarder.close();
    await replacement.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('streaming clients receive bounded tool-call events only after settlement', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-stream-'));
  const adapter = new LocalAzureAdapter(join(dir, 'budget.json'));
  const replacement = await startAzureReplacement(undefined, 'chrono-repair');
  const forwarder = await startChronoForwarder(adapter, replacement.url, 'local-replacement-key');
  try {
    const response = await fetch(`${forwarder.url}/openai/v1/chat/completions`, {
      method: 'POST', headers: { authorization: `Bearer ${forwarder.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: chronoModel, stream: true, max_completion_tokens: 32000, tools: [{ function: { name: 'read_slice' } }] }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const events = (await response.text()).trim().split('\n\n');
    expect(JSON.parse(events[0].slice(6))).toMatchObject({ choices: [{ delta: { tool_calls: [{ index: 0, function: { name: 'read_slice' } }] }, finish_reason: 'tool_calls' }] });
    expect(JSON.parse(events[1].slice(6))).toMatchObject({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } });
    expect(events[2]).toBe('data: [DONE]');
    expect(adapter.snapshot()).toMatchObject({ spentCents: 1, reservedCents: 0, requests: 1 });
  } finally {
    await forwarder.close();
    await replacement.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Chrono subprocess receives only the proxy token, never the Azure key', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-forward-process-'));
  const attempt = join(dir, 'attempt');
  mkdirSync(attempt);
  const executable = join(dir, 'tirion');
  writeFileSync(executable, `#!${process.execPath}\n` + `
const fs = require('node:fs');
const path = require('node:path');
(async () => {
  if (process.env.AZURE_OPENAI_API_KEY || !process.env.NIGHTSHIFT_PROXY_TOKEN) throw Error('credential isolation failed');
  const settings = fs.readFileSync(path.join(process.env.TIRION_HOME, 'config', 'user-settings.toml'), 'utf8');
  if (!settings.includes('NIGHTSHIFT_PROXY_TOKEN') || settings.includes('AZURE_OPENAI_API_KEY')) throw Error('wrong auth settings');
  const url = settings.match(/base_url = "([^"]+)"/)[1];
  const response = await fetch(url + '/chat/completions', {
    method: 'POST', headers: { authorization: 'Bearer ' + process.env.NIGHTSHIFT_PROXY_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify({ model: '${chronoModel}', messages: [{ role: 'user', content: 'test' }] }),
  });
  if (!response.ok) throw Error('forward failed');
  fs.writeFileSync(process.argv[process.argv.indexOf('--result-file') + 1], JSON.stringify({ outcome: { status: 'completed' } }));
})().catch(() => { process.exitCode = 1; });
`, { mode: 0o700 });
  const adapter = new LocalAzureAdapter(join(dir, 'budget.json'));
  const replacement = await startAzureReplacement(undefined);
  const forwarder = await startChronoForwarder(adapter, replacement.url, 'synthetic-azure-key');
  const previous = process.env.AZURE_OPENAI_API_KEY;
  process.env.AZURE_OPENAI_API_KEY = 'must-not-reach-child';
  try {
    await runChronoProcess(attempt, dir, 'test', executable, forwarder.url, forwarder.token);
    expect(forwarder.requests()).toBe(1);
    expect(replacement.requests()).toBe(1);
    expect(adapter.snapshot()).toMatchObject({ spentCents: 1, reservedCents: 0, requests: 1 });
  } finally {
    if (previous === undefined) delete process.env.AZURE_OPENAI_API_KEY;
    else process.env.AZURE_OPENAI_API_KEY = previous;
    await forwarder.close();
    await replacement.close();
    rmSync(dir, { recursive: true, force: true });
  }
}, 15_000);

test('retains reservation on missing consumption proof and refuses non-loopback upstreams', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-forward-'));
  const adapter = new LocalAzureAdapter(join(dir, 'budget.json'));
  const upstream = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ choices: [{ message: { content: 'unverified' } }] }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const address = upstream.address();
  if (!address || typeof address === 'string') throw Error('missing test server address');
  try {
    await expect(startChronoForwarder(adapter, 'https://example.invalid/', 'key')).rejects.toThrow('loopback');
    await expect(startChronoForwarder(adapter, `http://localhost:${address.port}/`, 'key')).rejects.toThrow('loopback');
    const forwarder = await startChronoForwarder(adapter, `http://127.0.0.1:${address.port}/`, 'synthetic-key');
    try {
      const response = await fetch(`${forwarder.url}/openai/v1/chat/completions`, {
        method: 'POST', headers: { authorization: `Bearer ${forwarder.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ model: chronoModel }),
      });
      expect(response.status).toBe(402);
      expect(adapter.snapshot()).toMatchObject({ reservedCents: 6, spentCents: 0, requests: 0 });
    } finally { await forwarder.close(); }
  } finally {
    await new Promise<void>((resolve, reject) => upstream.close((error) => error ? reject(error) : resolve()));
    rmSync(dir, { recursive: true, force: true });
  }
});
