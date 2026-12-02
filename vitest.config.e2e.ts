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
      // Generous limits so the suites never trip them; security.e2e-spec.ts
      // lowers them to test the 429s.
      RATE_LIMIT: '10000',
      AI_RATE_LIMIT: '10000',
      LOGIN_RATE_LIMIT: '10000',
      UPLOADS_DIR: '.data/test-uploads',
    },
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
