import { createApi } from '@hatch/api'
import { writeZip } from '@hatch/import'
import type { BuiltSite } from '@hatch/publish'
import { setProps, str } from '@hatch/team-model'
import { isHiddenPath, type Vault } from '@hatch/vault'
import { WIKI_NOTE, type Wiki } from '@hatch/wiki-model'
import type { WikiCloud } from './cloud.ts'

/** Where the wiki's public pages are on the web, as Wiki.md says, so everyone on the wiki sees the same link */
export interface Hosted {
  url: string
  id: string
  /** The account that put it there: only it can update the site */
  by: string
}

/** A change this soon after the last settles before the site is rebuilt */
const SETTLE = 3000
/** A failed update is tried again after this long */
const RETRY = 60_000

/**
 * Which wiki each site was made for, on this browser: `wiki:site:<account>:<site>`
 * holds the wiki's synced vault (or, unsynced, where it is on this device). Wiki.md can be edited by
 * anyone on the wiki, so its siteId alone never decides where this account deploys.
 */
const bindingKey = (user: string, site: string) => `wiki:site:${user}:${site}`

/**
 * The wiki's public pages, hosted on the Hatch server it signs in to. The
 * first page put on the web makes the site; after that, the account that made
 * it updates it as public pages change. Drafts and archived pages never go.
 */
export class WikiSite {
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<unknown> = Promise.resolve()
  /** What was deployed from this device last, so an unchanged site isn't sent again */
  private sent: string | null = null
  /** The account checked once since it signed in, for edits made while away */
  private checked: string | null = null
  private urls = new Map<string, string>()
  private listeners = new Set<() => void>()

  constructor(
    private wiki: Wiki,
    private cloud: WikiCloud,
  ) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  hosted(): Hosted | null {
    const fm = this.wiki.vault.get(WIKI_NOTE)?.frontmatter ?? {}
    const url = str(fm.site)
    const id = str(fm.siteId)
    const by = str(fm.siteBy)
    return url && id && by ? { url, id, by } : null
  }

  /**
   * Whether this device can put the site on the web or update it: signed in,
   * and either there's no site yet and you can change Wiki.md, or the site was
   * made for this wiki from this browser under your account
   */
  canPublish(): boolean {
    const user = this.cloud.snapshot().user
    if (!this.cloud.account || !user) return false
    const h = this.hosted()
    return h ? h.by === user.id && this.bound(user.id, h.id) : this.cloud.canWrite(WIKI_NOTE)
  }

  /** What this wiki is to the site binding: its synced vault, or where it is on this device (never its name: a copy keeps that) */
  private wikiId(): string {
    return this.cloud.snapshot().sync.remote?.id ?? this.localId()
  }
  private localId = () => `local:${this.cloud.key}`
  private bound(user: string, site: string): boolean {
    try {
      const kept = localStorage.getItem(bindingKey(user, site))
      // Put on the web before the wiki synced: still this wiki, on this device
      return kept === this.wikiId() || kept === this.localId()
    } catch {
      return false
    }
  }
  private bind(user: string, site: string) {
    try {
      localStorage.setItem(bindingKey(user, site), this.wikiId())
    } catch {}
  }

  /** The site's files: the wiki's public pages, nothing else */
  build(): Promise<BuiltSite> {
    return buildPublic(this.wiki, this.hosted()?.url)
  }

  /** A page's address on the site, once the site is there and the page is on it */
  async pageUrl(path: string): Promise<string | null> {
    const h = this.hosted()
    if (!h) return null
    if (!this.urls.has(path)) this.remember(await this.build())
    const rel = this.urls.get(path)
    return rel === undefined ? null : new URL(rel, h.url).href
  }

  /** Build and send the site now: made the first time. Answers its address */
  publish(): Promise<string> {
    const run = this.running.then(() => this.send(true))
    this.running = run.catch(() => {})
    return run
  }

  /** Update the site soon, after a change to what's public. Only for the account that made it */
  soon() {
    if (!this.hosted() || !this.canPublish()) return
    if (this.timer) clearTimeout(this.timer)
    this.later(SETTLE)
  }
  /** Send after `ms`; a failure (offline, the server busy) tries again a minute later */
  private later(ms: number) {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      this.running = this.running
        .then(() => this.send(false))
        .catch(() => {
          if (!this.timer && this.hosted() && this.canPublish()) this.later(RETRY)
        })
    }, ms)
  }

  /**
   * Keep the site current from this device: a change to a public page (or one
   * that was public), and once at the start for edits made while away
   */
  watch(): () => void {
    const off = this.wiki.vault.on((e) => {
      const paths = e.type === 'renamed' ? [e.from, e.to] : e.type === 'moved' ? e.moves.flat() : e.type === 'reindexed' ? [...e.changed, ...e.removed] : 'path' in e ? [e.path] : []
      // A public page, one that was, Wiki.md, or a file a page may show (an image): the site may differ
      const matters = (p: string) => p === WIKI_NOTE || this.urls.has(p) || this.wiki.page(p)?.public || (!p.endsWith('.md') && !isHiddenPath(p))
      if (paths.some(matters)) this.soon()
    })
    const check = () => {
      const user = this.cloud.snapshot().user?.id ?? null
      if (user === this.checked) return
      this.checked = user
      if (user) this.soon()
    }
    const offCloud = this.cloud.subscribe(check)
    check()
    return () => {
      off()
      offCloud()
      if (this.timer) clearTimeout(this.timer)
    }
  }

  private remember(site: BuiltSite) {
    this.urls = new Map(site.pages.map((p) => [p.path, p.url]))
  }

  private async send(make: boolean): Promise<string> {
    const { account } = this.cloud
    const user = this.cloud.snapshot().user
    if (!account || !user) throw new Error('Sign in to put the wiki on the web')
    const api = createApi(account.request)
    const deploy = async (h: Hosted) => {
      const built = await buildPublic(this.wiki, h.url)
      this.remember(built)
      const sum = await digest(built.files)
      if (sum !== this.sent) {
        await api.deploy({ params: { id: h.id }, bytes: writeZip(Object.fromEntries(built.files)) as Uint8Array<ArrayBuffer> })
        this.sent = sum
      }
    }
    let h = this.hosted()
    if (h) {
      if (h.by !== user.id) throw new Error('Only the person who put this wiki on the web can update its site')
      if (!this.bound(user.id, h.id)) throw new Error('This wiki’s site is updated from the browser that put it on the web')
      await deploy(h)
      this.bind(user.id, h.id)
    } else {
      if (!make) return ''
      if (!this.cloud.canWrite(WIKI_NOTE)) throw new Error('Putting the wiki on the web needs edit access to the whole wiki')
      const site = await makeSite(api, this.wiki.info().name)
      h = { url: site.url, id: site.id, by: user.id }
      // The link goes in Wiki.md only once the site has its pages; a site that never got them is taken away again
      try {
        await deploy(h)
        this.bind(user.id, h.id)
        await this.store(h)
      } catch (e) {
        await api.deleteSite({ params: { id: h.id } }).catch(() => {})
        this.sent = null
        throw e
      }
    }
    this.listeners.forEach((fn) => fn())
    return h.url
  }

  private async store(h: Hosted) {
    const props = { site: h.url, siteId: h.id, siteBy: h.by }
    if (this.wiki.vault.has(WIKI_NOTE)) await this.wiki.setProps(WIKI_NOTE, props)
    else await this.wiki.vault.write(WIKI_NOTE, setProps('', props))
  }
}

/** The wiki's public pages as a site: a view of the vault without drafts, archived pages, templates or the trash */
async function buildPublic(wiki: Wiki, url?: string): Promise<BuiltSite> {
  const { buildSite } = await import('@hatch/publish')
  const shown = new Set(wiki.publicPages().map((p) => p.path))
  const vault = Object.create(wiki.vault, {
    allNotes: { value: () => wiki.vault.allNotes().filter((n) => shown.has(n.path) && !isHiddenPath(n.path)) },
  }) as Vault
  return buildSite(vault, { title: wiki.info().name, kind: 'docs', folders: [], ...(url ? { url } : {}) })
}

/** A new site on the server, at an address from the wiki's name (another one if that's taken) */
async function makeSite(api: ReturnType<typeof createApi>, name: string) {
  const base =
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 30) || 'wiki'
  const padded = base.length < 3 ? `${base}-wiki` : base
  for (let i = 0; ; i++) {
    const slug = i ? `${padded}-${Math.random().toString(36).slice(2, 6)}` : padded
    try {
      return (await api.createSite({ body: { slug, title: name } })).site
    } catch (e) {
      if (i < 3 && e instanceof Error && /taken/i.test(e.message)) continue
      throw e
    }
  }
}

/** The files' fingerprint, by name and contents (a zip's dates would differ every time): each file hashed alone, so the site is never copied whole */
async function digest(files: Map<string, Uint8Array>): Promise<string> {
  const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('')
  const lines: string[] = []
  for (const k of [...files.keys()].sort()) lines.push(`${k}\0${hex(await crypto.subtle.digest('SHA-256', files.get(k)! as Uint8Array<ArrayBuffer>))}`)
  return hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(lines.join('\n'))))
}
