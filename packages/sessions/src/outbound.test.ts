import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { guardScript } from './guards.ts'

describe('outbound check', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hatch-outbound-'))
  const log = join(dir, 'guards.jsonl')
  const script = join(dir, 'hatch-guard.js')
  writeFileSync(script, guardScript([], log, undefined, { phrases: ['—', 'Acme Corp'], secrets: true, folder: '/r' }))
  writeFileSync(join(dir, 'body.md'), 'Fixes the thing — mostly.')
  const key = 'sk-ant-api03-' + 'Zx9Qw8Er7Ty6Ui5Op4As3Df2'
  let n = 0
  const run = (command: string, cwd = '/r/shop', session = `s${n++}`) => {
    const r = spawnSync(process.execPath, [script], { input: JSON.stringify({ session_id: session, tool_name: 'Bash', tool_input: { command }, cwd }), encoding: 'utf8' })
    return r.status === 0 ? 'ran' : `${r.status} ${r.stderr}`
  }

  it('stops a secret or a banned phrase on its way out, with what to fix', () => {
    expect(run(`git commit -m "Add the key ${key}"`)).toMatch(/^2 Hatch stopped this commit message: it has what looks like a secret \(Anthropic key\)\. Take it out, then run it again\./)
    expect(run('gh pr create --title "Fix" --body "Works — tested"')).toMatch(/^2 Hatch stopped this pull request text: it has “—”, which the person asked agents never to send/)
    expect(run('gh api repos/o/r/issues/1/comments -f body="Thanks from acme corp"')).toMatch(/^2 Hatch stopped this GitHub text/)
    expect(run(`gh pr create --body-file ${join(dir, 'body.md')}`)).toMatch(/^2 /)
    expect(run("git commit -F - <<'EOF'\nTitle\n\nAcme Corp asked for it\nEOF")).toMatch(/^2 Hatch stopped this commit message/)
  })

  it('reads the forms agents actually use', () => {
    expect(run(`git commit -m "$(cat <<'EOF'\nTitle\n\nAcme Corp asked\nEOF\n)"`)).toMatch(/^2 Hatch stopped this commit message/)
    expect(run('git commit -am "Acme Corp"')).toMatch(/^2 /)
    expect(run('git -C /r/shop commit -m "Acme Corp"')).toMatch(/^2 /)
    // A heredoc body is text, not commands, even with a dash in its delimiter
    expect(run("cat > notes.txt <<'END-X'\ngit commit -m Acme Corp\nEND-X")).toBe('ran')
    // gh subcommands that send nothing are left alone
    expect(run('gh pr checkout 3 && gh pr view 3 --comments # Acme Corp')).toBe('ran')
  })

  it('matches whole words, and never hangs on a body file that isn’t a file', () => {
    const words = join(dir, 'words.js')
    writeFileSync(words, guardScript([], log, undefined, { phrases: ['ai'], secrets: false }))
    const r = spawnSync(process.execPath, [words], {
      input: JSON.stringify({ session_id: 'w', tool_name: 'Bash', tool_input: { command: 'git commit -m "Merge main"' }, cwd: '/x' }),
      encoding: 'utf8',
    })
    expect(r.status).toBe(0)
    const fifo = join(dir, 'pipe')
    execFileSync('mkfifo', [fifo])
    const t = Date.now()
    expect(run(`gh pr create --body-file ${fifo}`)).toBe('ran')
    expect(run('gh pr create --body-file /dev/zero')).toBe('ran')
    expect(Date.now() - t).toBeLessThan(3000)
  })

  it('never lets a secret through, even on a second try', () => {
    const cmd = `git commit -m "key ${key}"`
    expect(run(cmd, '/r', 'sec')).toMatch(/^2 /)
    const again = run(cmd, '/r', 'sec')
    expect(again).toMatch(/^2 /)
    expect(again).not.toContain('false alarm')
  })

  it('lets clean text, other commands, and other folders through', () => {
    expect(run('git commit -m "Fix the export button"')).toBe('ran')
    expect(run('echo "Acme Corp — here"')).toBe('ran')
    expect(run('git commit -m "Acme Corp"', '/elsewhere')).toBe('ran')
    expect(run("git commit -F - <<'EOF'\nPlain words\nEOF")).toBe('ran')
  })

  it('lets the same command through on a second try, counted as a likely false alarm', () => {
    const cmd = 'gh issue comment 3 --body "Acme Corp is the customer name in the test data"'
    expect(run(cmd, '/r', 'same')).toMatch(/^2 /)
    expect(run(cmd, '/r', 'same')).toBe('ran')
    const lines = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { session: string; pass?: boolean; guard: string })
    expect(lines.filter((l) => l.session === 'same').map((l) => [l.guard, !!l.pass])).toEqual([
      ['outbound', false],
      ['outbound', true],
    ])
    // Text never goes in the log
    expect(readFileSync(log, 'utf8')).not.toContain('Acme')
    expect(readFileSync(log, 'utf8')).not.toContain('sk-ant')
  })
})
