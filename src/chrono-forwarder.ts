import { execFile } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { chronoAzureMaxRequests, chronoModel, chronoTokenLimits, LocalAzureAdapter, maxReservationUsd } from './azure-local.js';
import { hostTool } from './host-tools.js';

// This transport deliberately accepts only a local replacement, never live Azure.
export async function startChronoForwarder(adapter: LocalAzureAdapter, upstreamUrl: string, azureKey: string) {
  const upstream = new URL(upstreamUrl);
  if (upstream.protocol !== 'http:' || upstream.hostname !== '127.0.0.1' || !upstream.port ||
      upstream.username || upstream.password || upstream.pathname !== '/' || upstream.search || upstream.hash || !azureKey) {
    throw Error('Chrono upstream must be a credential-free loopback replacement');
  }
  return startBudgetedChronoTransport(adapter, (body) => fetch(`${upstream.origin}/openai/v1/chat/completions`, {
    method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json', 'api-key': azureKey },
    body: JSON.stringify(body),
  }));
}

function requiredAzureSetting(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw Error(`Missing local Azure setting: ${name}`);
  return value;
}

export function readChronoAzureSettings() {
  const subscription = requiredAzureSetting('NIGHTSHIFT_AZURE_SUBSCRIPTION');
  const resourceGroup = requiredAzureSetting('NIGHTSHIFT_AZURE_RESOURCE_GROUP');
  const resource = requiredAzureSetting('NIGHTSHIFT_AZURE_RESOURCE_NAME');
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(resource)) throw Error('Invalid Chrono Azure resource name');
  return { subscription, resourceGroup, resource };
}

export function startLiveChronoAzure(adapter: LocalAzureAdapter, azureCli?: string) {
  const { subscription, resourceGroup, resource } = readChronoAzureSettings();
  const executable = azureCli ?? hostTool('az');
  return startChronoAzureTransport(adapter, resource, () => new Promise<string>((resolve, reject) => {
    execFile(executable, ['cognitiveservices', 'account', 'keys', 'list', `--subscription=${subscription}`,
      `--resource-group=${resourceGroup}`, `--name=${resource}`, '--query', 'key1', '--output', 'tsv'],
    { encoding: 'utf8', timeout: 15_000, maxBuffer: 16_384 }, (error, stdout) => {
      if (error) reject(Error('Chrono Azure CLI key lookup failed'));
      else resolve(stdout);
    });
  }));
}

export function startChronoAzureTransport(adapter: LocalAzureAdapter, resource: string, readKey: () => Promise<string>) {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(resource)) throw Error('Invalid Chrono Azure resource name');
  const endpoint = `https://${resource}.openai.azure.com/openai/v1/chat/completions`;
  let key: string | undefined;
  return startBudgetedChronoTransport(adapter, async (body) => {
    key ??= (await readKey()).trim();
    if (!key || /\s/.test(key)) throw Error('Invalid Chrono Azure credential');
    return fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
      headers: { 'content-type': 'application/json', 'api-key': key },
      body: JSON.stringify({ ...body, model: chronoModel }),
    });
  }, chronoAzureMaxRequests);
}

// The upstream callback runs only after a budget reservation has been persisted.
export async function startBudgetedChronoTransport(adapter: LocalAzureAdapter,
  send: (body: Record<string, unknown>) => Promise<Response>, maxAttempts = Infinity) {
  const token = randomBytes(32).toString('hex');
  let attempts = 0;
  let stopped = false;
  let inFlight = false;
  let count = 0;
  const log: string[] = [];
  const server = createServer(async (request, response) => {
    try {
      const authorization = request.headers.authorization ?? '';
      const expected = `Bearer ${token}`;
      if (authorization.length !== expected.length || !timingSafeEqual(Buffer.from(authorization), Buffer.from(expected))) {
        response.writeHead(401); response.end(); return;
      }
      if (request.method !== 'POST' || request.url !== '/openai/v1/chat/completions') {
        response.writeHead(404); response.end(); return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        const bytes = Buffer.from(chunk);
        size += bytes.length;
        if (size > chronoTokenLimits.promptTokens) { log.push(`rejected request size=${size}`); throw Error('Chrono request too large'); }
        chunks.push(bytes);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
      if (!body || Array.isArray(body) || body.model !== chronoModel ||
          (body.stream !== undefined && typeof body.stream !== 'boolean') ||
          (body.n !== undefined && body.n !== 1) ||
          (body.max_tokens !== undefined && (!Number.isSafeInteger(body.max_tokens) || Number(body.max_tokens) < 1)) ||
          (body.max_completion_tokens !== undefined && (!Number.isSafeInteger(body.max_completion_tokens) || Number(body.max_completion_tokens) < 1))) {
        log.push('rejected request parameters');
        throw Error('Unexpected Chrono request');
      }
      const streaming = body.stream === true;
      const completionLimit = Math.min(Number(body.max_completion_tokens ?? body.max_tokens ?? chronoTokenLimits.completionTokens), chronoTokenLimits.completionTokens);
      delete body.max_tokens;
      delete body.stream_options;
      body.stream = false;
      body.max_completion_tokens = completionLimit;
      let payload: unknown;
      if (stopped || attempts >= maxAttempts || (Number.isFinite(maxAttempts) && inFlight)) throw Error('Chrono request limit reached');
      attempts++;
      inFlight = true;
      try {
        await adapter.requestVerified(chronoModel, async () => {
          if (stopped) throw Error('Chrono transport stopped');
          const result = await send(body);
          if (!result.ok) throw Error('Upstream rejected request');
          payload = await result.json();
          const data = payload as { choices?: unknown[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
          const promptTokens = data?.usage?.prompt_tokens;
          const completionTokens = data?.usage?.completion_tokens;
          if (!Array.isArray(data?.choices) || !data.choices.length || !Number.isSafeInteger(promptTokens) ||
              !Number.isSafeInteger(completionTokens) || promptTokens! < 0 || completionTokens! < 0 ||
              promptTokens! > chronoTokenLimits.promptTokens || completionTokens! > completionLimit) {
            throw Error('Upstream returned no bounded consumption proof');
          }
          const usage = { promptTokens: promptTokens!, completionTokens: completionTokens! };
          return { content: '', usage, priceUsd: maxReservationUsd(chronoModel, usage) };
        });
      } catch (error) {
        stopped = true;
        throw error;
      } finally {
        inFlight = false;
      }
      count++;
      log.push(`POST /openai/v1/chat/completions model=${chronoModel} adapter=accepted`);
      if (streaming) {
        const data = payload as { id?: string; created?: number; model?: string; choices: Array<{ index?: number; message: { tool_calls?: Array<Record<string, unknown>>; [key: string]: unknown }; finish_reason: string }>; usage?: unknown };
        const base = { id: data.id, object: 'chat.completion.chunk', created: data.created, model: data.model };
        const choices = data.choices.map((choice, index) => ({
          index: choice.index ?? index,
          delta: { ...choice.message, ...(choice.message.tool_calls ? { tool_calls: choice.message.tool_calls.map((call, toolIndex) => ({ ...call, index: toolIndex })) } : {}) },
          finish_reason: choice.finish_reason,
        }));
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end(`data: ${JSON.stringify({ ...base, choices })}\n\ndata: ${JSON.stringify({ ...base, choices: [], usage: data.usage })}\n\ndata: [DONE]\n\n`);
      } else {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(payload));
      }
    } catch {
      // Do not expose upstream errors, request bodies or credentials to the child.
      response.writeHead(402, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'Chrono adapter rejected request' } }));
    }
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Chrono forwarder did not bind');
  return {
    url: `http://127.0.0.1:${address.port}`, token,
    requests: () => count, log: () => [...log],
    close: () => new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
  };
}
