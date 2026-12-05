import { clock } from './clock.ts'
import { sha256 } from './db.ts'

/**
 * Safe retries. The app sends a change once and, when the answer never
 * arrives (the connection dropped mid-request, the laptop slept), sends it
 * again later with the same Idempotency-Key. The second send gets the first
 * answer back instead of doing the change twice, so an invite isn't sent
 * twice and a renamed vault isn't renamed again over a newer name.
 *
 * `api()` (api.ts) uses it for contract routes that take JSON, once it knows
 * who is signed in: answers are kept per account, method, path and key, so
 * a key is only ever answered to the account that used it. The same key with
 * a different body is refused (422), so a second change can't be swallowed.
 *
 * Answers are kept in memory for a day, within a byte budget shared by all
 * accounts. A restart or an eviction forgets them, which only matters for a
 * request whose answer was lost in that same moment: rare. The next send then
 * runs again. For the changes the app sends that way (packages/app/src/actions.ts)
 * running again is harmless, apart from a settings change landing over a newer
 * one from another device, and canceling an invite twice counts as done.
 */

const KEY = /^[A-Za-z0-9_-]{8,80}$/
/** Answers bigger than this aren't kept (they'd be a download, not a change) */
const MAX_BODY = 32 * 1024

interface Kept {
  at: number
  /** What was sent, so the same key with another change is caught */
  sent: string
  status: number
  headers: [string, string][]
  body: string
}

export type Replays = ReturnType<typeof createReplays>

export function createReplays(o: { ttl?: number; budget?: number } = {}) {
  const ttl = o.ttl ?? clock.hours(24)
  /** About this many characters of answers in all, then the oldest go */
  const budget = o.budget ?? 8 * 1024 * 1024
  const kept = new Map<string, Kept>()
  const running = new Map<string, Promise<unknown>>()
  let used = 0
  const drop = (k: string) => {
    used -= kept.get(k)?.body.length ?? 0
    kept.delete(k)
  }
  const sweep = () => {
    const old = clock.now() - ttl
    // A Map keeps insertion order, so the oldest come first
    for (const [k, v] of kept) {
      if (v.at >= old && used <= budget) break
      drop(k)
    }
  }
  return {
    /** A key the client may send */
    valid: (key: string) => KEY.test(key),
    /**
     * Run a change once per account and key. `sent` is the request's body,
     * `run` does the change. The first answer comes back for a send again.
     */
    async run(who: { user: string; method: string; path: string; key: string; sent: string }, run: () => Promise<Response>): Promise<Response> {
      const id = sha256(`${who.user}\n${who.method} ${who.path}\n${who.key}`)
      const sent = sha256(who.sent)
      // The same change sent again while the first is still running waits for it
      while (running.has(id)) await running.get(id)!.catch(() => {})
      const hit = kept.get(id)
      if (hit && hit.at >= clock.now() - ttl) {
        if (hit.sent !== sent) return Response.json({ message: 'This Idempotency-Key was used for a different change' }, { status: 422 })
        const headers = new Headers(hit.headers)
        headers.set('idempotent-replayed', 'true')
        return new Response(hit.status === 204 ? null : hit.body, { status: hit.status, headers })
      }
      const doing = run()
      running.set(id, doing)
      try {
        const res = await doing
        const type = res.headers.get('content-type') ?? ''
        // Kept: what the change did, or why it was refused. Not kept: a server error, a sign-in
        // that ran out or a rate limit, since sending again later can work
        const retry = res.status >= 500 || res.status === 401 || res.status === 429
        if (!retry && (type.startsWith('application/json') || res.status === 204)) {
          const body = res.status === 204 ? '' : await res.clone().text()
          if (body.length <= MAX_BODY) {
            drop(id)
            kept.set(id, { at: clock.now(), sent, status: res.status, headers: [...res.headers], body })
            used += body.length
            sweep()
          }
        }
        return res
      } finally {
        running.delete(id)
      }
    },
  }
}
