import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'apps/team/src/**/*.test.ts',
      'apps/wiki/src/**/*.test.ts',
      'apps/registry/src/**/*.test.ts',
      'apps/server/src/**/*.test.ts',
      'apps/desktop/main/**/*.test.ts',
      'apps/mobile/src/**/*.test.ts',
      'scripts/docs-site/*.test.ts',
      'scripts/lint/*.test.ts',
    ],
    environment: 'node',
    // One process per worker for many test files instead of a fresh one each: the suite takes a third of
    // the time. scripts/vitest-setup.ts puts shared state back as each file starts.
    isolate: false,
    setupFiles: ['scripts/vitest-setup.ts'],
  },
})
