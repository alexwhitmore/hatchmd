import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildSite } from './site.ts'
import { ANNOUNCE_JS, checkAnnouncements, DISMISSED_JS, readAnnouncement, readPopup } from './announce.ts'
import { MODE_JS } from './mode.ts'

const dec = new TextDecoder()
const text = (f: Map<string, Uint8Array>, p: string) => dec.decode(f.get(p))
const find = (f: Map<string, Uint8Array>, re: RegExp) => [...f.keys()].find((k) => re.test(k))
const site = () => Vault.open(new MemoryFileSystem({ 'Blog/index.md': '# Home', 'Blog/One.md': '---\ndate: 2025-01-01\n---\n# One' }))
const now = new Date('2026-12-02T12:00:00Z')

describe('announcements', () => {
  it('draws a bar on every page with its link first, and a popup on the home page only', async () => {
    const { files } = await buildSite(
      await site(),
      {
        title: 'T',
        kind: 'blog',
        folders: ['Blog'],
        announcement: { text: 'Join the waitlist.', link: { label: 'Doors open Monday.', url: 'https://example.com/' } },
        popup: { title: 'New course', text: 'Two free lessons.', button: { label: 'Join', url: '/blog/one/' }, delay: 2 },
      },
      { now },
    )
    const home = text(files, 'index.html')
    const id = readAnnouncement({ text: 'Join the waitlist.', link: { label: 'Doors open Monday.', url: 'https://example.com/' } }, '2026-12-02')!.id
    expect(home).toContain(
      `<div class="announce" id="hb-a-${id}" role="region" aria-label="Announcement"><p><a href="https://example.com/" rel="noopener">Doors open Monday.</a> Join the waitlist.</p><button type="button" class="announce-close" data-dismiss="a-${id}" aria-label="Close announcement">`,
    )
    expect(home).toMatch(/<dialog class="announce-pop" id="hb-p-[a-z0-9]+" aria-labelledby="hb-p-[a-z0-9]+-t" tabindex="-1" data-popup="p-[a-z0-9]+" data-delay="2">/)
    // A site path in a button is from this page's root
    expect(home).toContain('<a class="btn primary" href="blog/one/"')
    const post = text(files, 'blog/one/index.html')
    expect(post).toContain('class="announce"')
    expect(post).not.toContain('announce-pop')
    expect(post).toMatch(/<script src="\.\.\/\.\.\/announce\.[0-9a-f]{10}\.js" defer>/)
    // Closed bars are hidden by CSS from the first frame
    expect(text(files, find(files, /^site\.[0-9a-f]{10}\.css$/)!)).toContain(`:root[data-dismissed~="a-${id}"] #hb-a-${id}{display:none}`)
    // mode.js reads what was closed, only on sites that have something to close
    expect(text(files, find(files, /^mode\.[0-9a-f]{10}\.js$/)!)).toContain("localStorage.getItem('hatch-dismissed')")
    expect(MODE_JS).not.toContain('hatch-dismissed')
  })

  it('leaves out what is past its last day, and pages without them carry nothing extra', async () => {
    const { files } = await buildSite(
      await site(),
      { title: 'T', kind: 'blog', folders: ['Blog'], announcement: { text: 'Old news', until: '2026-11-30' }, popup: { title: 'Old', until: '2026-11-29' } },
      { now },
    )
    expect(text(files, 'index.html')).not.toMatch(/announce/)
    expect(text(files, find(files, /^mode\.[0-9a-f]{10}\.js$/)!)).toBe(MODE_JS)
    expect(find(files, /^announce\./)).toBeUndefined()
    expect(text(files, find(files, /^site\.[0-9a-f]{10}\.css$/)!)).not.toContain('.announce')
  })

  it('keeps yesterday’s for readers west of the build, and hides it by the reader’s own date', async () => {
    const { files } = await buildSite(await site(), { title: 'T', kind: 'blog', folders: ['Blog'], announcement: { text: 'Last day', until: '2026-12-01', dismissible: false } }, { now })
    const home = text(files, 'index.html')
    expect(home).toContain('data-until="2026-12-01"')
    // A bar that can't be closed still loads the script that hides it after its day
    expect(home).toMatch(/<script src="announce\.[0-9a-f]{10}\.js" defer>/)
    expect(ANNOUNCE_JS).toContain("querySelectorAll('[data-until]')")
  })

  it('never lets a script through a link, and gives new words a new id', () => {
    expect(readAnnouncement({ text: 'x', link: { label: 'go', url: 'javascript:alert(1)' } }, '2026-01-01')!.link).toBeUndefined()
    expect(readPopup({ title: 'x', button: { label: 'go', url: 'data:text/html,hi' } }, '2026-01-01')!.button).toBeUndefined()
    expect(readAnnouncement({ text: 'A' }, '2026-01-01')!.id).not.toBe(readAnnouncement({ text: 'B' }, '2026-01-01')!.id)
    expect(readAnnouncement({ text: 'A', id: 'launch' }, '2026-01-01')!.id).toBe('launch')
    expect(readAnnouncement({ text: 'A', id: 'Bad Id"' }, '2026-01-01')!.id).toMatch(/^[a-z0-9]+$/)
  })

  it('says what is wrong in plain words', () => {
    expect(checkAnnouncements({ text: 'Hi', link: { label: 'a', url: '/x' } }, { title: 'T', delay: 3 })).toEqual([])
    const p = checkAnnouncements({ link: { label: 'a', url: 'javascript:x' }, colour: 'red', until: 'soon' }, { delay: 99, pages: 'some' })
    expect(p).toContain('announcement.link.url should be a web address, mailto: or a path on the site.')
    expect(p).toContain("announcement.colour isn't a setting (text, link, dismissible, until, id).")
    expect(p).toContain('announcement.until should be a day like 2026-12-31.')
    expect(p).toContain('popup.title should be text of at most 120 characters.')
    expect(p).toContain('popup.delay should be seconds from 0 to 30.')
    expect(p).toContain('popup.pages should be "home" or "all".')
  })

  it('keeps at most 20 closed ids, and only the safe characters', () => {
    expect(ANNOUNCE_JS).toContain('l.slice(-20)')
    expect(DISMISSED_JS).toContain('/^[a-z0-9 -]*$/')
  })
})
