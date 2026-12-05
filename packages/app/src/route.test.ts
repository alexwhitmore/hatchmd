import { followMoves, type MoveRecord } from '@hatch/vault'
import { describe, expect, it } from 'vitest'
import { findHeading } from './route.ts'
import { formatRoute, type Names, parseRoute, type Route, type VaultNames } from './routeAddress.ts'

/** A vault with these files (and the folders they imply) */
function vault(files: string[]): Names {
  const dirs = new Set<string>()
  for (const f of files) for (let i = f.lastIndexOf('/'); i > 0; i = f.lastIndexOf('/', i - 1)) dirs.add(f.slice(0, i))
  const v: VaultNames = {
    has: (p) => files.includes(p),
    hasFolder: (p) => dirs.has(p),
    allFiles: () => [...files].sort(),
    folders: () => [...dirs].sort(),
  }
  return { vault: v, version: 1 }
}

const names = vault([
  'Welcome.md',
  'Reading/Red Rising.md',
  'Projects/Cabin.md',
  'Projects/Cabin board.canvas',
  'Projects/All.base',
  'Files/plan.pdf',
  'Files/README',
  'Clash/a b.md',
  'Clash/a-b.md',
  'To-do list.md',
  'settings/Notes.md',
  'assets/photo.png',
  'My notes/50% done? #1.md',
  'Ünï/日本語.md',
  'Candidates/2026/Ada.md',
  'board:x.md',
  '..md',
  '...md',
  'sessions:y.md',
])

describe('readable addresses', () => {
  it('leave off .md and read spaces as dashes', () => {
    expect(formatRoute({ view: 'file', path: 'Reading/Red Rising.md' }, names)).toBe('/Reading/Red-Rising')
    expect(formatRoute({ view: 'file', path: 'Projects/Cabin.md', heading: 'the-site' }, names)).toBe('/Projects/Cabin#the-site')
    expect(formatRoute({ view: 'file', path: 'To-do list.md' }, names)).toBe('/To-do-list')
  })
  it('keep the extension of other files', () => {
    expect(formatRoute({ view: 'file', path: 'Projects/Cabin board.canvas' }, names)).toBe('/Projects/Cabin-board.canvas')
    expect(formatRoute({ view: 'file', path: 'Projects/All.base' }, names)).toBe('/Projects/All.base')
    expect(formatRoute({ view: 'file', path: 'Files/plan.pdf' }, names)).toBe('/Files/plan.pdf')
  })
  it('fall back to the exact name when the readable one means another file', () => {
    expect(formatRoute({ view: 'file', path: 'Clash/a-b.md' }, names)).toBe('/Clash/a-b')
    expect(formatRoute({ view: 'file', path: 'Clash/a b.md' }, names)).toBe('/Clash/a%20b')
  })
  it("put the app's own words behind /-/", () => {
    expect(formatRoute({ view: 'file', path: 'settings/Notes.md' }, names)).toBe('/-/settings/Notes')
    expect(formatRoute({ view: 'file', path: 'assets/photo.png' }, names)).toBe('/-/assets/photo.png')
  })
  it('encode what a path part must', () => {
    expect(formatRoute({ view: 'file', path: 'My notes/50% done? #1.md' }, names)).toBe('/My-notes/50%25-done%3F-%231')
    expect(formatRoute({ view: 'file', path: 'Ünï/日本語.md' }, names)).toBe('/%C3%9Cn%C3%AF/%E6%97%A5%E6%9C%AC%E8%AA%9E')
  })
  it('write boards, settings, search and home', () => {
    expect(formatRoute({ view: 'file', path: '/board:Candidates/2026' }, names)).toBe('/board/Candidates/2026')
    expect(formatRoute({ view: 'settings', tab: 'plugin:tasks:options' })).toBe('/settings/plugin:tasks:options')
    expect(formatRoute({ view: 'search', q: 'cabin & stove' })).toBe('/search?q=cabin%20%26%20stove')
    expect(formatRoute({ view: 'home' })).toBe('/')
  })
  it('write and read plugin views, with what they show', () => {
    for (const path of ['/view:chat:channel/general', '/view:tasks:board/Projects/Lake cabin', '/view:tasks:board']) {
      const route: Route = { view: 'file', path }
      expect(parseRoute(formatRoute(route, names), names)).toEqual(route)
    }
    expect(formatRoute({ view: 'file', path: '/view:tasks:board/Projects/Lake cabin' }, names)).toBe('/view/tasks/board/Projects/Lake%20cabin')
    // Not a view: home, never a note named "view"
    expect(parseRoute('/view/Bad Plugin/x', names)).toEqual({ view: 'home' })
    expect(parseRoute('/view/chat', names)).toEqual({ view: 'home' })
  })
  it('read back to the same file, for every file', () => {
    for (const path of names.vault.allFiles()) {
      const route: Route = { view: 'file', path }
      expect(parseRoute(formatRoute(route, names), names)).toEqual(route)
    }
  })
  it('find a file typed in any case', () => {
    expect(parseRoute('/reading/red-rising', names)).toEqual({ view: 'file', path: 'Reading/Red Rising.md' })
  })
  it('name the note a missing link would be', () => {
    expect(parseRoute('/Ideas/New-thing', names)).toEqual({ view: 'file', path: 'Ideas/New-thing.md' })
  })
})

describe('notes named like app places', () => {
  it('are still notes, never a board or Sessions', () => {
    for (const path of ['board:x.md', 'sessions:y.md']) {
      const address = formatRoute({ view: 'file', path }, names)
      expect(parseRoute(address, names)).toEqual({ view: 'file', path })
      expect(parseRoute(formatRoute({ view: 'file', path }))).toEqual({ view: 'file', path })
    }
    expect(formatRoute({ view: 'file', path: 'board:x.md' }, names)).toBe('/board:x')
  })
})

describe('the side panel in the address', () => {
  it('is short: outline:outline is outline, and a saved chat is just chat=', () => {
    expect(formatRoute({ view: 'file', path: 'Projects/Cabin.md', panel: 'outline:outline' }, names)).toBe('/Projects/Cabin?panel=outline')
    expect(formatRoute({ view: 'file', path: 'Projects/Cabin.md', panel: 'ai:chat', chat: 'c1x2', heading: 'the-site' }, names)).toBe('/Projects/Cabin?chat=c1x2#the-site')
    expect(formatRoute({ view: 'file', path: 'Projects/Cabin.md', panel: 'ai:chat' }, names)).toBe('/Projects/Cabin?panel=chat')
    expect(formatRoute({ view: 'file', path: '/board:Candidates', panel: 'backlinks:backlinks' }, names)).toBe('/board/Candidates?panel=backlinks')
    expect(formatRoute({ view: 'file', path: 'Projects/Cabin.md', panel: 'site-page:site' }, names)).toBe('/Projects/Cabin?panel=site')
    expect(formatRoute({ view: 'file', path: 'Projects/Cabin.md', panel: 'git-backup:history' }, names)).toBe('/Projects/Cabin?panel=git-history')
    expect(formatRoute({ view: 'file', path: 'Projects/Cabin.md', panel: 'my-plugin:stats' }, names)).toBe('/Projects/Cabin?panel=my-plugin:stats')
  })
  it('reads both forms back, and leaves out anything malformed', () => {
    expect(parseRoute('/Projects/Cabin?chat=c1x2#the-site', names)).toEqual({ view: 'file', path: 'Projects/Cabin.md', heading: 'the-site', panel: 'ai:chat', chat: 'c1x2' })
    expect(parseRoute('/Projects/Cabin?panel=chat', names)).toEqual({ view: 'file', path: 'Projects/Cabin.md', panel: 'ai:chat' })
    expect(parseRoute('/Projects/Cabin?panel=ai:chat', names)).toEqual({ view: 'file', path: 'Projects/Cabin.md', panel: 'ai:chat' })
    expect(parseRoute('/Projects/Cabin?panel=outline', names)).toEqual({ view: 'file', path: 'Projects/Cabin.md', panel: 'outline:outline' })
    expect(parseRoute('/Projects/Cabin?panel=site', names)).toEqual({ view: 'file', path: 'Projects/Cabin.md', panel: 'site-page:site' })
    expect(parseRoute('/Projects/Cabin?panel=site-page:site', names)).toEqual({ view: 'file', path: 'Projects/Cabin.md', panel: 'site-page:site' })
    expect(parseRoute('/Projects/Cabin?panel=git-history', names)).toEqual({ view: 'file', path: 'Projects/Cabin.md', panel: 'git-backup:history' })
    expect(parseRoute('/Projects/Cabin?panel=constructor', names)).toEqual({ view: 'file', path: 'Projects/Cabin.md', panel: 'constructor:constructor' })
    expect(parseRoute('/A?panel=<script>&chat=x/y')).toEqual({ view: 'file', path: 'A.md' })
    expect(formatRoute({ view: 'file', path: 'A.md', chat: 'c1' })).toBe('/A.md')
  })
})

describe('renamed and moved notes', () => {
  const at = (m: number) => `2026-12-02T00:0${m}:00.000Z`
  const log: MoveRecord[] = [
    { at: at(1), from: 'Projects/Lake.md', to: 'Projects/Lake cabin.md' },
    { at: at(2), from: 'Projects/Lake cabin.md', to: 'Projects/Cabin.md' },
    { at: at(3), from: 'Old projects', to: 'Projects' },
    { at: at(4), from: 'Reading/Golden Son.md', to: 'Gone/Golden Son.md' },
    { at: at(5), from: 'Old candidates', to: 'Candidates' },
  ]
  const moved: Names = { ...names, vault: { ...names.vault, moveLog: { follow: (p, exists) => followMoves(log, p, exists) } } }
  it('lead to where the file is now', () => {
    expect(parseRoute('/Projects/Lake', moved)).toEqual({ view: 'file', path: 'Projects/Cabin.md' })
    expect(parseRoute('/projects/lake-cabin?panel=outline#the-site', moved)).toEqual({ view: 'file', path: 'Projects/Cabin.md', heading: 'the-site', panel: 'outline:outline' })
    expect(parseRoute('/Old-projects/Cabin-board.canvas', moved)).toEqual({ view: 'file', path: 'Projects/Cabin board.canvas' })
    expect(parseRoute('/note/Projects/Lake.md', moved)).toEqual({ view: 'file', path: 'Projects/Cabin.md' })
    expect(parseRoute('/board/Old-candidates', moved)).toEqual({ view: 'file', path: '/board:Candidates' })
  })
  it('never win over a real file, and a move to somewhere now empty is still "not here"', () => {
    expect(parseRoute('/Welcome', moved)).toEqual({ view: 'file', path: 'Welcome.md' })
    expect(parseRoute('/Reading/Golden-Son', moved)).toEqual({ view: 'file', path: 'Reading/Golden-Son.md' })
  })
})

describe('old links', () => {
  it('still open what they named', () => {
    expect(parseRoute('/note/Reading/Red%20Rising.md?panel=outline:outline', names)).toEqual({ view: 'file', path: 'Reading/Red Rising.md', panel: 'outline:outline' })
    expect(parseRoute('/note/Projects/Cabin#the-site', names)).toEqual({ view: 'file', path: 'Projects/Cabin.md', heading: 'the-site' })
    expect(parseRoute('/canvas/Projects/Cabin%20board.canvas', names)).toEqual({ view: 'file', path: 'Projects/Cabin board.canvas' })
    expect(parseRoute('/canvas/Plan')).toEqual({ view: 'file', path: 'Plan.canvas' })
    expect(parseRoute('/note/Projects/Cabin.md?panel=ai:chat&chat=c1x2')).toEqual({ view: 'file', path: 'Projects/Cabin.md', panel: 'ai:chat', chat: 'c1x2' })
  })
})

describe('exact addresses (no vault at hand)', () => {
  it('read back everything they write', () => {
    const routes: Route[] = [
      { view: 'home' },
      { view: 'file', path: 'Welcome.md' },
      { view: 'file', path: 'My notes/50% done? #1.md' },
      { view: 'file', path: 'Ünï/日本語.md', heading: 'été-1' },
      { view: 'file', path: 'Boards/Plan.canvas' },
      { view: 'file', path: 'Projects/All.base' },
      { view: 'file', path: '/board:Candidates' },
      { view: 'file', path: 'Files/plan.pdf' },
      { view: 'file', path: 'Files/README' },
      { view: 'file', path: 'settings/x.md' },
      { view: 'file', path: '.../x.md' },
      { view: 'settings', tab: 'plugin:tasks:options' },
      { view: 'search', q: 'cabin & stove #tag' },
    ]
    for (const r of routes) expect(parseRoute(formatRoute(r))).toEqual(r)
  })
  it('treat anything that is not a route as home', () => {
    for (const a of ['', '/', '/index.html', '/nope/', '/note/', '/note/%E0%A4%A', '/assets/x.js', '/sw.js']) expect(parseRoute(a)).toEqual({ view: 'home' })
  })
  it('never leave the vault', () => {
    expect(parseRoute('/../secrets.md')).toEqual({ view: 'home' })
    expect(parseRoute('/a/./b')).toEqual({ view: 'home' })
    expect(parseRoute('/a//b')).toEqual({ view: 'home' })
    expect(parseRoute('/a%2F..%2Fb')).toEqual({ view: 'home' })
    expect(parseRoute('/note/../secrets.md')).toEqual({ view: 'home' })
  })
  it('fall back to the first settings page and an empty search', () => {
    expect(parseRoute('/settings')).toEqual({ view: 'settings', tab: 'appearance' })
    expect(parseRoute('/search')).toEqual({ view: 'search', q: '' })
    expect(parseRoute('/search?q=a+b')).toEqual({ view: 'search', q: 'a b' })
  })
})

describe('findHeading', () => {
  it('matches the ids published sites use, counting repeats', () => {
    const headings = ['The site', 'Costs', 'Costs', 'Été']
    expect(findHeading(headings, 'the-site')).toBe(0)
    expect(findHeading(headings, 'costs')).toBe(1)
    expect(findHeading(headings, 'costs-1')).toBe(2)
    expect(findHeading(headings, 'ete')).toBe(3)
    expect(findHeading(headings, 'nope')).toBe(-1)
  })
})

describe('agent sessions in the address', () => {
  it('writes each tab, and one session with its id in one part', () => {
    expect(formatRoute({ view: 'file', path: '/sessions:board' })).toBe('/sessions/board')
    expect(formatRoute({ view: 'file', path: '/sessions:corrections' })).toBe('/sessions/corrections')
    expect(formatRoute({ view: 'file', path: '/sessions:s/claude:abc/agent-1' })).toBe('/sessions/s/claude:abc%2Fagent-1')
  })
  it('reads them back', () => {
    for (const path of ['/sessions:board', '/sessions:all', '/sessions:corrections', '/sessions:s/claude:abc/agent-1', '/sessions:s/codex:019a#x']) {
      expect(parseRoute(formatRoute({ view: 'file', path }))).toEqual({ view: 'file', path })
    }
  })
  it('treats an unknown tab or a broken id as the board', () => {
    expect(parseRoute('/sessions/nope')).toEqual({ view: 'file', path: '/sessions:board' })
    expect(parseRoute('/sessions')).toEqual({ view: 'file', path: '/sessions:board' })
    expect(parseRoute('/sessions/s/%E0%A4%A')).toEqual({ view: 'file', path: '/sessions:board' })
  })
})
