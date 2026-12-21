import { isDirectory, type ReportOutput } from '../report/write.js';
import { answerQuestion, formatAnswer } from './answer.js';
import { loadRunEvidence } from './evidence.js';

export function runMorningCall(args: string[], out: ReportOutput): number {
  const [command, runDir] = args;
  const question = args.slice(2).join(' ').trim();
  if (command !== 'ask' || !runDir || !question) {
    out.error('Usage: morning-call ask <run-dir> <question>');
    return 2;
  }
  if (!isDirectory(runDir)) {
    out.error(`Run directory not found: ${runDir}`);
    return 1;
  }
  const evidence = loadRunEvidence(runDir);
  for (const notice of evidence.notices) out.error(notice);
  out.log(formatAnswer(answerQuestion(evidence, question)));
  return 0;
}
