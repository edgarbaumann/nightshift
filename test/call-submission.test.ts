import { describe, expect, it } from 'vitest';
import { answerQuestion, buildBriefing, loadRunEvidence, renderCallPage } from '../src/call/index.js';

const run = () => loadRunEvidence('runs/chrono-scoring');

describe('the qualifying run in Morning Call', () => {
  it('leads with the computed result and the limits, without reading the historical reporter quote', () => {
    const briefing = buildBriefing(run());
    expect(briefing.text).toMatch(/^46 of 48 repairs tested and accepted, 2 failed\./);
    expect(briefing.sentences[1]).toBe('No repairs were pushed, so the repair quality gate did not run.');
    expect(briefing.words).toBeLessThanOrEqual(60);
    expect(briefing.text).not.toContain('Die Schicht reparierte');
    expect(briefing.text).toContain('Task 6: Offline subprocess failed.');
    expect(briefing.text).toContain('Task 43: Chrono diff is outside the allowlist.');
  });

  it('labels both failures by task number and retains IDs in the event details', () => {
    const evidence = run();
    const failures = answerQuestion(evidence, 'What went wrong?');
    expect(failures.text).toContain('Task 6: Offline subprocess failed');
    expect(failures.text).toContain('Task 43: Chrono diff is outside the allowlist');
    expect(failures.text).not.toContain('AaKQ');
    expect(answerQuestion(evidence, 'What is E42?').text).toContain('Task 6 (AaKQY8w7KEsU7_AKKv6u)');
  });

  it('identifies the historical text as a quote only under next action, not as the facts', () => {
    const evidence = run();
    const reply = answerQuestion(evidence, 'What should I do next?');
    expect(reply.text).toContain(`“${evidence.summary?.next_action?.text}”`);
    expect(reply.text).toContain('summary.failures');
    expect(reply.sources).toContain('summary.failures');
  });

  it('groups identical blocked gates while retaining evidence behind a disclosure', () => {
    const evidence = run();
    const reply = answerQuestion(evidence, 'Did the quality gate pass?');
    expect(reply.text).toBe('46 tasks: quality gate not run, blocked.');
    expect(reply.sources).toHaveLength(46);
    const briefing = buildBriefing(evidence);
    const page = renderCallPage(evidence, briefing);
    expect(page).toContain(`Sources: ${briefing.sources.slice(0, 5).join(', ')}</p><details>`);
    expect(page).toContain(`<summary>Show all sources</summary><p>${briefing.sources.slice(5).join(', ')}</p>`);
  });
});
