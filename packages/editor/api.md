# @hatchmd/editor public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/editor

```ts
function addPicturesToBlock: (view: prosemirror-view:EditorView, pos: number | null, pictures: string[]) => boolean
function anchorFor: (doc: prosemirror-model:Node, from: number, to: number) => editor/comments:CommentSelection | null
interface AskAi
  enabled?: (() => boolean) | undefined
  rewrite: (request: editor/extension:AskAiRequest, signal: AbortSignal) => AsyncIterable<string>
interface AskAiRequest
  instruction: string
  text: string
  before: string
  after: string
function askForVideo: (view: prosemirror-view:EditorView) => void
function blockFromPM: (node: prosemirror-model:Node) => markdown/ast:Block
const BlockHandles: editor/extension:Extension<{ moveBlock: (dir: -1 | 1) => prosemirror-state:Command; duplicateBlock: () => prosemirror-state:Command; deleteBlock: () => prosemirror-state:Command; }>
const Blockquote: editor/extension:Extension<{ toggleQuote: () => prosemirror-state:Command; }>
const Blocks: editor/extension:Extension<Record<string, editor/extension:CommandFactory>>
function blockToPM: (schema: prosemirror-model:Schema, b: markdown/ast:Block, src?: string, gap?: string) => prosemirror-model:Node
type BoundCommands = editor/editor:BoundCommands<C>
const Breaks: editor/extension:Extension<Record<string, editor/extension:CommandFactory>>
function caretPopup: (view: prosemirror-view:EditorView, o: { label: string; className?: string; width?: number; onDismiss?: () => void; }) => { show(options: editor/popup:PopupOption[], index: number, at: number, on: { pick(i: number): void; hover(i: number): void; }, empty?: string): void; hide(): void; destroy(): void; }
function choosePictures: (fn: (files: File[]) => void) => void
const CodeBlock: editor/extension:Extension<{ setCodeBlock: (lang?: string) => prosemirror-state:Command; }>
const codeHighlight: (options?: { highlighter?: editor/highlight:Highlighter; }) => editor/extension:Extension<Record<string, editor/extension:CommandFactory>>
type CommandsOf = editor/extension:CommandsOf<E>
function commentRange: (view: prosemirror-view:EditorView, id: string) => { from: number; to: number; } | null
interface CommentRange
  id: string
  from: number
  to: number
  active?: boolean | undefined
function commentSelection: (view: prosemirror-view:EditorView) => editor/comments:CommentSelection | null
interface CommentSelection
  from: number
  to: number
  quote: string
  prefix: string
  suffix: string
const coreExtensions: readonly [editor/extension:Extension<Record<string, editor/extension:CommandFactory>>, editor/extension:Extension<{ setHeading: (level: number) => prosemirror-state:Command; setParagraph: () => prosemirror-state:Command; foldSection: () => prosemirror-state:Command; unfoldSection: () => prosemirror-state:Command; foldAll: () => prosemirror-state:Command; unfoldAll: () => prosemirror-state:Command; }>, editor/extension:Extension<{ toggleQuote: () => prosemirror-state:Command; }>, editor/extension:Extension<{ setCodeBlock: (lang?: string) => prosemirror-state:Command; }>, editor/extension:Extension<Record<string, editor/extension:CommandFactory>>, editor/extension:Extension<{ toggleBulletList: () => prosemirror-state:Command; toggleOrderedList: () => prosemirror-state:Command; toggleTask: () => prosemirror-state:Command; }>, editor/extension:Extension<{ addRowAfter: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; addRowBefore: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; addColumnAfter: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; addColumnBefore: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; deleteRow: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; deleteColumn: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; deleteTable: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; moveRow: (dir: -1 | 1) => prosemirror-state:Command; moveColumn: (dir: -1 | 1) => prosemirror-state:Command; sortColumn: (dir: 1 | -1) => prosemirror-state:Command; duplicateRow: () => prosemirror-state:Command; addTotalRow: () => prosemirror-state:Command; duplicateColumn: () => prosemirror-state:Command; nudgeColumn: (dir: 1 | -1) => prosemirror-state:Command; resetColumnWidths: () => prosemirror-state:Command; setColumnAlign: (align: "left" | "center" | "right" | null) => prosemirror-state:Command; }>, editor/extension:Extension<Record<string, editor/extension:CommandFactory>>, editor/extension:Extension<Record<string, editor/extension:CommandFactory>>, editor/extension:Extension<Record<string, editor/extension:CommandFactory>>, editor/extension:Extension<{ toggleBold: () => prosemirror-state:Command; toggleItalic: () => prosemirror-state:Command; toggleCode: () => prosemirror-state:Command; toggleStrike: () => prosemirror-state:Command; toggleHighlight: () => prosemirror-state:Command; setLink: (href: string) => prosemirror-state:Command; }>, editor/extension:Extension<Record<string, editor/extension:CommandFactory>>, editor/extension:Extension<{ moveBlock: (dir: -1 | 1) => prosemirror-state:Command; duplicateBlock: () => prosemirror-state:Command; deleteBlock: () => prosemirror-state:Command; }>, editor/extension:Extension<Record<string, editor/extension:CommandFactory>>]
function countTextWords: (text: string) => number
function countWords: (doc: prosemirror-model:Node) => number
function createEditor: <const E extends readonly editor/extension:Extension[] = []>(config: editor/editor:CreateEditorConfig<E>) => editor/editor:Editor<editor/extension:CommandsOf<typeof editor/core:coreExtensions> & editor/extension:CommandsOf<E>>
interface CreateEditorConfig
  mount: HTMLElement
  content?: string | undefined
  extensions?: E | undefined
  replaceCore?: boolean | undefined
  editable?: boolean | undefined
  onChange?: ((editor: editor/editor:Editor) => void) | undefined
  onSelectionChange?: ((editor: editor/editor:Editor) => void) | undefined
  styles?: boolean | undefined
  resolveAsset?: ((src: string, kind: "path" | "wikilink") => Promise<string | null> | string | null) | undefined
  imageSizes?: editor/extension:ImageSizes | undefined
  videoKey?: ((src: string, kind: "path" | "wikilink") => string | null) | undefined
  tablePins?: { get(key: string): number | null; set(key: string, pins: number | null): void; } | undefined
  onOpenLink?: ((target: string, opts: { newPane: boolean; peek?: boolean; }) => void) | undefined
  onOpenHeading?: ((id: string) => void) | undefined
  linkExists?: ((target: string) => boolean) | undefined
  linkCandidates?: (() => readonly editor/extension:LinkCandidate[]) | undefined
  linkHeadings?: ((target: string) => readonly { level: number; text: string; }[] | null) | undefined
  onCreateNote?: ((name: string) => void) | undefined
  newLinkNoun?: string | undefined
  onNewPage?: (() => void) | undefined
  onInsertTemplate?: (() => void) | undefined
  onCopyBlockLink?: ((id: string) => void) | undefined
  inlineTitle?: (() => string | null) | undefined
  noteIcon?: ((target: string) => string | null) | undefined
  onFiles?: ((files: File[]) => Promise<({ src: string; alt: string; } | null)[]>) | undefined
  placeholder?: string | undefined
  renderMarkdown?: ((md: string, asset: (src: string) => string | null) => string) | undefined
  embedBlock?: ((lang: string) => editor/extension:EmbedRenderer | null) | undefined
  collectionChart?: ((target: string, o: { view: string | null; x: string | null; y: string | null; aggregate: string | null; }) => { labels: string[]; series: { title: string; data: number[]; }[]; } | string) | undefined
  liveData?: ((url: string, spec: blocks/liveData:DataSpec) => blocks/liveData:DataValues | blocks/liveData:DataProblem | null | undefined) | undefined
  onAction?: ((address: string, o: { owner?: string; }) => void) | undefined
  actionTitle?: ((address: string) => { title: string; ready: boolean; }) | undefined
  pageTree?: ((folder: string, depth: number) => blocks/pageTree:PageNode[] | string) | undefined
  embedFile?: ((target: string) => editor/extension:EmbedRenderer | null) | undefined
  onComment?: ((sel: { from: number; to: number; quote: string; prefix: string; suffix: string; }) => void) | undefined
  onCommentClick?: ((id: string) => void) | undefined
  ai?: editor/extension:AskAi | undefined
  sendTo?: { enabled?: () => boolean; open(at: { x: number; y: number; }): void; } | undefined
function createSchema: (extra?: readonly editor/extension:Extension[], replaceCore?: boolean) => prosemirror-model:Schema
const Decorations: editor/extension:Extension<Record<string, editor/extension:CommandFactory>>
function defaultSlashItems: () => editor/slash:SlashItem[]
function defineExtension: <C extends Record<string, editor/extension:CommandFactory>>(ext: editor/extension:Extension<C>) => editor/extension:Extension<C>
interface DocHeading
  level: number
  text: string
  id: string
  pos: number
interface DocMeta
  frontmatter: string | null
  trailing: string
  isNew?: boolean | undefined
  eol?: "\n" | "\r\n" | undefined
function docText: (doc: prosemirror-model:Node) => editor/comments:DocText
interface DocText
  text: string
  posAt: (offset: number, side: "start" | "end") => number
  offsetAt: (pos: number, side: "start" | "end") => number
const Document: editor/extension:Extension<Record<string, editor/extension:CommandFactory>>
function editBlock: (view: prosemirror-view:EditorView, index?: number) => boolean
interface Editor
  readonly view: prosemirror-view:EditorView
  readonly schema: prosemirror-model:Schema<any, any>
  readonly commands: editor/editor:BoundCommands<C>
  getMarkdown: () => string
  getFrontmatter: () => string | null
  setFrontmatter: (raw: string | null) => void
  insertMarkdown: (md: string) => void
  setMarkdown: (md: string, opts?: { keepHistory?: boolean; }) => void
  prepare: (md: string) => void
  startCollab: (opts: { version: number; clientID: string; doc?: unknown; meta?: editor/bridge:DocMeta; }) => void
  stopCollab: () => void
  collabSnapshot: () => { doc: unknown; meta: editor/bridge:DocMeta; version: number; } | null
  collabVersion: () => number | null
  sendable: () => { version: number; steps: unknown[]; clientID: string; } | null
  receive: (steps: { step: unknown; client: string; }[]) => void
  setRemoteCursors: (cursors: editor/collab:RemoteCursor[]) => void
  subscribe: (listener: () => void) => () => void
  hasUnsavedChanges: () => boolean
  markSaved: () => void
  isActive: (markOrNode: string, attrs?: Record<string, unknown>) => boolean
  focus: (where?: "start" | "end" | "below") => void
  destroy: () => void
interface EditorOptions
  resolveAsset?: ((src: string, kind: "path" | "wikilink") => Promise<string | null> | string | null) | undefined
  imageSizes?: editor/extension:ImageSizes | undefined
  videoKey?: ((src: string, kind: "path" | "wikilink") => string | null) | undefined
  tablePins?: { get(key: string): number | null; set(key: string, pins: number | null): void; } | undefined
  onOpenLink?: ((target: string, opts: { newPane: boolean; peek?: boolean; }) => void) | undefined
  onOpenHeading?: ((id: string) => void) | undefined
  linkExists?: ((target: string) => boolean) | undefined
  linkCandidates?: (() => readonly editor/extension:LinkCandidate[]) | undefined
  linkHeadings?: ((target: string) => readonly { level: number; text: string; }[] | null) | undefined
  onCreateNote?: ((name: string) => void) | undefined
  newLinkNoun?: string | undefined
  onNewPage?: (() => void) | undefined
  onInsertTemplate?: (() => void) | undefined
  onCopyBlockLink?: ((id: string) => void) | undefined
  inlineTitle?: (() => string | null) | undefined
  noteIcon?: ((target: string) => string | null) | undefined
  onFiles?: ((files: File[]) => Promise<({ src: string; alt: string; } | null)[]>) | undefined
  placeholder?: string | undefined
  renderMarkdown?: ((md: string, asset: (src: string) => string | null) => string) | undefined
  embedBlock?: ((lang: string) => editor/extension:EmbedRenderer | null) | undefined
  collectionChart?: ((target: string, o: { view: string | null; x: string | null; y: string | null; aggregate: string | null; }) => { labels: string[]; series: { title: string; data: number[]; }[]; } | string) | undefined
  liveData?: ((url: string, spec: blocks/liveData:DataSpec) => blocks/liveData:DataValues | blocks/liveData:DataProblem | null | undefined) | undefined
  onAction?: ((address: string, o: { owner?: string; }) => void) | undefined
  actionTitle?: ((address: string) => { title: string; ready: boolean; }) | undefined
  pageTree?: ((folder: string, depth: number) => blocks/pageTree:PageNode[] | string) | undefined
  embedFile?: ((target: string) => editor/extension:EmbedRenderer | null) | undefined
  onComment?: ((sel: { from: number; to: number; quote: string; prefix: string; suffix: string; }) => void) | undefined
  onCommentClick?: ((id: string) => void) | undefined
  ai?: editor/extension:AskAi | undefined
  sendTo?: { enabled?: () => boolean; open(at: { x: number; y: number; }): void; } | undefined
function editorStatus: (editor: editor/editor:Editor) => editor/status:EditorStatus
interface EditorStatus
  marks: string[]
  block: string
  level: number | null
  list: "ordered" | "task" | "bullet" | null
  collapsed: boolean
  selectedText: string
  words: number
  characters: number
  empty: boolean
  canUndo: boolean
  canRedo: boolean
  unsaved: boolean
  focused: boolean
  editable: boolean
type EmbedRenderer = editor/extension:EmbedRenderer
interface Extension
  name: string
  priority?: number | undefined
  nodes?: Record<string, prosemirror-model:NodeSpec> | undefined
  marks?: Record<string, prosemirror-model:MarkSpec> | undefined
  inputRules?: ((ctx: editor/extension:ExtensionContext) => prosemirror-inputrules:InputRule[]) | undefined
  keymap?: ((ctx: editor/extension:ExtensionContext) => Record<string, prosemirror-state:Command>) | undefined
  plugins?: ((ctx: editor/extension:ExtensionContext) => prosemirror-state:Plugin[]) | undefined
  nodeViews?: ((ctx: editor/extension:ExtensionContext) => Record<string, prosemirror-view:NodeViewConstructor>) | undefined
  commands?: ((ctx: editor/extension:ExtensionContext) => Commands) | undefined
interface ExtensionContext
  schema: prosemirror-model:Schema<any, any>
  options: editor/extension:EditorOptions
function filterSlashItems: (items: editor/slash:SlashItem[], q: string) => editor/slash:SlashItem[]
function followHeadings: (view: prosemirror-view:EditorView, positions: () => readonly number[], onChange: (index: number) => void) => toc/track:HeadingTracker | null
function fragmentToMarkdown: (frag: prosemirror-model:Fragment) => string
const hatchKit: () => readonly [editor/extension:Extension<Record<string, editor/extension:CommandFactory>>, editor/extension:Extension<Record<string, editor/extension:CommandFactory>>, editor/extension:Extension<Record<string, editor/extension:CommandFactory>>, editor/extension:Extension<Record<string, editor/extension:CommandFactory>>]
const Heading: editor/extension:Extension<{ setHeading: (level: number) => prosemirror-state:Command; setParagraph: () => prosemirror-state:Command; foldSection: () => prosemirror-state:Command; unfoldSection: () => prosemirror-state:Command; foldAll: () => prosemirror-state:Command; unfoldAll: () => prosemirror-state:Command; }>
function headingsOf: (doc: prosemirror-model:Node) => editor/headings:DocHeading[]
interface HeadingTracker
  update: () => void
  pin: (index: number) => void
  current: () => number
  dispose: () => void
function hideSlashItems: (ids: Iterable<string>) => void
type Highlighter = editor/highlight:Highlighter
const HorizontalRule: editor/extension:Extension<Record<string, editor/extension:CommandFactory>>
const Image: editor/extension:Extension<Record<string, editor/extension:CommandFactory>>
interface ImageSizes
  get: (src: string, kind: "path" | "wikilink") => { width: number; height: number; } | null
  set: (src: string, kind: "path" | "wikilink", size: { width: number; height: number; }) => void
function imageView: (node: prosemirror-model:Node, view: prosemirror-view:EditorView, getPos: () => number | undefined, kind: "path" | "wikilink", options: editor/extension:EditorOptions) => { dom: HTMLSpanElement; ignoreMutation: () => boolean; stopEvent: (e: Event) => boolean; }
function insertFiles: (view: prosemirror-view:EditorView, files: File[]) => Promise<void>
function installBlockStyles: () => void
function installEditorStyles: (doc?: Document) => void
function jumpToHeading: (view: prosemirror-view:EditorView, pos: number) => void
const KeyboardBar: editor/extension:Extension<Record<string, editor/extension:CommandFactory>>
function leaveBlock: (view: prosemirror-view:EditorView, pos: number) => boolean
interface LinkCandidate
  target: string
  title: string
  folder: string
  aliases?: readonly string[] | undefined
  mtime?: number | undefined
  person?: boolean | undefined
const Lists: editor/extension:Extension<{ toggleBulletList: () => prosemirror-state:Command; toggleOrderedList: () => prosemirror-state:Command; toggleTask: () => prosemirror-state:Command; }>
function lockScroll: (except: HTMLElement) => () => void
function makeAnchor: (text: string, start: number, end: number, context?: number) => editor/comments:TextAnchor
function markdownToFragment: (schema: prosemirror-model:Schema, md: string) => prosemirror-model:Fragment
function markdownToPM: (schema: prosemirror-model:Schema, md: string) => { doc: prosemirror-model:Node; meta: editor/bridge:DocMeta; }
const Marks: editor/extension:Extension<{ toggleBold: () => prosemirror-state:Command; toggleItalic: () => prosemirror-state:Command; toggleCode: () => prosemirror-state:Command; toggleStrike: () => prosemirror-state:Command; toggleHighlight: () => prosemirror-state:Command; setLink: (href: string) => prosemirror-state:Command; }>
function openLightbox: (url: string, alt: string, from?: HTMLImageElement | null) => void
function pickPictures: (view: prosemirror-view:EditorView) => void
function pickVideos: (view: prosemirror-view:EditorView) => void
function pictureBlockAt: (view: prosemirror-view:EditorView, pos: number | null) => { pos: number; node: prosemirror-model:Node; } | null
function pmToMarkdown: (doc: prosemirror-model:Node, meta: editor/bridge:DocMeta) => string
interface PopupOption
  key: string
  render: (el: HTMLElement) => void
  speak: string
  group?: string | undefined
  preview?: ((el: HTMLElement) => void) | undefined
function refreshBlocks: (view: prosemirror-view:EditorView) => void
interface RemoteCursor
  id: string
  name: string
  color: string
  anchor: number
  head: number
function renderMath: (el: HTMLElement, tex: string, display: boolean) => Promise<void>
function renderMermaid: (el: HTMLElement, src: string) => Promise<void>
function renderMermaidSvg: (src: string) => Promise<string>
function resolveAnchor: (text: string, anchor: editor/comments:TextAnchor) => { start: number; end: number; } | null
function resolveAnchors: <T extends { anchor: editor/comments:TextAnchor; }>(doc: prosemirror-model:Node, items: readonly T[]) => { item: T; range: { from: number; to: number; } | null; }[]
function revealPos: (view: prosemirror-view:EditorView, pos: number) => void
function revealRange: (view: prosemirror-view:EditorView, from: number) => void
const RichRender: editor/extension:Extension<Record<string, editor/extension:CommandFactory>>
function setCommentRanges: (view: prosemirror-view:EditorView, ranges: readonly editor/comments:CommentRange[]) => void
function slashExtension: (items?: editor/slash:SlashItem[]) => editor/extension:Extension<Record<string, editor/extension:CommandFactory>>
interface SlashItem
  id: string
  title: string
  hint: string
  keywords: string
  glyph: string
  group?: string | undefined
  about?: string | undefined
  sample?: ((el: HTMLElement) => void) | undefined
  when?: ((options: editor/extension:EditorOptions) => boolean) | undefined
  apply: (view: prosemirror-view:EditorView, schema: prosemirror-model:Schema, options: editor/extension:EditorOptions) => void
const Table: editor/extension:Extension<{ addRowAfter: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; addRowBefore: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; addColumnAfter: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; addColumnBefore: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; deleteRow: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; deleteColumn: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; deleteTable: () => (state: prosemirror-state:EditorState, dispatch?: (tr: prosemirror-state:Transaction) => void) => boolean; moveRow: (dir: -1 | 1) => prosemirror-state:Command; moveColumn: (dir: -1 | 1) => prosemirror-state:Command; sortColumn: (dir: 1 | -1) => prosemirror-state:Command; duplicateRow: () => prosemirror-state:Command; addTotalRow: () => prosemirror-state:Command; duplicateColumn: () => prosemirror-state:Command; nudgeColumn: (dir: 1 | -1) => prosemirror-state:Command; resetColumnWidths: () => prosemirror-state:Command; setColumnAlign: (align: "left" | "center" | "right" | null) => prosemirror-state:Command; }>
interface TextAnchor
  quote: string
  prefix: string
  suffix: string
class TextSelection
  new($anchor: prosemirror-model:ResolvedPos, $head?: prosemirror-model:ResolvedPos) => editor/index:TextSelection
  static create: (doc: prosemirror-model:Node, anchor: number, head?: number) => editor/index:TextSelection
  static between: ($anchor: prosemirror-model:ResolvedPos, $head: prosemirror-model:ResolvedPos, bias?: number) => prosemirror-state:Selection
  static findFrom: ($pos: prosemirror-model:ResolvedPos, dir: number, textOnly?: boolean) => prosemirror-state:Selection | null
  static near: ($pos: prosemirror-model:ResolvedPos, bias?: number) => prosemirror-state:Selection
  static atStart: (doc: prosemirror-model:Node) => prosemirror-state:Selection
  static atEnd: (doc: prosemirror-model:Node) => prosemirror-state:Selection
  static fromJSON: (doc: prosemirror-model:Node, json: any) => prosemirror-state:Selection
  static jsonID: (id: string, selectionClass: { fromJSON: (doc: prosemirror-model:Node, json: any) => prosemirror-state:Selection; }) => { fromJSON: (doc: prosemirror-model:Node, json: any) => prosemirror-state:Selection; }
  $cursor: prosemirror-model:ResolvedPos | null
  map: (doc: prosemirror-model:Node, mapping: prosemirror-transform:Mappable) => prosemirror-state:Selection
  replace: (tr: prosemirror-state:Transaction, content?: prosemirror-model:Slice) => void
  eq: (other: prosemirror-state:Selection) => boolean
  getBookmark: () => TextBookmark
  toJSON: () => any
  readonly $anchor: prosemirror-model:ResolvedPos
  readonly $head: prosemirror-model:ResolvedPos
  ranges: readonly prosemirror-state:SelectionRange[]
  anchor: number
  head: number
  from: number
  to: number
  $from: prosemirror-model:ResolvedPos
  $to: prosemirror-model:ResolvedPos
  empty: boolean
  content: () => prosemirror-model:Slice
  replaceWith: (tr: prosemirror-state:Transaction, node: prosemirror-model:Node) => void
  visible: boolean
function whenDrawn: () => Promise<boolean>
const WikiLink: editor/extension:Extension<Record<string, editor/extension:CommandFactory>>
```

## ./element

```ts
function dedent: (text: string) => string
class HatchEditorElement
  new() => HatchEditorElement
  static formAssociated: boolean
  static observedAttributes: string[]
  value: string
  editor: Editor<unknown> | null
  name: string
  form: HTMLFormElement | null
  connectedCallback: () => void
  disconnectedCallback: () => void
  attributeChangedCallback: () => void
  formResetCallback: () => void
  formStateRestoreCallback: (state: unknown) => void
  formDisabledCallback: (disabled: boolean) => void
  accessKey: string
  readonly accessKeyLabel: string
  autocapitalize: string
  autocorrect: boolean
  dir: string
  draggable: boolean
  hidden: boolean
  inert: boolean
  innerText: string
  lang: string
  readonly offsetHeight: number
  readonly offsetLeft: number
  readonly offsetParent: Element | null
  readonly offsetTop: number
  readonly offsetWidth: number
  outerText: string
  popover: string | null
  spellcheck: boolean
  title: string
  translate: boolean
  writingSuggestions: string
  attachInternals: () => ElementInternals
  click: () => void
  hidePopover: () => void
  showPopover: () => void
  togglePopover: (options?: boolean) => boolean
  addEventListener: { <K extends keyof HTMLElementEventMap>(type: K, listener: (this: HTMLElement, ev: HTMLElementEventMap[K]) => any, options?: boolean | AddEventListenerOptions): void; (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void; }
  removeEventListener: { <K extends keyof HTMLElementEventMap>(type: K, listener: (this: HTMLElement, ev: HTMLElementEventMap[K]) => any, options?: boolean | EventListenerOptions): void; (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void; }
  readonly attributes: NamedNodeMap
  classList: DOMTokenList
  className: string
  readonly clientHeight: number
  readonly clientLeft: number
  readonly clientTop: number
  readonly clientWidth: number
  readonly currentCSSZoom: number
  id: string
  innerHTML: string
  readonly localName: string
  readonly namespaceURI: string | null
  onfullscreenchange: ((this: Element, ev: Event) => any) | null
  onfullscreenerror: ((this: Element, ev: Event) => any) | null
  outerHTML: string
  readonly ownerDocument: Document
  part: DOMTokenList
  readonly prefix: string | null
  readonly scrollHeight: number
  scrollLeft: number
  scrollTop: number
  readonly scrollWidth: number
  readonly shadowRoot: ShadowRoot | null
  slot: string
  readonly tagName: string
  attachShadow: (init: ShadowRootInit) => ShadowRoot
  checkVisibility: (options?: CheckVisibilityOptions) => boolean
  closest: { <K extends keyof HTMLElementTagNameMap>(selector: K): HTMLElementTagNameMap[K] | null; <K extends keyof SVGElementTagNameMap>(selector: K): SVGElementTagNameMap[K] | null; <K extends keyof MathMLElementTagNameMap>(selector: K): MathMLElementTagNameMap[K] | null; <E extends Element = Element>(selectors: string): E | null; }
  computedStyleMap: () => StylePropertyMapReadOnly
  getAttribute: (qualifiedName: string) => string | null
  getAttributeNS: (namespace: string | null, localName: string) => string | null
  getAttributeNames: () => string[]
  getAttributeNode: (qualifiedName: string) => Attr | null
  getAttributeNodeNS: (namespace: string | null, localName: string) => Attr | null
  getBoundingClientRect: () => DOMRect
  getClientRects: () => DOMRectList
  getElementsByClassName: (classNames: string) => HTMLCollectionOf<Element>
  getElementsByTagName: { <K extends keyof HTMLElementTagNameMap>(qualifiedName: K): HTMLCollectionOf<HTMLElementTagNameMap[K]>; <K extends keyof SVGElementTagNameMap>(qualifiedName: K): HTMLCollectionOf<SVGElementTagNameMap[K]>; <K extends keyof MathMLElementTagNameMap>(qualifiedName: K): HTMLCollectionOf<MathMLElementTagNameMap[K]>; <K extends keyof HTMLElementDeprecatedTagNameMap>(qualifiedName: K): HTMLCollectionOf<HTMLElementDeprecatedTagNameMap[K]>; (qualifiedName: string): HTMLCollectionOf<Element>; }
  getElementsByTagNameNS: { (namespaceURI: "http://www.w3.org/1999/xhtmlstringhttp://www.w3.org/2000/svgstringhttp://www.w3.org/1998/Math/MathML", localName: string): HTMLCollectionOf<MathMLElement>; (namespace: string | null, localName: string): HTMLCollectionOf<Element>; }
  getHTML: (options?: GetHTMLOptions) => string
  hasAttribute: (qualifiedName: string) => boolean
  hasAttributeNS: (namespace: string | null, localName: string) => boolean
  hasAttributes: () => boolean
  hasPointerCapture: (pointerId: number) => boolean
  insertAdjacentElement: (where: InsertPosition, element: Element) => Element | null
  insertAdjacentHTML: (position: InsertPosition, string: string) => void
  insertAdjacentText: (where: InsertPosition, data: string) => void
  matches: (selectors: string) => boolean
  releasePointerCapture: (pointerId: number) => void
  removeAttribute: (qualifiedName: string) => void
  removeAttributeNS: (namespace: string | null, localName: string) => void
  removeAttributeNode: (attr: Attr) => Attr
  requestFullscreen: (options?: FullscreenOptions) => Promise<void>
  requestPointerLock: (options?: PointerLockOptions) => Promise<void>
  scroll: { (options?: ScrollToOptions): void; (x: number, y: number): void; }
  scrollBy: { (options?: ScrollToOptions): void; (x: number, y: number): void; }
  scrollIntoView: (arg?: boolean | ScrollIntoViewOptions) => void
  scrollTo: { (options?: ScrollToOptions): void; (x: number, y: number): void; }
  setAttribute: (qualifiedName: string, value: string) => void
  setAttributeNS: (namespace: string | null, qualifiedName: string, value: string) => void
  setAttributeNode: (attr: Attr) => Attr | null
  setAttributeNodeNS: (attr: Attr) => Attr | null
  setHTMLUnsafe: (html: string) => void
  setPointerCapture: (pointerId: number) => void
  toggleAttribute: (qualifiedName: string, force?: boolean) => boolean
  webkitMatchesSelector: (selectors: string) => boolean
  textContent: string
  readonly baseURI: string
  readonly childNodes: NodeListOf<ChildNode>
  readonly firstChild: ChildNode | null
  readonly isConnected: boolean
  readonly lastChild: ChildNode | null
  readonly nextSibling: ChildNode | null
  readonly nodeName: string
  readonly nodeType: number
  nodeValue: string | null
  readonly parentElement: HTMLElement | null
  readonly parentNode: ParentNode | null
  readonly previousSibling: ChildNode | null
  appendChild: <T extends Node>(node: T) => T
  cloneNode: (subtree?: boolean) => Node
  compareDocumentPosition: (other: Node) => number
  contains: (other: Node | null) => boolean
  getRootNode: (options?: GetRootNodeOptions) => Node
  hasChildNodes: () => boolean
  insertBefore: <T extends Node>(node: T, child: Node | null) => T
  isDefaultNamespace: (namespace: string | null) => boolean
  isEqualNode: (otherNode: Node | null) => boolean
  isSameNode: (otherNode: Node | null) => boolean
  lookupNamespaceURI: (prefix: string | null) => string | null
  lookupPrefix: (namespace: string | null) => string | null
  normalize: () => void
  removeChild: <T extends Node>(child: T) => T
  replaceChild: <T extends Node>(node: Node, child: T) => T
  readonly ELEMENT_NODE: 1
  readonly ATTRIBUTE_NODE: 2
  readonly TEXT_NODE: 3
  readonly CDATA_SECTION_NODE: 4
  readonly ENTITY_REFERENCE_NODE: 5
  readonly ENTITY_NODE: 6
  readonly PROCESSING_INSTRUCTION_NODE: 7
  readonly COMMENT_NODE: 8
  readonly DOCUMENT_NODE: 9
  readonly DOCUMENT_TYPE_NODE: 10
  readonly DOCUMENT_FRAGMENT_NODE: 11
  readonly NOTATION_NODE: 12
  readonly DOCUMENT_POSITION_DISCONNECTED: 1
  readonly DOCUMENT_POSITION_PRECEDING: 2
  readonly DOCUMENT_POSITION_FOLLOWING: 4
  readonly DOCUMENT_POSITION_CONTAINS: 8
  readonly DOCUMENT_POSITION_CONTAINED_BY: 16
  readonly DOCUMENT_POSITION_IMPLEMENTATION_SPECIFIC: 32
  dispatchEvent: (event: Event) => boolean
  ariaActiveDescendantElement: Element | null
  ariaAtomic: string | null
  ariaAutoComplete: string | null
  ariaBrailleLabel: string | null
  ariaBrailleRoleDescription: string | null
  ariaBusy: string | null
  ariaChecked: string | null
  ariaColCount: string | null
  ariaColIndex: string | null
  ariaColIndexText: string | null
  ariaColSpan: string | null
  ariaControlsElements: readonly Element[] | null
  ariaCurrent: string | null
  ariaDescribedByElements: readonly Element[] | null
  ariaDescription: string | null
  ariaDetailsElements: readonly Element[] | null
  ariaDisabled: string | null
  ariaErrorMessageElements: readonly Element[] | null
  ariaExpanded: string | null
  ariaFlowToElements: readonly Element[] | null
  ariaHasPopup: string | null
  ariaHidden: string | null
  ariaInvalid: string | null
  ariaKeyShortcuts: string | null
  ariaLabel: string | null
  ariaLabelledByElements: readonly Element[] | null
  ariaLevel: string | null
  ariaLive: string | null
  ariaModal: string | null
  ariaMultiLine: string | null
  ariaMultiSelectable: string | null
  ariaOrientation: string | null
  ariaOwnsElements: readonly Element[] | null
  ariaPlaceholder: string | null
  ariaPosInSet: string | null
  ariaPressed: string | null
  ariaReadOnly: string | null
  ariaRelevant: string | null
  ariaRequired: string | null
  ariaRoleDescription: string | null
  ariaRowCount: string | null
  ariaRowIndex: string | null
  ariaRowIndexText: string | null
  ariaRowSpan: string | null
  ariaSelected: string | null
  ariaSetSize: string | null
  ariaSort: string | null
  ariaValueMax: string | null
  ariaValueMin: string | null
  ariaValueNow: string | null
  ariaValueText: string | null
  role: string | null
  animate: (keyframes: Keyframe[] | PropertyIndexedKeyframes | null, options?: number | KeyframeAnimationOptions) => Animation
  getAnimations: (options?: GetAnimationsOptions) => Animation[]
  after: (...nodes: (Node | string)[]) => void
  before: (...nodes: (Node | string)[]) => void
  remove: () => void
  replaceWith: (...nodes: (Node | string)[]) => void
  readonly nextElementSibling: Element | null
  readonly previousElementSibling: Element | null
  readonly childElementCount: number
  readonly children: HTMLCollection
  readonly firstElementChild: Element | null
  readonly lastElementChild: Element | null
  append: (...nodes: (Node | string)[]) => void
  prepend: (...nodes: (Node | string)[]) => void
  querySelector: { <K extends keyof HTMLElementTagNameMap>(selectors: K): HTMLElementTagNameMap[K] | null; <K extends keyof SVGElementTagNameMap>(selectors: K): SVGElementTagNameMap[K] | null; <K extends keyof MathMLElementTagNameMap>(selectors: K): MathMLElementTagNameMap[K] | null; <K extends keyof HTMLElementDeprecatedTagNameMap>(selectors: K): HTMLElementDeprecatedTagNameMap[K] | null; <E extends Element = Element>(selectors: string): E | null; }
  querySelectorAll: { <K extends keyof HTMLElementTagNameMap>(selectors: K): NodeListOf<HTMLElementTagNameMap[K]>; <K extends keyof SVGElementTagNameMap>(selectors: K): NodeListOf<SVGElementTagNameMap[K]>; <K extends keyof MathMLElementTagNameMap>(selectors: K): NodeListOf<MathMLElementTagNameMap[K]>; <K extends keyof HTMLElementDeprecatedTagNameMap>(selectors: K): NodeListOf<HTMLElementDeprecatedTagNameMap[K]>; <E extends Element = Element>(selectors: string): NodeListOf<E>; }
  replaceChildren: (...nodes: (Node | string)[]) => void
  readonly assignedSlot: HTMLSlotElement | null
  readonly attributeStyleMap: StylePropertyMap
  style: CSSStyleDeclaration
  contentEditable: string
  enterKeyHint: string
  inputMode: string
  readonly isContentEditable: boolean
  onabort: ((this: GlobalEventHandlers, ev: UIEvent) => any) | null
  onanimationcancel: ((this: GlobalEventHandlers, ev: AnimationEvent) => any) | null
  onanimationend: ((this: GlobalEventHandlers, ev: AnimationEvent) => any) | null
  onanimationiteration: ((this: GlobalEventHandlers, ev: AnimationEvent) => any) | null
  onanimationstart: ((this: GlobalEventHandlers, ev: AnimationEvent) => any) | null
  onauxclick: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  onbeforeinput: ((this: GlobalEventHandlers, ev: InputEvent) => any) | null
  onbeforematch: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onbeforetoggle: ((this: GlobalEventHandlers, ev: ToggleEvent) => any) | null
  onblur: ((this: GlobalEventHandlers, ev: FocusEvent) => any) | null
  oncancel: ((this: GlobalEventHandlers, ev: Event) => any) | null
  oncanplay: ((this: GlobalEventHandlers, ev: Event) => any) | null
  oncanplaythrough: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onchange: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onclick: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  onclose: ((this: GlobalEventHandlers, ev: Event) => any) | null
  oncontextlost: ((this: GlobalEventHandlers, ev: Event) => any) | null
  oncontextmenu: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  oncontextrestored: ((this: GlobalEventHandlers, ev: Event) => any) | null
  oncopy: ((this: GlobalEventHandlers, ev: ClipboardEvent) => any) | null
  oncuechange: ((this: GlobalEventHandlers, ev: Event) => any) | null
  oncut: ((this: GlobalEventHandlers, ev: ClipboardEvent) => any) | null
  ondblclick: ((this: GlobalEventHandlers, ev: MouseEvent) => any) | null
  ondrag: ((this: GlobalEventHandlers, ev: DragEvent) => any) | null
  ondragend: ((this: GlobalEventHandlers, ev: DragEvent) => any) | null
  ondragenter: ((this: GlobalEventHandlers, ev: DragEvent) => any) | null
  ondragleave: ((this: GlobalEventHandlers, ev: DragEvent) => any) | null
  ondragover: ((this: GlobalEventHandlers, ev: DragEvent) => any) | null
  ondragstart: ((this: GlobalEventHandlers, ev: DragEvent) => any) | null
  ondrop: ((this: GlobalEventHandlers, ev: DragEvent) => any) | null
  ondurationchange: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onemptied: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onended: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onerror: OnErrorEventHandler
  onfocus: ((this: GlobalEventHandlers, ev: FocusEvent) => any) | null
  onformdata: ((this: GlobalEventHandlers, ev: FormDataEvent) => any) | null
  ongotpointercapture: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  oninput: ((this: GlobalEventHandlers, ev: Event) => any) | null
  oninvalid: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onkeydown: ((this: GlobalEventHandlers, ev: KeyboardEvent) => any) | null
  onkeypress: ((this: GlobalEventHandlers, ev: KeyboardEvent) => any) | null
  onkeyup: ((this: GlobalEventHandlers, ev: KeyboardEvent) => any) | null
  onload: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onloadeddata: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onloadedmetadata: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onloadstart: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onlostpointercapture: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  onmousedown: ((this: GlobalEventHandlers, ev: MouseEvent) => any) | null
  onmouseenter: ((this: GlobalEventHandlers, ev: MouseEvent) => any) | null
  onmouseleave: ((this: GlobalEventHandlers, ev: MouseEvent) => any) | null
  onmousemove: ((this: GlobalEventHandlers, ev: MouseEvent) => any) | null
  onmouseout: ((this: GlobalEventHandlers, ev: MouseEvent) => any) | null
  onmouseover: ((this: GlobalEventHandlers, ev: MouseEvent) => any) | null
  onmouseup: ((this: GlobalEventHandlers, ev: MouseEvent) => any) | null
  onpaste: ((this: GlobalEventHandlers, ev: ClipboardEvent) => any) | null
  onpause: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onplay: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onplaying: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onpointercancel: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  onpointerdown: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  onpointerenter: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  onpointerleave: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  onpointermove: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  onpointerout: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  onpointerover: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  onpointerrawupdate: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onpointerup: ((this: GlobalEventHandlers, ev: PointerEvent) => any) | null
  onprogress: ((this: GlobalEventHandlers, ev: ProgressEvent) => any) | null
  onratechange: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onreset: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onresize: ((this: GlobalEventHandlers, ev: UIEvent) => any) | null
  onscroll: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onscrollend: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onsecuritypolicyviolation: ((this: GlobalEventHandlers, ev: SecurityPolicyViolationEvent) => any) | null
  onseeked: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onseeking: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onselect: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onselectionchange: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onselectstart: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onslotchange: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onstalled: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onsubmit: ((this: GlobalEventHandlers, ev: SubmitEvent) => any) | null
  onsuspend: ((this: GlobalEventHandlers, ev: Event) => any) | null
  ontimeupdate: ((this: GlobalEventHandlers, ev: Event) => any) | null
  ontoggle: ((this: GlobalEventHandlers, ev: ToggleEvent) => any) | null
  ontouchcancel?: ((this: GlobalEventHandlers, ev: TouchEvent) => any) | null | undefined
  ontouchend?: ((this: GlobalEventHandlers, ev: TouchEvent) => any) | null | undefined
  ontouchmove?: ((this: GlobalEventHandlers, ev: TouchEvent) => any) | null | undefined
  ontouchstart?: ((this: GlobalEventHandlers, ev: TouchEvent) => any) | null | undefined
  ontransitioncancel: ((this: GlobalEventHandlers, ev: TransitionEvent) => any) | null
  ontransitionend: ((this: GlobalEventHandlers, ev: TransitionEvent) => any) | null
  ontransitionrun: ((this: GlobalEventHandlers, ev: TransitionEvent) => any) | null
  ontransitionstart: ((this: GlobalEventHandlers, ev: TransitionEvent) => any) | null
  onvolumechange: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onwaiting: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onwebkitanimationend: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onwebkitanimationiteration: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onwebkitanimationstart: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onwebkittransitionend: ((this: GlobalEventHandlers, ev: Event) => any) | null
  onwheel: ((this: GlobalEventHandlers, ev: WheelEvent) => any) | null
  autofocus: boolean
  readonly dataset: DOMStringMap
  nonce?: string | undefined
  tabIndex: number
  blur: () => void
  focus: (options?: FocusOptions) => void
```

## ./react

```ts
interface Editor
  readonly view: prosemirror-view:EditorView
  readonly schema: prosemirror-model:Schema<any, any>
  readonly commands: editor/editor:BoundCommands<C>
  getMarkdown: () => string
  getFrontmatter: () => string | null
  setFrontmatter: (raw: string | null) => void
  insertMarkdown: (md: string) => void
  setMarkdown: (md: string, opts?: { keepHistory?: boolean; }) => void
  prepare: (md: string) => void
  startCollab: (opts: { version: number; clientID: string; doc?: unknown; meta?: editor/bridge:DocMeta; }) => void
  stopCollab: () => void
  collabSnapshot: () => { doc: unknown; meta: editor/bridge:DocMeta; version: number; } | null
  collabVersion: () => number | null
  sendable: () => { version: number; steps: unknown[]; clientID: string; } | null
  receive: (steps: { step: unknown; client: string; }[]) => void
  setRemoteCursors: (cursors: editor/collab:RemoteCursor[]) => void
  subscribe: (listener: () => void) => () => void
  hasUnsavedChanges: () => boolean
  markSaved: () => void
  isActive: (markOrNode: string, attrs?: Record<string, unknown>) => boolean
  focus: (where?: "start" | "end" | "below") => void
  destroy: () => void
function editorStatus: (editor: Editor) => EditorStatus
interface EditorStatus
  marks: string[]
  block: string
  level: number | null
  list: "ordered" | "task" | "bullet" | null
  collapsed: boolean
  selectedText: string
  words: number
  characters: number
  empty: boolean
  canUndo: boolean
  canRedo: boolean
  unsaved: boolean
  focused: boolean
  editable: boolean
function HatchEditor: (props: HatchEditorProps) => react:DetailedReactHTMLElement<{ ref: react:RefObject<HTMLDivElement | null>; className: string | undefined; style: CSSProperties | undefined; }, HTMLDivElement>
interface HatchEditorProps
  defaultValue?: string | undefined
  value?: string | undefined
  onChange?: ((markdown: string, editor: Editor) => void) | undefined
  onSelectionChange?: ((editor: Editor) => void) | undefined
  editable?: boolean | undefined
  extensions?: readonly Extension<Record<string, editor/extension:CommandFactory>>[] | undefined
  styles?: boolean | undefined
  editorRef?: Ref<Editor<unknown> | null> | undefined
  className?: string | undefined
  style?: CSSProperties | undefined
  resolveAsset?: ((src: string, kind: "path" | "wikilink") => Promise<string | null> | string | null) | undefined
  imageSizes?: editor/extension:ImageSizes | undefined
  videoKey?: ((src: string, kind: "path" | "wikilink") => string | null) | undefined
  tablePins?: { get(key: string): number | null; set(key: string, pins: number | null): void; } | undefined
  onOpenLink?: ((target: string, opts: { newPane: boolean; peek?: boolean; }) => void) | undefined
  onOpenHeading?: ((id: string) => void) | undefined
  linkExists?: ((target: string) => boolean) | undefined
  linkCandidates?: (() => readonly editor/extension:LinkCandidate[]) | undefined
  linkHeadings?: ((target: string) => readonly { level: number; text: string; }[] | null) | undefined
  onCreateNote?: ((name: string) => void) | undefined
  newLinkNoun?: string | undefined
  onNewPage?: (() => void) | undefined
  onInsertTemplate?: (() => void) | undefined
  onCopyBlockLink?: ((id: string) => void) | undefined
  inlineTitle?: (() => string | null) | undefined
  noteIcon?: ((target: string) => string | null) | undefined
  onFiles?: ((files: File[]) => Promise<({ src: string; alt: string; } | null)[]>) | undefined
  placeholder?: string | undefined
  renderMarkdown?: ((md: string, asset: (src: string) => string | null) => string) | undefined
  embedBlock?: ((lang: string) => editor/extension:EmbedRenderer | null) | undefined
  collectionChart?: ((target: string, o: { view: string | null; x: string | null; y: string | null; aggregate: string | null; }) => { labels: string[]; series: { title: string; data: number[]; }[]; } | string) | undefined
  liveData?: ((url: string, spec: blocks/liveData:DataSpec) => blocks/liveData:DataValues | blocks/liveData:DataProblem | null | undefined) | undefined
  onAction?: ((address: string, o: { owner?: string; }) => void) | undefined
  actionTitle?: ((address: string) => { title: string; ready: boolean; }) | undefined
  pageTree?: ((folder: string, depth: number) => blocks/pageTree:PageNode[] | string) | undefined
  embedFile?: ((target: string) => editor/extension:EmbedRenderer | null) | undefined
  onComment?: ((sel: { from: number; to: number; quote: string; prefix: string; suffix: string; }) => void) | undefined
  onCommentClick?: ((id: string) => void) | undefined
  ai?: editor/extension:AskAi | undefined
  sendTo?: { enabled?: () => boolean; open(at: { x: number; y: number; }): void; } | undefined
function shallowEqual: (a: unknown, b: unknown) => boolean
function useEditorState: <T>(editor: Editor | null | undefined, select: (editor: Editor) => T, isEqual?: (a: T, b: T) => boolean) => T | undefined
function useEditorStatus: (editor: Editor | null | undefined) => EditorStatus | undefined
```
