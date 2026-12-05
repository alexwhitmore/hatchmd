import { type Node } from 'prosemirror-model'
import { type Command, type EditorState, Plugin, PluginKey, TextSelection, type Transaction } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { setBlockType, wrapIn } from 'prosemirror-commands'
import { wrapInList } from 'prosemirror-schema-list'
import { iconButton, menuItem, menuSeparator } from '@hatch/ui-dom'
import { lockScroll } from './scrollLock.ts'
import { visibleBounds } from './bounds.ts'
import type { EditorOptions } from './extension.ts'
import { type BlockAt, blockRange, isCurrent, keepGaps, moveBlock, moveBlockBy, duplicateBlock, deleteBlock, settleGaps } from './blockMoves.ts'

/**
 * Block handles: hover a block (a paragraph, heading, list, table, code
 * block, anything at the top of the note) and a grip shows in the margin
 * beside its first line, with a + before it. A list has one handle, for the
 * whole list: its items move from the keyboard.
 *
 * - drag the grip to move the block. A line shows where it will land, and the
 *   page scrolls when the pointer nears its top or bottom. Escape cancels
 * - click the grip for its menu: turn into, duplicate, move up and down, delete
 * - the + adds an empty line under the block and opens the / menu there
 *
 * From the keyboard, Mod-Alt-Up and Mod-Alt-Down move the caret's block
 * (its list item, inside a list), and the command list has the rest. Every
 * move is one undoable edit. The handles live beside the editor, never in the
 * note, and don't show on touch screens, where the commands do the same.
 *
 * A folded heading moves, copies and goes with its hidden section, so a fold
 * never splits a section from its heading.
 */

const blockHandlesKey = new PluginKey<DecorationSet>('h-block-handles')

/** Obsidian's block id: ` ^id` at the end of a block's text, or `^id` alone on the line after a list or table */
const TRAILING_ID = /\s\^([A-Za-z0-9-]+)$/
const LONE_ID = /^\^([A-Za-z0-9-]+)$/

/** The id a top-level block has already, or null */
function blockIdOf(doc: Node, b: BlockAt): string | null {
  if (b.node.type.name === 'paragraph' || b.node.type.name === 'heading') return TRAILING_ID.exec(b.node.textContent)?.[1] ?? null
  const next = doc.nodeAt(b.pos + b.node.nodeSize)
  return next?.type.name === 'paragraph' ? (LONE_ID.exec(next.textContent)?.[1] ?? null) : null
}

/** Give a top-level block an id, unless it has one: written the way Obsidian reads it. Returns the id */
function ensureBlockId(view: EditorView, b: BlockAt): string | null {
  const { state } = view
  const have = blockIdOf(state.doc, b)
  if (have) return have
  const id = Math.random().toString(36).slice(2, 8)
  const end = b.pos + b.node.nodeSize
  if (b.node.type.name === 'paragraph' || b.node.type.name === 'heading') {
    if (!b.node.textContent.trim()) return null
    view.dispatch(state.tr.insertText(` ^${id}`, end - 1))
    return id
  }
  const p = state.schema.nodes.paragraph
  if (!p) return null
  view.dispatch(state.tr.insert(end, p.create(null, state.schema.text(`^${id}`))))
  return id
}

/** Whether any text in a block has a ^, which every block id does. Runs on each edit for every block, so it doesn't build the block's text */
const hasCaret = (n: Node) => {
  let found = false
  n.forEach((c) => {
    if (!found && c.isText && c.text!.includes('^')) found = true
  })
  return found
}

const blockIdsKey = new PluginKey<DecorationSet>('h-block-ids')

/** Block ids are kept but drawn quietly, so they don't read as part of the text */

/** Space between the grip and the block it sits beside */
const HANDLE_GAP = 6

/** Whether an element draws something of its own: a picture, a line, a box with a fill or a border */
function paints(el: Element): boolean {
  if (/^(img|svg|canvas|iframe|video|hr)$/i.test(el.tagName)) return true
  const s = getComputedStyle(el)
  return s.backgroundColor !== 'rgba(0, 0, 0, 0)' || Number.parseFloat(s.borderTopWidth) > 0 || Number.parseFloat(s.borderLeftWidth) > 0
}

/** The first thing a block shows, in viewport pixels: its first element that paints, skipping what takes no room */
function firstPainted(dom: HTMLElement): DOMRect | null {
  const walker = document.createTreeWalker(dom, NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => {
      const el = n as Element
      if (el.matches('.h-fold, .h-block-actions')) return NodeFilter.FILTER_REJECT
      const r = el.getBoundingClientRect()
      if (!r.width && !r.height) return NodeFilter.FILTER_REJECT
      return paints(el) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
    },
  })
  const el = walker.nextNode() as Element | null
  return el ? el.getBoundingClientRect() : null
}

/** The middle of a block's first line, in viewport pixels: the checkbox of a task,
    else the first letter's line (a component's own text counts, the widgets inside text don't),
    else the top of the first thing it shows (a picture, a divider, a video), by one line height,
    else the block's first line by its line height */
function firstLineMiddle(dom: HTMLElement): number {
  const check = dom.querySelector<HTMLElement>(':scope > .h-check')
  if (check) {
    const c = check.getBoundingClientRect()
    return c.top + c.height / 2
  }
  const walker = document.createTreeWalker(dom, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      if (!n.nodeValue?.trim()) return NodeFilter.FILTER_SKIP
      const el = n.parentElement
      if (!el || el.closest('.h-fold, .h-block-actions')) return NodeFilter.FILTER_SKIP
      // Widgets set into text (a code block's label, a link preview) aren't its first line. A component's drawing is, and so is a folded callout's title
      const widget = el.closest('[contenteditable=false]')
      return !widget || widget.matches('.h-rendered-out, .h-callout-title') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
    },
  })
  const style = getComputedStyle(dom)
  const lh = Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.5 || 24
  const r = dom.getBoundingClientRect()
  const shown = firstPainted(dom)
  // Where the block starts to show: a component's box or a picture can sit below its block's top
  const top = shown ? Math.min(shown.top, r.bottom) : r.top
  for (let text = walker.nextNode(), i = 0; text && i < 8; text = walker.nextNode(), i++) {
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 1)
    const line = range.getClientRects()[0]
    // Hidden text (an unopened tab, a source under its drawing) takes no room: the next
    if (!line?.height) continue
    // Text far below where the block starts is a caption under a picture, or a label in the middle of a video: not its first line
    if (line.top < Math.max(top, r.top) + 48) return line.top + line.height / 2
    break
  }
  if (shown) return shown.top + Math.min(shown.height, lh) / 2
  return r.top + Number.parseFloat(style.paddingTop || '0') + lh / 2
}

export function blockIdsPlugin(): Plugin<DecorationSet> {
  const idIn = (n: Node, pos: number) => {
    if (!n.isTextblock || n.type.spec.code || !hasCaret(n)) return null
    const text = n.textContent
    const m = TRAILING_ID.exec(text) ?? LONE_ID.exec(text)
    if (!m) return null
    const from = pos + 1 + text.length - m[0].trimStart().length
    return Decoration.inline(from, pos + 1 + text.length, { class: 'h-block-id' })
  }
  const find = (doc: Node) => {
    const out: Decoration[] = []
    doc.forEach((n, pos) => {
      const d = idIn(n, pos)
      if (d) out.push(d)
    })
    return DecorationSet.create(doc, out)
  }
  // Only the top level blocks an edit touched are read again, so typing in a long note stays cheap
  const update = (tr: Transaction, set: DecorationSet) => {
    const doc = tr.doc
    let from = doc.content.size
    let to = 0
    tr.mapping.maps.forEach((map, i) => {
      const rest = tr.mapping.slice(i + 1)
      map.forEach((_a, _b, start, end) => {
        from = Math.min(from, rest.map(start, -1))
        to = Math.max(to, rest.map(end, 1))
      })
    })
    let next = set.map(tr.mapping, doc)
    if (from > to) return next
    const fresh: Decoration[] = []
    doc.nodesBetween(Math.max(0, from - 1), Math.min(doc.content.size, to + 1), (n, pos) => {
      next = next.remove(next.find(pos, pos + n.nodeSize))
      const d = idIn(n, pos)
      if (d) fresh.push(d)
      return false
    })
    return next.add(doc, fresh)
  }
  return new Plugin<DecorationSet>({
    state: {
      init: (_, state) => find(state.doc),
      apply: (tr, set) => (tr.docChanged ? update(tr, set) : set),
    },
    props: { decorations: (state) => blockIdsKey.getState(state) },
    key: blockIdsKey,
  })
}

/** Run `cmd` on the caret's block as plain text: a heading becomes text first (a list item holds text, not headings). One undoable step */
const asText =
  (cmd: Command): Command =>
  (state, dispatch) => {
    const para = state.schema.nodes.paragraph!
    const { $from } = state.selection
    if ($from.parent.type === para) return cmd(state, dispatch)
    let tr = state.tr.setBlockType($from.before(), $from.after(), para)
    let ok = false
    cmd(state.apply(tr), (t) => {
      ok = true
      for (const step of t.steps) tr = tr.step(step)
    })
    if (!ok) return false
    if (dispatch) dispatch(tr.scrollIntoView())
    return true
  }

/** The kinds a paragraph or heading can turn into, from its menu */
const TURN_INTO: { label: string; is?: (n: Node) => boolean; cmd: (state: EditorState) => Command | null }[] = [
  { label: 'Text', is: (n) => n.type.name === 'paragraph', cmd: (s) => setBlockType(s.schema.nodes.paragraph!) },
  { label: 'Heading 1', is: (n) => n.type.name === 'heading' && n.attrs.level === 1, cmd: (s) => setBlockType(s.schema.nodes.heading!, { level: 1 }) },
  { label: 'Heading 2', is: (n) => n.type.name === 'heading' && n.attrs.level === 2, cmd: (s) => setBlockType(s.schema.nodes.heading!, { level: 2 }) },
  { label: 'Heading 3', is: (n) => n.type.name === 'heading' && n.attrs.level === 3, cmd: (s) => setBlockType(s.schema.nodes.heading!, { level: 3 }) },
  { label: 'Bulleted list', cmd: (s) => (s.schema.nodes.list ? asText(wrapInList(s.schema.nodes.list, { ordered: false, marker: '-' })) : null) },
  { label: 'Numbered list', cmd: (s) => (s.schema.nodes.list ? asText(wrapInList(s.schema.nodes.list, { ordered: true, marker: '.' })) : null) },
  { label: 'Quote', cmd: (s) => (s.schema.nodes.blockquote ? asText(wrapIn(s.schema.nodes.blockquote)) : null) },
  { label: 'Code', cmd: (s) => (s.schema.nodes.code_block ? setBlockType(s.schema.nodes.code_block) : null) },
]

/** The top level element of the editor around `el`: the block a handle can be about (a whole list, not one of its items) */
function blockElement(view: EditorView, el: Element | null): HTMLElement | null {
  for (let e: Element | null = el; e && e !== view.dom; e = e.parentElement) if (e instanceof HTMLElement && e.parentElement === view.dom) return e
  return null
}

/** The block for an element in the note, with its element */
function blockFromDom(view: EditorView, el: Element | null): (BlockAt & { dom: HTMLElement }) | null {
  const dom = blockElement(view, el)
  if (!dom) return null
  try {
    const $p = view.state.doc.resolve(view.posAtDOM(dom, 0))
    for (let d = $p.depth; d >= 0; d--) {
      const pos = d ? $p.before(d) : -1
      if (pos < 0) break
      if (view.nodeDOM(pos) === dom) return { pos, node: $p.node(d), dom }
    }
    // A leaf at the top (a divider, an image): its position is where posAtDOM points
    const leaf = view.state.doc.nodeAt($p.pos)
    if (leaf && view.nodeDOM($p.pos) === dom) return { pos: $p.pos, node: leaf, dom }
    const before = $p.pos > 0 ? view.state.doc.resolve($p.pos).nodeBefore : null
    if (before && view.nodeDOM($p.pos - before.nodeSize) === dom) return { pos: $p.pos - before.nodeSize, node: before, dom }
  } catch {
    // Not part of the note any more
  }
  return null
}

let menuSeq = 0

/** A quiet heading over a group of menu rows */
function groupLabel(text: string): HTMLDivElement {
  const el = document.createElement('div')
  el.className = 'h-menu-group'
  el.setAttribute('role', 'presentation')
  el.textContent = text
  return el
}

export function blockHandlesPlugin(options: EditorOptions = {}): Plugin<DecorationSet> {
  return new Plugin<DecorationSet>({
    key: blockHandlesKey,
    state: {
      init: () => DecorationSet.empty,
      apply(tr, prev) {
        // The block being dragged, or the one whose menu is open
        const meta = tr.getMeta(blockHandlesKey) as { mark: number | null; kind?: 'dragging' | 'menu' } | undefined
        if (meta) {
          if (meta.mark === null) return DecorationSet.empty
          const node = tr.doc.nodeAt(meta.mark)
          return node
            ? DecorationSet.create(tr.doc, [Decoration.node(meta.mark, meta.mark + node.nodeSize, { class: meta.kind === 'menu' ? 'h-block-picked' : 'h-block-dragging' })])
            : DecorationSet.empty
        }
        return prev.map(tr.mapping, tr.doc)
      },
    },
    props: {
      decorations: (state) => blockHandlesKey.getState(state),
    },
    view(view) {
      const host = view.dom.parentElement!
      if (getComputedStyle(host).position === 'static') host.style.position = 'relative'
      const layer = document.createElement('div')
      layer.className = 'h-block-handles'
      const menu = document.createElement('div')
      menu.className = 'h-menu h-bh-menu'
      menu.id = `h-bh-menu-${++menuSeq}`
      menu.setAttribute('role', 'menu')
      menu.setAttribute('aria-label', 'Block options')
      menu.hidden = true
      const add = iconButton({ label: 'Add a line below', icon: 'plus', iconSize: 14, size: 'sm', className: 'h-bh-add faint', keepFocus: true })
      const grip = iconButton({
        label: 'Drag to move, click for options',
        icon: 'grip',
        iconSize: 12,
        size: 'sm',
        className: 'h-bh-grip faint grip',
        keepFocus: true,
        popup: 'menu',
        attrs: { 'aria-controls': menu.id },
      })
      // Out of the Tab order: the shortcuts and the command list reach all of this
      add.tabIndex = -1
      grip.tabIndex = -1
      const line = document.createElement('div')
      line.className = 'h-bh-drop'
      line.hidden = true
      layer.append(add, grip, line, menu)
      host.append(layer)

      let hovered: (BlockAt & { dom: HTMLElement }) | null = null
      let menuFor: (BlockAt & { dom: HTMLElement }) | null = null
      let unlock: (() => void) | null = null
      /** The drag in progress: `stop` ends it without dropping, `refresh` finds the drop spots again (the note scrolled or changed) */
      let drag: { stop(): void; refresh(): void } | null = null

      const place = () => {
        const b = menuFor ?? hovered
        const on = !!b && view.editable && b.dom.isConnected
        layer.classList.toggle('on', on)
        if (!on || !b) return
        const h = host.getBoundingClientRect()
        const r = b.dom.getBoundingClientRect()
        // Beside the first line, left of anything already in the margin (a heading's fold chevron)
        const mid = firstLineMiddle(b.dom)
        const fold = b.dom.querySelector<HTMLElement>(':scope > .h-fold')
        // A table's own row grips sit on its left border: stay clear of them
        const clear = b.node.type.name === 'table' ? 10 : 0
        const edge = (fold && getComputedStyle(fold).position === 'absolute' ? fold.getBoundingClientRect().left : r.left) - clear
        // A gap from the block, so the grip's hover never touches what it acts on (a checkbox, a bullet)
        const gripLeft = edge - HANDLE_GAP - grip.offsetWidth
        const addLeft = gripLeft - 2 - add.offsetWidth
        grip.style.left = `${gripLeft - h.left}px`
        grip.style.top = `${mid - grip.offsetHeight / 2 - h.top}px`
        add.style.left = `${addLeft - h.left}px`
        add.style.top = `${mid - add.offsetHeight / 2 - h.top}px`
        // In a narrow pane the + would be cut off at the edge: the grip alone then
        add.classList.toggle('no-room', addLeft < visibleBounds(host, 0).left)
      }

      const item = (label: string, run: () => void, danger = false, hint = '', icon?: 'check') =>
        menuItem({
          label,
          icon,
          danger,
          hint,
          keepFocus: true,
          onSelect: () => {
            closeMenu()
            run()
          },
        })
      const items = () => [...menu.querySelectorAll<HTMLElement>('[role=menuitem]')]

      const closeMenu = () => {
        if (menu.hidden) return
        const had = menu.contains(document.activeElement)
        menu.hidden = true
        menuFor = null
        grip.setAttribute('aria-expanded', 'false')
        if (blockHandlesKey.getState(view.state) !== DecorationSet.empty) view.dispatch(view.state.tr.setMeta(blockHandlesKey, { mark: null }))
        unlock?.()
        unlock = null
        if (had) view.focus()
        place()
      }
      /** Run a command on the block itself (move, copy, delete) */
      const onBlock = (cmd: Command) => {
        cmd(view.state, view.dispatch)
        view.focus()
      }
      /** The state with the caret in a text block, for the commands that act on the caret's block (Turn into) */
      const caretIn = (state: EditorState, b: BlockAt) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, b.pos + 1)))
      const openMenu = () => {
        const b = hovered
        if (!b) return
        menuFor = b
        // Text and headings only, and only the kinds they can become (a dry run says)
        const text = b.node.isTextblock && !b.node.type.spec.code
        const at = text ? caretIn(view.state, b) : null
        const turn = at
          ? TURN_INTO.flatMap((t) => {
              // What the block is now: ticked, and choosing it changes nothing
              if (t.is?.(b.node)) return [item(t.label, () => view.focus(), false, '', 'check')]
              const cmd = t.cmd(at)
              if (!cmd || !cmd(at)) return []
              return [
                item(t.label, () => {
                  if (!isCurrent(view.state, b)) return view.focus()
                  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, b.pos + 1)))
                  onBlock(keepGaps(cmd))
                }),
              ]
            })
          : []
        const mac = /Mac|iP(hone|ad|od)/.test(navigator.platform)
        const keys = (arrow: string) => (mac ? `⌥⌘${arrow}` : `Ctrl+Alt+${arrow}`)
        /** Move up or down, off when there's nowhere to go */
        const mover = (label: string, dir: -1 | 1, arrow: string) =>
          menuItem({
            label,
            hint: keys(arrow),
            keepFocus: true,
            disabled: !moveBlockBy(b, dir)(view.state),
            onSelect: () => {
              closeMenu()
              onBlock(moveBlockBy(b, dir))
            },
          })
        menu.replaceChildren(
          ...(turn.length ? [groupLabel('Turn into'), ...turn, menuSeparator()] : []),
          item('Duplicate', () => onBlock(duplicateBlock(b))),
          // A block of the note itself (not an item in a list) can be shown in other notes
          ...(options.onCopyBlockLink && view.state.doc.resolve(b.pos).depth === 0 && (!b.node.isTextblock || b.node.textContent.trim())
            ? [
                item('Copy synced block', () => {
                  const id = isCurrent(view.state, b) ? ensureBlockId(view, b) : null
                  if (id) options.onCopyBlockLink!(id)
                  view.focus()
                }),
              ]
            : []),
          mover('Move up', -1, '↑'),
          mover('Move down', 1, '↓'),
          menuSeparator(),
          item('Delete', () => onBlock(deleteBlock(b)), true),
        )
        menu.hidden = false
        grip.setAttribute('aria-expanded', 'true')
        view.dispatch(view.state.tr.setMeta(blockHandlesKey, { mark: b.pos, kind: 'menu' }))
        const a = grip.getBoundingClientRect()
        const bounds = visibleBounds(host)
        menu.style.position = 'fixed'
        menu.style.maxHeight = ''
        const mh = menu.offsetHeight
        const below = bounds.bottom - (a.bottom + 4)
        const above = a.top - 4 - bounds.top
        const up = mh > below && above > below
        const room = Math.max(0, up ? above : below)
        menu.style.maxHeight = `${room}px`
        menu.style.left = `${Math.max(bounds.left, Math.min(a.left, bounds.right - menu.offsetWidth))}px`
        menu.style.top = `${up ? a.top - 4 - Math.min(mh, room) : a.bottom + 4}px`
        unlock ??= lockScroll(menu)
        items()[0]?.focus()
      }

      // Arrow keys walk the menu, Escape and Tab go back to the note
      menu.addEventListener('keydown', (e) => {
        const all = items()
        const at = all.indexOf(document.activeElement as HTMLElement)
        let to = -1
        if (e.key === 'ArrowDown') to = (at + 1) % all.length
        else if (e.key === 'ArrowUp') to = (at - 1 + all.length) % all.length
        else if (e.key === 'Home') to = 0
        else if (e.key === 'End') to = all.length - 1
        else if (e.key === 'Enter' || e.key === ' ') {
          e.stopPropagation()
          return
        } else if (e.key === 'Escape' || e.key === 'Tab') {
          e.preventDefault()
          e.stopPropagation()
          closeMenu()
          return
        } else return
        e.preventDefault()
        e.stopPropagation()
        all[to]?.focus()
      })

      add.addEventListener('click', () => {
        const b = hovered
        if (!b || !isCurrent(view.state, b)) return
        const { schema } = view.state
        // An empty line under the block (after a folded heading's hidden section), with the / menu open on it
        const at = blockRange(view.state, b).to
        const tr = view.state.tr.insert(at, schema.nodes.paragraph!.create())
        settleGaps(tr, view.state.doc)
        tr.setSelection(TextSelection.near(tr.doc.resolve(at + 1)))
        view.dispatch(tr.scrollIntoView())
        view.focus()
        // Typed, as far as the editor knows, so the / menu opens on it when slash commands are on
        const from = view.state.selection.from
        view.someProp('handleTextInput', (f) => f(view, from, from, '/', () => view.state.tr.insertText('/', from, from)))
      })

      // Dragging: a press that moves more than a few pixels drags, a press that doesn't opens the menu
      grip.addEventListener('pointerdown', (e) => {
        let b = hovered
        if (!b || e.button !== 0) return
        e.preventDefault()
        const sx = e.clientX
        const sy = e.clientY
        let dragging = false
        let target: number | null = null
        let raf = 0
        let lastY = sy
        const scroller = (() => {
          for (let el = host.parentElement; el; el = el.parentElement) {
            const s = getComputedStyle(el)
            if (/auto|scroll/.test(s.overflowY) && el.scrollHeight > el.clientHeight) return el
          }
          return document.scrollingElement as HTMLElement | null
        })()
        /** The gaps the block can land in, with where each shows on screen: between top level blocks */
        const gaps = () => {
          const doc = view.state.doc
          const out: { pos: number; y: number; left: number; right: number }[] = []
          const gapsIn = (parent: Node, start: number) => {
            let at = start
            let prev: DOMRect | null = null
            parent.forEach((child) => {
              const r = (view.nodeDOM(at) as HTMLElement | null)?.getBoundingClientRect()
              // Hidden blocks (a folded section) take no room and offer no gap of their own
              if (r && (r.width || r.height)) {
                out.push({ pos: at, y: prev ? (prev.bottom + r.top) / 2 : r.top - 2, left: r.left, right: r.right })
                prev = r
              }
              at += child.nodeSize
            })
            const last = prev as DOMRect | null
            if (last) out.push({ pos: at, y: last.bottom + 2, left: last.left, right: last.right })
          }
          gapsIn(doc, 0)
          return out
        }
        let spots = gaps()
        const showAt = (y: number) => {
          let best: (typeof spots)[number] | null = null
          for (const g of spots) if (!best || Math.abs(g.y - y) < Math.abs(best.y - y)) best = g
          target = best?.pos ?? null
          if (!best) return
          const h = host.getBoundingClientRect()
          line.hidden = false
          line.style.left = `${best.left - h.left}px`
          line.style.top = `${best.y - h.top - 1}px`
          line.style.width = `${best.right - best.left}px`
        }
        const tick = () => {
          // Near the top or bottom of the visible note: scroll toward the pointer
          const v = visibleBounds(host, 0)
          const edge = 48
          const dy = lastY < v.top + edge ? -Math.ceil((v.top + edge - lastY) / 4) : lastY > v.bottom - edge ? Math.ceil((lastY - (v.bottom - edge)) / 4) : 0
          if (dy && scroller) {
            scroller.scrollTop += dy
            spots = gaps()
            showAt(lastY)
          }
          raf = requestAnimationFrame(tick)
        }
        const move = (ev: PointerEvent) => {
          lastY = ev.clientY
          if (!b) return
          if (!dragging) {
            if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return
            dragging = true
            // A drag from an open menu: the menu goes, the drag takes over
            closeMenu()
            grip.setPointerCapture(ev.pointerId)
            layer.classList.add('dragging')
            view.dispatch(view.state.tr.setMeta(blockHandlesKey, { mark: b.pos, kind: 'dragging' }))
            spots = gaps()
            raf = requestAnimationFrame(tick)
          }
          showAt(ev.clientY)
        }
        const end = (ev: Event) => {
          drag = null
          removeEventListener('pointermove', move)
          removeEventListener('pointerup', end)
          removeEventListener('pointercancel', end)
          removeEventListener('keydown', esc, true)
          cancelAnimationFrame(raf)
          line.hidden = true
          layer.classList.remove('dragging')
          if (!dragging) {
            if (ev.type === 'pointerup') (menu.hidden ? openMenu : closeMenu)()
            return
          }
          view.dispatch(view.state.tr.setMeta(blockHandlesKey, { mark: null }))
          const cancelled = ev.type !== 'pointerup'
          if (!cancelled && target !== null && b && isCurrent(view.state, b)) moveBlock(b.pos, target)(view.state, view.dispatch)
          view.focus()
          hovered = null
          place()
        }
        const esc = (ev: KeyboardEvent) => {
          if (ev.key !== 'Escape' || !dragging) return
          ev.preventDefault()
          ev.stopPropagation()
          end(new Event('cancel'))
        }
        addEventListener('pointermove', move)
        addEventListener('pointerup', end)
        addEventListener('pointercancel', end)
        addEventListener('keydown', esc, true)
        drag = {
          // If the editor goes away mid drag, nothing is left listening
          stop() {
            drag = null
            removeEventListener('pointermove', move)
            removeEventListener('pointerup', end)
            removeEventListener('pointercancel', end)
            removeEventListener('keydown', esc, true)
            cancelAnimationFrame(raf)
            line.hidden = true
            layer.classList.remove('dragging')
          },
          // The note scrolled or changed under the drag: find the block and the drop spots again
          refresh() {
            if (!dragging || !b) return
            const found = b.dom.isConnected ? blockFromDom(view, b.dom) : null
            if (!found || found.node !== b.node) {
              drag?.stop()
              b = null
              return
            }
            b = found
            spots = gaps()
            showAt(lastY)
          },
        }
      })

      const onMove = (e: MouseEvent) => {
        if (menuFor || layer.classList.contains('dragging')) return
        const t = e.target as Element
        if (layer.contains(t)) return
        const ed = view.dom.getBoundingClientRect()
        // From the margin too: the handles sit there, left of a heading's fold chevron. Never from beside the note (the sidebar)
        if (e.clientX < Math.max(ed.left - 96, visibleBounds(host, 0).left) || e.clientX > ed.right || e.clientY < ed.top || e.clientY > ed.bottom) {
          if (hovered) {
            hovered = null
            place()
          }
          return
        }
        // Reaching left for the handles: the pointer is beside the hovered block's rows, so it stays
        // the one they're for (else whatever is in the margin on the way takes over, and they jump)
        if (hovered?.dom.isConnected) {
          const r = hovered.dom.getBoundingClientRect()
          if (e.clientX < r.left && e.clientY >= r.top && e.clientY < r.bottom) return
        }
        const x = Math.max(ed.left + 2, Math.min(e.clientX, ed.right - 2))
        const under = document.elementFromPoint(x, e.clientY)
        // Still over the same block: nothing to look up or move
        if (hovered && under && hovered.dom.contains(under) && blockElement(view, under) === hovered.dom) return
        const b = under && view.dom.contains(under) ? blockFromDom(view, under) : null
        if (b) hovered = b
        // Over something else on the page (a dialog, the top bar): no handles
        else if (!under || !view.dom.contains(under)) hovered = null
        place()
      }
      const onLeave = () => {
        if (!menuFor) {
          hovered = null
          place()
        }
      }
      const onDown = (e: MouseEvent) => {
        if (!menu.hidden && !menu.contains(e.target as globalThis.Node) && !grip.contains(e.target as globalThis.Node)) closeMenu()
      }
      const onScroll = (e: Event) => {
        // The menu scrolls inside itself when it's taller than the room it has
        if (menu.contains(e.target as globalThis.Node)) return
        if (!menu.hidden) closeMenu()
        else place()
        drag?.refresh()
      }
      const onResize = () => closeMenu()
      document.addEventListener('mousemove', onMove)
      document.documentElement.addEventListener('mouseleave', onLeave)
      document.addEventListener('mousedown', onDown, true)
      document.addEventListener('scroll', onScroll, true)
      addEventListener('resize', onResize)
      return {
        update(_view, prev) {
          if (hovered && (!hovered.dom.isConnected || !isCurrent(view.state, hovered))) hovered = null
          if (menuFor && !isCurrent(view.state, menuFor)) closeMenu()
          if (prev.doc !== view.state.doc) drag?.refresh()
          place()
        },
        destroy() {
          drag?.stop()
          removeEventListener('resize', onResize)
          unlock?.()
          layer.remove()
          document.removeEventListener('mousemove', onMove)
          document.documentElement.removeEventListener('mouseleave', onLeave)
          document.removeEventListener('mousedown', onDown, true)
          document.removeEventListener('scroll', onScroll, true)
        },
      }
    },
  })
}
