import { drawCustom, readComponent, safeComponentUrl } from './custom.ts'
import type { BlockDef } from './defs.ts'
import { chartData, dataKey, type DataSpec, dataUrl, type DataValues, LIVE_BLOCK, readLiveMark } from './liveData.ts'
import { liveChart } from './render.ts'

/**
 * Drawing a published page's live blocks again with newer values. Shared by
 * the Cloudflare Pages worker `hatch-site build` writes and Hatch's own server,
 * so both draw exactly what the builder drew. Each block sits between
 * `<!--hb-live MARK-->` and `<!--/hb-live-->` (liveData.ts): a component of the
 * vault's own (its file comes with the site) or a chart that reads a url (`@chart`).
 */

/** The live components a site's pages use, by name: their files as written */
export type LiveComponents = Record<string, { file: string; source: string; plugin: boolean }>

/** Values for an address and what's picked from it, given when the page's own were read. Null keeps the page as built */
export type LiveValues = (url: string, spec: DataSpec, built: number) => Promise<DataValues | null>

/** At most this many addresses read for one page */
export const LIVE_PER_PAGE = 10

/** Read once per site's set of components, then kept */
const defs = new WeakMap<LiveComponents, Map<string, BlockDef | null>>()
function defOf(components: LiveComponents, name: string): BlockDef | null {
  let mine = defs.get(components)
  if (!mine) defs.set(components, (mine = new Map<string, BlockDef | null>()))
  if (!mine.has(name)) {
    const c = Object.hasOwn(components, name) ? components[name] : undefined
    const def = c ? readComponent(c.file, c.source, { plugin: c.plugin }).def : null
    mine.set(name, def?.custom?.data && !def.custom.error ? def : null)
  }
  return mine.get(name) ?? null
}

type Live = { url: string; spec: DataSpec; key: string; t: number; draw(v: DataValues): string }

function liveOf(markText: string, components: LiveComponents): Live | null {
  const mark = readLiveMark(markText)
  if (!mark) return null
  if (mark.c === '@chart') {
    const c = chartData(mark.v)
    if (typeof c === 'string') return null
    return { url: c.url, spec: c.spec, key: dataKey(c.url, c.spec), t: mark.t, draw: (v) => liveChart(mark.v, mark.id, v) }
  }
  const def = defOf(components, mark.c)
  const spec = def?.custom?.data
  const url = def && spec ? dataUrl(spec, mark.v, def.keys) : null
  if (!def || !spec || !url) return null
  const draw = (v: DataValues) =>
    drawCustom(def, mark.v, {
      id: mark.id,
      // Links as the build resolved them on this page. Any other is drawn only when it's a web address
      link: (raw) => (Object.hasOwn(mark.l, raw) ? mark.l[raw]! : /^https?:/i.test(raw) && safeComponentUrl(raw, 'href') ? raw : null),
      asset: (raw) => (/^https:\/\//i.test(raw) ? raw : null),
      data: () => v,
    })
  return { url, spec, key: dataKey(url, spec), t: mark.t, draw }
}

/**
 * A page with its live blocks drawn again wherever `values` has something newer
 * than what the page was built with. Null when nothing changed
 */
export async function redrawLive(html: string, components: LiveComponents, values: LiveValues): Promise<string | null> {
  if (!html.includes('<!--hb-live ')) return null
  const blocks = [...html.matchAll(LIVE_BLOCK)].map((m) => liveOf(m[1]!, components))
  // One read per address and the values picked from it
  const keys = [...new Set(blocks.flatMap((b) => (b ? [b.key] : [])))].slice(0, LIVE_PER_PAGE)
  const got = new Map<string, DataValues | null>()
  await Promise.all(
    keys.map(async (k) => {
      const mine = blocks.filter((b): b is Live => b?.key === k)
      got.set(k, await values(mine[0]!.url, mine[0]!.spec, Math.min(...mine.map((b) => b.t))))
    }),
  )
  let i = 0
  let changed = false
  const out = html.replace(LIVE_BLOCK, (whole, mark: string) => {
    const b = blocks[i++]
    const v = b ? got.get(b.key) : null
    // Values no newer than the build's: the block is right as it is
    if (!b || !v || v.at <= b.t) return whole
    changed = true
    return `<!--hb-live ${mark}-->${b.draw(v)}<!--/hb-live-->`
  })
  return changed ? out : null
}
