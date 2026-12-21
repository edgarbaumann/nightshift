import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { save } from '../src/state.js';
import { chronoModel, LocalAzureAdapter, maxReservationUsd, startAzureReplacement } from '../src/azure-local.js';

test('reserves the maximum before the simulated Azure request and reconciles its proof', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-azure-'));
  try {
    const adapter = new LocalAzureAdapter(join(dir, 'budget.json'));
    const response = await adapter.request('simulated', 0.50, async () => {
      expect(adapter.snapshot()).toMatchObject({ limitCents: 200, reservedCents: 50, spentCents: 0 });
      return { content: 'ok', priceUsd: 0.12, usage: { promptTokens: 3, completionTokens: 2 } };
    });
    expect(response.content).toBe('ok');
    expect(adapter.snapshot()).toMatchObject({ reservedCents: 0, spentCents: 12, requests: 1 });
    expect(new LocalAzureAdapter(join(dir, 'budget.json')).snapshot()).toMatchObject({ spentCents: 12 });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('keeps an unverifiable reservation and stops instead of spending blindly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-azure-'));
  try {
    const path = join(dir, 'budget.json');
    const adapter = new LocalAzureAdapter(path);
    await expect(adapter.request('simulated', 0.50, async () => ({ content: 'unknown price' })))
      .rejects.toThrow('unknown price');
    expect(new LocalAzureAdapter(path).snapshot()).toMatchObject({ reservedCents: 50, spentCents: 0, requests: 0 });
    await expect(new LocalAzureAdapter(path).request('simulated', 1.51, async () => ({
      content: 'must not run', priceUsd: 0.01, usage: { promptTokens: 1, completionTokens: 1 },
    }))).rejects.toThrow('spending limit');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('rounds the verified Chrono maximum upward and rejects a parallel over-reservation', async () => {
  expect(maxReservationUsd('gpt-5.6-luna')).toBe(0.06);
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-azure-'));
  try {
    const adapter = new LocalAzureAdapter(join(dir, 'budget.json'));
    const send = async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return { content: 'ok', priceUsd: 0.01, usage: { promptTokens: 1, completionTokens: 1 } };
    };
    const results = await Promise.allSettled([adapter.request('one', 1.50, send), adapter.request('two', 1.50, send)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('replacement returns a completed Chat Completions response with API usage', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-azure-'));
  const replacement = await startAzureReplacement(new LocalAzureAdapter(join(dir, 'budget.json')));
  try {
    const response = await fetch(`${replacement.url}/openai/v1/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model: chronoModel }),
    });
    expect(response.ok).toBe(true);
    expect(await response.json()).toMatchObject({
      choices: [{ message: { role: 'assistant', content: 'local Azure replacement response' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    });
    expect(replacement.requests()).toBe(1);
    expect(replacement.log()).toEqual([`POST /openai/v1/chat/completions model=${chronoModel} adapter=accepted`]);
  } finally {
    await replacement.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('scripted repair serves read, edit and final requests through the budget adapter', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-azure-'));
  const adapter = new LocalAzureAdapter(join(dir, 'budget.json'));
  const replacement = await startAzureReplacement(adapter, 'chrono-repair');
  try {
    const send = () => fetch(`${replacement.url}/openai/v1/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: chronoModel, tools: [{ function: { name: 'read_slice' } }, { function: { name: 'apply_patch' } }] }),
    });
    for (const name of ['read_slice', 'apply_patch']) {
      const response = await send();
      expect(response.ok).toBe(true);
      expect(await response.json()).toMatchObject({ choices: [{ finish_reason: 'tool_calls', message: { tool_calls: [{ function: { name } }] } }] });
    }
    expect(await (await send()).json()).toMatchObject({ choices: [{ finish_reason: 'stop' }] });
    expect((await send()).status).toBe(402);
    expect(adapter.snapshot()).toMatchObject({ reservedCents: 0, spentCents: 3, requests: 3 });
    expect(replacement.log()).toHaveLength(3);
  } finally {
    await replacement.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stops when Azure omits consumption proof', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-azure-'));
  try {
    const adapter = new LocalAzureAdapter(join(dir, 'budget.json'));
    await expect(adapter.request('simulated', 0.25, async () => ({ content: 'no usage', priceUsd: 0.01 })))
      .rejects.toThrow('consumption proof');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('interrupted reservations are settled as spent so a restarted shift can continue', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'settle-'));
  const path = join(dir, 'azure-budget.json');
  try {
    save(path, { limitCents: 200, reservedCents: 6, spentCents: 3, requests: 3 });
    const adapter = new LocalAzureAdapter(path);
    expect(await adapter.settleAbandoned()).toBe(6);
    expect(adapter.snapshot()).toEqual({ limitCents: 200, reservedCents: 0, spentCents: 9, requests: 3 });
    expect(await adapter.settleAbandoned()).toBe(0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
