import { createReporter, type Reporter, type ReporterOptions } from './index.ts'

/**
 * Reports errors nobody caught in this page: thrown errors (React's included,
 * which it rethrows to the window) and rejected promises nothing handled.
 * Returns null, and listens to nothing, when there's no DSN.
 */
export function watchPage(o: Omit<ReporterOptions, 'dsn'> & { dsn?: string | undefined }, target: Window = window): Reporter | null {
  const reporter = createReporter(o)
  if (!reporter) return null
  target.addEventListener('error', (e) => {
    // No error object means a cross-origin script or a failed resource load: nothing we can use
    if (e.error !== undefined && e.error !== null) reporter.capture(e.error, { mechanism: 'onerror' })
  })
  target.addEventListener('unhandledrejection', (e) => reporter.capture(e.reason, { mechanism: 'onunhandledrejection' }))
  return reporter
}
