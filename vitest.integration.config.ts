import { defineConfig } from 'vitest/config';

/**
 * Testcontainers-backed integration suite. It is deliberately separate from the
 * unit suite: Docker must be available, and startup is slower than the normal
 * quality gate. CI runs it in its own job.
 */
export default defineConfig({
  test: {
    include: ['test/integration/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 240_000,
    coverage: { enabled: false },
  },
});
