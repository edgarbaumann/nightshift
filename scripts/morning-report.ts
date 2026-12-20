import { runMorningReport } from '../src/report/index.js';

if (import.meta.main) process.exitCode = runMorningReport(process.argv.slice(2), console);
