import { isImage } from './files.ts'

/** One piece of a paragraph, as far as a row of pictures cares */
export type RowPart = { picture: string } | { space: true } | { other: true }

const picturePath = (src: string) => src.split('|')[0]!.split(/[?#]/)[0]!.trim()

/** A paragraph piece: a picture (from `![](src)` or `![[src]]`), a space between them, or anything else */
export function rowPart(n: { type: string; src?: string; target?: string; embed?: boolean; text?: string }): RowPart {
  if (n.type === 'image' && n.src) return isImage(picturePath(n.src)) || n.src.startsWith('data:image/') ? { picture: n.src } : { other: true }
  if (n.type === 'wikilink' && n.embed && n.target && isImage(picturePath(n.target))) return { picture: n.target }
  if (n.type === 'softBreak' || n.type === 'soft_break' || (n.type === 'text' && !n.text?.trim())) return { space: true }
  return { other: true }
}

/**
 * True when a paragraph is two or more pictures and nothing else: written on one line
 * (or on lines next to each other, with no blank line between), they sit side by side.
 * The way GitHub shows them, with no syntax of its own.
 */
export function isImageRow(parts: RowPart[]): boolean {
  let pictures = 0
  for (const p of parts) {
    if ('other' in p) return false
    if ('picture' in p) pictures++
  }
  return pictures >= 2
}
