import { codeFor, isRetryable } from './errors.ts'
import { retry } from './retry.ts'
import type { BodyOf, Out, ParamsOf, QueryOf, Routes } from './routes.ts'
import { wire, type WireRoute } from './wire.ts'

/** A call that the server answered with an error. `message` is written for people */
export class ApiFailure extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: string,
    /** The whole error body, for the few errors that carry more (a sync conflict's current hash) */
    readonly body: Record<string, unknown>,
  ) {
    super(message)
  }

  /** Whether the same call may work later (the server was busy or down) */
  get retryable(): boolean {
    return typeof this.body.retryable === 'boolean' ? this.body.retryable : isRetryable(this.status)
  }

  /** The request's id, to quote to support */
  get requestId(): string | null {
    return typeof this.body.requestId === 'string' ? this.body.requestId : null
  }
}

type Empty = Record<never, never>
/** What a call takes: its path parameters, query and body, each only when the route has some */
type Input<R> = (keyof ParamsOf<R> extends never ? Empty : { params: ParamsOf<R> }) &
  (R extends { query: infer Q } ? (keyof Q extends never ? Empty : Partial<QueryOf<R>> extends QueryOf<R> ? { query?: QueryOf<R> } : { query: QueryOf<R> }) : Empty) &
  (R extends { raw: 'bytes' } ? { bytes: BodyInit } : R extends { body: Record<string, unknown> } ? { body: BodyOf<R> } : Empty)

/** Downloads answer the Response itself, to read as bytes. Everything else answers its JSON */
type Answer<R> = R extends { download: string } ? Response : Out<R>

type Call<R> = keyof Input<R> extends never ? (input?: Input<R>) => Promise<Answer<R>> : (input: Input<R>) => Promise<Answer<R>>

export type Api = { [K in keyof Routes]: Call<Routes[K]> }

/** The address a route answers at, with its parameters and query filled in */
export function routeUrl(r: Pick<WireRoute, 'id' | 'path'>, input: { params?: Record<string, string>; query?: Record<string, string | number | boolean | undefined> } = {}): string {
  const path = r.path.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    const v = input.params?.[name]
    if (v === undefined) throw new Error(`${r.id} needs ${name}`)
    return encodeURIComponent(v)
  })
  const q = new URLSearchParams()
  for (const [k, v] of Object.entries(input.query ?? {})) if (v !== undefined && v !== null) q.set(k, String(v))
  const qs = q.toString()
  return qs ? `${path}?${qs}` : path
}

/**
 * A typed client for the Hatch server. `request` sends one request (with the
 * session, against the server's address) and answers its Response, like
 * HatchAccountClient.request does:
 *
 *   const api = createApi(account.request)
 *   const { site } = await api.createSite({ body: { slug, title } })
 *
 * A call the server refuses throws an ApiFailure with the server's message.
 * Reads (GET) are tried up to 3 times when the network drops or the server is
 * briefly down. Writes are sent once.
 */
export function createApi(request: (path: string, init?: RequestInit) => Promise<Response>): Api {
  const call = async (
    r: WireRoute,
    input: { params?: Record<string, string>; query?: Record<string, string | number | boolean | undefined>; body?: unknown; bytes?: BodyInit } = {},
  ): Promise<unknown> => {
    const init: RequestInit = { method: r.method.toUpperCase() }
    if (r.raw) init.body = input.bytes ?? null
    else if (r.body) {
      init.body = JSON.stringify(input.body ?? {})
      init.headers = { 'content-type': 'application/json' }
    }
    const send = async () => {
      const res = await request(routeUrl(r, input), init)
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
        throw new ApiFailure(res.status, typeof body.message === 'string' ? body.message : `${res.status} from the server`, typeof body.code === 'string' ? body.code : codeFor(res.status), body)
      }
      return res
    }
    // A rate limit won't reset in a few hundred ms, so only a dropped connection or a busy server is retried
    const res = init.method === 'GET' ? await retry(send, { when: (e) => e instanceof TypeError || (e instanceof ApiFailure && e.retryable && e.status !== 429) }) : await send()
    return r.download ? res : ((await res.json()) as unknown)
  }
  return Object.fromEntries(Object.entries(wire).map(([name, r]) => [name, (input?: object) => call(r, input)])) as Api
}
