import { execFileSync } from 'node:child_process';
import ts from 'typescript';
import { chronoAgentRequests, chronoScoringLimitUsd, chronoAzureMaxRequests, chronoModel, maxReservationUsd } from './azure-local.js';
import { chronoBase, chronoEdit, type ChronoFinding } from './chrono.js';
import { validateShiftPlan, type ShiftPlan } from './shift.js';

export const chronoRequestCents = Math.round(maxReservationUsd(chronoModel) * 100);
export const chronoMaxTaskCents = chronoRequestCents * (chronoAzureMaxRequests + chronoAgentRequests);
export const chronoLimitCents = Math.round(chronoScoringLimitUsd * 100);
type SonarFinding = ChronoFinding & { rule: string; status: string };

export function planChronoQueue(input: unknown): ShiftPlan {
  const source = input as { project?: string; branch?: string; findings?: SonarFinding[] } | null;
  if (source?.project !== 'edgarbaumann_nightshift-chrono' || source.branch !== 'master' || !Array.isArray(source.findings) ||
      source.findings.length < 3 || !source.findings.every(task => task?.rule === 'typescript:S7773' && ['OPEN', 'CONFIRMED'].includes(task.status))) {
    throw Error('Need at least three confirmed open S7773 findings for the Chrono fork (master)');
  }
  if (source.findings.length * chronoMaxTaskCents + chronoRequestCents > chronoLimitCents) throw Error('Queue and reporter exceed the shared Azure budget at maximum cost');
  const tasks = source.findings.map(({ id, base, file, line, column, parser }) => ({ id, base, file, line, column, parser }));
  const plan: ShiftPlan = { mode: 'chrono-azure', tasks, lateFrom: tasks.length - 2 };
  validateShiftPlan(plan);
  if (new Set(tasks.map(task => `${task.file}:${task.line}:${task.column}`)).size !== tasks.length ||
      new Set(tasks.map(task => task.base)).size !== 1) throw Error('Queue must use distinct locations on one analysed revision');
  return plan;
}

export function checkChronoCall(original: string, task: ChronoFinding): void {
  chronoEdit(original, task);
  const path = '/chrono-preflight.ts';
  const options = { noResolve: true, types: [], target: ts.ScriptTarget.ES2022 };
  const host = ts.createCompilerHost(options);
  const read = host.getSourceFile.bind(host);
  const file = ts.createSourceFile(path, original, options.target, true);
  host.getSourceFile = (name, language, onError, create) => name === path ? file : read(name, language, onError, create);
  const checker = ts.createProgram([path], options, host).getTypeChecker();
  const offset = file.getPositionOfLineAndCharacter(task.line - 1, task.column - 1);
  let eligible = false;
  const builtIn = (symbol?: ts.Symbol) => Boolean(symbol?.declarations?.length && symbol.declarations.every(node =>
    node.getSourceFile().isDeclarationFile && /\/lib\.[^/]+\.d\.ts$/.test(node.getSourceFile().fileName)));
  function visit(node: ts.Node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.getStart(file) === offset) {
      eligible = builtIn(checker.getSymbolAtLocation(node.expression)) &&
        builtIn(checker.resolveName('Number', node, ts.SymbolFlags.Value, false));
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  if (!eligible) throw Error(`Finding ${task.id} is not an eligible global parser call`);
}

export function checkChronoQueue(plan: ShiftPlan): void {
  const show = (revision: string, path: string) => execFileSync('/usr/bin/git', ['-C', '../chrono', 'show', `${revision}:${path}`],
    { encoding: 'utf8', timeout: 15_000, maxBuffer: 8 * 1024 * 1024 });
  if (show(plan.tasks[0].base, 'package-lock.json') !== show(chronoBase, 'package-lock.json')) {
    throw Error('Chrono queue does not match the pinned offline dependency lock');
  }
  for (const task of plan.tasks) checkChronoCall(show(task.base, task.file), task);
}
