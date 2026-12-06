/**
 * What agents leave in a vault and get back from it, beyond the notes they're
 * asked for: keys refused at the door, the friction they ran into, chores worth
 * turning into something lasting, and the notes a search hit points at.
 */
import { confirmedDate, formatDate, type Vault } from '@hatch/vault'
import { secretsIn } from '@hatch/sessions'

/** Where agents note what slowed them down in this vault, so the owner can fix the cause and the next agent knows */
export const FRICTION_NOTE = 'Agent friction.md'
const FRICTION_HEAD = '# Agent friction\n\nWhat slowed agents down in this vault, one line each. Fix the cause (often a rule in AGENTS.md), then delete the line.\n'
const FRICTION_SHOWN = 10
/** How many linked notes search adds after its hits */
const RELATED_SHOWN = 2
const ITEM = /^\s*[-*] /

/**
 * Keys stay out of the vault: every agent and every synced copy can read a note.
 * Why a write holding one is refused, or null when it holds none.
 */
export function keyRefusal(...parts: unknown[]): string | null {
  const kinds = secretsIn(parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p ?? ''))).join('\n'))
  if (!kinds.length) return null
  const what = kinds.length === 1 ? `a ${kinds[0]}` : `keys (${kinds.join(', ')})`
  return `Nothing was saved. This holds ${what}, and keys don't belong in notes, where every agent and every synced copy can read them. Keep the key in a password manager or the app it belongs to, and write where it's kept instead.`
}

/** The friction note's last lines, newest last, without their bullets */
export function frictionLines(text: string): string[] {
  return text
    .split('\n')
    .filter((l) => ITEM.test(l))
    .map((l) => l.replace(ITEM, '').trim())
    .slice(-FRICTION_SHOWN)
}

const oneLine = (t: string) =>
  t
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.\s]+$/, '')

/**
 * The friction note with a problem added, or `next: null` when it's already listed: the owner reads a list, not a log.
 * `current` is null when there is no note yet.
 */
export function addFriction(current: string | null, problem: string, fix: string | undefined, now: Date): { next: string | null; line: string } {
  const line = `${formatDate(now, 'YYYY-MM-DD')}: ${oneLine(problem)}.${fix?.trim() ? ` Would help: ${oneLine(fix)}.` : ''}`
  const text = current ?? FRICTION_HEAD
  const same = (l: string) =>
    l
      .replace(ITEM, '')
      .replace(/^\d{4}-\d{2}-\d{2}: /, '')
      .split('. Would help:')[0]!
      .replace(/\.$/, '')
      .toLowerCase()
  if (text.split('\n').some((l) => ITEM.test(l) && same(l) === oneLine(problem).toLowerCase())) return { next: null, line }
  if (text.split('\n').some((l) => ITEM.test(l))) return { next: `${text.replace(/\n*$/, '\n')}- ${line}\n`, line }
  const sep = text === '' || text.endsWith('\n\n') ? '' : text.endsWith('\n') ? '\n' : '\n\n'
  return { next: `${text}${sep}- ${line}\n`, line }
}

/**
 * Up to two notes a search missed but that its top hits link to or are linked from, so an agent sees the
 * decision or person a hit points at without a second search. Most links first.
 */
export function relatedNotes(v: Vault, paths: string[], shown: (path: string) => boolean) {
  const seen = new Set(paths)
  const score = new Map<string, { n: number; why: string }>()
  const add = (p: string | null, why: string, n = 1) => {
    if (!p || seen.has(p) || !v.get(p) || !shown(p)) return
    const e = score.get(p)
    score.set(p, { n: (e?.n ?? 0) + n, why: e?.why ?? why })
  }
  for (const from of paths.slice(0, 3)) {
    for (const link of v.get(from)?.links ?? []) add(v.resolveLink(link, from), `linked from ${from}`)
    for (const b of v.backlinks(from)) add(b.note.path, `links to ${from}`, b.count)
  }
  return [...score]
    .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
    .slice(0, RELATED_SHOWN)
    .map(([path, { why }]) => {
      const note = v.get(path)!
      return { path, title: note.title, related: why, updated: confirmedDate(note) }
    })
}

/** The find_repeat_work prompt: the agent doing the chores picks which deserve to stop needing a person */
export const repeatWorkPrompt = (
  days: number,
) => `Look back over what I've asked you to do in the last ${days} days: this conversation, your own memory, past sessions (search_sessions, if you have Hatch's sessions tools), and in this vault the daily notes, recent notes and ${FRICTION_NOTE}.

Find the work I keep asking for by hand. Keep only what will still matter in a few months, not this week's one-offs. For each, pick the smallest home in the vault that makes it stop needing me:

- A rule in the vault's AGENTS.md, when it's how I want something done.
- A template in the templates folder (vault_guide names it), when it's a note I keep starting the same way.
- A collection or a saved query, when it's a list I keep asking for.
- A component (call components first), when it's a block I keep drawing by hand.
- A plugin in .hatch/plugins, when it needs code, like a tracker or a board.

You're the one doing the repeat work, so you judge what's worth keeping. Reply with one line for each: the chore, how often it came up, its home and why. Then ask me which to make before you write anything.`
