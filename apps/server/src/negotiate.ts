/*
 * Docs pages for AI agents: a published docs page has its Markdown beside it
 * (guide/index.html and guide.md), and an agent that asks for Markdown gets it
 * at the page's own address. sites.ts serves it and says `Vary: Accept`.
 */

/** The Markdown copy a page file would have: guide/index.html -> guide.md, index.html -> index.md. '' for other files */
export function markdownCopy(file: string): string {
  if (!/(^|\/)index\.html$/.test(file)) return ''
  return `${file.slice(0, -'index.html'.length).replace(/\/$/, '') || 'index'}.md`
}

/**
 * Whether a request asks for Markdown over HTML: coding agents send `Accept: text/markdown`,
 * alone or at least as high as text/html. Browsers never name Markdown, and a missing or
 * wildcard Accept gets the page as it is. The idea is from Fumadocs' negotiation helpers.
 */
export function prefersMarkdown(accept: string | undefined): boolean {
  if (!accept) return false
  let md = 0
  let html = 0
  for (const part of accept.split(',').slice(0, 30)) {
    const [type = '', ...params] = part.trim().toLowerCase().split(';')
    const qParam = params.map((x) => x.trim()).find((x) => x.startsWith('q='))
    const q = qParam ? Number(qParam.slice(2)) : 1
    if (!Number.isFinite(q)) continue
    if (type === 'text/markdown' || type === 'text/x-markdown') md = Math.max(md, q)
    // A wildcard says Markdown would do, never that it's wanted: `*/*` (curl, crawlers) still gets the page
    else if (type === 'text/html' || type === 'application/xhtml+xml' || type === 'text/*' || type === '*/*') html = Math.max(html, q)
  }
  // Naming Markdown without ranking HTML above it is asking for Markdown
  return md > 0 && md >= html
}
