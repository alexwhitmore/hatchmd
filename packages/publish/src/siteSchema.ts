import type { SiteConfig } from './config.ts'
import { styleSchema, TEMPLATES } from './siteStyle.ts'
import { STYLE_FIELDS } from './styleFields.ts'

/**
 * A JSON Schema for .hatch/site.json, written next to it as site.schema.json.
 * site.json points at it with "$schema", so editors like VS Code autocomplete
 * its keys, explain each one on hover and flag a misspelled key, the way
 * Vite's typed `defineConfig` does for vite.config.ts. Coding agents read the
 * same schema to learn what the file takes.
 *
 * `PROPS` is typed by SiteConfig's keys, so adding a setting without
 * describing it here is a type error.
 */

export const SITE_SCHEMA_FILE = '.hatch/site.schema.json'

type Schema = Record<string, unknown>
const str = (description: string, extra: Schema = {}): Schema => ({ type: 'string', description, ...extra })
const bool = (description: string): Schema => ({ type: 'boolean', description })
const strings = (description: string): Schema => ({ type: 'array', items: { type: 'string' }, description })
const link = { type: 'object', properties: { label: { type: 'string' }, url: { type: 'string' } }, required: ['label', 'url'], additionalProperties: false }
const OPENAPI = {
  type: 'object',
  properties: {
    spec: str('The spec’s path in the vault, like "api/openapi.yaml": OpenAPI 3 or Swagger 2, JSON or YAML'),
    folder: str('The folder the pages go in, inside the published folder. Default "API reference". A number in front orders it, like "9 API reference"'),
    title: str('The overview’s title. Default: the spec’s own'),
    servers: strings('Base addresses readers call, like ["https://api.acme.com"], in place of the spec’s servers'),
    languages: { type: 'array', items: { enum: ['curl', 'javascript', 'python', 'go', 'ruby', 'php', 'java'] }, description: 'Code sample languages, in order. Default all seven' },
    publishSpec: bool('Copy the spec to the site beside the overview as openapi.json, linked from llms.txt. On unless false'),
    tryIt: bool('A Try it panel on each endpoint’s page that calls the API from the reader’s browser, with their own key kept in memory only. On unless false'),
    tryAnyServer: bool('Try it sends to the Base URL field, so readers can call their own server (a self-hosted API). The site may then call any https address. Off unless true'),
  },
  required: ['spec'],
  additionalProperties: false,
}
const PART = { oneOf: [{ type: 'boolean' }, { type: 'string', description: 'A component from .hatch/components drawn in its place' }] }

const PROPS: Record<keyof SiteConfig, Schema> = {
  title: str('The site’s name, in the header and the browser tab'),
  kind: { enum: ['docs', 'blog', 'portfolio', 'careers', 'roadmap'], description: 'What the site is: docs, blog, portfolio, careers or roadmap' },
  description: str('One line on what the site is, for search engines and link previews'),
  author: str('Who writes it'),
  folders: strings('Folders to publish, with everything inside. Empty: only notes with "publish: true". "publish: false" always keeps a note out'),
  home: str('The note shown as the home page. Defaults to index.md, Home.md or README.md'),
  theme: { type: 'object', properties: { light: { type: 'string' }, dark: { type: 'string' } }, additionalProperties: false, description: 'Theme ids for light and dark' },
  url: str('The public address, like https://notes.example.com/, for RSS and sitemap links'),
  languages: {
    type: 'array',
    items: { type: 'string', pattern: '^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$' },
    maxItems: 30,
    description:
      'Languages the site is written in, like ["en", "ja"]. The first is the default. Translations are notes named Guide.ja.md, or the same path under a ja folder at the top of a published folder',
  },
  words: {
    type: 'object',
    additionalProperties: { type: 'object', additionalProperties: { type: 'string' } },
    description:
      'The site’s own words (On this page, Search, Previous) in each language, by the English word, like {"ja": {"On this page": "このページ"}}. Hatch knows them in ja, zh, ko, es, fr, de, pt, it and ru',
  },
  hosted: str('The address on the Hatch server this vault publishes to. Hatch sets it'),
  newsletter: bool('Show a subscribe form for email updates (needs Hatch hosting)'),
  columns: strings('Roadmap sites: the order of status columns'),
  ideas: bool('Roadmap sites: let visitors suggest ideas (they land in Ideas/)'),
  updates: bool('Roadmap sites: visitors can follow an idea and get an email when its status changes'),
  retention: { type: 'number', minimum: 0, description: 'Careers sites: months to keep candidates after their process ended. 0 keeps them until deleted' },
  logo: str('A picture from the vault. Docs show it in place of the title; blogs and portfolios beside the name, sized and shaped by style.logoSize and style.logoShape'),
  logoDark: str('The logo for dark mode'),
  image: str('A picture in the vault that link previews (X, Slack, iMessage) show for every page without its own cover or card. 1200 by 630 fits everywhere'),
  accent: str('The accent color, like #16a34a: links, the page you’re on, and focus', { pattern: '^#[0-9a-fA-F]{3,8}$' }),
  links: { type: 'array', items: { ...link, properties: { ...link.properties, primary: { type: 'boolean' } } }, description: 'Links on the right of the header. "primary" makes one a filled button' },
  cards: bool('Blogs and portfolios: posts without a cover picture get a made link-preview card with their title, the site name and the date. On unless false'),
  transitions: bool('Pages cross-fade as readers move between them. Off by default'),
  tabs: bool('Docs sites: each top-level folder becomes a tab in the header'),
  variants: strings('Docs sites: folder names that hold versions of the same pages, like ["Radix UI", "Base UI"]. The first is the default'),
  parts: {
    type: 'object',
    properties: { copyPage: PART, pageSteps: PART, pager: PART, toc: PART, breadcrumb: PART, posts: PART },
    additionalProperties: false,
    description:
      'Docs sites: the parts around each page. false leaves one out, a name draws that component in its place. Blogs and portfolios: toc, posts and pager take the name of a component made with part: toc, posts or pager, drawn in place of the built-in block',
  },
  docsAt: str('Docs sites: an address every docs page sits under, like "docs" for /docs/…, leaving / to the home page (set "home" to a note outside the published folder)'),
  landing: {
    type: 'object',
    properties: {
      parts: strings('The landing’s parts in order: hero, text (the home note’s own words), sections, ai. Leave one out to drop it. A component name from .hatch/components draws it in its place'),
      sections: { enum: ['index', 'cards'], description: 'How the sections show: an index with each section’s first pages, or a card each' },
      search: bool('false leaves the search field out of the hero. Search stays in the header and on ⌘K'),
      header: bool('false leaves the docs header off the landing, for a page that brings its own'),
      footer: bool('false leaves the footer off the landing'),
      width: { type: 'number', minimum: 640, maximum: 1600, description: 'How wide the landing is, in pixels. 1080 unless set' },
      align: {
        enum: ['start', 'center'],
        description: 'center centers the hero and the home note’s headings and words, with its pictures as wide as the landing. start (the default) lines everything up on the left',
      },
      html: str('An HTML file in the vault drawn as the home page, in the site’s theme. <!-- hatch:sections --> and the other part names put Hatch’s parts in it'),
    },
    additionalProperties: false,
    description: 'Docs sites: how the home page and any note with layout: home is drawn. A note with layout: blank is only its own text, laid out by its blocks',
  },
  editUrl: str('Docs sites: an Edit this page link, with {path} for the note’s path, like https://github.com/acme/docs/edit/main/{path}'),
  lastUpdated: bool('Docs sites: show when each page last changed'),
  favicon: {
    oneOf: [{ type: 'string' }, { const: false }],
    description: 'The browser tab’s icon: a picture in the vault. Without one (and no logo) the site gets its first letter in the accent color; false for no icon',
  },
  css: str('A CSS file in the vault, added after the theme'),
  footer: {
    type: 'object',
    properties: {
      links: { type: 'array', items: link },
      credit: { type: 'boolean', description: 'false leaves out "Made with Hatch"' },
      copyright: { type: 'boolean', description: 'false leaves out "© author"' },
    },
    additionalProperties: false,
    description: 'The footer: links, and whether it says Made with Hatch',
  },
  slots: {
    type: 'object',
    properties: {
      header: str('A note whose words go in the header beside the site name on every page, like "[twitter](https://…) / [github](https://…)"'),
      footer: str('A note whose words go above the footer on every page'),
      post: str('A note shown under every post, above related posts: an author card, a newsletter box, or a component of your own from .hatch/components'),
    },
    additionalProperties: false,
    description: 'Blogs and portfolios: notes shown on every page (in the header, above the footer) or under every post',
  },
  redirects: {
    type: 'array',
    items: { type: 'object', properties: { from: { type: 'string' }, to: { type: 'string' } }, required: ['from', 'to'], additionalProperties: false },
    description: 'Old addresses that send readers to new ones, like { "from": "start/", "to": "guides/start/" }',
  },
  api: bool('Every published page as JSON under api/, with its properties, Markdown and HTML'),
  skill: {
    oneOf: [
      { type: 'boolean' },
      {
        type: 'object',
        properties: {
          name: str('The skill’s name: lowercase letters, numbers and single hyphens, up to 64. Default: from the site’s title', { pattern: '^[a-z0-9]+(-[a-z0-9]+)*$', maxLength: 64 }),
          description: str('When an agent should use the skill, up to 1024 characters. Default: the site’s description and its title', { maxLength: 1024 }),
        },
        additionalProperties: false,
      },
    ],
    description: 'Docs sites: an agent skill at .well-known/agent-skills/ that reads the docs’ Markdown pages, so `npx skills add docs.example.com` installs it. Needs url. On unless false',
  },
  openapi: {
    oneOf: [OPENAPI, { type: 'array', items: OPENAPI, maxItems: 10 }],
    description:
      'Docs sites: API reference pages made from an OpenAPI spec in the vault on every build: an overview, a folder per tag and a page per endpoint with its fields, code samples and example responses',
  },
  template: {
    type: 'string',
    examples: TEMPLATES.map((t) => t.id),
    description: `Blogs and portfolios: the starting look. ${TEMPLATES.map((t) => `${t.id}: ${t.help}`).join(' ')} Or the id of a template saved in .hatch/site-templates/<id>.json ({ "name", "help", "base", "style" }).`,
  },
  style: withAsks(styleSchema()),
  announcement: {
    type: 'object',
    properties: {
      text: str('The message, plain text', { maxLength: 240 }),
      link: { ...link, description: 'A link shown first, in bold' },
      dismissible: bool('Readers can close it. Default: true'),
      until: str('The last day it shows, like 2026-12-31', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
      id: str('Readers who closed it keep it closed while the id is the same. Defaults to one made from the words', { pattern: '^[a-z0-9-]{1,40}$' }),
    },
    additionalProperties: false,
    description: 'A bar across the top of every page, like "Sign-ups open Monday. Join the waitlist." Closed, it stays closed on that device until the words change',
  },
  popup: {
    type: 'object',
    properties: {
      title: str('The heading', { maxLength: 120 }),
      text: str('A line or two under it', { maxLength: 400 }),
      button: { ...link, description: 'The main button, a link' },
      delay: { type: 'number', minimum: 0, maximum: 30, description: 'Seconds after the page opens. Default: 3' },
      pages: { enum: ['home', 'all'], description: 'Open on the home page only (default) or on any page' },
      until: str('The last day it shows, like 2026-12-31', { pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
      id: str('Readers who closed it keep it closed while the id is the same. Defaults to one made from the words', { pattern: '^[a-z0-9-]{1,40}$' }),
    },
    required: ['title'],
    additionalProperties: false,
    description: 'A popup that opens once per reader, a moment after the page. Escape, the close button or a click outside closes it',
  },
}

/** The schema as Hatch writes it to .hatch/site.schema.json */
export function siteSchema(): string {
  const schema = {
    $schema: 'http://json-schema.org/draft-07/schema#',
    title: 'Hatch site settings',
    description: 'How Hatch publishes this vault as a site. Hatch writes this schema; edit site.json, not this file.',
    type: 'object',
    properties: { $schema: { type: 'string' }, ...PROPS },
    required: ['title', 'kind'],
    additionalProperties: false,
  }
  return JSON.stringify(schema, null, 2) + '\n'
}

/** Each setting's description ends with the plain asks that mean it, so an agent can match words to a setting */
function withAsks(schema: Record<string, unknown>): Record<string, unknown> {
  type Prop = { description?: string; properties?: Record<string, Prop> }
  const props = schema.properties as Record<string, Prop>
  for (const f of STYLE_FIELDS) {
    const [k, sub] = f.key.split('.') as [string, string | undefined]
    const holder = sub ? props[k]?.properties : props
    const name = sub ?? k
    const p = holder?.[name]
    if (holder && p) holder[name] = { ...p, description: `${p.description ?? f.label}. Asks: ${f.asks.join('; ')}` }
  }
  return schema
}
