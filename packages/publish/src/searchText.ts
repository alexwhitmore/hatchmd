/** Text for search.json and snippets: tags dropped, entities decoded so "Vercel's" stays "Vercel's" (not "Vercel s") */
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }

export function searchText(html: string): string {
  return (
    html
      .replace(/<a class="anchor"[^>]*>#<\/a>/g, '')
      // Drawn charts and their screen-reader tables would put axis numbers in every snippet
      .replace(/<svg[\s\S]*?<\/svg>/g, ' ')
      .replace(/<div class="hb-sr">[\s\S]*?<\/div>/g, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (_m, e: string) => {
        if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? ' '
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
        return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : ' '
      })
      .replace(/\s+/g, ' ')
      .trim()
  )
}
