import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/**/*.test.ts', 'web/src/**/*.test.tsx'], environment: 'node', testTimeout: 60000 },
});
