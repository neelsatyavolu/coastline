import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  server: { port: 5273 },
  preview: { port: 5274 },
  worker: { format: 'es' },
  // World-building tests take seconds each and slow down further when agents share the Mac.
  test: { testTimeout: 60_000, hookTimeout: 60_000, include: ['tests/**/*.test.ts'] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
});
