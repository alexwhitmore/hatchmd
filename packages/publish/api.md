# @hatchmd/publish public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/publish

```ts
const BLOCK_PARTS: readonly ("toc" | "posts" | "pager")[]
interface BlockChoice
  part: "toc" | "posts" | "pager" | "landing"
  name: string
  title: string
  help: string
  glyph: string
  plugin: boolean
function blockChoices: (vault: vault/vault:Vault, fromPlugins?: readonly { name: string; source: string; }[]) => Promise<publish/siteBlocks:BlockChoice[]>
interface BuildCache
  gen: number
  docs: Map<string, { doc: markdown/ast:MarkdownDocument; gen: number; }>
  drawn: WeakMap<markdown/ast:MarkdownDocument, Map<string, Drawn>>
  data?: publish/siteData:DataCache | undefined
interface BuildOptions
  themes?: theme/core:Theme[] | undefined
  mermaid?: ((src: string) => Promise<string>) | undefined
  images?: publish/fingerprint:ImageSizer | undefined
  cards?: publish/socialCards:CardRaster | undefined
  only?: ReadonlySet<string> | undefined
  components?: readonly { name: string; source: string; }[] | undefined
  looks?: readonly publish/siteStyle:OwnTemplate[] | undefined
  cache?: publish/renderCache:BuildCache | undefined
  changedAt?: ReadonlyMap<string, number> | undefined
  firstPaint?: boolean | undefined
  now?: Date | undefined
  dataToken?: ((name: string) => string | null) | undefined
function buildSite: (vault: vault/vault:Vault, config: publish/config:SiteConfig, opts?: publish/buildTypes:BuildOptions) => Promise<publish/buildTypes:BuiltSite>
interface BuiltSite
  files: Map<string, Uint8Array<ArrayBufferLike>>
  pages: publish/templates:Page[]
  warnings: string[]
  connect?: string[] | undefined
  live?: Record<string, { file: string; source: string; plugin: boolean; }> | undefined
  demos?: Map<string, string> | undefined
type CardRaster = publish/socialCards:CardRaster
function cardSvg: (o: { title: string; site: string; date: string | null; theme: theme/core:Theme; font: string; }) => string
function checkStyle: (template: unknown, style: unknown, own?: readonly publish/siteStyle:OwnTemplate[]) => string[]
function checkTemplate: (id: string, data: unknown) => string[]
function collectionTable: (src: string, ctx: bases/base:BaseContext, pageUrl: (path: string) => string | null) => string | null
const createBuildCache: () => publish/renderCache:BuildCache
function deckHtml: (title: string, slides: string[], layouts: publish/slides:Slide["layout"][], labels: string[]) => string
const DEFAULT_SITE: publish/config:SiteConfig
const fieldRule: (f: publish/styleFields:StyleField) => publish/siteStyle:Rule
const fieldValue: (s: publish/siteStyle:SiteStyle, f: publish/styleFields:StyleField) => string | number
function fingerprint: (files: Map<string, Uint8Array>, pages: publish/templates:Page[], sizer?: publish/fingerprint:ImageSizer, siteUrl?: string, firstPaint?: { deferMode: boolean; }) => Promise<{ renamed: Map<string, string>; }>
function fitSlide: (body: HTMLElement) => number
const FONT_STACKS: { readonly sans: string; readonly system: string; readonly serif: string; readonly book: string; readonly mono: string; }
const formEmbedPath: (f: publish/forms:FormSpec) => string
interface FormField
  name: string
  label: string
  type: "text" | "email" | "long" | "checkbox" | "choice"
  required: boolean
  options: string[]
interface FormSpec
  id: string
  title: string
  folder: string
  fields: publish/forms:FormField[]
  button: string
  thanks: string
  align?: "left" | "center" | "right" | "full" | undefined
  page?: string | undefined
function hash10: (data: Uint8Array) => Promise<string>
function httpCareers: (request: (path: string, init?: RequestInit) => Promise<Response>) => { list: (siteId: string) => Promise<{ id: string; jobId: string; jobTitle: string; name: string; email: string; phone: string; links: string; answers: { question: string; answer: string; }[]; resume: { name: string; type: string; size: number; } | null; createdAt: number; }[]>; resume(siteId: string, id: string): Promise<Uint8Array>; remove(siteId: string, id: string): Promise<void>; linkVault(siteId: string, vaultId: string | null): Promise<void>; teamSite: (vaultId: string) => Promise<{ site: { id: string; slug: string; title: string; } | null; }>; }
function httpForms: (request: (path: string, init?: RequestInit) => Promise<Response>) => { list: (siteId: string) => Promise<{ id: string; form: { id: string; title: string; folder: string; fields: { name: string; label: string; type: "text" | "email" | "long" | "checkbox" | "choice"; required: boolean; options: string[]; }[]; thanks: string; }; values: Record<string, string>; createdAt: number; }[]>; remove(siteId: string, id: string): Promise<void>; }
function httpNewsletter: (request: (path: string, init?: RequestInit) => Promise<Response>) => { info: (siteId: string) => Promise<{ counts: { active: number; pending: number; unsubscribed: number; }; subscribers: { id: string; email: string; status: "pending" | "active" | "unsubscribed"; createdAt: number; confirmedAt: number | null; }[]; issues: { id: string; subject: string; path: string | null; url: string | null; sentAt: number; recipients: number; sent: number; failed: number; done: boolean; }[]; }>; remove(siteId: string, subscriberId: string): Promise<void>; test(siteId: string, mail: publish/remote:IssueMail): Promise<{ to: string; }>; resendConfirmation(email: string): Promise<void>; send(siteId: string, mail: publish/remote:IssueMail, again?: boolean): Promise<{ id: string; subject: string; path: string | null; url: string | null; sentAt: number; recipients: number; sent: number; failed: number; done: boolean; }>; }
function httpSites: (request: (path: string, init?: RequestInit) => Promise<Response>, baseUrl: string) => { list(): Promise<publish/remote:RemoteSite[]>; overview: () => Promise<{ sites: { id: string; slug: string; title: string; visibility: "public" | "link" | "invitestringCNAME" | "TXTstringpublic" | "link" | "invitestringCNAME" | "TXTstringpublic" | "link" | "invitestringCNAME" | "TXTstringpublic" | "link" | "invitestringCNAME" | "TXTstringCNAME" | "TXTstringCNAME" | "TXTstringCNAME" | "TXT"; name: string; value: string; }[]; addresses: string[]; }>; removeDomain(id: string): Promise<void>; setWebhook: (id: string, url: string) => Promise<{ url: string; secret: string; }>; webhook: (id: string) => Promise<{ url: string; secret: string; } | null>; removeWebhook(id: string): Promise<void>; testWebhook(id: string): Promise<void>; notifications: (id: string) => Promise<{ email: boolean; }>; setNotifications: (id: string, patch: { email: boolean; }) => Promise<{ email: boolean; }>; stats: (id: string, days: number) => Promise<{ days: { day: string; views: number; visitors: number; }[]; totals: { views: number; visitors: number; }; pages: { path: string; views: number; }[]; referrers: { host: string; views: number; }[]; forms?: { id: string; title: string; views: number; responses: number; }[] | undefined; }>; url(site: publish/remote:RemoteSite): string; }
const IMAGE_WIDTHS: number[]
type ImageSizer = publish/fingerprint:ImageSizer
interface ImageVariant
  width: number
  data: Uint8Array<ArrayBufferLike>
  type: string
function importedSiteConfig: (result: import/index:ImportResult, dest: string) => publish/config:SiteConfig | null
function isDeck: (fm: markdown/frontmatter:Frontmatter) => boolean
interface IssueMail
  subject: string
  html: string
  text: string
  url: string
  path: string
function itemKey: (path: string, id?: unknown) => Promise<string>
interface Job
  id: string
  title: string
  team: string
  location: string
  employment: string
  salary: string
  open: boolean
  questions: string[]
  apply: boolean
function jobFrom: (fm: Record<string, unknown>, folder: string, url: string, title: string) => publish/careers:Job | null
function languageName: (code: string) => string
function mathToMathml: (tex: string, display: boolean) => string
function migrateDocs: (vault: vault/vault:Vault, files: import/index:InputFile[], opts?: { folder?: string; }) => Promise<publish/migrate:Migration>
interface Migration
  dest: string
  result: import/index:ImportResult
  configured: boolean
  site: publish/buildTypes:BuiltSite | null
  report: string
type NewsletterInfo = { counts: { active: number; pending: number; unsubscribed: number; }; subscribers: { id: string; email: string; status: "pending" | "active" | "unsubscribed"; createdAt: number; confirmedAt: number | null; }[]; issues: { id: string; subject: string; path: string | null; url: string | null; sentAt: number; recipients: number; sent: number; failed: number; done: boolean; }[]; }
interface OwnTemplate
  id: string
  name: string
  help: string
  base?: "index" | "hatch" | "quiet" | "essay" | "compact" | undefined
  style: Partial<publish/siteStyle:SiteStyle>
interface Page
  path: string
  url: string
  title: string
  description: string
  date: string | null
  tags: string[]
  folder: string
  cover: string | null
  card?: string | undefined
  video?: string | undefined
  order: number
  sortTitle?: string | undefined
  html: string
  headings: text/html:Heading[]
  kind: "post" | "page" | "project"
  job?: publish/careers:Job | undefined
  deck?: string | undefined
  noindex?: boolean | undefined
  lead?: string | undefined
  landing?: { label: string; url: string; }[] | undefined
  blank?: boolean | undefined
  htmlFile?: string | undefined
  hide?: string[] | undefined
  unlisted?: boolean | undefined
  navLabel?: string | undefined
  navIcon?: publish/navIcon:NavIcon | undefined
  method?: string | undefined
function pageAsEmail: (page: publish/templates:Page, siteUrl: string) => { subject: string; html: string; text: string; url: string; path: string; }
function parseField: (spec: string) => publish/forms:FormField | null
function parseForm: (src: string, fallbackId: string) => publish/forms:FormSpec | null
function pluginLooks: (looks: readonly publish/siteStyle:OwnTemplate[], ids: readonly string[]) => publish/siteStyle:OwnTemplate[]
const PREVIEW_ORIGIN: "https://preview.invalid"
type PreviewMessage = publish/preview:PreviewMessage
function previewPage: (files: ReadonlyMap<string, Uint8Array>, path: string, o?: { pick?: boolean; }) => string
function previewPagePath: (files: ReadonlyMap<string, Uint8Array>, path: string) => string | null
type PreviewPart = publish/preview:PreviewPart
function readSiteConfig: (vault: vault/vault:Vault) => Promise<publish/config:SiteConfig | null>
function readSiteTemplates: (vault: Pick<vault/vault:Vault, "fs">) => Promise<{ templates: publish/siteStyle:OwnTemplate[]; problems: string[]; ids: string[]; }>
type RemoteApplication = { id: string; jobId: string; jobTitle: string; name: string; email: string; phone: string; links: string; answers: { question: string; answer: string; }[]; resume: { name: string; type: string; size: number; } | null; createdAt: number; }
class RemoteError
  new(status: number, message: string, code: string, body: Record<string, unknown>) => api/client:ApiFailure
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  readonly status: number
  readonly code: string
  readonly body: Record<string, unknown>
  retryable: boolean
  requestId: string | null
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
type RemoteSite = { id: string; slug: string; title: string; visibility: "public" | "link" | "invitestringCNAME" | "TXT"; name: string; value: string; }[]; addresses: string[]; } | null | undefined; webhook?: { url: string; } | null | undefined; }
type RemoteSubmission = { id: string; form: { id: string; title: string; folder: string; fields: { name: string; label: string; type: "text" | "email" | "long" | "checkbox" | "choice"; required: boolean; options: string[]; }[]; thanks: string; }; values: Record<string, string>; createdAt: number; }
function remoteVotes: (request: (path: string, init?: RequestInit) => Promise<Response>, siteId: string) => Promise<Record<string, number>>
function resolveStyle: (template: unknown, style: unknown, own?: readonly publish/siteStyle:OwnTemplate[]) => publish/siteStyle:SiteStyle | null
function saveSiteTemplate: (vault: Pick<vault/vault:Vault, "fs">, t: { id?: string; name: string; help?: string; base?: publish/siteStyle:TemplateId; style: Partial<publish/siteStyle:SiteStyle>; }, taken?: readonly string[]) => Promise<string>
function selectNotes: (notes: vault/noteIndex:NoteMeta[], config: publish/config:SiteConfig) => vault/noteIndex:NoteMeta[]
const SITE_TEMPLATES_DIR: ".hatch/site-templates"
interface SiteConfig
  title: string
  kind: publish/templates:SiteKind
  description?: string | undefined
  author?: string | undefined
  folders?: string[] | undefined
  home?: string | undefined
  theme?: { light?: string; dark?: string; } | undefined
  url?: string | undefined
  languages?: string[] | undefined
  words?: Record<string, Record<string, string>> | undefined
  hosted?: string | undefined
  newsletter?: boolean | undefined
  columns?: string[] | undefined
  ideas?: boolean | undefined
  updates?: boolean | undefined
  retention?: number | undefined
  logo?: string | undefined
  logoDark?: string | undefined
  accent?: string | undefined
  links?: { label: string; url: string; primary?: boolean; }[] | undefined
  transitions?: boolean | undefined
  cards?: boolean | undefined
  image?: string | undefined
  tabs?: boolean | undefined
  variants?: string[] | undefined
  parts?: Partial<Record<"toc" | "posts" | "pager" | "copyPage" | "pageSteps" | "breadcrumb", string | boolean>> | undefined
  docsAt?: string | undefined
  landing?: publish/config:DocsLanding | undefined
  editUrl?: string | undefined
  lastUpdated?: boolean | undefined
  favicon?: string | false | undefined
  css?: string | undefined
  slots?: { header?: string; footer?: string; post?: string; } | undefined
  footer?: { links?: { label: string; url: string; }[]; credit?: boolean; copyright?: boolean; } | undefined
  redirects?: { from: string; to: string; }[] | undefined
  api?: boolean | undefined
  skill?: boolean | publish/agentSkill:SkillConfig | undefined
  openapi?: publish/apiReference:ApiReferenceConfig | publish/apiReference:ApiReferenceConfig[] | undefined
  template?: (string & {}) | "index" | "hatch" | "quiet" | "essay" | "compact" | undefined
  style?: Partial<publish/siteStyle:SiteStyle> | undefined
  announcement?: publish/announce:Announcement | undefined
  popup?: publish/announce:Popup | undefined
type SiteDomain = { domain: string; verified: boolean; proof: boolean | null; pointing: boolean | null; checkedAt: number | null; records: { type: "CNAME" | "TXT"; name: string; value: string; }[]; addresses: string[]; }
type SiteFeatures = { private: boolean; invites: boolean; newsletter: boolean; careers: boolean; domains: boolean; analytics: boolean; notify: boolean; }
type SiteKind = publish/templates:SiteKind
function siteLanguages: (config: Pick<publish/config:SiteConfig, "languages">) => string[]
type SiteNotify = { email: boolean; }
type SiteStats = { days: { day: string; views: number; visitors: number; }[]; totals: { views: number; visitors: number; }; pages: { path: string; views: number; }[]; referrers: { host: string; views: number; }[]; forms?: { id: string; title: string; views: number; responses: number; }[] | undefined; }
interface SiteStyle
  font: { body: string; headings: string; }
  size: number
  leading: number
  width: number
  scale: number
  headingWeight: number
  space: number
  radius: number
  align: "left" | "center"
  header: "none" | "bar" | "plain" | "stacked"
  headerAlign: "left" | "center"
  tagline: string
  logoSize: number
  logoShape: "square" | "round"
  hero: "show" | "hide"
  posts: "table" | "list" | "stacked" | "rows" | "years" | "columns" | "grid"
  postDate: "side" | "under"
  rowLines: "show" | "hide"
  postsLabel: string
  labels: "strong" | "heading" | "quiet" | "side"
  footer: "bar" | "plain"
  nav: "show" | "hide"
  search: "show" | "hide"
  themeToggle: "show" | "hide"
  dates: "show" | "hide"
  readingTime: "show" | "hide"
  views: "show" | "hide"
  related: "show" | "hide"
  backlinks: "show" | "hide"
  dropCap: "show" | "hide"
  pager: "cards" | "plain" | "hide"
  toc: "inline" | "hide" | "side" | "float" | "rail"
  hover: "none" | "list" | "underline" | "dim"
  links: "plain" | "underline" | "subtle"
  italic: "normal" | "serif"
  code: "fill" | "outline"
  colors?: { light?: Palette; dark?: Palette; } | undefined
  fonts?: FontFile[] | undefined
  type?: Partial<Record<"label" | "title" | "code" | "body" | "h2" | "h3" | "meta" | "nav" | "homeBody" | "brand" | "tagline" | "postTitle" | "postDesc", publish/siteStyle:TypeStyle>> | undefined
type SiteWebhook = { url: string; secret: string; }
interface SizedImage
  width: number
  height: number
  variants: publish/fingerprint:ImageVariant[]
interface Slide
  blocks: markdown/ast:Block[]
  notes: markdown/ast:Block[]
  part: number
  layout: "title" | "split" | "quote" | "content"
const SLIDES_CSS: string
function slideTitle: (s: publish/slides:Slide) => string
function splitSlides: (blocks: markdown/ast:Block[]) => publish/slides:Slide[]
function stripComments: (md: string) => string
const STYLE_FIELDS: readonly publish/styleFields:StyleField[]
const STYLE_GROUPS: readonly publish/styleFields:StyleGroup[]
interface StyleField
  key: "views" | "links" | "size" | "code" | "toc" | "posts" | "pager" | "search" | "footer" | "header" | "nav" | "align" | "width" | "italic" | "tagline" | "leading" | "scale" | "headingWeight" | "space" | "radius" | "headerAlign" | "logoSize" | "logoShape" | "hero" | "postDate" | "rowLines" | "postsLabel" | "labels" | "themeToggle" | "dates" | "readingTime" | "related" | "backlinks" | "dropCap" | "hover" | "font.body" | "font.headings"
  group: publish/styleFields:StyleGroup
  label: string
  part?: string | undefined
  step?: number | undefined
  unit?: string | undefined
  choices?: Record<string, string> | undefined
  asks: string[]
type StyleGroup = publish/styleFields:StyleGroup
function styleGuide: () => string
type StyleKey = "views" | "links" | "size" | "code" | "toc" | "posts" | "pager" | "search" | "footer" | "header" | "nav" | "align" | "width" | "italic" | "tagline" | "leading" | "scale" | "headingWeight" | "space" | "radius" | "headerAlign" | "logoSize" | "logoShape" | "hero" | "postDate" | "rowLines" | "postsLabel" | "labels" | "themeToggle" | "dates" | "readingTime" | "related" | "backlinks" | "dropCap" | "hover"
interface Template
  id: "index" | "hatch" | "quiet" | "essay" | "compact"
  name: string
  help: string
  style: Partial<publish/siteStyle:SiteStyle>
const TEMPLATE_IDS: readonly ["hatch", "quiet", "index", "essay", "compact"]
function templateId: (name: string, taken?: readonly string[]) => string
type TemplateId = "index" | "hatch" | "quiet" | "essay" | "compact"
const TEMPLATES: publish/siteStyle:Template[]
function tocBlock: (headings: readonly text/html:Heading[], variant: Exclude<publish/siteStyle:SiteStyle["toc"], "hide">) => string
const tocHeadings: (headings: readonly text/html:Heading[]) => text/html:Heading[]
function translationOf: (path: string, codes: readonly string[], folders: readonly string[]) => { of: string; code: string; } | null
const TYPE_ROLES: readonly ["title", "h2", "h3", "body", "homeBody", "brand", "tagline", "nav", "label", "meta", "postTitle", "postDesc", "code"]
type TypeRole = "label" | "title" | "code" | "body" | "h2" | "h3" | "meta" | "nav" | "homeBody" | "brand" | "tagline" | "postTitle" | "postDesc"
interface TypeStyle
  font?: string | undefined
  size?: number | undefined
  weight?: number | undefined
  tracking?: number | undefined
  leading?: number | undefined
  color?: "text" | "muted" | "faint" | "accent" | undefined
  case?: "none" | "upper" | "lower" | undefined
  italic?: boolean | undefined
type Visibility = "public" | "link" | "invite"
const WORD_LANGUAGES: string[]
function writeSiteConfig: (vault: vault/vault:Vault, config: publish/config:SiteConfig) => Promise<void>
```

## ./style

```ts
function checkStyle: (template: unknown, style: unknown, own?: readonly publish/siteStyle:OwnTemplate[]) => string[]
function readSiteTemplates: (vault: Pick<vault/vault:Vault, "fs">) => Promise<{ templates: publish/siteStyle:OwnTemplate[]; problems: string[]; ids: string[]; }>
function styleGuide: () => string
const TEMPLATES: publish/siteStyle:Template[]
```
