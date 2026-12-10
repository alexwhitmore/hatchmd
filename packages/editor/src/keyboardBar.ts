import { type IconName, iconButton, keyboardState, onViewportChange, reportKeyboardBar, setPressed, toolbarSeparator } from '@hatch/ui-dom'
import { setBlockType, toggleMark } from 'prosemirror-commands'
import { redo, undo, redoDepth, undoDepth } from 'prosemirror-history'
import type { MarkType, NodeType } from 'prosemirror-model'
import { liftListItem, sinkListItem } from 'prosemirror-schema-list'
import { type Command, type EditorState, Plugin, PluginKey } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { taskAnywhere, toggleList } from './listCommands.ts'

/**
 * The format bar on top of a phone's keyboard: heading, bold, italic, list,
 * task, indent, the `/` menu, undo, redo and a button that puts the keyboard
 * away. A phone has no shortcuts, so this is how text gets formatted there.
 *
 * It shows only while the editor has the focus and a phone keyboard is up
 * (`keyboardState()` from @hatch/ui-dom), never with a mouse or a real keyboard.
 * It tells @hatch/ui-dom how tall it is, so the selection toolbar, menus and
 * the caret stay above it.
 */

const keyboardBarKey = new PluginKey('h-keyboard-bar')

/** Is the mark on across the selection, or stored for what's typed next */
function markActive(state: EditorState, type: MarkType): boolean {
  const { from, to, empty, $from } = state.selection
  if (empty) return !!type.isInSet(state.storedMarks ?? $from.marks())
  return state.doc.rangeHasMark(from, to, type)
}

/** The block the caret is in, and the nearest list item around it */
function around(state: EditorState, item: NodeType | undefined) {
  const { $from } = state.selection
  let listItem: { checked: boolean | null } | null = null
  if (item) {
    for (let d = $from.depth; d > 0; d--) {
      const node = $from.node(d)
      if (node.type === item) {
        listItem = { checked: node.attrs.checked as boolean | null }
        break
      }
    }
  }
  return { block: $from.parent, listItem }
}

/** Heading on and off: a paragraph becomes a level 2 heading, any heading becomes a paragraph */
function toggleHeading(state: EditorState, dispatch?: EditorView['dispatch']): boolean {
  const { heading, paragraph } = state.schema.nodes
  if (!heading || !paragraph) return false
  const { $from } = state.selection
  if ($from.parent.type === heading) return setBlockType(paragraph)(state, dispatch)
  return setBlockType(heading, { level: 2 })(state, dispatch)
}

/** Where the bar put a "/" to open the menu, so it can come out again if the menu closes unused */
const tapped = new WeakMap<EditorView, { at: number; space: boolean }>()

/** The editor has the `/` menu (the kit's slash extension). A core-only editor has nothing to insert with */
const hasSlashMenu = (state: EditorState) => state.plugins.some((p) => (p as unknown as { key?: string }).key === 'slash$')

/** Open the `/` menu at the caret, as if `/` was typed */
function openSlash(view: EditorView): void {
  const { from, to } = view.state.selection
  // At the start of a line or after a space the menu opens, so start with a space when the caret is mid-word
  const before = view.state.doc.textBetween(Math.max(0, from - 1), from, '\n', '\n')
  let at = from
  const space = !!before && !/\s/.test(before)
  if (space) {
    view.dispatch(view.state.tr.insertText(' ', from, to))
    at = from + 1
  }
  const end = at === from ? to : at
  const handled = view.someProp('handleTextInput', (f) => f(view, at, end, '/', () => view.state.tr.insertText('/', at, end)))
  if (!handled) view.dispatch(view.state.tr.insertText('/', at, end))
  tapped.set(view, { at, space })
}

/**
 * The menu the bar opened has closed. Picked from, its "/" is gone already. Closed unused
 * (Escape, a tap outside, Hide keyboard), the "/" and any space the bar added come out again
 */
function tidySlash(view: EditorView): void {
  const t = tapped.get(view)
  if (!t || document.querySelector('.h-slash:not([hidden])')) return
  tapped.delete(view)
  const { state } = view
  const { selection, doc } = state
  if (t.at + 1 > doc.content.size || doc.textBetween(t.at, t.at + 1) !== '/') return
  // Typed on past the slash: that's the person's text now
  if (!selection.empty || selection.from !== t.at + 1) return
  const from = t.space && doc.textBetween(t.at - 1, t.at) === ' ' ? t.at - 1 : t.at
  view.dispatch(state.tr.delete(from, t.at + 1))
}

interface Item {
  icon: IconName
  label: string
  run: (view: EditorView) => void
  /** Can it do anything right now */
  can?: (state: EditorState) => boolean
  /** Is it on (bold, a heading) */
  on?: (state: EditorState) => boolean
}

const command = (cmd: Command) => (view: EditorView) => void cmd(view.state, view.dispatch, view)

function items(state: EditorState): (Item | 'sep')[] {
  const { marks, nodes } = state.schema
  const item = nodes.list_item
  const list = nodes.list
  // The / menu first: it reaches every block (tables, callouts, components) in one tap
  const out: (Item | 'sep')[] = hasSlashMenu(state) ? [{ icon: 'plus', label: 'Insert', run: openSlash }] : []
  if (nodes.heading) out.push({ icon: 'heading', label: 'Heading', run: command(toggleHeading), can: (s) => toggleHeading(s), on: (s) => s.selection.$from.parent.type === nodes.heading })
  if (marks.strong) out.push({ icon: 'bold', label: 'Bold', run: command(toggleMark(marks.strong)), can: (s) => toggleMark(marks.strong!)(s), on: (s) => markActive(s, marks.strong!) })
  if (marks.em) out.push({ icon: 'italic', label: 'Italic', run: command(toggleMark(marks.em)), can: (s) => toggleMark(marks.em!)(s), on: (s) => markActive(s, marks.em!) })
  if (list && item) {
    out.push('sep')
    const bullets = toggleList(list, item, false)
    const inBullets = (s: EditorState) => {
      const { $from } = s.selection
      for (let d = $from.depth; d > 0; d--) if ($from.node(d).type === list) return !$from.node(d).attrs.ordered && around(s, item).listItem?.checked == null
      return false
    }
    out.push({ icon: 's-bullet', label: 'Bulleted list', run: command(bullets), can: (s) => bullets(s), on: inBullets })
    const makeTask = taskAnywhere(list, item)
    out.push({ icon: 's-task', label: 'Task', run: command(makeTask), can: (s) => makeTask(s), on: (s) => around(s, item).listItem?.checked != null })
    out.push({ icon: 'outdent', label: 'Outdent', run: command(liftListItem(item)), can: (s) => liftListItem(item)(s) })
    out.push({ icon: 'indent', label: 'Indent', run: command(sinkListItem(item)), can: (s) => sinkListItem(item)(s) })
  }
  out.push('sep')
  out.push({ icon: 'undo', label: 'Undo', run: command(undo), can: (s) => undoDepth(s) > 0 })
  out.push({ icon: 'redo', label: 'Redo', run: command(redo), can: (s) => redoDepth(s) > 0 })
  return out
}

export function keyboardBarPlugin(): Plugin {
  return new Plugin({
    key: keyboardBarKey,
    view(view) {
      const bar = document.createElement('div')
      // Not .h-toolbar: that is a floating card, and the app's layer would win over this one
      bar.className = 'h-kbbar'
      bar.setAttribute('role', 'toolbar')
      bar.setAttribute('aria-label', 'Format')
      bar.hidden = true
      // A card that holds the tools: they scroll inside it, and fade at its edges, while it keeps its own border and shadow
      const card = document.createElement('div')
      card.className = 'h-kbbar-card'
      const scroll = document.createElement('div')
      scroll.className = 'h-kbbar-tools'
      card.append(scroll)
      bar.append(card)
      const buttons: { b: HTMLButtonElement; it: Item }[] = []
      for (const it of items(view.state)) {
        if (it === 'sep') {
          scroll.append(toolbarSeparator())
          continue
        }
        // keepFocus: a tap never takes the focus from the text, so the keyboard stays up
        const b = iconButton({ label: it.label, icon: it.icon, keepFocus: true, ...(it.on ? { pressed: false } : {}) })
        b.addEventListener('click', () => {
          it.run(view)
          if (!view.hasFocus()) view.focus()
        })
        scroll.append(b)
        buttons.push({ b, it })
      }
      const done = iconButton({ label: 'Hide keyboard', icon: 'keyboardOff', keepFocus: true, className: 'h-kbbar-done' })
      done.addEventListener('click', () => view.dom.blur())
      // Hide keyboard floats on its own beside the tools, so it stays put while they scroll
      const end = document.createElement('div')
      end.className = 'h-kbbar-card h-kbbar-end'
      end.append(done)
      bar.append(end)
      document.body.append(bar)

      const root = document.documentElement
      let frame = 0
      const refresh = () => {
        const state = view.state
        for (const { b, it } of buttons) {
          b.disabled = it.can ? !it.can(state) : false
          if (it.on) setPressed(b, it.on(state))
        }
      }
      const place = () => {
        frame = 0
        const show = view.editable && view.hasFocus() && keyboardState().open
        if (show === !bar.hidden) return
        bar.hidden = !show
        if (show) refresh()
        const h = show ? bar.offsetHeight : 0
        reportKeyboardBar(h)
        if (h) root.style.setProperty('--h-kbbar', `${h}px`)
        else root.style.removeProperty('--h-kbbar')
      }
      const soon = () => {
        if (!frame) frame = requestAnimationFrame(place)
      }
      // The keyboard slides in a moment after the focus arrives, so look again once it has settled
      let settle: ReturnType<typeof setTimeout>[] = []
      const focusMoved = () => {
        soon()
        settle.forEach(clearTimeout)
        settle = [150, 400].map((ms) => setTimeout(soon, ms))
      }
      view.dom.addEventListener('focus', focusMoved)
      view.dom.addEventListener('blur', focusMoved)
      const off = onViewportChange(soon)
      soon()
      return {
        update() {
          if (!bar.hidden) refresh()
          soon()
          // After the menu's own update, which hides it
          if (tapped.has(view)) requestAnimationFrame(() => tidySlash(view))
        },
        destroy() {
          off()
          settle.forEach(clearTimeout)
          if (frame) cancelAnimationFrame(frame)
          view.dom.removeEventListener('focus', focusMoved)
          view.dom.removeEventListener('blur', focusMoved)
          if (!bar.hidden) {
            reportKeyboardBar(0)
            root.style.removeProperty('--h-kbbar')
          }
          bar.remove()
        },
      }
    },
  })
}
