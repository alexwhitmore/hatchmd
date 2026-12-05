import type { FrontmatterValue } from './frontmatter.ts'

/**
 * Property types, the way Obsidian keeps them: one type per property name
 * for the whole vault, in `.obsidian/types.json`:
 *
 *   { "types": { "due": "date", "tags": "tags", "done": "checkbox" } }
 *
 * A declared type wins over what a value looks like, so an empty `due:` is
 * still a date and "2024" stays text where text was meant.
 */

export type PropertyType = 'text' | 'multitext' | 'number' | 'checkbox' | 'date' | 'datetime' | 'aliases' | 'tags'
export type PropertyTypes = Record<string, PropertyType>

export const PROPERTY_TYPES_PATH = '.obsidian/types.json'
const KNOWN = new Set<string>(['text', 'multitext', 'number', 'checkbox', 'date', 'datetime', 'aliases', 'tags'])
/** Obsidian gives these their types without listing them */
const BUILT_IN: PropertyTypes = { tags: 'tags', aliases: 'aliases', cssclasses: 'multitext' }

const DATE = /^\d{4}-\d{2}-\d{2}$/
const DATETIME = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2})?$/

/** The types in a types.json file. Unknown types and a broken file give none, never an error */
export function parsePropertyTypes(json: string | null): PropertyTypes {
  if (!json) return {}
  try {
    const types = (JSON.parse(json) as { types?: unknown }).types
    if (!types || typeof types !== 'object' || Array.isArray(types)) return {}
    return Object.fromEntries(Object.entries(types).filter((e): e is [string, PropertyType] => typeof e[1] === 'string' && KNOWN.has(e[1])))
  } catch {
    return {}
  }
}

/**
 * types.json with one property's type set, or removed with `undefined`.
 * Everything else in the file is kept, including types Hatch doesn't know.
 * A file that isn't JSON is left alone (null): it's the user's.
 */
export function setPropertyType(json: string | null, key: string, type: PropertyType | undefined): string | null {
  let data: Record<string, unknown> = {}
  if (json) {
    try {
      const parsed: unknown = JSON.parse(json)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
      data = parsed as Record<string, unknown>
    } catch {
      return null
    }
  }
  const types = data.types && typeof data.types === 'object' && !Array.isArray(data.types) ? { ...(data.types as Record<string, unknown>) } : {}
  if (type) types[key] = type
  else delete types[key]
  return `${JSON.stringify({ ...data, types }, null, 2)}\n`
}

/** The type of a property: declared, built in, or read from the value */
export function propertyType(key: string, value: FrontmatterValue | undefined, declared: PropertyTypes = {}): PropertyType {
  return declared[key] ?? BUILT_IN[key.toLowerCase()] ?? inferPropertyType(value)
}

/** What a value looks like, for a property nobody declared */
export function inferPropertyType(value: FrontmatterValue | undefined): PropertyType {
  if (typeof value === 'boolean') return 'checkbox'
  if (typeof value === 'number') return 'number'
  if (Array.isArray(value)) return 'multitext'
  if (typeof value === 'string' && DATE.test(value)) return 'date'
  if (typeof value === 'string' && DATETIME.test(value)) return 'datetime'
  return 'text'
}

/**
 * A value as its type wants it: "3" to 3 for a number, "yes" to true for a
 * checkbox, one tag to a list. `ok` is false when it can't be, and then the
 * value comes back unchanged so nothing is lost.
 */
export function coerceProperty(value: FrontmatterValue | undefined, type: PropertyType): { value: FrontmatterValue; ok: boolean } {
  const v = value ?? null
  if (v === null) return { value: null, ok: true }
  switch (type) {
    case 'number': {
      if (typeof v === 'number') return { value: v, ok: true }
      const n = typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : Number.NaN
      return Number.isFinite(n) ? { value: n, ok: true } : { value: v, ok: false }
    }
    case 'checkbox':
      if (typeof v === 'boolean') return { value: v, ok: true }
      if (typeof v === 'string' && /^(true|yes|on|1)$/i.test(v.trim())) return { value: true, ok: true }
      if (typeof v === 'string' && /^(false|no|off|0)$/i.test(v.trim())) return { value: false, ok: true }
      return { value: v, ok: false }
    case 'date':
    case 'datetime': {
      const s = typeof v === 'string' ? v.trim() : ''
      if (type === 'date' && DATE.test(s)) return { value: s, ok: true }
      if (type === 'datetime' && (DATETIME.test(s) || DATE.test(s))) return { value: s, ok: true }
      return { value: v, ok: false }
    }
    case 'multitext':
    case 'aliases':
    case 'tags': {
      const list = Array.isArray(v)
        ? v
        : typeof v === 'string'
          ? v
              .split(',')
              .map((s) => s.trim())
              .filter(Boolean)
          : [v]
      // Tags are written without their #
      return { value: type === 'tags' ? list.map((t) => (typeof t === 'string' ? t.replace(/^#/, '') : t)) : list, ok: true }
    }
    case 'text':
      return Array.isArray(v) ? { value: v, ok: false } : { value: typeof v === 'string' ? v : String(v), ok: true }
  }
}
