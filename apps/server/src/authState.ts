import type { MiddlewareHandler } from 'hono'
import type { AppEnv } from './features.ts'

/**
 * Where the desktop and phone apps' pages load from: Electron's hatch://app
 * (apps/desktop/main/main.ts), and Capacitor's on iOS and Android. CORS lets
 * them call the API (app.ts) and the relay below vouches for them.
 */
export const APP_ORIGINS: readonly string[] = ['hatch://app', 'capacitor://localhost', 'https://localhost']

/** The header the app carries a sign-in's middle steps in, both ways */
export const AUTH_STATE_HEADER = 'x-hatch-auth-state'

// Only these: the pending two-step sign-in and the passkey challenge. Never the session itself,
// which apps already hold as a bearer token.
const RELAYED = /^(?:__Secure-)?better-auth\.(?:two_factor|passkey)$/

const named = (pair: string) => RELAYED.test(pair.slice(0, pair.indexOf('=')))

/**
 * Better Auth keeps the middle of a sign-in (waiting for the two-step code, a
 * passkey challenge) in short-lived signed cookies. The apps call the server
 * from other origins with bearer tokens and no cookies (Electron's file://,
 * Capacitor, a web app on its own domain), so those cookies would be lost.
 * Instead the server hands them out in a header, and the app sends them back
 * in the same header, which turns into cookies again before Better Auth reads
 * the request. They stay signed, so the app can't forge or change them.
 */
export function authStateRelay(baseURL: string): MiddlewareHandler<AppEnv> {
  const own = new URL(baseURL).origin
  return async (c, next) => {
    const state = c.req.header(AUTH_STATE_HEADER)
    const pairs = state
      ? state
          .split(';')
          .map((p) => p.trim())
          .filter(named)
      : []
    const origin = c.req.header('origin')
    // Better Auth checks the Origin of requests that carry cookies (and of every sign-in), against
    // cross-site forms that ride on a browser's cookies. The desktop and phone apps' origins aren't
    // web addresses it can trust, and command line clients send none, though none of them use
    // cookies: they send bearer tokens, and these relayed values come in a header no other page has.
    // A request with no real cookies, sent as JSON or with a token or relay header (which no plain
    // form can do, since they need CORS), has nothing for a forged form to ride on, so it counts as ours.
    const appOrigin = origin === undefined || APP_ORIGINS.includes(origin)
    const notAForm = !!c.req.header('content-type')?.toLowerCase().startsWith('application/json') || !!c.req.header('authorization') || !!state
    const cookieless = !c.req.header('cookie')
    const vouch = appOrigin && cookieless && notAForm
    if (pairs.length || vouch) {
      const headers = new Headers(c.req.raw.headers)
      if (vouch) headers.set('origin', own)
      if (pairs.length) headers.set('cookie', [headers.get('cookie'), ...pairs].filter(Boolean).join('; '))
      headers.delete(AUTH_STATE_HEADER)
      c.req.raw = new Request(c.req.raw, { headers })
    }
    await next()
    const set = c.res.headers
      .getSetCookie()
      .map((v) => v.slice(0, v.indexOf(';') < 0 ? undefined : v.indexOf(';')).trim())
      .filter(named)
    if (set.length) c.res.headers.set(AUTH_STATE_HEADER, set.join('; '))
  }
}
