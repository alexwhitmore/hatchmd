// Small helpers for the sync engine

/** Two reads of a file are the same bytes (both missing counts) */
export function sameBytes(a: Uint8Array | undefined, b: Uint8Array | undefined): boolean {
  if (!a || !b) return a === b
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * Runs fn over items, n at a time. When one fails, no new item starts, and the error comes out only
 * once the ones already running have finished: a failed sync must not keep writing files in the
 * background while the next one runs (the sync simulation found that, sync.sim.test.ts)
 */
export async function pool<T>(items: T[], n: number, fn: (item: T) => Promise<void>) {
  let i = 0
  let failed = false
  const worker = async () => {
    while (i < items.length && !failed) {
      try {
        await fn(items[i++]!)
      } catch (e) {
        failed = true
        throw e
      }
    }
  }
  const results = await Promise.allSettled(Array.from({ length: Math.min(n, items.length) }, worker))
  const err = results.find((r) => r.status === 'rejected')
  if (err) throw err.reason
}
