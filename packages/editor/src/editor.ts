import { isVideo } from '@hatch/markdown'
import { onViewportChange } from '@hatch/ui-dom'
import { baseKeymap } from 'prosemirror-commands'
import { dropCursor } from 'prosemirror-dropcursor'
import { gapCursor } from 'prosemirror-gapcursor'
import { history, redo, undo } from 'prosemirror-history'
import { inputRules, undoInputRule } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import { DOMParser, Fragment, type MarkSpec, type Node as PMNode, type NodeSpec, Schema, Slice } from 'prosemirror-model'
import { type Command, EditorState, Plugin, Selection, TextSelection, type Transaction } from 'prosemirror-state'
import { EditorView, type NodeViewConstructor } from 'prosemirror-view'
import { revealCaret } from './caretScroll.ts'
import { blockHooks } from './codeBlocks.ts'
import { type DocMeta, fragmentToMarkdown, markdownToFragment, markdownToPM, pmToMarkdown } from './bridge.ts'
import { coreExtensions } from './core.ts'
import { focusVideo } from './videoFocus.ts'
import { collab, cursorsPlugin, getVersion, receiveTransaction, type RemoteCursor, sendableSteps, setCursorsMeta, stepsFromJSON } from './collab.ts'
import type { CommandFactory, CommandsOf, EditorOptions, Extension, ExtensionContext } from './extension.ts'
import { cleanPastedHtml, pastedHtmlHasText } from './pasteClean.ts'
import { lineBelow } from './lineBelow.ts'

/** Options for `createEditor`: where to mount, the starting Markdown, extensions and callbacks. Also takes every `EditorOptions` host callback. */
export interface CreateEditorConfig<E extends readonly Extension[]> extends EditorOptions {
  /** Element to mount into */
  mount: HTMLElement
  /** Initial Markdown */
  content?: string
  /** Extensions added after the core set (or replacing it with `replaceCore`) */
  extensions?: E
  /** Use only the given extensions, with no core set. Rarely needed. */
  replaceCore?: boolean
  /** Set false for a read-only view. Defaults to true. */
  editable?: boolean
  /** Fires after each change that alters the document */
  onChange?: (editor: Editor) => void
  /** Fires when the caret or selection moves */
  onSelectionChange?: (editor: Editor) => void
  /**
   * @deprecated Ignored since 0.2.0: the editor no longer puts CSS in the page.
   * Import `@hatchmd/editor/style.css`, or call `installEditorStyles()` where you can't import CSS.
   */
  styles?: boolean
}

/** Turns each extension command factory into a function that runs the command on the editor and returns whether it applied. */
export type BoundCommands<C> = { [K in keyof C]: C[K] extends (...a: infer A) => Command ? (...a: A) => boolean : never }

/** A running editor. Create one with `createEditor`. */
export interface Editor<C = unknown> {
  /** The underlying ProseMirror view, for anything this API does not cover */
  readonly view: EditorView
  /** The ProseMirror schema built from the extensions */
  readonly schema: Schema
  /** Typed commands from every extension, e.g. `editor.commands.toggleBold()` */
  readonly commands: BoundCommands<C>
  /** The whole note as Markdown, with frontmatter */
  getMarkdown(): string
  /** Raw frontmatter block (with --- fences), or null */
  getFrontmatter(): string | null
  /** Replace the frontmatter. Counts as an edit and fires onChange. */
  setFrontmatter(raw: string | null): void
  /** Insert Markdown at the caret, as blocks (a template, a snippet) */
  insertMarkdown(md: string): void
  /** Replace the document. Resets undo history unless `keepHistory`. */
  setMarkdown(md: string, opts?: { keepHistory?: boolean }): void
  /**
   * Parse a note ahead of time, when someone is about to open it. A later
   * `setMarkdown` with the same text skips parsing. Keeps the last few.
   */
  prepare(md: string): void
  /**
   * Start editing together. Everyone in a session starts from the same
   * document (`doc` from a snapshot, or this editor's own) at `version`.
   */
  startCollab(opts: { version: number; clientID: string; doc?: unknown; meta?: DocMeta }): void
  /** Leave the editing session */
  stopCollab(): void
  /** The document and its settings, for others to start from */
  collabSnapshot(): { doc: unknown; meta: DocMeta; version: number } | null
  /** The session version this editor is at, or null outside a session */
  collabVersion(): number | null
  /** Local steps not yet confirmed, as JSON */
  sendable(): { version: number; steps: unknown[]; clientID: string } | null
  /** Steps from the session, in order (ours come back as confirmation) */
  receive(steps: { step: unknown; client: string }[]): void
  /** Show other people's carets and selections */
  setRemoteCursors(cursors: RemoteCursor[]): void
  /**
   * Call `listener` after anything about the editor changes: the text, the caret,
   * focus, whether it's editable, or the frontmatter. Returns the function that stops it.
   * `useEditorState` from `@hatchmd/editor/react` is built on it.
   */
  subscribe(listener: () => void): () => void
  /** Whether the text differs from the last `setMarkdown`, `markSaved` or the starting content. Undoing back to it counts as unchanged */
  hasUnsavedChanges(): boolean
  /** Mark the current text as saved, so `hasUnsavedChanges` is false until the next edit */
  markSaved(): void
  /** Is this mark or node active at the caret? Optionally match attributes too. */
  isActive(markOrNode: string, attrs?: Record<string, unknown>): boolean
  /** Move focus into the editor, optionally to the start or end. `below` puts the caret on an empty line after the last block, adding one if needed */
  focus(where?: 'start' | 'end' | 'below'): void
  /** Remove the editor from the page and free its listeners */
  destroy(): void
}

const fileInserters = new WeakMap<EditorView, (files: File[]) => Promise<void>>()
/** Insert files (images) at the caret, the same way a paste does. In a component that shows pictures, they join it */
export function insertFiles(view: EditorView, files: File[]): Promise<void> {
  return fileInserters.get(view)?.(files) ?? Promise.resolve()
}

/** Ask for pictures with the system file picker. `fn` gets them, if any were picked */
export function choosePictures(fn: (files: File[]) => void): void {
  chooseFiles('image/*', fn)
}

/** Ask for videos with the system file picker, then insert them like insertFiles */
export function pickVideos(view: EditorView): void {
  // The new player keeps the keys it was given, so K plays it
  chooseFiles('video/*,.mp4,.m4v,.mov,.webm,.ogv', (files) => void insertFiles(view, files).then(() => !view.dom.contains(document.activeElement) && view.focus()))
}

function chooseFiles(accept: string, fn: (files: File[]) => void): void {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = accept
  input.multiple = true
  // In the page until a pick or a cancel: iOS let go of a detached input, so the first pick was lost
  input.hidden = true
  document.body.append(input)
  input.addEventListener('change', () => {
    if (input.files?.length) fn([...input.files])
    input.remove()
  })
  input.addEventListener('cancel', () => input.remove())
  input.click()
}

/** Ask for pictures with the system file picker, then insert them like insertFiles */
export function pickPictures(view: EditorView): void {
  choosePictures((files) => void insertFiles(view, files).then(() => view.focus()))
}

/**
 * Reads pasted HTML. The schema's own rules, plus one: a code block keeps the
 * language that paste cleanup (and a Hatch editor) writes as `data-lang`.
 */
export function createClipboardParser(schema: Schema): DOMParser {
  const rules = DOMParser.fromSchema(schema).rules
  if (!schema.nodes.code_block) return new DOMParser(schema, rules)
  return new DOMParser(schema, [{ tag: 'pre', node: 'code_block', preserveWhitespace: 'full', getAttrs: (d) => ({ lang: d.getAttribute('data-lang') ?? '' }) }, ...rules])
}

/** Build the ProseMirror schema for a set of extensions (core included by default). */
export function createSchema(extra: readonly Extension[] = [], replaceCore = false): Schema {
  return buildSchema([...(replaceCore ? [] : coreExtensions), ...extra])
}

function buildSchema(exts: readonly Extension[]): Schema {
  const nodes: Record<string, NodeSpec> = {}
  const marks: Record<string, MarkSpec> = {}
  for (const e of exts) {
    Object.assign(nodes, e.nodes)
    Object.assign(marks, e.marks)
  }
  // doc first, text last, as ProseMirror expects a stable order
  const { doc, text, ...rest } = nodes
  if (!doc || !text) throw new Error('The editor needs the doc and text nodes')
  return new Schema({ nodes: { doc, ...rest, text }, marks })
}

/**
 * Create a Markdown editor in an element. Markdown goes in and comes out unchanged
 * where you did not edit it.
 *
 * @example
 * ```ts
 * const editor = createEditor({
 *   mount: document.getElementById('editor')!,
 *   content: '# Hello',
 *   onChange: (e) => save(e.getMarkdown()),
 * })
 * editor.commands.toggleBold()
 * ```
 *
 * @param config Where to mount, the starting Markdown, extra extensions and callbacks
 * @returns The editor, with typed commands from every extension
 */
export function createEditor<const E extends readonly Extension[] = []>(config: CreateEditorConfig<E>): Editor<CommandsOf<typeof coreExtensions> & CommandsOf<E>> {
  const exts = [...(config.replaceCore ? [] : coreExtensions), ...(config.extensions ?? [])].sort((a, b) => (b.priority ?? 100) - (a.priority ?? 100))
  const schema = buildSchema(exts)
  const options: EditorOptions = config
  const ctx: ExtensionContext = { schema, options }

  const rules = exts.flatMap((e) => e.inputRules?.(ctx) ?? [])
  const keymaps = exts.map((e) => e.keymap?.(ctx)).filter(Boolean) as Record<string, Command>[]
  const extraPlugins = exts.flatMap((e) => e.plugins?.(ctx) ?? [])
  const nodeViews: Record<string, NodeViewConstructor> = {}
  const factories: Record<string, CommandFactory> = {}
  for (const e of exts) {
    Object.assign(nodeViews, e.nodeViews?.(ctx))
    Object.assign(factories, e.commands?.(ctx))
  }

  // Merge keymaps so several extensions can bind the same key (first wins, falls through)
  const merged: Record<string, Command> = {}
  for (const km of keymaps) {
    for (const [key, cmd] of Object.entries(km)) {
      const prev = merged[key]
      merged[key] = prev ? (s, d, v) => prev(s, d, v) || cmd(s, d, v) : cmd
    }
  }

  let meta: DocMeta = { frontmatter: null, trailing: '\n' }
  let collabOn = false
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const fn of [...listeners]) fn()
  }
  // Tells subscribers about every new state, whether it came from an edit or a new document, and about focus
  const watch = new Plugin({
    view: () => (queueMicrotask(notify), { update: notify }),
    props: { handleDOMEvents: { focus: () => (notify(), false), blur: () => (notify(), false) } },
  })

  // Extension plugins go first so their key handlers (slash menu, tables)
  // win over the default keymaps.
  const plugins = (): Plugin[] => [
    ...extraPlugins,
    inputRules({ rules }),
    keymap({ 'Mod-z': undo, 'Mod-Shift-z': redo, 'Mod-y': redo, Backspace: undoInputRule }),
    keymap(merged),
    keymap(baseKeymap),
    history(),
    watch,
    dropCursor({ color: 'var(--h-accent)', width: 2 }),
    gapCursor(),
  ]

  // Notes parsed by prepare(), newest last. Documents are immutable, so one can be reused as is.
  const prepared = new Map<string, ReturnType<typeof markdownToPM>>()
  const PREPARED = 4
  const parse = (md: string) => {
    const hit = prepared.get(md)
    if (!hit) return markdownToPM(schema, md)
    prepared.delete(md)
    return { doc: hit.doc, meta: { ...hit.meta } }
  }

  const makeState = (md: string) => {
    const parsed = parse(md)
    meta = parsed.meta
    return EditorState.create({ doc: parsed.doc, plugins: plugins() })
  }

  type Commands = CommandsOf<typeof coreExtensions> & CommandsOf<E>
  // Filled in below, once the view exists: the view's callbacks read it later
  const self = {} as { editor: Editor<Commands> }
  const view: EditorView = new EditorView(config.mount, {
    state: makeState(config.content ?? ''),
    nodeViews,
    editable: () => config.editable !== false,
    attributes: { class: 'h-editor', spellcheck: 'true' },
    dispatchTransaction(tr: Transaction) {
      const next = view.state.apply(tr)
      view.updateState(next)
      if (tr.docChanged) config.onChange?.(self.editor)
      if (tr.selectionSet || tr.docChanged) {
        config.onSelectionChange?.(self.editor)
        revealCaret(view)
      }
    },
    clipboardTextParser: (text, $context) => {
      if ($context.parent.type.spec.code) return new Slice(Fragment.from(text ? schema.text(text) : []), 0, 0)
      const frag = markdownToFragment(schema, text)
      // A single paragraph merges into the current line; structure stays intact
      const inline = frag.childCount === 1 && frag.firstChild!.type === schema.nodes.paragraph
      return inline ? Slice.maxOpen(frag) : new Slice(frag, 0, 0)
    },
    clipboardTextSerializer: (slice) => fragmentToMarkdown(slice.content),
    // Word, Google Docs and spreadsheets: plain tags in, their own markup out
    transformPastedHTML: (html) => cleanPastedHtml(html),
    clipboardParser: createClipboardParser(schema),
    handlePaste(v, event) {
      const files = [...(event.clipboardData?.files ?? [])]
      if (!files.length || !options.onFiles) return false
      // Excel and Word also put a picture of the selection on the clipboard: the text wins
      if (pastedHtmlHasText(event.clipboardData?.getData('text/html') ?? '')) return false
      void insertFiles(v, files, null)
      return true
    },
    handleDrop(v, event) {
      const files = [...(event.dataTransfer?.files ?? [])]
      if (!files.length || !options.onFiles) return false
      const at = v.posAtCoords({ left: event.clientX, top: event.clientY })
      // Dropped on a component that shows pictures (a carousel): they join it
      const into = at ? (blockHooks(options)?.pictureAt(v, at.inside >= 0 ? at.inside : at.pos) ?? null) : null
      if (into && files.every((f) => f.type.startsWith('image/'))) void addFilesToBlock(v, files, into.pos)
      else void insertFiles(v, files, at?.pos ?? null)
      return true
    },
  })
  const stopCaret = typeof addEventListener === 'function' ? onViewportChange(() => revealCaret(view)) : () => {}

  fileInserters.set(view, (files) => {
    if (!options.onFiles) return Promise.resolve()
    // With the caret in a component that shows pictures (a carousel), they join it
    const into = blockHooks(options)?.pictureAt(view, null) ?? null
    return into && files.every((f) => f.type.startsWith('image/')) ? addFilesToBlock(view, files, into.pos) : insertFiles(view, files, null)
  })

  /** Save pictures and add them to the component at `pos`. Never rejects, like insertFiles */
  async function addFilesToBlock(v: EditorView, files: File[], pos: number) {
    const results: ({ src: string; alt: string } | null)[] = await options.onFiles!(files).catch((error: unknown) => {
      console.error('[hatch] adding pictures failed:', error)
      return []
    })
    const saved = results.flatMap((r) => (r ? [r.src] : []))
    if (v.isDestroyed || !saved.length) return
    // The note changed while they saved and the component isn't there now: they go in as pictures
    if (!blockHooks(options)?.addPictures(v, Math.min(pos, v.state.doc.content.size), saved)) placeImages(v, results, null)
  }

  /** Never rejects: a failed save is the host's to report, and a paste or drop has nobody to tell */
  async function insertFiles(v: EditorView, files: File[], at: number | null) {
    const results = await options.onFiles!(files).catch((error: unknown) => {
      console.error('[hatch] inserting files failed:', error)
      return []
    })
    // The note was closed, or edited, while the files saved
    if (v.isDestroyed || !results.some(Boolean)) return
    placeImages(v, results, at)
  }

  function placeImages(v: EditorView, results: ({ src: string; alt: string } | null)[], at: number | null) {
    let tr = v.state.tr
    if (at !== null) tr = tr.setSelection(TextSelection.create(tr.doc, Math.min(at, tr.doc.content.size)))
    for (const r of results) {
      if (!r) continue
      const node = schema.nodes.image!.create({ src: r.src, alt: r.alt })
      // A video takes a line of its own, never the middle of a sentence
      tr = tr.replaceSelectionWith(isVideo(r.src) ? schema.nodes.paragraph!.create(null, node) : node)
    }
    v.dispatch(tr.scrollIntoView())
    // A new video's player takes the keys, so "K to play" works straight after adding it
    const last = results.findLast((r) => r && isVideo(r.src))
    const spot = last ? videoNear(v.state.doc, last.src, v.state.selection.from) : -1
    if (spot >= 0) focusVideo(v.nodeDOM(spot))
  }

  /** Where the video with this file sits, nearest `pos` (it was just put there) */
  function videoNear(doc: PMNode, src: string, pos: number): number {
    let best = -1
    doc.descendants((n, at) => {
      if (n.type === schema.nodes.image && n.attrs.src === src && (best < 0 || Math.abs(at - pos) < Math.abs(best - pos))) best = at
    })
    return best
  }

  const commands = {} as Record<string, (...a: unknown[]) => boolean>
  for (const [name, factory] of Object.entries(factories)) {
    commands[name] = (...args: unknown[]) => {
      const ok = factory(...(args as never[]))(view.state, view.dispatch, view)
      view.focus()
      return ok
    }
  }

  let saved = { doc: view.state.doc, frontmatter: meta.frontmatter }
  const markSaved = () => {
    saved = { doc: view.state.doc, frontmatter: meta.frontmatter }
  }

  self.editor = {
    view,
    schema,
    commands: commands as unknown as BoundCommands<Commands>,
    getMarkdown: () => pmToMarkdown(view.state.doc, meta),
    getFrontmatter: () => meta.frontmatter,
    setFrontmatter(raw) {
      if (raw === meta.frontmatter) return
      meta = { ...meta, frontmatter: raw }
      config.onChange?.(self.editor)
      notify()
    },
    insertMarkdown(md) {
      const frag = markdownToFragment(schema, md)
      if (!frag.childCount) return
      const { $from } = view.state.selection
      const parent = $from.parent
      // An empty line is replaced by the blocks. Otherwise they go after the current block.
      // Only a top-level empty line is replaced: inside a table cell or list item the blocks would split it
      let tr = view.state.tr
      let at: number
      if (parent.isTextblock && parent.content.size === 0 && $from.depth === 1) {
        at = $from.before()
        tr = tr.replaceWith(at, $from.after(), frag)
      } else {
        at = $from.depth > 0 ? $from.after(1) : view.state.doc.content.size
        tr = tr.insert(at, frag)
      }
      // Caret at the end of what was added
      tr.setSelection(Selection.near(tr.doc.resolve(Math.min(at + frag.size, tr.doc.content.size)), -1))
      view.dispatch(tr.scrollIntoView())
      view.focus()
    },
    setMarkdown(md, opts) {
      if (opts?.keepHistory) {
        const parsed = markdownToPM(schema, md)
        meta = parsed.meta
        view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, parsed.doc.content))
      } else if (collabOn) {
        // In a session the document is replaced by an edit everyone gets
        const parsed = markdownToPM(schema, md)
        meta = parsed.meta
        view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, parsed.doc.content))
      } else {
        view.updateState(makeState(md))
      }
      markSaved()
      notify()
    },
    prepare(md) {
      if (prepared.has(md)) return
      prepared.set(md, markdownToPM(schema, md))
      if (prepared.size > PREPARED) prepared.delete(prepared.keys().next().value!)
    },
    startCollab(o) {
      const doc = o.doc ? schema.nodeFromJSON(o.doc) : view.state.doc
      if (o.meta) meta = { ...o.meta }
      collabOn = true
      const sel = view.state.selection
      const state = EditorState.create({ doc, plugins: [...plugins(), collab({ version: o.version, clientID: o.clientID }), cursorsPlugin()] })
      view.updateState(state)
      // Keep the caret where it was if the document is the same one
      if (!o.doc) {
        try {
          view.dispatch(
            view.state.tr
              .setSelection(TextSelection.create(view.state.doc, Math.min(sel.anchor, view.state.doc.content.size), Math.min(sel.head, view.state.doc.content.size)))
              .setMeta('addToHistory', false),
          )
        } catch {}
      } else config.onChange?.(self.editor)
    },
    stopCollab() {
      if (!collabOn) return
      collabOn = false
      view.updateState(EditorState.create({ doc: view.state.doc, selection: view.state.selection, plugins: plugins() }))
    },
    collabSnapshot() {
      if (!collabOn) return null
      return { doc: view.state.doc.toJSON(), meta: { ...meta }, version: getVersion(view.state) }
    },
    collabVersion: () => (collabOn ? getVersion(view.state) : null),
    sendable() {
      if (!collabOn) return null
      const s = sendableSteps(view.state)
      return s ? { version: s.version, steps: s.steps.map((x) => x.toJSON() as unknown), clientID: String(s.clientID) } : null
    },
    receive(steps) {
      if (!collabOn || !steps.length) return
      const parsed = stepsFromJSON(
        view.state,
        steps.map((s) => s.step),
      )
      view.dispatch(
        receiveTransaction(
          view.state,
          parsed,
          steps.map((s) => s.client),
          { mapSelectionBackward: true },
        ),
      )
    },
    setRemoteCursors(cursors) {
      if (!collabOn) return
      view.dispatch(setCursorsMeta(view.state.tr, cursors).setMeta('addToHistory', false))
    },
    isActive(name, attrs) {
      const { state } = view
      const mark = schema.marks[name]
      if (mark) {
        const { from, $from, to, empty } = state.selection
        return empty ? !!mark.isInSet(state.storedMarks ?? $from.marks()) : state.doc.rangeHasMark(from, to, mark)
      }
      const { $from } = state.selection
      for (let d = $from.depth; d > 0; d--) {
        const n = $from.node(d)
        if (n.type.name === name && (!attrs || Object.entries(attrs).every(([k, v]) => n.attrs[k] === v))) return true
      }
      return false
    },
    focus(where) {
      if (where === 'below') return lineBelow(view)
      if (where) {
        const sel = where === 'start' ? TextSelection.atStart(view.state.doc) : TextSelection.atEnd(view.state.doc)
        view.dispatch(view.state.tr.setSelection(sel))
      }
      view.focus()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    hasUnsavedChanges: () => saved.frontmatter !== meta.frontmatter || !saved.doc.eq(view.state.doc),
    markSaved,
    destroy() {
      stopCaret()
      listeners.clear()
      view.destroy()
    },
  }
  return self.editor
}
