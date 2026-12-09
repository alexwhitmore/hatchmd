# @hatchmd/text public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/text

```ts
function blocksToText: (blocks: markdown/ast:Block[]) => string
type DiffLine = text/diff:DiffLine
function diffLines: (a: string, b: string) => text/diff:DiffLine[]
function diffWords: (a: string, b: string) => { kind: "same" | "add" | "del"; text: string; }[]
function emailHtml: (html: string, pageUrl: string) => string
const esc: (s: string) => string
function foldDiff: (lines: text/diff:DiffLine[], context?: number) => (text/diff:DiffLine | { kind: "fold"; count: number; })[]
interface Heading
  level: number
  text: string
  id: string
function htmlToText: (html: string) => string
function inlineText: (items: markdown/ast:Inline[]) => string
function markdownToHtml: (markdown: string, hooks?: RenderHooks) => { html: string; headings: Heading[]; }
function markdownToText: (markdown: string) => string
function mergeText: (base: string, ours: string, theirs: string) => string | null
const PLAIN_HOOKS: RenderHooks
function renderBlocks: (blocks: markdown/ast:Block[], h: RenderHooks, headings?: Heading[], ids?: Map<string, number>) => string
interface RenderHooks
  link: (target: string) => string | null
  asset: (src: string) => string | null
  frame?: ((src: string) => string | null) | undefined
  embed?: ((target: string) => string | null) | undefined
  math: (tex: string, display: boolean) => string
  mermaid?: ((src: string) => string | null) | undefined
  form?: ((src: string) => string | null) | undefined
  data?: ((url: string, spec: blocks/liveData:DataSpec) => blocks/liveData:DataValues | blocks/liveData:DataProblem | null | undefined) | undefined
  liveMarks?: boolean | undefined
  base?: ((src: string) => string | null) | undefined
  webEmbeds?: "link" | "frame" | undefined
  videos?: "name" | "player" | undefined
  remoteImages?: "link" | "show" | undefined
  collection?: ((target: string, o: { view: string | null; x: string | null; y: string | null; aggregate: string | null; }) => { labels: string[]; series: { title: string; data: number[]; }[]; } | string) | undefined
  pages?: ((folder: string, depth: number) => blocks/pageTree:PageNode[] | string) | undefined
  packageTabs?: boolean | undefined
  readers?: boolean | undefined
function renderInline: (all: markdown/ast:Inline[], h: RenderHooks) => string
function safeUrl: (u: string) => boolean
function sanitizeHtml: (html: string, o?: { remoteImages?: "show" | "link"; asset?: (src: string) => string | null; layout?: boolean; root?: string; }) => string
function sectionOf: (blocks: markdown/ast:Block[], hash: string | undefined) => markdown/ast:Block[] | null
const slugify: (s: string) => string
```
