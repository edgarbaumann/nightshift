import { runMain } from '../src/call/index.js';

if (import.meta.main) process.exitCode = await runMain(process.argv.slice(2), console);
