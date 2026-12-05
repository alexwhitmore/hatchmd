import { type Block, type Inline, parseDocument } from '@hatch/markdown'

/**
 * A note as plain text: what a person reads, without Markdown syntax.
 * For search indexes, notification bodies and previews. Links keep their
 * label, code and math keep their source, frontmatter is left out.
 */
export function markdownToText(markdown: string): string {
  return blocksToText(parseDocument(markdown).blocks.map((b) => b.block))
}

export function blocksToText(blocks: Block[]): string {
  return blocks
    .map((b) => blockText(b))
    .filter((t) => t !== '')
    .join('\n\n')
}

/** Inline content as text: a link is its label, an image its alt text */
export function inlineText(items: Inline[]): string {
  return items
    .map((i) => {
      switch (i.type) {
        case 'text':
          return i.marks.some((m) => m.type === 'raw') ? rawText(i.text) : i.text
        case 'wikilink':
          return i.embed ? '' : (i.alias ?? i.target.split('|')[0]!.replace(/#.*$/, '').split('/').pop()!.replace(/\.md$/, ''))
        case 'image':
          return i.alt.replace(/\|\d{2,4}(?:x\d{2,4})?$/, '')
        case 'softBreak':
        case 'hardBreak':
          return '\n'
        default:
          return ''
      }
    })
    .join('')
}

/** Raw HTML and inline math written in a note: the words, without tags or dollar signs */
function rawText(text: string): string {
  if (text.startsWith('<')) return text.replace(/<[^>]*>/g, '')
  return text.replace(/^\$\$?|\$\$?$/g, '')
}

function blockText(b: Block): string {
  switch (b.type) {
    case 'paragraph':
    case 'heading':
      return inlineText(b.content).trim()
    case 'code':
    case 'math':
      return b.text
    case 'quote':
      return blocksToText(b.children)
    case 'list':
      return b.items.map((it, n) => `${b.ordered ? `${b.start + n}.` : '-'} ${it.checked === null ? '' : it.checked ? '[x] ' : '[ ] '}${blocksToText(it.children).replace(/\n/g, '\n  ')}`).join('\n')
    case 'table':
      return b.rows.map((r) => r.map((c) => inlineText(c).trim()).join(' | ')).join('\n')
    case 'hr':
      return ''
    case 'raw':
      return b.kind === 'html' ? b.text.replace(/<[^>]*>/g, '').trim() : b.kind === 'def' ? '' : b.text
  }
}
