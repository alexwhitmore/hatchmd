import { type Language, LANGUAGES, FENCE, DEFAULT_LANGUAGES, sampleCode } from './samples.ts'
import {
  about,
  list,
  authSample,
  authWays,
  deref,
  exampleOf,
  fieldList,
  isHidden,
  mediaOf,
  METHODS,
  type Method,
  oneLine,
  type Operation,
  paramsOf,
  sample,
  serverUrl,
  type ResponseHeader,
  type Spec,
  typeName,
} from './spec.ts'

// An operation as Markdown that Hatch renders: the endpoint line (```http), fields as lists, code samples and
// example responses as tabs. Docs sites put everything from "Example request" on beside the fields

export interface OperationOptions {
  /** Heading level for the sections. Default 2 */
  heading?: number
  /** The page's own description: the operation's is left out when it says the same */
  shown?: string
  /** Code sample languages, in order */
  languages?: Language[]
  /** The base address samples call, in place of the spec's first server */
  server?: string
}

const json = (v: unknown) => JSON.stringify(v, null, 2)
/** A fence long enough for what it holds */
const fence = (body: string) => '`'.repeat(Math.max(3, ...[...body.matchAll(/`{3,}/g)].map((m) => m[0].length + 1)))
const tabs = (parts: string[]) => {
  const body = parts.join('\n\n')
  const f = fence(body)
  return `${f}tabs\n${body}\n${f}`
}

const PLACES = [
  ['path', 'Path parameters'],
  ['query', 'Query parameters'],
  ['header', 'Headers'],
  ['cookie', 'Cookies'],
] as const

/** A value for a parameter in a sample address: its example, else one of its type */
function paramValue(spec: Spec, p: { example?: unknown; schema?: object }): string {
  const v = p.example ?? (p.schema ? sample(spec, p.schema) : 'string')
  return typeof v === 'string' ? v : JSON.stringify(v)
}

/** One operation as Markdown, or null when the spec doesn't have it */
export function operationMarkdown(spec: Spec, method: string, path: string, o: OperationOptions = {}): string | null {
  const op = spec.paths?.[path]?.[method.toLowerCase() as Method]
  if (!op) return null
  const h = '#'.repeat(o.heading ?? 2)
  const out: string[] = []
  if (oneLine(op.description) && oneLine(op.description) !== oneLine(o.shown)) out.push(typeof op.description === 'string' ? op.description.trim() : oneLine(op.description))
  if (op.deprecated) out.push('> [!warning] Deprecated\n> This endpoint may be removed. Avoid it in new code.')
  out.push(`\`\`\`http\n${method.toUpperCase()} ${path}\n\`\`\``)
  const ways = authWays(spec, op)
  if (ways.length) {
    const what = (w: (typeof ways)[number]) =>
      w.kind === 'bearer'
        ? '`Authorization: Bearer <token>`'
        : w.kind === 'basic'
          ? '`Authorization: Basic <credentials>`'
          : `\`${w.param}\` ${w.in === 'query' ? 'query parameter' : w.in === 'cookie' ? 'cookie' : 'header'}`
    out.push(
      `${h} Authorization\n\n${ways.map((w) => `- **${w.name}**: ${what(w)}${w.description ? `. ${w.description.replace(/\.$/, '')}.` : ''}${w.scopes.length ? `${w.description ? ' ' : '. '}Scopes: ${w.scopes.map((x) => `\`${x}\``).join(', ')}` : ''}`).join('\n')}${ways.length > 1 ? '\n\nAny one of these works.' : ''}`,
    )
  }
  const params = paramsOf(spec, path, op)
  for (const [where, label] of PLACES) {
    const ps = params.filter((p) => p.in === where)
    if (ps.length)
      out.push(
        `${h} ${label}\n\n${ps.map((p) => `- **${p.name}** \`${p.schema ? typeName(spec, p.schema) : 'string'}\`${p.required ? ' (required)' : ''}${p.deprecated && !/^deprecated\b/i.test(oneLine(p.description)) ? ' (deprecated)' : ''}${about(spec, p.schema, p.description) ? `: ${about(spec, p.schema, p.description)}` : ''}`).join('\n')}`,
      )
  }
  const body = op.requestBody ? deref(spec, op.requestBody) : undefined
  const bodyMedia = mediaOf(body?.content)
  if (bodyMedia?.media.schema) {
    const fields = fieldList(spec, bodyMedia.media.schema, { skip: 'readOnly' })
    const kind = /json/i.test(bodyMedia.type) ? '' : ` \`${bodyMedia.type}\``
    out.push(`${h} Request body${kind}\n\n${[oneLine(body!.description), fields.length ? fields.join('\n') : `\`${typeName(spec, bodyMedia.media.schema)}\``].filter(Boolean).join('\n\n')}`)
  }
  const responses = Object.entries(op.responses ?? {}).map(([status, r]) => [status, deref(spec, r)] as const)
  if (responses.length) {
    // The fields of the answer that worked, then a line for each other status
    const ok = responses.find(([s]) => s.startsWith('2'))
    const okMedia = ok ? mediaOf(ok[1].content) : undefined
    const fields = okMedia?.media.schema ? fieldList(spec, okMedia.media.schema, { skip: 'writeOnly' }) : []
    const others = responses
      .filter((r) => r !== ok)
      .map(([s, r]) => {
        const named = headersOf(spec, r).map(([n]) => n)
        return `- **${s}**${oneLine(r.description) ? `: ${oneLine(r.description)}` : ''}${named.length ? `${oneLine(r.description) ? '. ' : ': '}Headers: ${named.join(', ')}` : ''}`
      })
    const okLine = ok ? `**${ok[0]}**${oneLine(ok[1].description) ? `: ${oneLine(ok[1].description)}` : ''}` : ''
    const okHeaders = ok ? headersOf(spec, ok[1]) : []
    const headerList = okHeaders.length
      ? `Headers:\n\n${okHeaders.map(([n, x]) => `- **${n}** \`${x.schema ? typeName(spec, x.schema) : 'string'}\`${x.required ? ' (required)' : ''}${about(spec, x.schema, x.description) ? `: ${about(spec, x.schema, x.description)}` : ''}`).join('\n')}`
      : ''
    out.push(`${h} Response\n\n${[okLine, fields.join('\n'), headerList, others.length ? `Other answers:\n\n${others.join('\n')}` : ''].filter(Boolean).join('\n\n')}`)
  }
  // A request to copy: required query parameters filled in, the path's left as written
  const server = (o.server ?? serverUrl(list(spec.servers)[0] ?? {})).replace(/\/$/, '')
  const auth = authSample(ways)
  const query = [...params.filter((p) => p.in === 'query' && p.required).map((p) => [p.name!, paramValue(spec, p)] as const), ...(auth.query ? [auth.query] : [])]
  const url = `${server}${path}${query.length ? `?${query.map(([k, v]) => `${encodeURIComponent(k)}=${/^<.*>$/.test(v) ? v : encodeURIComponent(v)}`).join('&')}` : ''}`
  const isJson = !!bodyMedia && /json/i.test(bodyMedia.type)
  const headers: [string, string][] = [
    ...(auth.header ? [auth.header] : []),
    ...(auth.cookie ? [['Cookie', `${auth.cookie[0]}=${auth.cookie[1]}`] as [string, string]] : []),
    ...params.filter((p) => p.in === 'header' && p.required).map((p) => [p.name!, paramValue(spec, p)] as [string, string]),
    ...(bodyMedia ? [['Content-Type', bodyMedia.type] as [string, string]] : []),
  ]
  const req = { method, url, headers, json: isJson ? exampleOf(spec, bodyMedia.media, 'readOnly') : undefined }
  const langs = o.languages ?? DEFAULT_LANGUAGES
  out.push(`${h} Example request\n\n${tabs(langs.map((l) => `tab: ${LANGUAGES[l]}\n\`\`\`${FENCE[l]}\n${sampleCode(l, req)}\n\`\`\``))}`)
  if (responses.length) {
    // One tab per status, as Mintlify and Scalar switch between them
    const parts = responses.map(([status, r]) => {
      const m = mediaOf(r.content)
      const ex = m ? exampleOf(spec, m.media, 'writeOnly') : undefined
      // The headers it carries come first, as the answer arrives
      const head = headersOf(spec, r).map(([n, x]) => `${n}: ${headerValue(spec, x)}`)
      return `tab: ${status}\n${[head.length ? `\`\`\`http\n${head.join('\n')}\n\`\`\`` : '', ex !== undefined ? `\`\`\`json\n${json(ex)}\n\`\`\`` : oneLine(r.description) || 'No body.'].filter(Boolean).join('\n\n')}`
    })
    out.push(`${h} Example response\n\n${tabs(parts)}`)
  }
  return out.join('\n\n')
}

/** The headers an answer carries, by name. Content-Type is left out, as OpenAPI says (the media type gives it) */
function headersOf(spec: Spec, r: { headers?: Record<string, ResponseHeader> }): [string, ResponseHeader][] {
  return Object.entries(r.headers ?? {})
    .filter(([n]) => n.toLowerCase() !== 'content-type')
    .map(([n, x]) => [oneLine(n).replace(/[^A-Za-z0-9._-]/g, ''), deref(spec, x)] as [string, ResponseHeader])
    .filter(([n]) => n)
}

/** A header's example on one line, or a value of its type */
function headerValue(spec: Spec, x: ResponseHeader): string {
  const v = x.example !== undefined ? x.example : x.schema ? sample(spec, x.schema) : 'string'
  return oneLine(typeof v === 'string' ? v : JSON.stringify(v))
}

/** One operation, with what a page needs to list and name it */
export interface OperationRef {
  method: Method
  path: string
  op: Operation
  /** The tag it's filed under, null for none */
  tag: string | null
  title: string
}

/** Every operation the reference shows, in the spec's order, hidden ones left out */
export function operations(spec: Spec): OperationRef[] {
  const out: OperationRef[] = []
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    for (const method of METHODS) {
      const op = item?.[method]
      if (!op || typeof op !== 'object' || isHidden(op)) continue
      out.push({ method, path, op, tag: typeof list(op.tags)[0] === 'string' ? list(op.tags)[0]! : null, title: oneLine(op.summary) || `${method.toUpperCase()} ${path}` })
    }
  }
  return out
}

/** The tags in the spec's order: those it lists first, then others as operations use them */
export function tagOrder(spec: Spec, ops: OperationRef[]): { name: string; label: string; description: string }[] {
  const listed = list(spec.tags).filter((t) => t && typeof t.name === 'string')
  const used = new Set(ops.map((o) => o.tag).filter((t): t is string => !!t))
  const names = [...new Set([...listed.map((t) => t.name!), ...used])].filter((n) => used.has(n))
  return names.map((name) => {
    const t = listed.find((x) => x.name === name)
    return { name, label: oneLine(t?.['x-displayName']) || name, description: oneLine(t?.description) }
  })
}

/** The words above the list of endpoints: what the API is, where it lives and how to sign in */
export function overviewMarkdown(spec: Spec, o: { servers?: string[] } = {}): string {
  const out: string[] = []
  if (typeof spec.info?.description === 'string' && spec.info.description.trim()) out.push(spec.info.description.trim())
  const servers = o.servers?.length ? o.servers : list(spec.servers).map(serverUrl).filter(Boolean)
  if (servers.length) out.push(`## Base URL\n\n\`\`\`text\n${servers.join('\n')}\n\`\`\``)
  const ways = authWays(spec, { security: Object.keys(spec.components?.securitySchemes ?? {}).map((k) => ({ [k]: [] })) })
  if (ways.length)
    out.push(
      `## Authentication\n\n${ways
        .map((w) => {
          const how =
            w.kind === 'bearer'
              ? 'send `Authorization: Bearer <token>`'
              : w.kind === 'basic'
                ? 'send `Authorization: Basic <credentials>`'
                : `send the key in the \`${w.param}\` ${w.in === 'query' ? 'query parameter' : w.in === 'cookie' ? 'cookie' : 'header'}`
          return `- **${w.name}**: ${how}.${w.description ? ` ${w.description.replace(/\.?$/, '.')}` : ''}`
        })
        .join('\n')}`,
    )
  return out.join('\n\n')
}
