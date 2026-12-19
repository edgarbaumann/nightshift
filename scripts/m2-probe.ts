import { randomUUID } from 'node:crypto';
import { probeTirion } from '../src/m2-process.js';
import { caseDir } from '../src/state.js';

const [executable, ...rest] = process.argv.slice(2);
if (!executable || rest.length) throw Error('Usage: npm run m2-probe -- /absolute/path/to/tirion');
try {
  await probeTirion(executable, caseDir(`m2-probe-${randomUUID()}`));
  console.log('PASS: installed Tirion --help ran through Omega; required headless options are present. No session started.');
} catch {
  console.error('Tirion capability probe failed; no repair session started.');
  process.exitCode = 1;
}
