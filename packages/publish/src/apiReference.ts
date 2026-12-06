import { type Language, operationMarkdown, parseSpec, pickLanguages, referencePages, serverUrl, type Spec } from '@hatch/openapi'
import { indexNote, normalizePath as strictPath, type NoteMeta, type Vault } from '@hatch/vault'
import type { SiteConfig } from './config.ts'
import type { BuiltSite } from './buildTypes.ts'
import { BASE_JS, baseHtml } from './apiBase.ts'
import { collapseFields } from './apiFields.ts'
import { ANY_SERVER } from './staticHost.ts'
import { originsOf, TRY_JS, type TryData, tryData, tryHtml } from './apiTry.ts'

/**
 * API reference pages made from an OpenAPI spec in the vault, when the site builds (site.json `openapi`). The pages
 * are notes that exist only during the build: an overview, a folder per tag and a page per operation, under the
 * published folder. Everything a docs site does for notes (sidebar, search, llms.txt, the .md copy, previous and
 * next, the method beside each name) works on them unchanged, and they follow the spec on every build.
 *
 * A note of the site's own with `openapi: GET /users/{id}` in its properties shows that operation after its own
 * words, and the reference makes no page of its own for it. A real note at a generated page's path wins too.
 */

export interface ApiReferenceConfig {
  /** The spec's path in the vault: OpenAPI 3 or Swagger 2, JSON or YAML */
  spec: string
  /** The folder the pages go in, inside the published folder. Default "API reference". A number in front orders it */
  folder?: string
  /** The overview's title. Default: the spec's own */
  title?: string
  /** Base addresses readers call, in place of the spec's servers, like ["https://api.acme.com"] */
  servers?: string[]
  /** Code sample languages: curl, javascript, python, go, ruby, php, java. Default all seven */
  languages?: string[]
  /** Copy the spec to the site beside the overview (openapi.json), linked from llms.txt. On unless false */
  publishSpec?: boolean
  /** A Try it panel on each endpoint's page, calling the API from the reader's browser. On unless false (see apiTry.ts) */
  tryIt?: boolean
  /**
   * Try it sends to the address in the page's Base URL field, so a reader can call their own server (a self-hosted
   * API). The site's policy then lets pages call any https address and local ones. Off unless true
   */
  tryAnyServer?: boolean
}

/** Operations a note of the site's own shows: openapi: "GET /path", or "file.json GET /path" when there are several specs */
const OWN = /^(?:(\S+\.(?:json|ya?ml))\s+)?(get|post|put|patch|delete|head|options)\s+(\/\S*)$/i

export interface ApiReference {
  /** The vault with the reference's notes added */
  vault: Vault
  warnings: string[]
  /** Adds the specs and their llms.txt lines once the site is built */
  finish(site: BuiltSite): BuiltSite
}

const enc = new TextEncoder()
type Filled = { method: string; path: string; spec: Spec; languages: Language[]; server?: string }
/** A vault path, or '' for one that would leave the vault */
const normalizePath = (p: string) => {
  try {
    return strictPath(p)
  } catch {
    return ''
  }
}

export async function apiReference(vault: Vault, config: SiteConfig): Promise<ApiReference> {
  const warnings: string[] = []
  const refs = (Array.isArray(config.openapi) ? config.openapi : config.openapi ? [config.openapi] : []).filter((r) => r && typeof r.spec === 'string').slice(0, 10)
  const warn = (site: BuiltSite) => {
    site.warnings.push(...warnings.filter((w) => !site.warnings.includes(w)))
    return site
  }
  const none = { vault, warnings, finish: warn }
  if (!refs.length) return none
  if (config.kind !== 'docs') {
    warnings.push('API reference pages are made on docs sites only.')
    return none
  }
  // Docs published from one folder keep the reference inside it, so it shares that folder's addresses
  const base = config.folders?.length === 1 ? normalizePath(config.folders[0]!) : ''
  const extra = new Map<string, { meta: NoteMeta; text: string }>()
  // Own notes that show an operation: which, and from which spec
  const filled = new Map<string, Filled>()
  const specs: { overview: string; spec: Spec }[] = []
  // Pages that get a Try it panel, by note path
  const tries = new Map<string, TryData>()
  // The servers each page's samples name, for its base URL row, and the reference it belongs to
  const bases = new Map<string, { servers: string[]; key: string }>()
  const notes = vault.allNotes()
  const referenceOf = (ref: ApiReferenceConfig, path: string, spec: Spec) => {
    const out = {
      extra: new Map<string, { meta: NoteMeta; text: string }>(),
      filled: new Map<string, Filled>(),
      tries: new Map<string, TryData>(),
      bases: new Map<string, { servers: string[]; key: string }>(),
      publicSpec: null as { overview: string; spec: Spec } | null,
      skipped: [] as string[],
    }
    const mtime = vault.entries().find((e) => e.path === path)?.mtime ?? Date.now()
    const name = path.split('/').pop()!.toLowerCase()
    // The site's own notes for this spec's operations
    const skip = new Set<string>()
    const own = new Map<string, { method: string; path: string }>()
    for (const n of notes) {
      const v = n.frontmatter.openapi
      const m = typeof v === 'string' ? OWN.exec(v.trim()) : null
      if (!m || (m[1] ? m[1].split('/').pop()!.toLowerCase() !== name : refs.length > 1 && ref !== refs[0])) continue
      const op = `${m[2]!.toUpperCase()} ${m[3]}`
      if (!spec.paths?.[m[3]!]?.[m[2]!.toLowerCase() as 'get']) {
        warnings.push(`"${n.path}" names ${op}, which "${ref.spec}" doesn't have.`)
        continue
      }
      skip.add(op)
      own.set(n.path, { method: m[2]!.toUpperCase(), path: m[3]! })
    }
    const servers = ref.servers?.filter((s) => typeof s === 'string' && /^https?:\/\//i.test(s))
    const languages = pickLanguages(ref.languages)
    for (const [note, op] of own) out.filled.set(note, { ...op, spec, languages, server: servers?.[0] })
    const addTry = (note: string, method: string, opPath: string) => {
      let d: TryData | null = null
      try {
        d = ref.tryIt === false ? null : tryData(spec, method, opPath, servers, ref.tryAnyServer === true)
      } catch {
        d = null
      }
      if (d) out.tries.set(note, d)
    }
    for (const [note, op] of own) addTry(note, op.method, op.path)
    const folder = normalizePath([base, typeof ref.folder === 'string' ? ref.folder : 'API reference'].filter(Boolean).join('/'))
    if (!folder || folder === base) throw new Error(`the folder "${ref.folder}" isn't a folder inside the site`)
    // The samples name the first of these, so the row starts there
    const named = servers?.length ? servers : (Array.isArray(spec.servers) ? spec.servers : []).map(serverUrl)
    const baseOf = { servers: named, key: folder }
    for (const note of own.keys()) out.bases.set(note, baseOf)
    const pages = referencePages(spec, { folder, title: ref.title, languages, servers, skip, skipped: out.skipped })
    for (const p of pages) {
      if (vault.has(p.path) || extra.has(p.path) || out.extra.has(p.path)) continue
      // publish: true, so the pages are in even when the site publishes notes one by one
      const text = p.text.replace(/^---\n/, '---\npublish: true\n')
      out.extra.set(p.path, { meta: indexNote(p.path, text, mtime, text.length), text })
      if (p.operation) addTry(p.path, p.operation.split(' ')[0]!, p.operation.slice(p.operation.indexOf(' ') + 1))
      if (p.operation) out.bases.set(p.path, baseOf)
    }
    if (ref.publishSpec !== false) out.publicSpec = { overview: `${folder}/index.md`, spec: publicSpec(spec, servers) }
    return out
  }
  for (const ref of refs) {
    const path = [normalizePath(ref.spec), base && normalizePath(`${base}/${ref.spec}`)].find((p) => p && vault.has(p))
    if (!path) {
      warnings.push(`The API spec "${ref.spec}" isn't in the vault.`)
      continue
    }
    let spec: Spec
    try {
      spec = parseSpec(await vault.fs.readText(path), ref.spec)
    } catch (e) {
      warnings.push((e as Error).message)
      continue
    }
    // A spec is someone else's input: one the writer can't read is named in the warnings, and the rest of the site
    // still builds. Nothing from it is kept until all of it was read
    try {
      const made = referenceOf(ref, path, spec)
      for (const [k, v] of made.extra) extra.set(k, v)
      for (const [k, v] of made.filled) filled.set(k, v)
      for (const [k, v] of made.tries) tries.set(k, v)
      for (const [k, v] of made.bases) bases.set(k, v)
      if (made.publicSpec) specs.push(made.publicSpec)
      if (made.skipped.length)
        warnings.push(`"${ref.spec}": no page for ${made.skipped.slice(0, 5).join(', ')}${made.skipped.length > 5 ? ` and ${made.skipped.length - 5} more` : ''}, which couldn't be read.`)
    } catch (e) {
      warnings.push(`"${ref.spec}" couldn't be made into pages: ${(e as Error).message}`)
    }
  }
  if (!extra.size && !filled.size) return none
  const read = async (path: string): Promise<string> => {
    const own = await vault.read(path)
    const { method, path: opPath, spec, languages, server } = filled.get(path)!
    const md = operationMarkdown(spec, method, opPath, { languages, server })
    if (!md) return own
    const head = /^---\n[\s\S]*?\n---\n?/.exec(own)?.[0] ?? ''
    // The method goes in its properties too, so the sidebar shows it beside the page's name
    const withMethod = head && !/^method:/m.test(head) ? head.replace(/\n---\n?$/, `\nmethod: ${method}\n---\n`) : head
    const body = own.slice(head.length).trimEnd()
    return `${withMethod}${body ? `${body}\n\n` : '\n'}${md}\n`
  }
  const overlay = new Proxy(vault, {
    get(target, key) {
      if (key === 'allNotes')
        return () =>
          [
            ...target.allNotes().map((n) => (filled.has(n.path) && !n.frontmatter.method ? { ...n, frontmatter: { ...n.frontmatter, method: filled.get(n.path)!.method } } : n)),
            ...[...extra.values()].map((e) => e.meta),
          ].toSorted((a, b) => a.path.localeCompare(b.path))
      if (key === 'read')
        return (p: string) => {
          const n = normalizePath(p)
          const made = extra.get(n)
          return made ? Promise.resolve(made.text) : filled.has(n) ? read(n) : target.read(p)
        }
      if (key === 'get') return (p: string) => extra.get(normalizePath(p))?.meta ?? target.get(p)
      if (key === 'has') return (p: string) => extra.has(normalizePath(p)) || target.has(p)
      if (key === 'resolveLink')
        return (t: string, from?: string) => {
          // A link to a reference page by its whole path, then the vault's own notes, then a path from the linking
          // note's folder or a name only one reference page has
          const raw = t.split('#')[0]!.trim()
          const whole = normalizePath(raw)
          if (extra.has(whole)) return whole
          if (extra.has(`${whole}.md`)) return `${whole}.md`
          const real = target.resolveLink(t, from)
          if (real) return real
          const dir = from?.includes('/') ? from.slice(0, from.lastIndexOf('/')) : ''
          for (const c of [normalizePath(raw), dir && normalizePath(`${dir}/${raw}`)].filter(Boolean)) for (const p of [c, `${c}.md`]) if (extra.has(p)) return p
          const name = raw.replace(/\.md$/i, '').toLowerCase()
          const hits = [...extra.keys()].filter((p) => p.slice(p.lastIndexOf('/') + 1, -3).toLowerCase() === name)
          return hits.length === 1 ? hits[0]! : null
        }
      const v = Reflect.get(target, key, target) as unknown
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(target) : v
    },
  })
  return {
    vault: overlay,
    warnings,
    finish(site) {
      const lines: string[] = []
      for (const s of specs) {
        const page = site.pages.find((p) => p.path === s.overview)
        if (!page) continue
        site.files.set(`${page.url}openapi.json`, enc.encode(JSON.stringify(s.spec, null, 2)))
        lines.push(`- [${(s.spec.info?.title ?? 'API').replace(/[[\]]/g, '')} OpenAPI spec](./${page.url}openapi.json)`)
      }
      // Each endpoint page's Try it panel goes first beside its fields, with the one script that runs them all
      const script = `api-try.${hash(TRY_JS)}.js`
      let used = false
      const baseScript = `api-base.${hash(BASE_JS)}.js`
      let usedBase = false
      for (const p of site.pages) {
        if (!extra.has(p.path) && !filled.has(p.path)) continue
        const file = `${p.url}index.html`
        const html = site.files.get(file)
        if (!html) continue
        let text = new TextDecoder().decode(html)
        const split = text.indexOf('<div class="api-split">')
        const at = text.indexOf('<aside class="prose api-side" aria-label="Examples">')
        if (split < 0 || at < split) continue
        // Nested fields fold away under a toggle, in the fields column only
        text = collapseFields(text, split, at)
        // Above the samples: the base URL row, then Try it, each with its one script
        const d = tries.get(p.path)
        const b = bases.get(p.path)
        const row = b ? baseHtml(b.servers, b.key, d?.any) : ''
        const root = '../'.repeat(p.url.split('/').filter(Boolean).length)
        const side = text.indexOf('<aside class="prose api-side" aria-label="Examples">')
        const open = text.indexOf('>', side) + 1
        const scripts = [row ? `<script src="${root}${baseScript}" defer></script>` : '', d ? `<script src="${root}${script}" defer></script>` : ''].join('')
        if (row || d) text = `${text.slice(0, open)}\n${row}${d ? tryHtml(d) : ''}${text.slice(open)}`.replace('</body>', `${scripts}</body>`)
        if (row) usedBase = true
        if (d) used = true
        site.files.set(file, enc.encode(text))
      }
      if (usedBase) site.files.set(baseScript, enc.encode(BASE_JS))
      if (used) {
        site.files.set(script, enc.encode(TRY_JS))
        const anyServer = [...tries.values()].some((d) => d.any)
        site.connect = [...originsOf([...tries.values()].flatMap((d) => d.servers)), ...(anyServer ? ANY_SERVER : [])]
        // A Hatch server reads this to let the pages call those origins (apps/server/src/sites.ts)
        site.files.set('api-connect.json', enc.encode(JSON.stringify(site.connect)))
      }
      const llms = site.files.get('llms.txt')
      if (llms && lines.length) site.files.set('llms.txt', enc.encode(`${new TextDecoder().decode(llms).trimEnd()}\n\n## API\n\n${lines.join('\n')}\n`))
      return warn(site)
    },
  }
}

/** The spec as the site shares it: without the operations it keeps out of the reference */
function publicSpec(spec: Spec, servers?: string[]): Spec {
  const paths: Spec['paths'] = {}
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    if (!item || typeof item !== 'object' || (item as Record<string, unknown>)['x-internal'] || (item as Record<string, unknown>)['x-hidden']) continue
    const kept = Object.fromEntries(
      Object.entries(item).filter(
        ([, op]) =>
          !(
            op &&
            typeof op === 'object' &&
            !Array.isArray(op) &&
            ((op as Record<string, unknown>)['x-hidden'] || (op as Record<string, unknown>)['x-excluded'] || (op as Record<string, unknown>)['x-internal'])
          ),
      ),
    )
    if (Object.keys(kept).some((k) => k !== 'parameters')) paths[path] = kept
  }
  // The addresses readers see on the site, not ones the site's settings replaced (a staging host, say)
  return { ...spec, paths, ...(servers?.length ? { servers: servers.map((url) => ({ url })) } : {}) }
}

/** A short content hash for the script's name, so a new version is a new address */
function hash(s: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193)
  return (h >>> 0).toString(16).padStart(8, '0')
}
