import { runCheckCommand } from '../src/report/check.js';

if (import.meta.main) {
  process.exitCode = runCheckCommand(process.argv.slice(2), console.log, console.error);
}
