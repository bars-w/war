import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: {
    __GAMEKIT_TEST__: 'false',
    __GAMEKIT_PLATFORM_ID__: '"web"',
    __GAMEKIT_PLATFORM_CONFIG__: '{}',
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.{ts,js}', 'src/**/*.test.ts'],
    // A seeded full-length match test is CPU-bound; leave headroom on loaded CI/dev machines.
    testTimeout: 30000,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'json-summary'],
      reportsDirectory: 'artifacts/coverage',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/app/main.ts', 'src/app/WarApp.types.ts'],
      // Guards the heavily tested pure model, stores and orchestration without
      // pretending WebGL views/DOM painters have meaningful Node line coverage.
      thresholds: { lines: 40, statements: 40, branches: 45, functions: 45 },
    },
  },
});
