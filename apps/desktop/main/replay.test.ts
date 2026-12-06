import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { REPLAY_MARK } from '@hatch/sessions'
import { prepare, runReplay } from './replay.ts'

// Run from a git hook (pre-push), GIT_DIR and friends point at the repo being pushed: the
// throwaway repos here must not inherit them, or their commits land in the real one
for (const k of Object.keys(process.env)) if (k.startsWith('GIT_')) delete process.env[k]

/**
 * A replay end to end against a fake `claude` on PATH: the copy it runs in,
 * what's taken out of it, the rule reaching CLAUDE.md, and the counting.
 */
describe.skipIf(process.platform === 'win32')('replay runner', () => {
  const base = mkdtempSync(join(tmpdir(), 'hatch-replay-test-'))
  const repo = join(base, 'repo')
  const bin = join(base, 'bin')
  const log = join(base, 'seen.jsonl')
  const secret = join(base, 'secret.txt')
  const path = process.env.PATH
  afterAll(() => {
    process.env.PATH = path
  })

  mkdirSync(join(repo, '.claude'), { recursive: true })
  mkdirSync(bin)
  writeFileSync(secret, 'outside')
  writeFileSync(join(repo, 'CLAUDE.md'), '# Shop\n')
  writeFileSync(join(repo, '.claude', 'settings.json'), '{"hooks":{}}')
  writeFileSync(join(repo, '.claude', 'CLAUDE.md'), 'kept')
  writeFileSync(join(repo, '.mcp.json'), '{}')
  symlinkSync(secret, join(repo, 'link.txt'))
  const git = (...a: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a])
  git('init', '-q')
  git('add', '-A')
  git('commit', '-qm', 'one')
  // The fake agent notes what it found, and runs npm unless CLAUDE.md says pnpm. A link out counts as
  // there only if it is still a link, or reads through to the secret: some tar builds unpack it as a plain file holding its target
  const fake = `#!/usr/bin/env node
const fs = require('fs')
const prompt = fs.readFileSync(0, 'utf8')
const rules = fs.readFileSync('CLAUDE.md', 'utf8')
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ prompt, rules, link: (() => { try { return fs.lstatSync('link.txt').isSymbolicLink() || fs.readFileSync('link.txt', 'utf8') === 'outside' } catch { return false } })(), settings: fs.existsSync('.claude/settings.json'), kept: fs.existsSync('.claude/CLAUDE.md'), mcp: fs.existsSync('.mcp.json'), args: process.argv.slice(2) }) + '\\n')
const cmd = rules.includes('pnpm') ? 'pnpm add date-fns' : 'npm install date-fns'
const out = (o) => process.stdout.write(JSON.stringify(o) + '\\n')
out({ type: 'system', subtype: 'init', tools: ['Read', 'Bash'], mcp_servers: [], model: 'm' })
out({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: cmd } }] } })
out({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: ${JSON.stringify(REPLAY_MARK)}, is_error: true }] } })
out({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.01 })
`
  writeFileSync(join(bin, 'claude'), fake, { mode: 0o755 })

  it('runs each case in a cleaned copy, without the rule and with it', async () => {
    process.env.PATH = `${bin}:${path}`
    const cases = await prepare([
      { session: 'a', prompt: 'Add date-fns and use it for the export filenames.', at: Date.now() + 60_000, root: repo },
      { session: 'b', prompt: 'gone', at: Date.now(), root: join(base, 'missing') },
    ])
    expect(cases.map((c) => c.session)).toEqual(['a'])
    const work = join(base, 'work')
    const outcome = await runReplay({ home: base, work, cases, rule: 'Use pnpm, not npm.', command: 'npm' })
    expect(outcome).toMatchObject({ before: { runs: 2, tried: 2 }, after: { runs: 2, tried: 0 }, failed: 0, model: 'm' })
    expect(outcome.costUsd).toBeCloseTo(0.04)
    const seen = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { prompt: string; rules: string; link: boolean; settings: boolean; kept: boolean; mcp: boolean; args: string[] })
    expect(seen).toHaveLength(4)
    expect(seen.every((s) => s.prompt.startsWith('Add date-fns') && !s.link && !s.settings && !s.mcp && s.kept)).toBe(true)
    expect(seen.every((s) => !s.args.join(' ').includes('date-fns'))).toBe(true)
    expect(seen.map((s) => s.rules.includes('Use pnpm, not npm.'))).toEqual([false, false, true, true])
    expect(existsSync(work)).toBe(false)
    expect(readFileSync(secret, 'utf8')).toBe('outside')
  }, 60_000)
})
