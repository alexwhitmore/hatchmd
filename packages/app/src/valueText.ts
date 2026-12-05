/**
 * A property value as one line of text. Nested values show as JSON, the way
 * collections show them, never as "[object Object]".
 */
export function valueText(v: unknown): string {
  if (v === null || v === undefined) return ''
  if (typeof v === 'string') return v
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v)
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString()
  if (Array.isArray(v)) return v.map((x) => valueText(x)).join(', ')
  try {
    return JSON.stringify(v) ?? ''
  } catch {
    return ''
  }
}
