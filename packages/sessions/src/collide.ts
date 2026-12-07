import type { Card } from './board.ts'
import { correctionIn } from './corrections.ts'
import { TOOL_NAMES, type Session } from './types.ts'
import { EDIT_TOOLS } from './usage.ts'

/**
 * Two agents about to step on each other. Ten worktrees of one repo are one
 * repo here (Hatch passes each session's repo as git's common directory), so
 * warnings are only for what really overlaps:
 *
 * - two live sessions in the same working folder: their edits land in the
 *   same files on disk
 * - two live sessions in the same repo that changed the same file: their
 *   branches will conflict when both merge
 */

export interface Place {
  /** git's common directory: the same for every worktree of a repo */
  repo?: string
  /** The worktree's top folder */
  root?: string
}

export interface Collision {
  /** The two session ids */
  a: string
  b: string
  kind: 'folder' | 'files'
  /** Repo-relative paths both changed, for `files` */
  files: string[]
}

const LIVE = new Set(['needs', 'working', 'review'])

/** A path the agent named, relative to its worktree when it is inside it */
export function relative(path: string, root?: string): string {
  const p = path.replace(/\\/g, '/')
  if (!root) return p
  const r = root.replace(/\\/g, '/').replace(/\/$/, '') + '/'
  return p.startsWith(r) ? p.slice(r.length) : p
}

export function collisions(cards: Card[], places: Map<string, Place>): Collision[] {
  const live = cards.filter((c) => LIVE.has(c.column))
  const out: Collision[] = []
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i]!.session
      const b = live[j]!.session
      const pa = places.get(a.id) ?? {}
      const pb = places.get(b.id) ?? {}
      if (a.cwd && b.cwd && (pa.root ?? a.cwd) === (pb.root ?? b.cwd)) {
        out.push({ a: a.id, b: b.id, kind: 'folder', files: [] })
        continue
      }
      if (!pa.repo || pa.repo !== pb.repo) continue
      const fa = new Set(a.files.filter((f) => f.added + f.removed > 0).map((f) => relative(f.path, pa.root)))
      const both = b.files
        .filter((f) => f.added + f.removed > 0)
        .map((f) => relative(f.path, pb.root))
        .filter((f) => fa.has(f))
      if (both.length) out.push({ a: a.id, b: b.id, kind: 'files', files: [...new Set(both)].sort() })
    }
  }
  return out
}

/** What one session says about its collisions, from its own side */
export function collisionText(id: string, list: Collision[], titles: Map<string, string>): string | null {
  const mine = list.filter((c) => c.a === id || c.b === id)
  if (!mine.length) return null
  const c = mine[0]!
  const other = titles.get(c.a === id ? c.b : c.a) ?? 'another session'
  const more = mine.length > 1 ? ` and ${mine.length - 1} more` : ''
  if (c.kind === 'folder') return `Same folder as “${other}”${more}`
  const files = c.files.length === 1 ? c.files[0]!.split('/').pop()! : `${c.files.length} files`
  return `Also changed by “${other}”: ${files}${more}`
}

/**
 * A brief to start the next session from: what was asked, what was done,
 * what's still open. Plain Markdown, for any tool.
 */
/** A command that shows something works, or that the work was saved */
const PROOF = /\b(?:test|tests|vitest|jest|pytest|mocha|playwright|lint|typecheck|tsc|build|check(?:\.sh)?|cargo (?:test|check|build)|go (?:test|build|vet)|git commit|git push|gh pr create)\b/

/** The steps a reply says come next: list items after a line about next steps, else none */
function nextSteps(text: string): string[] {
  const lines = text.split('\n').map((l) => l.trim())
  const at = lines.findIndex((l) => /\b(?:next|to do|todo|remaining|left to do|follow-?ups?)\b/i.test(l))
  if (at < 0) return []
  const out: string[] = []
  for (const l of lines.slice(at + 1)) {
    const item = /^(?:[-*+]|\d+[.)])\s+(.+)/.exec(l)?.[1]
    if (item) out.push(item)
    else if (out.length && l) break
    if (out.length === 3) break
  }
  return out
}

/**
 * A resume note for the next session, built from the transcript: the goal,
 * the latest asks, what was done with the command that showed it, what's in
 * progress, how the session stopped (a usage limit leaves a step half done),
 * the next three steps, what it waits on, and the traps (what the person had
 * to correct, and commands that failed). Facts only, so the next agent checks
 * before building on it.
 *
 * `max` keeps the whole note under that many characters by giving less room
 * to where it ended, the file list and the goal, in that order, so the next
 * steps and traps at the end are never the part that's lost.
 */
export function handoff(s: Session, root?: string, o: { max?: number } = {}): string {
  const prompts = s.turns.flatMap((t) => (t.kind === 'user' ? [t.text] : []))
  const answers = s.turns.flatMap((t) => (t.kind === 'agent' ? [t.text] : []))
  const first = prompts[0] ?? s.title
  const last = answers.at(-1) ?? ''
  const steps = s.turns.flatMap((t) => (t.kind === 'step' ? [t] : []))
  const proofs = steps.filter((t) => t.command && t.status === 'ok' && PROOF.test(t.command))
  const lastProof = proofs.at(-1)
  const since = new Set(steps.filter((t) => EDIT_TOOLS.test(t.tool) && t.file && (!lastProof || t.at > lastProof.at)).map((t) => relative(t.file!, root)))
  const failed = [...new Map(steps.filter((t) => t.command && t.status === 'error').map((t) => [t.command!, t])).values()].slice(-3)
  const traps = [...new Set(prompts.map(correctionIn).filter((c): c is string => !!c))].slice(-5)
  const questions = last
    .split('\n')
    .map((l) => l.replace(/^[\s>*-]+/, '').trim())
    .filter((l) => l.endsWith('?') && l.length > 12 && l.length < 300)
    .slice(-3)
  const next = nextSteps(last)
  const files = s.files.filter((f) => f.added + f.removed > 0)
  const end = s.turns.at(-1)
  // The newest asks matter most: an early one was often settled long ago
  const later = prompts.slice(1)
  const stopped = s.limit
    ? `It stopped at ${TOOL_NAMES[s.tool]}'s usage limit, so the step it was on may be half done.`
    : end?.kind === 'interrupt'
      ? 'The person stopped it in the middle of a turn.'
      : end?.kind === 'step' && end.status === 'running'
        ? 'It stopped while a step was still running, so that step may be half done.'
        : ''

  const build = (room: { goal: number; last: number; files: number; asks: number; proofs: number }) => {
    const asks = later.slice(-room.asks)
    const out = [
      `# Picking up: ${s.title}`,
      '',
      `From ${article(TOOL_NAMES[s.tool])} session${s.branch ? ` on branch \`${s.branch}\`` : ''}${s.cwd ? ` in \`${s.cwd}\`` : ''}.`,
      '',
      '## Goal',
      '',
      cut(first, room.goal),
    ]
    if (asks.length && room.asks) {
      out.push('', later.length > asks.length ? `Latest asks (${later.length - asks.length} earlier ones left out):` : 'Later asks:', '')
      for (const p of asks) out.push(`- ${cut(p.replace(/\s+/g, ' '), 300)}`)
    }
    if (proofs.length && room.proofs) {
      out.push('', '## Done, with proof', '')
      for (const c of [...new Set(proofs.map((t) => t.command!))].slice(-room.proofs)) out.push(`- \`${cut(c.replace(/\s+/g, ' '), 200)}\` ran and passed`)
    }
    out.push('', '## In progress', '')
    if (stopped) out.push(stopped, '')
    if (since.size)
      out.push(
        `Changed after the last passing check: ${[...since]
          .slice(0, 12)
          .map((f) => `\`${f}\``)
          .join(', ')}.`,
        '',
      )
    if (last && room.last) out.push('Where it ended:', '', cut(last, room.last))
    if (files.length && room.files) {
      out.push('', 'Files changed in the session:', '')
      for (const f of files.slice(0, room.files)) out.push(`- \`${relative(f.path, root)}\` (+${f.added} −${f.removed})`)
      if (files.length > room.files) out.push(`- and ${files.length - room.files} more`)
    }
    if (next.length) {
      out.push('', '## Next steps', '')
      next.forEach((n, i) => out.push(`${i + 1}. ${cut(n, 300)}`))
    }
    if (questions.length) {
      out.push('', '## Waiting on', '')
      for (const q of questions) out.push(`- ${q}`)
    }
    if (traps.length || failed.length) {
      out.push('', '## Traps', '')
      for (const t of traps) out.push(`- The person had to say: “${t}”`)
      for (const f of failed) out.push(`- \`${cut(f.command!.replace(/\s+/g, ' '), 200)}\` failed`)
    }
    out.push('', 'Run `git status` and `git diff`, read the changed files and run the checks before you build on this: the code may have moved on since.')
    return out.join('\n')
  }

  const ROOMS = [
    { goal: 2000, last: 3000, files: 40, asks: 7, proofs: 8 },
    { goal: 1200, last: 1500, files: 15, asks: 5, proofs: 5 },
    { goal: 600, last: 600, files: 5, asks: 3, proofs: 3 },
    { goal: 300, last: 0, files: 0, asks: 1, proofs: 1 },
    { goal: 160, last: 0, files: 0, asks: 0, proofs: 0 },
  ]
  let note = build(ROOMS[0]!)
  for (const room of ROOMS.slice(1)) {
    if (!o.max || note.length <= o.max) break
    note = build(room)
  }
  if (!o.max || note.length <= o.max) return note
  // Still too long: keep the head and the end (next steps, traps, the footer), cut the middle
  const at = note.search(/\n\n## (?:Next steps|Waiting on|Traps)\n|\n\nRun `git status`/)
  const tail = at < 0 ? '' : note.slice(at)
  const room = o.max - tail.length - 1
  return room > 200 ? cut(note.slice(0, at), room) + tail : cut(note, o.max - 1)
}

/**
 * The prompt that opens another agent on a session's work, for links that
 * carry a prompt (Claude Code, Codex, Cursor). The hand-off note shrinks
 * until `fits` holds; the opening lines always go.
 */
export function continuePrompt(s: Session, root: string | undefined, fits: (prompt: string) => boolean): string {
  const opening = `Pick up where ${article(TOOL_NAMES[s.tool])} session left off${s.limit ? ' when it ran out of usage' : ''}.`
  const head = [
    `${opening} Below is Hatch's hand-off note, built from that session's transcript.`,
    "Check it against the code before you build on it, then tell me what you'll do next. If you have Hatch's sessions tools, pick_up and read_session have more.",
    '',
  ].join('\n')
  for (const max of [12000, 8000, 4500, 3000, 2000, 1200, 600]) {
    const p = head + handoff(s, root, { max })
    if (fits(p)) return p
  }
  return `${opening} Its hand-off note didn't fit here: call pick_up from Hatch's sessions tools, or ask me to paste it. Run git status and git diff first.`
}

/** "a Codex", "an Antigravity" */
const article = (name: string) => `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`

function cut(text: string, max: number): string {
  return text.length > max ? text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '') + '…' : text
}
