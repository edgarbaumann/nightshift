import { isDirectory, readMorningReportMarkdown } from '../src/report/write.js';

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.length !== 1) {
    console.error('Usage: morning-report-md <run-dir>');
    process.exitCode = 2;
  } else if (!isDirectory(args[0])) {
    console.error('Run directory not found: expected a run directory.');
    process.exitCode = 1;
  } else {
    process.stdout.write(readMorningReportMarkdown(args[0]));
  }
}
