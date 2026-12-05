import { describe, expect, it } from 'vitest'
import { errorLine } from './build.ts'
import { commandHead, knownErrors } from './errors.ts'
import type { Session } from './types.ts'

/** A command and whether it worked, or a file edit */
type S = [command: string, ok: boolean, error?: string] | { edit: string }
const session = (id: string, steps: S[], at = Date.parse('2026-12-01')): Session =>
  ({
    id: `claude:${id}`,
    tool: 'claude',
    cwd: '/r/shop',
    updated: at + steps.length,
    turns: steps.map((st, i) =>
      Array.isArray(st)
        ? { kind: 'step', at: at + i, id: `${id}${i}`, tool: 'Bash', title: '', command: st[0], status: st[1] ? 'ok' : 'error', ...(st[2] ? { error: st[2] } : {}) }
        : { kind: 'step', at: at + i, id: `${id}${i}`, tool: 'Edit', title: '', file: st.edit, status: 'ok' },
    ),
  }) as unknown as Session

const missing = (n: number) => `src/x${n}.ts(${n},1): error TS2307: Cannot find module '@hatch/import' or its type declarations.`
const both = (steps: (id: string) => S[]) => knownErrors([session('a', steps('a')), session('b', steps('b'), Date.parse('2026-12-02'))], (s) => s.cwd, 0)

describe('known errors', () => {
  it('takes a command’s first words, or nothing when it can’t tell', () => {
    expect(commandHead('cd /r/shop && pnpm --filter @hatch/web build')).toBe('pnpm build')
    expect(commandHead('pnpm --filter web build')).toBe('pnpm build')
    expect(commandHead('CI=1 npx vitest run packages/sessions')).toBe('vitest run')
    expect(commandHead('pnpm typecheck 2>&1 | tail -5')).toBe('pnpm typecheck')
    expect(commandHead('git commit -m "fix the bug"')).toBe('git commit')
    expect(commandHead('pnpm test -t "adds two"')).toBe('pnpm test')
    expect(commandHead('FOO="a b" pnpm test')).toBe('pnpm test')
    expect(commandHead('timeout 60 pnpm test')).toBe('pnpm test')
    expect(commandHead('(cd web && pnpm build)')).toBe('pnpm build')
    expect(commandHead('./scripts/check.sh quick')).toBe('scripts/check.sh quick')
    expect(commandHead('python3 scripts/seed.py --fast')).toBe('python3 scripts/seed.py')
    expect(commandHead('bash -lc "pnpm test"')).toBe('')
    expect(commandHead('pnpm lint && pnpm typecheck')).toBe('')
  })

  it('picks the line that says what went wrong, with escaped line breaks as real ones', () => {
    expect(errorLine('\u001b[31m> build\nsrc/a.ts(3,1): error TS2307: Cannot find module x\nmore\nExit code: 2')).toBe('src/a.ts(3,1): error TS2307: Cannot find module x')
    expect(errorLine('one\ntwo\n')).toBe('two')
    expect(errorLine('{"msg":"auth failed\\nnext"}')).toBe('{"msg":"auth failed')
  })

  it('offers a fix that worked in two sessions, without the error text in the rule', () => {
    const list = knownErrors(
      [
        session('a', [
          ['pnpm typecheck', false, missing(1)],
          ['cat package.json', true],
          ['pnpm install', true],
          ['pnpm typecheck', true],
        ]),
        session(
          'b',
          [
            ['pnpm typecheck', false, missing(7)],
            ['pnpm install', true],
            ['pnpm typecheck', true],
          ],
          Date.parse('2026-12-02'),
        ),
        // Seen once elsewhere: not enough
        session('c', [
          ['pnpm lint', false, 'Lint failed: 3 problems'],
          ['pnpm lint --fix', true],
        ]),
        // Failed twice with no fix found: nothing to offer
        session('d', [['pnpm e2e', false, 'Browser closed unexpectedly']]),
        session('e', [['pnpm e2e', false, 'Browser closed unexpectedly']]),
      ],
      (s) => s.cwd,
      0,
    )
    expect(list).toHaveLength(1)
    expect(list[0]).toMatchObject({ repo: '/r/shop', command: 'pnpm typecheck', fix: 'pnpm install', count: 2, sessions: 2, fixed: 2, error: missing(7) })
    expect(list[0]!.rule).toBe('When `pnpm typecheck` fails, run `pnpm install` first, which fixed it before.')
  })

  it('words a changed flag as running it another way', () => {
    const [e] = both(() => [
      ['pnpm test', false, 'Error: no test files found'],
      ['pnpm test --run', true],
    ])
    expect(e!.rule).toBe('When `pnpm test` fails, run it as `pnpm test --run`, which worked before.')
  })

  it('offers nothing when a file edit was the fix, a pipe hid the status, the person said no, or one session found it', () => {
    expect(both(() => [['pnpm typecheck', false, 'error TS2345: Argument of type string'], { edit: '/r/shop/a.ts' }, ['pnpm lint', true], ['pnpm typecheck', true]])).toEqual([])
    expect(
      both(() => [
        ['pnpm test', false, 'Error: expected 2 to be 3'],
        ['pnpm test 2>&1 | tail -20', true],
      ]),
    ).toEqual([])
    expect(
      both(() => [
        ['git push', false, "The user doesn't want to proceed with this tool use."],
        ['git commit -m wip', true],
        ['git push', true],
      ]),
    ).toEqual([])
    const once = knownErrors(
      [
        session('a', [
          ['pnpm typecheck', false, missing(1)],
          ['pnpm install', true],
          ['pnpm typecheck', true],
        ]),
        session('b', [['pnpm typecheck', false, missing(2)]], Date.parse('2026-12-02')),
      ],
      (s) => s.cwd,
      0,
    )
    expect(once).toEqual([])
  })

  it('keeps the same id whatever order the sessions come in', () => {
    const a = session('a', [
      ['pnpm typecheck', false, missing(1)],
      ['pnpm install', true],
      ['pnpm typecheck', true],
    ])
    const b = session(
      'b',
      [
        ['pnpm typecheck', false, "error TS2307: Cannot find module '@hatch/sync' or its type declarations here."],
        ['pnpm install', true],
        ['pnpm typecheck', true],
      ],
      Date.parse('2026-12-02'),
    )
    expect(knownErrors([a, b], (s) => s.cwd, 0)[0]!.id).toBe(knownErrors([b, a], (s) => s.cwd, 0)[0]!.id)
  })
})
