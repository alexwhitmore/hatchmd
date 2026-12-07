import { MemoryFileSystem, moveWithLinks, Vault } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { buildSite } from './site.ts'

const target = (files: Map<string, Uint8Array>, path: string) => /url=([^"]*)"/.exec(new TextDecoder().decode(files.get(path)))?.[1]

describe('moved notes on a published site', () => {
  it('an old address leads to the note that left it last, even when the name was used again', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Docs/A.md': '# Y\n', 'Docs/D.md': '# X\n' }))
    await moveWithLinks(v, 'Docs/A.md', 'Docs/B.md')
    await moveWithLinks(v, 'Docs/B.md', 'Docs/Zed.md')
    await moveWithLinks(v, 'Docs/D.md', 'Docs/B.md')
    const { files } = await buildSite(v, { title: 'Docs', kind: 'blog', folders: ['Docs'] })
    expect(target(files, 'docs/a/index.html')).toBe('../../docs/zed/')
    expect(target(files, 'docs/d/index.html')).toBe('../../docs/b/')
    expect(new TextDecoder().decode(files.get('docs/b/index.html'))).toContain('X')
  })
  it('drops apostrophes from addresses, and the old split address (hatch-s) leads to the new one', async () => {
    const v = await Vault.open(new MemoryFileSystem({ "Posts/Swapping Hatch's Editor.md": '# Hi\n\n## Don’t panic\n' }))
    const { files } = await buildSite(v, { title: 'B', kind: 'blog', folders: ['Posts'] })
    const page = new TextDecoder().decode(files.get('posts/swapping-hatchs-editor/index.html'))
    expect(page).toContain('id="dont-panic"')
    expect(target(files, 'posts/swapping-hatch-s-editor/index.html')).toBe('../../posts/swapping-hatchs-editor/')
  })
  it('leaves © author out of the footer with copyright: false', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Posts/A.md': '# A\n' }))
    const page = async (footer?: { copyright: boolean }) =>
      new TextDecoder().decode((await buildSite(v, { title: 'B', kind: 'blog', folders: ['Posts'], author: 'Ada Lin', footer })).files.get('index.html'))
    expect(await page()).toContain('© Ada Lin')
    expect(await page({ copyright: false })).not.toContain('© Ada Lin')
  })
  it('leaves redirects out of the one-page preview', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Docs/A.md': '# A\n' }))
    await moveWithLinks(v, 'Docs/A.md', 'Docs/B.md')
    const { files } = await buildSite(v, { title: 'Docs', kind: 'blog', folders: ['Docs'] }, { only: new Set(['Docs/B.md']) })
    expect(files.has('docs/a/index.html')).toBe(false)
  })
})
