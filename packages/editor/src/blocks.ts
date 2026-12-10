import { headingsOf, jumpToHeading } from './headings.ts'
import {
  type BlockDef,
  type PageNode,
  BLOCKS,
  customBlocks,
  addPictures,
  setFlag,
  BLOCKS_CSS,
  webEmbed,
  blockDef,
  pictureSlot,
  claims,
  customBlocksCss,
  customPart,
  customVersion,
  onCustomBlocks,
  redrawKeepingMore,
  renderBlock,
  showTab,
  syncScrollers,
  wireCharts,
  wireMore,
  wireScrollers,
  wireTabs,
} from '@hatch/blocks'
import { installControls } from '@hatch/theme'
import { button } from '@hatch/ui-dom'
import type { Node } from 'prosemirror-model'
import { type EditorState, Plugin, Selection, TextSelection } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { defineExtension, type EditorOptions, type EmbedRenderer } from './extension.ts'
import { caretPopup } from './popup.ts'
import { hasActions, keepActionFocus, tipActions, wireActions } from './blockActions.ts'
import { codeBlockView, drawsMermaid, editingKey, type EditingState } from './codeBlocks.ts'
import { colorComponentsAs } from './highlight.ts'
import type { SlashItem } from './slash.ts'
import { accept, diagKey, diagnostics, isBlock, newLine, type SuggestState, suggestAt, suggestKey, typedHere, typingLine } from './blockAssist.ts'
import { isBelowLastBlock } from './lineBelow.ts'

/**
 * Markdown components: ```chart, ```progress, ```tabs and friends.
 *
 *  - Each shows its result, with the source under it while the caret is in it.
 *  - Problems are marked on their line, with the reason under the source.
 *  - Suggestions pop up while typing keys, values and form field types.
 *    Ctrl+Space asks for them on an empty line.
 *  - Typing ``` at the start of a line suggests block names.
 */

/**
 * Inside a note, the note's rhythm spaces a component like any other block (editor.css).
 * The block styles carry outer margins for pages without that rhythm (published sites), and
 * sit outside the app's cascade layers, so these overrides go in the same unlayered sheet.
 * A vault's own component keeps 4px of room around it for focus rings: that room reaches into the gap.
 */
const IN_NOTE_CSS = `
.h-editor .h-rendered-block > .h-rendered-out > :first-child { margin-top: 0; }
.h-editor .h-rendered-block > .h-rendered-out > :last-child { margin-bottom: 0; }
.h-editor .h-rendered-block > .h-rendered-out > .hb-custom:first-child { margin-top: -4px; }
.h-editor .h-rendered-block > .h-rendered-out > .hb-custom:last-child { margin-bottom: -4px; }
.h-editor .hb-web { margin: 0; }
`

let styled = false
/** Adds the styles blocks draw with to the page, once. Anything that shows a block outside a note (a preview) calls it first */
export function injectStyles() {
  if (styled || typeof document === 'undefined') return
  styled = true
  const el = document.createElement('style')
  el.dataset.hatch = 'blocks'
  el.textContent = BLOCKS_CSS + IN_NOTE_CSS
  document.head.prepend(el)
  // The vault's own components, right after, so they follow along when they change
  const own = document.createElement('style')
  own.dataset.hatch = 'components'
  own.textContent = customBlocksCss()
  el.after(own)
  onCustomBlocks(() => {
    own.textContent = customBlocksCss()
  })
  // Tick boxes in form previews use the one shared checkbox
  installControls()
}

const LINK = '#hb-link:'
const escHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
let seq = 0
/** Redraw tables of contents when headings change */
const tocs = new WeakMap<EditorView, Set<() => void>>()
/** Bumped when the host's data changes (a collection was edited), so blocks that show it redraw */
const dataVersion = new WeakMap<EditorView, number>()

/**
 * Rebuild every block view in an editor, so code blocks that just became (or
 * stopped being) one of the vault's components get the right view. A new
 * node view entry makes ProseMirror redraw, without touching the document.
 */
const rebuilding = new WeakSet<EditorView>()
function rebuild(view: EditorView) {
  if (rebuilding.has(view)) return
  rebuilding.add(view)
  queueMicrotask(() => {
    rebuilding.delete(view)
    if (view.isDestroyed) return
    view.setProps({ nodeViews: { ...view.props.nodeViews, hatch_components: () => ({ dom: document.createElement('div') }) } })
  })
}

/** Picture URLs that come later (the host reads the file first): drawn with a stand-in, filled in once known */
const LATER = '#hb-asset:'
function assetFor(options: EditorOptions) {
  return (src: string): string | null => {
    // Found the way [[links]] are, so a name or a path both work
    const got = options.resolveAsset?.(src, 'wikilink') ?? null
    return typeof got === 'string' || got === null ? got : LATER + encodeURIComponent(src)
  }
}
function fillLater(out: HTMLElement, options: EditorOptions) {
  out.querySelectorAll<HTMLImageElement>(`img[src^="${LATER}"]`).forEach((img) => {
    const src = decodeURIComponent(img.getAttribute('src')!.slice(LATER.length))
    img.removeAttribute('src')
    // Seen before: it takes its own size now, so nothing moves when it arrives
    const known = options.imageSizes?.get(src, 'wikilink')
    if (known) {
      img.width = known.width
      img.height = known.height
    }
    void Promise.resolve(options.resolveAsset?.(src, 'wikilink')).then((url) => {
      if (url) img.src = url
    })
  })
}

const takesPictures = (n: Node | null | undefined, at: number) => (n && n.type.name === 'code_block' && pictureSlot(blockDef(n.attrs.lang as string)) ? { pos: at, node: n } : null)

/** The component block at a document position (or holding it) that takes pictures, as its position and node */
export function pictureBlockAt(view: EditorView, pos: number | null): { pos: number; node: Node } | null {
  const $pos = view.state.doc.resolve(Math.min(pos ?? view.state.selection.from, view.state.doc.content.size))
  for (let d = $pos.depth; d > 0; d--) {
    const hit = takesPictures($pos.node(d), $pos.before(d))
    if (hit) return hit
  }
  return takesPictures($pos.nodeAfter, $pos.pos)
}

const dropTargets = new WeakMap<EditorView, HTMLElement>()
function markDropTarget(view: EditorView, el: HTMLElement | null) {
  const was = dropTargets.get(view)
  if (was === el) return
  was?.classList.remove('h-block-drop')
  if (el) {
    el.classList.add('h-block-drop')
    dropTargets.set(view, el)
  } else dropTargets.delete(view)
}

/**
 * Add pictures (vault paths or names, as a note links them) to the component
 * at a position: new slides for a carousel, a new photo for a gallery. Returns
 * false, changing nothing, when no component there takes pictures.
 */
export function addPicturesToBlock(view: EditorView, pos: number | null, pictures: string[]): boolean {
  const hit = pictureBlockAt(view, pos)
  if (!hit) return false
  const next = addPictures(blockDef(hit.node.attrs.lang as string), hit.node.textContent, pictures)
  if (next === null) return false
  const text = next.replace(/\n$/, '')
  view.dispatch(view.state.tr.replaceWith(hit.pos + 1, hit.pos + hit.node.nodeSize - 1, text ? view.state.schema.text(text) : []))
  return true
}

/** A page tree whose links are notes: each becomes a link the editor opens like a [[link]] */
const linkTree = (got: PageNode[] | string): PageNode[] | string =>
  typeof got === 'string' ? got : got.map((n) => ({ ...n, link: n.link === null ? null : LINK + encodeURIComponent(n.link), children: linkTree(n.children) as PageNode[] }))

/** The host's data changed: redraw blocks that show it */
export function refreshBlocks(view: EditorView) {
  dataVersion.set(view, (dataVersion.get(view) ?? 0) + 1)
  tocs.get(view)?.forEach((f) => f())
}

/**
 * The "Done" button under a component's source. It closes the source, the
 * same as Escape or a click anywhere else. It wears the app's small button
 * (`h-btn sm`), so it looks like every other button.
 */
function doneButton(view: EditorView, getPos: () => number | undefined): HTMLElement {
  const bar = document.createElement('div')
  bar.className = 'h-block-actions'
  bar.contentEditable = 'false'
  const b = button({
    label: 'Done',
    size: 'sm',
    className: 'h-block-done',
    title: 'Close the source (Esc)',
    // The caret stays in the editor
    keepFocus: true,
    onClick: () => {
      const pos = getPos()
      if (pos !== undefined) leaveBlock(view, pos)
    },
  })
  bar.append(b)
  return bar
}

function blockView(options: EditorOptions) {
  injectStyles()
  return (node: Node, view: EditorView, getPos: () => number | undefined) => {
    const dom = document.createElement('div')
    dom.className = 'h-rendered h-rendered-block'
    const out = document.createElement('div')
    out.className = 'h-rendered-out'
    out.contentEditable = 'false'
    const pre = document.createElement('pre')
    pre.className = 'h-code'
    pre.dataset.lang = node.attrs.lang as string
    const code = document.createElement('code')
    pre.append(code)
    const actions = doneButton(view, getPos)
    dom.append(out, pre, actions)
    const id = `hb-e${++seq}`
    const lang = (node.attrs.lang as string).toLowerCase()
    let last = ''
    let lastHtml = ''
    const draw = () => {
      const src = node.textContent
      const heads = lang === 'toc' ? headingsOf(view.state.doc).map(({ level, text, id }) => ({ level, text, id })) : []
      const own = customPart(blockDef(lang))
      // Charts follow their collection, and live components their values
      const follows = lang === 'chart' || lang === 'pages' || !!own?.data || (!!own && hasActions(own.template))
      const k = `${src}\n${JSON.stringify(heads)}\n${follows ? (dataVersion.get(view) ?? 0) : ''}\n${own ? customVersion : ''}`
      if (k === last) return
      last = k
      // Keep the open tab across redraws
      const open = [...out.querySelectorAll('.hb-tablist [role=tab]')].findIndex((t) => t.getAttribute('aria-selected') === 'true')
      const html = renderBlock(lang, src, {
        link: (t) => LINK + encodeURIComponent(t),
        markdown: (md) =>
          options.renderMarkdown?.(md, assetFor(options)) ??
          md
            .split(/\n{2,}/)
            .map((p) => `<p>${escHtml(p)}</p>`)
            .join(''),
        headings: heads,
        id,
        collection: options.collectionChart,
        // Page tree links are notes, opened like [[links]]
        ...(options.pageTree ? { pages: (folder: string, depth: number) => linkTree(options.pageTree!(folder, depth)) } : {}),
        asset: assetFor(options),
        ...(options.liveData ? { data: options.liveData } : {}),
        ...(options.onAction ? { actions: true } : {}),
      })
      // Same picture: leave the DOM alone, so a click in progress isn't lost
      if (html === lastHtml) return tipActions(out, options)
      lastHtml = html
      keepActionFocus(out, () => redrawKeepingMore(out, html))
      tipActions(out, options)
      // The first time, the tab the block asks for ("open: Linux")
      showTab(
        out,
        open >= 0
          ? open
          : Math.max(
              0,
              [...out.querySelectorAll('.hb-tablist [role=tab]')].findIndex((t) => t.getAttribute('aria-selected') === 'true'),
            ),
      )
      // Pictures from the vault inside columns, tabs or a component
      fillLater(out, options)
      if (own) {
        // Once it's on the page and laid out: the scroll buttons can tell where the ends are
        requestAnimationFrame(() => syncScrollers(out))
      }
    }
    draw()
    const unwireTabs = wireTabs(out)
    const unwireCharts = wireCharts(out)
    const unwireScroll = wireScrollers(out)
    const unwireMore = wireMore(out)
    // The vault's components changed: redraw, or become plain code when this one is gone
    const unlisten = onCustomBlocks(() => {
      if (!claims(lang, node.textContent)) rebuild(view)
      else draw()
    })
    const unwire = () => {
      unwireTabs()
      unwireCharts()
      unwireScroll()
      unwireMore()
      unlisten()
    }
    // Contents follow the headings, charts their collection, and action buttons their plugin
    const part = customPart(blockDef(lang))
    if (lang === 'toc' || lang === 'chart' || lang === 'pages' || part?.data || (part && hasActions(part.template))) {
      if (!tocs.has(view)) tocs.set(view, new Set())
      tocs.get(view)!.add(draw)
    }

    const follow = (a: HTMLAnchorElement, newPane: boolean) => {
      const href = a.getAttribute('href') ?? ''
      if (href.startsWith(LINK)) options.onOpenLink?.(decodeURIComponent(href.slice(LINK.length)), { newPane })
      else if (href.startsWith('#') && options.onOpenHeading) options.onOpenHeading(decodeURIComponent(href.slice(1)))
      else if (href.startsWith('#')) {
        const target = headingsOf(view.state.doc).find((h) => h.id === decodeURIComponent(href.slice(1)))
        if (target) jumpToHeading(view, target.pos)
      } else if (/^(https?:|mailto:)/i.test(href)) window.open(href, '_blank', 'noopener')
    }
    // Links never navigate the app: the click is cancelled and handled here
    out.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('a')
      if (!a) return
      e.preventDefault()
      if (e.button === 0) follow(a, e.metaKey || e.ctrlKey)
    })
    out.addEventListener('auxclick', (e) => {
      if ((e.target as HTMLElement).closest('a')) e.preventDefault()
    })
    // The form preview works: typing and picking stay in it, Send says where it would go
    const control = (t: EventTarget | null) =>
      !!(t as HTMLElement | null)?.closest?.(
        '.hb-form :is(input, select, textarea, button, label), [data-hb-custom] :is(button:is([data-hb-scroll], [data-hb-at], [data-hb-action], [data-hb-more], [aria-disabled]), [data-hb-n][tabindex])',
      )
    out.addEventListener('click', (e) => {
      const send = (e.target as HTMLElement).closest('[data-hb-preview-send]')
      const note = send?.closest('.hb-form')?.querySelector('.hb-form-note')
      if (note) note.textContent = 'This is a preview, so nothing was sent. On your published site, this sends the form.'
    })
    wireActions(out, options, () => customPart(blockDef(lang))?.owner)
    // A component's checkbox: ticking it writes the new value into the block's text, which redraws it
    out.addEventListener('click', (e) => {
      const box = (e.target as HTMLElement).closest<HTMLElement>('[data-hb-custom] [data-hb-at]')
      const pos = getPos()
      if (!box || pos === undefined || !view.editable) return
      const next = setFlag(node.textContent, box.dataset.hbAt!, box.getAttribute('aria-checked') !== 'true')
      if (next === null) return
      const text = next.replace(/\n$/, '')
      view.dispatch(view.state.tr.replaceWith(pos + 1, pos + node.nodeSize - 1, text ? view.state.schema.text(text) : []))
      // The block redrew: focus goes back to the same box, so Space ticks again and Cmd+Z undoes it
      const at = box.dataset.hbAt!
      requestAnimationFrame(() => (view.nodeDOM(pos) as HTMLElement | null)?.querySelector<HTMLElement>(`[data-hb-at="${CSS.escape(at)}"]`)?.focus({ preventScroll: true }))
    })
    const keep = (e: Event) => {
      if (control(e.target) && !isUndo(e)) e.stopPropagation()
    }
    out.addEventListener('keydown', keep)
    out.addEventListener('beforeinput', keep)
    out.addEventListener('mousedown', (e) => {
      const t = e.target as HTMLElement
      if (e.button !== 0 || t.closest('a') || control(t)) return
      if (t.closest('[role=tab]')) return e.preventDefault()
      // Anywhere else: edit the source
      e.preventDefault()
      const pos = getPos()
      if (pos === undefined) return
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1)))
      view.focus()
    })
    return {
      dom,
      contentDOM: code,
      update(n: Node) {
        if (n.type !== node.type || n.attrs.lang !== node.attrs.lang || !claims(lang, n.textContent)) return false
        node = n
        draw()
        return true
      },
      stopEvent: (e: Event) => actions.contains(e.target as globalThis.Node) || (control(e.target) && !isUndo(e)),
      ignoreMutation: (m: { target: globalThis.Node }) => out.contains(m.target) || actions.contains(m.target),
      destroy() {
        unwire()
        tocs.get(view)?.delete(draw)
      },
    }
  }
}

const isUndo = (e: Event) => e.type === 'keydown' && ((e as KeyboardEvent).metaKey || (e as KeyboardEvent).ctrlKey) && /^[zy]$/i.test((e as KeyboardEvent).key ?? '')

/** A block the host draws (a collection, say): its view on top, the source under it while editing */
function embedView(render: EmbedRenderer) {
  return (node: Node, view: EditorView, getPos: () => number | undefined) => {
    const dom = document.createElement('div')
    dom.className = 'h-rendered h-rendered-block h-rendered-embed'
    const out = document.createElement('div')
    out.className = 'h-rendered-out'
    out.contentEditable = 'false'
    const pre = document.createElement('pre')
    pre.className = 'h-code'
    pre.dataset.lang = node.attrs.lang as string
    const code = document.createElement('code')
    pre.append(code)
    const actions = doneButton(view, getPos)
    dom.append(out, pre, actions)
    const lang = node.attrs.lang as string
    const handle = render(out, node.textContent, {
      setSource(text) {
        const pos = getPos()
        if (pos === undefined || text === node.textContent) return
        const { schema } = view.state
        view.dispatch(view.state.tr.replaceWith(pos + 1, pos + node.nodeSize - 1, text ? schema.text(text) : []))
      },
      editSource() {
        const pos = getPos()
        if (pos === undefined) return
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1)).scrollIntoView())
        view.focus()
      },
    })
    // Clicks on the view's own controls stay there; elsewhere they open the source
    out.addEventListener('mousedown', (e) => {
      const t = e.target as HTMLElement
      if (e.button !== 0 || t.closest('button, a, input, select, textarea, [role=tab], [role=button], [tabindex]')) return
      e.preventDefault()
      const pos = getPos()
      if (pos === undefined) return
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1)))
      view.focus()
    })
    // Keys pressed in the view's own controls belong to them, not the editor
    const stop = (e: Event) => {
      // Undo and redo still reach the editor
      if (!isUndo(e)) e.stopPropagation()
    }
    out.addEventListener('keydown', stop)
    out.addEventListener('beforeinput', stop)
    return {
      dom,
      contentDOM: code,
      update(n: Node) {
        if (n.type !== node.type || n.attrs.lang !== lang) return false
        node = n
        handle.update(n.textContent)
        return true
      },
      stopEvent: (e: Event) => actions.contains(e.target as globalThis.Node) || (out.contains(e.target as globalThis.Node) && !isUndo(e)),
      ignoreMutation: (m: { target: globalThis.Node }) => out.contains(m.target) || actions.contains(m.target),
      destroy() {
        handle.destroy()
      },
    }
  }
}

/** Show the source of the nth component in the note (the first by default), without taking focus. False when there is none */
export function editBlock(view: EditorView, index = 0): boolean {
  let at = -1
  let i = 0
  view.state.doc.descendants((n, pos) => {
    if (at < 0 && isBlock(n) && i++ === index) at = pos
    return at < 0 && n.isBlock && !n.isTextblock
  })
  if (at < 0) return false
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, at + 1)))
  return true
}

/** Where the block the caret is in starts, when it is a component, a block the host draws, an equation or a diagram */
function blockAt(state: EditorState, options: EditorOptions): number | null {
  const { $from, $to } = state.selection
  const n = $from.parent
  const lang = n.type.name === 'code_block' ? (n.attrs.lang as string).toLowerCase() : null
  const embedded = lang !== null && !!options.embedBlock?.(lang)
  const drawn = n.type.name === 'math_block' || (lang === 'mermaid' && drawsMermaid(options))
  if ((!isBlock(n) && !embedded && !drawn) || $to.parent !== n) return null
  return $from.before()
}

/** The block the caret is in shows its source, until it is closed */
function editing(state: EditorState, options: EditorOptions, closed: boolean): EditingState {
  const pos = blockAt(state, options)
  if (pos === null) return { set: DecorationSet.empty, pos: null, closed: false }
  if (closed) return { set: DecorationSet.empty, pos: null, closed: true }
  return { set: DecorationSet.create(state.doc, [Decoration.node(pos, pos + state.doc.nodeAt(pos)!.nodeSize, { class: 'editing' })]), pos, closed: false }
}

/**
 * Close the source of the block at `pos`. The caret goes to whatever comes
 * after the block. A block at the very end of the note has nothing after it:
 * its source closes and the editor lets go of the keyboard, so nothing can be
 * typed into a source that isn't showing.
 */
export function leaveBlock(view: EditorView, pos: number): boolean {
  const node = view.state.doc.nodeAt(pos)
  if (!node) return false
  const after = pos + node.nodeSize
  const tr = view.state.tr.setMeta(suggestKey, 'close')
  if (after < view.state.doc.content.size) {
    // Moving the caret out is what closes it. If the next thing is a component too, the caret is in it now, so that one opens
    view.dispatch(tr.setSelection(Selection.near(view.state.doc.resolve(after), 1)).scrollIntoView())
    view.focus()
    return true
  }
  tr.setMeta(editingKey, 'close')
  view.dispatch(tr)
  view.dom.blur()
  return true
}

/** Editor extension that draws Hatch blocks (callouts, tabs, charts and more) from their fenced source, with suggestions while typing. */
export const Blocks = defineExtension({
  name: 'blocks',
  priority: 210,
  nodeViews: ({ options }) => {
    // A component's source is YAML. Tabs hold Markdown and stay plain
    colorComponentsAs((lang) => {
      const def = blockDef(lang)
      return def && def.body !== 'tabs' ? 'yaml' : null
    })
    return {
      code_block: codeBlockView(options, {
        claims,
        view: (node, view, getPos) => blockView(options)(node, view, getPos),
        embed: (lang) => {
          const render = options.embedBlock?.(lang)
          return render ? embedView(render) : null
        },
        onChange: onCustomBlocks,
        rebuild,
        done: doneButton,
        pictureAt: pictureBlockAt,
        addPictures: addPicturesToBlock,
        slashItems,
      }),
    }
  },
  plugins: ({ options }) => [
    // Dragging pictures over a component that takes them: it lights up, since dropping adds them to it
    new Plugin({
      props: {
        handleDOMEvents: {
          dragover(view, event) {
            const hasFiles = [...(event.dataTransfer?.types ?? [])].includes('Files')
            const at = hasFiles ? view.posAtCoords({ left: event.clientX, top: event.clientY }) : null
            const hit = at ? pictureBlockAt(view, at.inside >= 0 ? at.inside : at.pos) : null
            const dom = hit ? (view.nodeDOM(hit.pos) as HTMLElement | null) : null
            markDropTarget(view, dom)
            return false
          },
          dragleave(view, event) {
            if (!view.dom.contains(event.relatedTarget as globalThis.Node | null)) markDropTarget(view, null)
            return false
          },
          drop(view) {
            markDropTarget(view, null)
            return false
          },
        },
      },
    }),
    new Plugin<{ set: DecorationSet; typing: string | null }>({
      key: diagKey,
      state: {
        init: (_c, s) => {
          const typing = typingLine(s)
          return { set: diagnostics(s.doc, typing), typing }
        },
        apply: (tr, old, _o, s) => {
          const typing = typingLine(s)
          return tr.docChanged || typing !== old.typing ? { set: diagnostics(tr.doc, typing), typing } : old
        },
      },
      props: { decorations: (s) => diagKey.getState(s)!.set },
      view: (view) => ({
        update(v, prev) {
          if (v.state.doc === prev.doc) return
          // Headings changed somewhere: tables of contents redraw (each skips when nothing moved)
          tocs.get(view)?.forEach((f) => f())
        },
      }),
    }),
    new Plugin<EditingState>({
      key: editingKey,
      state: {
        init: (_c, s) => editing(s, options, false),
        apply(tr, old, _o, s) {
          const meta = tr.getMeta(editingKey) as 'close' | 'open' | undefined
          if (meta === 'close') return editing(s, options, true)
          if (meta === 'open') return editing(s, options, false)
          if (!tr.docChanged && !tr.selectionSet) return old
          // A closed source stays closed while other people's edits arrive. Anything the person does opens it
          const theirs = tr.docChanged && !tr.selectionSet && tr.getMeta('addToHistory') === false
          return editing(s, options, old.closed && theirs)
        },
      },
      props: {
        decorations: (s) => editingKey.getState(s)!.set,
        // Escape leaves the source. Open suggestions take Escape first (their plugin closes them)
        handleKeyDown(view, e) {
          const st = editingKey.getState(view.state)!
          // A key pressed with the caret in a closed source shows it again first: nothing is typed blind
          if (st.closed && !['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) view.dispatch(view.state.tr.setMeta(editingKey, 'open'))
          if (e.key !== 'Escape' || e.shiftKey || e.metaKey || e.ctrlKey || e.altKey) return false
          if (st.pos === null || suggestKey.getState(view.state)) return false
          return leaveBlock(view, st.pos)
        },
        handleDOMEvents: {
          // Back in the editor with the caret in a closed source: show it again, so typing is never blind
          focus: (view) => {
            if (editingKey.getState(view.state)!.closed) view.dispatch(view.state.tr.setMeta(editingKey, 'open'))
            return false
          },
        },
      },
      view(view) {
        // A press anywhere outside the block closes its source: other notes' text, the page's
        // empty margins, the sidebar. Presses inside the note move the caret, which closes it anyway
        const onDown = (e: MouseEvent) => {
          const st = editingKey.getState(view.state)
          if (!st || st.pos === null) return
          const t = e.target as Element | null
          if (!t || !(t instanceof Element)) return
          const dom = view.nodeDOM(st.pos) as HTMLElement | null
          if (dom?.contains(t)) return
          // Menus that belong to the editing (suggestions, the selection toolbar, any open menu)
          if (t.closest('.h-slash, .h-bubble, .h-menu, .h-popover, dialog')) return
          if (t === view.dom) {
            // Under the last block: lineBelowPlugin moves the caret to a new line there, which closes the source
            if (isBelowLastBlock(view, e.clientY)) return
            // The note's own empty space: ProseMirror would put the caret back in the nearest block, this one
            e.preventDefault()
            leaveBlock(view, st.pos)
            return
          }
          if (view.dom.contains(t)) return
          view.dispatch(view.state.tr.setMeta(editingKey, 'close').setMeta(suggestKey, 'close'))
        }
        document.addEventListener('mousedown', onDown, true)
        return { destroy: () => document.removeEventListener('mousedown', onDown, true) }
      },
    }),
    new Plugin<SuggestState | null>({
      key: suggestKey,
      state: {
        init: () => null,
        apply(tr, prev, _old, state) {
          const meta = tr.getMeta(suggestKey) as SuggestState | 'close' | 'explicit' | { index: number; hover?: boolean } | undefined
          if (meta === 'close') return null
          if (meta === 'explicit') return suggestAt(state, true)
          if (meta && 'items' in meta) return meta
          // Arrow keys pick an item, so Enter takes it. Pointing with the mouse doesn't change what Enter does
          if (meta && prev) return { ...prev, index: meta.index, passive: meta.hover ? prev.passive : false }
          // Typing opens suggestions; while open, any change refines them
          if (typedHere(tr) || (prev && tr.docChanged)) {
            const next = suggestAt(state, !!prev?.explicit && typedHere(tr))
            return next && prev && next.items.length === prev.items.length && next.items.every((x, i) => x.label === prev.items[i]!.label) ? { ...next, index: prev.index } : next
          }
          if (prev && tr.selectionSet) return null
          return prev
        },
      },
      props: {
        handleKeyDown(view, e) {
          if (e.key === ' ' && e.ctrlKey && !e.metaKey && !e.altKey) {
            const st = suggestAt(view.state, true)
            if (!st) return false
            view.dispatch(view.state.tr.setMeta(suggestKey, st))
            return true
          }
          const st = suggestKey.getState(view.state)
          if (!st) return e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey ? newLine(view) : false
          const n = st.items.length
          const plainEnter = e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey
          if (st.passive && plainEnter) {
            view.dispatch(view.state.tr.setMeta(suggestKey, 'close'))
            return st.names ? false : newLine(view)
          }
          if (e.key === 'Escape') return (view.dispatch(view.state.tr.setMeta(suggestKey, 'close')), true)
          if (e.key === 'ArrowDown') return (view.dispatch(view.state.tr.setMeta(suggestKey, { index: st.passive ? 0 : (st.index + 1) % n })), true)
          if (e.key === 'ArrowUp') return (view.dispatch(view.state.tr.setMeta(suggestKey, { index: st.passive ? n - 1 : (st.index - 1 + n) % n })), true)
          if (plainEnter || (e.key === 'Tab' && !e.shiftKey)) {
            accept(view, st, st.items[st.index]!)
            return true
          }
          return false
        },
        // A video, map or design link pasted on its own line becomes an embed: ![](url)
        handlePaste(view, e) {
          const text = e.clipboardData?.getData('text/plain').trim() ?? ''
          const { $from, empty } = view.state.selection
          // Only YouTube: it's the one Obsidian also plays from ![](url), so the note works there too
          if (!empty || /\s/.test(text) || webEmbed(text)?.provider !== 'YouTube' || $from.parent.type.name !== 'paragraph' || $from.parent.content.size) return false
          const image = view.state.schema.nodes.image
          if (!image) return false
          view.dispatch(view.state.tr.replaceSelectionWith(image.create({ src: text, alt: '' })).scrollIntoView())
          return true
        },
        handleDOMEvents: {
          blur: (view) => {
            if (suggestKey.getState(view.state)) view.dispatch(view.state.tr.setMeta(suggestKey, 'close'))
            return false
          },
        },
      },
      view(view) {
        const popup = caretPopup(view, {
          label: 'Suggestions',
          className: 'hb-suggest',
          width: 300,
          onDismiss: () => suggestKey.getState(view.state) && view.dispatch(view.state.tr.setMeta(suggestKey, 'close')),
        })
        const update = () => {
          const st = suggestKey.getState(view.state)
          if (!st) return popup.hide()
          popup.show(
            st.items.map((it) => ({
              key: it.label,
              speak: `${it.label}${it.doc ? `, ${it.doc}` : ''}`,
              render: (el) => {
                el.classList.add('hb-suggest-item')
                const t = document.createElement('span')
                t.className = 'hb-suggest-label'
                t.textContent = it.label
                const d = document.createElement('span')
                d.className = 'h-slash-hint'
                d.textContent = it.doc
                el.append(t, d)
              },
            })),
            st.passive ? -1 : st.index,
            st.names ? view.state.selection.from : st.from,
            {
              pick: (i) => {
                const cur = suggestKey.getState(view.state)
                if (cur?.items[i]) accept(view, cur, cur.items[i])
              },
              hover: (i) => {
                const cur = suggestKey.getState(view.state)
                if (cur && cur.index !== i && !cur.passive) view.dispatch(view.state.tr.setMeta(suggestKey, { index: i, hover: true }))
              },
            },
            `${st.items.length} suggestions. Down arrow to choose, Tab for the first`,
          )
        }
        return { update, destroy: () => popup.destroy() }
      },
    }),
  ],
})

/** The `/` menu item for a component: inserts its example */
/**
 * Components that list or frame a vault's notes and files. A host that hands the
 * editor its notes (pageTree) has a vault; an editor on its own page doesn't, so
 * the `/` menu leaves them out there
 */
const VAULT_ONLY = new Set(['pages', 'posts', 'demo'])

function componentItem(d: BlockDef): SlashItem {
  return {
    id: `block-${d.name}`,
    ...(VAULT_ONLY.has(d.name) ? { when: (o: EditorOptions) => !!o.pageTree } : {}),
    title: d.title,
    glyph: d.glyph,
    keywords: `${d.name} ${d.keywords} component`,
    hint: `\`\`\`${d.name}`,
    apply: (v, s) => {
      const { $from } = v.state.selection
      const node = s.nodes.code_block!.create({ lang: d.name }, d.example.trim() ? s.text(d.example.replace(/\n$/, '')) : undefined)
      const empty = $from.parent.content.size === 0
      const at = empty ? $from.before() : $from.after()
      const tr = empty ? v.state.tr.replaceWith(at, $from.after(), node) : v.state.tr.insert(at, node)
      tr.setSelection(TextSelection.create(tr.doc, at + 1))
      v.dispatch(tr.scrollIntoView())
    },
    about: d.doc,
    sample: componentSample(d.name, d.example),
  }
}

/** A component's own example, drawn the way the note draws it, made small */
const componentSample = (name: string, example: string) => (el: HTMLElement) => {
  const html = renderBlock(name, example, {
    link: () => null,
    markdown: (t) => t.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`),
    headings: [
      { level: 2, text: 'Overview', id: 'a' },
      { level: 2, text: 'Details', id: 'b' },
      { level: 3, text: 'Notes', id: 'c' },
    ],
    id: `h-slash-s-${name}`,
  })
  if (!html) return
  injectStyles()
  el.className = 'h-slash-sample h-slash-sample-block'
  el.innerHTML = html
  // Tabs show their first tab, as in a note
  showTab(el, 0)
}

/** Built-in components as menu items, and the vault's own, made again only when they change */
let builtInItems: SlashItem[] | null = null
let ownItems: { version: number; items: SlashItem[] } = { version: -1, items: [] }
function slashItems(): SlashItem[] {
  builtInItems ??= BLOCKS.map((d) => componentItem(d))
  if (!customBlocks().length) return builtInItems
  if (ownItems.version !== customVersion) ownItems = { version: customVersion, items: customBlocks().map((d) => componentItem(d)) }
  return [...builtInItems, ...ownItems.items]
}
