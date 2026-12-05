import { describe, expect, it } from 'vitest'
import { checkHarness, commandWords, pathsIn } from './doctor.ts'

const home = '/home/u'
const there = new Set(['/home/u/.claude/hooks/ok.sh', '/usr/bin/node', '/home/u/.claude/notes/style.md'])
const exists = async (p: string) => there.has(p)
const settings = (v: unknown, shown = '~/.claude/settings.json') => ({ kind: 'settings' as const, path: shown.replace('~', home), shown, text: typeof v === 'string' ? v : JSON.stringify(v) })
const hook = (command: string, matcher?: string) => ({ ...(matcher ? { matcher } : {}), hooks: [{ type: 'command', command }] })

describe('harness check', () => {
  it('reads the paths a hook command names', () => {
    expect(commandWords(`sh '/a b/x.sh' "--q=\\"1\\""`)).toEqual(['sh', '/a b/x.sh', '--q="1"'])
    expect(pathsIn('node ~/x.js $CLAUDE_PROJECT_DIR/y.sh ./rel.sh /tmp/*.sh', home)).toEqual(['/home/u/x.js'])
  })

  it('finds a settings file the tool can’t read', async () => {
    const [f] = await checkHarness([settings('{\n  "hooks": {},\n}')], { home, exists })
    expect(f).toMatchObject({ severity: 'error', file: '~/.claude/settings.json' })
    expect(f!.problem).toMatch(/^It isn’t valid JSON( near line 3)?, so the tool ignores every setting in it/)
  })

  it('finds hooks whose script is gone, and hooks listed twice', async () => {
    const list = await checkHarness(
      [
        settings({
          hooks: {
            SessionStart: [hook('sh ~/.claude/hooks/ok.sh'), hook("sh '/data/hatch/hatch-recall.sh'")],
            PreToolUse: [hook('/usr/bin/node ~/gone/guard.js', 'Bash'), hook('/usr/bin/node ~/gone/guard.js', 'Bash')],
          },
        }),
      ],
      { home, exists },
    )
    expect(list.map((f) => [f.severity, f.problem])).toEqual([
      ['error', 'The SessionStart hook runs /data/hatch/hatch-recall.sh, which isn’t there, so it fails every time.'],
      ['error', 'The PreToolUse (Bash) hook runs ~/gone/guard.js, which isn’t there, so it fails every time.'],
      ['warning', 'The PreToolUse (Bash) hook “/usr/bin/node ~/gone/guard.js” is listed twice, so it runs twice each time.'],
    ])
    expect(list[0]!.fix).toContain('Turn its switch off and on again in Hatch')
    expect(list[1]!.fix).toBe('Put the script back, or take the hook out.')
  })

  it('finds CLAUDE.md imports that point nowhere, not ones in code', async () => {
    const text = 'See @~/.claude/notes/style.md and @./notes/style.md.\nAlso @~/gone.md\n`@~/in-code.md`\n```\n@~/fenced.md\n```\nmail me@example.com'
    const list = await checkHarness([{ kind: 'instructions', path: '/home/u/.claude/CLAUDE.md', shown: '~/.claude/CLAUDE.md', text }], { home, exists })
    expect(list.map((f) => f.problem)).toEqual(['It imports @~/gone.md, which isn’t there. Claude Code skips it without saying so.'])
  })

  it('says nothing about files that are fine or missing', async () => {
    expect(await checkHarness([settings({ hooks: { Stop: [hook('sh ~/.claude/hooks/ok.sh')] } }), { kind: 'settings', path: '/x', shown: 'x', text: null }], { home, exists })).toEqual([])
  })
})
