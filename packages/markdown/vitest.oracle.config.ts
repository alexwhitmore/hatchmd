import { defineConfig } from 'vitest/config'

// The gap check's config: it runs this package's oracle files alone. The root config runs them with the rest
export default defineConfig({
  test: { include: ['src/**/*.oracle.test.ts'], environment: 'node' },
})
