# @hatchmd/markdown public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/markdown

```ts
function addToSection: (text: string, heading: string, add: string) => { text: string; created: boolean; }
const AUDIO_EXTS: readonly ["mp3", "m4a", "wav", "ogg", "oga", "flac"]
type Block = markdown/ast:Block
interface Callout
  kind: string
  title: string
  fold: "" | "-" | "+"
function canonicalize: (src: string) => string
function canSetField: (raw: string | null, key: string) => boolean
function coerceProperty: (value: markdown/frontmatter:FrontmatterValue | undefined, type: markdown/properties:PropertyType) => { value: markdown/frontmatter:FrontmatterValue; ok: boolean; }
function escapeText: (text: string, atLineStart: boolean) => string
function extOf: (path: string) => string
const fileKind: (path: string) => markdown/files:FileKind
type FileKind = markdown/files:FileKind
function formatImageLabel: (label: markdown/imageLabel:ImageLabel, kind: "alt" | "alias") => string | null
function formatLinkTarget: (t: Partial<markdown/links:LinkTarget> & { path: string; }) => string
type Frontmatter = markdown/frontmatter:Frontmatter
class FrontmatterEditError
  new(key: string) => markdown/frontmatter:FrontmatterEditError
  static captureStackTrace: (targetObject: object, constructorOpt?: Function) => void
  static prepareStackTrace: (err: Error, stackTraces: NodeJS.CallSite[]) => any
  static stackTraceLimit: number
  readonly key: string
  name: string
  message: string
  stack?: string | undefined
  cause?: unknown
type FrontmatterValue = markdown/frontmatter:FrontmatterValue
function headingId: (text: string) => string
const IMAGE_EXTS: readonly ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"]
type ImageAlign = markdown/imageLabel:ImageAlign
interface ImageLabel
  text: string
  align: markdown/imageLabel:ImageAlign | null
  width: number | null
  height?: number | null | undefined
function inferPropertyType: (value: markdown/frontmatter:FrontmatterValue | undefined) => markdown/properties:PropertyType
type Inline = markdown/ast:Inline
const isAudio: (path: string) => boolean
const isImage: (path: string) => boolean
function isImageRow: (parts: markdown/imageRow:RowPart[]) => boolean
const isRaster: (path: string) => boolean
const isVideo: (path: string) => boolean
function linkLabel: (t: Pick<markdown/links:LinkTarget, "path" | "heading" | "alias">) => string
interface LinkTarget
  path: string
  heading: string | null
  block: string | null
  alias: string | null
  width: number | null
  height: number | null
interface ListItem
  checked: boolean | null
  children: markdown/ast:Block[]
type Mark = markdown/ast:Mark
interface MarkdownDocument
  frontmatter: string | null
  blocks: markdown/ast:SourceBlock[]
  trailing: string
const mimeType: (path: string) => string | null
function parseBlocks: (text: string) => markdown/ast:Block[]
function parseDocument: (src: string) => markdown/ast:MarkdownDocument
function parseFrontmatter: (raw: string | null) => markdown/frontmatter:Frontmatter
function parseImageLabel: (label: string | null | undefined, kind?: "alt" | "alias") => markdown/imageLabel:ImageLabel
function parseInline: (src: string, marks?: markdown/ast:Mark[]) => markdown/ast:Inline[]
function parseLinkTarget: (raw: string) => markdown/links:LinkTarget
function parsePropertyTypes: (json: string | null) => markdown/properties:PropertyTypes
const PROPERTY_TYPES_PATH: ".obsidian/types.json"
function propertyType: (key: string, value: markdown/frontmatter:FrontmatterValue | undefined, declared?: markdown/properties:PropertyTypes) => markdown/properties:PropertyType
type PropertyType = markdown/properties:PropertyType
type PropertyTypes = markdown/properties:PropertyTypes
function reviseSource: (src: string, fresh: string) => string
function rowPart: (n: { type: string; src?: string; target?: string; embed?: boolean; text?: string; }) => markdown/imageRow:RowPart
type RowPart = markdown/imageRow:RowPart
function serializeBlock: (block: markdown/ast:Block) => string
function serializeDocument: (doc: markdown/ast:MarkdownDocument) => string
function serializeInline: (nodes: markdown/ast:Inline[]) => string
function setFrontmatterField: (raw: string | null, key: string, value: markdown/frontmatter:FrontmatterValue | undefined) => string | null
function setPropertyType: (json: string | null, key: string, type: markdown/properties:PropertyType | undefined) => string | null
interface SourceBlock
  block: markdown/ast:Block
  src: string
  gap: string
function stringifyFrontmatter: (data: markdown/frontmatter:Frontmatter) => string
type TableAlign = markdown/ast:TableAlign
const VIDEO_EXTS: readonly ["mp4", "m4v", "mov", "webm", "ogv"]
```
