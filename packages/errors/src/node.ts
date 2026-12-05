import { createReporter, type Reporter, type ReporterOptions } from './index.ts'

/**
 * Reports errors nobody caught in a Node process (the server, or Electron's
 * main process). Returns null, and changes nothing, when there's no DSN.
 *
 * - `exit: true` (the server): an uncaught error is reported, then the
 *   process exits as Node would have, so a supervisor restarts it.
 * - `exit: false` (Electron): only watches. Electron keeps its own handling.
 */
export function watchProcess(o: Omit<ReporterOptions, 'dsn'> & { dsn?: string | undefined; exit: boolean }, proc: NodeJS.Process = process): Reporter | null {
  const reporter = createReporter(o)
  if (!reporter) return null
  if (o.exit) {
    // Unhandled rejections arrive here too (Node's default is to throw them)
    proc.on('uncaughtException', (error, origin) => {
      console.error(error)
      reporter.capture(error, { mechanism: origin === 'unhandledRejection' ? 'onunhandledrejection' : 'uncaught' })
      void reporter.flush(2000).finally(() => proc.exit(1))
    })
  } else {
    proc.on('uncaughtExceptionMonitor', (error, origin) => reporter.capture(error, { mechanism: origin === 'unhandledRejection' ? 'onunhandledrejection' : 'uncaught' }))
    proc.on('unhandledRejection', (reason) => {
      console.error('Unhandled rejection:', reason)
      reporter.capture(reason, { mechanism: 'onunhandledrejection' })
    })
  }
  return reporter
}
