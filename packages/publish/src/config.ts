import { isHiddenPath, normalizePath, type NoteMeta, type Vault } from '@hatch/vault'
import type { SiteKind } from './templates.ts'
import type { SiteStyle, TemplateId } from './siteStyle.ts'
import type { Announcement, Popup } from './announce.ts'

// The site settings, apart from the site builder: the app reads them at startup, and the builder (with KaTeX) loads only to publish

/** Stored in the vault at .hatch/site.json */
export interface SiteConfig {
  title: string
  kind: SiteKind
  description?: string
  author?: string
  /**
   * Folders to publish (with everything inside). Empty: only notes with
   * `publish: true`. Either way, `publish: false` always keeps a note out.
   */
  folders?: string[]
  /** Note shown as the home page; defaults to index.md, Home.md or README.md in the published set */
  home?: string
  /** Theme ids for light and dark */
  theme?: { light?: string; dark?: string }
  /** Public address, for RSS and sitemap links, like https://notes.example.com/ */
  url?: string
  /**
   * Languages the site is written in, like ["en", "ja"]. The first is the default, at the site's root; each other one
   * builds under its code (/ja/) from translations: `Guide.ja.md` beside `Guide.md`, or `ja/Guide.md` at the top of
   * a published folder. Pages not translated yet show the original (see i18n.ts)
   */
  languages?: string[]
  /** The site's own words (On this page, Search) in each language, by the English word: `{ "ja": { "On this page": "このページ" } }` (siteWords.ts) */
  words?: Record<string, Record<string, string>>
  /** The address on the Hatch server this vault publishes to (/s/<hosted>/) */
  hosted?: string
  /** Show a subscribe form for email updates (needs Hatch hosting) */
  newsletter?: boolean
  /** Roadmap sites: the order of status columns */
  columns?: string[]
  /** Roadmap sites: let visitors suggest ideas (they land in Ideas/) */
  ideas?: boolean
  /** Roadmap sites: visitors can follow an idea and get an email when its status changes (needs Hatch hosting) */
  updates?: boolean
  /**
   * Careers sites: months to keep candidates after their process ended, or
   * after they applied if it never did. The app lists who is past it and
   * deletes only when asked. Unset or 0: kept until someone deletes them.
   */
  retention?: number
  /** A picture from the vault: docs show it in place of the title, blogs and portfolios beside the name (style.logoSize, logoShape) */
  logo?: string
  /** The logo for dark mode, when the light one doesn't read there */
  logoDark?: string
  /** The site's accent color, like #16a34a: links, the page you're on, and focus */
  accent?: string
  /** Links on the right of the header. `primary` makes one a filled button */
  links?: { label: string; url: string; primary?: boolean }[]
  /** Pages cross-fade as readers move between them. Off by default on docs sites, on elsewhere. Never for readers who ask for less motion */
  transitions?: boolean
  /** Blogs and portfolios: posts without a cover get a made link-preview picture (title, site name, date). On unless false */
  cards?: boolean
  /** A picture in the vault that link previews (X, Slack, iMessage) show for every page without its own cover or card. 1200 by 630 fits everywhere */
  image?: string
  /** Docs sites: each top-level folder becomes a tab in the header */
  tabs?: boolean
  /**
   * Docs sites: folder names that hold versions of the same pages, like ["Radix UI", "Base UI"].
   * Sibling folders with these names list their pages once in the sidebar, and each page
   * gets a switch between its versions. The first is the default
   */
  variants?: string[]
  /**
   * Docs sites: the parts around each page. `false` leaves one out, and the page closes up
   * around it. A name draws that component from .hatch/components in its place, given
   * prevTitle, prevLink, nextTitle, nextLink, title and markdown (the page as Markdown).
   * A note's `hide: [pager, pageSteps]` leaves parts out on that page only.
   * Blogs and portfolios: `toc`, `posts` and `pager` take a component's name (one made
   * with `part: toc`, and so on) to draw in place of the built-in block the style picks
   */
  parts?: Partial<Record<DocsPart | 'posts', boolean | string>>
  /** Docs sites: an address every docs page sits under, like "docs" for /docs/…, leaving / to the home page. The published folder's own note is /docs/ */
  docsAt?: string
  /** Docs sites: how the home page (and any note with `layout: home`) is drawn. See docs/docs-sites.md, The home page */
  landing?: DocsLanding
  /** Docs: an Edit this page link to where the source lives, with {path} for the note's path, like https://github.com/acme/docs/edit/main/{path} */
  editUrl?: string
  /** Docs: show when each page last changed, from its `updated` property, its last Git commit (hatch-site builds) or the file's time */
  lastUpdated?: boolean
  /** The browser tab's icon: a picture in the vault. Falls back to the logo, then to the site's first letter in its accent color; false for none */
  favicon?: string | false
  /** A CSS file in the vault, added after the theme: brand fonts, colors, small overrides */
  css?: string
  /** Blogs and portfolios: notes whose words go in the header beside the name, and above the footer, on every page */
  slots?: { header?: string; footer?: string; post?: string }
  /** The footer: links (`label`, `url`), `credit: false` leaves out "Made with Hatch", `copyright: false` leaves out "© author" */
  footer?: { links?: { label: string; url: string }[]; credit?: boolean; copyright?: boolean }
  /** Old addresses that should send readers to new ones, like { from: "start/", to: "guides/start/" } */
  redirects?: { from: string; to: string }[]
  /** Every published page as JSON under api/, with its properties, Markdown and HTML (see api.ts) */
  api?: boolean
  /** Docs sites: an agent skill at .well-known/agent-skills/, so `npx skills add <site>` installs it (agentSkill.ts). On when `url` is set, unless false */
  skill?: boolean | import('./agentSkill.ts').SkillConfig
  /** Docs sites: API reference pages made from an OpenAPI spec in the vault on every build (see apiReference.ts) */
  openapi?: import('./apiReference.ts').ApiReferenceConfig | import('./apiReference.ts').ApiReferenceConfig[]
  /** Blogs and portfolios: the starting look (spacing, fonts, header, post lists), a built-in or a template saved in .hatch/site-templates. See docs/site-templates.md */
  template?: TemplateId | (string & {})
  /** Blogs and portfolios: typed changes on top of the template, checked by checkStyle (siteStyle.ts) */
  style?: Partial<SiteStyle>
  /** A bar across the top of every page: text and a link, closable by readers (see docs/site-announcements.md) */
  announcement?: Announcement
  /** A popup that opens once, a moment after the page: a title, a line and a button */
  popup?: Popup
}

/**
 * A docs landing, in four steps of control: these settings, its parts (left out, put in another order or
 * swapped for a component), a home note with `layout: blank` that lays out the page itself with blocks,
 * and an HTML file that is the whole page. Every step keeps the site's theme, header, search and footer
 */
export interface DocsLanding {
  /** The parts in order: hero, text (the home note's own words), sections, ai. Leave one out to drop it. A component name from .hatch/components draws it in its place */
  parts?: string[]
  /** How the sections show: an index with each section's first pages (the default) or a card for each */
  sections?: 'index' | 'cards'
  /** false leaves the search field out of the hero. Search stays in the header and on ⌘K */
  search?: boolean
  /** false leaves the docs header off the landing, for a page that brings its own. Search still opens with ⌘K and / */
  header?: boolean
  /** false leaves the footer off the landing */
  footer?: boolean
  /** How wide the landing is, in pixels (640 to 1600). 1080 unless set */
  width?: number
  /** `center` centers the hero and the home note's headings and words, with its pictures as wide as the landing. `start` (the default) lines everything up on the left */
  align?: 'start' | 'center'
  /** An HTML file in the vault drawn as the home page, inside the site's theme. `<!-- hatch:sections -->` and the other part names put Hatch's own parts in it */
  html?: string
}

/** The parts of a docs landing, in their usual order */
export const LANDING_PARTS = ['hero', 'text', 'sections', 'ai'] as const

/** The parts of a docs page a site can leave out or swap */
const DOCS_PARTS = ['copyPage', 'pageSteps', 'pager', 'toc', 'breadcrumb'] as const
export type DocsPart = (typeof DOCS_PARTS)[number]

export const DEFAULT_SITE: SiteConfig = { title: 'My site', kind: 'docs', folders: [] }

export async function readSiteConfig(vault: Vault): Promise<SiteConfig | null> {
  try {
    // "$schema" is for editors (siteSchema.ts), not a setting
    const { $schema: _, ...saved } = JSON.parse(await vault.fs.readText('.hatch/site.json')) as Partial<SiteConfig> & { $schema?: unknown }
    return { ...DEFAULT_SITE, ...saved }
  } catch {
    return null
  }
}

/** Saves the settings, pointing at a schema next to them so editors autocomplete and check the file (siteSchema.ts) */
export async function writeSiteConfig(vault: Vault, config: SiteConfig) {
  const { $schema: _, ...rest } = config as SiteConfig & { $schema?: unknown }
  await vault.fs.writeText('.hatch/site.json', JSON.stringify({ $schema: './site.schema.json', ...rest }, null, 2) + '\n')
  // The schema loads only here, so the app's first paint doesn't carry it
  const { SITE_SCHEMA_FILE, siteSchema } = await import('./siteSchema.ts')
  const schema = siteSchema()
  if ((await vault.fs.readText(SITE_SCHEMA_FILE).catch(() => null)) !== schema) await vault.fs.writeText(SITE_SCHEMA_FILE, schema)
}

/** Which notes a site config publishes. */
export function selectNotes(notes: NoteMeta[], config: SiteConfig): NoteMeta[] {
  const folders = (config.folders ?? []).map((f) => normalizePath(f)).filter((f) => f !== undefined)
  return notes.filter((n) => {
    if (isHiddenPath(n.path) || n.path.split('/').some((s) => s.endsWith('.assets'))) return false
    // Fail closed: any `publish` key (in any case) that isn't plainly true keeps the note out
    const key = Object.keys(n.frontmatter).find((k) => k.toLowerCase() === 'publish')
    if (key !== undefined) return isTrue(n.frontmatter[key])
    return folders.some((f) => f === '' || n.path.startsWith(`${f}/`))
  })
}

const isTrue = (v: unknown) => v === true || (typeof v === 'string' && /^(true|yes)$/i.test(v.replace(/\s+#.*$/, '').trim()))
