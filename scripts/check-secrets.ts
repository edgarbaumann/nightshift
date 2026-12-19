import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';

// A lightweight worktree check, not a credential validator or history scanner.
const paths = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0').filter(Boolean);
const suspiciousPath = /(?:^|\/)(?:\.nightshift(?:\/|$)|\.env(?:$|\.(?!example$)))|\.(?:pem|key)$/i;
const suspiciousText = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-[A-Za-z0-9_-]{30,})\b/;
let count = 0;
for (const path of new Set(paths)) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (suspiciousPath.test(path) || stat?.isSymbolicLink() ||
    (stat?.isFile() && suspiciousText.test(readFileSync(path, 'utf8')))) count++;
}
if (count) {
  console.error(`Secret hygiene: ${count} suspicious files or paths; no contents printed.`);
  process.exitCode = 1;
} else {
  console.log('Secret hygiene: no matches in the tracked and unignored worktree files.');
}
