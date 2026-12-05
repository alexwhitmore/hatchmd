/**
 * Runs async work one at a time per key (a vault, a site). Writes upload
 * bytes and then commit rows; holding the key across both keeps a blob from
 * being collected between the upload and the commit that points at it.
 */
export function keyedLock() {
  const tails = new Map<string, Promise<unknown>>()
  return {
    run<T>(key: string, fn: () => Promise<T>): Promise<T> {
      const prev = tails.get(key) ?? Promise.resolve()
      const next = prev.then(fn, fn)
      const tail = next.catch(() => {})
      tails.set(key, tail)
      void tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key)
      })
      return next
    },
  }
}
