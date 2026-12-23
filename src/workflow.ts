import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, defineWorkflow, inputStep, outputStep, toolStep, type AgentWorkflowCheckpoint, type ToolDefinition } from '@future-agi/omega-core';
import { scriptedModel } from '@future-agi/omega-core/testing';
import { effect, load, outcome, save, stepLine, steps, type Step } from './state.js';
import { SonarFindingCheckFailed } from './sonar-live.js';

export interface Worker {
  fix(): Promise<string>;
  version?: string;
  prepare?(): Promise<string>;
  test?(revision: string): Promise<string>;
  gate?(revision: string): Promise<string>;
  review?: (revision: string) => Promise<string>;
}

const repair = 'fixture: normalized whitespace';
export class StubWorker implements Worker {
  async fix() { return repair; }
}

type Snapshot = { version: string; omegaRunId: string; checkpoint: AgentWorkflowCheckpoint };

export function recovery(checkpoint: AgentWorkflowCheckpoint, verified: boolean) {
  if (checkpoint.phase === 'waiting') throw Error('Waiting checkpoint requires review');
  if (checkpoint.phase === 'failed') return 'resume'; // All M1 effects are replay-safe.
  if (checkpoint.nextNodeIds.length !== 0 && checkpoint.phase === 'after_superstep') return 'resume';
  if (checkpoint.nextNodeIds.length === 0 && verified && checkpoint.completedNodeIds.includes('output')) return 'bookkeeping';
  throw Error('Checkpoint has no verified terminal outcome');
}

export async function runItem(dir: string, task: string, worker: Worker, onStart?: (step: Step) => Promise<void>) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, 'checkpoint.json');
  const snapshot = load<Snapshot>(path);
  const version = worker.version ?? 'm1-v1';
  const revision = () => outcome(dir, 'fix');
  const tested = () => worker.test
    ? /^[a-f0-9]{40}$/.test(revision() ?? '') && outcome(dir, 'test') === `passed:${revision()}`
    : revision() === repair && outcome(dir, 'test') === 'passed';
  const verified = () => tested() && outcome(dir, 'verify') === 'accept' &&
    outcome(dir, 'publish') === 'blocked-offline' && (!worker.gate || outcome(dir, 'gate') === 'fixture-gate-pass') &&
    outcome(dir, 'finalize') === 'offline-complete';
  const recover = snapshot && (() => {
    if (snapshot.version !== version || snapshot.checkpoint.state.input !== task) throw Error('Checkpoint identity mismatch');
    return recovery(snapshot.checkpoint, verified());
  })();
  const done = join(dir, 'done.json');
  if (recover === 'bookkeeping') {
    if (load(done) === undefined) save(done, { result: 'offline-complete' });
    return;
  }
  if (load(done) !== undefined) throw Error('Completion without terminal checkpoint');

  const model = scriptedModel({ turns: ['accept'] });
  const providers = new ProviderRegistry();
  providers.register(model);
  const verifier = new OmegaRuntime({ providers, journal: false });
  let sonarFailure: SonarFindingCheckFailed | undefined;
  const perform: Record<Step, () => Promise<string>> = {
    prepare: async () => {
      try { return await (worker.prepare?.() ?? 'fixture-ready'); }
      catch (error) {
        if (error instanceof SonarFindingCheckFailed) sonarFailure = error;
        throw error;
      }
    },
    fix: () => worker.fix(),
    test: async () => {
      const candidate = revision();
      if (worker.test && candidate) return worker.test(candidate);
      if (outcome(dir, 'fix') !== repair) throw Error('Fixture test failed');
      return 'passed';
    },
    verify: async () => {
      if (!tested()) throw Error('Missing fixture test');
      if (worker.review) {
        const decision = await worker.review(revision()!);
        if (decision !== 'accept') throw Error(`Candidate rejected (${decision})`);
        return decision;
      }
      const answer = await verifier.run({ id: 'm1-verifier', name: 'M1 verifier', model: model.id, instructions: 'Verify the offline fixture.' }, { input: 'Fixture test passed.' });
      if (answer.content !== 'accept') throw Error('Fixture rejected');
      return answer.content;
    },
    publish: async () => 'blocked-offline',
    gate: async () => worker.gate ? worker.gate(revision() ?? '') : 'blocked-offline',
    finalize: async () => {
      if (worker.gate && outcome(dir, 'gate') !== 'fixture-gate-pass') throw Error('Fixture gate blocked');
      return 'offline-complete';
    },
  };
  const runtime = new OmegaRuntime({ journal: false });
  const nodes = steps.map((step) => {
    const tool: ToolDefinition = {
      name: step,
      description: `Run the offline ${step} step`,
      inputSchema: { type: 'object', additionalProperties: false },
      annotations: { idempotent: true, risk: 'low' },
      async execute() {
        if (outcome(dir, step) !== undefined) {
          console.log(stepLine(step, 'reused'));
        } else {
          console.log(stepLine(step, 'started'));
        }
        const result = await effect(dir, step, async () => {
          await onStart?.(step);
          return perform[step]();
        });
        console.log(stepLine(step, 'finished'));
        return result;
      },
    };
    runtime.tools.register(tool);
    return toolStep(step, tool.name, { arguments: {} });
  });
  const { workflow } = defineWorkflow({ name: worker.version ? 'Nightshift M2 local' : 'Nightshift M1', version, steps: [inputStep('input'), ...nodes, outputStep('output')] });
  let persistenceError = false;
  const runner = new AgentWorkflowRunner({
    runtime,
    journal: false,
    onEvent(event) {
      if (persistenceError) throw Error('Checkpoint persistence failed');
      if (event.kind === 'workflow.checkpointed' && event.checkpoint) {
        try { save(path, { version, omegaRunId: event.workflowRunId, checkpoint: event.checkpoint }, true); }
        catch (error) { persistenceError = true; throw error; }
      }
    },
  });
  const result = snapshot
    ? await runner.resume(workflow, { input: task }, { checkpoint: snapshot.checkpoint })
    : await runner.run(workflow, { input: task });
  if (persistenceError) throw Error('Workflow not complete');
  if (result.status !== 'succeeded' || !verified()) throw sonarFailure ?? Error('Workflow not complete');
  const terminal = load<Snapshot>(path);
  if (!terminal || recovery(terminal.checkpoint, true) !== 'bookkeeping') throw Error('Missing terminal checkpoint');
  save(done, { result: 'offline-complete' });
}
