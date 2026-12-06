/**
 * Filling `{{field}}` in a routine's line or text. Values come from feeds and
 * other people's servers, so they go in as text, never as Markdown: escaped,
 * on one line, capped. A value inside a link's address must be an http(s)
 * address, or the whole line is skipped.
 */
import { escapeText } from '@hatch/markdown'
import { formatDate } from '@hatch/vault'

const MAX_VALUE = 500

/** Markdown the routine made itself from the vault (a query's link), which goes in as is */
export class Markup {
  constructor(readonly text: string) {}
}

/** The value at a dot path (`feed.items`, `author.name`) in plain data */
export function at(scope: unknown, path: string): unknown {
  let v = scope
  for (const k of path.split('.')) {
    // Own fields only: "constructor" or "toString" aren't data
    if (!v || typeof v !== 'object' || !Object.hasOwn(v, k)) return undefined
    v = (v as Record<string, unknown>)[k]
  }
  return v
}

function plain(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean') return String(v)
  if (Array.isArray(v)) return v.map(plain).filter(Boolean).join(', ')
  return ''
}

function safeUrl(v: string): string | null {
  try {
    const u = new URL(v.trim())
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null
    return u.href.replace(/[()<>\s]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'))
  } catch {
    return null
  }
}

/**
 * `template` with each `{{path}}` filled from `item` first, then `scope`. `{{date}}`, `{{time}}` and
 * `{{date:FORMAT}}` are the run's local date. Returns null when a link's address isn't a web address.
 */
export function fill(template: string, item: unknown, scope: Record<string, unknown>, now: Date): string | null {
  let bad = false
  const out = template.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*(?::\s*([^}]*?)\s*)?\}\}/g, (_m, path: string, fmt: string | undefined, offset: number, whole: string) => {
    if (path === 'date' || path === 'time') return formatDate(now, fmt || (path === 'date' ? 'YYYY-MM-DD' : 'HH:mm'))
    const v = item !== undefined && at(item, path) !== undefined ? at(item, path) : at(scope, path)
    if (v instanceof Markup) return v.text
    const text = plain(v).replace(/\s+/g, ' ').trim().slice(0, MAX_VALUE)
    // Inside "](...)": the whole address must be a web address, and after a fixed start it is a part of one
    const before = /\]\(([^)\s]*)$/.exec(whole.slice(0, offset))
    if (before) {
      if (before[1] && !/^(https?:\/\/|\{\{)/i.test(before[1])) bad = true
      if (before[1]) return encodeURIComponent(text).replace(/[()]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())
      const url = safeUrl(text)
      if (!url) bad = true
      return url ?? ''
    }
    const lineStart = offset === 0 || whole[offset - 1] === '\n'
    return escapeText(text, lineStart)
  })
  return bad ? null : out
}
