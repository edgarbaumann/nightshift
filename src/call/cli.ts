import { isDirectory, type ReportOutput } from '../report/write.js';
import { askAgent } from './agent.js';
import { answerQuestion, formatAnswer } from './answer.js';
import { loadRunEvidence } from './evidence.js';

function readInput(args: string[], out: ReportOutput, expected: 'ask' | 'agent') {
  const [command, runDir] = args;
  const question = args.slice(2).join(' ').trim();
  if (command !== expected || !runDir || !question) {
    const usage = expected === 'ask' ? 'ask' : '<ask|agent>';
    out.error(`Usage: morning-call ${usage} <run-dir> <question>`);
    return 2;
  }
  if (!isDirectory(runDir)) {
    out.error(`Run directory not found: ${runDir}`);
    return 1;
  }
  const evidence = loadRunEvidence(runDir);
  for (const notice of evidence.notices) out.error(notice);
  return { evidence, question };
}

export function runMorningCall(args: string[], out: ReportOutput): number {
  const input = readInput(args, out, 'ask');
  if (typeof input === 'number') return input;
  out.log(formatAnswer(answerQuestion(input.evidence, input.question)));
  return 0;
}

export async function runMain(args: string[], out: ReportOutput): Promise<number> {
  if (args[0] === 'ask') return runMorningCall(args, out);
  const input = readInput(args, out, 'agent');
  if (typeof input === 'number') return input;
  const answer = await askAgent(input.evidence, input.question);
  out.log(`${formatAnswer(answer)}\nOmega tools: ${answer.toolCalls.join(', ') || 'none'}`);
  return 0;
}
