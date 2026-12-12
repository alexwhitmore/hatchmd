import { chartData } from './liveData.ts'
import { parseYaml, YamlError, type YamlMap, type YamlValue } from '@hatch/yaml'
import { type BlockDef, blockDef, type KeySpec } from './defs.ts'
import { DEFAULT_PROMPT_APPS, PROMPT_APPS, promptApp } from './promptLinks.ts'
import { isMap } from './shared.ts'
import { sketchProblems } from './sketchParse.ts'

/** A problem found in a block, tied to one line. */
export interface Diagnostic {
  /** 0-based line in the block's text */
  line: number
  /** What is wrong, in plain words */
  message: string
  /** Errors stop the block from drawing. Warnings do not. */
  severity: 'error' | 'warning'
}

/** One tab of a tabs block. */
export interface Tab {
  /** Text on the tab button */
  title: string
  /** Markdown shown under it */
  body: string
}

/** The result of reading a block with `parseBlock`. */
export interface Parsed {
  /** The block's YAML as a map (empty when it can't be read) */
  data: YamlMap
  /** For tabs */
  tabs: Tab[]
  /** Everything wrong with the block, in line order */
  diagnostics: Diagnostic[]
}

/**
 * Whether Hatch should draw this block. Other Obsidian plugins use the same
 * names (Charts has more chart types, Buttons has its own keys), so a block
 * that's clearly theirs stays plain code instead of showing an error.
 */
export function claims(name: string, src: string): boolean {
  const def = blockDef(name)
  if (!def) return false
  if (def.name !== 'chart' && def.name !== 'button') return true
  let d: YamlValue
  try {
    d = src.trim() ? parseYaml(src) : {}
  } catch {
    return true
  }
  if (!isMap(d)) return true
  if (def.name === 'chart') return d.type === undefined || d.type === null || def.keys[0]!.values!.includes(scalarText(d.type))
  return !Object.keys(d).length || 'text' in d || 'link' in d
}

/** Read a block and say what's wrong with it, line by line */
export function parseBlock(name: string, src: string): Parsed {
  const def = blockDef(name)
  return def ? parseWith(def, src) : { data: {}, tabs: [], diagnostics: [] }
}

/** parseBlock with a definition in hand, for one not registered yet (a component being written) */
export function parseWith(def: BlockDef, src: string): Parsed {
  const out: Parsed = { data: {}, tabs: [], diagnostics: [] }
  if (def.body === 'tabs') return def.name === 'columns' ? checkColumns(parseTabs(src, out, 'column', def), src) : parseTabs(src, out, def.marker ?? 'tab', def)
  if (def.body === 'markdown') {
    out.tabs = [{ title: '', body: src.trim() }]
    if (def.name === 'sketch') out.diagnostics = sketchProblems(src)
    return out
  }
  const lines = src.split('\n')
  const err = (line: number, message: string, severity: Diagnostic['severity'] = 'error') => out.diagnostics.push({ line: Math.max(0, Math.min(line, lines.length - 1)), message, severity })
  let raw: YamlValue
  try {
    raw = src.trim() ? parseYaml(src) : {}
  } catch (e) {
    if (e instanceof YamlError) err(e.line - 1, e.message.replace(/ \(line \d+\)$/, ''))
    else err(0, String(e))
    return out
  }
  if (!isMap(raw)) {
    err(0, `Write a ${def.title.toLowerCase()} as "key: value" lines`)
    return out
  }
  out.data = raw
  const top = topKeyLines(lines)
  checkMap(def, def.keys, raw, (k) => top.get(k) ?? 0, lines.length - 1, err, def.title.toLowerCase())
  // Keys with item lists: check each item against its keys
  for (const spec of def.keys) {
    const v = raw[spec.name]
    if (spec.type !== 'items' || !Array.isArray(v)) continue
    const starts = itemLines(lines, top.get(spec.name) ?? 0)
    v.forEach((item, i) => {
      const at = starts[i] ?? top.get(spec.name) ?? 0
      if (!isMap(item)) return err(at, `Each of "${spec.name}" needs ${spec.itemKeys!.map((k) => `"${k.name}"`).join(' and ')}`)
      checkMap(def, spec.itemKeys!, item, (k) => findKey(lines, k, at), at, err, `"${spec.name}" item`)
    })
  }
  extra(def, raw, lines, top, err)
  return out
}

function checkMap(def: BlockDef, keys: KeySpec[], map: YamlMap, lineOf: (k: string) => number, endLine: number, err: (l: number, m: string, s?: Diagnostic['severity']) => void, what: string) {
  for (const [k, v] of Object.entries(map)) {
    const spec = keys.find((s) => s.name === k)
    if (!spec) {
      const near = closest(
        k,
        keys.map((s) => s.name),
      )
      err(lineOf(k), `A ${what} has no "${k}"${near ? `. Did you mean "${near}"?` : ''}`, 'warning')
      continue
    }
    const problem = typeProblem(spec, v)
    if (problem) err(lineOf(k), `"${k}" ${problem}`)
  }
  for (const s of keys) if (s.required && map[s.name] === undefined) err(endLine, `A ${what} needs "${s.name}"`)
}

/** A date written as 2026-06-14, as days since 1970. Null when it isn't a real date */
export function dayNumber(v: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim())
  if (!m) return null
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  const d = new Date(t)
  return d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? t / 86_400_000 : null
}

/** A plain value as text. A list or map is never one of an enum's choices */
const scalarText = (v: YamlValue | undefined): string => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : '')

function typeProblem(spec: KeySpec, v: YamlValue): string | null {
  if (v === null) return spec.required ? 'is empty' : null
  switch (spec.type) {
    case 'number':
      return typeof v === 'number' || (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) ? null : 'should be a number'
    case 'boolean':
      return typeof v === 'boolean' ? null : 'should be true or false'
    case 'enum':
      return spec.values!.includes(scalarText(v))
        ? null
        : `should be ${spec
            .values!.map((x) => `"${x}"`)
            .join(', ')
            .replace(/, ([^,]*)$/, ' or $1')}`
    case 'list':
    case 'items':
      return Array.isArray(v) ? null : 'should be a list, one "- item" per line or [a, b]'
    case 'date':
      return typeof v === 'string' && dayNumber(v) !== null ? null : 'should be a date like 2026-06-14'
    case 'text':
    case 'link':
    case 'image':
      return typeof v === 'object' ? 'should be text' : null
  }
}

function extra(def: BlockDef, d: YamlMap, lines: string[], top: Map<string, number>, err: (l: number, m: string, s?: Diagnostic['severity']) => void) {
  const at = (k: string) => top.get(k) ?? 0
  if (def.name === 'chart') {
    const from = d.collection !== undefined && d.collection !== null
    const source = d.source !== undefined && d.source !== null
    const live = (d.url !== undefined && d.url !== null) || source
    if (live) {
      const bad = chartData(d)
      if (typeof bad === 'string') err(at(source ? 'source' : 'url'), bad)
      if (d.labels !== undefined) err(at('labels'), `A chart from a ${source ? 'source' : 'url'} takes its labels from there (x): leave out "labels"`, 'warning')
    } else if (!from && d.labels === undefined) err(lines.length - 1, 'A chart needs "labels" and "series", a "collection", a "url" or a "source"')
    else if (!from && d.series === undefined) err(lines.length - 1, 'A chart needs "series"')
    if (!live && !from && Array.isArray(d.series))
      d.series.forEach((s, i) => isMap(s) && s.data === undefined && err(itemLines(lines, at('series'))[i] ?? at('series'), 'A "series" item needs "data"'))
    if (from && (d.labels !== undefined || d.series !== undefined))
      err(at(d.labels !== undefined ? 'labels' : 'series'), 'A chart from a collection takes its numbers from there: leave out "labels" and "series"', 'warning')
  }
  if (def.name === 'chart' && Array.isArray(d.labels) && Array.isArray(d.series)) {
    const starts = itemLines(lines, at('series'))
    d.series.forEach((s, i) => {
      if (!isMap(s) || !Array.isArray(s.data)) return
      const line = findKey(lines, 'data', starts[i] ?? at('series'))
      if (s.data.some((x) => !(typeof x === 'number' || (typeof x === 'string' && Number.isFinite(Number(x)))))) err(line, '"data" should be numbers only')
      else if (s.data.length !== (d.labels as YamlValue[]).length)
        err(line, `"data" has ${s.data.length} ${s.data.length === 1 ? 'number' : 'numbers'} for ${(d.labels as YamlValue[]).length} labels`, 'warning')
    })
  }
  if (def.name === 'progress' && d.max !== undefined && Number(d.max) <= 0) err(at('max'), '"max" should be more than 0')
  if (def.name === 'toc' && d.depth !== undefined) {
    const n = Number(d.depth)
    if (!(Number.isInteger(n) && n >= 1 && n <= 6)) err(at('depth'), '"depth" should be 1 to 6')
  }
  if (def.name === 'button' && typeof d.link === 'string' && /^\s*javascript:/i.test(d.link)) err(at('link'), "That kind of link isn't allowed")
  if (def.name === 'prompt') {
    const text = scalarText(d.prompt ?? '')
    if (d.prompt !== undefined && !text.trim()) err(at('prompt'), '"prompt" is empty')
    const ids = Array.isArray(d.apps) ? d.apps.map(scalarText) : DEFAULT_PROMPT_APPS
    const long: string[] = []
    for (const id of ids) {
      const app = promptApp(id)
      if (!app) err(at('apps'), `"${id}" isn't an app the prompt can open. Use ${PROMPT_APPS.map((x) => x.id).join(', ')}`, 'warning')
      else if (text.trim() && app.link(text.trim()).length > app.maxLink) long.push(app.label)
    }
    if (long.length) err(at('prompt'), `The prompt is too long for a link to ${long.join(', ')}, so readers copy it instead. Shorten it, or point the agent at a page to read`, 'warning')
  }
  if (def.name === 'cards' && d.cols !== undefined) {
    const n = Number(d.cols)
    if (!(Number.isInteger(n) && n >= 1 && n <= 4)) err(at('cols'), '"cols" should be 1 to 4')
  }
}

/** Most columns a Columns block draws side by side */
export const MAX_COLUMNS = 4

/** A column's share of the width, from its "column: 2" line. 1 when there's no number */
export function columnShare(title: string): number {
  const n = /^\d+(?:\.\d+)?$/.test(title.trim()) ? Number(title) : 1
  return n > 0 && n <= 12 ? n : 1
}

/** A column line takes a width or nothing; more than four columns don't fit side by side */
function checkColumns(out: Parsed, src: string): Parsed {
  const starts = src.split('\n').flatMap((l, i) => (/^column:/i.test(l) ? [{ i, rest: l.slice(7).trim() }] : []))
  for (const s of starts) {
    if (s.rest && !(/^\d+(?:\.\d+)?$/.test(s.rest) && Number(s.rest) > 0 && Number(s.rest) <= 12))
      out.diagnostics.push({ line: s.i, message: '"column:" takes a width from 1 to 12, like "column: 2", or nothing', severity: 'warning' })
  }
  if (starts.length > MAX_COLUMNS)
    out.diagnostics.push({ line: starts[MAX_COLUMNS]!.i, message: `Up to ${MAX_COLUMNS} columns fit side by side. Start another Columns block for more`, severity: 'warning' })
  return out
}

function parseTabs(src: string, out: Parsed, marker: string, def: BlockDef): Parsed {
  const lines = src.split('\n')
  const head = settingsLines(lines, marker, def)
  if (head) readSettings(def, lines.slice(0, head), out)
  let cur: { title: string; body: string[] } | null = null
  const tabs: { title: string; body: string[] }[] = []
  const word = marker[0]!.toUpperCase() + marker.slice(1)
  const start = new RegExp(`^${marker}:\\s*(.*)$`, 'i')
  // A "tab:" line inside a code block is the code's own text, not a new tab
  let fence: string | null = null
  lines.forEach((l, i) => {
    const f = /^\s*(`{3,}|~{3,})/.exec(l)
    if (f) {
      if (fence === null) fence = f[1]!
      else if (f[1]![0] === fence[0] && f[1]!.length >= fence.length && !l.trim().slice(f[1]!.length).trim()) fence = null
    }
    if (i < head) return
    const m = fence === null || f ? start.exec(l) : null
    if (m && !f) {
      cur = { title: m[1]!.trim() || `${word} ${tabs.length + 1}`, body: [] }
      tabs.push(cur)
    } else if (cur) (cur as { body: string[] }).body.push(l)
    else if (l.trim()) out.diagnostics.push({ line: i, message: `Start each ${marker} with a "${marker}: Name" line`, severity: 'error' })
  })
  if (!tabs.length && !out.diagnostics.length) out.diagnostics.push({ line: 0, message: `Add a "${marker}: Name" line to start a ${marker}`, severity: 'error' })
  out.tabs = tabs.map((t) => ({ title: t.title, body: t.body.join('\n').trim() }))
  const at = (k: string) => topKeyLines(lines).get(k) ?? 0
  const open = scalarText(out.data.open).trim()
  if (open && out.tabs.length && !out.tabs.some((t) => sameTab(t.title, open)))
    out.diagnostics.push({ line: at('open'), message: `No tab is called "${open}". Tabs here: ${out.tabs.map((t) => t.title).join(', ')}`, severity: 'warning' })
  if (out.data.start !== undefined && out.data.start !== null && !(Number.isInteger(Number(out.data.start)) && Number(out.data.start) >= 0))
    out.diagnostics.push({ line: at('start'), message: '"start" should be a whole number, like 4', severity: 'warning' })
  return out
}

/** Whether a tab's name matches one written in a setting, ignoring case */
export const sameTab = (title: string, name: string): boolean => title.trim().toLowerCase() === name.trim().toLowerCase()

/**
 * How many lines at the top of a tabs-style block are its settings ("sync: off" above the
 * first "tab:" line). 0 when the block takes none, or the top isn't all "key: value" lines
 */
function settingsLines(lines: string[], marker: string, def: BlockDef): number {
  if (!def.keys.length) return 0
  const start = new RegExp(`^${marker}:`, 'i')
  const first = lines.findIndex((l) => start.test(l) || /^\s*(`{3,}|~{3,})/.test(l))
  const head = first < 0 ? lines.length : first
  const top = lines.slice(0, head)
  return top.some((l) => l.trim()) && top.every((l) => !l.trim() || /^[A-Za-z][\w-]*\s*:(?:\s|$)/.test(l)) ? head : 0
}

function readSettings(def: BlockDef, lines: string[], out: Parsed) {
  const err = (line: number, message: string, severity: Diagnostic['severity'] = 'error') => out.diagnostics.push({ line: Math.max(0, Math.min(line, lines.length - 1)), message, severity })
  let raw: YamlValue
  try {
    raw = parseYaml(lines.join('\n'))
  } catch (e) {
    if (e instanceof YamlError) err(e.line - 1, e.message.replace(/ \(line \d+\)$/, ''))
    return
  }
  if (!isMap(raw)) return
  out.data = raw
  const top = topKeyLines(lines)
  checkMap(def, def.keys, raw, (k) => top.get(k) ?? 0, lines.length - 1, err, def.title.toLowerCase())
}

/** Line of each top-level key */
export function topKeyLines(lines: string[]): Map<string, number> {
  const m = new Map<string, number>()
  lines.forEach((l, i) => {
    const k = /^([^\s#:-][^:]*?)\s*:(?:\s|$)/.exec(l)
    if (k && !m.has(k[1]!.replace(/^["']|["']$/g, ''))) m.set(k[1]!.replace(/^["']|["']$/g, ''), i)
  })
  return m
}

/** Lines where each "- " item under a key starts */
function itemLines(lines: string[], keyLine: number): number[] {
  const out: number[] = []
  for (let i = keyLine + 1; i < lines.length; i++) {
    const l = lines[i]!
    if (l.trim() && !/^\s/.test(l)) break
    if (/^\s*-(\s|$)/.test(l)) out.push(i)
  }
  return out
}

function findKey(lines: string[], key: string, from: number): number {
  for (let i = from; i < lines.length; i++) {
    if (i > from && /^\S/.test(lines[i]!)) break
    if (new RegExp(`^\\s*(?:-\\s+)?${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:`).test(lines[i]!)) return i
  }
  return from
}

function closest(word: string, options: string[]): string | null {
  let best: string | null = null
  let bestD = 3
  for (const o of options) {
    const d = distance(word.toLowerCase(), o.toLowerCase())
    if (d < bestD) [best, bestD] = [o, d]
  }
  return best
}

function distance(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 9
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]!
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j]!
      row[j] = Math.min(row[j]! + 1, row[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))
      prev = tmp
    }
  }
  return row[b.length]!
}
