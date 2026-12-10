import { fingerPress, touchLinksPlugin } from './touchLinks.ts'
import { lineBelowPlugin } from './lineBelow.ts'
import { isImage, isVideo } from '@hatch/markdown'
import { autoTagColor } from '@hatch/theme'
import { copyPlugin } from './highlight.ts'
import { bubblePlugin } from './bubble.ts'
import { blockHandlesPlugin, blockIdsPlugin } from './blockHandles.ts'
import { deleteCaretBlock, duplicateCaretBlock, moveCaretBlock } from './blockMoves.ts'
import { foldAll, foldPlugin, foldSection, unfoldAll, unfoldSection } from './fold.ts'
import { audienceOf, calloutFoldPlugin, foldCallout } from './calloutFold.ts'
import { commentsPlugin } from './comments.ts'
import { chainCommands, exitCode, setBlockType, toggleMark, wrapIn, lift } from 'prosemirror-commands'
import { InputRule, textblockTypeInputRule, wrappingInputRule } from 'prosemirror-inputrules'
import type { MarkType, Node, NodeSpec } from 'prosemirror-model'
import { liftListItem, sinkListItem, splitListItem } from 'prosemirror-schema-list'
import { type Command, NodeSelection, Plugin, PluginKey, TextSelection } from 'prosemirror-state'
import { Decoration, DecorationSet, type EditorView } from 'prosemirror-view'
import { defineExtension, type EditorOptions } from './extension.ts'
import { icon } from '@hatch/ui-dom'
import { linkSuggestPlugin } from './linkSuggest.ts'
import { toggleList, toggleTask } from './listCommands.ts'
import { keyboardBarPlugin } from './keyboardBar.ts'
import { Image, imageView } from './media.ts'
import { Table } from './tableNodes.ts'

/** Every block node remembers its original source for lossless saving. */
const srcAttrs = { src: { default: '' }, gap: { default: '' } }

/**
 * Typing the closing delimiter (`**bold**`) marks what's between. Only the delimiters are taken
 * out, so links, wikilinks and other marks inside keep what they are. Code can't hold a link or a
 * picture (they show as U+FFFC in the matched text), so a code span over one is left as typed.
 */
function markRule(re: RegExp, type: MarkType): InputRule {
  return new InputRule(re, (state, match, start, end) => {
    const inner = match[2]!
    const lead = match[1] ?? ''
    if (type.spec.code && inner.includes('\uFFFC')) return null
    // The last character of the closing delimiter is the one being typed, so it isn't in the document yet
    const delim = (match[0].length - lead.length - inner.length) / 2
    const from = start + lead.length
    const innerEnd = from + delim + inner.length
    const tr = state.tr.delete(innerEnd, end).delete(from, from + delim)
    tr.addMark(from, from + inner.length, type.create())
    tr.removeStoredMark(type)
    return tr
  })
}

// -- Document structure -------------------------------------------------------

/** The top level node: a note is one or more blocks. */
export const Document = defineExtension({
  name: 'document',
  nodes: {
    doc: { content: 'block+' },
    text: { group: 'inline' },
    paragraph: {
      group: 'block',
      content: 'inline*',
      attrs: { ...srcAttrs, synthetic: { default: false } },
      parseDOM: [{ tag: 'p' }],
      toDOM: () => ['p', 0],
    },
  },
})

/** Headings 1 to 6, with `#` typing shortcuts, a toggle command, and folding (see fold.ts). */
export const Heading = defineExtension({
  name: 'heading',
  nodes: {
    heading: {
      group: 'block',
      content: 'inline*',
      defining: true,
      attrs: { ...srcAttrs, level: { default: 1 }, setext: { default: null } },
      parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
      toDOM: (node) => [`h${node.attrs.level}`, 0],
    },
  },
  inputRules: ({ schema }) => [textblockTypeInputRule(/^(#{1,6})\s$/, schema.nodes.heading!, (m) => ({ level: m[1]!.length }))],
  plugins: () => [foldPlugin()],
  keymap: ({ schema }) => {
    const keys: Record<string, Command> = {
      'Mod-Alt-0': setBlockType(schema.nodes.paragraph!),
      // Inside a foldable callout, the callout folds. Elsewhere, the heading's section
      'Mod-Alt-[': chainCommands(foldCallout, foldSection),
      'Mod-Alt-]': unfoldSection,
      // Backspace at the start of a heading turns it back into a paragraph
      Backspace: (state, dispatch) => {
        const { $from, empty } = state.selection
        if (!empty || $from.parentOffset !== 0 || $from.parent.type !== schema.nodes.heading) return false
        return setBlockType(schema.nodes.paragraph!)(state, dispatch)
      },
    }
    for (let l = 1; l <= 6; l++) keys[`Mod-Alt-${l}`] = setBlockType(schema.nodes.heading!, { level: l })
    return keys
  },
  commands: ({ schema }) => ({
    setHeading: (level: number) => setBlockType(schema.nodes.heading!, { level }),
    setParagraph: () => setBlockType(schema.nodes.paragraph!),
    /** Hide the caret's section, up to the next heading of its level or higher */
    foldSection: () => foldSection,
    unfoldSection: () => unfoldSection,
    foldAll: () => foldAll,
    unfoldAll: () => unfoldAll,
  }),
})

/** Block quotes, written with `>`. */
export const Blockquote = defineExtension({
  name: 'blockquote',
  nodes: {
    blockquote: {
      group: 'block',
      content: 'block+',
      defining: true,
      attrs: { ...srcAttrs, callout: { default: null } },
      parseDOM: [{ tag: 'blockquote' }],
      toDOM: (node) => {
        const c = node.attrs.callout as { kind: string; title: string } | null
        if (!c) return ['blockquote', 0]
        // Who sees it on a published site (calloutFold.ts draws the same in the editor)
        const only = audienceOf(c.kind)
        const title = c.title || only?.label || c.kind[0]!.toUpperCase() + c.kind.slice(1)
        const pill = only && c.title ? [['span', { class: 'h-callout-only', 'data-tip': only.about }, only.label]] : []
        return [
          'blockquote',
          { class: 'h-callout', 'data-callout': c.kind },
          ['div', { class: 'h-callout-title', contenteditable: 'false' }, ['span', only && !c.title ? { 'data-tip': only.about } : {}, title], ...pill],
          ['div', { class: 'h-callout-body' }, 0],
        ]
      },
    },
  },
  plugins: () => [calloutFoldPlugin()],
  inputRules: ({ schema }) => [wrappingInputRule(/^\s*>\s$/, schema.nodes.blockquote!)],
  keymap: ({ schema }) => ({ 'Mod-Shift-.': wrapIn(schema.nodes.blockquote!) }),
  commands: ({ schema }) => ({ toggleQuote: () => chainCommands(lift, wrapIn(schema.nodes.blockquote!)) }),
})

/** Fenced code blocks with syntax colors and a copy button. */
export const CodeBlock = defineExtension({
  name: 'codeBlock',
  nodes: {
    code_block: {
      group: 'block',
      content: 'text*',
      marks: '',
      code: true,
      defining: true,
      attrs: { ...srcAttrs, lang: { default: '' }, fence: { default: '```' } },
      // The language comes from data-lang (Hatch's own) or a language-x / lang-x class (most sites)
      parseDOM: [
        {
          tag: 'pre',
          preserveWhitespace: 'full',
          getAttrs: (d) => {
            const el = d
            const code = el.querySelector('code')
            const raw = el.getAttribute('data-lang') ?? code?.getAttribute('data-lang') ?? /(?:^|\s)(?:language|lang)-([\w+#.-]{1,30})/.exec(`${el.className} ${code?.className ?? ''}`)?.[1] ?? ''
            return { lang: /^[\w+#.-]{0,30}$/.test(raw) ? raw : '' }
          },
        },
      ],
      toDOM: (node) => ['pre', { class: 'h-code', 'data-lang': (node.attrs.lang as string | null) || null }, ['code', 0]],
    },
    math_block: {
      group: 'block',
      content: 'text*',
      marks: '',
      code: true,
      attrs: srcAttrs,
      toDOM: () => ['pre', { class: 'h-math' }, ['code', 0]],
    },
    raw_block: {
      group: 'block',
      content: 'text*',
      marks: '',
      code: true,
      attrs: { ...srcAttrs, kind: { default: 'html' } },
      toDOM: (node) => ['pre', { class: `h-raw h-raw-${node.attrs.kind}` }, ['code', 0]],
    },
  },
  inputRules: ({ schema }) => [textblockTypeInputRule(/^```([\w+-]*)\s$/, schema.nodes.code_block!, (m) => ({ lang: m[1] ?? '' }))],
  keymap: ({ schema }) => ({
    'Mod-Alt-c': setBlockType(schema.nodes.code_block!),
    // Leave a code block with Mod-Enter or Shift-Enter
    'Mod-Enter': exitCode,
    'Shift-Enter': exitCode,
    // Or with Enter on two empty lines at its end, which a phone's keyboard can do: they go, a new line follows the block
    Enter: (state, dispatch) => {
      const { $from, empty } = state.selection
      const code = $from.parent
      if (!empty || !code.type.spec.code || $from.parentOffset !== code.content.size || !code.textContent.endsWith('\n\n')) return false
      const para = schema.nodes.paragraph
      if (!para) return false
      if (dispatch) {
        const tr = state.tr.delete($from.pos - 2, $from.pos)
        const after = tr.mapping.map($from.after())
        tr.insert(after, para.create())
        dispatch(tr.setSelection(TextSelection.create(tr.doc, after + 1)).scrollIntoView())
      }
      return true
    },
    Tab: (state, dispatch) => {
      if (!state.selection.$from.parent.type.spec.code) return false
      dispatch?.(state.tr.insertText('  '))
      return true
    },
  }),
  commands: ({ schema }) => ({ setCodeBlock: (lang: string = '') => setBlockType(schema.nodes.code_block!, { lang }) }),
  plugins: () => [copyPlugin()],
})

/** Horizontal rules, written as `---`. */
export const HorizontalRule = defineExtension({
  name: 'horizontalRule',
  nodes: {
    horizontal_rule: {
      group: 'block',
      attrs: { ...srcAttrs, raw: { default: '---' } },
      parseDOM: [{ tag: 'hr' }],
      toDOM: () => ['div', { class: 'h-hr' }, ['hr']],
    },
  },
  inputRules: ({ schema }) => [
    new InputRule(/^(?:---|\*\*\*|___)$/, (state, _m, start) => {
      const $start = state.doc.resolve(start)
      if ($start.parent.type !== schema.nodes.paragraph || $start.depth !== 1) return null
      const tr = state.tr.replaceRangeWith($start.before(), $start.after(), schema.nodes.horizontal_rule!.create())
      const after = tr.mapping.map($start.after())
      tr.insert(after, schema.nodes.paragraph.create())
      tr.setSelection(TextSelection.create(tr.doc, after + 1))
      return tr
    }),
  ],
})

// -- Lists ---------------------------------------------------------------------

/** Bullet, numbered and task lists, with indenting and Enter and Tab behavior. */
export const Lists = defineExtension({
  name: 'lists',
  nodes: {
    list: {
      group: 'block',
      content: 'list_item+',
      attrs: { ...srcAttrs, ordered: { default: false }, start: { default: 1 }, marker: { default: '-' }, tight: { default: true } },
      parseDOM: [
        { tag: 'ul', getAttrs: () => ({ ordered: false }) },
        { tag: 'ol', getAttrs: (d) => ({ ordered: true, marker: '.', start: Number(d.getAttribute('start') ?? 1) }) },
      ],
      toDOM: (node) =>
        node.attrs.ordered
          ? ['ol', { start: node.attrs.start === 1 ? null : (node.attrs.start as number), class: node.attrs.tight ? 'tight' : null }, 0]
          : ['ul', { class: node.attrs.tight ? 'tight' : null }, 0],
    },
    list_item: {
      content: 'paragraph block*',
      defining: true,
      attrs: { checked: { default: null } },
      parseDOM: [{ tag: 'li' }],
      toDOM: (node) => ['li', { class: node.attrs.checked === null ? null : node.attrs.checked ? 'task done' : 'task' }, 0],
    } satisfies NodeSpec,
  },
  inputRules: ({ schema }) => {
    const list = schema.nodes.list!
    const item = schema.nodes.list_item!
    return [
      // A list joins the one just above only when it's the same kind: "- " under a numbered list starts its own
      wrappingInputRule(
        /^\s*([-+*])\s$/,
        list,
        (m) => ({ ordered: false, marker: m[1] }),
        (_m, node) => !node.attrs.ordered,
      ),
      wrappingInputRule(
        /^(\d+)([.)])\s$/,
        list,
        (m) => ({ ordered: true, start: Number(m[1]), marker: m[2] }),
        (m, node) => !!node.attrs.ordered && node.childCount + node.attrs.start === Number(m[1]),
      ),
      // "[ ] " or "[x] " at the start of a list item makes it a task
      new InputRule(/^\[([ xX]?)\]\s$/, (state, m, start, end) => {
        const $s = state.doc.resolve(start)
        if ($s.depth < 2 || $s.node(-1).type !== item || $s.index(-1) !== 0) return null
        const tr = state.tr.delete(start, end)
        tr.setNodeMarkup($s.before(-1), undefined, { checked: m[1]!.trim() !== '' })
        return tr
      }),
      // "- [ ] " in one go
      new InputRule(/^\s*[-+*]\s\[([ xX]?)\]\s$/, (state, m, start, end) => {
        const $s = state.doc.resolve(start)
        if ($s.parent.type !== schema.nodes.paragraph) return null
        const range = $s.blockRange()
        if (!range) return null
        const tr = state.tr.delete(start, end)
        const r2 = tr.doc.resolve(start).blockRange()!
        tr.wrap(r2, [
          { type: list, attrs: { ordered: false, marker: '-' } },
          { type: item, attrs: { checked: m[1]!.trim() !== '' } },
        ])
        return tr
      }),
    ]
  },
  keymap: ({ schema }) => {
    const item = schema.nodes.list_item!
    return {
      Enter: (state, dispatch) => {
        const { $from } = state.selection
        // Enter on an empty task item keeps the new item a task
        if ($from.depth >= 2 && $from.node(-1).type === item && $from.node(-1).attrs.checked !== null && $from.parent.content.size > 0) {
          return splitListItem(item, { checked: false })(state, dispatch)
        }
        return splitListItem(item)(state, dispatch)
      },
      Tab: sinkListItem(item),
      'Shift-Tab': liftListItem(item),
      'Mod-[': liftListItem(item),
      'Mod-]': sinkListItem(item),
      'Mod-Enter': toggleTask(item),
      'Mod-Shift-8': toggleList(schema.nodes.list!, item, false),
      'Mod-Shift-7': toggleList(schema.nodes.list!, item, true),
    }
  },
  nodeViews: () => ({
    list_item: (node, view, getPos) => {
      const li = document.createElement('li')
      let content: HTMLElement = li
      const render = (n: typeof node) => {
        const just = li.classList.contains('just-done')
        li.className = n.attrs.checked === null ? '' : n.attrs.checked ? 'task done' : 'task'
        if (just) li.classList.add('just-done')
      }
      if (node.attrs.checked !== null) {
        const box = document.createElement('span')
        // The shared checkbox (h-checkbox, from @hatch/theme). h-check only places it in the line
        box.className = 'h-check h-checkbox'
        box.contentEditable = 'false'
        box.setAttribute('role', 'checkbox')
        box.setAttribute('aria-checked', String(!!node.attrs.checked))
        box.setAttribute('aria-label', 'Done')
        // Toggle from the keyboard with Mod+Enter on the line; the box itself stays out of the tab order
        box.tabIndex = -1
        box.addEventListener('mousedown', (e) => {
          e.preventDefault()
          // A locked note keeps its boxes as they are
          if (!view.editable) return
          const pos = getPos()
          if (pos === undefined) return
          const cur = view.state.doc.nodeAt(pos)
          if (!cur) return
          if (!cur.attrs.checked) {
            li.classList.add('just-done')
            setTimeout(() => li.classList.remove('just-done'), 400)
          }
          view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...cur.attrs, checked: !cur.attrs.checked }))
        })
        li.appendChild(box)
        content = document.createElement('div')
        content.className = 'h-task-body'
        li.appendChild(content)
      }
      render(node)
      const hadBox = node.attrs.checked !== null
      return {
        dom: li,
        contentDOM: content,
        update(n) {
          if (n.type !== node.type || (n.attrs.checked !== null) !== hadBox) return false
          render(n)
          li.querySelector('.h-check')?.setAttribute('aria-checked', String(!!n.attrs.checked))
          return true
        },
      }
    },
  }),
  commands: ({ schema }) => ({
    toggleBulletList: () => toggleList(schema.nodes.list!, schema.nodes.list_item!, false),
    toggleOrderedList: () => toggleList(schema.nodes.list!, schema.nodes.list_item!, true),
    toggleTask: () => toggleTask(schema.nodes.list_item!),
  }),
})

// -- Inline nodes ---------------------------------------------------------------

/** Hard line breaks inside a paragraph. */
export const Breaks = defineExtension({
  name: 'breaks',
  nodes: {
    hard_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      attrs: { style: { default: 'spaces' } },
      parseDOM: [{ tag: 'br' }],
      toDOM: () => ['br'],
    },
    soft_break: {
      inline: true,
      group: 'inline',
      selectable: false,
      toDOM: () => ['br', { class: 'soft' }],
    },
  },
  keymap: ({ schema }) => {
    const insert: Command = (state, dispatch) => {
      if (state.selection.$from.parent.type.spec.code) return false
      dispatch?.(state.tr.replaceSelectionWith(schema.nodes.soft_break!.create()).scrollIntoView())
      return true
    }
    return { 'Shift-Enter': insert }
  },
})

/**
 * The note's name shown above it as its title (the host draws it) while the
 * note doesn't start with a `# heading` of its own. Up from the first line goes there.
 */
function inlineTitlePlugin(options: EditorOptions): Plugin {
  return new Plugin({
    props: {
      handleKeyDown(view, e) {
        if (e.key !== 'ArrowUp' || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || !options.inlineTitle?.()) return false
        const { $from, empty } = view.state.selection
        const first = view.state.doc.firstChild
        if (!empty || $from.index(0) > 0 || (first?.type.name === 'heading' && first.attrs.level === 1) || !view.endOfTextblock('up')) return false
        view.dom.dispatchEvent(new CustomEvent('hatch:to-title', { bubbles: true }))
        return true
      },
    },
  })
}

/**
 * A press on a note link. A click selects the link, so its toolbar shows
 * (Edit, Open, Remove). Cmd/Ctrl+click opens it straight away, adding Shift
 * opens it in a new pane. Option/Alt+click opens it in the side panel. A
 * read-only note just opens it.
 */
function pressLink(view: EditorView, pos: number | undefined, target: string, e: MouseEvent, options: EditorOptions) {
  e.preventDefault()
  if (e.altKey && !e.metaKey && !e.ctrlKey) return options.onOpenLink?.(target, { newPane: false, peek: true })
  if (!view.editable || e.metaKey || e.ctrlKey || pos === undefined) return options.onOpenLink?.(target, { newPane: (e.metaKey || e.ctrlKey) && e.shiftKey })
  view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)))
  view.focus()
}

/**
 * Page blocks: a link to a note alone on its line (what /page writes) is drawn
 * as the page itself, a row with its icon, the way Notion shows a sub-page.
 * It's still a plain [[link]] in the file.
 */
function pageBlocksPlugin(options: EditorOptions): Plugin<DecorationSet> {
  const key = new PluginKey<DecorationSet>('h-page-blocks')
  const find = (doc: Node) => {
    const out: Decoration[] = []
    doc.forEach((n, pos) => {
      if (n.type.name !== 'paragraph' || n.childCount !== 1) return
      const link = n.firstChild!
      if (link.type.name !== 'wikilink' || link.attrs.embed) return
      const target = link.attrs.target as string
      if (/#/.test(target) || (options.linkExists && !options.linkExists(target))) return
      out.push(Decoration.node(pos, pos + n.nodeSize, { class: 'h-page-block' }))
      out.push(
        Decoration.widget(
          pos + 1,
          () => {
            const span = document.createElement('span')
            span.className = 'h-page-block-icon'
            span.setAttribute('aria-hidden', 'true')
            const emoji = options.noteIcon?.(target)
            if (emoji) span.textContent = emoji
            else span.append(icon('file', 18))
            return span
          },
          { side: -1, key: `page:${target}:${options.noteIcon?.(target) ?? ''}`, ignoreSelection: true },
        ),
      )
    })
    return DecorationSet.create(doc, out)
  }
  let finger = false
  /** The page link of the row a press is on, outside the link's own text (which handles its own presses) */
  const rowLink = (view: EditorView, t: EventTarget | null) => {
    if (!(t instanceof Element) || t.closest('.h-wikilink')) return null
    const row = t.closest('p.h-page-block')
    if (!row || !view.dom.contains(row)) return null
    const pos = view.posAtDOM(row, 0)
    const link = view.state.doc.nodeAt(pos)
    return link?.type.name === 'wikilink' ? { pos, target: link.attrs.target as string } : null
  }
  return new Plugin<DecorationSet>({
    key,
    view: (view) => ({
      destroy: fingerPress(view.dom, (t) => rowLink(view, t), {
        tap: (l) => options.onOpenLink?.(l.target, { newPane: false }),
        hold: (l) => {
          if (!view.editable) return
          view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, l.pos)))
          view.focus()
        },
      }),
    }),
    state: {
      init: (_, state) => find(state.doc),
      apply: (tr, set) => (tr.docChanged ? find(tr.doc) : set),
    },
    props: {
      decorations: (state) => key.getState(state),
      handleDOMEvents: {
        // The whole row is the page, so a press anywhere on it (the icon, the
        // space after the title) acts on its link. Left to the browser it
        // would put a caret after the link, floating at the row's end.
        // Shift+click still extends a selection.
        pointerdown(_, e) {
          finger = e.pointerType === 'touch'
          return false
        },
        mousedown(view, e) {
          if (e.button !== 0 || e.shiftKey || e.defaultPrevented || !(e.target instanceof Element)) return false
          const row = e.target.closest('p.h-page-block')
          // A finger's tap opens the page and a long-press picks it (below), once the finger lifts
          if (finger && row) {
            e.preventDefault()
            return true
          }
          if (!row || !view.dom.contains(row)) return false
          const pos = view.posAtDOM(row, 0)
          const link = view.state.doc.nodeAt(pos)
          if (link?.type.name !== 'wikilink') return false
          pressLink(view, pos, link.attrs.target as string, e, options)
          return true
        },
      },
    },
  })
}

/** `[[wikilinks]]` and `![[embeds]]`, drawn as links and dimmed when the target is missing. */
export const WikiLink = defineExtension({
  name: 'wikilink',
  nodes: {
    wikilink: {
      inline: true,
      group: 'inline',
      atom: true,
      attrs: { target: {}, alias: { default: null }, embed: { default: false } },
      toDOM: (node) => ['span', { class: 'h-wikilink', 'data-target': node.attrs.target as string }, (node.attrs.alias as string | null) ?? (node.attrs.target as string)],
    },
  },
  inputRules: ({ schema }) => [
    new InputRule(/(!?)\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\]$/, (state, m, start, end) =>
      state.tr.replaceWith(start, end, schema.nodes.wikilink!.create({ target: m[2]!.trim(), alias: m[3]?.trim() ?? null, embed: m[1] === '!' })),
    ),
  ],
  // Notes to link to, as soon as [[ is typed
  plugins: ({ options }) => [linkSuggestPlugin(options), pageBlocksPlugin(options), inlineTitlePlugin(options)],
  nodeViews: ({ options }) => ({
    wikilink: (node, view, getPos) => {
      const { target, alias, embed } = node.attrs as { target: string; alias: string | null; embed: boolean }
      if (embed && (isImage(target.split('|')[0]!) || isVideo(target.split('|')[0]!))) return imageView(node, view, getPos, 'wikilink', options)
      const drawn = embed ? options.embedFile?.(target) : null
      if (drawn) {
        // The host draws it (a collection, say) as a block inside the line
        const box = document.createElement('span')
        box.className = 'h-embed-file'
        box.contentEditable = 'false'
        const handle = drawn(box, target, { setSource() {}, editSource() {} })
        const stop = (e: Event) => e.stopPropagation()
        box.addEventListener('keydown', stop)
        box.addEventListener('beforeinput', stop)
        return {
          dom: box,
          stopEvent: (e: Event) => box.contains(e.target as globalThis.Node) && e.type !== 'dragstart',
          ignoreMutation: () => true,
          destroy: () => handle.destroy(),
        }
      }
      const el = document.createElement('span')
      el.className = 'h-wikilink' + (embed ? ' embed' : '')
      const label = alias ?? target.replace(/\.md$/, '').split('/').pop()!
      el.textContent = label
      el.dataset.target = target
      if (options.linkExists && !options.linkExists(target)) el.classList.add('unresolved')
      // A mouse acts on the way down, as before. A finger's tap opens the note, and a long-press picks the link to
      // edit, once the finger lifts (e2e-touch-taps)
      fingerPress(el, () => el, {
        mouse: (_, e) => pressLink(view, getPos(), target, e, options),
        tap: () => options.onOpenLink?.(target, { newPane: false }),
        hold: () => {
          const pos = getPos()
          if (!view.editable || pos === undefined) return
          view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, pos)))
          view.focus()
        },
      })
      return { dom: el, ignoreMutation: () => true }
    },
  }),
})

// -- Marks -----------------------------------------------------------------------

/** Inline formatting: bold, italic, strikethrough, highlight, inline code and links. */
export const Marks = defineExtension({
  name: 'marks',
  marks: {
    link: {
      attrs: { href: {}, title: { default: null } },
      inclusive: false,
      parseDOM: [{ tag: 'a[href]', getAttrs: (d) => ({ href: d.getAttribute('href'), title: d.getAttribute('title') }) }],
      toDOM: (m) => ['a', { href: m.attrs.href as string, title: m.attrs.title as string | null, class: 'h-link', rel: 'noopener noreferrer' }, 0],
    },
    strong: { parseDOM: [{ tag: 'strong' }, { tag: 'b' }], toDOM: () => ['strong', 0] },
    em: { parseDOM: [{ tag: 'em' }, { tag: 'i' }], toDOM: () => ['em', 0] },
    strike: { parseDOM: [{ tag: 's' }, { tag: 'del' }], toDOM: () => ['s', 0] },
    highlight: { parseDOM: [{ tag: 'mark' }], toDOM: () => ['mark', 0] },
    // Formatting stays off inline code, but a link can hold it ([`name`](url)), so re-reading a typed line keeps the link
    code: { excludes: 'strong em strike highlight raw code', code: true, parseDOM: [{ tag: 'code' }], toDOM: () => ['code', { class: 'h-inline-code' }, 0] },
    // Inline HTML, math, footnote refs and reference links, saved exactly as typed
    raw: { excludes: '_', inclusive: false, toDOM: () => ['span', { class: 'h-raw-inline' }, 0] },
  },
  inputRules: ({ schema }) => {
    const m = schema.marks
    return [
      markRule(/(^|[^*])\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, m.strong!),
      markRule(/(^|[^*\w])\*([^*\s](?:[^*]*[^*\s])?)\*$/, m.em!),
      markRule(/(^|[^_\w])_([^_\s](?:[^_]*[^_\s])?)_$/, m.em!),
      markRule(/(^|[^`])`([^`]+)`$/, m.code!),
      markRule(/(^|[^~])~~([^~\s](?:[^~]*[^~\s])?)~~$/, m.strike!),
      markRule(/(^|[^=])==([^=\s](?:[^=]*[^=\s])?)==$/, m.highlight!),
    ]
  },
  plugins: ({ options }) => [bubblePlugin(options), commentsPlugin(options), touchLinksPlugin(), lineBelowPlugin()],
  keymap: ({ schema }) => ({
    'Mod-b': toggleMark(schema.marks.strong!),
    'Mod-i': toggleMark(schema.marks.em!),
    'Mod-e': toggleMark(schema.marks.code!),
    'Mod-Shift-x': toggleMark(schema.marks.strike!),
    'Mod-Shift-h': toggleMark(schema.marks.highlight!),
  }),
  commands: ({ schema }) => ({
    toggleBold: () => toggleMark(schema.marks.strong!),
    toggleItalic: () => toggleMark(schema.marks.em!),
    toggleCode: () => toggleMark(schema.marks.code!),
    toggleStrike: () => toggleMark(schema.marks.strike!),
    toggleHighlight: () => toggleMark(schema.marks.highlight!),
    setLink: (href: string) => toggleMark(schema.marks.link!, { href }),
  }),
})

// -- Decorations ---------------------------------------------------------------

const TAG_RE = /(^|\s)(#[\p{L}\p{N}_\-/]*[\p{L}_\-/][\p{L}\p{N}_\-/]*)/gu

function tagDecos(node: import('prosemirror-model').Node, start: number, out: Decoration[]) {
  node.descendants((child, pos) => {
    if (!child.isText || child.marks.some((m) => m.type.spec.code || m.type.name === 'raw')) return
    for (const m of child.text!.matchAll(TAG_RE)) {
      const from = start + pos + m.index + m[1]!.length
      // data-tag lets the app give a tag its own color with one stylesheet rule, data-tagc is the color it starts with
      const key = m[2]!.slice(1).toLowerCase()
      out.push(Decoration.inline(from, from + m[2]!.length, { class: 'h-tag', 'data-tag': key, 'data-tagc': autoTagColor(key) }))
    }
  })
}

const tagKey = new PluginKey<DecorationSet>('tags')

/**
 * #tags rendered as chips. Incremental: after an edit only the touched
 * textblocks are rescanned, so typing cost doesn't grow with note length.
 */
export const Decorations = defineExtension({
  name: 'decorations',
  plugins: ({ options, schema }) => [
    new Plugin<DecorationSet>({
      key: tagKey,
      state: {
        init(_c, state) {
          const decos: Decoration[] = []
          state.doc.descendants((node, pos) => {
            if (node.isTextblock) {
              if (!node.type.spec.code) tagDecos(node, pos + 1, decos)
              return false
            }
            return true
          })
          return DecorationSet.create(state.doc, decos)
        },
        apply(tr, set) {
          if (!tr.docChanged) return set
          let next = set.map(tr.mapping, tr.doc)
          // changed ranges in the new document
          const ranges: [number, number][] = []
          tr.mapping.maps.forEach((map, i) => {
            map.forEach((_os, _oe, ns, ne) => {
              const rest = tr.mapping.slice(i + 1)
              ranges.push([rest.map(ns, -1), rest.map(ne, 1)])
            })
          })
          const seen = new Set<number>()
          for (const [from, to] of ranges) {
            tr.doc.nodesBetween(Math.max(0, from), Math.min(tr.doc.content.size, to), (node, pos) => {
              if (!node.isTextblock) return true
              if (seen.has(pos)) return false
              seen.add(pos)
              const start = pos + 1
              const end = pos + node.nodeSize - 1
              next = next.remove(next.find(start, end))
              if (!node.type.spec.code) {
                const decos: Decoration[] = []
                tagDecos(node, start, decos)
                if (decos.length) next = next.add(tr.doc, decos)
              }
              return false
            })
          }
          return next
        },
      },
      props: {
        decorations(state) {
          const tags = tagKey.getState(state)!
          const { doc } = state
          if (doc.childCount === 1 && doc.firstChild!.type === schema.nodes.paragraph && doc.firstChild!.content.size === 0) {
            return tags.add(doc, [Decoration.node(0, doc.firstChild!.nodeSize, { class: 'h-empty', 'data-placeholder': options.placeholder ?? 'Start writing' })])
          }
          return tags
        },
      },
    }),
  ],
})

/** Grips beside blocks to drag them, with a menu, and the commands behind them. See blockHandles.ts */
export const BlockHandles = defineExtension({
  name: 'blockHandles',
  plugins: ({ options }) => [blockHandlesPlugin(options), blockIdsPlugin()],
  keymap: () => ({
    'Mod-Alt-ArrowUp': moveCaretBlock(-1),
    'Mod-Alt-ArrowDown': moveCaretBlock(1),
  }),
  commands: () => ({
    /** Move the caret's block (its list item, in a list) up (-1) or down (1) */
    moveBlock: (dir: -1 | 1) => moveCaretBlock(dir),
    duplicateBlock: () => duplicateCaretBlock,
    deleteBlock: () => deleteCaretBlock,
  }),
})

/** The format bar on top of a phone's keyboard (heading, bold, lists, the / menu, undo). Shows only on touch screens. See keyboardBar.ts */
export const KeyboardBar = defineExtension({
  name: 'keyboardBar',
  plugins: () => [keyboardBarPlugin()],
})

/** The extensions every editor starts with, unless `replaceCore` is set. */
export const coreExtensions = [Document, Heading, Blockquote, CodeBlock, HorizontalRule, Lists, Table, Breaks, Image, WikiLink, Marks, Decorations, BlockHandles, KeyboardBar] as const
