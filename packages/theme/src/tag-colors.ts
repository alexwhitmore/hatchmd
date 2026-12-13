// The colors a person can give a tag. Every tag starts with one of these,
// picked from its name (autoTagColor), until someone picks another, or the
// theme's own tag color ("Default"). Each has a starting shade for light and for
// dark themes. The shade is then tuned to the theme in use, so the text always
// reads on its chip (4.5:1), whatever the theme.

import { ensureContrast, mix } from './color.ts'
import type { Theme } from './index.ts'

/** A color a tag can have: its id, its name in the picker, and the hue it starts from */
export interface TagColor {
  id: string
  /** Shown in the picker */
  label: string
  light: string
  dark: string
}

/**
 * Ten colors in the order Notion uses, so they feel familiar. Purple is here
 * too: the Hatch themes already use a purple for tags, but other themes don't,
 * so picking it keeps a tag purple whatever the theme.
 */
export const TAG_COLORS: readonly TagColor[] = [
  { id: 'gray', label: 'Gray', light: '#525866', dark: '#b4bac4' },
  { id: 'brown', label: 'Brown', light: '#8a5a3c', dark: '#d8ab8c' },
  { id: 'orange', label: 'Orange', light: '#b54708', dark: '#ffb070' },
  { id: 'yellow', label: 'Yellow', light: '#8a6100', dark: '#f2cc60' },
  { id: 'green', label: 'Green', light: '#1f7a3d', dark: '#7ddc9a' },
  { id: 'teal', label: 'Teal', light: '#0e7490', dark: '#67d4e4' },
  { id: 'blue', label: 'Blue', light: '#1d5fd1', dark: '#8fb8ff' },
  { id: 'purple', label: 'Purple', light: '#7a3fbf', dark: '#c9a6ff' },
  { id: 'pink', label: 'Pink', light: '#c11574', dark: '#ff9bd0' },
  { id: 'red', label: 'Red', light: '#b42318', dark: '#ff9c8f' },
]

/** True for the id of one of the tag colors a person can pick */
export const isTagColor = (id: unknown): id is string => typeof id === 'string' && TAG_COLORS.some((c) => c.id === id)

/** Colors a new tag can start with. Gray is left out, so a tag never looks unset. */
const AUTO = TAG_COLORS.filter((c) => c.id !== 'gray')

/**
 * The color a tag has before anyone picks one. It comes from the name alone
 * (FNV-1a), so a tag is the same color in every note, on every device, from
 * the first letter typed. Pass the tag in lowercase without its #.
 */
export function autoTagColor(key: string): string {
  let h = 0x811c9dc5
  for (const ch of key) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0
  return AUTO[h % AUTO.length]!.id
}

/** Text and chip background for every tag color, tuned to a theme. `ratio` is the contrast the text reaches (7 for More contrast) */
export function tagPalette(theme: Pick<Theme, 'appearance' | 'tokens'>, ratio = 4.5): Record<string, { text: string; bg: string }> {
  const dark = theme.appearance === 'dark'
  const out: Record<string, { text: string; bg: string }> = {}
  for (const c of TAG_COLORS) {
    const base = dark ? c.dark : c.light
    const bg = mix(theme.tokens.bg, base, dark ? 0.16 : 0.1)
    // Read on the chip and on the plain page (the Tags panel shows the name without a chip)
    let text = ensureContrast(base, bg, ratio, theme.tokens.text)
    text = ensureContrast(text, theme.tokens.bg, ratio, theme.tokens.text)
    text = ensureContrast(text, theme.tokens.bgSubtle, ratio, theme.tokens.text)
    out[c.id] = { text, bg }
  }
  return out
}
