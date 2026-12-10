import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      'packages/**/test/**/*.test.ts',
      'apps/**/test/**/*.test.ts',
      'apps/**/test/**/*.test.tsx',
    ],
    // Coverage instrumentation roughly triples the cost of the heavier
    // integration-style unit tests (Fastify injection, provider SDK imports),
    // so the default 5s per-test limit is too tight for `test:coverage`.
    testTimeout: 15_000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['packages/*/src/**/*.ts', 'apps/web/src/**/*.{ts,tsx}'],
      thresholds: {
        // The shared packages keep the original gate. The web app is reported
        // with its own, lower, gate because it is mostly rendering.
        'packages/**': {
          lines: 80,
          functions: 80,
          branches: 80,
          statements: 80,
        },
        'apps/web/src/**': {
          lines: 25,
          functions: 25,
          branches: 20,
          statements: 25,
        },
        // The deterministic tools are the safety-critical surface: every
        // filter, fallback and failure branch must be exercised.
        'packages/agents-core/src/tools/**': {
          branches: 85,
        },
      },
    },
  },
});
