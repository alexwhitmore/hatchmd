import type { HistoryMode } from './parsers.ts'

/**
 * An address is the same on every shell: a path, a query and a fragment, as
 * one string like `/Reading/Red-Rising?panel=outline#chapter-1`. An adapter
 * maps it onto what the shell has:
 *
 *   web       the real path, through the History API (`pathAddress`)
 *   desktop   the hash, since the app is one file on a custom protocol (`hashAddress`)
 *   mobile    the hash too, plus deep links from the OS (`deepLinkAddress`)
 *   tests     an in-memory history (`memoryAddress`)
 */
export interface AddressAdapter {
  readonly kind: 'path' | 'hash' | 'memory'
  /** The address now, always starting with `/` */
  read(): string
  /** The state saved with this history entry */
  state(): unknown
  /** Change the address. Listeners don't hear it: they only hear changes from outside */
  write(address: string, mode: HistoryMode, state?: unknown): void
  /** Back (-1) or forward (1), like the browser's buttons. Listeners hear where it lands */
  go(delta: number): void
  /** Something outside the app changed the address (Back, Forward, a link, a deep link). Returns a function that stops listening */
  listen(fn: () => void): () => void
  /** The full URL to share for an address */
  href(address: string): string
  /** Open an address from outside, like a deep link: a new entry, and listeners hear it */
  open(address: string): void
}

export interface AddressParts {
  /** Starts with `/` */
  path: string
  /** Without the `?` */
  query: string
  /** Without the `#` */
  fragment: string
}

/** Splits `/a/b?x=1#h`. A missing leading slash is added */
export function splitAddress(address: string): AddressParts {
  let rest = address
  const h = rest.indexOf('#')
  const fragment = h >= 0 ? rest.slice(h + 1) : ''
  if (h >= 0) rest = rest.slice(0, h)
  const q = rest.indexOf('?')
  const query = q >= 0 ? rest.slice(q + 1) : ''
  if (q >= 0) rest = rest.slice(0, q)
  return { path: rest.startsWith('/') ? rest : `/${rest}`, query, fragment }
}

export function joinAddress({ path, query, fragment }: AddressParts): string {
  return `${path.startsWith('/') ? path : `/${path}`}${query ? `?${query}` : ''}${fragment ? `#${fragment}` : ''}`
}

/** Characters that read fine in a query value and mean nothing special there. Not `'`, which browsers encode in location.search */
const READABLE = /%(3A|2F|2C|40|21|7E|2A|28|29)/gi

/** One query value, encoded only as much as it must be, so `ai:chat` stays readable */
export const encodeQueryValue = (value: string) => encodeURIComponent(value).replace(READABLE, (m) => decodeURIComponent(m))

/** Writes a query from pairs, in order. Readable where it can be, and a flag with no value stays bare (`?e2e`) */
export function formatQuery(pairs: Iterable<readonly [string, string]>): string {
  const out: string[] = []
  for (const [k, v] of pairs) out.push(v === '' ? encodeQueryValue(k) : `${encodeQueryValue(k)}=${encodeQueryValue(v)}`)
  return out.join('&')
}

const hasBrowser = () => typeof history !== 'undefined' && typeof location !== 'undefined' && typeof addEventListener === 'function'

/** Listeners, plus the browser's popstate when there is one */
function listeners(attach: ((fire: () => void) => () => void) | null) {
  const fns = new Set<() => void>()
  const fire = () => {
    for (const fn of [...fns]) fn()
  }
  let detach: (() => void) | null = null
  return {
    fire,
    add(fn: () => void) {
      fns.add(fn)
      if (fns.size === 1 && attach) detach = attach(fire)
      return () => {
        fns.delete(fn)
        if (!fns.size && detach) {
          detach()
          detach = null
        }
      }
    },
  }
}

const popstate = (fire: () => void) => {
  addEventListener('popstate', fire)
  return () => removeEventListener('popstate', fire)
}

function browserWrite(url: string, mode: HistoryMode, state: unknown) {
  try {
    if (mode === 'push') history.pushState(state ?? null, '', url)
    else history.replaceState(state ?? null, '', url)
  } catch {
    // Some shells refuse to change the address, and Safari limits how often. The app works without it
  }
}

/**
 * The web: the address is the real path, under `base` (the folder the app is
 * served from, `/` by default). The server must answer every path with the
 * app's page (see `deploy/Caddyfile` and `apps/web/public/sw.js`).
 */
export function pathAddress(opts: { base?: string } = {}): AddressAdapter {
  const base = (opts.base ?? '/').replace(/\/?$/, '/')
  const prefix = base.slice(0, -1)
  const ls = listeners(popstate)
  const real = (address: string) => prefix + address
  return {
    kind: 'path',
    read() {
      let path = location.pathname
      if (prefix && path.startsWith(prefix)) path = path.slice(prefix.length)
      return `${path || '/'}${location.search}${location.hash}`
    },
    state: () => history.state as unknown,
    write: (address, mode, state) => browserWrite(real(address), mode, state),
    go: (delta) => history.go(delta),
    listen: ls.add,
    href: (address) => location.origin + real(address),
    open(address) {
      browserWrite(real(address), 'push', null)
      ls.fire()
    },
  }
}

/**
 * Desktop and mobile: the app is one page (`hatch://app/index.html`, or the
 * phone's bundled files), so the address lives in the hash, as
 * `#/Reading/Red-Rising?panel=outline#chapter-1`. The page's own query (flags
 * like `?e2e`) is left alone.
 */
export function hashAddress(): AddressAdapter {
  const ls = listeners(popstate)
  const real = (address: string) => `${location.pathname}${location.search}#${address}`
  return {
    kind: 'hash',
    read: () => (location.hash.startsWith('#/') ? location.hash.slice(1) : '/'),
    state: () => history.state as unknown,
    write: (address, mode, state) => browserWrite(real(address), mode, state),
    go: (delta) => history.go(delta),
    listen: ls.add,
    href: (address) => `${location.origin}${real(address)}`,
    open(address) {
      browserWrite(real(address), 'push', null)
      ls.fire()
    },
  }
}

/** History in memory, for tests, scripts and anywhere without a browser */
export function memoryAddress(initial = '/', opts: { origin?: string } = {}): AddressAdapter & { readonly entries: readonly string[]; readonly index: number } {
  let entries: { address: string; state: unknown }[] = [{ address: initial, state: null }]
  let index = 0
  const ls = listeners(null)
  return {
    kind: 'memory',
    get entries() {
      return entries.map((e) => e.address)
    },
    get index() {
      return index
    },
    read: () => entries[index]!.address,
    state: () => entries[index]!.state,
    write(address, mode, state) {
      if (mode === 'push') {
        entries = [...entries.slice(0, index + 1), { address, state: state ?? null }]
        index++
      } else entries[index] = { address, state: state ?? null }
    },
    go(delta) {
      const j = index + delta
      if (j < 0 || j >= entries.length) return
      index = j
      ls.fire()
    },
    listen: ls.add,
    href: (address) => (opts.origin ?? '') + address,
    open(address) {
      entries = [...entries.slice(0, index + 1), { address, state: null }]
      index++
      ls.fire()
    },
  }
}

/** The adapter for this shell: the path on the web, the hash elsewhere, memory without a browser */
export function defaultAddress(kind: 'path' | 'hash', opts: { base?: string } = {}): AddressAdapter {
  if (!hasBrowser()) return memoryAddress()
  return kind === 'path' ? pathAddress(opts) : hashAddress()
}

/**
 * The address a deep link asks for, or null when it isn't one of ours. Takes
 * the app's own web addresses (`https://app.example.com/Reading/Red-Rising`),
 * the app's custom scheme (`hatch://open/Reading/Red-Rising`), and old hash
 * links (`https://app.example.com/#/note/Reading/Red%20Rising.md`).
 */
export function deepLinkAddress(url: string, opts: { origins?: readonly string[]; schemes?: readonly string[] } = {}): string | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  const scheme = u.protocol.slice(0, -1)
  let path: string
  if ((opts.schemes ?? []).includes(scheme)) {
    // hatch://open/Reading/x: the host is the verb. Only `open` is a link into the app
    if (u.host !== 'open') return null
    path = u.pathname || '/'
  } else if ((scheme === 'https' || scheme === 'http') && (opts.origins ?? []).includes(u.origin)) path = u.pathname || '/'
  else return null
  // An old link kept the whole address in the hash
  if (path === '/' && u.hash.startsWith('#/')) return u.hash.slice(1)
  return `${path}${u.search}${u.hash}`
}
