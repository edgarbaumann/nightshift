import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { checkSecrets } from '../scripts/check-secrets.js';
import { runProbe } from '../scripts/m2-probe.js';
import { tirionArgs } from '../src/m2-process.js';

test('secret hygiene flags unsafe names, symlinks and token-shaped content without exposing it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-hygiene-'));
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    execFileSync('/usr/bin/git', ['init', '-q', '--template=', dir]);
    writeFileSync(join(dir, '.env.example'), 'TOKEN=\n');
    writeFileSync(join(dir, 'safe.txt'), 'ordinary text\n');
    expect(checkSecrets(dir)).toBe(0);
    writeFileSync(join(dir, '.env.dev'), 'TOKEN=\n');
    writeFileSync(join(dir, 'example.key'), 'fake\n');
    const token = ['ghp', 'x'.repeat(32)].join('_');
    writeFileSync(join(dir, 'ordinary.txt'), token);
    symlinkSync('safe.txt', join(dir, 'link'));
    expect(checkSecrets(dir)).toBe(1);
    expect(error.mock.calls).toEqual([['Secret hygiene: 4 suspicious files or paths; no contents printed.']]);
  } finally { error.mockRestore(); log.mockRestore(); rmSync(dir, { recursive: true, force: true }); }
});

test('capability probe only invokes --help and rejects incomplete help', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-probe-'));
  const path = join(dir, 'tirion');
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await expect(runProbe([])).rejects.toThrow('Usage');
    expect(await runProbe(['relative/tirion'])).toBe(1);
    writeFileSync(path, '#!/bin/sh\ntest "$#" = 1 && test "$1" = --help\n', { mode: 0o700 });
    expect(await runProbe([path])).toBe(1);
    const help = tirionArgs('work', 'result').join(' ');
    writeFileSync(path, `#!/bin/sh\ntest "$#" = 1 && test "$1" = --help && printf '%s\\n' '${help}'\n`);
    expect(await runProbe([path])).toBe(0);
  } finally { log.mockRestore(); error.mockRestore(); rmSync(dir, { recursive: true, force: true }); }
}, 15_000);
