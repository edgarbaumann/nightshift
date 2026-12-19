import { expect, test, vi } from 'vitest';

// Run the actual drivers under coverage; they in turn exercise real child process recovery.
test('M1 driver verifies exactly-once fixture work across a hard stop', async () => {
  const log = vi.spyOn(console, 'log');
  try {
    await import('../scripts/plug-test.js');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('committed repairs=1'));
  } finally { log.mockRestore(); }
}, 45_000);

test('M2 driver verifies abandoned group cleanup and revision-preserving retries', async () => {
  const log = vi.spyOn(console, 'log');
  try {
    await import('../scripts/m2-drill.js');
    expect(log).toHaveBeenCalledWith('PASS fix: prepare=1, fix starts=2, test starts=1, repair commits=1');
    expect(log).toHaveBeenCalledWith('PASS test: prepare=1, fix starts=1, test starts=2, repair commits=1');
  } finally { log.mockRestore(); }
}, 45_000);
