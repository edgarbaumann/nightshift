// Acceptance tests for Morning Call P2 (Omega agent and evidence search).
// Written before the implementation as the specification for Tirion.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  answerTopic,
  askAgent,
  describeEvent,
  morningCallTools,
  runMain,
  searchEvidence,
  TOPICS,
} from '../src/call/index.js';
import { SONAR, empty, makeEvent, makeSummary, night, nightEvents } from './call-fixtures.js';

const byId = (id: string) => nightEvents().find((event) => event.event_id === id)!;
const facts = (answer: { topic: unknown; known: unknown; text: unknown; sources: unknown }) =>
  ({ topic: answer.topic, known: answer.known, text: answer.text, sources: answer.sources });

describe('describeEvent', () => {
  it('describes an event in one line without private fields', () => {
    expect(describeEvent(byId('E3'))).toBe('E3 · task-1 · step 2 of 7 · fix · finished · revision ccccccc');
    expect(describeEvent(byId('E5'))).toBe('E5 · task-1 · step 3 of 7 · test · started · process restart omega-1 -> omega-2');
    expect(describeEvent(byId('E8'))).toBe(`E8 · task-1 · step 6 of 7 · gate · finished · ${SONAR}`);
    expect(describeEvent(byId('E10'))).toBe('E10 · task-2 · step 6 of 7 · gate · blocked');
    expect(describeEvent(byId('E1'))).toBe('E1 · task-1 · task · started');
  });

  it('leaves out unknown run ids at a process change', () => {
    const event = makeEvent('E1', { process_change: true, previous_omega_run_id: null, omega_run_id: '' });
    expect(describeEvent(event)).toBe('E1 · task-1 · task · started · process restart');
    const half = makeEvent('E2', { process_change: true, previous_omega_run_id: null, omega_run_id: 'omega-2' });
    expect(describeEvent(half)).toBe('E2 · task-1 · task · started · process restart unknown -> omega-2');
  });
});

describe('searchEvidence (Omega memory, no model)', () => {
  it('finds the event behind a free-form question', async () => {
    const hits = await searchEvidence(night(), 'why did task-2 not compile');
    expect(hits[0]).toMatchObject({ source: 'E9', text: 'Tirion patch for task-2 did not compile' });
    expect(hits.length).toBeLessThanOrEqual(3);
    for (let i = 1; i < hits.length; i++) expect(hits[i - 1].score).toBeGreaterThanOrEqual(hits[i].score);
    expect(hits.every((hit) => hit.score > 0)).toBe(true);
  });

  it('searches event lines and points to the next action without quoting it', async () => {
    expect((await searchEvidence(night(), 'omega-2 process restart')).map((hit) => hit.source)).toContain('E5');
    const next = await searchEvidence(night(), 'recorded next action');
    expect(next[0]).toMatchObject({ source: 'E8', text: 'Recorded next action is available under What should I do next?' });
    expect(next.map(hit => hit.text).join(' ')).not.toContain('Review the patch for task-1');
  });

  it('respects the limit and returns nothing without evidence or question', async () => {
    expect(await searchEvidence(night(), 'task-1', 1)).toHaveLength(1);
    expect(await searchEvidence(empty(), 'anything')).toEqual([]);
    expect(await searchEvidence(night(), '   ')).toEqual([]);
  });
});

describe('morningCallTools', () => {
  it('offers one Omega tool per topic and one search tool', () => {
    // Later steps may append tools (P4 adds cross_check); the first eight stay fixed.
    expect(morningCallTools(night()).map((tool) => tool.name).slice(0, 8)).toEqual([
      ...TOPICS.map((topic) => `topic_${topic}`), 'search_evidence',
    ]);
  });

  it('runs the same code as answerTopic and searchEvidence', async () => {
    const tools = morningCallTools(night());
    const gate = tools.find((tool) => tool.name === 'topic_gate')!;
    expect(await gate.execute({} as never, {} as never)).toEqual(answerTopic(night(), 'gate'));
    const search = tools.find((tool) => tool.name === 'search_evidence')!;
    expect(await search.execute({ question: 'compile' } as never, {} as never)).toEqual({ hits: await searchEvidence(night(), 'compile') });
  });
});

describe('askAgent (Omega runAgent)', () => {
  it('answers a topic question through the matching tool', async () => {
    const answer = await askAgent(night(), 'Did the quality gate pass?');
    expect(facts(answer)).toEqual(answerTopic(night(), 'gate'));
    expect(answer.toolCalls).toEqual(['topic_gate']);
    expect(answer.traceEvents).toEqual(expect.arrayContaining(['run.started', 'tool.started', 'tool.finished', 'run.finished']));
    expect(answer.omegaRunId).toMatch(/\S/);
  });

  it('answers every topic exactly like the deterministic router', async () => {
    const questions: Record<string, string> = {
      overview: 'How did the night go?', changes: 'What changed?', failures: 'Any errors?',
      recovery: 'What happened at the restart?', gate: 'Did the gate pass?', cost: 'How much did it cost?',
      next_action: 'What should I do next?',
    };
    for (const topic of TOPICS) {
      const answer = await askAgent(night(), questions[topic]);
      expect(facts(answer)).toEqual(answerQuestion(night(), questions[topic]));
    }
  });

  it('falls back to evidence search and labels the result as not a direct answer', async () => {
    const answer = await askAgent(night(), 'Tell me about task-2');
    expect(answer.toolCalls).toEqual(['search_evidence']);
    expect(answer).toMatchObject({ topic: null, known: false });
    expect(answer.text).toMatch(/^No direct answer\. Closest evidence: .+ \(E\d+\)(; .+ \(E\d+\))?\.$/);
    expect(answer.sources.length).toBeGreaterThanOrEqual(1);
    expect(answer.sources.length).toBeLessThanOrEqual(2);
    expect(answer.sources.every((source) => /^E\d+$/.test(source))).toBe(true);
  });

  it('refuses when even the search finds nothing', async () => {
    const answer = await askAgent(empty(), 'Tell me a joke');
    expect(facts(answer)).toEqual(answerQuestion(empty(), 'Tell me a joke'));
    expect(answer.toolCalls).toEqual(['search_evidence']);
  });

  it('never lets model text replace the facts from a tool', async () => {
    const liar = scriptedModel({
      id: 'scripted-liar',
      turns: [{ content: '', toolCalls: [{ id: 'call_gate', name: 'topic_gate', arguments: {} }] }, 'Everything passed and was merged!'],
    });
    const answer = await askAgent(night(), 'Did the quality gate pass?', { model: liar });
    expect(answer.text).toBe(answerTopic(night(), 'gate').text);
    expect(answer.modelText).toBe('Everything passed and was merged!');
  });

  it('uses the deterministic router when the model calls no tool', async () => {
    const silent = scriptedModel({ id: 'scripted-silent', turns: ['I think it went great.'] });
    const answer = await askAgent(night(), 'Any errors?', { model: silent });
    expect(facts(answer)).toEqual(answerQuestion(night(), 'Any errors?'));
    expect(answer.toolCalls).toEqual([]);
  });

  it('keeps the drill label on agent answers', async () => {
    const answer = await askAgent(night({ summary: makeSummary({ kind: 'drill' }) }), 'Any errors?');
    expect(answer.text).toMatch(/^Drill \(test run\): /);
  });
});

describe('runMain', () => {
  function capture() {
    const logs: string[] = [];
    const errors: string[] = [];
    return { out: { log: (s: string) => logs.push(s), error: (s: string) => errors.push(s) }, logs, errors };
  }

  function writeRun(): string {
    const dir = mkdtempSync(join(tmpdir(), 'morning-call-agent-'));
    writeFileSync(join(dir, 'summary.json'), JSON.stringify(makeSummary()));
    writeFileSync(join(dir, 'events.jsonl'), nightEvents().map((event) => JSON.stringify(event)).join('\n'));
    return dir;
  }

  it('keeps the ask command', async () => {
    const dir = writeRun();
    const { out, logs } = capture();
    try {
      expect(await runMain(['ask', dir, 'How much did it cost?'], out)).toBe(0);
      expect(logs).toEqual(['Spent $0.42 of a $2.00 budget; $0.00 still reserved.\nSources: summary.cost_usd']);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('answers through the Omega agent and names the tools it used', async () => {
    const dir = writeRun();
    const { out, logs, errors } = capture();
    try {
      expect(await runMain(['agent', dir, 'How', 'much', 'did', 'it', 'cost?'], out)).toBe(0);
      expect(logs).toEqual([
        'Spent $0.42 of a $2.00 budget; $0.00 still reserved.\nSources: summary.cost_usd\nOmega tools: topic_cost',
      ]);
      expect(errors).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it('rejects bad agent calls', async () => {
    const { out, errors } = capture();
    expect(await runMain(['agent', '/tmp'], out)).toBe(2);
    expect(await runMain(['agent', join(tmpdir(), 'morning-call-missing'), 'Any errors?'], out)).toBe(1);
    expect(await runMain(['dance'], out)).toBe(2);
    expect(await runMain([], out)).toBe(2);
    expect(errors.filter((line) => line.startsWith('Usage: morning-call'))).toHaveLength(3);
    expect(errors).toContain(`Run directory not found: ${join(tmpdir(), 'morning-call-missing')}`);
  });
});
