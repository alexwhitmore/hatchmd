import { createContext, useContext, useEffect, useSyncExternalStore } from 'react'
import type { Team } from '@hatch/team-model'
import type { TeamCloud } from '../cloud.ts'
import type { Slugs } from '@hatch/vault'

/** Where the app is. Kept in the address, so reload, back and shared links work */
export type Route =
  | { kind: 'home' }
  | { kind: 'project'; folder: string; view: 'list' | 'board' }
  | { kind: 'task'; path: string }
  | { kind: 'doc'; path: string }
  | { kind: 'chat'; channel: string; thread?: string }
  /** Any note by path: links in chat and search results land here and go to the right screen */
  | { kind: 'open'; path: string }

/**
 * Addresses read like the workspace, in clean slugs: /projects/website,
 * /projects/website/pricing-page, /docs/engineering/release-process, /chat/general.
 * An address with the real names (an old link) still opens the note, and two
 * notes that slug the same keep their real names. Each part is encoded on its
 * own, so a slash in a path stays a slash
 */
const encPath = (p: string) => p.split('/').map(encodeURIComponent).join('/')
const noteName = (p: string) => p.replace(/\.md$/i, '')
let slugs: Slugs | null = null
/** Set once the vault is open, before the first draw */
export function setSlugs(s: Slugs) {
  slugs = s
}
const at = (path: string) => `/${encPath(slugs ? slugs.href(path) : noteName(path))}`
const find = (path: string) => (slugs ? slugs.find(path) : path)

export function routeHref(r: Route): string {
  switch (r.kind) {
    case 'home':
      return '/'
    case 'project':
      return `${at(r.folder)}${r.view === 'board' ? '' : '?view=list'}`
    case 'task':
      return r.path.startsWith('Projects/') ? at(r.path) : `/open/${encPath(r.path)}`
    case 'doc':
      return r.path.startsWith('Docs/') ? at(r.path) : `/open/${encPath(r.path)}`
    case 'chat':
      return `/chat/${encodeURIComponent(r.channel)}${r.thread ? `/${encodeURIComponent(r.thread)}` : ''}`
    case 'open':
      return `/open/${encPath(r.path)}`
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
  const [first, ...rest] = parts
  const kind = first?.toLowerCase()
  const q = new URLSearchParams(search)
  if (!kind || !rest.length) return { kind: 'home' }
  if (kind === 'projects') {
    // A project, or one of its tasks. The project's own note (Projects/Website/Website) is the project
    const path = find(`Projects/${rest.join('/')}`)
    const [, project, ...more] = path.split('/')
    if (!more.length || (more.length === 1 && more[0] === project)) return { kind: 'project', folder: `Projects/${project}`, view: q.get('view') === 'list' ? 'list' : 'board' }
    return { kind: 'task', path: `${path}.md` }
  }
  if (kind === 'docs') return { kind: 'doc', path: `${find(`Docs/${rest.join('/')}`)}.md` }
  if (kind === 'chat') return { kind: 'chat', channel: rest[0]!, thread: rest[1] }
  if (kind === 'open') return { kind: 'open', path: rest.join('/') }
  return { kind: 'home' }
}

const ROUTE = 'team:route'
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
  const clean = r.kind === 'doc' || r.kind === 'task' || r.kind === 'project' ? routeHref(r) : at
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

/** Move to an address inside the app without reloading the page */
function navigate(href: string, replace = false) {
  if (href === where()) return
  if (replace) history.replaceState(null, '', href)
  else history.pushState(null, '', href)
  dispatchEvent(new Event(ROUTE))
}

/** The address an old #/ link stood for, or null when it isn't one */
function fromOldHash(hash: string): string | null {
  if (!hash.startsWith('#/')) return null
  const [path = '', query = ''] = hash.slice(2).split('?')
  const [kind = '', ...rest] = path.split('/')
  const arg = (() => {
    try {
      return decodeURIComponent(rest.join('/'))
    } catch {
      return ''
    }
  })()
  const q = new URLSearchParams(query)
  const old: Route | null =
    kind === 'project' && arg
      ? { kind: 'project', folder: arg, view: q.get('view') === 'list' ? 'list' : 'board' }
      : (kind === 'task' || kind === 'doc' || kind === 'open') && arg
        ? { kind, path: arg }
        : kind === 'chat' && arg
          ? { kind: 'chat', channel: arg, thread: q.get('thread') ?? undefined }
          : null
  return old ? routeHref(old) : '/'
}

/**
 * Links in the app (cards, the sidebar, links inside messages) move without a
 * reload. A click with a modifier, or a middle click, still opens a new tab.
 * Old #/ addresses from before, typed or in a message, go to their new form.
 * A link to a spot on this page (Skip to content) and links inside the
 * editor, where a click places the caret, are left to the browser and editor
 */
export function installLinks(): () => void {
  const old = fromOldHash(location.hash)
  if (old) history.replaceState(null, '', old)
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    const a = (e.target as Element | null)?.closest?.('a[href]')
    if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.closest('[contenteditable="true"]')) return
    const url = new URL(a.href)
    if (url.origin !== location.origin) return
    const moved = fromOldHash(url.hash)
    if (!moved && url.hash && url.pathname + url.search === location.pathname + location.search) return
    e.preventDefault()
    navigate(moved ?? url.pathname + url.search)
  }
  const onHash = () => {
    const moved = fromOldHash(location.hash)
    if (moved) navigate(moved, true)
  }
  addEventListener('click', onClick)
  addEventListener('hashchange', onHash)
  return () => {
    removeEventListener('click', onClick)
    removeEventListener('hashchange', onHash)
  }
}

export interface Session {
  team: Team
  /** The person using this device, by the name the team knows them by */
  me: string
  setMe(name: string): void
  /** True while the vault is a real folder that agents can also write to */
  folder: string | null
  /** Ask for a name in Hatch's own dialog. Null when the person cancels */
  ask(title: string, label: string, initial?: string): Promise<string | null>
  /** The account and sync, when Team was built with a server. Null otherwise */
  cloud: TeamCloud | null
}

export const SessionContext = createContext<Session | null>(null)
export const useSession = () => useContext(SessionContext)!

/** Re-render whenever the vault changes, by anyone: this app, sync, or an agent writing files */
export { useVaultVersion } from '@hatch/react'

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)
