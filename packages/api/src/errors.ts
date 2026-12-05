/**
 * The one shape every API error has, on every route:
 *
 *   { message: 'No such site', code: 'not-found', retryable: false, requestId: '…' }
 *
 * `message` is for people. `code` is for code: a stable name to branch on.
 * `retryable` says whether the same request could work if sent again later
 * (the server was busy or down, or a rate limit will reset). `requestId` is
 * the X-Request-Id of the request, for support.
 *
 * Routes may use a more specific code (taken-down, plan, unverified). When
 * they don't, the code comes from the status.
 */

/** The code an error gets from its status when its route didn't name one */
export const STATUS_CODES = {
  400: 'bad-input',
  401: 'signed-out',
  403: 'forbidden',
  404: 'not-found',
  405: 'not-allowed',
  409: 'conflict',
  410: 'gone',
  413: 'too-large',
  415: 'bad-input',
  422: 'bad-input',
  429: 'rate-limited',
  500: 'server-error',
  502: 'upstream',
  503: 'unavailable',
  504: 'upstream',
  507: 'storage-full',
} as const satisfies Record<number, string>

export type StatusCode = (typeof STATUS_CODES)[keyof typeof STATUS_CODES]

export function codeFor(status: number): string {
  return (STATUS_CODES as Record<number, string>)[status] ?? (status >= 500 ? 'server-error' : 'bad-input')
}

/** Busy, down or rate limited: the same request may work later. Anything else needs a change first. */
export function isRetryable(status: number): boolean {
  return status === 408 || status === 429 || status === 502 || status === 503 || status === 504
}
