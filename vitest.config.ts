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
      'scripts/docs-site/*.test.ts',
    ],
    environment: 'node',
  },
})
