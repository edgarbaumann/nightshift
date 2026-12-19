import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// A lightweight worktree check, not a credential validator or history scanner.
const suspiciousPath = /(?:^|\/)(?:\.nightshift(?:\/|$)|\.env(?:$|\.(?!example$)))/i;
const keyFile = /\.(?:pem|key)$/i;
const suspiciousText = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,}|sk-[A-Za-z0-9_-]{30,})\b/;
export function checkSecrets(cwd = process.cwd()) {
  const paths = execFileSync('/usr/bin/git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd, encoding: 'utf8' }).split('\0').filter(Boolean);
  let count = 0;
  for (const path of new Set(paths)) {
    const file = join(cwd, path);
    const stat = lstatSync(file, { throwIfNoEntry: false });
    if (suspiciousPath.test(path) || keyFile.test(path) || stat?.isSymbolicLink() ||
      (stat?.isFile() && suspiciousText.test(readFileSync(file, 'utf8')))) count++;
  }
  if (count) console.error(`Secret hygiene: ${count} suspicious files or paths; no contents printed.`);
  else console.log('Secret hygiene: no matches in the tracked and unignored worktree files.');
  return count ? 1 : 0;
}

if (import.meta.main) process.exitCode = checkSecrets();
