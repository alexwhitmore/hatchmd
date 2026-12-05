import { type BodyOf, type Guard, type IdsOf, type Out, parseBody, type QueryOf, type Route, type SiteId, type UserId, type VaultId } from '@hatch/api'
import type { Context, Hono } from 'hono'
import type { AppEnv } from './features.ts'
import type { Replays } from './replay.ts'
import type { Role } from './sharing.ts'
import type { Site } from './sites.ts'

/** What a handler gets: the path parameters, the query and the JSON body, each read against the route, and what its guard found */
export type Input<R> = {
  /** Path parameters, each id branded with its kind (see @hatch/api ids.ts) */
  params: IdsOf<R>
  query: QueryOf<R>
  body: BodyOf<R>
} & Checked<R>

/** What a route's guard hands its handler (see `guard` in @hatch/api) */
type Checked<R> = R extends { guard: 'site' }
  ? { user: UserId; site: Site }
  : R extends { guard: 'vault' }
    ? { user: UserId; vault: { id: VaultId; role: Role } }
    : R extends { guard: 'user' }
      ? { user: UserId }
      : Record<never, never>

/** How the server answers each guard: who is signed in, and what they can reach */
export interface Guards {
  /** The signed-in account's id, or null */
  user(c: Context<AppEnv>): Promise<UserId | null>
  /** The site with this id, when this account owns it */
  site?(user: UserId, id: SiteId): Site | null
  /**
   * This account's place in the vault with this id, when it has one. `write` is true for any change; it may throw a
   * refusal (a viewer, a workspace rule). `perPath` routes check each file themselves, so guests reach only those.
   */
  vault?(user: UserId, id: VaultId, write: boolean, perPath: boolean): Role | null
}

const registered = new WeakMap<Hono<AppEnv>, Guards>()

/** Set how this app checks its routes' guards. Before any `api()` call: a route whose guard isn't set up fails at startup. */
export function guards(app: Hono<AppEnv>, g: Guards) {
  registered.set(app, g)
}

const replaying = new WeakMap<Hono<AppEnv>, Replays>()

/** Answer a change sent again with the same Idempotency-Key with its first answer (replay.ts) */
export function replayChanges(app: Hono<AppEnv>, r: Replays) {
  replaying.set(app, r)
}

/** What a signed-out caller is told, by the part of the API they called */
const SIGN_IN: Record<string, string> = {
  Sync: 'Sign in to sync',
  Sharing: 'Sign in to sync',
  Billing: 'Sign in to manage billing',
  'Live editing': 'Sign in to edit together',
  Account: 'Sign in first',
}
const signIn = (r: Route) => SIGN_IN[r.tag] ?? 'Sign in to publish'

/** The rest of a route's guard, once `user` is signed in. What it found, or the 404 that ends the request. */
function reach(g: Guards, r: Route, c: Context<AppEnv>, user: UserId, params: Partial<Record<string, string>>): object | Response {
  const kind: Guard | false = r.guard
  if (kind === 'site') {
    const site = g.site!(user, (params.id ?? '') as SiteId)
    // Someone else's site answers the same as one that isn't there
    return site ? { user, site } : c.json({ message: 'No such site' }, 404)
  }
  if (kind === 'vault') {
    const id = (params.vault ?? '') as VaultId
    const role = g.vault!(user, id, r.method !== 'get', !!r.perPath)
    return role ? { user, vault: { id, role } } : c.json({ message: 'No such vault' }, 404)
  }
  return { user }
}

/**
 * Mount a route from the API contract (@hatch/api). The handler answers the
 * route's result as a plain object, which goes out as JSON with the route's
 * status, or a Response for anything else (an error, a file). The result is
 * type-checked against the contract, so the server and the app's client
 * can't drift apart.
 *
 *   api(app, routes.createSite, async (c, { body }) => {
 *     if (!body.slug) return c.json({ message: 'A site needs an address' }, 400)
 *     return { site: out(made) }
 *   })
 *
 * A body field of the wrong type is a 400 naming it (InputError), as with `body()`.
 *
 * The route's guard runs first (see `guards`): a site's routes reach the
 * handler only for its owner, with the site in `input.site`, a vault's only
 * for its people, with `input.vault`, and the rest with `input.user` signed in.
 */
export function api<R extends Route>(app: Hono<AppEnv>, r: R, handler: (c: Context<AppEnv>, input: Input<R>) => Out<R> | Response | Promise<Out<R> | Response>) {
  const g = registered.get(app)
  if (r.guard && (!g || (r.guard !== 'user' && !g[r.guard]))) throw new Error(`${r.id} needs the ${r.guard} guard: call guards(app, ...) first`)
  const replays = replaying.get(app)
  app.on(r.method.toUpperCase(), r.path, async (c) => {
    const params = Object.fromEntries(r.params.map((p) => [p, c.req.param(p)])) as IdsOf<R>
    const user = g && r.guard ? await g.user(c) : null
    if (g && r.guard && !user) return c.json({ message: signIn(r) }, 401)
    if (user) c.set('userId', user)
    const run = async () => {
      const found = g && user ? reach(g, r, c, user, params) : {}
      if (found instanceof Response) return found
      const query = readQuery(r, c) as QueryOf<R>
      const body = (r.body ? parseBody(await c.req.json().catch(() => ({})), r.body) : {}) as BodyOf<R>
      const res = await handler(c, { params, query, body, ...found } as Input<R>)
      return res instanceof Response ? res : c.json(res as object, r.status as 200)
    }
    // A change sent again gets its first answer: only for the account that sent it, and only for JSON (not file uploads)
    const key = c.req.header('idempotency-key')
    if (key === undefined || !replays || !user || r.method === 'get' || r.raw) return run()
    if (!replays.valid(key)) return c.json({ message: 'Idempotency-Key should be 8 to 80 letters, digits, - or _' }, 400)
    // The query is part of the change too (a file's path), so it's in both the key and what was sent
    const url = new URL(c.req.url)
    return replays.run({ user, method: r.method, path: `${url.pathname}${url.search}`, key, sent: `${url.search}\n${r.body ? await c.req.text() : ''}` }, run)
  })
}

/** Query values are text: numbers are read as numbers, and one that isn't a number is left out, as a missing one */
function readQuery(r: Route, c: Context) {
  const out: Record<string, unknown> = {}
  for (const [name, schema] of Object.entries(r.query)) {
    const raw = c.req.query(name)
    if (raw === undefined) continue
    const type = (schema.json() as { type?: string }).type
    if (type === 'integer' || type === 'number') {
      const n = Number(raw)
      if (raw !== '' && Number.isFinite(n) && (type === 'number' || Number.isInteger(n))) out[name] = n
    } else out[name] = schema.parse(raw, name)
  }
  return out
}
