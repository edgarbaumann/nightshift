import { randomUUID } from 'node:crypto';
import { probeTirion } from '../src/m2-process.js';
import { caseDir } from '../src/state.js';

export async function runProbe(args: string[]) {
  const [executable, ...rest] = args;
  if (!executable || rest.length) throw Error('Usage: npm run m2-probe -- /absolute/path/to/tirion');
  try {
    await probeTirion(executable, caseDir(`m2-probe-${randomUUID()}`));
    console.log('PASS: installed Tirion --help ran through Omega; required headless options are present. No session started.');
    return 0;
  } catch {
    console.error('Tirion capability probe failed; no repair session started.');
    return 1;
  }
}

if (import.meta.main) process.exitCode = await runProbe(process.argv.slice(2));
