import { ApiError, type Route, routes } from './routes.ts'
import { type JsonSchema, NAMED } from './schema.ts'
import { TITLES } from './titles.ts'

/**
 * The API as an OpenAPI 3.1 document, from the same routes the server and the
 * client use. Standard fields only (no vendor extensions), named shapes under
 * components/schemas, grouped by tag. `pnpm api:openapi` writes it to
 * apps/server/openapi.json, which a docs site can render.
 */
export function toOpenApi(opts: { version?: string; server?: string } = {}): JsonSchema {
  const paths: Record<string, Record<string, JsonSchema>> = {}
  const tags = new Set<string>()
  const errorRef = ApiError.json()
  const requestIdRef = { $ref: '#/components/headers/X-Request-Id' }
  for (const r of Object.values(routes) as Route[]) {
    tags.add(r.tag)
    const path = r.path.replace(/:([A-Za-z]+)/g, '{$1}')
    const parameters = [
      ...r.params.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      ...Object.entries(r.query).map(([name, q]) => ({ name, in: 'query', required: !q.optional, schema: q.json() })),
    ]
    const ok = r.download
      ? { description: 'The file', headers: { 'X-Request-Id': requestIdRef }, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } }
      : { description: 'It worked', headers: { 'X-Request-Id': requestIdRef }, content: { 'application/json': { schema: r.out.json() } } }
    const op: JsonSchema = {
      operationId: r.id,
      // A short name for the sidebar; the route's own words open its page
      summary: TITLES[r.id] ?? r.summary,
      description: [TITLES[r.id] ? r.summary : '', r.description ?? ''].filter(Boolean).join('\n\n') || undefined,
      tags: [r.tag],
      ...(parameters.length ? { parameters } : {}),
      responses: {
        [String(r.status)]: ok,
        '4XX': {
          description: 'Refused, with a message to show the person',
          headers: { 'X-Request-Id': requestIdRef, 'Retry-After': { $ref: '#/components/headers/Retry-After' } },
          content: { 'application/json': { schema: errorRef } },
        },
      },
      ...(r.auth === 'session' ? { security: [{ session: [] }] } : r.auth === 'none' ? { security: [] } : {}),
    }
    if (r.raw) op.requestBody = { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } }
    else if (r.body)
      op.requestBody = {
        required: true,
        content: {
          'application/json': {
            schema: { type: 'object', properties: Object.fromEntries(Object.entries(r.body).map(([k, f]) => [k, f.json()])), additionalProperties: false },
          },
        },
      }
    ;(paths[path] ??= {})[r.method] = op
  }
  const schemas = Object.fromEntries([...NAMED.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, sch]) => [name, sch.json()]))
  return {
    openapi: '3.1.0',
    info: {
      title: 'Hatch server API',
      version: opts.version ?? '1',
      description: 'Accounts, sync, sharing and published sites. Every call is JSON unless it says otherwise, and errors answer `{ message, code? }` with a message written for people.',
    },
    ...(opts.server ? { servers: [{ url: opts.server }] } : {}),
    tags: [...tags].map((name) => ({ name })),
    paths,
    components: {
      schemas,
      headers: {
        'X-Request-Id': { description: 'Names this request in the server log. Quote it when reporting a problem.', schema: { type: 'string' }, example: 'b6f1c2d4-3a5e-4f7a-9c1d-2e8b0a6f4c3d' },
        'Retry-After': { description: 'Seconds to wait before trying again, on a 429 (rate limited)', schema: { type: 'integer' }, example: 30 },
      },
      securitySchemes: {
        session: {
          type: 'http',
          scheme: 'bearer',
          description:
            'Get one by signing in: send your email and password to `POST /api/auth/sign-in/email` and the token comes back in the `set-auth-token` header. It lasts as long as that session, and signing out ends it. In a browser on the server’s own address, the session cookie works too.',
        },
      },
    },
  }
}
