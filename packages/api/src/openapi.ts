import { ApiError, type Route, routes } from './routes.ts'
import { type JsonSchema, NAMED } from './schema.ts'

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
  for (const r of Object.values(routes) as Route[]) {
    tags.add(r.tag)
    const path = r.path.replace(/:([A-Za-z]+)/g, '{$1}')
    const parameters = [
      ...r.params.map((name) => ({ name, in: 'path', required: true, schema: { type: 'string' } })),
      ...Object.entries(r.query).map(([name, q]) => ({ name, in: 'query', required: !q.optional, schema: q.json() })),
    ]
    const ok = r.download
      ? { description: 'The file', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } }
      : { description: 'It worked', content: { 'application/json': { schema: r.out.json() } } }
    const op: JsonSchema = {
      operationId: r.id,
      summary: r.summary,
      ...(r.description ? { description: r.description } : {}),
      tags: [r.tag],
      ...(parameters.length ? { parameters } : {}),
      responses: {
        [String(r.status)]: ok,
        '4XX': { description: 'Refused, with a message to show the person', content: { 'application/json': { schema: errorRef } } },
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
      securitySchemes: {
        session: { type: 'http', scheme: 'bearer', description: 'The session token from signing in (or the session cookie in a browser on the same origin).' },
      },
    },
  }
}
