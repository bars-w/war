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
    coverage: { reporter: ['text', 'html'] },
  },
});
