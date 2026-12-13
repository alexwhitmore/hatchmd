import { defineConfig } from 'vitest/config'

// The mutation check's tests (scripts/mutation.mjs sets HATCH_MUTATION_TESTS to the tests of the package
// it mutates): every kind of test counts, oracles and laws too, since the question is whether any test notices
export default defineConfig({
  test: {
    include: (process.env.HATCH_MUTATION_TESTS ?? 'packages/text/src/**/*.test.ts').split(','),
    exclude: ['**/node_modules/**', ...(process.env.HATCH_MUTATION_SKIP ?? '').split(',').filter(Boolean)],
    environment: 'node',
    isolate: false,
    testTimeout: 60_000,
    // Tests that time the code ("parses 30,000 links quickly") can't pass with every line counted: they stay
    // in the normal run, which keeps the code fast
    testNamePattern: /^(?!.*\b(quickly|fast)\b)/,
    setupFiles: ['scripts/mutation-setup.ts'],
  },
})
