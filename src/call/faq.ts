import { answerQuestion, formatAnswer } from './answer.js';
import { runMorningCallEval } from './evals.js';
import type { RunEvidence } from './evidence.js';
import { quantity } from './facts.js';
import { CALL_QUESTIONS } from './page.js';

export async function buildFaq(evidence: RunEvidence): Promise<string> {
  const run = evidence.summary?.shift_id ?? 'unknown run';
  const count = quantity(CALL_QUESTIONS.length, 'question');
  const heading = `Morning Call · ${run} (${count}, answers from the run evidence only)`;
  const answers = CALL_QUESTIONS.map((question) => {
    const answer = answerQuestion(evidence, question);
    return `Q: ${question}\nA: ${formatAnswer(answer)}`;
  });
  const report = await runMorningCallEval(evidence);
  return [heading, ...answers, report.text].join('\n\n');
}
