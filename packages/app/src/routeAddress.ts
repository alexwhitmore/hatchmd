import { defineUrlState, encodeQueryValue, formatQuery, joinAddress, parseAsPattern, parseAsString, splitAddress } from '@hatch/url-state'
import { parseViewPath, viewPath } from '@hatch/plugin-api'
import { BOARD, SESSIONS, sessionsPath, sessionsPlace } from './views.ts'

/**
 * What's open, as an address. The same address on every shell: the web shows
 * it as the path, desktop and mobile keep it in the hash.
 *
 *   /Projects/Cabin                     a note (the .md is left off)
 *   /Projects/Cabin#the-site            a heading in it
 *   /Reading/Red-Rising                 "Reading/Red Rising.md": spaces read as dashes
 *   /Boards/Plan.canvas                 a canvas, a collection or any other file keeps its extension
 *   /board/Projects                     a folder shown as a board
 *   /settings/appearance                a settings page
 *   /search?q=cabin                     search, opened with a query
 *   /sessions/board                     Sessions (desktop): board, all or corrections
 *   /sessions/s/claude:abc123           one session
 *
 * A file route can also say which side panel is open, and which chat in it:
 *
 *   /Projects/Cabin?panel=outline       the outline (short for outline:outline)
 *   /Projects/Cabin?panel=backlinks     a plugin's panel
 *   /Projects/Cabin?panel=site          one word for each built-in panel (`chat`, `site`, `git-history`)
 *   /Projects/Cabin?chat=c1x2y3         the chat panel with a saved chat open
 *
 * The readable form is only used when it leads back to the same file: if
 * "Red-Rising.md" exists too, "Red Rising.md" is written exactly, as
 * `/Reading/Red%20Rising`. A first part that's one of the app's own words
 * (`settings`, `search`, `board`...) goes after `/-/`, so a folder called
 * "settings" is `/-/settings/...`.
 *
 * An address for a file that was renamed or moved in Hatch leads to where it
 * is now (the vault's move log), unless a file has its old name again.
 *
 * Old links (`#/note/Reading/Red%20Rising.md?panel=outline:outline`) still
 * read: the old kinds (`note`, `canvas`, `base`, `file`) are reserved words.
 *
 * The vault is not in the address: a link opens in whichever vault is open.
 */
export type Route =
  | { view: 'home' }
  /** `path` is a vault path, `/board:<folder>` for a board, or a `sessions:` place (see views.ts) */
  | { view: 'file'; path: string; heading?: string; panel?: string; chat?: string }
  | { view: 'settings'; tab: string }
  | { view: 'search'; q: string }

export { BOARD }
const CHAT_PANEL = 'ai:chat'
/** Built-in panels whose plugin and panel ids differ, by the one word the address uses */
const SHORT: Record<string, string> = { chat: CHAT_PANEL, site: 'site-page:site', 'git-history': 'git-backup:history' }
const SHORT_OF = new Map(Object.entries(SHORT).map(([word, id]) => [id, word]))

/** What the address can ask of the open vault, to read and write names readably */
export interface VaultNames {
  has(path: string): boolean
  hasFolder(path: string): boolean
  allFiles(): string[]
  folders(): string[]
  /** Where renamed and moved files went (the vault's `.hatch/moves.jsonl`), so old addresses still lead somewhere */
  moveLog?: { follow(path: string, exists?: (path: string) => boolean): string | null }
}

/** First parts the app keeps for itself, or that the server answers with a real file */
const RESERVED = new Set([
  '-',
  'settings',
  'search',
  'board',
  'sessions',
  'view',
  'note',
  'canvas',
  'base',
  'file',
  'assets',
  'api',
  'index.html',
  'sw.js',
  'boot.js',
  'robots.txt',
  'llms.txt',
  'favicon.svg',
  'plugin-frame.html',
  'plugin-frame-net.html',
  'plugin-frame.js',
  'site-preview.html',
])
const OLD_KINDS = { note: '.md', canvas: '.canvas', base: '.base', file: '' } as const

/** A panel id is a plugin id and a panel id, like `ai:chat`. A chat id is the app's own */
const PANEL = /^[\w-]{1,64}:[\w-]{1,64}$/
const CHAT = /^[\w-]{1,64}$/

/** The query keys a route owns. Every other key is left as it is */
export const routeQuery = defineUrlState({
  panel: parseAsPattern(/^[\w-]{1,64}(:[\w-]{1,64})?$/),
  chat: parseAsPattern(CHAT),
  q: parseAsString,
})

/** Characters a path part may show as they are */
const READABLE_PATH = /%(3A|40|21|24|26|27|28|29|2A|2C|3B|3D)/gi
const encodePart = (part: string) => {
  const enc = encodeURIComponent(part).replace(READABLE_PATH, (m) => decodeURIComponent(m))
  // A part of only dots would be read as "this folder" or "up one"
  return /^\.+$/.test(enc) ? enc.replaceAll('.', '%2E') : enc
}
const encodeParts = (parts: string[]) => parts.map((p) => encodePart(p)).join('/')

/** Each part decoded on its own, so an encoded slash stays inside its name. Null when it isn't a safe vault path. */
function decodeParts(raw: string): string[] | null {
  const parts: string[] = []
  for (const seg of raw.split('/')) {
    let part: string
    try {
      part = decodeURIComponent(seg)
    } catch {
      return null
    }
    if (!part || part === '.' || part === '..' || part.includes('/') || part.includes('\\')) return null
    parts.push(part)
  }
  return parts.length ? parts : null
}

const extOf = (path: string) => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot).toLowerCase() : ''
}
const slugPart = (part: string) => part.replaceAll(' ', '-')

/** Readable names for one vault, worked out once per index */
class Slugs {
  private files = new Map<string, string>()
  private filesLower = new Map<string, string>()
  private dirs = new Map<string, string>()
  private dirsLower = new Map<string, string>()
  constructor(names: VaultNames) {
    const add = (map: Map<string, string>, key: string, path: string) => {
      if (!map.has(key)) map.set(key, path)
    }
    for (const path of names.allFiles()) {
      const slug = readable(path)
      add(this.files, slug, path)
      add(this.filesLower, slug.toLowerCase(), path)
    }
    for (const dir of names.folders()) {
      const slug = dir.split('/').map(slugPart).join('/')
      add(this.dirs, slug, dir)
      add(this.dirsLower, slug.toLowerCase(), dir)
    }
  }
  file(slug: string) {
    return this.files.get(slug) ?? this.filesLower.get(slug.toLowerCase()) ?? null
  }
  folder(slug: string) {
    return this.dirs.get(slug) ?? this.dirsLower.get(slug.toLowerCase()) ?? null
  }
}
/** "Reading/Red Rising.md" as "Reading/Red-Rising" */
const readable = (path: string) => {
  const parts = path.split('/').map(slugPart)
  const last = parts.length - 1
  if (parts[last]!.toLowerCase().endsWith('.md') && parts[last]!.length > 3) parts[last] = parts[last]!.slice(0, -3)
  return parts.join('/')
}

const cache = new WeakMap<VaultNames, { version: unknown; slugs: Slugs }>()
/** The vault's readable names. `version` changes when files come and go (the index version) */
function slugsFor(names: VaultNames, version: unknown): Slugs {
  const hit = cache.get(names)
  if (hit && hit.version === version) return hit.slugs
  const slugs = new Slugs(names)
  cache.set(names, { version, slugs })
  return slugs
}

/** The names of an open vault, with the version that says when they changed */
export interface Names {
  vault: VaultNames
  version: unknown
}

/** Which file a path in the address means. Null when nothing in the vault matches */
function findFile(parts: string[], names: Names): string | null {
  const exact = parts.join('/')
  if (names.vault.has(exact)) return exact
  if (!extOf(exact) && names.vault.has(`${exact}.md`)) return `${exact}.md`
  return slugsFor(names.vault, names.version).file(exact)
}
function findFolder(parts: string[], names: Names): string | null {
  const exact = parts.join('/')
  if (names.vault.hasFolder(exact)) return exact
  return slugsFor(names.vault, names.version).folder(exact)
}

/** Where a file or folder that isn't here went, when the move log knows and it's still there */
function followed(parts: string[], names: Names, find: (parts: string[], names: Names) => string | null): string | null {
  const to = names.vault.moveLog?.follow(parts.join('/'), (p) => find(p.split('/'), names) !== null)
  return to ? find(to.split('/'), names) : null
}

/** The file an address leads to: the one it names, or the note it would be when nothing matches */
function leadsTo(parts: string[], names: Names): string {
  const exact = parts.join('/')
  return findFile(parts, names) ?? (extOf(exact) ? exact : `${exact}.md`)
}

/** The path part for a file: readable when it leads back to the same file (or, for a missing one, the same name) */
function filePart(path: string, names: Names | null): string {
  const parts = path.split('/')
  const write = (candidate: string[]) => (RESERVED.has(candidate[0]!) ? `/-/${encodeParts(candidate)}` : `/${encodeParts(candidate)}`)
  if (names) {
    const slug = readable(path).split('/')
    if (!slug.some((p) => /^\.*$/.test(p)) && leadsTo(slug, names) === path) return write(slug)
    if (extOf(path) === '.md') {
      const bare = [...parts.slice(0, -1), parts.at(-1)!.slice(0, -3)]
      if (!/^\.*$/.test(bare.at(-1)!) && leadsTo(bare, names) === path) return write(bare)
    }
  }
  // Without the vault, a file with no extension would read back as a note: say it's a file
  if (!names && !extOf(path)) return `/file/${encodeParts(parts)}`
  return write(parts)
}

function folderPart(folder: string, names: Names | null): string {
  if (names) {
    const slug = folder.split('/').map(slugPart)
    if (!slug.some((p) => /^\.*$/.test(p)) && findFolder(slug, names) === folder) return encodeParts(slug)
  }
  return encodeParts(folder.split('/'))
}

/** `panel=…&chat=…`. Built-in panels are one word (`panel=chat`, with a saved chat just `chat=`), and `outline:outline` is `outline` */
function panelQuery(panel?: string, chat?: string): [string, string][] {
  if (!panel || !PANEL.test(panel)) return []
  if (panel === CHAT_PANEL && chat && CHAT.test(chat)) return [['chat', chat]]
  const short = SHORT_OF.get(panel)
  if (short) return [['panel', short]]
  const [plugin, id] = panel.split(':')
  return [['panel', plugin === id ? plugin! : panel]]
}

/** What a file route's query says about the side panel. Anything malformed is left out */
function readPanel(query: URLSearchParams): { panel?: string; chat?: string } {
  const { panel: raw, chat } = routeQuery.read(query)
  if (chat && (raw === null || raw === CHAT_PANEL)) return { panel: CHAT_PANEL, chat }
  if (!raw) return {}
  if (Object.hasOwn(SHORT, raw)) return { panel: SHORT[raw]! }
  return { panel: raw.includes(':') ? raw : `${raw}:${raw}` }
}

/**
 * The address for a route. With the vault's names it's the readable one,
 * without them the exact one (still a valid address).
 */
export function formatRoute(route: Route, names: Names | null = null): string {
  if (route.view === 'home') return '/'
  if (route.view === 'settings') return `/settings/${encodePart(route.tab)}`
  if (route.view === 'search') return `/search${route.q ? `?q=${encodeQueryValue(route.q)}` : ''}`
  const query = formatQuery(panelQuery(route.panel, route.chat))
  if (route.path.startsWith(SESSIONS)) {
    const place = sessionsPlace(route.path)
    return joinAddress({ path: `/sessions/${place.id !== undefined ? `s/${encodePart(place.id)}` : place.tab}`, query, fragment: '' })
  }
  const pv = parseViewPath(route.path)
  if (pv) return joinAddress({ path: `/view/${encodePart(pv.pluginId)}/${encodePart(pv.id)}${pv.arg ? `/${encodeParts(pv.arg.split('/'))}` : ''}`, query, fragment: '' })
  const path = route.path.startsWith(BOARD) ? `/board/${folderPart(route.path.slice(BOARD.length), names)}` : filePart(route.path, names)
  const heading = route.heading && !route.path.startsWith(BOARD) && extOf(route.path) === '.md' ? encodeQueryValue(route.heading) : ''
  return joinAddress({ path, query, fragment: heading })
}

/**
 * Reads an address. With the vault's names, a readable path finds its file
 * (and a missing one reads as the note it would be). Anything that isn't a
 * route (an empty path, a broken one) is home.
 */
export function parseRoute(address: string, names: Names | null = null): Route {
  const home: Route = { view: 'home' }
  const { path: rawPath, query: rawQuery, fragment } = splitAddress(address)
  const query = new URLSearchParams(rawQuery)
  if (rawPath === '/' || rawPath === '/index.html') return home
  const slash = rawPath.indexOf('/', 1)
  const first = slash >= 0 ? rawPath.slice(1, slash) : rawPath.slice(1)
  const tail = slash >= 0 ? rawPath.slice(slash + 1) : ''

  if (first === 'search') return { view: 'search', q: routeQuery.read(query).q ?? '' }
  if (first === 'settings') {
    try {
      return { view: 'settings', tab: decodeURIComponent(tail) || 'appearance' }
    } catch {
      return { view: 'settings', tab: 'appearance' }
    }
  }
  let heading: string | undefined
  try {
    heading = decodeURIComponent(fragment) || undefined
  } catch {
    heading = undefined
  }
  const side = readPanel(query)
  if (first === 'sessions') {
    if (!tail.startsWith('s/')) return { view: 'file', path: sessionsPath(sessionsPlace(SESSIONS + tail)), ...side }
    let id = ''
    try {
      id = decodeURIComponent(tail.slice(2))
    } catch {}
    return { view: 'file', path: id && id.length <= 400 ? sessionsPath({ id }) : sessionsPath({ tab: 'board' }), ...side }
  }
  if (first === 'view') {
    const parts = decodeParts(tail)
    const path = parts && parts.length >= 2 ? viewPath(parts[0]!, parts[1]!, parts.slice(2).join('/')) : ''
    return parseViewPath(path) ? { view: 'file', path, ...side } : home
  }
  if (first === 'board') {
    const parts = decodeParts(tail)
    if (!parts) return home
    const folder = (names && (findFolder(parts, names) ?? followed(parts, names, findFolder))) ?? parts.join('/')
    return { view: 'file', path: BOARD + folder, ...side }
  }
  let path: string
  if (first in OLD_KINDS) {
    // An old link names the kind of file and the exact path. A link written by hand may leave the extension off
    const parts = decodeParts(tail)
    if (!parts) return home
    path = parts.join('/')
    const ext = OLD_KINDS[first as keyof typeof OLD_KINDS]
    if (ext && !path.toLowerCase().endsWith(ext)) path += ext
    if (names && !names.vault.has(path)) path = findFile(parts, names) ?? followed([...parts.slice(0, -1), path.split('/').at(-1)!], names, findFile) ?? path
  } else if (RESERVED.has(first) && first !== '-') return home
  else {
    const parts = decodeParts(first === '-' ? tail : rawPath.slice(1))
    if (!parts) return home
    // A file that moved: where it is now. Nothing at all: the note it would be, so the "not here" page can name it
    path = names ? (findFile(parts, names) ?? followed(parts, names, findFile) ?? leadsTo(parts, names)) : extOf(parts.join('/')) ? parts.join('/') : `${parts.join('/')}.md`
  }
  return heading && extOf(path) === '.md' ? { view: 'file', path, heading, ...side } : { view: 'file', path, ...side }
}

/** Query keys that stay when the page changes: test and debug flags like `?e2e` */
export const STICKY = new Set(['e2e', 'nosw', 'kit'])
