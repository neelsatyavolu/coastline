import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { testTimeout: 600_000, include: ['tests/bench/**/*.bench.ts'], reporters: ['dot'], silent: false },
});
