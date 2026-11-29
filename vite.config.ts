import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  // Shared drives go through the relay: `npm run relay` beside the dev server.
  server: { port: 5273, proxy: { '/room': { target: 'http://127.0.0.1:8787', ws: true } } },
  preview: { port: 5274 },
  worker: { format: 'es' },
  // World-building tests take seconds each and slow down further when agents share the Mac.
  test: { testTimeout: 60_000, hookTimeout: 60_000, include: ['tests/**/*.test.ts'] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 900,
  },
});
