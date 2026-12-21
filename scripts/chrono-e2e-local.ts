import { mkdirSync, mkdtempSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ChronoWorker } from '../src/chrono.js';
import { runItem } from '../src/workflow.js';

const tirion = process.env.NIGHTSHIFT_TIRION;
if (!tirion || !tirion.startsWith('/') || tirion.split('/').pop() !== 'tirion') throw Error('NIGHTSHIFT_TIRION must point to the real Tirion binary');
mkdirSync('.nightshift', { recursive: true, mode: 0o700 });
const dir = resolve(mkdtempSync(join('.nightshift', 'chrono-e2e-local-')));
console.log(`Local Chrono evidence: ${dir}`);
await runItem(dir, 'chrono-e2e-local', new ChronoWorker(dir, tirion), async (step) => console.log(`Omega: ${step}`));
console.log(`Local Chrono workflow complete: ${dir}`);
