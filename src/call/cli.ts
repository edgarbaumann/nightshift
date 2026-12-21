import { isDirectory, type ReportOutput } from '../report/write.js';
import { askAgent } from './agent.js';
import { answerQuestion, formatAnswer } from './answer.js';
import { buildBriefing } from './briefing.js';
import { runMorningCallEval } from './evals.js';
import { loadRunEvidence } from './evidence.js';
import { buildFaq } from './faq.js';
import { startMorningCallServer, type MorningCallServer } from './server.js';

const usage = 'Usage: morning-call <ask|agent|brief|serve> <run-dir> [question] [--port N]';

function hasDirectory(runDir: string, out: ReportOutput): boolean {
  if (isDirectory(runDir)) return true;
  out.error(`Run directory not found: ${runDir}`);
  return false;
}

function readInput(runDir: string, out: ReportOutput) {
  const evidence = loadRunEvidence(runDir);
  for (const notice of evidence.notices) out.error(notice);
  return evidence;
}

export function runMorningCall(args: string[], out: ReportOutput): number {
  const [command, runDir, ...words] = args;
  const question = words.join(' ').trim();
  if (command !== 'ask' || !runDir || !question) {
    out.error('Usage: morning-call ask <run-dir> <question>');
    return 2;
  }
  if (!hasDirectory(runDir, out)) return 1;
  out.log(formatAnswer(answerQuestion(readInput(runDir, out), question)));
  return 0;
}

type Command = { name: 'agent'; question: string } | { name: 'brief' } | { name: 'serve'; port: number };

function parseCommand(name: string, args: string[]): Command | null {
  if (name === 'agent') {
    const question = args.join(' ').trim();
    return question ? { name, question } : null;
  }
  if (name === 'brief' && !args.length) return { name };
  if (name !== 'serve') return null;
  if (!args.length) return { name, port: 0 };
  if (args.length !== 2 || args[0] !== '--port' || !/^\d+$/.test(args[1])) return null;
  const port = Number(args[1]);
  return port <= 65535 ? { name, port } : null;
}

async function runReport(args: string[], out: ReportOutput): Promise<number> {
  const [name, runDir] = args;
  if (args.length !== 2 || !runDir) {
    out.error(`Usage: morning-call ${name} <run-dir>`);
    return 2;
  }
  if (!hasDirectory(runDir, out)) return 1;
  const evidence = readInput(runDir, out);
  if (name === 'faq') {
    out.log(await buildFaq(evidence));
    return 0;
  }
  const report = await runMorningCallEval(evidence);
  out.log(report.text);
  for (const { id, reasons } of report.failures) out.log(`  ${id}: ${reasons.join('; ')}`);
  return report.passed ? 0 : 1;
}

export async function runMain(
  args: string[], out: ReportOutput, onServer?: (server: MorningCallServer) => void,
): Promise<number> {
  if (args[0] === 'faq' || args[0] === 'eval') return runReport(args, out);
  if (args[0] === 'ask') return runMorningCall(args, out);
  const [name, runDir, ...rest] = args;
  const command = parseCommand(name, rest);
  if (!runDir || !command) {
    out.error(usage);
    return 2;
  }
  if (!hasDirectory(runDir, out)) return 1;
  if (command.name === 'serve') {
    const server = await startMorningCallServer({ runDir, port: command.port, onNotice: (line) => out.error(line) });
    out.log(`Morning Call is listening on ${server.url}`);
    onServer?.(server);
    return 0;
  }
  const evidence = readInput(runDir, out);
  if (command.name === 'brief') {
    const { text, sources } = buildBriefing(evidence);
    out.log(`${text}\nSources: ${sources.join(', ')}`);
    return 0;
  }
  const answer = await askAgent(evidence, command.question);
  out.log(`${formatAnswer(answer)}\nOmega tools: ${answer.toolCalls.join(', ') || 'none'}`);
  return 0;
}
