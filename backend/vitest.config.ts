import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.{test,spec}.ts'],
    exclude: ['dist/**', 'node_modules/**', '.git/**'],
    // Whatever the terminal has set: a leftover NODE_ENV=production makes tests fail
    env: { NODE_ENV: 'test' },
    // TEST-11: fills in missing env vars (never overrides .env) so tests start without a .env
    setupFiles: ['src/test/env-defaults.ts'],
  },
});

