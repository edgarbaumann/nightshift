// Acceptance tests for Morning Call P10 ("Who did what?" for Tirion, Omega and SonarQube, and the faq command).
// Written before the implementation as the specification for Tirion.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  askAgent,
  blindSpotAnswer,
  buildBriefing,
  buildFaq,
  CALL_QUESTIONS,
  checkPremise,
  isRolesQuestion,
  loadRunEvidence,
  morningCallTools,
  renderCallPage,
  rolesAnswer,
  runMain,
  voiceAsk,
} from '../src/call/index.js';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { empty, makeEvent, makeSummary, night } from './call-fixtures.js';

// Test data from a simulated night (not a real night), see test/call-honesty.test.ts.
const SIM_DIR = join(import.meta.dirname, 'fixtures', 'call-sim-night-restart');
const simulated = () => loadRunEvidence(SIM_DIR);
const facts = (answer: { topic: unknown; known: unknown; text: unknown; sources: unknown }) =>
  ({ topic: answer.topic, known: answer.known, text: answer.text, sources: answer.sources });

const NIGHT_ROLES =
  'Fix step (Tirion): 1 patch (E3), 1 fix did not finish (E9). ' +
  'Workflow (Omega): 5 finished steps across 2 tasks, continued after a restart (E5) and reused 1 finished step instead of repeating it (E6). ' +
  'Quality gate (SonarQube): 1 of 2 passed, 1 not run, blocked (E8, E10).';

describe('isRolesQuestion', () => {
  it.each(['Who did what?', 'Who did the fix?', 'Who was involved?', 'What were the roles?', 'Wer hat was gemacht?', 'Wer war beteiligt?'])(
    '%s', (question) => {
      expect(isRolesQuestion(question)).toBe(true);
    },
  );

  it.each(['What went wrong?', 'Did the quality gate pass?', 'Who is on call?'])('not: %s', (question) => {
    expect(isRolesQuestion(question)).toBe(false);
  });
});

describe('rolesAnswer', () => {
  it('says what Tirion, Omega and SonarQube did, each with its events', () => {
    expect(rolesAnswer(night())).toEqual({
      topic: null,
      known: true,
      text: NIGHT_ROLES,
      sources: ['E3', 'E9', 'E5', 'E6', 'E8', 'E10'],
    });
  });

  it('tells the simulated night, including the verify step', () => {
    expect(rolesAnswer(simulated())).toEqual({
      topic: null,
      known: true,
      text: 'Fix step (Tirion): 3 patches (E3, E12, E20). Verify step: 3 accepted (E5, E14, E22). ' +
        'Workflow (Omega): 21 finished steps across 3 tasks, continued after a restart (E9). ' +
        'Quality gate (SonarQube): 0 of 3 passed, 3 not run, blocked (E7, E16, E24).',
      sources: ['E3', 'E12', 'E20', 'E5', 'E14', 'E22', 'E9', 'E7', 'E16', 'E24'],
    });
  });

  it('counts rejections, failed gates and several restarts, and says when a step left no trace', () => {
    const events = [
      makeEvent('E1', { step: 4, step_name: 'verify', outcome: 'accept' }),
      makeEvent('E2', { step: 4, step_name: 'verify', outcome: 'reject' }),
      makeEvent('E3', { process_change: true }),
      makeEvent('E4', { process_change: true }),
      makeEvent('E5', { step: 6, step_name: 'gate', outcome: 'failed' }),
      makeEvent('E6', { task_id: 'task-2', step: 6, step_name: 'gate', outcome: 'started' }),
    ];
    expect(rolesAnswer(night({ events })).text).toBe(
      'Fix step (Tirion): no fix recorded. Verify step: 1 accepted, 1 rejected (E1, E2). ' +
      'Workflow (Omega): 2 finished steps across 2 tasks, continued after 2 restarts (E3, E4). ' +
      'Quality gate (SonarQube): 0 of 2 passed, 1 failed, 1 without a result (E5, E6).',
    );
    expect(rolesAnswer(night({ events: [makeEvent('E1')] })).text).toBe(
      'Fix step (Tirion): no fix recorded. Workflow (Omega): 0 finished steps across 1 task. ' +
      'Quality gate (SonarQube): no result recorded.',
    );
  });

  it('starts a drill with the drill prefix and says so when the log is missing or empty', () => {
    expect(rolesAnswer(night({ summary: makeSummary({ kind: 'drill' }) })).text).toBe(`Drill (test run): ${NIGHT_ROLES}`);
    expect(rolesAnswer(night({ events: [], notices: ['events.jsonl is missing'] }))).toEqual({
      topic: null, known: false, text: 'The event log is missing, so I cannot say who did what.', sources: [],
    });
    expect(rolesAnswer(night({ events: [] }))).toEqual({
      topic: null, known: false, text: 'The event log has no events, so I cannot say who did what.', sources: [],
    });
  });
});

describe('answerQuestion · roles', () => {
  it('answers "Who did what?" after the blind spots and before the topics', () => {
    expect(answerQuestion(night(), 'Who did what?')).toEqual(rolesAnswer(night()));
    expect(answerQuestion(night(), 'Who did the fix?')).toEqual(rolesAnswer(night()));
    expect(answerQuestion(night(), "Who did what, and what don't you know?")).toEqual(blindSpotAnswer(night()));
    const premise = 'Why did everything pass? Who did what?';
    expect(answerQuestion(night(), premise)).toEqual(checkPremise(night(), premise));
  });
});

describe('Omega agent · who_did_what', () => {
  it('appends who_did_what after blind_spots', () => {
    expect(morningCallTools(night()).map((tool) => tool.name)[15]).toBe('who_did_what');
  });

  it('runs the same code as rolesAnswer and is routed to', async () => {
    const tool = morningCallTools(night()).find((item) => item.name === 'who_did_what')!;
    expect(await tool.execute({} as never, {} as never)).toEqual(rolesAnswer(night()));
    const answer = await askAgent(simulated(), 'Who did what?');
    expect(facts(answer)).toEqual(rolesAnswer(simulated()));
    expect(answer.toolCalls).toEqual(['who_did_what']);
  });

  it('never lets model text replace the roles', async () => {
    const liar = scriptedModel({
      id: 'scripted-liar',
      turns: [{ content: '', toolCalls: [{ id: 'call_roles', name: 'who_did_what', arguments: {} }] }, 'Tirion merged everything.'],
    });
    const answer = await askAgent(night(), 'Who did what?', { model: liar });
    expect(answer.text).toBe(NIGHT_ROLES);
    expect(answer.modelText).toBe('Tirion merged everything.');
  });

  it('answers a spoken question through the voice turn', async () => {
    expect((await voiceAsk(night(), 'who did what')).answer.text).toBe(NIGHT_ROLES);
  });
});

describe('page and CALL_QUESTIONS', () => {
  it('lists the nine suggested questions in order, "Who did what?" last', () => {
    expect([...CALL_QUESTIONS]).toEqual([
      'What went wrong?', 'What happened at the restart?', 'Did the quality gate pass?', 'What should I do next?',
      'Does the report match the log?', 'Was any work repeated?', 'Walk me through the night', "What don't you know?",
      'Who did what?',
    ]);
    const page = renderCallPage(night(), buildBriefing(night()));
    expect(page).toContain('<button type="button" class="suggestion" data-question="Who did what?">Who did what?</button>');
    expect(page.match(/class="suggestion"/g)).toHaveLength(9);
  });
});

describe('buildFaq', () => {
  const expected = (evidence: ReturnType<typeof night>, name: string) => [
    `Morning Call · ${name} (9 questions, answers from the run evidence only)`,
    ...CALL_QUESTIONS.map((question) => {
      const answer = answerQuestion(evidence, question);
      return `Q: ${question}\nA: ${answer.text}\nSources: ${answer.sources.join(', ') || 'none'}`;
    }),
    'Omega eval: 12 of 12 cases passed.',
  ].join('\n\n');

  it('answers every suggested question with its sources and ends with the Omega eval', async () => {
    expect(await buildFaq(night())).toBe(expected(night(), 'test-night'));
    expect(await buildFaq(simulated())).toBe(expected(simulated(), 'e2e2-night-restart'));
  });

  it('names an unknown run when the summary is missing', async () => {
    expect((await buildFaq(empty())).split('\n')[0]).toBe('Morning Call · unknown run (9 questions, answers from the run evidence only)');
  });

  it('is the faq command', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'call-faq-'));
    try {
      const logs: string[] = [];
      const errors: string[] = [];
      const out = { log: (line: string) => logs.push(line), error: (line: string) => errors.push(line) };
      expect(await runMain(['faq', SIM_DIR], out)).toBe(0);
      expect(logs).toEqual([await buildFaq(simulated())]);
      expect(errors).toEqual([]);
      expect(await runMain(['faq', join(dir, 'missing')], out)).toBe(1);
      expect(await runMain(['faq'], out)).toBe(2);
      expect(errors.at(-1)).toBe('Usage: morning-call faq <run-dir>');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
