import { defineConfig } from 'vitest/config'

// The gap check's config: it runs this package's oracle files alone, or the one HATCH_ORACLE names
// (scripts/oracle-gaps.mjs sets it). The root config runs them with the rest
export default defineConfig({
  test: { include: [process.env.HATCH_ORACLE ?? 'src/**/*.oracle.test.ts'], environment: 'node' },
})
