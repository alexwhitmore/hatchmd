import { revealPos } from '@hatch/editor'
import { headingIds } from '@hatch/toc'
import { type AddressAdapter, defaultAddress, formatQuery, joinAddress, splitAddress } from '@hatch/url-state'
import type { Vault } from '@hatch/vault'
import { CHAT_PANEL } from './ai/handle.ts'
import { BOARD, formatRoute, type Names, parseRoute, type Route, routeQuery, STICKY } from './routeAddress.ts'
import type { Store } from './store.ts'

/** Headings get the same ids as on published sites: the text as a slug, with -1, -2 for repeats */
export function findHeading(headings: string[], id: string): number {
  const next = headingIds()
  return headings.findIndex((h) => next(h) === id)
}

interface Stamp {
  /** Position in this session's history */
  i: number
  /** Which vault session the entry belongs to */
  v: string
}
const readStamp = (state: unknown): Stamp | null => {
  const s = (state as { hatch?: Partial<Stamp> } | null)?.hatch
  return s && typeof s.i === 'number' && typeof s.v === 'string' ? { i: s.i, v: s.v } : null
}
const SAVED = 'hatch:nav'

/** One history entry: the route (as its exact address), and any other state a feature keeps in the query */
interface Entry {
  key: string
  extra: string
}
const keyOf = (route: Route) => formatRoute(route)
const fileOf = (key: string) => {
  const r = parseRoute(key)
  return r.view === 'file' ? r.path : null
}
const HOME = keyOf({ view: 'home' })

/** The query keys that aren't the route's own and aren't sticky flags: a feature's state */
function extraOf(query: string): string {
  const pairs: [string, string][] = []
  for (const [k, v] of new URLSearchParams(query)) if (!(k in routeQuery.schema) && !STICKY.has(k)) pairs.push([k, v])
  return formatQuery(pairs)
}
function stickyOf(query: string): string {
  const pairs: [string, string][] = []
  for (const [k, v] of new URLSearchParams(query)) if (STICKY.has(k)) pairs.push([k, v])
  return formatQuery(pairs)
}
const decodeFragment = (f: string) => {
  try {
    return decodeURIComponent(f)
  } catch {
    return f
  }
}
const joinQuery = (...parts: string[]) => parts.filter(Boolean).join('&')

/**
 * Keeps the address and the history in step with the store.
 *
 * The browser's history is the app's history: opening a note adds an entry,
 * and Back and Forward (the browser's, the app's buttons, a mouse's side
 * buttons) walk through it. The router keeps a copy of the entries so it knows
 * where it is, can tell whether there's anywhere to go, and can fix an entry
 * after a rename. The copy is saved for the tab, so a reload keeps it.
 *
 * Where the address lives is the shell's choice (`Platform.address`): the
 * path on the web, the hash on desktop and mobile, memory in tests. Features
 * keep their own state in the query through `store.url` (see
 * `@hatch/url-state`), and their history entries go through here too.
 */
export class Router {
  private entries: Entry[] = []
  private index = 0
  private epoch = ''
  /** The open vault, or null before the first one loads */
  private key: string | null = null
  /** The vault being opened, before it's in the store */
  private opening: Vault | null = null
  private mode: 'push' | 'replace' = 'replace'
  private nextHeading: string | undefined
  private applying = false
  private real: AddressAdapter | null = null
  private readonly heard = new Set<() => void>()

  constructor(private readonly store: Store) {
    if (typeof addEventListener !== 'function') return
    // The desktop app has no browser to act on a mouse's back and forward buttons
    addEventListener('mouseup', (e) => {
      if ((e.button !== 3 && e.button !== 4) || this.store.platform.kind !== 'desktop') return
      e.preventDefault()
      this.go(e.button === 3 ? -1 : 1)
    })
  }

  /** The shell's address, picked the first time it's needed (the store makes the router before it has a platform) */
  private get adapter(): AddressAdapter {
    if (!this.real) {
      const p = this.store.platform
      this.real = p.address ?? defaultAddress(p.kind === 'web' ? 'path' : 'hash')
      this.real.listen(this.onPop)
    }
    return this.real
  }

  /** The open vault's names, so addresses read and write readably */
  private names(): Names | null {
    const vault = this.store.state.vault ?? this.opening
    return vault ? { vault, version: this.store.state.vault ? this.store.state.tree : this.opening } : null
  }

  /**
   * The address as `@hatch/url-state` sees it. A feature's writes go through
   * the router, so a push is a real entry that Back and Forward know about.
   */
  readonly address: AddressAdapter = this.featureAddress()

  private featureAddress(): AddressAdapter {
    const real = () => this.adapter
    return {
      get kind() {
        return real().kind
      },
      read: () => real().read(),
      state: () => real().state(),
      write: (address, mode) => this.featureWrite(address, mode),
      go: (delta) => this.go(delta < 0 ? -1 : 1),
      listen: (fn) => {
        this.heard.add(fn)
        return () => this.heard.delete(fn)
      },
      href: (address) => real().href(address),
      open: (address) => real().open(address),
    }
  }

  /**
   * Read where the vault's renamed notes went, so an old link or bookmark
   * still opens them, and read it again when sync or another app changes
   * the disk: a link waiting on "not here" may find its note then.
   */
  async prepare(vault: Vault) {
    await vault.moveLog.load()
    vault.on((e) => {
      if (e.type !== 'reindexed') return
      void vault.moveLog.load().then(() => {
        const found = this.store.state.vault === vault && this.store.state.notFound ? this.found() : null
        if (found) this.store.open(found, { push: false })
      })
    })
  }

  /**
   * A vault is about to open. Returns what the address asks for, the first
   * time, so a reload or a shared link lands on the same note.
   */
  begin(key: string, vault?: Vault): Route | null {
    const first = this.key === null
    if (this.key === key) return null
    this.key = key
    this.opening = vault ?? null
    this.entries = []
    this.index = 0
    this.epoch = Math.random().toString(36).slice(2, 10)
    if (!first) return null
    const a = this.adapter
    // A reload: pick the tab's history back up
    const stamp = readStamp(a.state())
    if (stamp && typeof sessionStorage !== 'undefined') {
      try {
        const saved = JSON.parse(sessionStorage.getItem(SAVED) ?? 'null') as { key: string; v: string; entries: Entry[] } | null
        if (saved && saved.key === key && saved.v === stamp.v && Array.isArray(saved.entries) && stamp.i >= 0 && stamp.i < saved.entries.length) {
          this.entries = saved.entries.map((e) => ({ key: String(e?.key ?? HOME), extra: String(e?.extra ?? '') }))
          this.index = stamp.i
          this.epoch = saved.v
        }
      } catch {}
    }
    let address = a.read()
    const parts = splitAddress(address)
    // An old link kept the whole address in the hash: /#/note/Reading/Red%20Rising.md
    const old = (parts.path === '/' || parts.path === '/index.html') && parts.fragment.startsWith('/')
    if (old) {
      const inner = splitAddress(parts.fragment)
      address = joinAddress({ ...inner, query: joinQuery(inner.query, parts.query) })
    }
    const route = parseRoute(address, this.names())
    if (this.entries.length) this.entries[this.index] = { key: keyOf(route), extra: extraOf(splitAddress(address).query) }
    // A reload of a note that was renamed or moved since (on another device, say): the address says where it is now
    const moved = !old && this.entries.length && route.view === 'file' && vault?.has(route.path) && splitAddress(formatRoute(route, this.names())).path !== parts.path
    if (moved) this.write('replace')
    // Swap the old link for the new address now, so it never shows again
    if (old) {
      if (!this.entries.length) this.entries = [{ key: keyOf(route), extra: extraOf(splitAddress(address).query) }]
      this.write('replace', address)
    }
    this.written = a.read()
    this.waiting = false
    return route.view === 'home' ? null : route
  }

  /** The next change of note adds a history entry (or replaces this one) */
  next(mode: 'push' | 'replace', heading?: string) {
    this.mode = mode
    this.nextHeading = heading
  }

  /** The store changed: make the address say what's open. Called by the store before it tells anyone else. */
  sync() {
    // Back is on its way after settings closed: what opens meanwhile is handled when it lands
    if (this.closing) return
    const s = this.store.state
    const mode = this.mode
    const heading = this.nextHeading
    this.mode = 'replace'
    this.nextHeading = undefined
    if (!s.ready || this.key === null || this.applying) return
    this.opening = null
    const cur = this.entries[this.index]
    let want: string
    if (s.settingsOpen) want = keyOf({ view: 'settings', tab: s.settingsTab })
    // A note that isn't here keeps the address it was asked for
    else if (s.notFound) want = cur?.key ?? keyOf({ view: 'file', path: s.notFound })
    else if (s.activePath) {
      // The same note stays on the heading it was opened at
      const was = cur ? parseRoute(cur.key) : null
      const kept = !heading && was?.view === 'file' && was.path === s.activePath ? was.heading : undefined
      want = keyOf({ view: 'file', path: s.activePath, heading: heading ?? kept, ...this.side() })
    } else want = HOME
    if (cur === undefined) {
      this.entries[this.index] = { key: want, extra: extraOf(splitAddress(this.adapter.read()).query) }
      this.write('replace')
    } else if (want !== cur.key) {
      const wasSettings = parseRoute(cur.key).view === 'settings'
      // Closing settings that were opened over a note: go back to that note's entry,
      // so the browser's Back and the close button land in the same place
      if (!s.settingsOpen && wasSettings && this.index > 0 && this.entries[this.index - 1]?.key === want) {
        this.closing = true
        this.adapter.go(-1)
        return
      }
      // Settings opened over a note get an entry, so Back closes them and stays on the note.
      // The empty start and the side panel never get an entry of their own.
      const overNote = s.settingsOpen && !wasSettings && fileOf(cur.key) !== null
      const push = overNote || (mode === 'push' && fileOf(cur.key) !== null && fileOf(want) !== null && fileOf(cur.key) !== fileOf(want))
      if (push) {
        // A new page starts without the last page's feature state
        this.entries = [...this.entries.slice(0, this.index + 1), { key: want, extra: '' }]
        this.index++
      } else this.entries[this.index] = { key: want, extra: cur.extra }
      this.write(push ? 'push' : 'replace')
    }
    this.publish(false)
    if (heading && s.activePath) this.scrollTo(s.activePath, heading)
    // A link came in from outside while the vault was loading
    if (this.waiting) {
      this.waiting = false
      queueMicrotask(this.onPop)
    }
    // The page changed under a feature's query state: it hears it, and drops writes meant for the old page
    const now = this.entries[this.index]
    if (cur && now && fileOf(cur.key) !== fileOf(now.key)) this.tell()
  }

  /** The side panel as the address says it: which one is open, and which saved chat */
  private side(): { panel?: string; chat?: string } {
    const panel = this.store.state.panel
    if (!panel) return {}
    const chat = panel === CHAT_PANEL ? this.store.ai.addressed() : null
    return chat ? { panel, chat } : { panel }
  }

  /** The open note is now showing this heading. Never adds a history entry. */
  heading(id: string | null, scroll = true) {
    const cur = this.entries[this.index]
    const path = cur ? fileOf(cur.key) : null
    if (!cur || !path || path.startsWith(BOARD)) return
    const want = keyOf({ view: 'file', path, heading: id ?? undefined, ...this.side() })
    if (want !== cur.key) {
      this.entries[this.index] = { ...cur, key: want }
      this.write('replace')
    }
    if (id && scroll) this.scrollTo(path, id)
  }

  /** A file was renamed: its history entries follow it */
  renamed(from: string, to: string) {
    this.moved((path) => (path === from ? to : null))
  }

  /**
   * Files moved (a folder was renamed or moved): their history entries follow
   * them. `where` gives a path's new place, or null when it stayed. It is
   * asked about boards too (`/board:Folder`).
   */
  moved(where: (path: string) => string | null) {
    let changed = false
    const before = this.entries[this.index]?.key
    this.entries = this.entries.map((e) => {
      const r = parseRoute(e.key)
      const to = r.view === 'file' ? where(r.path) : null
      if (r.view !== 'file' || to === null || to === r.path) return e
      changed = true
      return { ...e, key: keyOf({ ...r, path: to }) }
    })
    if (changed && this.entries[this.index]?.key !== before) this.write('replace')
    else if (changed) this.save()
  }

  /** The note a link asked for may have turned up under a readable name: the path it now leads to, or null */
  found(): string | null {
    const cur = this.entries[this.index]
    if (!cur) return null
    const r = parseRoute(this.adapter.read(), this.names())
    return r.view === 'file' && r.path !== fileOf(cur.key) && this.store.has(r.path) ? r.path : null
  }

  /** Back (-1) or forward (1) */
  go(delta: -1 | 1) {
    const j = this.index + delta
    if (j < 0 || j >= this.entries.length) return
    this.adapter.go(delta)
  }

  /**
   * The link to share for what's open: readable, with the page's own state,
   * without test flags. On the web it's the page's address. Desktop and phone
   * keep the address inside the app, so theirs is `hatch://open/...`, which
   * opens the same place in the installed app (or the shell's own web link).
   */
  url(): string {
    const e = this.entries[this.index] ?? { key: HOME, extra: '' }
    const parts = splitAddress(formatRoute(parseRoute(e.key), this.names()))
    const address = joinAddress({ ...parts, query: joinQuery(parts.query, e.extra) })
    const share = this.store.platform.shareLink
    if (share) return share(address)
    return this.adapter.kind === 'hash' ? `hatch://open${address}` : this.adapter.href(address)
  }

  // -- internals ------------------------------------------------------------------

  private onPop = () => {
    // Before the vault is open, `begin` reads the address
    if (this.key === null) return
    // The vault is still loading: the address read at the start is stale, so take this one once it's open
    if (!this.store.state.ready) {
      this.waiting = true
      return
    }
    const stamp = readStamp(this.adapter.state())
    // The Back that closing settings asked for: step onto the note's entry, then
    // follow what's open now (another note or a board may have opened in between)
    if (this.closing) {
      this.closing = false
      if (stamp && stamp.v === this.epoch && stamp.i >= 0 && stamp.i < this.entries.length) {
        this.index = stamp.i
        this.save()
        this.sync()
        return
      }
    }
    if (stamp && stamp.v === this.epoch && stamp.i >= 0 && stamp.i < this.entries.length) return this.land(stamp.i)
    // Hash mode: a plain #anchor (the skip link) isn't an address. Put ours back
    if (this.adapter.kind === 'hash' && typeof location !== 'undefined' && !location.hash.startsWith('#/')) {
      this.write('replace')
      return
    }
    const address = this.adapter.read()
    const parts = splitAddress(address)
    const cur = this.entries[this.index]
    // Only the fragment changed, on the same page
    const was = splitAddress(this.written)
    if (!stamp && cur && parts.fragment && was.path === parts.path && was.query === parts.query) {
      // A plain #anchor, like the skip link, is not a page: put the address back
      if (typeof document !== 'undefined' && document.getElementById(parts.fragment)) this.write('replace')
      // A heading in the open note, typed or linked
      else this.heading(decodeFragment(parts.fragment))
      return
    }
    // A link, a typed address, a deep link, or an entry left from another vault
    const route = parseRoute(address, this.names())
    const entry = { key: keyOf(route), extra: extraOf(parts.query) }
    if (stamp) {
      this.entries = [entry]
      this.index = 0
    } else {
      this.entries = [...this.entries.slice(0, this.index + 1), entry]
      this.index++
    }
    this.write('replace')
    this.apply(route)
    this.publish(true)
    this.tell()
  }

  /** An entry for a note renamed or moved since (on another device, or before a reload), pointed at where it is now */
  private follow(k: number): Entry {
    const e = this.entries[k]!
    const r = parseRoute(e.key)
    if (r.view !== 'file' || this.store.has(r.path)) return e
    const now = parseRoute(e.key, this.names())
    if (now.view !== 'file' || now.path === r.path || !this.store.has(now.path)) return e
    return (this.entries[k] = { ...e, key: keyOf({ ...r, path: now.path }) })
  }

  private usable(k: number, left: Entry | undefined) {
    const e = this.follow(k)
    if (left && e.key === left.key && e.extra === left.extra) return false
    const path = fileOf(e.key)
    return path === null || this.store.has(path)
  }

  /** Arrive at entry `j`, stepping over notes that are gone and repeats of where we were */
  private land(j: number) {
    const dir = Math.sign(j - this.index)
    const left = this.entries[this.index]
    if (dir !== 0 && !this.usable(j, left)) {
      let k = j + dir
      while (k >= 0 && k < this.entries.length && !this.usable(k, left)) k += dir
      if (k >= 0 && k < this.entries.length) {
        this.index = j
        this.adapter.go(k - j)
        return
      }
    }
    this.index = j
    const want = this.follow(j)
    // The entry was fixed after a rename, or a name it used now means another file
    if (this.adapter.read() !== this.addressFor(want)) this.write('replace')
    else this.save()
    this.apply(parseRoute(want.key))
    this.publish(true)
    this.tell()
  }

  /** Show a route without touching history */
  private apply(route: Route) {
    const store = this.store
    this.applying = true
    try {
      if (route.view === 'file') {
        store.show(route.path)
        store.showPanel(route.panel ?? null, route.chat)
      } else if (route.view === 'settings') store.openSettings(route.tab)
      else if (route.view === 'search') {
        if (store.state.settingsOpen) store.closeSettings()
        store.openPalette(route.q)
      } else if (store.state.settingsOpen) store.closeSettings()
    } finally {
      this.applying = false
    }
    // Search has no entry of its own: the address goes back to the note under it
    this.sync()
    if (route.view === 'file' && route.heading && store.state.activePath === route.path) this.scrollTo(route.path, route.heading)
  }

  /** A feature changed its state in the query (through `store.url`) */
  private featureWrite(address: string, mode: 'push' | 'replace') {
    const cur = this.entries[this.index]
    const extra = extraOf(splitAddress(address).query)
    if (!cur || this.key === null) {
      // Before the first vault: nothing to keep in step yet
      this.adapter.write(address, mode, this.adapter.state())
      return
    }
    if (mode === 'push') {
      this.entries = [...this.entries.slice(0, this.index + 1), { key: cur.key, extra }]
      this.index++
    } else this.entries[this.index] = { ...cur, extra }
    this.write(mode)
    this.publish(true)
  }

  /** The real address for an entry: readable, its feature state, and the page's sticky flags */
  private addressFor(e: Entry, from = this.adapter.read()): string {
    const parts = splitAddress(formatRoute(parseRoute(e.key), this.names()))
    return joinAddress({ ...parts, query: joinQuery(parts.query, e.extra, stickyOf(splitAddress(from).query)) })
  }

  /** The last address written, to tell a plain #anchor from a new page */
  private written = HOME
  /** An outside address arrived before the vault was open */
  private waiting = false
  /** Set while the Back that follows closing settings is on its way */
  private closing = false

  private write(kind: 'push' | 'replace', from?: string) {
    this.save()
    const e = this.entries[this.index] ?? { key: HOME, extra: '' }
    const address = this.addressFor(e, from)
    this.written = address
    this.adapter.write(address, kind, { hatch: { i: this.index, v: this.epoch } satisfies Stamp })
  }

  private save() {
    if (typeof sessionStorage === 'undefined') return
    try {
      sessionStorage.setItem(SAVED, JSON.stringify({ key: this.key, v: this.epoch, entries: this.entries }))
    } catch {}
  }

  /** Features hear that the address moved under them */
  private tell() {
    for (const fn of [...this.heard]) fn()
  }

  /** Tell the top bar whether Back and Forward have anywhere to go */
  private publish(notify: boolean) {
    const s = this.store.state
    const back = this.index
    const forward = this.entries.length - this.index - 1
    if (s.back.length === back && s.forward.length === forward) return
    const patch = { back: this.entries.slice(0, this.index).map((e) => e.key), forward: this.entries.slice(this.index + 1).map((e) => e.key) }
    if (notify) this.store.set(patch)
    else this.store.state = { ...s, ...patch }
  }

  private scrolling = 0
  /** Bring a heading into view once its note is in the editor */
  private scrollTo(path: string, id: string) {
    if (typeof document === 'undefined') return
    const run = ++this.scrolling
    let tries = 0
    const attempt = () => {
      if (run !== this.scrolling || this.store.state.activePath !== path) return
      const view = this.store.holds(path) ? this.store.editor?.view : null
      if (view) {
        const found: { text: string; pos: number }[] = []
        view.state.doc.forEach((node, pos) => {
          if (node.type.name === 'heading') found.push({ text: node.textContent, pos })
        })
        const hit =
          found[
            findHeading(
              found.map((f) => f.text),
              id,
            )
          ]
        if (hit) {
          // A heading in a folded section shows first
          revealPos(view, hit.pos)
          // After the note's own scroll to the top
          requestAnimationFrame(() => (view.nodeDOM(hit.pos) as HTMLElement | null)?.scrollIntoView({ block: 'start' }))
          return
        }
      }
      if (++tries < 40) setTimeout(attempt, 50)
    }
    attempt()
  }
}
