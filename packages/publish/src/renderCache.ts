import { parseDocument } from '@hatch/markdown'
import type { Heading, RenderHooks } from '@hatch/text'

/*
 * Rebuilds that skip work nothing changed. A live preview rebuilds the whole site on every
 * keystroke, and most of that time goes to reading and drawing notes that are just as they
 * were. A cache kept between builds remembers each note's parsed text by its source, and
 * the page drawn from it.
 *
 * A drawn page is used again only when it can't come out differently: same source, same
 * components, and every link, picture and diagram in it resolves to the same thing it did
 * (they're asked again, so broken-link warnings and copied pictures happen as before).
 * A page that embeds another note, frames a demo, or holds a form or a collection depends
 * on more than that, so it's always drawn fresh.
 */

type Doc = ReturnType<typeof parseDocument>
type Call = ['link' | 'asset' | 'mermaid', string, string | null]
interface Drawn {
  calls: Call[]
  html: string
  headings: Heading[]
}

/** Kept by whoever builds the site again and again (a preview), and passed to every build */
export interface BuildCache {
  /** Bumped by every build: entries a build didn't use are let go after it */
  gen: number
  docs: Map<string, { doc: Doc; gen: number }>
  /** By parsed text, then by note and key: notes with the same text can link differently */
  drawn: WeakMap<Doc, Map<string, Drawn>>
  /** Live components' values by address, kept until they're due again (siteData.ts) */
  data?: import('./siteData.ts').DataCache
}

export const createBuildCache = (): BuildCache => ({ gen: 0, docs: new Map(), drawn: new WeakMap(), data: new Map() })

/** Starts a build: returns a parser that reuses unchanged notes, and a function to call when the build ends */
export function startCache(cache: BuildCache | undefined): { parse(source: string): Doc; done(): void } {
  if (!cache) return { parse: parseDocument, done: () => {} }
  const gen = ++cache.gen
  return {
    parse(source) {
      const hit = cache.docs.get(source)
      if (hit) {
        // An older build running late never marks it down for the newer one to drop
        hit.gen = Math.max(hit.gen, gen)
        return hit.doc
      }
      const doc = parseDocument(source)
      cache.docs.set(source, { doc, gen })
      return doc
    },
    done() {
      // Only the latest build prunes, so two builds at once don't drop each other's notes
      if (cache.gen !== gen) return
      for (const [k, v] of cache.docs) if (v.gen !== gen) cache.docs.delete(k)
    },
  }
}

/**
 * Draws a note (with `draw`, given the hooks to use) or reuses the page drawn last time.
 * `key` names the note and everything else the page depends on: the site kind, the components and so on
 */
export function drawCached(cache: BuildCache | undefined, doc: Doc, key: string, hooks: RenderHooks, headings: Heading[], draw: (hooks: RenderHooks) => string): string {
  if (!cache) return draw(hooks)
  let byKey = cache.drawn.get(doc)
  if (!byKey) cache.drawn.set(doc, (byKey = new Map<string, Drawn>()))
  const last = byKey.get(key)
  if (last && last.calls.every(([kind, arg, result]) => (kind === 'mermaid' ? (hooks.mermaid?.(arg) ?? null) : hooks[kind](arg)) === result)) {
    headings.push(...last.headings.map((h) => ({ ...h })))
    return last.html
  }
  const calls: Call[] = []
  let alone = true
  const record =
    (kind: Call[0], fn: (arg: string) => string | null) =>
    (arg: string): string | null => {
      const result = fn(arg)
      calls.push([kind, arg, result])
      return result
    }
  const depends =
    <A extends unknown[], R>(fn: (...a: A) => R) =>
    (...a: A): R => {
      alone = false
      return fn(...a)
    }
  const start = headings.length
  const html = draw({
    ...hooks,
    link: record('link', hooks.link),
    asset: record('asset', hooks.asset),
    ...(hooks.mermaid ? { mermaid: record('mermaid', hooks.mermaid) } : {}),
    ...(hooks.frame ? { frame: depends(hooks.frame) } : {}),
    ...(hooks.embed ? { embed: depends(hooks.embed) } : {}),
    ...(hooks.form ? { form: depends(hooks.form) } : {}),
    ...(hooks.base ? { base: depends(hooks.base) } : {}),
    ...(hooks.collection ? { collection: depends(hooks.collection) } : {}),
    ...(hooks.pages ? { pages: depends(hooks.pages) } : {}),
  })
  // Keys from other days or settings that won't come back
  if (byKey.size > 8) byKey.clear()
  if (alone) byKey.set(key, { calls, html, headings: headings.slice(start).map((h) => ({ ...h })) })
  else byKey.delete(key)
  return html
}
