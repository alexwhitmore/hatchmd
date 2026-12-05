// The text after a picture's alt or an embed's |: its words, then how it sits, then its width

/** Where a picture sits in its column. Left is the default and is never written */
export type ImageAlign = 'left' | 'center' | 'right'

export interface ImageLabel {
  text: string
  align: ImageAlign | null
  width: number | null
  /** From Obsidian's "300x200". Kept as written; a new width from a resize drops it so the picture keeps its shape */
  height?: number | null
}

const WIDTH = /^(.*?)\|?(\d{2,4})(?:x(\d{2,4}))?$/
const ALIGN = /^(?:(.*)\|)?(left|center|right)$/

/**
 * Reads "Alt|center|300", "center|300", "Alt|300" or "300x200". The width is Obsidian's
 * way of sizing a picture; the alignment word sits before it, the way Obsidian's
 * CSS snippets read `![[x.png|center]]`. In a Markdown image's alt (`kind` 'alt') the
 * word needs its | (`![|center](x.png)`), so alt text that is just "center" stays words.
 */
export function parseImageLabel(label: string | null | undefined, kind: 'alt' | 'alias' = 'alias'): ImageLabel {
  let text = label ?? ''
  let width: number | null = null
  let height: number | null = null
  const m = WIDTH.exec(text)
  // "Alt300" is words, not a width: a width needs its own | unless it's alone
  if (m && !(m[1] && !text.includes('|'))) {
    text = m[1]!
    width = Number(m[2])
    height = m[3] ? Number(m[3]) : null
  }
  let align: ImageAlign | null = null
  const a = ALIGN.exec(text)
  // After a width, the | went with it: "Alt|center|300" left "Alt|center", "|center|300" left "|center"
  if (a && (kind === 'alias' || a[1] !== undefined || width !== null)) {
    text = a[1] ?? ''
    align = a[2] as ImageAlign
  }
  return { text, align, width, height }
}

/**
 * Writes a label back. `alt` (a Markdown image) keeps a leading | when there are no
 * words (`![|300](x.png)`); `alias` (an ![[embed]]) drops it and is null when empty.
 */
export function formatImageLabel(label: ImageLabel, kind: 'alt' | 'alias'): string | null {
  const size = label.width ? `${label.width}${label.height ? `x${label.height}` : ''}` : null
  const extra = [label.align && label.align !== 'left' ? label.align : null, size].filter((x): x is string => !!x)
  if (!extra.length) return kind === 'alias' ? label.text || null : label.text
  return kind === 'alias' && !label.text ? extra.join('|') : [label.text, ...extra].join('|')
}
