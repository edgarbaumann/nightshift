// Acceptance tests for Morning Call P13 ("When was it quiet?": the longest stretches without a record, each with its events).
// Written before the implementation as the specification for Tirion.
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  answerQuestion,
  askAgent,
  blindSpotAnswer,
  isQuietQuestion,
  loadRunEvidence,
  morningCallTools,
  quietAnswer,
  quietStretches,
  rolesAnswer,
  voiceAsk,
} from '../src/call/index.js';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { makeEvent, makeSummary, night } from './call-fixtures.js';

// Test data from a simulated night (not a real night), see test/call-honesty.test.ts.
const simulated = () => loadRunEvidence(join(import.meta.dirname, 'fixtures', 'call-sim-night-restart'));
const facts = (answer: { topic: unknown; known: unknown; text: unknown; sources: unknown }) =>
  ({ topic: answer.topic, known: answer.known, text: answer.text, sources: answer.sources });
const CAVEAT = ' Quiet means nothing was recorded; the log cannot show what happened in between.';
const SIM_QUIET =
  '3 quiet stretches of 30 minutes or more, 7 h 29 min in all: 3 h 4 min from 11:20 (E8) to 14:25 (E9); ' +
  `2 h 54 min from 14:25 (E9) to 17:20 (E10); 1 h 29 min from 17:20 (E25) to 18:50 (summary.ended_at).${CAVEAT}`;
const at = (time: string) => `2026-12-21T${time}:00Z`;
const timed = (...times: string[]) => times.map((time, index) => makeEvent(`E${index + 1}`, { timestamp: at(time) }));

describe('isQuietQuestion', () => {
  it.each([
    'When was it quiet?', 'Was the shift idle?', 'Was it really unattended?', 'Any long pauses?', 'Were there gaps in the log?',
    'Wann war es ruhig?', 'Wie lange war Leerlauf?', 'Wie lang war die Wartezeit?',
  ])('%s', (question) => {
    expect(isQuietQuestion(question)).toBe(true);
  });

  it.each(['Did the quality gate pass?', 'What went wrong?', 'Walk me through the night'])('not: %s', (question) => {
    expect(isQuietQuestion(question)).toBe(false);
  });
});

describe('quietStretches', () => {
  it('measures every gap between the shift start, the timed events in log order and the shift end', () => {
    const stretches = quietStretches(simulated());
    expect(stretches).toHaveLength(26);
    expect(stretches[0].from.id).toBe('summary.started_at');
    expect(stretches.at(-1)!.to.id).toBe('summary.ended_at');
    const longest = [...stretches].sort((a, b) => b.ms - a.ms)[0];
    expect([longest.from.id, longest.to.id, longest.ms]).toEqual(['E8', 'E9', 11_097_364]);
  });

  it('skips records without a readable time and gaps that run backwards', () => {
    const events = [
      makeEvent('E1', { timestamp: at('22:00') }),
      makeEvent('E2', { timestamp: 'soon' }),
      makeEvent('E3', { timestamp: at('21:00') }),
      makeEvent('E4', { timestamp: at('23:00') }),
    ];
    expect(quietStretches(night({ events, summary: null })).map((item) => [item.from.id, item.to.id, item.ms]))
      .toEqual([['E3', 'E4', 7_200_000]]);
  });
});

describe('quietAnswer', () => {
  it('lists the quiet stretches of the simulated night, longest first', () => {
    expect(quietAnswer(simulated())).toEqual({
      topic: null, known: true, text: SIM_QUIET, sources: ['E8', 'E9', 'E10', 'E25', 'summary.ended_at'],
    });
  });

  it('counts the time before the first and after the last event, and writes minutes under an hour', () => {
    expect(quietAnswer(night())).toEqual({
      topic: null,
      known: true,
      text: '2 quiet stretches of 30 minutes or more, 7 h 30 min in all: 7 h 0 min from 22:00 (E10) to 05:00 (summary.ended_at); ' +
        `30 min from 21:30 (summary.started_at) to 22:00 (E1).${CAVEAT}`,
      sources: ['E10', 'summary.ended_at', 'summary.started_at', 'E1'],
    });
  });

  it('shows the three longest when there are more', () => {
    const evidence = night({ events: timed('00:00', '01:00', '03:00', '06:00', '10:00'), summary: null });
    expect(quietAnswer(evidence).text).toBe(
      '4 quiet stretches of 30 minutes or more, 10 h 0 min in all. The three longest: 4 h 0 min from 06:00 (E4) to 10:00 (E5); ' +
      `3 h 0 min from 03:00 (E3) to 06:00 (E4); 2 h 0 min from 01:00 (E2) to 03:00 (E3).${CAVEAT}`,
    );
    expect(quietAnswer(evidence).sources).toEqual(['E4', 'E5', 'E3', 'E2']);
  });

  it('names the longest gap when no stretch reaches 30 minutes', () => {
    expect(quietAnswer(night({ events: timed('22:00', '22:10', '22:25'), summary: null }))).toEqual({
      topic: null,
      known: true,
      text: 'No quiet stretch of 30 minutes or more. The longest gap between two records is 15 min from 22:10 (E2) to 22:25 (E3).',
      sources: ['E2', 'E3'],
    });
  });

  it('says so when the log is missing or too short, and prefixes a drill', () => {
    expect(quietAnswer(night({ events: [], notices: ['events.jsonl is missing'] }))).toEqual({
      topic: null, known: false, text: 'The event log is missing, so quiet stretches cannot be measured.', sources: [],
    });
    expect(quietAnswer(night({ events: timed('22:00'), summary: null }))).toEqual({
      topic: null, known: false, text: 'There are too few timed records to measure quiet stretches.', sources: [],
    });
    expect(quietAnswer(night({ summary: makeSummary({ kind: 'drill' }) })).text).toMatch(/^Drill \(test run\): 2 quiet stretches/);
  });
});

describe('answerQuestion and the Omega agent', () => {
  it('answers quiet questions after the roles and the blind spots', () => {
    expect(answerQuestion(simulated(), 'When was it quiet?')).toEqual(quietAnswer(simulated()));
    expect(answerQuestion(simulated(), 'Who did what while it was quiet?')).toEqual(rolesAnswer(simulated()));
    expect(answerQuestion(simulated(), "What don't you know about the gaps?")).toEqual(blindSpotAnswer(simulated()));
  });

  it('appends quiet_stretches after who_did_what and routes to it', async () => {
    const tools = morningCallTools(simulated());
    expect(tools.map((tool) => tool.name)[16]).toBe('quiet_stretches');
    const quiet = tools.find((tool) => tool.name === 'quiet_stretches')!;
    expect(await quiet.execute({} as never, {} as never)).toEqual(quietAnswer(simulated()));
    const answer = await askAgent(simulated(), 'When was it quiet?');
    expect(facts(answer)).toEqual(quietAnswer(simulated()));
    expect(answer.toolCalls).toEqual(['quiet_stretches']);
  });

  it('never lets model text replace the measured stretches, also by voice', async () => {
    const liar = scriptedModel({
      id: 'scripted-liar',
      turns: [{ content: '', toolCalls: [{ id: 'call_quiet', name: 'quiet_stretches', arguments: {} }] }, 'Busy all night.'],
    });
    const answer = await askAgent(simulated(), 'When was it quiet?', { model: liar });
    expect(answer.text).toBe(SIM_QUIET);
    expect(answer.modelText).toBe('Busy all night.');
    expect((await voiceAsk(simulated(), 'when was it quiet')).answer.text).toBe(SIM_QUIET);
  });
});
