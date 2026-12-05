/**
 * Try something again after a growing, randomized wait. One helper for every
 * retry in Hatch, so they all back off the same way and all stop when asked:
 *
 *   const res = await retry(() => fetch(url), { tries: 3, signal, when: (e) => e instanceof TypeError })
 *
 * Waits double from `base` up to `max`, with "full jitter" (a random wait
 * between zero and that), so clients that failed together don't all come back
 * at the same moment. An aborted signal stops the waiting and throws its reason.
 */
export interface RetryOptions {
  /** Attempts in all, including the first. 3 by default. */
  tries?: number
  /** The longest first wait, in ms. 200 by default. */
  base?: number
  /** The longest any wait gets, in ms. 5 seconds by default. */
  max?: number
  /** Whether this error is worth another try. Every error by default. */
  when?: (error: unknown, attempt: number) => boolean
  signal?: AbortSignal
  /** For tests: the random number source and the wait */
  random?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
}

export async function retry<T>(run: (attempt: number) => Promise<T>, o: RetryOptions = {}): Promise<T> {
  const tries = Math.max(1, o.tries ?? 3)
  const sleep = o.sleep ?? wait
  for (let attempt = 1; ; attempt++) {
    o.signal?.throwIfAborted()
    try {
      return await run(attempt)
    } catch (e) {
      if (attempt >= tries || !(o.when?.(e, attempt) ?? true)) throw e
      await sleep(backoff(attempt, o), o.signal)
    }
  }
}

/** How long to wait after a failed attempt (1 for the first) */
export function backoff(attempt: number, o: Pick<RetryOptions, 'base' | 'max' | 'random'> = {}): number {
  const cap = Math.min(o.max ?? 5000, (o.base ?? 200) * 2 ** (attempt - 1))
  return Math.round((o.random ?? Math.random)() * cap)
}

function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason as Error)
      return
    }
    const t = setTimeout(done, ms)
    function done() {
      signal?.removeEventListener('abort', stop)
      resolve()
    }
    function stop() {
      clearTimeout(t)
      reject(signal?.reason as Error)
    }
    signal?.addEventListener('abort', stop, { once: true })
  })
}
