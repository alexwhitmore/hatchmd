import type { InputRule } from 'prosemirror-inputrules'
import type { MarkSpec, NodeSpec, Schema } from 'prosemirror-model'
import type { Command, Plugin } from 'prosemirror-state'
import type { NodeViewConstructor } from 'prosemirror-view'
import type { RenderContext } from '@hatch/blocks'

/** Host callbacks the editor needs from the app. All optional. */
export interface EditorOptions {
  /** Turn an image src or embed target into a displayable URL. */
  resolveAsset?: (src: string, kind: 'path' | 'wikilink') => Promise<string | null> | string | null
  /**
   * The size an image had the last time it was shown, kept by the host
   * across visits. With it, an image takes its own space at once instead of
   * a placeholder that jumps when the picture arrives.
   */
  imageSizes?: ImageSizes
  /** Where a video's position is remembered (one key per vault file), or null to always start at the beginning */
  videoKey?: (src: string, kind: 'path' | 'wikilink') => string | null
  /**
   * Where each table's pinned columns are remembered, by the open note and
   * the table's header row (`key`). `set` with null forgets it (the first
   * column only, the default). Without this, pins last until the note closes
   */
  tablePins?: { get(key: string): number | null; set(key: string, pins: number | null): void }
  /** Called when a wikilink is clicked. */
  /** `peek`: open it in the side panel beside this note (Option or Alt+click, or Open in peek) */
  onOpenLink?: (target: string, opts: { newPane: boolean; peek?: boolean }) => void
  /** A link to a heading in this note (`#its-id`) was followed. The host scrolls to it. Without this, the editor scrolls itself. */
  onOpenHeading?: (id: string) => void
  /** Return true if a wikilink target exists (unresolved links render dimmed). */
  linkExists?: (target: string) => boolean
  /** The notes a [[link]] can point to, offered as soon as [[ is typed. Without it, no suggestions show */
  linkCandidates?: () => readonly LinkCandidate[]
  /** A note's headings, for [[Note#heading]] suggestions. `target` is what's typed before the # */
  linkHeadings?: (target: string) => readonly { level: number; text: string }[] | null
  /** A note that doesn't exist yet was picked from the suggestions: make it, so the new link isn't dangling */
  onCreateNote?: (name: string) => void
  /** What the [[ menu calls a note it would make: "page" in a wiki, "doc" in a team app. Default "note" */
  newLinkNoun?: string
  /** The `/` menu's Page item: make a page inside the open note and link it. Without this, the item isn't listed */
  onNewPage?: () => void
  /** The `/` menu's Template item: let the person pick a template to insert at the caret. Without this, the item isn't listed */
  onInsertTemplate?: () => void
  /** A block's menu offers "Copy synced block" with this: the host copies an embed of the block by its ^id */
  onCopyBlockLink?: (id: string) => void
  /** The note's name, which the host shows above it as its title while the note has no `# heading` first */
  inlineTitle?: () => string | null
  /** A note's own icon (an emoji from its properties), for a link drawn as a page */
  noteIcon?: (target: string) => string | null
  /** Files pasted or dropped. Return the markdown link to insert for each, or null to skip. */
  onFiles?: (files: File[]) => Promise<({ src: string; alt: string } | null)[]>
  placeholder?: string
  /** Markdown to safe HTML, for content inside components like tabs and columns. `asset` finds a picture in the vault */
  renderMarkdown?: (md: string, asset: (src: string) => string | null) => string
  /**
   * A fenced block the host draws itself, like ```base (a collection in a
   * note). Return null for languages it doesn't handle. `setSource` replaces
   * the block's text, for changes made in the drawn view.
   */
  embedBlock?: (lang: string) => EmbedRenderer | null
  /** Numbers from a collection, for ```chart blocks with `collection:`. A string is a problem to show */
  collectionChart?: (
    target: string,
    o: { view: string | null; x: string | null; y: string | null; aggregate: string | null },
  ) => { labels: string[]; series: { title: string; data: number[] }[] } | string
  /**
   * Values for components with live data (`data:` in their file), by address. Return undefined
   * while they load and call refreshBlocks once they arrive. Without it, they show what they show
   * before values arrive, and opening a note reads nothing from the network
   */
  liveData?: RenderContext['data']
  /**
   * A component button's plugin action was clicked (`data-hb-action`, its filled address).
   * `owner`: the plugin whose component it is, if one brought it. Without it, those buttons are drawn turned off
   */
  onAction?: (address: string, o: { owner?: string }) => void
  /** What an action does, for its button's tooltip, or why it can't run (a plugin that's off) */
  actionTitle?: (address: string) => { title: string; ready: boolean }
  /** The notes a ```pages block lists, as a tree (see pageTree in @hatch/blocks). Links are note paths or names, opened like [[links]]. A string is a problem to show */
  pageTree?: RenderContext['pages']
  /** An ![[embed]] the host draws itself, like a collection file. `src` is the link target */
  embedFile?: (target: string) => EmbedRenderer | null
  /**
   * Someone asked to comment on the selected text. When set, the selection
   * toolbar shows a Comment button. `quote` is the text, `prefix` and
   * `suffix` the text around it, for finding it again later.
   */
  onComment?: (sel: { from: number; to: number; quote: string; prefix: string; suffix: string }) => void
  /** A highlighted comment range was clicked. `id` is the one given to `setCommentRanges` */
  onCommentClick?: (id: string) => void
  /**
   * Ask AI about the selected text. When set (and `enabled` says yes), the
   * selection toolbar shows an Ask AI button. The person says what to change,
   * `rewrite` streams the new text back as Markdown, and nothing changes in
   * the note until they press Replace or Insert below.
   */
  ai?: AskAi
  /**
   * Send to AI in the selection toolbar: the host opens its list of
   * assistants at `at`, under the button. Off (or left out) hides the button
   */
  sendTo?: { enabled?: () => boolean; open(at: { x: number; y: number }): void }
}

/** What the selection toolbar sends to `ai.rewrite` */
export interface AskAiRequest {
  /** What the person asked for ("Make shorter") */
  instruction: string
  /** The selected text, as Markdown */
  text: string
  /** The words before and after it in the same block, for context */
  before: string
  after: string
}

/** The host's AI, for the selection toolbar */
export interface AskAi {
  /** Checked each time the toolbar is drawn. Off hides the button */
  enabled?: () => boolean
  /** The new text, piece by piece. Throw an Error with a plain sentence to show the person why it failed */
  rewrite(request: AskAiRequest, signal: AbortSignal): AsyncIterable<string>
}

/** A note a [[link]] can point to */
export interface LinkCandidate {
  /** What goes between the brackets: the note's name, or its path when the name isn't unique */
  target: string
  /** Shown in the list */
  title: string
  /** Where it is, shown quietly after the title. '' for the top of the vault */
  folder: string
  /** Other names from its properties, matched too */
  aliases?: readonly string[]
  /** Last changed, for the recent notes shown before anything is typed */
  mtime?: number
  /** A person, not a note: listed before the notes after @, and after them after [[ */
  person?: boolean
}

/** Remembered image sizes, by the same src and kind `resolveAsset` gets */
export interface ImageSizes {
  get(src: string, kind: 'path' | 'wikilink'): { width: number; height: number } | null
  set(src: string, kind: 'path' | 'wikilink', size: { width: number; height: number }): void
}

/** Draws a fenced block or embedded file in the host's own way. Return handles to update and tear down the view. */
export type EmbedRenderer = (el: HTMLElement, src: string, api: { setSource(text: string): void; editSource(): void }) => { update(src: string): void; destroy(): void }

/** What an extension's factories receive: the finished schema and the host options. */
export interface ExtensionContext {
  /** The ProseMirror schema built from all extensions */
  schema: Schema
  /** Host callbacks such as `resolveAsset` and `onOpenLink` */
  options: EditorOptions
}

/** Builds a ProseMirror command from arguments. Commands from extensions are exposed as `editor.commands`. */
export type CommandFactory = (...args: never[]) => Command

/**
 * An extension contributes schema, behavior, or both. This is the same shape
 * core features use, so plugins get the exact API the app is built on.
 *
 * @example
 * ```ts
 * const Highlighter = defineExtension({
 *   name: 'highlighter',
 *   marks: { hl: { parseDOM: [{ tag: 'mark' }], toDOM: () => ['mark', 0] } },
 *   keymap: ({ schema }) => ({ 'Mod-Shift-h': toggleMark(schema.marks.hl!) }),
 * })
 * ```
 */
export interface Extension<Commands extends Record<string, CommandFactory> = Record<string, CommandFactory>> {
  /** Unique name of the extension */
  name: string
  /** Higher runs first for keymaps and input rules. Default 100. */
  priority?: number
  /** New block or inline node types, keyed by node name */
  nodes?: Record<string, NodeSpec>
  /** New mark types such as bold, keyed by mark name */
  marks?: Record<string, MarkSpec>
  /** Typing patterns that transform text, like `# ` becoming a heading */
  inputRules?: (ctx: ExtensionContext) => InputRule[]
  /** Keyboard shortcuts, for example "Mod-b" */
  keymap?: (ctx: ExtensionContext) => Record<string, Command>
  /** Raw ProseMirror plugins, for decorations and other low level behavior */
  plugins?: (ctx: ExtensionContext) => Plugin[]
  /** Custom drawing for nodes, keyed by node name */
  nodeViews?: (ctx: ExtensionContext) => Record<string, NodeViewConstructor>
  /** Named commands, available as `editor.commands.<name>()` */
  commands?: (ctx: ExtensionContext) => Commands
}

/** Identity helper that keeps command types for `editor.commands`. */
export function defineExtension<C extends Record<string, CommandFactory>>(ext: Extension<C>): Extension<C> {
  return ext
}

type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never

/** The merged command map of a list of extensions. */
export type CommandsOf<E extends readonly Extension[]> = UnionToIntersection<{ [K in keyof E]: E[K] extends Extension<infer C> ? C : never }[number]>
