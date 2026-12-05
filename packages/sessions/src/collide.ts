import type { Card } from './board.ts'
import { correctionIn } from './corrections.ts'
import { TOOL_NAMES, type Session } from './types.ts'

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
const EDITS = /^(?:Edit|Write|MultiEdit|NotebookEdit|apply_patch|edit_file|write_file|create_file|str_replace\w*)$/i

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
 * what was done with the command that showed it, what's in progress, the
 * next three steps, what it waits on, and the traps (what the person had to
 * correct, and commands that failed). Facts only, so the next agent checks
 * before building on it.
 */
export function handoff(s: Session, root?: string): string {
  const prompts = s.turns.flatMap((t) => (t.kind === 'user' ? [t.text] : []))
  const answers = s.turns.flatMap((t) => (t.kind === 'agent' ? [t.text] : []))
  const first = prompts[0] ?? s.title
  const last = answers.at(-1) ?? ''
  const steps = s.turns.flatMap((t) => (t.kind === 'step' ? [t] : []))
  const proofs = steps.filter((t) => t.command && t.status === 'ok' && PROOF.test(t.command))
  const lastProof = proofs.at(-1)
  const since = new Set(steps.filter((t) => EDITS.test(t.tool) && t.file && (!lastProof || t.at > lastProof.at)).map((t) => relative(t.file!, root)))
  const failed = [...new Map(steps.filter((t) => t.command && t.status === 'error').map((t) => [t.command!, t])).values()].slice(-3)
  const traps = [...new Set(prompts.map(correctionIn).filter((c): c is string => !!c))].slice(-5)
  const questions = last
    .split('\n')
    .map((l) => l.replace(/^[\s>*-]+/, '').trim())
    .filter((l) => l.endsWith('?') && l.length > 12 && l.length < 300)
    .slice(-3)
  const next = nextSteps(last)
  const files = s.files.filter((f) => f.added + f.removed > 0)
  const out = [
    `# Picking up: ${s.title}`,
    '',
    `From a ${TOOL_NAMES[s.tool]} session${s.branch ? ` on branch \`${s.branch}\`` : ''}${s.cwd ? ` in \`${s.cwd}\`` : ''}.`,
    '',
    '## Goal',
    '',
    cut(first, 2000),
  ]
  if (prompts.length > 1) {
    out.push('', 'Later asks:', '')
    for (const p of prompts.slice(1, 8)) out.push(`- ${cut(p.replace(/\s+/g, ' '), 300)}`)
  }
  if (proofs.length) {
    out.push('', '## Done, with proof', '')
    for (const c of [...new Set(proofs.map((t) => t.command!))].slice(-8)) out.push(`- \`${cut(c.replace(/\s+/g, ' '), 200)}\` ran and passed`)
  }
  out.push('', '## In progress', '')
  if (since.size)
    out.push(
      `Changed after the last passing check: ${[...since]
        .slice(0, 12)
        .map((f) => `\`${f}\``)
        .join(', ')}.`,
      '',
    )
  if (last) out.push('Where it ended:', '', cut(last, 3000))
  if (files.length) {
    out.push('', 'Files changed in the session:', '')
    for (const f of files.slice(0, 40)) out.push(`- \`${relative(f.path, root)}\` (+${f.added} −${f.removed})`)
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
  out.push('', 'Read the changed files and run the checks before you build on this.')
  return out.join('\n')
}

function cut(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) + '…' : text
}
