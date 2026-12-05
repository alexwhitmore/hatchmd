import type { Node } from 'prosemirror-model'

const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu

/** Words in an open note, the one count shown everywhere (status bar, the note's menu) */
export function countWords(doc: Node): number {
  // Blocks apart, so the last word of one and the first of the next aren't counted as one
  return (doc.textBetween(0, doc.content.size, '\n', ' ').match(WORD) ?? []).length
}

/** Words in any text, counted the same way */
export function countTextWords(text: string): number {
  return (text.match(WORD) ?? []).length
}
