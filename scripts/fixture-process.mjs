import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';

const [phase, mode, ...args] = process.argv.slice(2);
let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
if (!prompt) throw Error('Missing stdin');
const get = (flag) => args[args.indexOf(flag) + 1];
const fix = phase === 'fix';
const workspace = fix ? get('--cd') : args[0];
const result = fix ? get('--result-file') : args[1];
if (fix && (get('--prompt') !== '-' || get('--timeout') !== '900' || !args.includes('--no-subagents') || args.some((arg) => arg.startsWith('--allow-network')))) throw Error('Unsafe fixture invocation');
const file = join(workspace, 'fixture.mjs');
const before = 'export const parse = (input) => parseInt(input, 10);\n';
const after = 'export const parse = (input) => Number.parseInt(input, 10);\n';
console.log(`fixture ${phase} in flight`);
if (mode === 'pause') for (;;) await setTimeout(1000);
if (mode === 'slow') await setTimeout(121_000);
if (fix) {
  if (readFileSync(file, 'utf8') !== before || !prompt.includes('typescript:S7773')) throw Error('Unexpected fixture package');
  writeFileSync(file, after);
} else if (readFileSync(file, 'utf8') !== after) throw Error('Wrong candidate');
writeFileSync(result, JSON.stringify({ fixture: true, outcome: { status: 'completed' } }), { flag: 'wx', mode: 0o600 });
