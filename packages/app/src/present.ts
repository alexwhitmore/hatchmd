import type { Slide } from '@hatch/publish'

/** A note ready to present: each slide already drawn as (sanitized) HTML */
export interface PresentSlide {
  html: string
  /** Speaker notes as HTML, '' when the slide has none */
  notes: string
  layout: Slide['layout']
  /** The slide's first heading, for its label */
  title: string
  /** Which part of the note it is: the slide after the nth --- line (empty parts have no slide) */
  part: number
}

export interface PresentDeck {
  path: string
  title: string
  slides: PresentSlide[]
  /** The slide to open on */
  start?: number
}
