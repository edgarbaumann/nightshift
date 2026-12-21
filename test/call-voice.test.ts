// Acceptance tests for Morning Call P3 (spoken briefing, page, local server, Omega voice turn).
// Written before the implementation as the specification for Tirion.
import { request } from 'node:http';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  answerTopic,
  buildBriefing,
  CALL_PAGE_SCRIPT,
  loadRunEvidence,
  renderCallPage,
  runMain,
  startMorningCallServer,
  textSpeechProvider,
  voiceAsk,
} from '../src/call/index.js';
import type { MorningCallServer } from '../src/call/index.js';
import { empty, makeEvent, makeSummary, night, nightEvents } from './call-fixtures.js';

describe('buildBriefing', () => {
  it('reads like a short voice note: what went wrong first, no event ids', () => {
    const briefing = buildBriefing(night());
    expect(briefing.sentences).toEqual([
      'Good morning, this is the night shift.',
      'It was a night run lasting 7 hours 30 minutes.',
      'One thing went wrong: Tirion patch for task-2 did not compile.',
      'Fixes: 0 confirmed, 1 proposed, 0 merged.',
      'Quality gate: 1 passed, 1 blocked, 0 failed.',
      'The process restarted once and reused 1 finished step instead of redoing it.',
      'Your next step: Review the patch for task-1.',
      'Ask me anything about the night.',
    ]);
    expect(briefing.text).toBe(briefing.sentences.join(' '));
    expect(briefing.words).toBe(briefing.text.split(/\s+/).length);
    expect(briefing.words).toBeLessThanOrEqual(90);
    expect(briefing.text).not.toMatch(/\bE\d+\b/);
  });

  it('collects the sources behind every sentence without duplicates', () => {
    const { sources } = buildBriefing(night());
    expect(sources).toEqual(expect.arrayContaining([
      'summary.kind', 'summary.duration_ms', 'summary.failures', 'E9', 'summary.confirmed_fixed', 'summary.proposed',
      'summary.merged', 'E8', 'E10', 'summary.restarts', 'E6', 'summary.next_action',
    ]));
    expect(new Set(sources).size).toBe(sources.length);
  });

  it('names a drill and counts several problems', () => {
    const events = [
      makeEvent('E1', { outcome: 'needs_human' }),
      makeEvent('E2', { task_id: 'task-2', step: 4, step_name: 'verify', outcome: 'reject' }),
    ];
    const briefing = buildBriefing(night({ summary: makeSummary({ kind: 'drill', failures: [] }), events }));
    expect(briefing.sentences[1]).toBe('This was a drill, not a night run, lasting 7 hours 30 minutes.');
    expect(briefing.sentences[2]).toBe('2 things went wrong. First: task-1, task needs a human.');
  });

  it('says "nothing failed" only when the evidence says so', () => {
    const quiet = night({ summary: makeSummary({ failures: [], restarts: 0 }), events: [] });
    expect(buildBriefing(quiet).sentences).toContain('Nothing failed.');
    expect(buildBriefing(quiet).sentences).toContain('No restarts.');
    expect(buildBriefing(quiet).sentences).toContain('No quality gate result.');
    const unknown = night({ summary: makeSummary({ failures: null, restarts: null }), events: [] });
    expect(buildBriefing(unknown).sentences).toContain('Failures were not recorded.');
    expect(buildBriefing(unknown).text).not.toContain('restart');
  });

  it('handles a restart without reused steps and a missing summary', () => {
    const events = [makeEvent('E1', { process_change: true, previous_omega_run_id: 'omega-1', omega_run_id: 'omega-2' })];
    expect(buildBriefing(night({ summary: makeSummary({ restarts: null }), events })).sentences)
      .toContain('The process restarted once; no finished step had to be reused.');
    expect(buildBriefing(empty()).sentences).toEqual([
      'Good morning, this is the night shift.',
      'The run summary is missing.',
      'Failures were not recorded.',
      'No quality gate result.',
      'Ask me anything about the night.',
    ]);
  });

  it('uses plurals and keeps long failure text short', () => {
    const long = Array.from({ length: 40 }, (_, i) => `word${i}`).join(' ');
    const events = [
      makeEvent('E1', { outcome: 'reused' }),
      makeEvent('E2', { outcome: 'reused' }),
    ];
    const briefing = buildBriefing(night({
      summary: makeSummary({ restarts: 2, duration_ms: 3_660_000, failures: [{ event_id: 'E9', summary: long }] }), events,
    }));
    expect(briefing.sentences).toContain('It was a night run lasting 1 hour 1 minute.');
    expect(briefing.sentences).toContain('The process restarted 2 times and reused 2 finished steps instead of redoing them.');
    expect(briefing.sentences[2]).toBe(`One thing went wrong: ${long.split(' ').slice(0, 15).join(' ')}…`);
    expect(briefing.words).toBeLessThanOrEqual(90);
  });
});

describe('renderCallPage and CALL_PAGE_SCRIPT', () => {
  it('renders one accessible page with the briefing and the question form', () => {
    const page = renderCallPage(night(), buildBriefing(night()));
    expect(page.startsWith('<!doctype html>')).toBe(true);
    expect(page).toContain('<html lang="en">');
    expect(page).toContain('<title>Morning Call · test-night</title>');
    expect(page).toContain('<h1>Morning Call</h1>');
    expect(page).toContain('Night run');
    for (const id of ['briefing', 'briefing-sources', 'play', 'ask-form', 'question', 'mic', 'answers']) {
      expect(page).toContain(`id="${id}"`);
    }
    expect(page).toContain('maxlength="500"');
    expect(page).toContain('aria-live="polite"');
    expect(page).toContain('<script src="/app.js" defer></script>');
    expect(page.match(/<script/g)).toHaveLength(1);
    expect(page).toContain('Answers come only from this run');
  });

  it('offers suggested questions as buttons', () => {
    const page = renderCallPage(night(), buildBriefing(night()));
    for (const question of ['What went wrong?', 'What happened at the restart?', 'Did the quality gate pass?', 'What should I do next?']) {
      expect(page).toContain(`<button type="button" class="suggestion" data-question="${question}">${question}</button>`);
    }
    expect(page).toContain('id="suggestions"');
  });

  it('escapes every value from the evidence', () => {
    const summary = makeSummary({ shift_id: '<b>x</b>', failures: [{ event_id: 'E9', summary: '<img src=x onerror=alert(1)>' }] });
    const evidence = night({ summary });
    const page = renderCallPage(evidence, buildBriefing(evidence));
    expect(page).not.toContain('<img src=x');
    expect(page).not.toContain('<b>x</b>');
    expect(page).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('labels a drill and a missing summary', () => {
    const drill = night({ summary: makeSummary({ kind: 'drill' }) });
    expect(renderCallPage(drill, buildBriefing(drill))).toContain('Drill (test run, not a night run)');
    expect(renderCallPage(empty(), buildBriefing(empty()))).toContain('Run summary missing');
  });

  it('ships a small script that speaks, listens and never writes HTML', () => {
    for (const part of [
      'speechSynthesis', 'SpeechRecognition', "fetch('/ask'", 'application/json', 'textContent',
      'dataset.question', 'I heard: ', 'Backed by evidence', 'Not in the evidence',
    ]) {
      expect(CALL_PAGE_SCRIPT).toContain(part);
    }
    expect(CALL_PAGE_SCRIPT).not.toContain('innerHTML');
    expect(CALL_PAGE_SCRIPT).not.toContain('eval(');
  });
});

describe('Omega voice turn', () => {
  it('passes text through the speech provider', async () => {
    const speech = textSpeechProvider();
    expect(speech.id).toBe('browser-text');
    const heard = await speech.transcribe({ audio: new TextEncoder().encode('any errors') } as never);
    expect(heard.text).toBe('any errors');
    const said = await speech.synthesize({ text: 'none' } as never);
    expect(new TextDecoder().decode(said.audio)).toBe('none');
  });

  it('answers a spoken question through runOmegaVoiceTurn and the agent', async () => {
    const result = await voiceAsk(night(), 'Did the quality gate pass?');
    expect(result.answer.text).toBe(answerTopic(night(), 'gate').text);
    expect(result.answer.toolCalls).toEqual(['topic_gate']);
    expect(result.voice).toEqual({ provider: 'browser-text', transcript: 'Did the quality gate pass?', latency: 'PASS' });
  });
});

describe('startMorningCallServer', () => {
  let server: MorningCallServer | undefined;
  let dir: string | undefined;

  afterEach(async () => {
    await server?.close();
    server = undefined;
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  async function start() {
    dir = mkdtempSync(join(tmpdir(), 'morning-call-server-'));
    writeFileSync(join(dir, 'summary.json'), JSON.stringify(makeSummary()));
    writeFileSync(join(dir, 'events.jsonl'), nightEvents().map((event) => JSON.stringify(event)).join('\n'));
    server = await startMorningCallServer({ runDir: dir, port: 0 });
    return server.url;
  }

  const ask = (url: string, body: string, type = 'application/json') =>
    fetch(`${url}/ask`, { method: 'POST', headers: { 'content-type': type }, body });

  it('listens on loopback only', async () => {
    expect(await start()).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it('serves the page with strict headers', async () => {
    const url = await start();
    const response = await fetch(`${url}/`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    const csp = response.headers.get('content-security-policy') ?? '';
    for (const part of ["default-src 'none'", "script-src 'self'", "connect-src 'self'", "frame-ancestors 'none'"]) {
      expect(csp).toContain(part);
    }
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toContain('id="ask-form"');
  });

  it('serves the script and the briefing', async () => {
    const url = await start();
    const script = await fetch(`${url}/app.js`);
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(await script.text()).toBe(CALL_PAGE_SCRIPT);
    const briefing = await (await fetch(`${url}/briefing`)).json();
    expect(briefing).toEqual(buildBriefing(loadRunEvidence(dir!)));
  });

  it('answers a question with facts, tools and the voice turn', async () => {
    const url = await start();
    const response = await ask(url, JSON.stringify({ question: 'How much did it cost?' }));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      topic: 'cost', known: true, text: 'Spent $0.42 of a $2.00 budget; $0.00 still reserved.', sources: ['summary.cost_usd'],
      toolCalls: ['topic_cost'], voice: { provider: 'browser-text', transcript: 'How much did it cost?', latency: 'PASS' },
    });
  });

  it.each([
    ['not json', 400],
    [JSON.stringify({}), 400],
    [JSON.stringify({ question: 42 }), 400],
    [JSON.stringify({ question: '   ' }), 400],
    [JSON.stringify({ question: 'x'.repeat(501) }), 400],
    [JSON.stringify({ question: 'x'.repeat(5000) }), 413],
  ])('rejects the body %#', async (body, status) => {
    const url = await start();
    const response = await ask(url, body);
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: status === 413 ? 'Request too large' : 'Invalid request' });
  });

  it('requires JSON, the right method and a known path', async () => {
    const url = await start();
    expect((await ask(url, 'question=hi', 'application/x-www-form-urlencoded')).status).toBe(415);
    expect((await fetch(`${url}/ask`)).status).toBe(405);
    expect((await fetch(`${url}/`, { method: 'POST' })).status).toBe(405);
    expect((await fetch(`${url}/../summary.json`)).status).toBe(404);
    expect((await fetch(`${url}/nope`)).status).toBe(404);
  });

  it('refuses a foreign Host header (DNS rebinding)', async () => {
    const url = new URL(await start());
    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: url.hostname, port: url.port, path: '/', headers: { host: 'evil.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(403);
  });
});

describe('runMain brief and serve', () => {
  function capture() {
    const logs: string[] = [];
    const errors: string[] = [];
    return { out: { log: (s: string) => logs.push(s), error: (s: string) => errors.push(s) }, logs, errors };
  }

  it('prints the briefing with its sources', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'morning-call-brief-'));
    writeFileSync(join(dir, 'summary.json'), JSON.stringify(makeSummary()));
    writeFileSync(join(dir, 'events.jsonl'), nightEvents().map((event) => JSON.stringify(event)).join('\n'));
    const { out, logs } = capture();
    try {
      expect(await runMain(['brief', dir], out)).toBe(0);
      const briefing = buildBriefing(loadRunEvidence(dir));
      expect(logs).toEqual([`${briefing.text}\nSources: ${briefing.sources.join(', ')}`]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('starts the server and reports its address', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'morning-call-serve-'));
    const { out, logs } = capture();
    let started: MorningCallServer | undefined;
    try {
      expect(await runMain(['serve', dir, '--port', '0'], out, (s) => { started = s; })).toBe(0);
      expect(started).toBeDefined();
      expect(logs[0]).toBe(`Morning Call is listening on ${started!.url}`);
      expect((await fetch(`${started!.url}/`)).status).toBe(200);
    } finally {
      await started?.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    [['brief']],
    [['serve']],
    [['serve', '/tmp', '--port']],
    [['serve', '/tmp', '--port', 'abc']],
    [['serve', '/tmp', '--port', '70000']],
    [['serve', '/tmp', '--verbose']],
  ])('prints usage for %j', async (args) => {
    const { out, errors } = capture();
    expect(await runMain(args, out)).toBe(2);
    expect(errors).toEqual(['Usage: morning-call <ask|agent|brief|serve> <run-dir> [question] [--port N]']);
  });

  it('exits 1 for a missing run directory', async () => {
    const { out, errors } = capture();
    const missing = join(tmpdir(), 'morning-call-missing-brief');
    expect(await runMain(['brief', missing], out)).toBe(1);
    expect(await runMain(['serve', missing], out)).toBe(1);
    expect(errors).toEqual([`Run directory not found: ${missing}`, `Run directory not found: ${missing}`]);
  });
});
