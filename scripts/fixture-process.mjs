import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';

export async function runFixture([phase, mode, ...args], input, delay = setTimeout) {
  let prompt = '';
  for await (const chunk of input) prompt += chunk;
  if (!prompt) throw Error('Missing stdin');
  if (phase !== 'fix' && phase !== 'test') throw Error('Unknown fixture phase');
  const get = (flag) => {
    const index = args.indexOf(flag);
    return index === -1 ? undefined : args[index + 1];
  };
  const fix = phase === 'fix';
  const workspace = fix ? get('--cd') : args[0];
  const result = fix ? get('--result-file') : args[1];
  if (!workspace || !result) throw Error('Missing fixture paths');
  if (fix && (get('--prompt') !== '-' || get('--timeout') !== '900' || !args.includes('--no-subagents') || args.some((arg) => arg.startsWith('--allow-network')))) throw Error('Unsafe fixture invocation');
  if (fix && mode === 'chrono') {
    const file = join(workspace, 'src/locales/ko/constants.ts');
    const original = readFileSync(file, 'utf8');
    if (!prompt.includes('AaKQY8sqKEsU7_AKKv5O') || original.split('return parseInt(text);').length !== 2) throw Error('Unexpected Chrono fixture');
    writeFileSync(file, original.replace('return parseInt(text);', 'return Number.parseInt(text);'));
    writeFileSync(result, JSON.stringify({ fixture: true, outcome: { status: 'completed' } }), { flag: 'wx', mode: 0o600 });
    return;
  }
  const file = join(workspace, 'fixture.mjs');
  const before = 'export const parse = (input) => parseInt(input, 10);\n';
  const after = 'export const parse = (input) => Number.parseInt(input, 10);\n';
  console.log(`fixture ${phase} in flight`);
  if (mode === 'pause') {
    await delay(30_000);
    throw Error('Drill expired before interruption');
  }
  if (mode === 'slow') await delay(121_000);
  if (fix) {
    if (readFileSync(file, 'utf8') !== before || !prompt.includes('typescript:S7773')) throw Error('Unexpected fixture package');
    writeFileSync(file, after);
  } else if (readFileSync(file, 'utf8') !== after) throw Error('Wrong candidate');
  writeFileSync(result, JSON.stringify({ fixture: true, outcome: { status: 'completed' } }), { flag: 'wx', mode: 0o600 });
}

if (import.meta.main) await runFixture(process.argv.slice(2), process.stdin);
