# @hatchmd/blocks public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/blocks

```ts
function actionProblem: (tag: string, raw: string, attrs: readonly string[]) => string | null
function addPictures: (def: blocks/defs:BlockDef | undefined, source: string, pictures: string[]) => string | null
const allBlocks: () => readonly blocks/defs:BlockDef[]
function axisTexts: (labels: readonly string[], buckets: readonly blocks/axisLabels:ChartBucket[], band: (box: number) => number, only?: (k: number) => boolean) => { text: string; cls: string; }[][]
const BASES_CHART_BUCKETS: readonly blocks/axisLabels:ChartBucket[]
const blockDef: (name: string) => blocks/defs:BlockDef | undefined
interface BlockDef
  name: string
  title: string
  doc: string
  glyph: string
  keywords: string
  body?: "yaml" | "tabs" | "markdown" | undefined
  marker?: string | undefined
  keys: blocks/defs:KeySpec[]
  example: string
  custom?: blocks/custom:CustomPart | undefined
  syntax?: string | undefined
const BLOCKS: blocks/defs:BlockDef[]
const BLOCKS_CSS: string
const BLOCKS_JS: string
interface Chapter
  time: number
  title: string
const CHART_BUCKETS: readonly blocks/axisLabels:ChartBucket[]
const CHART_COLORS: readonly ["default", "blue", "green", "yellow", "purple", "pink", "teal", "gray"]
type ChartBucket = blocks/axisLabels:ChartBucket
function chartData: (d: yaml/index:YamlMap) => { spec: blocks/liveData:DataSpec; url: string; titles: string[]; } | string
const CHARTS_JS: string
function checkComponent: (path: string, source: string, o?: blocks/custom:ReadOptions) => { def: blocks/defs:BlockDef | null; errors: string[]; warnings: string[]; }
function claims: (name: string, src: string) => boolean
function codeFrame: (source: string, line: number, around?: number) => blocks/codeFrame:FrameLine[]
function codeFrameText: (frame: blocks/codeFrame:FrameLine[]) => string
function columnShare: (title: string) => number
function complete: (name: string, src: string, offset: number, explicit?: boolean) => blocks/complete:Completion | null
function completeBlockName: (typed: string) => blocks/complete:Suggestion[]
interface Completion
  from: number
  to: number
  items: blocks/complete:Suggestion[]
const COMPONENT_RULES: string
const componentFile: (path: string) => string | null
function componentGuide: (names?: string[]) => string
function componentMakingGuide: () => string
const COMPONENTS_DIR: ".hatch/components"
const COPY_JS: string
const customBlocks: () => readonly blocks/defs:BlockDef[]
const customBlocksCss: () => string
const customPart: (def: blocks/defs:BlockDef | undefined) => blocks/custom:CustomPart | undefined
interface CustomPart
  file: string
  error: string | null
  template: blocks/custom:TNode[]
  css: string
  part?: "toc" | "posts" | "pager" | "landing" | undefined
  data?: blocks/liveData:DataSpec | undefined
  source?: { text: string; plugin: boolean; } | undefined
  owner?: string | undefined
  more?: { key: string; step: number; } | undefined
const customVersion: number
function cutToFit: (text: string, room: number, size: number) => string | null
const DATA_EVERY: Readonly<Record<string, number>>
const DATA_LIMITS: { bytes: number; timeout: number; url: number; text: number; }
const DATA_TYPES: readonly blocks/defs:KeyType[]
const dataKey: (url: string, spec: blocks/liveData:DataSpec) => string
interface DataKey
  from: string
  itemKeys?: blocks/liveData:DataKey[] | undefined
  first?: number | undefined
  last?: number | undefined
  max?: number | undefined
  name: string
  type: blocks/defs:KeyType
  doc: string
  required?: boolean | undefined
  values?: readonly string[] | undefined
  listValues?: { label: string; doc: string; }[] | undefined
  default?: string | undefined
interface DataProblem
  problem: string
interface DataSpec
  url: string
  host: string
  source?: boolean | undefined
  owner?: string | undefined
  every: number
  keys: blocks/liveData:DataKey[]
  token?: string | undefined
function dataUrl: (spec: blocks/liveData:DataSpec, values: yaml/index:YamlMap, keys: blocks/defs:KeySpec[]) => string | null
interface DataValues
  values: yaml/index:YamlMap
  at: number
const DATE_PARTS: readonly string[]
function dateLabels: (labels: readonly string[]) => { axis: string[]; full: string[]; }
function dayNumber: (v: string) => number | null
const DEFAULT_PROMPT_APPS: string[]
interface Diagnostic
  line: number
  message: string
  severity: "error" | "warning"
interface DrawContext
  link: (raw: string) => string | null
  asset: (raw: string) => string | null
  id: string
  now?: Date | undefined
  pageAnchors?: boolean | undefined
  data?: ((url: string, spec: blocks/liveData:DataSpec) => blocks/liveData:DataValues | blocks/liveData:DataProblem | null | undefined) | undefined
  live?: boolean | undefined
  actions?: boolean | undefined
function drawCustom: (def: blocks/defs:BlockDef, data: yaml/index:YamlMap, ctx: blocks/custom:DrawContext) => string
const EMBED_ORIGINS: string[]
function errorLine: (source: string, message: string) => number | null
const EXAMPLE_COMPONENT: string
const FOLD_JS: string
const FORM_ALIGNS: readonly ["left", "center", "right", "full"]
const FORM_FIELD_TYPES: { label: string; doc: string; }[]
const formAlign: (v: unknown) => blocks/defs:FormAlign
type FormAlign = "left" | "center" | "right" | "full"
function formatTime: (s: number) => string
function frameCsp: (csp: string, origin?: string) => string
interface FrameLine
  n: number
  text: string
  at: boolean
const isSitePart: (v: unknown) => v is blocks/siteParts:SitePart
const ITEMS_PARTS: readonly string[]
const KEY_TYPES: readonly blocks/defs:KeyType[]
interface KeySpec
  name: string
  type: blocks/defs:KeyType
  doc: string
  required?: boolean | undefined
  values?: readonly string[] | undefined
  itemKeys?: blocks/defs:KeySpec[] | undefined
  listValues?: { label: string; doc: string; }[] | undefined
  default?: string | undefined
type KeyType = blocks/defs:KeyType
function labelSteps: (labels: readonly string[], buckets: readonly blocks/axisLabels:ChartBucket[], band: (box: number) => number) => number[]
function labelWidth: (text: string, size: number) => number
function linkUrl: (raw: string, ctx: Pick<blocks/render:RenderContext, "link">) => string | null
const LIVE_BLOCK: RegExp
const LIVE_BLOCKS_PER_PAGE: 50
const LIVE_CLOSE: "<!--/hb-live-->"
const LIVE_MANIFEST: "_live.json"
const LIVE_PAGE_BYTES: 2000000
const LIVE_PER_PAGE: 10
function liveChart: (d: yaml/index:YamlMap, id: string, got: blocks/liveData:DataValues | null | undefined) => string
type LiveComponents = blocks/liveRedraw:LiveComponents
interface LiveMark
  c: string
  v: yaml/index:YamlMap
  id: string
  l: Record<string, string>
  t: number
const liveOpen: (m: blocks/liveData:LiveMark) => string
type LiveValues = blocks/liveRedraw:LiveValues
function loadData: (url: string, spec: blocks/liveData:DataSpec, o?: blocks/liveData:LoadOptions) => Promise<yaml/index:YamlMap | null>
interface LoadOptions
  fetch?: { (input: RequestInfo | URL, init?: RequestInit): Promise<Response>; (input: string | URL | Request, init?: RequestInit): Promise<Response>; } | undefined
  token?: string | null | undefined
  timeout?: number | undefined
  headers?: Record<string, string> | undefined
function loadSketch: () => Promise<void>
const MAX_COLUMNS: 4
const MAX_COMPONENTS: 50
const MORE_JS: string
const moreRow: (step: number, total: number) => string
const moreShown: (box: Element) => number
const NUMBER_PARTS: readonly string[]
function onCustomBlocks: (fn: () => void) => () => void
interface PageNode
  title: string
  link: string | null
  description?: string | undefined
  children: blocks/pageTree:PageNode[]
function pageTree: (notes: blocks/pageTree:TreeNote[], folder: string, depth: number, self?: string) => blocks/pageTree:PageNode[]
function parseBlock: (name: string, src: string) => blocks/check:Parsed
function parseChapters: (text: string) => blocks/videoText:Chapter[]
interface Parsed
  data: yaml/index:YamlMap
  tabs: blocks/check:Tab[]
  diagnostics: blocks/check:Diagnostic[]
function parseSketch: (src: string) => blocks/sketchParse:Sketch
function parseSource: (address: string) => { plugin: string; name: string; params: Record<string, string>; } | null
function parseTime: (t: string) => number | null
function parseWith: (def: blocks/defs:BlockDef, src: string) => blocks/check:Parsed
function partProblem: (raw: unknown, keys: readonly blocks/defs:KeySpec[]) => string | null
function pickData: (spec: blocks/liveData:DataSpec, json: unknown) => yaml/index:YamlMap
function pictureSlot: (def: blocks/defs:BlockDef | undefined) => { list: string; key: string; } | { key: string; } | null
function pluginComponents: (components: readonly { name: string; source: string; }[] | undefined, files: readonly { path: string; }[]) => { path: string; text: string; }[]
const POSTS_SLOT: RegExp
const PROMPT_APPS: readonly blocks/promptLinks:PromptApp[]
const promptApp: (id: string) => blocks/promptLinks:PromptApp | undefined
interface PromptApp
  id: string
  label: string
  app: boolean
  maxLink: number
  link: (prompt: string) => string
function publicHost: (host: string) => boolean
function readComponent: (path: string, source: string, o?: blocks/custom:ReadOptions) => { def: blocks/defs:BlockDef | null; error: string | null; }
interface ReadComponent
  file: string
  def: blocks/defs:BlockDef | null
  error: string | null
  frame?: blocks/codeFrame:FrameLine[] | undefined
function readComponents: (files: { path: string; text: string | null; }[], o?: blocks/custom:ReadOptions) => blocks/custom:ReadComponent[]
function readData: (raw: yaml/index:YamlValue | undefined, keys: blocks/defs:KeySpec[], plugin?: boolean) => blocks/liveData:DataSpec
function readLiveMark: (s: string) => blocks/liveData:LiveMark | null
interface ReadOptions
  reserved?: ((name: string) => boolean) | undefined
  plugin?: boolean | undefined
function redrawKeepingMore: (out: HTMLElement, html: string) => void
function redrawLive: (html: string, components: blocks/liveRedraw:LiveComponents, values: blocks/liveRedraw:LiveValues) => Promise<string | null>
function renderBlock: (name: string, src: string, ctx: blocks/render:RenderContext) => string
interface RenderContext
  link: (target: string) => string | null
  markdown: (text: string, outline?: boolean) => string
  headings: { level: number; text: string; id: string; }[]
  id: string
  heading?: ((text: string) => { id: string; level: number; }) | undefined
  form?: ((src: string) => string | null) | undefined
  asset?: ((src: string) => string | null) | undefined
  frame?: ((src: string) => string | null) | undefined
  now?: Date | undefined
  pages?: ((folder: string, depth: number) => blocks/pageTree:PageNode[] | string) | undefined
  data?: ((url: string, spec: blocks/liveData:DataSpec) => blocks/liveData:DataValues | blocks/liveData:DataProblem | null | undefined) | undefined
  live?: boolean | undefined
  actions?: boolean | undefined
  collection?: ((target: string, o: { view: string | null; x: string | null; y: string | null; aggregate: string | null; }) => { labels: string[]; series: { title: string; data: number[]; }[]; } | string) | undefined
function safeComponentUrl: (u: string, kind: "href" | "src") => boolean
const sameTab: (title: string, name: string) => boolean
function scopeCss: (name: string, css: string) => string
const SCROLL_JS: string
function setCustomBlocks: (list: blocks/defs:BlockDef[]) => void
function setFlag: (source: string, at: string, value: boolean) => string | null
function showMore: (box: Element, upto: number) => HTMLElement | null
function showTab: (root: HTMLElement, index: number) => void
const SITE_PARTS: { readonly toc: { readonly label: "On this page"; readonly help: "The list of a page’s headings"; readonly keys: { readonly title: "The words \"On this page\""; readonly items: "One per heading"; }; readonly items: { readonly title: "The heading’s words"; readonly link: "Its address, like #setup"; readonly level: "2 or 3"; }; }; readonly posts: { readonly label: "Post lists"; readonly help: string; readonly keys: { readonly items: "One per post, newest first"; }; readonly items: { readonly title: "The post’s title"; readonly link: "Its address"; readonly date: "Its date, like 2026-06-14 (may be empty)"; readonly description: "Its description (may be empty)"; readonly tags: "Its tags, a list"; }; }; readonly pager: { readonly label: "Older and Newer"; readonly help: "The links under a post to the posts before and after it"; readonly keys: { readonly prevTitle: "The older post’s title (empty on the oldest)"; readonly prevLink: "Its address"; readonly nextTitle: "The newer post’s title (empty on the newest)"; readonly nextLink: "Its address"; readonly title: "This page’s title"; readonly markdown: "This page as Markdown (docs sites only)stringHome page part"; readonly help: "A part of a docs home page, named in landing.parts"; readonly keys: { readonly title: "The site’s or home note’s title"; readonly description: "The home note’s description"; readonly actions: "The home note’s buttons"; readonly sections: "One per section of the docs"; readonly llms: "The address of llms.txt"; }; readonly items: { readonly label: "A button’s or section’s name"; readonly url: "Its address"; readonly text: "A section’s description"; readonly count: "How many pages a section holds"; }; }; }
type SitePart = "toc" | "posts" | "pager" | "landing"
interface Sketch
  nodes: blocks/sketchParse:SketchNode[]
  edges: SketchEdge[]
  direction: "right" | "auto" | "down"
  title: string
  animate: boolean
  problems: { line: number; message: string; severity: "error" | "warning"; }[]
const SKETCH_JS: string
const sketchProblems: (src: string) => { line: number; message: string; severity: "error" | "warning"; }[]
const SLIDES_GUIDE: string
const SOURCE_EVERY: Readonly<Record<string, number>>
const SOURCE_PREFIX: "source:"
interface Suggestion
  label: string
  insert: string
  doc: string
function syncScrollers: (root: HTMLElement) => void
interface Tab
  title: string
  body: string
const TABS_JS: string
function tabsHtml: (list: { title: string; html: string; }[], idPrefix: string, o?: { group?: boolean; sync?: string; open?: number; }) => string
const TEMPLATE_ARIA: ReadonlySet<string>
const TEMPLATE_ATTRS: ReadonlySet<string>
const TEMPLATE_TAGS: ReadonlySet<string>
const THEME_TOKENS: readonly string[]
type TNode = blocks/custom:TNode
function topKeyLines: (lines: string[]) => Map<string, number>
function treeFolder: (target: string, from: string, folders: readonly string[]) => string | null
interface TreeNote
  path: string
  title: string
  link: string | null
  description?: string | undefined
  order?: number | undefined
const VIDEO_CSS: string
const VIDEO_FILE: RegExp
const VIDEO_JS: string
function videoHtml: (src: string, o?: { title?: string; width?: number | null; chapters?: blocks/videoText:Chapter[]; }) => string
interface VideoOptions
  resumeKey?: string | null | undefined
  chapters?: blocks/videoText:Chapter[] | undefined
interface VideoPlayer
  setChapters: (chapters: blocks/videoText:Chapter[]) => void
  destroy: () => void
function videoType: (path: string) => string
function webEmbed: (raw: string) => blocks/web:WebEmbed | null
interface WebEmbed
  provider: string
  src: string
  aspect: number | null
  height: number | null
  label: string
function webEmbedHtml: (e: blocks/web:WebEmbed, title: string) => string
function webEmbedSize: (e: blocks/web:WebEmbed) => string
function wireCharts: (root: HTMLElement | Document) => () => void
function wireCopy: (root: Document) => void
function wireMore: (root: HTMLElement | Document) => () => void
function wireScrollers: (root: HTMLElement | Document) => () => void
function wireTabs: (root: HTMLElement | Document) => () => void
function withPluginComponents: (own: readonly blocks/custom:ReadComponent[], fromPlugins?: readonly { name: string; source: string; pluginId?: string; }[], o?: blocks/custom:ReadOptions) => blocks/defs:BlockDef[]
```

## ./video

```ts
interface VideoOptions
  resumeKey?: string | null | undefined
  chapters?: Chapter[] | undefined
interface VideoPlayer
  setChapters: (chapters: Chapter[]) => void
  destroy: () => void
function wireVideo: (box: HTMLElement, o?: VideoOptions) => VideoPlayer
function wireVideos: (root?: Document | HTMLElement) => void
```
