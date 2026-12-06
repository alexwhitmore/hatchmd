// Runs as each test file starts. Test files share a process (isolate: false in
// vitest.config.ts, about three times faster than a fresh one each), so what a
// file changes in shared state is put back here, as a fresh process would have it.
import { afterAll, vi } from 'vitest'
import { clock } from '../apps/server/src/clock.ts'
import { forgetRateLimits, shareRateLimits } from '../apps/server/src/mail.ts'

clock.reset()
shareRateLimits(null)
forgetRateLimits()

afterAll(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
