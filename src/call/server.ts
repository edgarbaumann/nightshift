import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { isRecord } from '../report/parse.js';
import { buildBriefing } from './briefing.js';
import { runMorningCallEval, type EvalReport } from './evals.js';
import { loadRunEvidence, type RunEvidence } from './evidence.js';
import { CALL_PAGE_SCRIPT, CALL_PAGE_STYLE, renderCallPage } from './page.js';
import { voiceAsk } from './voice.js';

export type MorningCallServer = { url: string; close(): Promise<void> };

type ServerOptions = { runDir: string; port?: number; onNotice?: (message: string) => void };
type Resource = { type: string; body: string; policy?: string };

const policy = "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; " +
  "img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const maxBytes = 4096;

function send(res: ServerResponse, status: number, resource: Resource): void {
  res.setHeader('Content-Type', `${resource.type}; charset=utf-8`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  if (resource.policy) res.setHeader('Content-Security-Policy', resource.policy);
  res.writeHead(status);
  res.end(resource.body);
}

function json(value: unknown): Resource {
  return { type: 'application/json', body: JSON.stringify(value) };
}

function rejectRequest(res: ServerResponse, status: number, error: string): void {
  send(res, status, json({ error }));
}

function localHost(req: IncomingMessage): boolean {
  const port = req.socket.localPort;
  const host = req.headers.host;
  return req.headersDistinct.host?.length === 1 && (host === `127.0.0.1:${port}` || host === `localhost:${port}`);
}

async function readBody(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Keep the socket open for the 413 response even when the body arrives in chunks.
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) {
      req.resume();
      return null;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function readQuestion(body: Buffer): string | null {
  try {
    const data: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
    if (!isRecord(data) || typeof data.question !== 'string' || data.question.length > 500) return null;
    return data.question.trim() || null;
  } catch {
    return null;
  }
}

async function ask(req: IncomingMessage, res: ServerResponse, evidence: RunEvidence): Promise<void> {
  const type = req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase();
  if (type !== 'application/json') return rejectRequest(res, 415, 'Expected application/json');
  const body = await readBody(req);
  if (!body) return rejectRequest(res, 413, 'Request too large');
  const question = readQuestion(body);
  if (!question) return rejectRequest(res, 400, 'Invalid request');
  const { answer, voice } = await voiceAsk(evidence, question);
  const { topic, known, text, sources, toolCalls } = answer;
  send(res, 200, json({ topic, known, text, sources, toolCalls, voice }));
}

function routes(evidence: RunEvidence) {
  const briefing = buildBriefing(evidence);
  let evalReport: Promise<EvalReport> | undefined;
  const resources = new Map<string, Resource>([
    ['/', { type: 'text/html', body: renderCallPage(evidence, briefing), policy }],
    ['/app.js', { type: 'text/javascript', body: CALL_PAGE_SCRIPT }],
    ['/app.css', { type: 'text/css', body: CALL_PAGE_STYLE }],
    ['/briefing', json(briefing)],
  ]);
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (!localHost(req)) return rejectRequest(res, 403, 'Forbidden');
      const path = (req.url ?? '').split('?', 1)[0];
      const resource = resources.get(path);
      const isEval = path === '/eval';
      if (!resource && !isEval && path !== '/ask') return rejectRequest(res, 404, 'Not found');
      const method = path === '/ask' ? 'POST' : 'GET';
      if (req.method !== method) return rejectRequest(res, 405, 'Method not allowed');
      if (resource) return send(res, 200, resource);
      if (isEval) {
        evalReport ??= runMorningCallEval(evidence);
        return send(res, 200, json(await evalReport));
      }
      await ask(req, res, evidence);
    } catch {
      rejectRequest(res, 500, 'Internal error');
    }
  };
}

export async function startMorningCallServer({ runDir, port = 0, onNotice }: ServerOptions): Promise<MorningCallServer> {
  const evidence = loadRunEvidence(runDir);
  for (const notice of evidence.notices) onNotice?.(notice);
  const handle = routes(evidence);
  const server = createServer((req, res) => { void handle(req, res); });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Loopback listener has no TCP address');
  }
  return {
    url: `http://127.0.0.1:${address.port}`,
    close() {
      server.closeAllConnections();
      return new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    },
  };
}
