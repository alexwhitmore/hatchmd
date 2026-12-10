/**
 * The attention map: where the work in a vault went over the last days, by
 * area, split between the person and their agents, and which areas got none.
 *
 * Pure, so it is tested on its own. What goes in:
 * - the notes, with their change times,
 * - the agents' writes (`.hatch/agent-writes.jsonl`, and agent sessions on desktop),
 * - the person's own saves on this device.
 * A note that changed with nothing to say who did it (another device, another
 * editor) counts as the person's, at the time it changed.
 */

export type Who = 'all' | 'you' | 'agents'
type By = 'you' | 'agent'

export interface MapNote {
  path: string
  title: string
  frontmatter: Record<string, unknown>
  mtime: number
}

export interface Touch {
  path: string
  /** Milliseconds since 1970 */
  at: number
  by: By
  /** The agent's name, for an agent's touch */
  agent?: string
}

/** An agent session that changed a note sometime between `from` and `to` */
export interface Span {
  path: string
  from: number
  to: number
  agent: string
}

export interface MapInput {
  notes: readonly MapNote[]
  /** Agent writes and the person's own saves */
  touches: readonly Touch[]
  /** Agent sessions that changed notes, when only the session's times are known */
  spans?: readonly Span[]
  now: number
  /** How many days back, today included */
  days: number
  who: Who
}

/** A note on one day: one dot on the map */
export interface DotNote {
  path: string
  title: string
  /** The day, as the time it started */
  day: number
  /** Separate half hours of work on it that day, by whoever the filter keeps */
  score: number
  /** Of those, the person's and the agents' */
  you: number
  agents: number
  /** The latest of them */
  last: number
  /** Which agents, by name */
  agentNames: string[]
}

interface Area {
  name: string
  /** Of all the work in range, 0 to 1 */
  share: number
  score: number
  you: number
  agents: number
  notes: DotNote[]
}

export interface AttentionMap {
  from: number
  now: number
  /** Areas that got work, most first */
  areas: Area[]
  /** Areas with notes that got none, biggest first */
  quiet: string[]
  /** Of all the work, the agents' part, 0 to 1 */
  agentShare: number
  summary: string
}

const SLOT = 30 * 60_000
/** At most this many areas get a row of their own. The rest share one */
const MAX_AREAS = 12
const OTHER = 'Other'
const UNFILED = 'Unfiled'

/** The first moment of the day `days - 1` days before `now`'s, in local time */
function rangeStart(now: number, days: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - (Math.max(1, days) - 1))
  return d.getTime()
}

/** When the local day of `at` started */
function dayOf(at: number): number {
  const d = new Date(at)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/** A note's area: its `area` property, else its top folder, else Unfiled */
export function areaOf(note: { path: string; frontmatter: Record<string, unknown> }): string {
  let v = note.frontmatter.area
  if (Array.isArray(v)) v = v[0]
  if (typeof v === 'string') {
    // [[Health]], [[Areas/Health|Health]] or plain Health
    const name = v
      .trim()
      .replace(/^\[\[|\]\]$/g, '')
      .split('|')
      .pop()!
      .split('/')
      .pop()!
      .replace(/\.md$/i, '')
      .trim()
    if (name) return name.slice(0, 60)
  }
  const slash = note.path.indexOf('/')
  return slash > 0 ? note.path.slice(0, slash) : UNFILED
}

/** Folders that hold old or helper notes: never called neglected */
const QUIET_OK = /^(?:[_.].*|(?:\d+\s*[-.]?\s*)?(?:archives?|templates?|attachments|assets|resources|inbox|trash))$/i

export function buildMap(o: MapInput): AttentionMap {
  const from = rangeStart(o.now, o.days)
  const byPath = new Map(o.notes.map((n) => [n.path, n]))
  const touches: Touch[] = []
  const agentAt = new Map<string, number[]>()
  for (const t of o.touches) {
    if (t.by !== 'agent' || !byPath.has(t.path)) continue
    ;(agentAt.get(t.path) ?? agentAt.set(t.path, []).get(t.path)!).push(t.at)
    if (t.at >= from && t.at <= o.now) touches.push(t)
  }
  // An agent's session: the note's change time when it falls inside it, else the session's end
  for (const s of o.spans ?? []) {
    const n = byPath.get(s.path)
    if (!n) continue
    const at = n.mtime >= s.from - 60_000 && n.mtime <= s.to + 120_000 ? n.mtime : s.to
    ;(agentAt.get(s.path) ?? agentAt.set(s.path, []).get(s.path)!).push(at)
    if (at >= from && at <= o.now) touches.push({ path: s.path, at, by: 'agent', agent: s.agent })
  }
  const nearAgent = (path: string, at: number, before: number, after: number) => (agentAt.get(path) ?? []).some((a) => at >= a - before && at <= a + after)
  const mine = new Map<string, number[]>()
  for (const t of o.touches) {
    if (t.by !== 'you' || !byPath.has(t.path) || t.at < from || t.at > o.now) continue
    // The app saving an agent's edit right after it made it is not the person's typing
    if (nearAgent(t.path, t.at, 5_000, 60_000)) continue
    touches.push(t)
    ;(mine.get(t.path) ?? mine.set(t.path, []).get(t.path)!).push(t.at)
  }
  // A change nothing above explains: made on another device or in another editor, so the person's
  for (const n of o.notes) {
    if (n.mtime < from || n.mtime > o.now) continue
    if ((mine.get(n.path) ?? []).some((a) => n.mtime >= a - 60_000 && n.mtime <= a + 20 * 60_000)) continue
    if (nearAgent(n.path, n.mtime, 60_000, 120_000)) continue
    touches.push({ path: n.path, at: n.mtime, by: 'you' })
  }

  // Each note's separate half hours on each day, by who
  const per = new Map<string, { path: string; day: number; you: Set<number>; agents: Set<number>; lastYou: number; lastAgent: number; names: Set<string> }>()
  for (const t of touches) {
    const day = dayOf(t.at)
    const k = `${t.path}\n${day}`
    const e = per.get(k) ?? { path: t.path, day, you: new Set<number>(), agents: new Set<number>(), lastYou: 0, lastAgent: 0, names: new Set<string>() }
    per.set(k, e)
    const slot = Math.floor(t.at / SLOT)
    if (t.by === 'you') {
      e.you.add(slot)
      e.lastYou = Math.max(e.lastYou, t.at)
    } else {
      e.agents.add(slot)
      e.lastAgent = Math.max(e.lastAgent, t.at)
      if (t.agent) e.names.add(t.agent)
    }
  }

  // Areas by name in any case, so "Home" and "home" are one, spelled the way most notes spell it
  const areas = new Map<string, Area>()
  const sizes = new Map<string, { name: string; count: number }>()
  for (const n of o.notes) {
    const a = areaOf(n)
    const e = sizes.get(a.toLowerCase()) ?? { name: a, count: 0 }
    e.count++
    sizes.set(a.toLowerCase(), e)
  }
  let total = 0
  let agentTotal = 0
  for (const e of per.values()) {
    const n = byPath.get(e.path)!
    const you = o.who === 'agents' ? 0 : e.you.size
    const agents = o.who === 'you' ? 0 : e.agents.size
    const score = you + agents
    if (!score) continue
    const key = areaOf(n).toLowerCase()
    const name = sizes.get(key)!.name
    const area = areas.get(key) ?? { name, share: 0, score: 0, you: 0, agents: 0, notes: [] }
    areas.set(key, area)
    area.score += score
    area.you += you
    area.agents += agents
    area.notes.push({
      path: e.path,
      title: n.title,
      day: e.day,
      score,
      you,
      agents,
      last: Math.max(you ? e.lastYou : 0, agents ? e.lastAgent : 0),
      agentNames: agents ? [...e.names].sort() : [],
    })
    total += score
    agentTotal += agents
  }
  let list = [...areas.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
  if (list.length > MAX_AREAS) {
    const rest = list.slice(MAX_AREAS - 1)
    const other: Area = { name: OTHER, share: 0, score: 0, you: 0, agents: 0, notes: [] }
    for (const a of rest) {
      other.score += a.score
      other.you += a.you
      other.agents += a.agents
      other.notes.push(...a.notes)
    }
    list = [...list.slice(0, MAX_AREAS - 1), other]
  }
  for (const a of list) {
    a.share = total ? a.score / total : 0
    a.notes.sort((x, y) => x.last - y.last || x.path.localeCompare(y.path))
  }
  const quiet = [...sizes]
    .filter(([key, e]) => !areas.has(key) && !QUIET_OK.test(e.name) && e.name !== UNFILED)
    .sort((a, b) => b[1].count - a[1].count || a[1].name.localeCompare(b[1].name))
    .map(([, e]) => e.name)
  const agentShare = total ? agentTotal / total : 0
  return { from, now: o.now, areas: list, quiet, agentShare, summary: summarize(list, quiet, agentShare, o.days, o.who) }
}

const WORDS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

const pct = (x: number) => `${Math.round(x * 100)}%`

/** "Health, Family and Community", with "and 2 more" past three */
export function nameList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? ''
  if (names.length <= 3) return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`
}

/** How the range is said: "your week", "the last 2 weeks", "the last 30 days" */
function periodWords(days: number): { your: string; last: string } {
  if (days === 7) return { your: 'your week', last: 'the last 7 days' }
  if (days % 7 === 0) return { your: `the last ${days / 7} weeks`, last: `the last ${days / 7} weeks` }
  return { your: `the last ${days} days`, last: `the last ${days} days` }
}

/** The map in a sentence or three, the way a person would say it */
function summarize(areas: readonly Area[], quiet: readonly string[], agentShare: number, days: number, who: Who): string {
  const p = periodWords(days)
  if (!areas.length) {
    if (who === 'agents') return `No agent changed a note in ${p.last}.`
    if (who === 'you') return `You didn't change a note in ${p.last}.`
    return `No notes changed in ${p.last}.`
  }
  const top = areas[0]!
  const out: string[] = []
  const most = `${p.your[0]!.toUpperCase()}${p.your.slice(1)}`
  if (areas.length === 1) out.push(who === 'agents' ? `Agents only worked in ${top.name}.` : who === 'you' ? `You spent all of ${p.your} in ${top.name}.` : `All of ${p.your} went to ${top.name}.`)
  else if (who === 'agents') out.push(`Agents spent most of their time in ${top.name}, ${pct(top.share)} of it.`)
  else if (who === 'you') out.push(`You spent most of ${p.your} in ${top.name}, ${pct(top.share)} of it.`)
  else out.push(top.share > 0.5 ? `Most of ${p.your} went to ${top.name}, ${pct(top.share)} of it.` : `${most}: ${top.name} got the most, ${pct(top.share)}.`)
  if (who === 'all' && agentShare > 0)
    out.push(agentShare >= 0.995 ? 'Agents did all of the work.' : agentShare < 0.005 ? 'Agents did a little of the work.' : `Agents did ${pct(agentShare)} of all the work.`)
  // Past three, the list under the rows names them
  const which = quiet.length > 3 ? `${WORDS[quiet.length] ?? quiet.length} areas` : nameList(quiet)
  if (quiet.length) out.push(who === 'agents' ? `They left ${which} alone.` : `Nothing happened in ${which}.`)
  return out.join(' ')
}
