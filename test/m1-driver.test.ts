import { expect, test, vi } from 'vitest';

// Run the actual driver under coverage; it exercises real child process recovery.
test('M1 driver verifies exactly-once fixture work across a hard stop', async () => {
  const log = vi.spyOn(console, 'log');
  try {
    await import('../scripts/plug-test.js');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('committed repairs=1'));
  } finally { log.mockRestore(); }
}, 45_000);
