import { clip, type Session } from './types.ts'

/**
 * Mistakes the person caught in work agents handed over: "the tooltip is cut
 * off", "nothing happens when I click it", "the page flickers". Each one is a
 * bug that got past every check, so each kind of it should end in a check
 * that catches it before the person does.
 *
 * Hatch sorts what the person said into kinds, matches each kind to the
 * checks that guard it (`scripts/guards.json` in a repo), and counts how often
 * the person still caught one per 100 prompts before and after its check
 * shipped. A kind the person keeps catching with no check is the next check
 * to build. A kind they still catch after its check shipped means the check
 * misses it, or agents don't run it.
 *
 * Plain word matching, no model, like corrections: it shows its evidence, so
 * a wrong match is easy to see.
 */

export type CaughtKind = 'clipped' | 'aligned' | 'flicker' | 'broken' | 'stale' | 'reuse' | 'copy' | 'looks'

export const CAUGHT_KINDS: Record<CaughtKind, string> = {
  clipped: 'Cut off, hidden or overlapping',
  aligned: 'Out of line or off center',
  flicker: 'Flicker, jumps or layout shift',
  broken: 'Does nothing or does not work',
  stale: 'An old build or a deploy that never went out',
  reuse: 'Built again instead of using the shared component',
  copy: 'Wording that reads wrong',
  looks: 'Looks bad, with nothing more specific',
}

/** First match wins, so the specific kinds come before "looks bad" */
const KINDS: [CaughtKind, RegExp][] = [
  ['reuse', /\b(?:shared|reus(?:e|ing)|same) components?\b|\bcomponents? (?:aren'?t|are not|isn'?t|is not) (?:shared|reused)\b/i],
  [
    'stale',
    /\b(?:still|never) (?:(?:hasn'?t|haven'?t|has not|have not|not) )?(?:been )?(?:updated|deployed|live|changed)\b|\bold (?:version|build|code)\b|\bhalf[- ]baked\b|\bwasn'?t (?:deployed|updated)\b/i,
  ],
  ['flicker', /\bflicker|\bjitter|\bstutter|\bflash(?:es|ing)?\b|\blayout shift|\b(?:text|it|page|everything|chart) jumps?\b|\bjumps? (?:down|up|around|to)\b/i],
  ['clipped', /\bcut ?off\b|\bclipped\b|\btruncated\b|\boverlap(?:s|ping)?\b|\bhidden behind\b|\bspills? over\b/i],
  ['aligned', /\bmisalign|\boff[- ]?cent(?:er|re)\b|\bnot (?:lined up|aligned|centered)\b|\bdoesn'?t line up\b|\balignment\b/i],
  [
    'broken',
    /\bnothing happens\b|\bcrash(?:es|ed|ing)?\b|\bfr(?:oze|eezes)\b|\b(?:another|the wrong|a different) (?:thing|item|row|one|page) (?:pops|opens|gets|shows)\b|\b(?:doesn'?t|does not|isn'?t|is not|not|don'?t|won'?t) (?:work|working|stick|scroll(?:ing)?|show(?:ing)?|load(?:ing)?|open(?:ing)?|update|save|respond)\b|\bcan'?t (?:click|close|scroll|type|select)\b|\bbroken\b/i,
  ],
  ['copy', /\bwalls? of text\b|\bsounds? (?:weird|off|wrong|robotic|like (?:an )?ai)\b|\breads? (?:weird|wrong|badly)\b|\btypo\b/i],
  [
    'looks',
    /\b(?:doesn'?t|does not|don'?t) look (?:good|right)\b|\b(?:looks?|sounds?) (?:kind of |kinda |a bit |pretty |really |so )?(?:bad|off|weird|hacky|wrong|terrible|cheap|broken|awful|strange)\b|\bugly\b|\bis (?:absolutely |just |pretty )?terrible\b/i,
  ],
]

/** A request, idea or question about something new, not a report on work handed over */
const ASKING = /^(?:should|could|would|can|what|how|why|do|does|is|are|any)\b.*\?$/i

/** Someone else's words passed along: "I saw a tweet: \"I hate layout shift…\"" */
const QUOTING = /\b(?:tweet(?:ed)?|wrote|posted|says?|said)\b[^.]*[:"“]/i

export interface Caught {
  kind: CaughtKind
  /** The sentence that says it */
  said: string
  at: number
  /** Where it was said: a session id, or a thread for prompts brought in from elsewhere */
  where: string
}

/** The mistake a prompt reports, or null. One kind per prompt: the first sentence that reports one decides */
export function caughtIn(prompt: string): { kind: CaughtKind; said: string } | null {
  const text = prompt.replace(/<untrusted-[a-z-]+[^>]*>[\s\S]*?<\/untrusted-[a-z-]+>/g, ' ').trim()
  // Slash and shell commands aren't said to anyone, and a long paste is someone else's words
  if (!text || text.startsWith('/') || text.startsWith('!') || text.length > 2000) return null
  const sentences = text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean)
  for (const s of sentences.slice(0, 8)) {
    if (s.startsWith('>') || /^\W*(?:https?:\/\/|`)/.test(s)) continue
    if (QUOTING.test(s) || (ASKING.test(s) && !/\b(?:still|again|now|right)\b/i.test(s))) continue
    for (const [kind, re] of KINDS) if (re.test(s)) return { kind, said: clip(s, 200) }
  }
  return null
}

/** Something the person said, from a session on this computer or brought in from elsewhere (a cloud thread) */
export interface Said {
  at: number
  text: string
  where: string
}

/** The person's own prompts in sessions, as `Said` */
export function saidIn(sessions: Session[]): Said[] {
  return sessions.flatMap((s) => (s.parent ? [] : s.turns.flatMap((t) => (t.kind === 'user' ? [{ at: t.at, text: t.text, where: s.id }] : []))))
}

export function findCaught(said: Said[]): Caught[] {
  const out: Caught[] = []
  for (const p of said) {
    const c = caughtIn(p.text)
    if (c) out.push({ ...c, at: p.at, where: p.where })
  }
  return out.toSorted((a, b) => a.at - b.at)
}

/** A check that guards one kind of mistake, from `scripts/guards.json` */
export interface CaughtGuard {
  kind: CaughtKind
  /** The script, lint rule or suite, as a path or a command */
  check: string
  /** The day it started running, YYYY-MM-DD */
  since: string
}

export interface CaughtRate {
  /** Mistakes caught */
  caught: number
  /** Prompts the person wrote in the same days */
  prompts: number
  /** Caught per 100 prompts, one decimal */
  per100: number
}

export type CaughtVerdict = 'no check' | 'working' | 'still caught' | 'too soon'

export interface CaughtLine {
  kind: CaughtKind
  name: string
  caught: number
  /** Its checks, oldest first */
  guards: CaughtGuard[]
  /** Before the first check shipped, and since */
  before?: CaughtRate
  after?: CaughtRate
  verdict: CaughtVerdict
  /** The newest few, for evidence */
  evidence: Caught[]
}

/** Prompts written after a check before its numbers mean anything */
export const CAUGHT_SETTLE_PROMPTS = 50

const rate = (caught: number, prompts: number): CaughtRate => ({ caught, prompts, per100: prompts ? Math.round((caught / prompts) * 1000) / 10 : 0 })

function dayStart(day: string): number {
  const t = Date.parse(`${day}T00:00:00Z`)
  return Number.isFinite(t) ? t : Number.POSITIVE_INFINITY
}

/**
 * One line per kind the person caught, worst first: kinds with no check by
 * how often they're caught, then kinds still caught after their check.
 *
 * A check is working when the rate after it is at most half the rate before.
 * With fewer than CAUGHT_SETTLE_PROMPTS prompts on either side, it's too soon to say.
 */
export function caughtReport(said: Said[], guards: CaughtGuard[], opts: { evidence?: number } = {}): CaughtLine[] {
  const caught = findCaught(said)
  const times = said.map((p) => p.at).toSorted((a, b) => a - b)
  const promptsIn = (from: number, to: number) => times.filter((t) => t >= from && t < to).length
  const lines: CaughtLine[] = []
  for (const kind of Object.keys(CAUGHT_KINDS) as CaughtKind[]) {
    const mine = caught.filter((c) => c.kind === kind)
    const gs = guards.filter((g) => g.kind === kind).toSorted((a, b) => a.since.localeCompare(b.since))
    if (!mine.length && !gs.length) continue
    const line: CaughtLine = { kind, name: CAUGHT_KINDS[kind], caught: mine.length, guards: gs, verdict: 'no check', evidence: mine.slice(-(opts.evidence ?? 3)) }
    if (gs.length) {
      const since = dayStart(gs[0]!.since)
      const n = (from: number, to: number) => mine.filter((c) => c.at >= from && c.at < to).length
      line.before = rate(n(0, since), promptsIn(0, since))
      line.after = rate(n(since, Number.POSITIVE_INFINITY), promptsIn(since, Number.POSITIVE_INFINITY))
      if (line.after.prompts < CAUGHT_SETTLE_PROMPTS || line.before.prompts < CAUGHT_SETTLE_PROMPTS) line.verdict = 'too soon'
      else line.verdict = line.after.per100 <= line.before.per100 / 2 ? 'working' : 'still caught'
    }
    lines.push(line)
  }
  const order: Record<CaughtVerdict, number> = { 'no check': 0, 'still caught': 1, 'too soon': 2, working: 3 }
  return lines.toSorted((a, b) => order[a.verdict] - order[b.verdict] || b.caught - a.caught)
}

export interface CaughtWindow extends CaughtRate {
  /** Start of the window, inclusive, in ms */
  from: number
  /** End of the window, exclusive, in ms */
  to: number
  /** Caught in the window, by kind */
  kinds: Partial<Record<CaughtKind, number>>
}

/** The last `days` days before `until` and the same span before that: is this week better than last? */
export function caughtWindows(said: Said[], days: number, until: number): [CaughtWindow, CaughtWindow] {
  const caught = findCaught(said)
  const span = days * 86_400_000
  const window = (from: number, to: number): CaughtWindow => {
    const mine = caught.filter((c) => c.at >= from && c.at < to)
    const kinds: Partial<Record<CaughtKind, number>> = {}
    for (const c of mine) kinds[c.kind] = (kinds[c.kind] ?? 0) + 1
    return { ...rate(mine.length, said.filter((p) => p.at >= from && p.at < to).length), from, to, kinds }
  }
  return [window(until - span, until), window(until - 2 * span, until - span)]
}

/** What to do about a line: the next check to build, or the check to fix */
export function caughtNext(line: CaughtLine): string | null {
  if (line.verdict === 'no check' && line.caught >= 2) return `Build a check that finds "${line.name.toLowerCase()}" before handing work over, then add it to scripts/guards.json.`
  if (line.verdict === 'still caught') {
    const checks = line.guards.map((g) => g.check).join(', ')
    return `${checks} still lets "${line.name.toLowerCase()}" through: make it find the newest cases below, or make agents run it before saying done.`
  }
  return null
}
