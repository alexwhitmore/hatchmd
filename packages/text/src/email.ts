/**
 * Rendered note HTML made fit for mail apps, and its plain-text twin.
 * Mail apps drop classes, scripts, MathML and inline SVG, and resolve no
 * relative links, so those are rewritten here.
 */
export function emailHtml(html: string, pageUrl: string): string {
  const abs = (u: string) => {
    if (/^[a-z][\w+.-]*:/i.test(u)) return u
    try {
      return new URL(u, pageUrl).href
    } catch {
      return u
    }
  }
  return (
    html
      .replace(/<a class="anchor"[^>]*>#<\/a>/g, '')
      // A callout becomes a quote that starts with its title in bold
      .replace(/<aside class="callout[^"]*"><p class="callout-title">([\s\S]*?)<\/p>([\s\S]*?)<\/aside>/g, '<blockquote><p><strong>$1</strong></p>$2</blockquote>')
      .replace(/<details class="callout[^"]*"[^>]*><summary>([\s\S]*?)<\/summary>([\s\S]*?)<\/details>/g, '<blockquote><p><strong>$1</strong></p>$2</blockquote>')
      // The email shows the title itself
      .replace(/^\s*<h1[^>]*>[\s\S]*?<\/h1>/, '')
      // Math becomes its TeX, diagrams a link
      .replace(/<math[\s\S]*?<annotation encoding="application\/x-tex">([\s\S]*?)<\/annotation>[\s\S]*?<\/math>/g, (_, tex: string) => `<code>${tex}</code>`)
      .replace(/<(div|figure) class="diagram"[^>]*>[\s\S]*?<\/svg>\s*<\/\1>/g, `<p><a href="${pageUrl}">See the diagram on the web</a></p>`)
      .replace(/\s(href|src)="([^"]*)"/g, (_, attr: string, u: string) => ` ${attr}="${abs(u.replace(/&amp;/g, '&')).replace(/&/g, '&amp;')}"`)
  )
}

/** The character references people write in notes most, as their characters */
const NAMED: Record<string, string> = {
  nbsp: '\u00a0',
  copy: '©',
  reg: '®',
  trade: '™',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  laquo: '«',
  raquo: '»',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
  bull: '•',
  times: '×',
  deg: '°',
}

/** HTML as readable text: paragraphs on their own lines, list items as dashes, links as "label (url)" */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|svg|math)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|h[1-6]|li|blockquote|pre|tr|div)>/gi, '\n\n')
    .replace(/<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, h: string, t: string) => `${t} (${h})`)
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(x[0-9a-f]{1,6}|[0-9]{1,7});/gi, (ref: string, n: string) => {
      const code = n[0] === 'x' || n[0] === 'X' ? parseInt(n.slice(1), 16) : parseInt(n, 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ref
    })
    .replace(/&(nbsp|copy|reg|trade|mdash|ndash|hellip|laquo|raquo|lsquo|rsquo|ldquo|rdquo|middot|bull|times|deg);/g, (_, name: string) => NAMED[name]!)
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}
