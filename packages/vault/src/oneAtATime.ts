/** Runs one call at a time. A call while one runs waits for it, then runs once for everyone who asked */
export function oneAtATime(fn: () => Promise<unknown>): () => Promise<unknown> {
  let running: Promise<unknown> | null = null
  let again: Promise<unknown> | null = null
  const run = (): Promise<unknown> => {
    if (!running) {
      running = fn()
        .catch(() => {})
        .finally(() => (running = null))
      return running
    }
    again ??= running.then(() => {
      again = null
      return run()
    })
    return again
  }
  return run
}
