import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { SessionLibrary } from './library.ts'
import { sessionPlace } from './sessionPlace.ts'

describe('where a session worked', () => {
  const dev = mkdtempSync(join(tmpdir(), 'hatch-place-'))
  for (const r of ['shop', 'blog', 'sub/shop', 'work/secret']) mkdirSync(join(dev, r, '.git'), { recursive: true })
  const l = new SessionLibrary({ roots: async () => ({}) as never, dir: join(dev, 'data'), sealer: null })
  l.settings = { ...l.settings, folders: { [dev]: 'include', [join(dev, 'work')]: 'exclude' } }
  const changed = (...paths: string[]) => paths.map((p) => ({ path: join(dev, p), added: 1, removed: 0 }))

  const at = (s: Parameters<typeof sessionPlace>[0]) => sessionPlace(s, l)

  it('is its own folder’s repo, whatever it changed', async () => {
    expect((await at({ cwd: join(dev, 'blog'), files: changed('shop/a.ts') })).root).toBe(join(dev, 'blog'))
  })
  it('started in a folder of repos, is the repo most of its changes are in', async () => {
    expect((await at({ cwd: dev, files: changed('shop/a.ts', 'shop/b.ts', 'blog/c.ts') })).root).toBe(join(dev, 'shop'))
    expect(await at({ cwd: dev, files: changed('shop/a.ts', 'blog/c.ts') })).toEqual({})
    expect(await at({ cwd: dev, files: [] })).toEqual({})
    // Files in no repo count against it too
    expect(await at({ cwd: dev, files: changed('shop/a.ts', 'README.md', 'notes.txt') })).toEqual({})
  })
  it('counts changes outside its folder against a repo inside it', async () => {
    expect(await at({ cwd: join(dev, 'sub'), files: changed('sub/shop/a.ts', 'blog/a.ts', 'blog/b.ts') })).toEqual({})
  })
  it('is the worktree it changed most', async () => {
    const gitdir = join(dev, 'shop', '.git', 'worktrees', 'fix')
    const tree = join(dev, 'shop-fix')
    mkdirSync(gitdir, { recursive: true })
    mkdirSync(tree)
    writeFileSync(join(tree, '.git'), `gitdir: ${gitdir}\n`)
    writeFileSync(join(gitdir, 'gitdir'), `${join(tree, '.git')}\n`)
    writeFileSync(join(gitdir, 'commondir'), '../..\n')
    expect((await at({ cwd: dev, files: changed('shop/a.ts', 'shop-fix/a.ts', 'shop-fix/b.ts') })).root).toBe(tree)
    expect(await at({ cwd: dev, files: changed('shop/a.ts', 'shop-fix/a.ts') })).toEqual({})
  })
  it('is no repo when it changed anything in an excluded folder', async () => {
    expect(await at({ cwd: dev, files: changed('shop/a.ts', 'shop/b.ts', 'work/secret/x.ts') })).toEqual({})
    expect(await at({ cwd: dev, files: changed('shop/a.ts'), commands: [`ls ${join(dev, 'work')}/secret`] })).toEqual({})
    const rel = (...paths: string[]) => paths.map((path) => ({ path, added: 1, removed: 0 }))
    expect((await at({ cwd: dev, files: rel('shop/a.ts') })).root).toBe(join(dev, 'shop'))
    for (const path of ['work/secret/x.ts', 'shop/../work/secret/x.ts']) expect(await at({ cwd: dev, files: [...rel('shop/a.ts', 'shop/b.ts', 'shop/c.ts'), ...rel(path)] })).toEqual({})
    for (const c of [
      'ls work/secret',
      'cd work && ls',
      'git -C work/secret log',
      'ls work',
      'rg key work/secret',
      'cat shop/../work/secret/x',
      'cd shop && cat ../work/secret/x',
      'type work\\secret',
      `bash -lc "cat work/a b"`,
      'bash -lc "cd work && ls"',
    ])
      expect(await at({ cwd: dev, files: rel('shop/a.ts'), commands: [c] })).toEqual({})
    const read = (file: string) => [{ kind: 'step' as const, at: 1, id: 's', tool: 'Read', title: 'Read', status: 'ok' as const, file }]
    expect(await at({ cwd: dev, files: rel('shop/a.ts'), turns: read(join(dev, 'work/secret/k')) })).toEqual({})
    expect((await at({ cwd: dev, files: rel('shop/a.ts'), turns: read(join(dev, 'blog/k')) })).root).toBe(join(dev, 'shop'))
    for (const c of ['ls worktree/x', 'git commit -m "make it work"', `ls ${join(dev, 'workshop')}`])
      expect((await at({ cwd: dev, files: rel('shop/a.ts'), commands: [c] })).root).toBe(join(dev, 'shop'))
  })
})
