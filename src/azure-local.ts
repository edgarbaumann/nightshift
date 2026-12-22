import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { load, save } from './state.js';

export const chronoAzureLimitUsd = 2;
export const chronoScoringLimitUsd = 35;
export const chronoAgentRequests = 3;
export const chronoAzureMaxRequests = 8;
export const chronoModel = 'gpt-5.6-luna';
export const chronoTokenLimits = { promptTokens: 128_000, completionTokens: 2_000 } as const;
export const verifiedModelPrices = { [chronoModel]: { promptUsdPer1m: 0.40, completionUsdPer1m: 1.80 } } as const;

export function maxReservationUsd(model: string, limits: { promptTokens: number; completionTokens: number } = chronoTokenLimits): number {
  const price = verifiedModelPrices[model as keyof typeof verifiedModelPrices];
  if (!price) throw Error(`No verified Azure price for model ${model}`);
  const raw = limits.promptTokens / 1_000_000 * price.promptUsdPer1m + limits.completionTokens / 1_000_000 * price.completionUsdPer1m;
  const cents = raw * 100;
  const nearestCent = Math.round(cents);
  const floatingPointTolerance = Number.EPSILON * Math.max(1, Math.abs(cents)) * 4;
  return (Math.abs(cents - nearestCent) <= floatingPointTolerance ? nearestCent : Math.ceil(cents)) / 100;
}

const cents = (value: number) => {
  if (!Number.isFinite(value) || value < 0) throw Error('Azure cost is not a finite non-negative amount');
  const result = Math.round(value * 100);
  if (!Number.isSafeInteger(result)) throw Error('Azure cost is outside the supported range');
  return result;
};

type Usage = { promptTokens: number; completionTokens: number };
export type SimulatedAzureResponse = { content: string; priceUsd?: number; usage?: Usage };
export type AzureReplacement = { url: string; close(): Promise<void>; requests(): number; log(): string[] };
type Budget = { limitCents: number; reservedCents: number; spentCents: number; requests: number };

export class LocalAzureAdapter {
  private readonly path: string;
  private readonly limitCents: number;
  private readonly lockPath: string;

  constructor(path: string, limitUsd = chronoAzureLimitUsd) {
    this.path = path;
    this.lockPath = `${path}.lock`;
    this.limitCents = cents(limitUsd);
    if (this.limitCents <= 0) throw Error('Azure budget must be positive');
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  }

  private state(): Budget {
    const current = load<Budget>(this.path);
    if (current === undefined) return { limitCents: this.limitCents, reservedCents: 0, spentCents: 0, requests: 0 };
    if (!Number.isSafeInteger(current.limitCents) || current.limitCents <= 0 || current.limitCents > cents(chronoScoringLimitUsd) || current.reservedCents < 0 || current.spentCents < 0 ||
        !Number.isSafeInteger(current.reservedCents) || !Number.isSafeInteger(current.spentCents) ||
        !Number.isSafeInteger(current.requests)) throw Error('Azure budget state is invalid');
    return current;
  }

  private async lock(): Promise<() => void> {
    for (let waited = 0; waited < 5_000; waited += 10) {
      try { mkdirSync(this.lockPath, { mode: 0o700 }); return () => rmSync(this.lockPath, { recursive: true, force: true }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; await setTimeout(10); }
    }
    throw Error('Azure budget lock timeout');
  }

  async request(model: string, maxPossibleCostUsd: number | undefined,
    send: () => Promise<SimulatedAzureResponse>): Promise<SimulatedAzureResponse> {
    if (!model) throw Error('Azure model is required');
    if (maxPossibleCostUsd === undefined) throw Error('Azure request price is unknown');
    const maximum = cents(maxPossibleCostUsd);
    const unlockReservation = await this.lock();
    try {
      const before = this.state();
      if (before.spentCents + before.reservedCents + maximum > before.limitCents) throw Error('Azure spending limit reached');
      // The reservation is published before the provider callback and is retained
      // if the process dies or the provider returns unverifiable data.
      save(this.path, { ...before, reservedCents: before.reservedCents + maximum });
    } finally { unlockReservation(); }

    const response = await send();
    if (response.priceUsd === undefined) throw Error('Azure response has unknown price; run stopped');
    if (!response.usage || !Number.isSafeInteger(response.usage.promptTokens) || response.usage.promptTokens < 0 ||
        !Number.isSafeInteger(response.usage.completionTokens) || response.usage.completionTokens < 0) {
      throw Error('Azure response has no consumption proof; run stopped');
    }
    const actual = cents(response.priceUsd);
    if (actual > maximum) throw Error('Azure response exceeded its reserved maximum');
    const unlockSettlement = await this.lock();
    try {
      const after = this.state();
      save(this.path, { limitCents: after.limitCents, reservedCents: after.reservedCents - maximum,
        spentCents: after.spentCents + actual, requests: after.requests + 1 });
    } finally { unlockSettlement(); }
    return response;
  }

  snapshot(): Budget {
    return this.state();
  }

  async settleAbandoned(): Promise<number> {
    const unlock = await this.lock();
    try {
      const before = this.state();
      if (before.reservedCents) save(this.path, { ...before, reservedCents: 0, spentCents: before.spentCents + before.reservedCents });
      return before.reservedCents;
    } finally { unlock(); }
  }

  async requestVerified(model: string, send: () => Promise<SimulatedAzureResponse>): Promise<SimulatedAzureResponse> {
    return this.request(model, maxReservationUsd(model), send);
  }
}

export async function startAzureReplacement(adapter: LocalAzureAdapter | undefined, mode: 'reply' | 'chrono-repair' = 'reply',
  edit?: { path: string; line: number; search: string; replace: string }, beforeReply?: (request: number) => Promise<void>): Promise<AzureReplacement> {
  let count = 0;
  const requestLog: string[] = [];
  const server: Server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    try {
      if (request.method !== 'POST' || !request.url?.includes('/chat/completions')) { response.writeHead(404); response.end(); return; }
      let body = '';
      for await (const chunk of request) body += chunk;
      const parsed = JSON.parse(body) as { model?: string; tools?: Array<{ function?: { name?: string } }> };
      const model = parsed.model ?? '';
      if (mode === 'chrono-repair' && (model !== chronoModel || count >= 3)) throw Error('Unexpected Chrono repair request');
      const tool = mode === 'chrono-repair' && count < 2 ? (count === 0 ? 'read_slice' : 'apply_patch') : undefined;
      const toolName = tool && parsed.tools?.map((entry) => entry.function?.name).find((name) => name === tool || name?.endsWith(`__${tool}`));
      if (tool && !toolName) throw Error(`Missing ${tool} tool: ${JSON.stringify(parsed.tools?.map((entry) => entry.function?.name))}`);
      const send = async () => ({
        content: 'local Azure replacement response', priceUsd: 0.01,
        usage: { promptTokens: 1, completionTokens: 1 },
      });
      const result = adapter ? await adapter.requestVerified(model, send) : await send();
      const toolArguments = tool === 'read_slice'
        ? { path: edit?.path ?? 'src/locales/ko/constants.ts' }
        : { operations: [{ kind: 'search_replace', path: edit?.path ?? 'src/locales/ko/constants.ts',
          ...(edit ? { start_line: edit.line } : {}), search: edit?.search ?? 'return parseInt(text);',
          replace: edit?.replace ?? 'return Number.parseInt(text);' }] };
      count++;
      await beforeReply?.(count);
      requestLog.push(`${request.method} ${request.url} model=${model} ${adapter ? 'adapter=accepted' : 'replacement=served'}${tool ? ` tool=${tool}` : ''}`);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        choices: [{ message: tool ? { role: 'assistant', content: null, tool_calls: [{ id: `call_chrono_${count}`, type: 'function', function: { name: toolName, arguments: JSON.stringify(toolArguments) } }] } : { role: 'assistant', content: result.content }, finish_reason: tool ? 'tool_calls' : 'stop' }],
        usage: {
          prompt_tokens: result.usage!.promptTokens,
          completion_tokens: result.usage!.completionTokens,
          total_tokens: result.usage!.promptTokens + result.usage!.completionTokens,
        },
      }));
    } catch (error) {
      response.writeHead(402, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: error instanceof Error ? error.message : 'Azure adapter rejected request' } }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Azure replacement did not bind');
  return { url: `http://127.0.0.1:${address.port}`, close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())), requests: () => count, log: () => [...requestLog] };
}

export async function runChronoAzureTest(dir: string): Promise<void> {
  const done = join(dir, 'done.json');
  if (load(done) !== undefined) throw Error('Chrono test already completed; exactly one run is allowed');
  const adapter = new LocalAzureAdapter(join(dir, 'azure-budget.json'));
  const replacement = await startAzureReplacement(undefined);
  let forwarder: Awaited<ReturnType<typeof import('./chrono-forwarder.js').startChronoForwarder>> | undefined;
  try {
    const { startChronoForwarder } = await import('./chrono-forwarder.js');
    forwarder = await startChronoForwarder(adapter, replacement.url, 'local-replacement-key');
    const http = await fetch(`${forwarder.url}/openai/v1/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${forwarder.token}` },
      body: JSON.stringify({ model: chronoModel, messages: [{ role: 'user', content: 'Run the Chrono test.' }] }),
    });
    if (!http.ok) throw Error(`Local Azure replacement rejected the request: ${http.status}`);
    const response = await http.json() as { choices?: unknown[]; usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number } };
    if (!response.choices?.length || !response.usage) throw Error('Local Azure replacement returned incomplete evidence');
    if (forwarder.requests() !== 1 || replacement.requests() !== 1 || replacement.log().length !== 1 || !replacement.log()[0].includes(`model=${chronoModel}`)) {
      throw Error('Chrono test did not produce exactly one logged Azure request');
    }
    save(done, { result: 'offline-complete', requests: adapter.snapshot().requests, serverLog: replacement.log() });
  } finally {
    if (forwarder) await forwarder.close();
    await replacement.close();
  }
}
