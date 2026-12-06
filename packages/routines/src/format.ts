/**
 * The routine file: `.hatch/routines/<id>.yaml`, a trigger and a list of steps
 * from a fixed set. `checkRoutine` reads one the way the runner will and says
 * every problem in plain words, so people, agents and the runner agree on what
 * a file means.
 */
import { secretsIn } from '@hatch/sessions'
import { parseYaml, YamlError, type YamlValue } from '@hatch/yaml'

export const ROUTINES_DIR = '.hatch/routines'
/** The most steps a routine has, and the most items one step hands on */
export const MAX_STEPS = 20
export const MAX_ITEMS = 100
/** A schedule runs at most this often */
export const MIN_EVERY_MINUTES = 15

export type Schedule = { every: number } | { at: string; days: number[] }

export type Step = { fetch: string; as: string; key?: string } | { pick: string; as: string; new?: string; max: number } | { query: QuerySpec; as: string } | { write: WriteSpec }

export interface QuerySpec {
  folder?: string
  tag?: string
  where?: { property: string; op: string; value?: unknown }[]
  sort?: { property: string; direction: 'asc' | 'desc' }[]
  limit: number
}

export interface WriteSpec {
  /** Exactly one of note, daily and create says where */
  note?: string
  daily?: boolean
  create?: { folder: string; title: string; template?: string }
  section?: string
  /** One line per item of this list, or `text` once */
  each?: string
  line?: string
  text?: string
}

export interface Routine {
  id: string
  name: string
  schedule: Schedule
  timezone?: string
  steps: Step[]
}

export interface Checked {
  routine: Routine | null
  problems: string[]
}

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const NAME = /^[a-z][a-z0-9_]{0,31}$/
const ID = /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/
const QUERY_OPS = ['=', '!=', '<', '<=', '>', '>=', 'contains', 'in', 'exists']

/**
 * "every 30 minutes", "every 2 hours", "every day at 07:30", "every weekday at 08:00",
 * "every monday at 09:00", "every monday and thursday at 18:15"
 */
export function parseSchedule(text: string): Schedule | string {
  const t = text.trim().toLowerCase().replace(/\s+/g, ' ')
  const every = /^every (?:(\d+) )?(minute|minutes|hour|hours)$/.exec(t)
  if (every) {
    const n = Number(every[1] ?? 1) * (every[2]!.startsWith('hour') ? 60 : 1)
    if (n < MIN_EVERY_MINUTES) return `A routine runs at most every ${MIN_EVERY_MINUTES} minutes, and "${text}" is more often.`
    if (n > 7 * 24 * 60) return `"${text}" is longer than a week. Use "every <day> at <time>" instead.`
    return { every: n }
  }
  const at = /^every (.+) at (\d{1,2}):(\d{2})$/.exec(t)
  if (at) {
    const h = Number(at[2])
    const m = Number(at[3])
    if (h > 23 || m > 59) return `"${at[2]}:${at[3]}" isn't a time of day. Use 24-hour time, like 07:30 or 18:00.`
    const when = at[1]!
    let days: number[]
    if (when === 'day') days = [0, 1, 2, 3, 4, 5, 6]
    else if (when === 'weekday') days = [1, 2, 3, 4, 5]
    else {
      days = []
      for (const d of when.split(/,? and |, /)) {
        const i = DAY_NAMES.indexOf(d.replace(/s$/, ''))
        if (i < 0) return `"${d}" isn't a day. Use day, weekday, or day names like monday.`
        if (!days.includes(i)) days.push(i)
      }
      days.sort((a, b) => a - b)
    }
    return { at: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`, days }
  }
  return `"${text}" isn't a schedule. Write it like "every 30 minutes", "every day at 07:30" or "every monday at 09:00".`
}

/** A value as the person wrote it, for problems */
const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v ?? null))
const isMap = (v: unknown): v is Record<string, YamlValue> => !!v && typeof v === 'object' && !Array.isArray(v)

/** A vault path as the vault will use it: forward slashes, no empty or blank segments */
const cleanPath = (p: string) =>
  p
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg && seg !== '.')
    .join('/')

/** True for a path that is or goes through a hidden folder or file, or climbs out with .. */
export const hiddenPath = (p: string) =>
  p
    .replace(/\\/g, '/')
    .split('/')
    .some((seg) => seg.trim().startsWith('.'))

/** Reads a routine file. `id` is its file name without `.yaml`. */
export function checkRoutine(id: string, source: string): Checked {
  const problems: string[] = []
  const say = (p: string) => problems.push(p)
  if (!ID.test(id)) say(`The file name "${id}" should be lowercase letters, numbers and dashes, like morning-reading, 64 at most.`)
  const keys = secretsIn(source, { headers: true })
  if (keys.length) say(`It holds ${keys.length === 1 ? `a ${keys[0]}` : `keys (${keys.join(', ')})`}. Keys never go in the vault: name one with "key:" and the runner fills it in.`)
  let doc: YamlValue
  try {
    doc = parseYaml(source)
  } catch (e) {
    return { routine: null, problems: [...problems, `It isn't valid YAML${e instanceof YamlError ? `: ${e.message}` : ''}.`] }
  }
  if (!isMap(doc)) return { routine: null, problems: [...problems, 'It should be a map with name, on and steps.'] }
  for (const k of Object.keys(doc)) if (!['name', 'on', 'timezone', 'steps'].includes(k)) say(`"${k}" isn't a routine setting. A routine has name, on, timezone and steps.`)

  const name = typeof doc.name === 'string' && doc.name.trim() ? doc.name.trim().slice(0, 120) : (say('Give it a name, like "name: Morning reading list".'), id)

  let schedule: Schedule | null = null
  if (!isMap(doc.on) || typeof doc.on.schedule !== 'string') say('Say when it runs, like "on: { schedule: every day at 07:30 }".')
  else {
    const s = parseSchedule(doc.on.schedule)
    if (typeof s === 'string') say(s)
    else schedule = s
    for (const k of Object.keys(doc.on)) if (k !== 'schedule') say(`"on: ${k}" isn't supported yet. Use "schedule".`)
  }

  let timezone: string | undefined
  if (doc.timezone !== undefined) {
    if (typeof doc.timezone !== 'string' || !validZone(doc.timezone)) say(`"${show(doc.timezone)}" isn't a time zone. Use a name like Europe/London or America/Denver.`)
    else timezone = doc.timezone
  }

  const steps: Step[] = []
  const names = new Set<string>()
  if (!Array.isArray(doc.steps) || !doc.steps.length) say('Add steps, a list of fetch, pick, query and write.')
  else if (doc.steps.length > MAX_STEPS) say(`It has ${doc.steps.length} steps, and a routine has at most ${MAX_STEPS}.`)
  else
    doc.steps.forEach((raw, i) => {
      const step = readStep(raw, `Step ${i + 1}`, names, say)
      if (step) steps.push(step)
      // A step with problems still names its result, so later steps aren't blamed for it
      if (isMap(raw) && typeof raw.as === 'string' && NAME.test(raw.as)) names.add(raw.as)
    })

  if (!steps.some((s) => 'write' in s) && Array.isArray(doc.steps) && doc.steps.length) say('Nothing is written. End with a write step, or the routine does nothing anyone sees.')
  return { routine: problems.length || !schedule ? null : { id, name, schedule, ...(timezone ? { timezone } : {}), steps }, problems }
}

function validZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

const KINDS = ['fetch', 'pick', 'query', 'write']

function readStep(raw: YamlValue, at: string, names: Set<string>, say: (p: string) => void): Step | null {
  if (!isMap(raw)) return (say(`${at} should be a map, like "- fetch: https://...".`), null)
  const kinds = KINDS.filter((k) => k in raw)
  if (kinds.length !== 1) return (say(`${at} should be one of ${KINDS.join(', ')}${kinds.length ? `, not ${kinds.join(' and ')} together` : ''}.`), null)
  const kind = kinds[0]!
  const allowed: Record<string, string[]> = { fetch: ['fetch', 'as', 'key'], pick: ['pick', 'as', 'new', 'max'], query: ['query', 'as'], write: ['write'] }
  for (const k of Object.keys(raw)) if (!allowed[kind]!.includes(k)) say(`${at} (${kind}) doesn't take "${k}". It takes ${allowed[kind]!.join(', ')}.`)
  const as = (): string | null => {
    if (typeof raw.as !== 'string' || !NAME.test(raw.as)) return (say(`${at} needs "as:", a short name for its result like feed (lowercase letters, numbers, _).`), null)
    if (names.has(raw.as)) return (say(`${at} reuses the name "${raw.as}". Give each result its own name.`), null)
    return raw.as
  }
  const known = (path: string, what: string) => {
    const head = path.split('.')[0]!
    if (!names.has(head)) say(`${at} ${what} "${path}", but no earlier step is named "${head}".`)
  }

  if (kind === 'fetch') {
    const url = raw.fetch
    const name = as()
    let ok = typeof url === 'string'
    if (ok) {
      try {
        const u = new URL(url as string)
        if (u.protocol !== 'https:') {
          say(`${at} fetches "${show(url)}". Only https addresses are fetched.`)
          ok = false
        }
        if (u.username || u.password) {
          say(`${at} has a name or password in its address. Name a key with "key:" instead.`)
          ok = false
        }
      } catch {
        say(`${at} fetches "${show(url)}", which isn't an address.`)
        ok = false
      }
    } else say(`${at} needs an address, like "fetch: https://example.com/feed.json".`)
    if (raw.key !== undefined && (typeof raw.key !== 'string' || !NAME.test(raw.key))) say(`${at} names its key "${show(raw.key)}". Use a short name like github, set up on the runner.`)
    return ok && name ? { fetch: url as string, as: name, ...(typeof raw.key === 'string' ? { key: raw.key } : {}) } : null
  }

  if (kind === 'pick') {
    const name = as()
    if (typeof raw.pick !== 'string' || !/^[a-z][a-z0-9_]*(\.[A-Za-z0-9_-]+)*$/.test(raw.pick)) return (say(`${at} needs a list to pick from, like "pick: feed.items".`), null)
    known(raw.pick, 'picks from')
    if (raw.new !== undefined && (typeof raw.new !== 'string' || !raw.new)) say(`${at} "new:" names the field that tells items apart, like url or id.`)
    const max = raw.max ?? 20
    if (typeof max !== 'number' || !Number.isInteger(max) || max < 1 || max > MAX_ITEMS) say(`${at} "max:" is a whole number from 1 to ${MAX_ITEMS}.`)
    return name ? { pick: raw.pick, as: name, ...(typeof raw.new === 'string' ? { new: raw.new } : {}), max: typeof max === 'number' ? Math.min(MAX_ITEMS, Math.max(1, Math.floor(max))) : 20 } : null
  }

  if (kind === 'query') {
    const name = as()
    const q = raw.query
    if (!isMap(q)) return (say(`${at} "query:" is a map with folder, tag, where, sort and limit.`), null)
    for (const k of Object.keys(q)) if (!['folder', 'tag', 'where', 'sort', 'limit'].includes(k)) say(`${at} query doesn't take "${k}".`)
    const where: QuerySpec['where'] = []
    for (const w of Array.isArray(q.where) ? q.where : q.where === undefined ? [] : [null]) {
      if (!isMap(w) || typeof w.property !== 'string') {
        say(`${at} "where:" is a list like "- { property: status, op: '=', value: open }".`)
        continue
      }
      for (const k of Object.keys(w)) if (!['property', 'op', 'value'].includes(k)) say(`${at} where doesn't take "${k}". It takes property, op and value.`)
      const op = w.op === undefined ? '=' : typeof w.op === 'string' ? w.op : ''
      if (!QUERY_OPS.includes(op)) say(`${at} op "${show(w.op)}" isn't one of ${QUERY_OPS.join(' ')}.`)
      where.push({ property: w.property, op, ...(w.value !== undefined ? { value: w.value } : {}) })
    }
    const sort: QuerySpec['sort'] = []
    for (const s of Array.isArray(q.sort) ? q.sort : q.sort === undefined ? [] : [null]) {
      if (!isMap(s) || typeof s.property !== 'string') {
        say(`${at} "sort:" is a list like "- { property: date, direction: desc }".`)
        continue
      }
      for (const k of Object.keys(s)) if (!['property', 'direction'].includes(k)) say(`${at} sort doesn't take "${k}". It takes property and direction.`)
      if (s.direction !== undefined && s.direction !== 'asc' && s.direction !== 'desc') say(`${at} direction is asc or desc, not "${show(s.direction)}".`)
      sort.push({ property: s.property, direction: s.direction === 'desc' ? 'desc' : 'asc' })
    }
    const limit = q.limit ?? 50
    if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_ITEMS) say(`${at} "limit:" is a whole number from 1 to ${MAX_ITEMS}.`)
    if (q.tag !== undefined && (typeof q.tag !== 'string' || !q.tag.trim())) say(`${at} "tag:" is one tag, like reading.`)
    if (q.folder !== undefined && (typeof q.folder !== 'string' || hiddenPath(q.folder))) say(`${at} can't look in "${show(q.folder)}". Hidden folders stay out of routines.`)
    return name
      ? {
          query: {
            ...(typeof q.folder === 'string' ? { folder: cleanPath(q.folder) } : {}),
            ...(typeof q.tag === 'string' ? { tag: q.tag.trim().replace(/^#/, '') } : {}),
            ...(where.length ? { where } : {}),
            ...(sort.length ? { sort } : {}),
            limit: typeof limit === 'number' ? Math.min(MAX_ITEMS, Math.max(1, Math.floor(limit))) : 50,
          },
          as: name,
        }
      : null
  }

  const w = raw.write
  if (!isMap(w)) return (say(`${at} "write:" is a map that says where (note, daily or create) and what (line with each, or text).`), null)
  for (const k of Object.keys(w)) if (!['note', 'daily', 'create', 'section', 'each', 'line', 'text'].includes(k)) say(`${at} write doesn't take "${k}".`)
  const where = ['note', 'daily', 'create'].filter((k) => w[k] !== undefined && w[k] !== false)
  if (where.length !== 1) say(`${at} write says where with exactly one of note, daily: true, or create.`)
  if (w.note !== undefined && (typeof w.note !== 'string' || !w.note.trim() || hiddenPath(w.note))) say(`${at} can't write to "${show(w.note)}". Name a note path outside hidden folders.`)
  else if (
    typeof w.note === 'string' &&
    cleanPath(w.note)
      .split('/')
      .some((seg) => /[:*?"<>|#^[\]]/.test(seg))
  )
    say(`${at} note "${w.note}" has a character note names can't have (: * ? " < > | # ^ [ ]).`)
  if (w.daily !== undefined && w.daily !== true && w.daily !== false) say(`${at} "daily:" is true or false.`)
  let create: WriteSpec['create']
  if (w.create !== undefined) {
    const c = w.create
    if (isMap(c)) for (const k of Object.keys(c)) if (!['folder', 'title', 'template'].includes(k)) say(`${at} create doesn't take "${k}". It takes folder, title and template.`)
    if (!isMap(c) || typeof c.title !== 'string' || !c.title.trim()) say(`${at} "create:" needs a title, like "create: { folder: Inbox, title: '{{title}}' }".`)
    else if (c.folder !== undefined && (typeof c.folder !== 'string' || hiddenPath(c.folder))) say(`${at} can't create notes in "${show(c.folder)}".`)
    else if (c.template !== undefined && (typeof c.template !== 'string' || !c.template.trim() || hiddenPath(c.template)))
      say(`${at} template "${show(c.template)}" should be a note path outside hidden folders.`)
    else create = { folder: typeof c.folder === 'string' ? cleanPath(c.folder) : '', title: c.title, ...(typeof c.template === 'string' ? { template: cleanPath(c.template) } : {}) }
  }
  if (w.section !== undefined && (typeof w.section !== 'string' || !w.section.trim())) say(`${at} "section:" is a heading's text.`)
  if ((w.line === undefined) === (w.text === undefined)) say(`${at} write needs exactly one of line (with each) or text.`)
  if (w.line !== undefined && (typeof w.line !== 'string' || w.each === undefined)) say(`${at} "line:" goes with "each:", the list to write one line for.`)
  if (w.each !== undefined) {
    if (typeof w.each !== 'string' || !NAME.test(w.each)) say(`${at} "each:" names an earlier step's result, like items.`)
    else known(w.each, 'writes each of')
  }
  if (w.text !== undefined && typeof w.text !== 'string') say(`${at} "text:" is the Markdown to write.`)
  if (w.text !== undefined && w.each !== undefined && !create) say(`${at} uses "each:" with "line:", not "text:" (except with create, where text is each note's body).`)
  if (create && w.each === undefined && /\{\{\s*(?!(?:date|time)\s*(?::|\}\}))/.test(create.title)) say(`${at} names the note from an item, but has no "each:".`)
  return {
    write: {
      ...(typeof w.note === 'string' ? { note: cleanPath(w.note) } : {}),
      ...(w.daily === true ? { daily: true } : {}),
      ...(create ? { create } : {}),
      ...(typeof w.section === 'string' ? { section: w.section.trim() } : {}),
      ...(typeof w.each === 'string' ? { each: w.each } : {}),
      ...(typeof w.line === 'string' ? { line: w.line } : {}),
      ...(typeof w.text === 'string' ? { text: w.text } : {}),
    },
  }
}
