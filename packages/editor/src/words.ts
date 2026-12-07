import type { Node } from 'prosemirror-model'

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu

/** Words in an open note, the one count shown everywhere (status bar, the note's menu) */
export function countWords(doc: Node): number {
  let words = 0
  doc.descendants((node) => {
    if (!node.isTextblock) return true
    // A collection block shows a view, so its settings aren't words the reader sees
    if (node.type.name === 'code_block' && node.attrs.lang === 'base') return false
    // Blocks apart, so the last word of one and the first of the next aren't counted as one
    words += countTextWords(node.textBetween(0, node.content.size, ' ', ' '))
    return false
  })
  return words
}

/** Words in any text, counted the same way */
export function countTextWords(text: string): number {
  return (text.match(WORD) ?? []).length
}
