/**
 * The strongest fix that works for a correction, best first:
 *
 * 1. **guard**: the rule bans a command, so a hook can stop it before it
 *    runs and tell the agent why. Nothing to remember.
 * 2. **check**: the rule is about tests, lint, types or format, so a check
 *    that fails with the fix in its message stops it for every agent.
 * 3. **rule**: a line in the agents' instructions, when nothing stronger fits.
 *
 * Plain word matching, like the corrections themselves. The person picks.
 */

import { validCommand } from './guards.ts'

export type Level = 'guard' | 'check' | 'rule'

export interface Ladder {
  level: Level
  /** For a guard: the command to stop, as typed at the start of a shell command */
  command?: string
  why: string
}

/** Commands a person might ban: a guard is offered only for these, or for anything in backticks */
const COMMANDS = [
  'npm',
  'npx',
  'yarn',
  'pnpm',
  'bun',
  'pip',
  'pip3',
  'poetry',
  'git push --force',
  'git push -f',
  'git push',
  'git reset --hard',
  'git commit --no-verify',
  'git rebase',
  'rm -rf',
  'sudo',
  'curl',
  'wget',
  'docker',
  'prettier',
  'brew',
  'kubectl',
  'terraform',
  'gh pr merge',
]

const word = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')

/** The command a rule bans, or null */
export function bannedCommand(rule: string): string | null {
  const r = rule.trim()
  // "Use pnpm, not npm" / "pnpm instead of npm": the second one is banned
  const instead = /\b(?:not|instead of|rather than|over)\s+`?([a-z][\w.-]*(?:\s+-{0,2}[\w-]+){0,2})`?/i.exec(r)
  // "Never run npm", "Don't use `git push --force`"
  const never =
    /\b(?:never|don'?t|do not|avoid|stop)\s+(?:ever\s+)?(?:run(?:ning)?|use|using|call(?:ing)?|do(?:ing)?)?\s*`([^`]{1,60})`/i.exec(r) ??
    /\b(?:never|don'?t|do not|avoid)\s+(?:ever\s+)?(?:run(?:ning)?|use|using|call(?:ing)?)\s+([a-z][\w.-]*(?:\s+-{0,2}[\w-]+){0,2})/i.exec(r)
  for (const m of [never, instead]) {
    const said = m?.[1]?.trim().replace(/[.,;:!?]+$/, '')
    if (!said) continue
    // Backticked: taken as typed. Otherwise the longest known command it starts with
    if (m === never && r.includes(`\`${said}\``)) {
      if (validCommand(said)) return said
      continue
    }
    const known = COMMANDS.filter((c) => new RegExp(`^${word(c)}(?:\\s|$)`, 'i').test(said)).toSorted((a, b) => b.length - a.length)[0]
    if (known) return known
  }
  return null
}

const CHECKS = /\b(?:tests?|lint(?:er|ing)?|typecheck(?:ing)?|types?|format(?:ting|ter)?|prettier|eslint|ci|build)\b/i

export function ladder(rule: string): Ladder {
  const command = bannedCommand(rule)
  if (command) return { level: 'guard', command, why: `Hatch can stop ${command} before it runs and tell the agent why, so no agent has to remember it.` }
  if (CHECKS.test(rule))
    return { level: 'check', why: 'A check that fails with the fix in its message (a lint rule, a test, a CI step) stops this for every agent. Add the rule too until the check exists.' }
  return { level: 'rule', why: 'Nothing a machine can check: a line in the agents’ instructions is the fix.' }
}
