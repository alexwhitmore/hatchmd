import { type BlockDef, customBlocks, drawCustom, isSitePart, readComponents, SITE_PARTS, type SitePart, withPluginComponents } from '@hatch/blocks'
import { resolveLang } from '@hatch/highlight'
import { esc, type Heading } from '@hatch/text'
import { TOC_JS } from './tocScript.ts'
import type { Page } from './templates.ts'
import type { Vault } from '@hatch/vault'
import type { SiteConfig } from './config.ts'
import type { SiteStyle } from './siteStyle.ts'

/*
 * Building blocks: the parts of a blog or portfolio page that come in several
 * versions and swap whole. Each block has built-in versions, picked by a style
 * setting (style.toc, style.posts, style.pager...), and can be swapped for a
 * component of the vault's own or a plugin's, made with `part: toc` and named
 * in site.json's `parts`. The site fills that component's keys (SITE_PARTS in
 * @hatch/blocks), so a block someone makes plugs in like a built-in one.
 */

/** Blocks a component can take the place of, on blogs and portfolios */
// A docs home page's parts are picked in `landing.parts`, not here
export const BLOCK_PARTS: readonly Exclude<SitePart, 'landing'>[] = (Object.keys(SITE_PARTS) as SitePart[]).filter((p): p is Exclude<SitePart, 'landing'> => p !== 'landing')

/** Headings an On this page list shows: h2 and h3. Fewer than two isn't worth a list */
export const tocHeadings = (headings: readonly Heading[]): Heading[] => {
  const list = headings.filter((h) => h.level === 2 || h.level === 3)
  return list.length > 1 ? list : []
}

const LINES =
  '<svg class="toc-icon" width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M2 3.5h10M2 7h7M2 10.5h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" fill="none"/></svg>'

/**
 * A built-in On this page, in one of its versions. Every version is a nav of
 * links that toc.js marks as the reader moves (aria-current), with the same rules
 * as the app's outline (@hatch/toc)
 */
export function tocBlock(headings: readonly Heading[], variant: Exclude<SiteStyle['toc'], 'hide'>): string {
  const list = tocHeadings(headings)
  if (!list.length) return ''
  const items = `<ul>${list.map((h) => `<li class="l${h.level}"><a href="#${esc(h.id)}"><span class="toc-text">${esc(h.text)}</span></a></li>`).join('')}</ul>`
  if (variant === 'float')
    return `<nav class="post-toc is-float" aria-label="On this page" data-toc><details><summary>${LINES}<span class="toc-now" data-toc-now>On this page</span></summary><div class="toc-in">${items}</div></details></nav>`
  return `<nav class="post-toc is-${variant}" aria-label="On this page" data-toc><div class="toc-in"><p class="toc-title">On this page</p>${items}</div></nav>`
}

/** Values a component standing in for a block is drawn with */
export type PartData = Record<string, string | number | Record<string, string | number | string[]>[]>

/**
 * A component of the vault's own (or a plugin's) in a block's place, or undefined when
 * the site has none by that name, so the built-in one shows. Problems go to warnings once
 */
function partDrawer(warnings: string[]): (name: string, part: string, data: PartData) => string | undefined {
  const told = new Set<string>()
  const tell = (key: string, msg: string) => {
    if (!told.has(key)) warnings.push(msg)
    told.add(key)
  }
  return (name, part, data) => {
    const def = customBlocks().find((d) => d.name === name)
    if (!def?.custom) {
      tell(name, `The page part "${name}" isn't a component in .hatch/components, so the built-in one shows.`)
      return undefined
    }
    if (def.custom.error) {
      tell(name, `The page part "${name}" has a problem (${def.custom.error}), so the built-in one shows.`)
      return undefined
    }
    // Docs give copyPage, pageSteps and pager the same values, so only a blog's blocks can be the wrong part
    if (def.custom.part && def.custom.part !== part && isSitePart(part)) tell(`${name}:${part}`, `The component "${name}" is made for ${def.custom.part}, not ${part}. Its keys may stay empty.`)
    return drawCustom(def, data, { id: `part-${part}`, link: (t) => t || null, asset: () => null, pageAnchors: part === 'toc' })
  }
}

/**
 * A site's blocks for each page: On this page in the style's version, and a component
 * of the vault's own wherever `parts` names one (otherwise undefined, for the built-in).
 * `files` adds the scripts the pages drawn so far need
 */
export function pageBlocks(config: SiteConfig, style: SiteStyle | null, warnings: string[]) {
  const swapped = blockParts(config)
  const draw = partDrawer(warnings)
  const kind = config.kind
  const variant = (kind === 'blog' || kind === 'portfolio') && style && style.toc !== 'hide' ? style.toc : null
  const used = new Set<string>([...(variant ? [variant] : []), ...(swapped.toc ? ['part'] : [])])
  let usesToc = false
  let usesBlocks = false
  const drew = (html: string | undefined) => {
    if (html) usesBlocks = true
    return html
  }
  const link = (root: string, p: Page | null | undefined) => (p ? root + (p.url || './') : '')
  return {
    css: tocCss(style, used),
    draw: (name: string, part: string, data: PartData) => drew(draw(name, part, data)),
    /** A post list as a component of the vault's own, given every post */
    posts: (ps: readonly Page[], root: string) =>
      swapped.posts ? drew(draw(swapped.posts, 'posts', { items: ps.map((p) => ({ title: p.title, link: link(root, p), date: p.date ?? '', description: p.description, tags: p.tags })) })) : undefined,
    /** On this page for a blog or portfolio page with two headings or more, unless the note says `hide: [toc]` */
    toc(p: Page): string {
      if ((kind !== 'blog' && kind !== 'portfolio') || p.url === '' || p.deck || p.hide?.includes('toc')) return ''
      const heads = tocHeadings(p.headings)
      if (!heads.length) return ''
      const own = swapped.toc ? drew(draw(swapped.toc, 'toc', { title: 'On this page', items: heads.map((h) => ({ title: h.text, link: `#${h.id}`, level: h.level })) })) : undefined
      const html = own !== undefined ? `<nav class="post-toc is-part" aria-label="On this page" data-toc>${own}</nav>` : variant ? tocBlock(heads, variant) : ''
      usesToc ||= !!html
      return html
    },
    /** Older and Newer under a post as a component, given both posts (newest first in `posts`) */
    pager(p: Page, posts: readonly Page[], root: string): string | undefined {
      const at = posts.indexOf(p)
      const [prev, next] = [posts[at + 1], at > 0 ? posts[at - 1] : undefined]
      if (!swapped.pager || (!prev && !next)) return undefined
      const own = drew(draw(swapped.pager, 'pager', { prevTitle: prev?.title ?? '', prevLink: link(root, prev), nextTitle: next?.title ?? '', nextLink: link(root, next), title: p.title }))
      return own === undefined ? undefined : `<nav class="pager-part" aria-label="More pages">${own}</nav>`
    },
    usesBlocks: () => usesBlocks,
    files(put: (path: string, text: string) => void) {
      if (usesToc) put('toc.js', TOC_JS)
    },
  }
}

/** Which blocks the site swaps for a component: `parts` names on a blog or portfolio, only for blocks that can be swapped */
function blockParts(config: SiteConfig): Partial<Record<SitePart, string>> {
  if (config.kind !== 'blog' && config.kind !== 'portfolio') return {}
  const out: Partial<Record<SitePart, string>> = {}
  for (const [k, v] of Object.entries(config.parts ?? {})) if (isSitePart(k) && typeof v === 'string' && v.trim()) out[k] = v.trim()
  return out
}

/** A component the Look panel can offer for a block */
export interface BlockChoice {
  part: SitePart
  name: string
  title: string
  help: string
  glyph: string
  /** A plugin's, when the vault has none by that name */
  plugin: boolean
}

/**
 * The components that can stand in for each block: the vault's own and plugins',
 * those made with `part:` and drawable. The vault's own win on a name both use
 */
export async function blockChoices(vault: Vault, fromPlugins: readonly { name: string; source: string }[] = []): Promise<BlockChoice[]> {
  const paths = vault
    .entries()
    .map((e) => e.path)
    .filter((p) => /^\.hatch\/components\/[^/]+\.ya?ml$/.test(p))
  const files = await Promise.all(paths.map(async (path) => ({ path, text: await vault.fs.readText(path).catch(() => null) })))
  const reserved = (n: string) => resolveLang(n) !== null
  const own = readComponents(files, { reserved })
  const ownNames = new Set(own.map((c) => c.def?.name).filter(Boolean))
  return withPluginComponents(own, fromPlugins, { reserved })
    .filter((d): d is BlockDef & { custom: NonNullable<BlockDef['custom']> & { part: SitePart } } => !!d.custom?.part && !d.custom.error)
    .map((d) => ({ part: d.custom.part, name: d.name, title: d.title, help: d.doc, glyph: d.glyph, plugin: !ownNames.has(d.name) }))
}

/**
 * On this page's look, only on sites that use it. Beside the text and the edge marks
 * need room beside the column, so below that width (and for touch) they show as the
 * box above the text
 */
function tocCss(style: SiteStyle | null, used: ReadonlySet<string>): string {
  if (!used.size) return ''
  const width = style?.width ?? 720
  const left = style?.align === 'left'
  // The column plus a list on each side (centered), or on the right (left-aligned)
  const sideAt = left ? width + 400 : width + 600
  const railAt = left ? width + 200 : width + 160
  const top = !style || style.header === 'bar' ? 84 : 32
  const box = `margin:0 0 calc(32px * var(--s-space,1));padding:14px 16px 12px;border:1px solid var(--h-border);border-radius:var(--h-radius-lg)`
  const out = [
    `.post-toc{font-size:var(--h-text-ui);line-height:1.45}.post-toc:not(.is-part) ul{list-style:none;margin:0;padding:0}.post-toc .toc-title{margin:0 0 8px;color:var(--h-text-faint);font-size:var(--h-text-sm);font-weight:var(--h-weight-medium)}`,
    `.post-toc:not(.is-part) li a{display:block;padding:3px 0 3px 12px;border-left:1px solid var(--h-border);color:var(--h-text-muted);text-decoration:none;overflow-wrap:break-word}.post-toc:not(.is-part) li.l3 a{padding-left:24px}.post-toc:not(.is-part) a[aria-current]{color:var(--h-text);border-left-color:var(--h-text)}`,
    `@media (hover:hover) and (pointer:fine){.post-toc:not(.is-part) li a:hover{color:var(--h-text)}}.post-toc a:focus-visible{outline:none;box-shadow:var(--site-focus-ring);border-radius:var(--h-radius-sm)}`,
    `.post-toc:is(.is-inline,.is-side,.is-rail){${box}}@media print{.post-toc:is(.is-float,.is-rail){display:none}}`,
    `.post-toc.is-part{margin-bottom:calc(32px * var(--s-space,1))}.pager-part{margin-top:56px}`,
  ]
  if (used.has('side'))
    out.push(
      `@media (min-width:${sideAt}px){.note.has-toc{position:relative}.post-toc.is-side{position:absolute;top:0;bottom:0;left:calc(100% + 56px);width:208px;margin:0;padding:0;border:0;border-radius:0}.post-toc.is-side .toc-in{position:sticky;top:${top}px;max-height:calc(100vh - ${top + 32}px);overflow:auto;padding:2px}}`,
    )
  if (used.has('rail'))
    out.push(
      `@media (min-width:${railAt}px) and (hover:hover) and (pointer:fine){.post-toc.is-rail{position:fixed;top:50%;right:16px;z-index:20;margin:0;padding:0;border:0;border-radius:0;transform:translateY(-50%)}` +
        `.post-toc.is-rail .toc-in{display:flex;flex-direction:column;align-items:flex-end;max-height:70vh;overflow:auto;padding:8px 10px;border:1px solid transparent;border-radius:var(--h-radius-lg);transition:background var(--h-dur-1) var(--h-ease),border-color var(--h-dur-1) var(--h-ease),box-shadow var(--h-dur-1) var(--h-ease)}` +
        `.post-toc.is-rail .toc-title{position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}` +
        `.post-toc.is-rail ul{display:flex;flex-direction:column;align-items:flex-end}.post-toc.is-rail li a,.post-toc.is-rail li.l3 a{display:flex;align-items:center;justify-content:flex-end;gap:12px;min-height:20px;padding:2px 0;border:0;color:var(--h-text-faint)}` +
        `.post-toc.is-rail li a{--mark:var(--h-border-strong)}.post-toc.is-rail li a::after{content:'';flex:none;width:16px;height:2px;border-radius:1px;background:linear-gradient(to left,var(--mark) var(--mark-w,16px),transparent var(--mark-w,16px))}.post-toc.is-rail li.l3 a{--mark-w:10px}.post-toc.is-rail a[aria-current]{--mark:var(--h-text)}.post-toc.is-rail a[aria-current]{color:var(--h-text)}` +
        `.post-toc.is-rail .toc-text{max-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;opacity:0;transition:opacity var(--h-dur-1) var(--h-ease)}` +
        `@media (prefers-reduced-motion:reduce){.post-toc.is-rail :is(.toc-in,.toc-text){transition:none}}` +
        `.post-toc.is-rail:is(:hover,:focus-within) .toc-in{background:var(--h-surface-elevated);border-color:var(--h-border);box-shadow:var(--h-shadow-md)}.post-toc.is-rail:is(:hover,:focus-within) .toc-text{max-width:240px;opacity:1}}`,
    )
  if (used.has('float'))
    out.push(
      `.post-toc.is-float{position:fixed;left:50%;bottom:calc(20px + env(safe-area-inset-bottom,0px));z-index:30;transform:translateX(-50%)}` +
        `.post-toc.is-float summary{display:flex;align-items:center;gap:8px;max-width:min(360px,calc(100vw - 48px));height:36px;padding:0 14px;border-radius:999px;background:var(--h-surface-elevated);box-shadow:var(--h-shadow-md);color:var(--h-text);font-weight:var(--h-weight-medium);list-style:none;cursor:pointer;-webkit-tap-highlight-color:transparent;user-select:none}` +
        `.post-toc.is-float summary::-webkit-details-marker{display:none}.post-toc.is-float summary:focus-visible{outline:none;box-shadow:var(--h-shadow-md),var(--site-focus-ring)}.post-toc.is-float .toc-icon{flex:none;color:var(--h-text-muted)}.post-toc.is-float .toc-now{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}` +
        `.post-toc.is-float .toc-in{position:absolute;bottom:calc(100% + 8px);left:50%;width:min(320px,calc(100vw - 32px));max-height:min(60vh,420px);overflow:auto;padding:10px 12px;border-radius:var(--h-radius-lg);background:var(--h-surface-elevated);box-shadow:var(--h-shadow-lg),0 0 0 1px var(--h-border);transform:translateX(-50%)}` +
        `@media (prefers-reduced-motion:no-preference){.post-toc.is-float details[open] .toc-in{animation:toc-in var(--h-dur-1) var(--h-ease)}@keyframes toc-in{from{opacity:0;transform:translate(-50%,4px)}}}` +
        `@media (pointer:coarse){.post-toc.is-float summary{height:44px}.post-toc.is-float li a{padding-top:10px;padding-bottom:10px}}` +
        // Room at the end of the page, so the button never sits on the footer's last line
        `body:has(.post-toc.is-float) .foot{padding-bottom:calc(72px + env(safe-area-inset-bottom,0px))}`,
    )
  return out.join('\n')
}
