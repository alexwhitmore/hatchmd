import { blockDef, chartData, LIVE_MANIFEST, customPart, dataKey, type DataSpec, type DataValues, dataUrl, loadData, parseBlock } from '@hatch/blocks'
import { type Block, parseDocument } from '@hatch/markdown'
import type { BuildOptions } from './buildTypes.ts'

/**
 * Live data for a site build (see liveData.ts in @hatch/blocks): every address
 * the published pages' live components read, read once before pages are drawn,
 * so first paint has the values. A preview that rebuilds keeps them in its
 * build cache until they're due again.
 */

/** At most this many addresses per build. The rest show what they show before values arrive */
const MAX_SOURCES = 20

/** Values a cache keeps between builds, by address */
export type DataCache = Map<string, DataValues | null | { failed: number }>

/** What a build passes: its cache, the key an environment variable holds (`data.token`, only `hatch-site build` passes one) and today */
type DataOptions = Pick<BuildOptions, 'cache' | 'dataToken' | 'now'>

export interface SiteData {
  /** Values for an address read for a component's keys, null when it failed */
  get(url: string, spec: DataSpec): DataValues | null | undefined
  /** What the values are, for build caches */
  key: string
  /** The live components pages use, by name: their file as written, for the site's worker */
  components: Record<string, { file: string; source: string; plugin: boolean }>
}

/** Reads every address the docs' live blocks need. `warn` hears about addresses past the limit */
export async function siteData(blocks: Iterable<Block[]>, o: DataOptions, warn: (w: string) => void): Promise<SiteData> {
  const cache = o.cache?.data
  const wanted = new Map<string, { url: string; spec: DataSpec }>()
  const components: SiteData['components'] = {}
  const walk = (bs: Block[], depth = 0) => {
    for (const b of bs) {
      if (b.type === 'quote') walk(b.children, depth)
      if (b.type === 'list') for (const it of b.items) walk(it.children, depth)
      if (b.type !== 'code' || !b.lang) continue
      const def = blockDef(b.lang.split(/\s+/)[0]!.toLowerCase())
      // Blocks with Markdown inside (tabs, columns, preview) can hold live ones
      if ((def?.body === 'tabs' || def?.body === 'markdown') && depth < 3)
        walk(
          parseDocument(b.text).blocks.map((x) => x.block),
          depth + 1,
        )
      // A chart that reads a url
      if (def?.name === 'chart') {
        const c = chartData(parseBlock('chart', b.text).data)
        // A plugin's source is read only in the app: a site shows what the chart shows before values arrive
        if (typeof c !== 'string' && !c.spec.source) wanted.set(dataKey(c.url, c.spec), { url: c.url, spec: c.spec })
        continue
      }
      const part = customPart(def)
      if (!def || !part?.data || part.error || part.data.source) continue
      const url = dataUrl(part.data, parseBlock(def.name, b.text).data, def.keys)
      if (part.source) components[def.name] = { file: part.file, source: part.source.text, plugin: part.source.plugin }
      if (url) wanted.set(dataKey(url, part.data), { url, spec: part.data })
    }
  }
  for (const bs of blocks) walk(bs)
  const keys = [...wanted.keys()].sort()
  if (keys.length > MAX_SOURCES) warn(`Live components read ${keys.length} addresses. A site reads up to ${MAX_SOURCES}, so the rest show what they show before values arrive.`)
  const now = o.now?.getTime() ?? Date.now()
  const got = new Map<string, DataValues | null>()
  const todo = keys.slice(0, MAX_SOURCES).filter((k) => {
    const hit = cache?.get(k)
    if (hit && 'values' in hit && now - hit.at < wanted.get(k)!.spec.every) got.set(k, hit)
    // A failed address is tried again after a minute, not on every keystroke of a preview
    else if (hit && 'failed' in hit && now - hit.failed < 60_000) got.set(k, null)
    else return true
    return false
  })
  // Four at a time
  const queue = [...todo]
  await Promise.all(
    Array.from({ length: Math.min(4, queue.length) }, async () => {
      for (let k = queue.shift(); k !== undefined; k = queue.shift()) {
        const { url, spec } = wanted.get(k)!
        const values = await loadData(url, spec, {
          token: spec.token ? (o.dataToken?.(spec.token) ?? null) : null,
          ...(typeof document === 'undefined' ? { headers: { 'user-agent': 'hatch-site (live components)' } } : {}),
        })
        const v = values ? { values, at: now } : null
        got.set(k, v)
        cache?.set(k, v ?? { failed: now })
      }
    }),
  )
  // Pages are drawn again when values change, not each time the same values are read again
  const key = JSON.stringify([...got].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, v?.values ?? null]))
  return { get: (u, spec) => got.get(dataKey(u, spec)), key, components }
}

/**
 * What a build says about its live blocks: the components a site's worker
 * draws them with, when any page has one. A site hosted by Hatch also gets
 * them as a file its server reads (LIVE_MANIFEST)
 */
export function liveResult(files: Map<string, Uint8Array>, pages: { html: string }[], components: SiteData['components'], hosted: boolean): { live?: SiteData['components'] } {
  if (!pages.some((p) => p.html.includes('<!--hb-live '))) return {}
  if (hosted) files.set(LIVE_MANIFEST, new TextEncoder().encode(JSON.stringify(components)))
  return { live: components }
}
