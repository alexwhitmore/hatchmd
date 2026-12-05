import { relative } from './collide.ts'
import { correctionIn } from './corrections.ts'
import { decisionsIn } from './recall.ts'
import { resultIn } from './results.ts'
import { clip, TOOL_NAMES, type Session } from './types.ts'

/**
 * Review notes for a branch: what the sessions that built it were asked,
 * what the person decided and had to correct, which checks ran and how they
 * came out, the commits and pull requests, and how it ended. For whoever
 * reviews the diff, so they see why it looks the way it does. Built from the
 * transcripts only.
 */

const CHECK = /\b(?:test|tests|vitest|jest|pytest|mocha|playwright|lint|typecheck|tsc|build|check(?:\.sh)?|cargo (?:test|check|build|clippy)|go (?:test|build|vet))\b/
const MESSAGE = /\bgit\s+(?:-C\s+\S+\s+)?commit\b[^\n]*?\s-[a-z]*m\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)')/
const PR = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/g
const day = (at: number) => new Date(at).toISOString().slice(0, 10)

export function branchStory(branch: string, sessions: Session[], root?: string): string {
  const list = sessions.filter((s) => !s.parent).toSorted((a, b) => a.started - b.started)
  if (!list.length) return ''
  const out = [
    `# Review notes: ${branch}`,
    '',
    `From ${list.length} ${list.length === 1 ? 'session' : 'sessions'} (${[...new Set(list.map((s) => TOOL_NAMES[s.tool]))].join(', ')}), ${day(list[0]!.started)} to ${day(list.at(-1)!.updated)}.`,
  ]
  out.push('', '## What was asked', '')
  for (const s of list) {
    const first = s.turns.find((t) => t.kind === 'user')
    out.push(`- ${clip(first?.kind === 'user' ? first.text : s.title, 300)}`)
  }
  const prompts = list.flatMap((s) => s.turns.flatMap((t) => (t.kind === 'user' ? [t.text] : [])))
  const fixes = [...new Set(prompts.map(correctionIn).filter((c): c is string => !!c))].slice(0, 10)
  const decisions = [...new Set(prompts.flatMap(decisionsIn))].filter((d) => !fixes.includes(d)).slice(0, 12)
  if (decisions.length) {
    out.push('', '## Decided', '')
    for (const d of decisions) out.push(`- “${d}”`)
  }
  if (fixes.length) {
    out.push('', '## Corrected along the way', '')
    for (const c of fixes) out.push(`- “${c}”`)
  }
  // Each check's last run, in the order first run
  const checks = new Map<string, 'passed' | 'failed' | 'running'>()
  for (const s of list)
    for (const t of s.turns)
      if (t.kind === 'step' && t.command && CHECK.test(t.command) && !/\bgit\b/.test(t.command))
        checks.set(clip(t.command.replace(/\s+/g, ' '), 160), t.status === 'ok' ? 'passed' : t.status === 'error' ? 'failed' : 'running')
  if (checks.size) {
    out.push('', '## Checks', '')
    for (const [c, r] of [...checks].slice(-12)) out.push(`- \`${c}\` ${r === 'running' ? 'never finished' : r} last time`)
  } else out.push('', '## Checks', '', 'No test, lint, type or build command ran in these sessions.')
  const commits = list.flatMap((s) =>
    s.commands.flatMap((c) => {
      const m = MESSAGE.exec(c)
      return m ? [clip((m[1] ?? m[2] ?? '').replace(/\\"/g, '"').split('\n')[0]!, 120)] : []
    }),
  )
  if (commits.length) {
    out.push('', '## Commits', '')
    for (const c of [...new Set(commits)].slice(-15)) out.push(`- ${c}`)
  }
  const prs = new Set(list.flatMap((s) => s.turns.flatMap((t) => (t.kind === 'agent' ? [...t.text.matchAll(PR)].map((m) => m[0]) : []))))
  if (prs.size) out.push('', '## Pull requests', '', ...[...prs].slice(-5).map((p) => `- ${p}`))
  const ended = list
    .flatMap((s) => s.turns.flatMap((t) => (t.kind === 'agent' ? [resultIn(t.text)] : [])))
    .filter((r) => !!r)
    .at(-1)
  if (ended)
    out.push(
      '',
      '## How it ended',
      '',
      `${{ done: 'Done', partial: 'Partly done', blocked: 'Blocked' }[ended.status]}.${ended.why ? ` ${ended.why}` : ''}${ended.open.length ? ` Left open: ${ended.open.join('; ')}.` : ''}`,
    )
  const files = new Map<string, { added: number; removed: number }>()
  for (const s of list)
    for (const f of s.files) {
      const k = relative(f.path, root)
      const cur = files.get(k) ?? { added: 0, removed: 0 }
      files.set(k, { added: cur.added + f.added, removed: cur.removed + f.removed })
    }
  if (files.size) {
    out.push('', '## Files the agents changed', '')
    for (const [f, c] of [...files].slice(0, 40)) out.push(`- \`${f}\` (+${c.added} −${c.removed})`)
  }
  out.push('', 'From the agents’ transcripts. Check the diff itself for what landed.')
  return out.join('\n')
}
