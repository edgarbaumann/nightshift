import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,mjs}'],
    // Keep subprocess recovery drills from competing with other test workers.
    maxWorkers: 1,
    coverage: { include: ['src/**/*.ts', 'scripts/**/*.{ts,mjs}'] },
  },
});
