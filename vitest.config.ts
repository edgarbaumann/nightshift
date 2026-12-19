import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.{ts,mjs}'],
    coverage: { include: ['src/**/*.ts', 'scripts/**/*.{ts,mjs}'] },
  },
});
