import { AgentWorkflowRunner, SubagentSupervisor, agentStep, createShellSubagentProfile, defineWorkflow, inputStep, outputStep, toolStep, type AgentWorkflowCheckpoint } from '@future-agi/omega-core';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { expect, test } from 'vitest';
import { recovery } from '../src/workflow.js';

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
