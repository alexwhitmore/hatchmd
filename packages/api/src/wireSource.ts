import type { Route } from './routes.ts'

/**
 * The text of wire.ts: each route's method, path and how its input goes,
 * which is all a client needs to call it. The full route table (summaries,
 * schemas, guards) stays out of the app's startup code.
 * scripts/build-api-wire.ts writes it, and api.test.ts fails while it's out of date
 */
export function wireSource(routes: Record<string, Route>): string {
  const rows = Object.entries(routes).map(([name, r]) => {
    const parts = [`id: '${r.id}'`, `method: '${r.method}'`, `path: '${r.path}'`]
    if (r.body) parts.push('body: true')
    if (r.raw) parts.push(`raw: '${r.raw}'`)
    if (r.download) parts.push('download: true')
    return `  ${name}: { ${parts.join(', ')} },`
  })
  return `// Made by scripts/build-api-wire.ts from routes.ts. Run it after changing a route: npx tsx scripts/build-api-wire.ts
import type { Routes } from './routes.ts'

/** What a client needs to call a route */
export interface WireRoute {
  id: string
  method: 'get' | 'post' | 'put' | 'patch' | 'delete'
  path: string
  /** Takes a JSON body */
  body?: true
  /** Takes a body that isn't JSON (a file's bytes) */
  raw?: 'bytes'
  /** Answers a file, not JSON */
  download?: true
}

export const wire: { [K in keyof Routes]: WireRoute } = {
${rows.join('\n')}
}
`
}
