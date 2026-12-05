import { parseDocument } from '@hatch/markdown'
import { esc, type Heading, renderBlocks, type RenderHooks } from './html.ts'

export { esc, slugify, safeUrl, sanitizeHtml, renderBlocks, renderInline, sectionOf, type Heading, type RenderHooks } from './html.ts'
export { emailHtml, htmlToText } from './email.ts'
export { markdownToText, blocksToText, inlineText } from './plain.ts'
export { diffLines, diffWords, foldDiff, type DiffLine } from './diff.ts'
export { mergeText } from './merge.ts'

/**
 * Hooks for text that isn't on a site: links and pictures show as their
 * names, nothing is fetched, math shows its TeX. Pass your own to resolve
 * links, assets and embeds.
 */
export const PLAIN_HOOKS: RenderHooks = {
  link: () => null,
  asset: () => null,
  math: (tex, display) => (display ? `<pre class="math">${esc(tex)}</pre>` : `<code class="math">${esc(tex)}</code>`),
  webEmbeds: 'link',
  remoteImages: 'link',
}

/** A whole note (frontmatter left out) as HTML, plus its headings */
export function markdownToHtml(markdown: string, hooks: RenderHooks = PLAIN_HOOKS): { html: string; headings: Heading[] } {
  const headings: Heading[] = []
  const html = renderBlocks(
    parseDocument(markdown).blocks.map((b) => b.block),
    hooks,
    headings,
  )
  return { html, headings }
}
