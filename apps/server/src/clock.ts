/**
 * The server's one source of the current time. Server code calls `clock.now()`
 * instead of `Date.now()`, so a test can stop or move time with `clock.freeze`
 * and `clock.travel` and check expiry, retention and rate limits without
 * waiting. `scripts/lint.mjs` fails on a `Date.now()` in apps/server.
 */

let offset = 0
let frozen: number | null = null

export const clock = {
  /** Milliseconds since the epoch, as the server sees it */
  now: (): number => frozen ?? Date.now() + offset,
  /** Tests: stop the clock at a moment */
  freeze: (at: number | string = Date.now()) => void (frozen = typeof at === 'string' ? Date.parse(at) : at),
  /** Tests: move the clock by some milliseconds (or days, with `clock.days`) */
  travel: (ms: number) => {
    if (frozen === null) offset += ms
    else frozen += ms
  },
  /** Tests: back to real time */
  reset: () => {
    offset = 0
    frozen = null
  },
  minutes: (n: number) => n * 60_000,
  hours: (n: number) => n * 3_600_000,
  days: (n: number) => n * 86_400_000,
}
