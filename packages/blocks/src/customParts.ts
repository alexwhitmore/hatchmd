import type { YamlMap, YamlValue } from '@hatch/yaml'
import { dayNumber } from './check.ts'
import type { KeySpec } from './defs.ts'

/*
 * The parts of a value a custom component's template can read with a dot:
 * {{when.daysLeft}}, {{tasks.count}}, {{stars.short}}.
 */

const isMap = (v: YamlValue | undefined): v is YamlMap => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * What Hatch works out from a date key, as {{when.daysLeft}} and so on. Worked
 * out when the block is drawn (opening the note, or publishing a site), from
 * the viewer's own today.
 */
export const DATE_PARTS: readonly string[] = ['date', 'weekday', 'daysLeft', 'daysAgo', 'days', 'relative', 'past', 'today', 'future']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export function datePart(value: string, part: string, now: Date): YamlValue | undefined {
  const day = dayNumber(value)
  if (day === null) return undefined
  const diff = day - Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000)
  const d = new Date(day * 86_400_000)
  const n = Math.abs(diff)
  switch (part) {
    case 'date':
      return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`
    case 'weekday':
      return WEEKDAYS[d.getUTCDay()]
    case 'daysLeft':
      return Math.max(0, diff)
    case 'daysAgo':
      return Math.max(0, -diff)
    case 'days':
      return n === 1 ? 'day' : 'days'
    case 'relative':
      return diff === 0 ? 'today' : diff === 1 ? 'tomorrow' : diff === -1 ? 'yesterday' : diff > 0 ? `in ${n} days` : `${n} days ago`
    case 'past':
      return diff < 0
    case 'today':
      return diff === 0
    case 'future':
      return diff > 0
  }
  return undefined
}

/**
 * What Hatch counts in an items key, as {{tasks.count}}. For each boolean item
 * key (done), also {{tasks.doneCount}} and {{tasks.donePercent}}: how many
 * items have it ticked, and that as a whole percent of all of them.
 */
export const ITEMS_PARTS: readonly string[] = ['count', '<flag>Count', '<flag>Percent']
export function itemsPart(list: YamlValue[], part: string, spec: KeySpec | undefined): YamlValue | undefined {
  if (part === 'count') return list.length
  const m = /^(\w+)(Count|Percent)$/.exec(part)
  const flag = m && spec?.itemKeys?.find((k) => k.name === m[1] && k.type === 'boolean')
  if (!m || !flag) return undefined
  const on = list.filter((it) => {
    const v = isMap(it) ? it[flag.name] : undefined
    return v === undefined || v === null || v === '' ? flag.default === 'true' : v === true
  }).length
  return m[2] === 'Count' ? on : list.length ? Math.round((on / list.length) * 100) : 0
}

/** What Hatch works out from a number key: {{stars.grouped}} is 12,345 and {{stars.short}} is 12.3k */
export const NUMBER_PARTS: readonly string[] = ['grouped', 'short']
export function numberPart(n: number, part: string): string | undefined {
  if (!Number.isFinite(n)) return undefined
  if (part === 'grouped') return n.toLocaleString('en-US', { maximumFractionDigits: 2 })
  if (part !== 'short') return undefined
  const a = Math.abs(n)
  for (const [size, unit] of [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'k'],
  ] as const) {
    // 999,950 rounds to 1000k: say 1M instead
    if (a >= size * 0.99995) return `${Number((n / size).toFixed(a >= size * 99.95 ? 0 : 1))}${unit}`
  }
  return String(Number(n.toFixed(2)))
}
