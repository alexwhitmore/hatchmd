import { describe, expect, it } from 'vitest'
import { createFakeGitHub } from './fake-github.js'
import { backUp, githubClient, isBackedUp, parseRepo } from './index.ts'

/** A fetch input's address. String() on a Request gives "[object Request]" */
const urlOf = (u: string | URL | Request) => (typeof u === 'string' ? u : u instanceof URL ? u.href : u.url)

const enc = new TextEncoder()
function source(files: Record<string, string | Uint8Array>) {
  return {
    files,
    list: async () => Object.entries(files).map(([path, d]) => ({ path, size: typeof d === 'string' ? enc.encode(d).length : d.length })),
    read: async (p: string) => {
      const d = files[p]!
      return typeof d === 'string' ? enc.encode(d) : d
    },
  }
}

describe('git backup', () => {
  it('starts an empty repo, then commits only what changed', async () => {
    const gh = createFakeGitHub()
    const client = githubClient('t', { owner: 'me', repo: 'notes', branch: 'main' }, gh.fetch)
    const src = source({ 'Welcome.md': '# Hi\n', 'img/a.png': new Uint8Array([137, 80, 78, 71, 0, 1]), '.hatch/site.json': '{}', '.trash/old.md': 'x', '.obsidian/workspace.json': '{}' })
    const r1 = await backUp(client, src)
    expect(r1.changed.sort()).toEqual(['.hatch/site.json', 'Welcome.md', 'img/a.png'])
    expect(Object.keys(gh.files()).sort()).toEqual(['.hatch-backup', '.hatch/site.json', 'Welcome.md', 'img/a.png'])
    expect(gh.calls.filter((c: string) => c === 'POST /git/blobs')).toHaveLength(1) // only the image is a blob upload

    const again = await backUp(client, src)
    expect(again.commit).toBeNull()

    src.files['Welcome.md'] = '# Hi\n\nMore.\n'
    delete src.files['img/a.png']
    const r2 = await backUp(client, src)
    expect(r2.changed).toEqual(['Welcome.md'])
    expect(r2.removed).toEqual(['img/a.png'])
    expect(gh.files()['Welcome.md']).toBe('# Hi\n\nMore.\n')
    expect(gh.files()['img/a.png']).toBeUndefined()
    expect(gh.commitCount()).toBe(3)

    const hist = await client.history('Welcome.md')
    expect(hist).toHaveLength(2)
    expect(new TextDecoder().decode((await client.fileAt(hist[1]!.sha, 'Welcome.md'))!)).toBe('# Hi\n')
  })

  it('starts again from the new head when another device backed up first', async () => {
    const gh = createFakeGitHub()
    const client = githubClient('t', { owner: 'me', repo: 'notes', branch: 'main' }, gh.fetch)
    await backUp(client, source({ 'a.md': '1' }))
    const other = githubClient('t', { owner: 'me', repo: 'notes', branch: 'main' }, gh.fetch)
    // Make the branch move between our read and our write
    let moved = false
    const racing = githubClient('t', { owner: 'me', repo: 'notes', branch: 'main' }, async (u, init) => {
      if (!moved && init?.method === 'POST' && urlOf(u).endsWith('/git/commits')) {
        moved = true
        await backUp(other, source({ 'a.md': '2' }))
      }
      return gh.fetch(u, init)
    })
    const r = await backUp(racing, source({ 'a.md': '3' }))
    expect(r.commit).toBeTruthy()
    expect(gh.files()['a.md']).toBe('3')
  })

  it('knows which files belong in a backup', () => {
    expect(isBackedUp('Notes/a.md')).toBe(true)
    expect(isBackedUp('.hatch/themes/x.json')).toBe(true)
    expect(isBackedUp('.obsidian/app.json')).toBe(true)
    expect(isBackedUp('.obsidian/workspace-mobile.json')).toBe(false)
    expect(isBackedUp('.trash/a.md')).toBe(false)
    expect(isBackedUp('a/.secret/b.md')).toBe(false)
    expect(isBackedUp('.DS_Store')).toBe(false)
  })

  it('reads repo names in the forms people paste', () => {
    expect(parseRepo('me/notes')).toEqual({ owner: 'me', repo: 'notes' })
    expect(parseRepo('https://github.com/me/notes.git')).toEqual({ owner: 'me', repo: 'notes' })
    expect(parseRepo('git@github.com:me/notes.git')).toBeNull()
    expect(parseRepo('github.com/me/my.notes')).toEqual({ owner: 'me', repo: 'my.notes' })
    expect(parseRepo('nope')).toBeNull()
  })

  it('holds back a backup that looks wrong, until confirmed', async () => {
    const gh = createFakeGitHub()
    const client = githubClient('t', { owner: 'me', repo: 'notes', branch: 'main' }, gh.fetch)
    const files: Record<string, string> = {}
    for (let i = 0; i < 30; i++) files[`n${i}.md`] = `note ${i}`
    await backUp(client, source(files))
    await expect(backUp(client, source({}))).rejects.toMatchObject({ reason: 'empty-vault' })
    await expect(backUp(client, source({ 'n0.md': 'note 0' }))).rejects.toMatchObject({ reason: 'large-delete', count: 29 })
    expect(Object.keys(gh.files())).toHaveLength(31)
    await backUp(client, source({ 'n0.md': 'note 0' }), { allowLargeDelete: true })
    expect(Object.keys(gh.files()).sort()).toEqual(['.hatch-backup', 'n0.md'])
  })

  it("won't fill a repo that Hatch didn't start, and skips files it can't read", async () => {
    const gh = createFakeGitHub()
    const other = githubClient('t', { owner: 'me', repo: 'notes', branch: 'main' }, gh.fetch)
    // Someone else's repo: a README made through the contents API, no marker
    await other.initEmpty('init')
    const raw = gh.files()
    expect(Object.keys(raw)).toEqual(['.hatch-backup'])
    const fresh = createFakeGitHub()
    const c2 = githubClient('t', { owner: 'me', repo: 'notes', branch: 'main' }, fresh.fetch)
    await backUp(c2, source({ 'a.md': 'a' }))
    // Simulate a foreign repo by pointing at a branch with files but no marker
    const foreign = githubClient('t', { owner: 'me', repo: 'notes', branch: 'main' }, async (u, init) => {
      const res = await fresh.fetch(u, init)
      if (urlOf(u).includes('/git/trees/') && (!init?.method || init.method === 'GET')) {
        const j = await res.json()
        j.tree = j.tree.filter((e: { path: string }) => e.path !== '.hatch-backup')
        return new Response(JSON.stringify(j), { status: 200 })
      }
      return res
    })
    await expect(backUp(foreign, source({ 'a.md': 'b' }))).rejects.toMatchObject({ reason: 'foreign-repo' })
    const src = source({ 'a.md': 'a', 'b.md': 'b' })
    const flaky = { ...src, read: async (p: string) => (p === 'b.md' ? Promise.reject(new Error('locked')) : src.read(p)) }
    const r = await backUp(c2, flaky)
    expect(r.skipped).toEqual(['b.md'])
    expect(fresh.files()['a.md']).toBe('a')
  })

  it('keeps a byte-order mark, so unchanged files stay unchanged', async () => {
    const gh = createFakeGitHub()
    const client = githubClient('t', { owner: 'me', repo: 'notes', branch: 'main' }, gh.fetch)
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('hi')])
    await backUp(client, source({ 'b.md': bom }))
    expect((await backUp(client, source({ 'b.md': bom }))).commit).toBeNull()
  })
})
