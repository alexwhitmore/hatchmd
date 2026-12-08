// Properties a site reads that won't read. A post whose date is "Dec 3" quietly
// becomes a page without a date, and a number property holding "five" drops out of
// a sorted collection, so the build says which note and which property, the way a
// docs framework checks frontmatter against a schema.
import { coerceProperty, type FrontmatterValue, type PropertyType, type PropertyTypes } from '@hatch/markdown'

/** The site's own date properties: posts' dates, and when a page last changed */
const SITE_DATES = ['date', 'created', 'updated'] as const

const WANT: Record<PropertyType, string> = {
  date: 'a date like 2026-12-08',
  datetime: 'a date like 2026-12-08 or 2026-12-08T09:30',
  number: 'a number',
  checkbox: 'true or false',
  text: 'one line of text',
  multitext: 'a list',
  aliases: 'a list',
  tags: 'a list',
}

const shown = (v: FrontmatterValue) => {
  const s = typeof v === 'string' ? `"${v}"` : JSON.stringify(v)
  return s.length > 40 ? `${s.slice(0, 39)}…` : s
}

/**
 * One line for each property of a published note that its type can't read: the
 * site's date properties always, and every property `.obsidian/types.json` declares.
 * At most `limit` lines, then one that counts the rest.
 */
export function propertyProblems(notes: readonly { path: string; frontmatter: Record<string, FrontmatterValue> }[], declared: PropertyTypes, limit = 20): string[] {
  const out: string[] = []
  for (const n of notes) {
    for (const [key, value] of Object.entries(n.frontmatter)) {
      if (value === null || value === undefined || value === '') continue
      const site = (SITE_DATES as readonly string[]).includes(key.toLowerCase())
      const type: PropertyType | undefined = declared[key] ?? (site ? 'datetime' : undefined)
      if (!type) continue
      // The site reads its own dates by their first ten characters, so 2026-12-08T09:30:00.000Z is fine
      if (!declared[key] ? typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/.test(value.trim()) : coerceProperty(value, type).ok) continue
      const effect = site && !declared[key] ? (key.toLowerCase() === 'updated' ? ', so Last updated falls back to the file’s time' : ', so the page shows no date') : ', as .obsidian/types.json says'
      out.push(`${n.path}: ${key} is ${shown(value)}, not ${WANT[type]}${effect}.`)
    }
  }
  return out.length > limit ? [...out.slice(0, limit), `${out.length - limit} more properties don’t read as their type (${out.length} in all).`] : out
}
