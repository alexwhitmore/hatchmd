import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { guardScript, hasGuardHook, nodeWrapper, validCommand, withGuardHook } from './guards.ts'

describe('guards', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hatch-guard-'))
  const log = join(dir, 'guards.jsonl')
  const script = join(dir, 'hatch-guard.js')
  writeFileSync(
    script,
    guardScript(
      [
        { id: 'a', command: 'npm', why: "Use pnpm, it's this repo's tool." },
        { id: 'b', command: 'git push --force', why: 'Never force-push.', folder: '/r/shop/' },
      ],
      log,
    ),
  )
  const run = (command: string, cwd = '/r/shop') => {
    const r = spawnSync(process.execPath, [script], { input: JSON.stringify({ session_id: 's1', tool_name: 'Bash', tool_input: { command }, cwd }), encoding: 'utf8' })
    return r.status === 0 ? 'ran' : `${r.status} ${r.stderr}`
  }

  it('stops a banned command and tells the agent why, and lets the rest run', () => {
    expect(run('npm install')).toMatch(/^2 Hatch blocked `npm`: Use pnpm, it's this repo's tool\./)
    expect(run('pnpm install')).toBe('ran')
    expect(run('git push --force origin x')).toMatch(/^2 Hatch blocked `git push --force`/)
    expect(run('git push origin main --force')).toMatch(/^2 /)
    // Only in its folder, written with or without a trailing slash
    expect(run('git push --force origin x', '/r/other')).toBe('ran')
    expect(run('git push --force origin x', '/r/shopping')).toBe('ran')
    expect(run('git push origin x')).toBe('ran')
    expect(readFileSync(log, 'utf8')).toContain('"guard":"a"')
  })

  it('reads the command the way a shell would', () => {
    for (const blocked of [
      'cd "my app" && npm install',
      'git commit -m "x" && npm i',
      'cd a\nnpm install',
      'sudo npm install',
      'sudo -u me npm i',
      '(npm i)',
      'time npm i',
      'FOO=1 npm i',
      'env FOO=1 npm i',
      'if true; then npm i; fi',
      'ls | xargs npm',
      '/usr/bin/npm i',
      'bash -c "npm i"',
      "sh -lc 'cd x && npm i'",
      'echo "$(npm view x)"',
      'echo `npm -v`',
      'a & npm i',
      `${'x'.repeat(70_000)}; npm i`,
    ])
      expect(run(blocked), blocked).toMatch(/^2 /)
    for (const fine of ['echo "npm install"', "echo 'a; npm b'", "git commit -m 'use | npm'", 'pnpm exec npm-check', 'grep -r npm .', '# npm i', 'echo npm']) expect(run(fine), fine).toBe('ran')
  })

  it('reads a command Codex sends as its words', () => {
    const words = (command: string[]) =>
      spawnSync(process.execPath, [script], { input: JSON.stringify({ session_id: 's2', tool_name: 'Bash', tool_input: { command }, cwd: '/r/shop' }), encoding: 'utf8' }).status
    expect(words(['bash', '-lc', 'cd "my app" && npm install'])).toBe(2)
    expect(words(['npm', 'install'])).toBe(2)
    expect(words(['bash', '-lc', "git commit -m 'use npm'"])).toBe(0)
    expect(words(['pnpm', 'install'])).toBe(0)
  })

  it('lets everything through on input it can’t read', () => {
    expect(spawnSync(process.execPath, [script], { input: 'nope', encoding: 'utf8' }).status).toBe(0)
    expect(spawnSync(process.execPath, [script], { input: JSON.stringify({ tool_input: {} }), encoding: 'utf8' }).status).toBe(0)
  })

  it.skipIf(process.platform === 'win32')('runs through a wrapper that lets everything through once Hatch is gone', () => {
    const wrapper = join(dir, 'hatch-guard.sh')
    writeFileSync(wrapper, nodeWrapper(process.execPath, script))
    const input = JSON.stringify({ tool_input: { command: 'npm i' }, cwd: '/' })
    expect(spawnSync('sh', [wrapper], { input, encoding: 'utf8' }).status).toBe(2)
    writeFileSync(wrapper, nodeWrapper('/nowhere/Hatch', script))
    expect(spawnSync('sh', [wrapper], { input, encoding: 'utf8' }).status).toBe(0)
  })

  it('accepts only commands that look like commands', () => {
    expect(validCommand('git push --force')).toBe(true)
    expect(validCommand('rm -rf')).toBe(true)
    expect(validCommand("x'; rm -rf /")).toBe(false)
    expect(validCommand('$(evil)')).toBe(false)
  })

  it('leaves a file it has no hook in exactly as it is when turned off', () => {
    expect(withGuardHook('', null)).toBe('')
    const odd = '{"hooks":{}, "x": 1}'
    expect(withGuardHook(odd, null)).toBe(odd)
  })

  it('adds its hook beside the person’s own, and takes only its own out', () => {
    const mine = JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'lint.sh' }] }] } })
    const cmd = "sh '/Users/a/Library/Application Support/Hatch/sessions/hatch-guard.sh'"
    const added = withGuardHook(mine, cmd)
    expect(JSON.parse(added).hooks.PreToolUse).toHaveLength(2)
    expect(hasGuardHook(added)).toBe(true)
    expect(JSON.parse(withGuardHook(added, cmd)).hooks.PreToolUse).toHaveLength(2)
    expect(JSON.parse(withGuardHook(added, null))).toEqual(JSON.parse(mine))
  })
})

describe('the read guard', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hatch-read-'))
  const script = join(dir, 'hatch-guard.js')
  writeFileSync(script, guardScript([], '', { max: 20_000 }))
  const big = join(dir, 'big.log')
  writeFileSync(big, 'x'.repeat(50_000))
  writeFileSync(join(dir, 'small.ts'), 'x')
  writeFileSync(join(dir, 'shot.png'), 'x'.repeat(50_000))
  const read = (input: object) => spawnSync(process.execPath, [script], { input: JSON.stringify({ tool_name: 'Read', tool_input: input, cwd: dir }), encoding: 'utf8' })

  it('stops a whole read of a big file, with the fix in the message', () => {
    const r = read({ file_path: big })
    expect(r.status).toBe(2)
    expect(r.stderr).toMatch(/big\.log \(50 KB, about 13K tokens\)\. Search it first/)
  })

  it('lets a part, a small file, a picture or a missing file through', () => {
    expect(read({ file_path: big, offset: 1, limit: 200 }).status).toBe(0)
    expect(read({ file_path: join(dir, 'small.ts') }).status).toBe(0)
    expect(read({ file_path: join(dir, 'shot.png') }).status).toBe(0)
    expect(read({ file_path: join(dir, 'gone.ts') }).status).toBe(0)
  })

  it('is off unless set', () => {
    writeFileSync(join(dir, 'off.js'), guardScript([]))
    expect(spawnSync(process.execPath, [join(dir, 'off.js')], { input: JSON.stringify({ tool_name: 'Read', tool_input: { file_path: big } }), encoding: 'utf8' }).status).toBe(0)
  })
})
