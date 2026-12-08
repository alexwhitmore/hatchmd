import type { Frontmatter } from '@hatch/markdown'

// Apart from slides.ts, so the app can tell a deck without the slide code

/** A note is a deck when its properties say `slides: true` */
export function isDeck(fm: Frontmatter): boolean {
  const v = fm.slides
  return v === true || (typeof v === 'string' && /^(true|yes)$/i.test(v.trim()))
}
