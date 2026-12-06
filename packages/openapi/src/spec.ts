import { parseYaml } from '@hatch/yaml'

// Reading an OpenAPI spec: its types, references, and the words a page shows for a schema. Pure: no DOM, no network

export interface Spec {
  openapi?: string
  swagger?: string
  info?: { title?: string; version?: string; description?: string }
  servers?: Server[]
  tags?: { name?: string; description?: string; 'x-displayName'?: string }[]
  paths?: Record<string, PathItem | undefined>
  components?: { schemas?: Record<string, Schema>; securitySchemes?: Record<string, SecurityScheme> }
  security?: Record<string, string[]>[]
  // Swagger 2
  host?: string
  basePath?: string
  schemes?: string[]
  consumes?: string[]
  definitions?: Record<string, Schema>
  securityDefinitions?: Record<string, SecurityScheme>
}
export interface Server {
  url?: string
  description?: string
  variables?: Record<string, { default?: string; enum?: string[]; description?: string }>
}
type PathItem = Partial<Record<Method, Operation>> & { parameters?: Param[] }
interface SecurityScheme {
  type?: string
  scheme?: string
  in?: string
  name?: string
  description?: string
}
export interface Media {
  schema?: Schema
  example?: unknown
  examples?: Record<string, { value?: unknown; summary?: string; $ref?: string }>
}
/** A header an answer carries */
export interface ResponseHeader {
  description?: string
  required?: boolean
  deprecated?: boolean
  schema?: Schema
  example?: unknown
  $ref?: string
}

export interface Operation {
  operationId?: string
  summary?: string
  description?: string
  tags?: string[]
  deprecated?: boolean
  parameters?: Param[]
  security?: Record<string, string[]>[]
  requestBody?: { description?: string; required?: boolean; content?: Record<string, Media>; $ref?: string }
  responses?: Record<string, { description?: string; content?: Record<string, Media>; headers?: Record<string, ResponseHeader>; $ref?: string }>
  'x-hidden'?: boolean
  'x-excluded'?: boolean
  'x-internal'?: boolean
  // Swagger 2
  consumes?: string[]
}
export interface Param {
  name?: string
  in?: string
  required?: boolean
  deprecated?: boolean
  description?: string
  schema?: Schema
  example?: unknown
  $ref?: string
  // Swagger 2 keeps the type on the parameter itself
  type?: string
  format?: string
  enum?: unknown[]
  items?: Schema
}
export interface Schema {
  $ref?: string
  title?: string
  const?: unknown
  type?: string | string[]
  format?: string
  description?: string
  properties?: Record<string, Schema>
  required?: string[]
  items?: Schema
  enum?: unknown[]
  allOf?: Schema[]
  oneOf?: Schema[]
  anyOf?: Schema[]
  example?: unknown
  examples?: unknown[]
  default?: unknown
  nullable?: boolean
  deprecated?: boolean
  readOnly?: boolean
  writeOnly?: boolean
  pattern?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  additionalProperties?: boolean | Schema
}

export const METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'] as const
export type Method = (typeof METHODS)[number]

/** Specs bigger than this are refused: a reference that size is a mistake, and parsing it would stall a build */
export const MAX_SPEC_BYTES = 20_000_000

/**
 * A spec from its text, JSON or YAML. Swagger 2 comes back in OpenAPI 3's shape (servers, request bodies,
 * components), so everything else reads one shape. Throws with a message for people when it isn't a spec
 */
export function parseSpec(text: string, name = 'spec'): Spec {
  if (text.length > MAX_SPEC_BYTES) throw new Error(`"${name}" is over 20 MB`)
  let raw: unknown
  try {
    raw = /^\s*[{[]/.test(text) ? JSON.parse(text) : parseYaml(text)
  } catch (e) {
    throw new Error(`"${name}" isn't valid ${/^\s*[{[]/.test(text) ? 'JSON' : 'YAML'}: ${(e as Error).message}`, { cause: e })
  }
  const spec = raw as Spec
  if (!spec || typeof spec !== 'object' || !(spec.openapi || spec.swagger) || !spec.paths || typeof spec.paths !== 'object')
    throw new Error(`"${name}" isn't an OpenAPI spec: it needs "openapi" and "paths"`)
  return spec.swagger ? fromSwagger(spec) : spec
}

/** Swagger 2 in OpenAPI 3's shape. References to #/definitions/ still resolve, since deref follows any path */
function fromSwagger(s: Spec): Spec {
  const scheme = s.schemes?.includes('https') ? 'https' : (s.schemes?.[0] ?? 'https')
  const servers = s.host ? [{ url: `${scheme}://${s.host}${s.basePath ?? ''}` }] : s.basePath ? [{ url: s.basePath }] : []
  const paths: Record<string, PathItem> = {}
  for (const [path, item] of Object.entries(s.paths ?? {})) {
    if (!item) continue
    const out: PathItem = { ...item }
    for (const m of METHODS) {
      const op = item[m]
      if (!op) continue
      const params = (op.parameters ?? []).map((p) => deref(s, p))
      const body = params.find((p) => p.in === 'body')
      const form = params.filter((p) => p.in === 'formData')
      const type = op.consumes?.[0] ?? s.consumes?.[0] ?? 'application/json'
      out[m] = {
        ...op,
        parameters: params.filter((p) => p.in !== 'body' && p.in !== 'formData').map((p) => (p.schema ? p : { ...p, schema: { type: p.type, format: p.format, enum: p.enum, items: p.items } })),
        ...(body?.schema ? { requestBody: { description: body.description, required: body.required, content: { [type]: { schema: body.schema } } } } : {}),
        ...(form.length
          ? {
              requestBody: {
                content: {
                  [type.includes('form') ? type : 'application/x-www-form-urlencoded']: {
                    schema: {
                      type: 'object',
                      required: form.filter((p) => p.required).map((p) => p.name!),
                      properties: Object.fromEntries(form.map((p) => [p.name!, { type: p.type, format: p.format, description: p.description }])),
                    },
                  },
                },
              },
            }
          : {}),
        responses: Object.fromEntries(
          Object.entries(op.responses ?? {}).map(([k, r]) => [
            k,
            (r as { schema?: Schema }).schema ? { description: r.description, content: { 'application/json': { schema: (r as { schema?: Schema }).schema } } } : r,
          ]),
        ),
      }
    }
    paths[path] = out
  }
  return { ...s, openapi: '3.0.0', servers, paths, components: { schemas: s.definitions, securitySchemes: s.securityDefinitions } }
}

/** What a $ref points to, followed until it isn't one */
export function deref<T>(spec: Spec, x: T & { $ref?: string }, seen = new Set<string>()): T {
  let cur: (T & { $ref?: string }) | undefined = x
  while (cur?.$ref?.startsWith('#/') && !seen.has(cur.$ref)) {
    seen.add(cur.$ref)
    let at: unknown = spec
    for (const part of cur.$ref.slice(2).split('/')) at = (at as Record<string, unknown> | undefined)?.[part.replace(/~1/g, '/').replace(/~0/g, '~')]
    cur = at as T & { $ref?: string }
  }
  return cur ?? ({} as T)
}

/** allOf folded into one object schema */
function flatten(spec: Spec, s: Schema, depth = 0): Schema {
  const d = deref(spec, s)
  if (!Array.isArray(d.allOf) || depth > 6) return d
  const parts = d.allOf.map((p) => flatten(spec, p, depth + 1))
  return {
    ...d,
    allOf: undefined,
    type: d.type ?? parts.find((p) => p.type)?.type,
    properties: [...parts.map((p) => p.properties ?? {}), d.properties ?? {}].reduce<Record<string, Schema>>((a, b) => ({ ...a, ...b }), {}),
    required: [...parts.flatMap((p) => p.required ?? []), ...(d.required ?? [])],
  }
}

/** A short type name: string, integer, array<User>, "a" | "b" */
export function typeName(spec: Spec, s: Schema, depth = 0): string {
  const name = s.$ref?.split('/').pop()
  const d = flatten(spec, s)
  if (depth > 6) return name ?? 'object'
  if (d.const !== undefined) return JSON.stringify(d.const)
  if (d.enum?.length)
    return (
      d.enum
        .slice(0, 12)
        .map((v) => JSON.stringify(v))
        .join(' | ') + (d.enum.length > 12 ? ' | …' : '')
    )
  const alt = d.oneOf ?? d.anyOf
  if (alt?.length) return [...new Set(alt.map((a) => typeName(spec, a, depth + 1)))].join(' | ')
  const t = Array.isArray(d.type) ? d.type.filter((x) => x !== 'null').join(' | ') : d.type
  if (t === 'array') return `array<${d.items ? typeName(spec, d.items, depth + 1) : 'unknown'}>`
  if (name && (t === 'object' || d.properties)) return name
  return (t ?? (d.properties ? 'object' : 'unknown')) + (d.format && t !== 'object' ? ` (${d.format})` : '') + (d.nullable || (Array.isArray(d.type) && d.type.includes('null')) ? ' | null' : '')
}

/** Text on one line. A spec is someone else's input, so a number or object where text belongs reads as its text or nothing */
export const oneLine = (s: unknown) =>
  (typeof s === 'string' ? s : typeof s === 'number' || typeof s === 'boolean' ? String(s) : '').replace(/[\s\u2028\u2029]*[\n\u2028\u2029][\s\u2028\u2029]*/g, ' ').trim()

/** A list from the spec, or none when it holds something else there */
export const list = <T>(x: T[] | undefined): T[] => (Array.isArray(x) ? x : [])

/** A rule on a length, value or count, like 1 to 20 characters */
const range = (lo: number | undefined, hi: number | undefined, unit: string) =>
  lo !== undefined && hi !== undefined
    ? `${lo} to ${hi}${unit && ` ${unit}s`}`
    : lo !== undefined
      ? `At least ${lo}${unit && ` ${unit}${lo === 1 ? '' : 's'}`}`
      : hi !== undefined
        ? `At most ${hi}${unit && ` ${unit}${hi === 1 ? '' : 's'}`}`
        : ''

/** What a field says and the rules on its value: its description, then default, length, range and pattern */
export function about(spec: Spec, s: Schema | undefined, description?: string, withRules = true): string {
  const d = s ? flatten(spec, s) : {}
  const rules = (
    withRules
      ? [
          d.default !== undefined ? `Default \`${JSON.stringify(d.default)}\`` : '',
          range(d.minLength, d.maxLength, 'character'),
          range(d.minimum, d.maximum, ''),
          range(d.minItems, d.maxItems, 'item'),
          d.pattern ? `Matches \`${d.pattern}\`` : '',
        ]
      : []
  ).filter(Boolean)
  const text = oneLine(description ?? d.description)
  return [text && !/[.!?:]$/.test(text) && rules.length ? `${text}.` : text, rules.join('. ')].filter(Boolean).join(' ')
}

/** What a oneOf choice is called: its title or name, else the value it fixes, like type: "backup" */
function variantName(spec: Spec, s: Schema, i: number): string {
  const d = flatten(spec, s)
  if (d.title || s.$ref) return d.title ?? s.$ref!.split('/').pop()!
  for (const [k, p] of Object.entries(d.properties ?? {})) {
    const f = flatten(spec, p)
    const v = f.const ?? (f.enum?.length === 1 ? f.enum[0] : undefined)
    if (v !== undefined) return `${k}: ${JSON.stringify(v)}`
  }
  return `Option ${i + 1}`
}

/**
 * Fields as a Markdown list: - **name** `type` (required): what it is. Objects inside go one level in, so a body
 * reads as a tree without running on forever. `skip` leaves out read-only fields in a request and write-only ones
 * in a response, as the spec means. A response leaves out the rules on values (length, range, pattern): they tell a
 * caller what to send, and on every field of an answer they are noise
 */
export function fieldList(spec: Spec, s: Schema, o: { indent?: string; depth?: number; skip?: 'readOnly' | 'writeOnly' } = {}): string[] {
  const rules = o.skip !== 'writeOnly'
  const indent = o.indent ?? ''
  const depth = o.depth ?? 0
  const d = flatten(spec, s)
  const props = d.properties ?? (d.items ? flatten(spec, d.items).properties : undefined)
  if (!props) return []
  return Object.entries(props).flatMap(([name, p]) => {
    const f = flatten(spec, p)
    if (o.skip && f[o.skip]) return []
    const line = `${indent}- **${name}** \`${typeName(spec, p)}\`${d.required?.includes(name) ? ' (required)' : ''}${f.deprecated && !/^deprecated\b/i.test(oneLine(f.description)) ? ' (deprecated)' : ''}${about(spec, p, undefined, rules) ? `: ${about(spec, p, undefined, rules)}` : ''}`
    if (depth >= 2) return [line]
    const alt = (f.oneOf ?? f.anyOf)?.filter((a) => flatten(spec, a).properties)
    const next = { ...o, indent: `${indent}    `, depth: depth + 1 }
    // A field that takes one of several shapes lists each, named, with its own fields
    // A nullable object (one shape or null) lists its fields as an object would
    if (alt?.length === 1) return [line, ...fieldList(spec, alt[0]!, { ...o, indent: `${indent}  `, depth: depth + 1 })]
    if (alt?.length) return [line, ...alt.flatMap((a, i) => [`${indent}  - One of: **${variantName(spec, a, i)}**`, ...fieldList(spec, a, next)])]
    return [line, ...(f.properties || (f.items && flatten(spec, f.items).properties) ? fieldList(spec, f, { ...o, indent: `${indent}  `, depth: depth + 1 }) : [])]
  })
}

/** An example value made from the schema: its own example, or one of the right shape */
export function sample(spec: Spec, s: Schema, depth = 0, skip?: 'readOnly' | 'writeOnly', seen: ReadonlySet<string> = new Set()): unknown {
  // A schema that refers to itself stops at its first repeat, so wide recursive models stay small
  if (s?.$ref && seen.has(s.$ref)) return null
  const path = s?.$ref ? new Set([...seen, s.$ref]) : seen
  const d = flatten(spec, s)
  if (d.const !== undefined) return d.const
  if (d.example !== undefined) return d.example
  if (d.examples?.length) return d.examples[0]
  if (d.default !== undefined) return d.default
  if (d.enum?.length) return d.enum[0]
  const alt = d.oneOf ?? d.anyOf
  if (Array.isArray(alt) && alt.length) return sample(spec, alt[0]!, depth + 1, skip, path)
  if (depth > 5) return null
  const t = Array.isArray(d.type) ? d.type.find((x) => x !== 'null') : d.type
  if (t === 'array' || d.items) return d.items ? [sample(spec, d.items, depth + 1, skip, path)] : []
  if (t === 'object' || d.properties)
    return Object.fromEntries(
      Object.entries(d.properties ?? {})
        .filter(([, v]) => {
          const f = flatten(spec, v)
          return !f.deprecated && !(skip && f[skip])
        })
        .map(([k, v]) => [k, sample(spec, v, depth + 1, skip, path)]),
    )
  if (t === 'integer' || t === 'number') return d.minimum ?? 0
  if (t === 'boolean') return true
  if (d.format === 'date-time') return '2024-01-01T00:00:00Z'
  if (d.format === 'date') return '2024-01-01'
  if (d.format === 'uuid') return '3fa85f64-5717-4562-b3fc-2c963f66afa6'
  if (d.format === 'email') return 'ada@example.com'
  if (d.format === 'uri' || d.format === 'url') return 'https://example.com'
  return 'string'
}

/** One way to sign in that a request takes, ready for samples and the try-it panel */
export interface AuthWay {
  name: string
  kind: 'bearer' | 'basic' | 'apiKey'
  /** Header, query parameter or cookie name for an API key */
  param?: string
  in?: 'header' | 'query' | 'cookie'
  description: string
  scopes: string[]
}

/** How a request signs in: each security scheme it takes, in the spec's order */
export function authWays(spec: Spec, op: Operation): AuthWay[] {
  const reqs = list(op.security ?? spec.security).filter((r) => r && typeof r === 'object')
  const out: AuthWay[] = []
  for (const name of new Set(reqs.flatMap((r) => Object.keys(r)))) {
    const sc = spec.components?.securitySchemes?.[name]
    if (!sc) continue
    const scopes = [...new Set(reqs.flatMap((r) => r[name] ?? []))]
    const base = { name, description: oneLine(sc.description), scopes }
    if (sc.type === 'oauth2' || sc.type === 'openIdConnect' || (sc.type === 'http' && sc.scheme?.toLowerCase() === 'bearer')) out.push({ ...base, kind: 'bearer' })
    else if (sc.type === 'http' && sc.scheme?.toLowerCase() === 'basic') out.push({ ...base, kind: 'basic' })
    else if (sc.type === 'apiKey' && sc.name) out.push({ ...base, kind: 'apiKey', param: sc.name, in: sc.in === 'query' ? 'query' : sc.in === 'cookie' ? 'cookie' : 'header' })
  }
  return out
}

/** The headers and query a sample request sends for the first way to sign in */
export function authSample(ways: AuthWay[]): { header?: [string, string]; query?: [string, string]; cookie?: [string, string] } {
  const w = ways[0]
  if (!w) return {}
  if (w.kind === 'bearer') return { header: ['Authorization', 'Bearer <token>'] }
  if (w.kind === 'basic') return { header: ['Authorization', 'Basic <credentials>'] }
  if (w.in === 'query') return { query: [w.param!, '<api-key>'] }
  if (w.in === 'cookie') return { cookie: [w.param!, '<api-key>'] }
  return { header: [w.param!, '<api-key>'] }
}

/** A server's address with its variables at their defaults */
export function serverUrl(s: Server): string {
  return (typeof s?.url === 'string' ? s.url : '').replace(/\{([^}]+)\}/g, (m, k: string) => s.variables?.[k]?.default ?? m).replace(/\/$/, '')
}

/** An operation's parameters: the path's own, then the operation's, which win on the same name and place */
export function paramsOf(spec: Spec, path: string, op: Operation): Param[] {
  const all = [...list(spec.paths?.[path]?.parameters), ...list(op.parameters)].map((p) => deref(spec, p)).filter((p) => p && typeof p === 'object')
  const seen = new Map<string, Param>()
  for (const p of all) if (p.name) seen.set(`${p.in}:${p.name}`, p)
  return [...seen.values()]
}

/** The JSON media type of a body or response, else its first */
export function mediaOf(content: Record<string, Media> | undefined): { type: string; media: Media } | undefined {
  if (!content) return undefined
  const type = Object.keys(content).find((k) => /json/i.test(k)) ?? Object.keys(content)[0]
  return type ? { type, media: content[type]! } : undefined
}

/** A media type's example: its own, its first named one, else one made from the schema */
export function exampleOf(spec: Spec, m: Media, skip?: 'readOnly' | 'writeOnly'): unknown {
  if (m.example !== undefined) return m.example
  const first = m.examples && Object.values(m.examples)[0]
  if (first) return deref(spec, first).value
  return m.schema ? sample(spec, m.schema, 0, skip) : undefined
}

/** Whether an operation stays out of the reference (x-hidden, x-excluded, x-internal) */
export const isHidden = (op: Operation) => !!(op['x-hidden'] || op['x-excluded'] || op['x-internal'])
