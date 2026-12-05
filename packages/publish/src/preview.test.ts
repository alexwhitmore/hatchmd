import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Vault } from '../../vault/src/index.ts'
import { NodeFileSystem } from '../../vault/src/node-fs.ts'
import { buildSite } from './site.ts'
import { previewPage, previewPagePath } from './preview.ts'

const DEMO = join(import.meta.dirname, '../../../fixtures/demo-vault')

describe('site preview', async () => {
  const vault = await Vault.open(new NodeFileSystem(DEMO))
  const { files } = await buildSite(vault, { kind: 'blog', title: 'Demo', folders: ['Reading', 'Projects'] })
  const page = previewPagePath(files, 'projects/cabin/')!

  it('finds the page an address opens', () => {
    expect(page).toBe('projects/cabin/index.html')
    expect(previewPagePath(files, '')).toBe('index.html')
    expect(previewPagePath(files, 'feed.xml')).toBeNull()
  })
  it('writes in the stylesheets, scripts and pictures, so nothing is fetched', () => {
    const html = previewPage(files, page)
    expect(html).not.toMatch(/<link\b[^>]*rel="stylesheet"/)
    expect(html).not.toMatch(/<script[^>]*\bsrc=/)
    expect(html).not.toMatch(/\bsrc="(?!data:)[^"]*\.(png|jpe?g|webp|avif|gif)"/)
    expect(html).toContain('<style>')
    expect(html).not.toContain('speculationrules')
  })
  it('names the clicked part of the page only when asked', () => {
    expect(previewPage(files, page)).not.toContain("hatchPreview:'pick'")
    expect(previewPage(files, page, { pick: true })).toContain("hatchPreview:'pick'")
  })

  it('puts the guard first, before any of the page', () => {
    const html = previewPage(files, page)
    const head = html.indexOf('<head')
    expect(html.indexOf('hatchPreview', head)).toBeLessThan(html.indexOf('<style>'))
    expect(html).not.toContain('<base')
  })
  it('gives scripts absolute addresses, since the frame has none of its own', async () => {
    const docs = await buildSite(vault, { kind: 'docs', title: 'Demo', folders: ['Reading', 'Projects'] })
    const html = previewPage(docs.files, previewPagePath(docs.files, 'projects/cabin/')!)
    for (const m of html.matchAll(/\bdata-(?:root|md)="([^"]*)"/g)) expect(m[1]).toMatch(/^https:\/\/preview\.invalid\//)
    expect(html).not.toMatch(/<base\b/)
  })
  it('keeps a script from closing its own element early', () => {
    const fake = new Map(files)
    fake.set('mode.x.js', new TextEncoder().encode('const s = "</script><b>"'))
    fake.set('x/index.html', new TextEncoder().encode('<html><head><script src="../mode.x.js"></script></head><body></body></html>'))
    expect(previewPage(fake, 'x/index.html')).toContain('"<\\/script><b>"')
  })
})
