/**
 * The inside of a wikilink or embed, read one way everywhere:
 *
 *   [[Projects/Cabin#Roof^ab12|the roof]]   path, heading, block, alias
 *   ![[site.png|300x200]]                     path, width and height
 *
 * In a table the alias pipe is escaped (`\|`): that's read as the pipe.
 */
export interface LinkTarget {
  /** The note or file, as written (no .md added) */
  path: string
  /** Heading after `#`, the last one when they nest (`#Plan#Costs`) */
  heading: string | null
  /** Block id after `#^` */
  block: string | null
  /** Text after `|`, unless it's a size */
  alias: string | null
  /** Size after `|` on an embed: `300` or `300x200` */
  width: number | null
  height: number | null
}

const SIZE = /^(\d{1,4})(?:x(\d{1,4}))?$/

export function parseLinkTarget(raw: string): LinkTarget {
  const text = raw.replace(/\\\|/g, '|')
  const bar = text.indexOf('|')
  const target = (bar === -1 ? text : text.slice(0, bar)).trim()
  const after = bar === -1 ? null : text.slice(bar + 1).trim()
  // Obsidian also takes a size at the end of an alias: "caption|300"
  let alias = after
  let width: number | null = null
  let height: number | null = null
  if (after !== null) {
    const parts = after.split('|')
    const size = SIZE.exec(parts.at(-1)!.trim())
    if (size) {
      width = Number(size[1])
      height = size[2] ? Number(size[2]) : null
      alias = parts.length > 1 ? parts.slice(0, -1).join('|').trim() || null : null
    }
  }
  const hash = target.indexOf('#')
  const path = (hash === -1 ? target : target.slice(0, hash)).trim()
  const rest = hash === -1 ? '' : target.slice(hash + 1)
  const block = rest.startsWith('^') ? rest.slice(1).trim() || null : null
  const heading = !block && rest ? rest.split('#').pop()!.trim() || null : null
  return { path, heading, block, alias, width, height }
}

/** Writes a target back as the inside of [[ ]] */
export function formatLinkTarget(t: Partial<LinkTarget> & { path: string }): string {
  const anchor = t.block ? `#^${t.block}` : t.heading ? `#${t.heading}` : ''
  const size = t.width ? `${t.width}${t.height ? `x${t.height}` : ''}` : ''
  const extra = [t.alias, size].filter(Boolean).join('|')
  return `${t.path}${anchor}${extra ? `|${extra}` : ''}`
}

/** What a link shows when it has no alias: the note's name, without folders or .md */
export function linkLabel(t: Pick<LinkTarget, 'path' | 'heading' | 'alias'>): string {
  if (t.alias) return t.alias
  const name = t.path.split('/').pop()!.replace(/\.md$/i, '')
  return t.heading ? (name ? `${name} > ${t.heading}` : t.heading) : name
}
