import type { VersionHistory } from '@hatch/app/ui'
import type { Slugs } from '@hatch/vault'
import type { Wiki } from '@hatch/wiki-model'
import type { WikiCloud } from '../cloud.ts'
import type { WikiSite } from '../site.ts'
import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'

/** Where the app is. Kept in the address, so reload, back and shared links work */
export type Route =
  | { kind: 'home' }
  | { kind: 'collection'; folder: string }
  /** `thread`: a comment thread to open beside it */
  | { kind: 'page'; path: string; thread?: string }
  | { kind: 'search'; q: string; collection?: string; archived?: boolean }
  | { kind: 'drafts' }
  | { kind: 'templates' }
  | { kind: 'archive' }
  | { kind: 'trash' }
  /** Signing in, syncing, and who the wiki is shared with */
  | { kind: 'team' }
  /** Mentions, replies, and comments on and changes to what you follow */
  | { kind: 'inbox' }

/**
 * Addresses read like the wiki: /c/Engineering, /doc/Engineering/Architecture/Sync,
 * /search?q=laptop. Each part is encoded on its own, so a slash in a path stays a slash
 */
const encPath = (p: string) => p.split('/').map(encodeURIComponent).join('/')
let slugs: Slugs | null = null
/** Clean addresses (/doc/engineering/release-process): set once the vault is open, before the first draw */
export function setSlugs(s: Slugs) {
  slugs = s
}
const at = (path: string) => encPath(slugs ? slugs.href(path) : path.replace(/\.md$/i, ''))
const find = (path: string) => (slugs ? slugs.find(path) : path)

export function routeHref(r: Route): string {
  switch (r.kind) {
    case 'home':
      return '/'
    case 'collection':
      return `/c/${at(r.folder)}`
    case 'page':
      return `/doc/${at(r.path)}${r.thread ? `?thread=${encodeURIComponent(r.thread)}` : ''}`
    case 'search': {
      const q = new URLSearchParams()
      if (r.q) q.set('q', r.q)
      if (r.collection) q.set('in', r.collection)
      if (r.archived) q.set('archived', '1')
      const s = q.toString()
      return `/search${s ? `?${s}` : ''}`
    }
    default:
      return `/${r.kind}`
  }
}

function parseRoute(pathname: string, search = ''): Route {
  const parts = (() => {
    try {
      return pathname.split('/').filter(Boolean).map(decodeURIComponent)
    } catch {
      return []
    }
  })()
  const [kind, ...rest] = parts
  const q = new URLSearchParams(search)
  if (kind === 'c' && rest[0]) return { kind: 'collection', folder: find(rest[0]) }
  if (kind === 'doc' && rest.length) return { kind: 'page', path: `${find(rest.join('/'))}.md`, thread: q.get('thread') ?? undefined }
  if (kind === 'search') return { kind: 'search', q: q.get('q') ?? '', collection: q.get('in') ?? undefined, archived: q.get('archived') === '1' }
  if (kind === 'drafts' || kind === 'templates' || kind === 'archive' || kind === 'trash' || kind === 'team' || kind === 'inbox') return { kind }
  return { kind: 'home' }
}

const ROUTE = 'wiki:route'
const where = () => location.pathname + location.search

export function useRoute(): Route {
  // Read again when notes come or move too: an address may name one the index hadn't caught up with yet
  useSyncExternalStore(
    (fn) => slugs?.subscribe(fn) ?? (() => {}),
    () => slugs?.version() ?? 0,
  )
  const at = useSyncExternalStore((fn) => {
    addEventListener('popstate', fn)
    addEventListener(ROUTE, fn)
    return () => {
      removeEventListener('popstate', fn)
      removeEventListener(ROUTE, fn)
    }
  }, where)
  const q = at.indexOf('?')
  const r = q < 0 ? parseRoute(at) : parseRoute(at.slice(0, q), at.slice(q))
  // An old address (real names, or a name since changed) shows as the page's clean one
  const clean = r.kind === 'page' || r.kind === 'collection' ? routeHref(r) : at
  useEffect(() => {
    if (clean !== at && location.pathname + location.search === at) history.replaceState(history.state, '', clean)
  }, [clean, at])
  return r
}

/** Where the app is now, as the address shows it: changes on every move */
export function useWhere(): string {
  useRoute()
  return where()
}

export function go(r: Route, replace = false) {
  navigate(routeHref(r), replace)
}

function navigate(href: string, replace = false) {
  if (href === where()) return
  if (replace) history.replaceState(null, '', href)
  else history.pushState(null, '', href)
  dispatchEvent(new Event(ROUTE))
}

/**
 * Links in the app move without a reload. A click with a modifier, or a
 * middle click, still opens a new tab. Links inside the editor, where a click
 * places the caret, and links to a spot on this page are left alone
 */
export function installLinks(): () => void {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = (e.target as Element | null)?.closest?.('a[href]')
    if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.closest('[contenteditable="true"]')) return
    const url = new URL(a.href)
    if (url.origin !== location.origin) return
    if (url.hash && url.pathname + url.search === location.pathname + location.search) return
    e.preventDefault()
    navigate(url.pathname + url.search)
  }
  addEventListener('click', onClick)
  return () => removeEventListener('click', onClick)
}

export interface Session {
  wiki: Wiki
  /** Older versions of each page, kept on this device */
  history: VersionHistory
  /** The person using this device, by the name the wiki knows them by */
  me: string
  setMe(name: string): void
  /** The folder's name while the wiki is a real folder that agents can also write to */
  folder: string | null
  /** Ask for a line of text in Hatch's own dialog. Null when the person cancels */
  ask(title: string, label: string, o?: { initial?: string; action?: string }): Promise<string | null>
  /** Pick where a page goes (Move, Use template): a collection's folder or a page's path */
  pickPlace(title: string, o?: { not?: string; action?: string }): Promise<string | null>
  /** Say that something didn't work, at the top of the page, until you go elsewhere */
  fail(error: unknown, what: string): void
  /** The account, sync and team. Without a server it offers nothing and allows everything */
  cloud: WikiCloud
  /** The public pages on the web, hosted on the server it signs in to */
  site: WikiSite
}

/** The account and sync state, kept current */
export function useCloud() {
  const { cloud } = useSession()
  return useSyncExternalStore(cloud.subscribe, cloud.snapshot)
}

/**
 * Whether you may change a path: always on this device alone, and as the
 * vault's roles and folder rules say once it's shared (the server decides;
 * this shows the right controls)
 */
export function useCanEdit(path: string): boolean {
  const { cloud } = useSession()
  // Read again whenever sync, your role or the rules change
  useCloud()
  return cloud.canWrite(path)
}

export const SessionContext = createContext<Session | null>(null)
export const useSession = () => useContext(SessionContext)!

/** Re-render whenever the vault changes, by anyone: this app, sync, or an agent writing files */
export { useVaultVersion } from '@hatch/react'

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** "Just now", "5 minutes ago", "Yesterday", then the date */
export function ago(ms: number): string {
  const s = Math.round((Date.now() - ms) / 1000)
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  if (s < 60) return 'Just now'
  const up = (t: string) => t.charAt(0).toUpperCase() + t.slice(1)
  if (s < 3600) return up(rtf.format(-Math.floor(s / 60), 'minute'))
  if (s < 86400) return up(rtf.format(-Math.floor(s / 3600), 'hour'))
  if (s < 7 * 86400) return up(rtf.format(-Math.floor(s / 86400), 'day'))
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
