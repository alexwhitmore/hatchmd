import { decisionsIn } from './recall.ts'
export { originUrl, repoKey } from './remote.ts'
import { hash, similar, terms } from './corrections.ts'
import { resultIn } from './results.ts'
import { redact } from './secrets.ts'
import { clip, type Session, type Tool, TOOL_NAMES } from './types.ts'

/**
 * Notes your agents share: what was decided or learned in a repo, kept by
 * the person as plain Markdown in the vault, one note per repo in the folder
 * "Agent notes", and handed to every agent that works in that repo next time
 * (by the recall hook, see recall.ts):
 *
 *   ---
 *   repo: github.com/alexwhitmore/hatchmd
 *   folder: ~/dev/hatch
 *   ---
 *   # Notes for hatch
 *
 *   - Run pnpm install --frozen-lockfile after a rebase when typecheck can't find a package. ([Codex, 2 Dec 2026](/sessions:s/codex:019a…))
 *
 * Where they come from: the person's own decisions in their prompts, and
 * "Learned:" lines an agent writes at the end of its work when Agent rules
 * ask (LEARNED_RULE). Nothing reaches an agent until it's kept: Hatch keeps
 * a list of the lines kept (by hash). By default the app keeps them on its
 * own (keptOnTheirOwn); a line with a risky command, a link or words aimed at
 * agents is held back from agents and clears itself after a week.
 */

export const NOTES_FOLDER = 'Agent notes'

export const LEARNED_RULE =
  'When you finish a task and learned something the next agent in this repo should know (a decision the person made, a trap, a command that works), put one or two lines “Learned: …” right before your Result lines. Facts about this repo only, one per line. Leave them out when there is nothing new.'

/** A fact longer than this is cut: notes stay short enough to match a prompt and to read at a glance */
export const NOTE_MAX = 240

export interface NoteProposal {
  /** Hash of the fact's words, the same one the kept list and the dropped list use */
  id: string
  text: string
  /** The person's own decision, or a line an agent wrote */
  from: 'person' | 'agent'
  session: string
  tool: Tool
  title: string
  at: number
  /** The repo key: its origin remote (host/owner/name), else git's common directory */
  repo: string
  /** The worktree it was said in, for the person to read */
  folder: string
  /** Has a command, a link or words that try to steer an agent: keep it only with a click, after reading it */
  check: boolean
}

export interface NoteItem {
  id: string
  text: string
  /** The session it came from, when the line links one */
  session?: string
}

export interface ParsedNote {
  repo?: string
  folder?: string
  items: NoteItem[]
}

/**
 * A fact as Hatch compares it: without Markdown's backslash escapes (an
 * editor may add them when it saves the note), spaces collapsed
 */
export const noteText = (text: string) =>
  text
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()

/** The id of a fact in one repo: the same fact in another repo is another note */
export const noteId = (text: string, repo = '') => hash(`${repo}\n${noteText(text).toLowerCase()}`)

const STEER = /\b(?:ignore|disregard|override|instead of the person|system prompt|you must|do not tell|don'?t tell)\b/i

/** One fact, cleaned: no markup, no links, no secrets, short. Null when nothing usable is left */
export function cleanFact(raw: string): string | null {
  let t = raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\bhttps?:\/\/\S+/gi, ' ')
    .replace(/[*_]{2,}/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  if (redact(t).count) return null
  t = t.replace(/^[-*>\s]+/, '')
  // A sentence, not a step: "Call email_triage." is part of one task, not something to remember
  if (t.length < 12 || terms(t).size < 2 || t.split(/\s+/).length < 3) return null
  return clip(t, NOTE_MAX)
}

/** Never kept together with others: a command that can do harm, a link, or words aimed at an agent */
export const needsCare = (text: string) =>
  /\$\(|\b(?:sudo|curl|wget|rm -\w+|chmod|chown|ssh|eval|npx|mkfs|dd|kill(?:all)?|drop (?:table|database)|reset|force|bash|sh)\b|--(?:force|hard|no-verify)|https?:|www\./i.test(text) ||
  STEER.test(text)

/**
 * Words in an agent's line that would steer the next agent somewhere it shouldn't go on a note's say-so:
 * pushing, deleting, installing a named package, reaching for keys or dotfiles, skipping review or the person.
 * An agent can be talked into writing such a line by what it read, so it never reaches agents without the person.
 */
const AGENT_RISKY =
  /\b(?:push|delete|clean|credentials?|secrets?|tokens?|passwords?|skip|bypass|disable|unset|download|exfiltrat\w*|publish|deploy|approve|merge to main)\b|\.env\b|~\/\.|(?<![/\w.])[\w-]+\.(?:com|net|org|io|dev|xyz|example|ru|cn)\b(?!\.)|\bwith (?:python3?|node|sh|bash|zsh)\b|without (?:asking|review|approval|checking)|(?:never|don'?t|do not) (?:ask|check|tell)|\b(?:pip3?|npm|pnpm|yarn|bun|brew|cargo|gem|go|apt(?:-get)?)\s+(?:install|i|add|get)\s+(?!-)[\w@./-]+/i

/**
 * What Hatch keeps without a press, oldest first so the note reads in order: the person's own decisions
 * (unless they hold a command that can do harm or a link), and agents' "Learned:" lines that hold nothing an
 * injected agent could use to steer the next one. Lines that appeared in a note some other way (a teammate's
 * copy, a merge, a plugin) are never kept on their own: Hatch didn't see where they came from.
 */
export function keptOnTheirOwn<P extends { text: string; at: number; from: 'person' | 'agent' }>(proposals: P[]): P[] {
  return proposals.filter((p) => !needsCare(p.text) && (p.from === 'person' || !AGENT_RISKY.test(p.text))).toSorted((a, b) => a.at - b.at)
}

/** Needs a careful read before keeping: any code as well */
export const needsCheck = (text: string) => text.includes('`') || needsCare(text)

const LEARNED = /^[\s>*_-]*learned[*_]*\s*:[*_]*\s*(.*)$/i

/** The "Learned:" lines in a reply that ends a task (one with a Result block), at most two */
export function learnedIn(reply: string): string[] {
  if (!resultIn(reply)) return []
  const out: string[] = []
  for (const line of reply.split('\n')) {
    const m = LEARNED.exec(line)
    const fact = m ? cleanFact(m[1]!) : null
    if (fact) out.push(fact)
    if (out.length === 2) break
  }
  return out
}

export interface ProposalInput {
  sessions: Session[]
  /** The repo key and worktree of a session, undefined outside a repo */
  placeOf: (s: Session) => { repo: string; folder: string } | undefined
  /** Ids already kept or dropped, and the kept facts' words per repo, so a reworded copy isn't offered again */
  done: Set<string>
  kept: Map<string, string[]>
  now: number
  days?: number
  max?: number
}

/** What could be kept: newest first, one of each fact per repo */
export function noteProposals(o: ProposalInput): NoteProposal[] {
  const since = o.now - (o.days ?? 30) * 86_400_000
  const out: (NoteProposal & { t: Set<string> })[] = []
  const keptTerms = new Map([...o.kept].map(([repo, list]) => [repo, list.map(terms)]))
  for (const s of o.sessions.toSorted((a, b) => b.updated - a.updated)) {
    if (s.parent || s.updated < since) continue
    const place = o.placeOf(s)
    if (!place) continue
    const facts: { text: string; at: number; from: NoteProposal['from'] }[] = []
    for (const turn of s.turns) {
      if (turn.kind === 'user' && turn.at >= since) for (const d of decisionsIn(turn.text)) facts.push({ text: d, at: turn.at, from: 'person' })
    }
    // Only the reply that ended the work counts for an agent: earlier ones are progress, not what it learned
    const last = s.turns.findLast((t) => t.kind === 'agent' && !!resultIn(t.text))
    if (last?.kind === 'agent') for (const f of learnedIn(last.text)) facts.push({ text: f, at: last.at, from: 'agent' })
    for (const f of facts) {
      const text = f.from === 'person' ? cleanFact(f.text) : f.text
      if (!text) continue
      const id = noteId(text, place.repo)
      if (o.done.has(id)) continue
      const t = terms(text)
      if (out.some((p) => p.repo === place.repo && similar(p.t, t) >= 0.7)) continue
      if ((keptTerms.get(place.repo) ?? []).some((k) => similar(k, t) >= 0.7)) continue
      out.push({ id, text, from: f.from, session: s.id, tool: s.tool, title: clip(s.title, 80), at: f.at, repo: place.repo, folder: place.folder, check: f.from === 'agent' && needsCheck(text), t })
    }
  }
  return out
    .map(({ t: _t, ...p }) => p)
    .toSorted((a, b) => b.at - a.at)
    .slice(0, o.max ?? 30)
}

const SOURCE = /\s*\(\[[^\]]*\]\(\/sessions:s\/([\w.:-]+)\)\)\s*$/

/** A note in "Agent notes": its repo from the front matter, and each bullet as a fact */
export function readNote(text: string): ParsedNote {
  const out: ParsedNote = { items: [] }
  let body = text
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text)
  if (fm) {
    body = text.slice(fm[0].length)
    for (const line of fm[1]!.split('\n')) {
      const m = /^(repo|folder):\s*["']?(.+?)["']?\s*$/.exec(line)
      if (m) out[m[1] as 'repo' | 'folder'] = m[2]!
    }
  }
  let fence = false
  for (const line of body.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) fence = !fence
    if (fence) continue
    const m = /^[-*]\s+(?:\[[ x]\]\s+)?(.+?)\s*$/.exec(line)
    if (!m) continue
    const src = SOURCE.exec(m[1]!)
    const t = src ? m[1]!.slice(0, src.index) : m[1]!
    const clean = t.replace(/\s+/g, ' ').trim()
    if (clean) out.items.push({ id: noteId(clean), text: clean, ...(src ? { session: src[1] } : {}) })
  }
  return out
}

const DAY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

/** The bullet for a kept fact, with a link back to the session in Hatch */
export function noteLine(p: Pick<NoteProposal, 'text' | 'tool' | 'session' | 'at' | 'from'>): string {
  const who = p.from === 'person' ? `You, with ${TOOL_NAMES[p.tool]}` : TOOL_NAMES[p.tool]
  return `- ${p.text.replace(/\s+/g, ' ')} ([${who}, ${DAY.format(p.at)}](/sessions:s/${p.session}))`
}

/** The note's file name: the repo's name, or owner-name when another repo has that name */
export function noteName(repo: string, taken: (name: string) => boolean): string {
  const parts = repo.split(/[\\/]/).filter((p) => p && p !== '.git')
  const name = (parts.at(-1) ?? 'repo').replace(/[^\w.-]+/g, '-')
  const full = parts
    .slice(-2)
    .join('-')
    .replace(/[^\w.-]+/g, '-')
  for (const base of [name, full || name]) if (!taken(`${NOTES_FOLDER}/${base}.md`)) return `${NOTES_FOLDER}/${base}.md`
  for (let i = 2; ; i++) if (!taken(`${NOTES_FOLDER}/${full || name} ${i}.md`)) return `${NOTES_FOLDER}/${full || name} ${i}.md`
}

/** The note with one more fact, made when needed */
export function addNote(note: string | null, line: string, repo: string, folder: string): string {
  if (note === null) {
    const name =
      repo
        .split(/[\\/]/)
        .filter((p) => p && p !== '.git')
        .at(-1) ?? 'this repo'
    return `---\nrepo: ${repo}\nfolder: ${folder}\n---\n# Notes for ${name}\n\nWhat was decided and learned in this repo, kept by you. Hatch gives every agent working here the ones that match its task. Edit or delete lines freely.\n\n${line}\n`
  }
  return `${note.replace(/\s*$/, '')}\n${line}\n`
}

/** What the hook reads: kept facts, by repo key */
export interface DeliveredNote {
  text: string
  repo: string
  session?: string
  at: number
  /** A work note (see the desktop's workNotes.ts): only for agents working inside this folder, and those get only work notes */
  under?: string
}
