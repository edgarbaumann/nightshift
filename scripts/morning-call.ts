import { runMorningCall } from '../src/call/index.js';

if (import.meta.main) process.exitCode = runMorningCall(process.argv.slice(2), console);
