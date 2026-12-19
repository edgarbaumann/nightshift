import { AgentWorkflowRunner, SubagentSupervisor, agentStep, createShellSubagentProfile, defineWorkflow, inputStep, outputStep, toolStep, type AgentWorkflowCheckpoint } from '@future-agi/omega-core';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { expect, test } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load, outcome, save } from '../src/state.js';
import { recovery, runItem, StubWorker } from '../src/workflow.js';

function checkpoint(phase: AgentWorkflowCheckpoint['phase'], done: boolean): AgentWorkflowCheckpoint {
  return { id: 'check', phase, superstep: 1, createdAt: '', completedNodeIds: done ? ['output'] : ['input'], scheduledNodeIds: [], matchedEdgeIds: [], nextNodeIds: [], state: {} };
}

test('Omega 1.5.0 public workflow, subagent and testing exports are available', () => {
  for (const exported of [AgentWorkflowRunner, SubagentSupervisor, agentStep, createShellSubagentProfile, defineWorkflow, inputStep, outputStep, toolStep, scriptedModel]) {
    expect(typeof exported).toBe('function');
  }
});

test('a failed checkpoint with an empty next list is not a completion', () => {
  expect(recovery(checkpoint('failed', false), false)).toBe('resume');
});

test('only a verified terminal checkpoint allows bookkeeping without replay', () => {
  expect(recovery(checkpoint('finished', true), true)).toBe('bookkeeping');
  expect(recovery(checkpoint('after_superstep', true), true)).toBe('bookkeeping');
  expect(() => recovery(checkpoint('finished', true), false)).toThrow();
  expect(() => recovery(checkpoint('finished', false), true)).toThrow();
  expect(() => recovery(checkpoint('waiting', true), true)).toThrow();
});

test('failed fix resumes the same task and reuses the already durable prepare outcome', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-resume-'));
  try {
    await expect(runItem(dir, 'first', { async fix() { throw Error('Interrupted'); } })).rejects.toThrow('not complete');
    const path = join(dir, 'checkpoint.json');
    expect(load<{ checkpoint: AgentWorkflowCheckpoint }>(path)?.checkpoint.phase).toBe('failed');
    expect(outcome(dir, 'prepare')).toBe('fixture-ready');
    expect(outcome(dir, 'fix')).toBeUndefined();
    expect(load(join(dir, 'done.json'))).toBeUndefined();
    await expect(runItem(dir, 'different', new StubWorker())).rejects.toThrow('identity mismatch');
    await runItem(dir, 'first', new StubWorker(), async (step) => {
      if (step === 'prepare') throw Error('Prepare was replayed');
    });
    expect(load(join(dir, 'done.json'))).toEqual({ result: 'offline-complete' });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a blocked fixture gate never finalizes the work', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-blocked-'));
  try {
    const revision = 'a'.repeat(40);
    const worker = { async fix() { return revision; }, async test() { return `passed:${revision}`; },
      async gate() { return 'fixture-gate-block'; } };
    await expect(runItem(dir, 'blocked', worker)).rejects.toThrow('not complete');
    expect(outcome(dir, 'publish')).toBe('blocked-offline');
    expect(outcome(dir, 'gate')).toBe('fixture-gate-block');
    expect(outcome(dir, 'finalize')).toBeUndefined();
    expect(load(join(dir, 'done.json'))).toBeUndefined();
    save(join(dir, 'done.json'), { result: 'offline-complete' });
    await expect(runItem(dir, 'blocked', worker)).rejects.toThrow('without terminal checkpoint');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
