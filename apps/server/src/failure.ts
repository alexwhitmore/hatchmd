import type { ContentfulStatusCode } from 'hono/utils/http-status'

/**
 * An expected refusal, thrown from anywhere a request is handled, which the
 * API answers in its one error shape (see @hatch/api errors.ts):
 *
 *   if (!site) throw fail.notFound('No such site')
 *   if (site.takenDown) throw fail.forbidden('This site was taken down', 'taken-down')
 *
 * Anything else thrown is a bug: a 500 with the request id, and a crash report.
 * Returning `c.json({ message }, 404)` still works and gets the same shape, so
 * there's no need to change routes that do.
 */
export class Failure extends Error {
  readonly _tag = 'Failure'
  constructor(
    readonly status: ContentfulStatusCode,
    message: string,
    /** A stable name for clients to branch on. From the status when left out. */
    readonly code?: string,
    /** More for the client, like the current hash in a conflict */
    readonly extra?: Record<string, unknown>,
    /** Seconds until trying again makes sense, sent as Retry-After */
    readonly retryAfter?: number,
  ) {
    super(message)
  }
}

export const fail = {
  input: (message: string, code?: string) => new Failure(400, message, code),
  signedOut: (message = 'Sign in first') => new Failure(401, message),
  forbidden: (message: string, code?: string) => new Failure(403, message, code),
  notFound: (message: string, code?: string) => new Failure(404, message, code),
  conflict: (message: string, code?: string, extra?: Record<string, unknown>) => new Failure(409, message, code, extra),
  tooLarge: (message = 'Too large') => new Failure(413, message),
  rateLimited: (message = 'Too many tries. Wait a little and try again.', retryAfter?: number) => new Failure(429, message, undefined, undefined, retryAfter),
  unavailable: (message: string, retryAfter?: number) => new Failure(503, message, undefined, undefined, retryAfter),
  /** This client is too old for what the request needs */
  upgrade: (message: string) => new Failure(426, message, 'update-needed'),
}
