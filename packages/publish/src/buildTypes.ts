import type { Theme } from '@hatch/theme'
import type { ImageSizer } from './fingerprint.ts'
import type { Page } from './templates.ts'

/** What buildSite (site.ts) takes besides the vault and its settings, and what it gives back */
export interface BuildOptions {
  /** Extra themes (community or vault themes) to choose from */
  themes?: Theme[]
  /** Render Mermaid to SVG; without it, diagrams publish as their source */
  mermaid?: (src: string) => Promise<string>
  /** Make smaller copies of images; without it, images publish at their own size only */
  images?: ImageSizer
  /** Turn a link-preview card's SVG into PNG; without it, posts without a cover have no preview picture */
  cards?: import('./socialCards.ts').CardRaster
  /**
   * Write only these notes' pages (vault paths), for a live preview that
   * rebuilds as you type. Everything a page shows of the rest (navigation,
   * search, links) is built as usual, so those pages come out the same.
   */
  only?: ReadonlySet<string>
  /** Components from plugins (name and YAML). The vault's own component of the same name wins */
  components?: readonly { name: string; source: string }[]
  /** Looks from plugins, picked like saved templates. The vault's own template with the same id wins */
  looks?: readonly import('./siteStyle.ts').OwnTemplate[]
  /**
   * Kept between builds of the same vault (createBuildCache), so a rebuild reuses
   * the notes that didn't change. Output is the same with or without it
   */
  cache?: import('./renderCache.ts').BuildCache
  /**
   * When each note last changed, in ms by vault path, from its Git history (gitTimes.ts).
   * Wins over the file's own time for "Last updated" and the sitemap, since a fresh
   * clone on a build host gives every file the clone's time
   */
  changedAt?: ReadonlyMap<string, number>
  /**
   * Pages carry their style sheet and the light or dark pick, and a picture near
   * the top loads first (inlineHead.ts), so the first paint waits on nothing. For
   * sites going live: the CLI's build and Publish turn it on
   */
  firstPaint?: boolean
  /** Today, for announcements with a last day. Defaults to now */
  now?: Date
  /**
   * The key in an environment variable a live component names (`data.token`, always HATCH_DATA_...), or null.
   * Only `hatch-site build` passes one: keys never come from the vault
   */
  dataToken?(name: string): string | null
}

export interface BuiltSite {
  files: Map<string, Uint8Array>
  pages: Page[]
  warnings: string[]
  /** Origins the site's pages call from the reader's browser (API reference Try it panels), for the host's connect-src */
  connect?: string[]
  /** Live components the pages use, by name (their files as written), for a worker that keeps values current */
  live?: Record<string, { file: string; source: string; plugin: boolean }>
  /** Each demo's folder on the site (frames/clock/) and the vault folder it's built from */
  demos?: Map<string, string>
}
