import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Each test file boots its own app on a throwaway in-memory database, and
    // the AI is always "not configured" unless a test injects a fake Claude.
    env: {
      PGLITE_DIR: 'memory://',
      ANTHROPIC_API_KEY: '',
      ANTHROPIC_AUTH_TOKEN: '',
      JWT_SECRET: 'test-secret',
    },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
