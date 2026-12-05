import { BLOCKS, type BlockDef, customBlocks, customVersion, renderBlock, showTab } from '@hatch/blocks'
import { type IconName, iconSvg } from '@hatch/icons'
import { setBlockType, wrapIn } from 'prosemirror-commands'
import type { Schema } from 'prosemirror-model'
import { wrapInList } from 'prosemirror-schema-list'
import { type EditorState, Plugin, PluginKey, TextSelection, type Transaction } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import { askForVideo } from './videoAsk.ts'
import { injectStyles as installBlockStyles } from './blocks.ts'
import { pickPictures } from './editor.ts'
import { defineExtension } from './extension.ts'
import { caretPopup } from './popup.ts'

/** One entry in the `/` menu: what it's called, how it's found, and what it inserts */
export interface SlashItem {
  id: string
  title: string
  hint: string
  keywords: string
  /** Short glyph shown in the menu */
  glyph: string
  /** The group it's listed under before anything is typed */
  group?: string
  /** One line on what it makes, shown in the card beside the menu */
  about?: string
  /** Draws a small example of what it makes, above `about` */
  sample?(el: HTMLElement): void
  apply(view: EditorView, schema: Schema): void
}

const run = (view: EditorView, cmd: (s: EditorState, d?: (tr: Transaction) => void) => boolean) => cmd(view.state, view.dispatch)

/** Which icon each item shows. Headings keep their H1 to H3 text, which reads better than any icon */
const SLASH_ICONS: Record<string, IconName> = {
  text: 's-text',
  bullet: 's-bullet',
  ordered: 's-ordered',
  task: 's-task',
  quote: 's-quote',
  callout: 's-callout',
  code: 's-code',
  math: 's-math',
  diagram: 's-diagram',
  image: 's-image',
  video: 's-video',
  divider: 's-divider',
  'block-form': 's-form',
  'block-chart': 's-chart',
  'block-progress': 's-progress',
  'block-button': 's-button',
  'block-toc': 's-toc',
  'block-tabs': 's-tabs',
  'block-steps': 's-ordered',
  'block-columns': 's-columns',
  'block-cards': 'cards',
  'block-preview': 'eye',
  'block-demo': 'presentation',
  'block-files': 'folder',
  collection: 's-collection',
  template: 's-template',
  page: 'file',
  table: 's-table',
}

/** The `/` menu Hatch ships: text, headings, lists, quotes, code, tables, pictures, math, diagrams and every component */
export function defaultSlashItems(): SlashItem[] {
  const block = (id: string, title: string, glyph: string, keywords: string, hint: string, fn: (view: EditorView, s: Schema) => void): SlashItem => ({ id, title, glyph, keywords, hint, apply: fn })
  return [
    block('text', 'Text', 'Aa', 'paragraph plain', '', (v, s) => run(v, setBlockType(s.nodes.paragraph!))),
    block('h1', 'Heading 1', 'H1', 'title big', '#', (v, s) => run(v, setBlockType(s.nodes.heading!, { level: 1 }))),
    block('h2', 'Heading 2', 'H2', 'subtitle', '##', (v, s) => run(v, setBlockType(s.nodes.heading!, { level: 2 }))),
    block('h3', 'Heading 3', 'H3', 'small', '###', (v, s) => run(v, setBlockType(s.nodes.heading!, { level: 3 }))),
    block('bullet', 'Bulleted list', '•', 'ul unordered', '-', (v, s) => run(v, wrapInList(s.nodes.list!, { ordered: false, marker: '-' }))),
    block('ordered', 'Numbered list', '1.', 'ol ordered', '1.', (v, s) => run(v, wrapInList(s.nodes.list!, { ordered: true, marker: '.' }))),
    block('task', 'Task list', '☐', 'todo checkbox check', '- [ ]', (v, s) => {
      if (!run(v, wrapInList(s.nodes.list!, { ordered: false, marker: '-' }))) return
      const { $from } = v.state.selection
      for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).type === s.nodes.list_item) {
          v.dispatch(v.state.tr.setNodeMarkup($from.before(d), undefined, { checked: false }))
          return
        }
      }
    }),
    block('quote', 'Quote', '❝', 'blockquote', '>', (v, s) => run(v, wrapIn(s.nodes.blockquote!))),
    block('callout', 'Callout', '!', 'note tip warning admonition', '> [!note]', (v, s) => run(v, wrapIn(s.nodes.blockquote!, { callout: { kind: 'note', title: '', fold: '' } }))),
    block('code', 'Code block', '</>', 'pre snippet', '```', (v, s) => run(v, setBlockType(s.nodes.code_block!))),
    block('math', 'Equation', '∑', 'math latex katex formula', '$$', (v, s) => run(v, setBlockType(s.nodes.math_block!))),
    block('diagram', 'Diagram', '⧉', 'mermaid flowchart chart sequence graph', '```mermaid', (v, s) => {
      if (!run(v, setBlockType(s.nodes.code_block!, { lang: 'mermaid' }))) return
      v.dispatch(v.state.tr.insertText('flowchart LR\n  A[Start] --> B[Finish]'))
    }),
    block('image', 'Image', '▣', 'picture photo upload file', '', (v) => {
      // Pick a file; it's saved next to the note like a pasted image
      pickPictures(v)
    }),
    block('video', 'Video', '▶', 'movie clip film youtube loom vimeo mp4 mov upload', '', (v) => {
      // Paste a link, or choose a file that's saved next to the note
      askForVideo(v)
    }),
    block('divider', 'Divider', '—', 'hr rule separator line', '---', (v, s) => {
      const { $from } = v.state.selection
      const tr = v.state.tr.replaceRangeWith($from.before(), $from.after(), s.nodes.horizontal_rule!.create())
      const after = tr.mapping.map($from.after())
      tr.insert(after, s.nodes.paragraph!.create())
      tr.setSelection(TextSelection.create(tr.doc, after + 1))
      v.dispatch(tr.scrollIntoView())
    }),
    // Components: a ready example to edit
    ...BLOCKS.map((d) => componentItem(d)),
    block('collection', 'Collection', '▦', 'base table database view embed query', '```base', (v, s) => {
      // Notes in the same folder as this one, as a table: a starting point to edit
      const src = 'filters:\n  and:\n    - file.folder == this.file.folder\n    - file.ext == "md"\nviews:\n  - type: table\n    name: Notes here\n    order:\n      - file.name\n      - file.mtime'
      const { $from } = v.state.selection
      const node = s.nodes.code_block!.create({ lang: 'base' }, s.text(src))
      const empty = $from.parent.content.size === 0
      const at = empty ? $from.before() : $from.after()
      const tr = empty ? v.state.tr.replaceWith(at, $from.after(), node) : v.state.tr.insert(at, node)
      // Caret after the block, so the collection shows instead of its source
      const after = tr.mapping.map(at) + node.nodeSize
      if (after >= tr.doc.content.size || !tr.doc.resolve(after).nodeAfter) tr.insert(after, s.nodes.paragraph!.create())
      tr.setSelection(TextSelection.create(tr.doc, after + 1))
      v.dispatch(tr.scrollIntoView())
    }),
    block('page', 'Page', '▤', 'subpage sub page child note new link nested', '[[', (v) => {
      // The app owns notes: it makes the page, links it here and opens it
      v.dom.dispatchEvent(new CustomEvent('hatch:subpage', { bubbles: true }))
    }),
    block('template', 'Template', '⎘', 'snippet boilerplate insert', '', (v) => {
      // The app owns templates: it opens its picker and inserts at the caret
      v.dom.dispatchEvent(new CustomEvent('hatch:template', { bubbles: true }))
    }),
    block('table', 'Table', '▦', 'grid columns rows', '| |', (v, s) => {
      const t = s.nodes.table
      if (!t) return
      const cell = (header: boolean) => (header ? s.nodes.table_header! : s.nodes.table_cell!).create(null, s.nodes.paragraph!.create())
      const row = (header: boolean) => s.nodes.table_row!.create(null, [cell(header), cell(header)])
      const table = t.create(null, [row(true), row(false), row(false)])
      const { $from } = v.state.selection
      const tr = v.state.tr.replaceRangeWith($from.before(), $from.after(), table)
      // caret in the first header cell: table > row > cell > paragraph
      tr.setSelection(TextSelection.create(tr.doc, $from.before() + 4))
      v.dispatch(tr.scrollIntoView())
    }),
  ]
}

/** What each built in item makes, in a line, for the card beside the menu */
const ABOUT: Record<string, string> = {
  text: 'Just start writing.',
  h1: 'A big heading, for the main parts of a note.',
  h2: 'A medium heading, for sections.',
  h3: 'A small heading, for parts of a section.',
  bullet: 'A simple list with bullets.',
  ordered: 'A list numbered in order.',
  task: 'Track tasks with checkboxes.',
  quote: 'Set a quote apart from your text.',
  callout: 'Make a note, tip or warning stand out.',
  code: 'Code, highlighted for its language.',
  math: 'A formula, written in LaTeX.',
  diagram: 'A flowchart or sequence, drawn from text.',
  image: 'An image from your device, saved next to the note.',
  video: 'A YouTube, Vimeo or Loom link, or a video from your device that plays in the note.',
  divider: 'A line that splits the note into parts.',
  table: 'Rows and columns, saved as a Markdown table.',
  collection: 'The notes in this folder, as a table to sort and filter.',
  template: 'Start from one of your templates.',
  page: 'A new page inside this one, linked from here.',
}

const tick = (done: boolean, text: string) =>
  `<div class="h-slash-s-task${done ? ' done' : ''}"><input type="checkbox" class="h-checkbox" tabindex="-1"${done ? ' checked' : ''}><span>${text}</span></div>`

/** A small example of each built in item. Fixed markup, nothing from the note */
const SAMPLES: Record<string, string> = {
  text: '<p>Plain text, the way every note starts. Type / for anything else.</p>',
  h1: '<h1 class="h-slash-s-h1">Big heading</h1><p>Text under it.</p>',
  h2: '<h2 class="h-slash-s-h2">Section heading</h2><p>Text under it.</p>',
  h3: '<h3 class="h-slash-s-h3">Small heading</h3><p>Text under it.</p>',
  bullet: '<ul><li>Milk</li><li>Eggs</li><li>Bread</li></ul>',
  ordered: '<ol><li>Plan the trip</li><li>Book the train</li><li>Pack</li></ol>',
  task: tick(true, 'Draft the outline') + tick(false, 'Ask for feedback'),
  quote: '<blockquote>The best way out is always through.</blockquote>',
  callout: '<div class="h-slash-s-callout"><div class="h-slash-s-callout-title">Note</div>Worth knowing before you start.</div>',
  code: '<pre><code>function add(a, b) {\n  return a + b\n}</code></pre>',
  math: '<div class="h-slash-s-math">e<sup>iπ</sup> + 1 = 0</div>',
  diagram: '<div class="h-slash-s-flow"><span>Start</span><i></i><span>Finish</span></div>',
  divider: '<p>Before.</p><hr><p>After.</p>',
  table: '<table><tr><th>Book</th><th>Pages</th></tr><tr><td>Dune</td><td>412</td></tr><tr><td>Emma</td><td>474</td></tr></table>',
  collection: '<table><tr><th>Name</th><th>Modified</th></tr><tr><td>Ideas</td><td>Today</td></tr><tr><td>Plans</td><td>Monday</td></tr></table>',
  page: '<p>Trip plans</p><p><a class="h-slash-s-page">Packing list</a></p><p><a class="h-slash-s-page">Budget</a></p>',
}

/** A component's own example, drawn the way the note draws it, made small */
/** The slash menu item for a component: inserts its example */
function componentItem(d: BlockDef): SlashItem {
  const block = (id: string, title: string, glyph: string, keywords: string, hint: string, fn: (view: EditorView, s: Schema) => void): SlashItem => ({ id, title, glyph, keywords, hint, apply: fn })
  return {
    ...block(`block-${d.name}`, d.title, d.glyph, `${d.name} ${d.keywords} component`, `\`\`\`${d.name}`, (v, s) => {
      const { $from } = v.state.selection
      const node = s.nodes.code_block!.create({ lang: d.name }, d.example.trim() ? s.text(d.example.replace(/\n$/, '')) : undefined)
      const empty = $from.parent.content.size === 0
      const at = empty ? $from.before() : $from.after()
      const tr = empty ? v.state.tr.replaceWith(at, $from.after(), node) : v.state.tr.insert(at, node)
      tr.setSelection(TextSelection.create(tr.doc, at + 1))
      v.dispatch(tr.scrollIntoView())
    }),
    about: d.doc,
    sample: componentSample(d.name, d.example),
  }
}

let hidden: ReadonlySet<string> = new Set()
/** Leave items out of every `/` menu, by id (`collection`, say), until called again. The app hides those of a feature turned off in Settings, Features */
export function hideSlashItems(ids: Iterable<string>) {
  hidden = new Set(ids)
}

/** The vault's own components as menu items, made again only when they change */
let ownItems: { version: number; items: SlashItem[] } = { version: -1, items: [] }
function withOwn(all: SlashItem[]): SlashItem[] {
  const items = hidden.size ? all.filter((it) => !hidden.has(it.id)) : all
  if (!customBlocks().length) return items
  if (ownItems.version !== customVersion) ownItems = { version: customVersion, items: customBlocks().map((d) => componentItem(d)) }
  return [...items, ...ownItems.items]
}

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
  installBlockStyles()
  el.className = 'h-slash-sample h-slash-sample-block'
  el.innerHTML = html
  // Tabs show their first tab, as in a note
  showTab(el, 0)
}

/** The card's contents for an item: its example (when there is one) and what it makes */
function preview(it: SlashItem, el: HTMLElement) {
  const sample = document.createElement('div')
  sample.className = 'h-slash-sample'
  const icon = SLASH_ICONS[it.id]
  if (it.sample) it.sample(sample)
  else if (SAMPLES[it.id] !== undefined) sample.innerHTML = SAMPLES[it.id]!
  else if ((it.id === 'image' || it.id === 'video') && icon) {
    sample.classList.add('h-slash-sample-icon')
    sample.innerHTML = iconSvg(icon, 28)
  }
  if (sample.childNodes.length) el.append(sample)
  const about = document.createElement('div')
  about.className = 'h-slash-about'
  about.textContent = it.about ?? ABOUT[it.id] ?? it.title
  el.append(about)
}

interface SlashState {
  active: boolean
  from: number
  query: string
  index: number
}

const key = new PluginKey<SlashState>('slash')
const IDLE: SlashState = { active: false, from: 0, query: '', index: 0 }

/** The groups, in the order the menu lists them */
const GROUPS = ['Basics', 'Lists', 'Blocks', 'Components', 'Insert']
const GROUP_OF: Record<string, string> = {
  text: 'Basics',
  h1: 'Basics',
  h2: 'Basics',
  h3: 'Basics',
  bullet: 'Lists',
  ordered: 'Lists',
  task: 'Lists',
  quote: 'Blocks',
  callout: 'Blocks',
  code: 'Blocks',
  table: 'Blocks',
  math: 'Blocks',
  diagram: 'Blocks',
  image: 'Blocks',
  video: 'Blocks',
  divider: 'Blocks',
  collection: 'Insert',
  page: 'Insert',
  template: 'Insert',
}
const groupOf = (it: SlashItem) => it.group ?? GROUP_OF[it.id] ?? (it.id.startsWith('block-') ? 'Components' : 'Insert')
/** A group's place in the menu. Groups of its own (from a plugin) come after the built in ones, in the order they first appear */
const rankOf = (items: SlashItem[]) => {
  const extra = [...new Set(items.map(groupOf).filter((g) => !GROUPS.includes(g)))]
  return (g: string) => (GROUPS.includes(g) ? GROUPS.indexOf(g) : GROUPS.length + extra.indexOf(g))
}

/** Letters of `query` in order, not necessarily together: "hd2" finds "Heading 2" */
const fuzzy = (text: string, query: string) => {
  let i = 0
  for (const ch of text) if (ch === query[i]) i++
  return i === query.length
}

/** The items that match what's typed after the slash, best first. Nothing typed lists every item, by group */
export function filter(items: SlashItem[], q: string): SlashItem[] {
  const query = q.toLowerCase()
  // Nothing typed: everything, by group
  if (!query) {
    const rank = rankOf(items)
    return items
      .map((it, i) => ({ it, i }))
      .toSorted((a, b) => rank(groupOf(a.it)) - rank(groupOf(b.it)) || a.i - b.i)
      .map((x) => x.it)
  }
  return items
    .map((it) => {
      const t = it.title.toLowerCase()
      const words = t.split(/\s+/)
      // An exact name wins over longer names that start the same (/table is Table, not Table of contents)
      const score =
        t === query.trim() ? 6 : t.startsWith(query) ? 5 : words.some((w) => w.startsWith(query)) ? 4 : t.includes(query) ? 3 : it.keywords.toLowerCase().includes(query) ? 2 : fuzzy(t, query) ? 1 : 0
      return { it, score }
    })
    .filter((x) => x.score > 0)
    .toSorted((a, b) => b.score - a.score)
    .map((x) => x.it)
}

/** The "/" menu: type a slash at the start of a line or after a space. */
export function slashExtension(items: SlashItem[] = defaultSlashItems()) {
  return defineExtension({
    name: 'slashMenu',
    priority: 200,
    plugins: () => [
      new Plugin<SlashState>({
        key,
        state: {
          init: () => IDLE,
          apply(tr, prev, _old, state) {
            const meta = tr.getMeta(key) as Partial<SlashState> | 'close' | undefined
            if (meta === 'close') return IDLE
            if (meta) return { ...prev, ...meta }
            if (!prev.active) return prev
            const from = tr.mapping.map(prev.from)
            const { $from, empty } = state.selection
            if (!empty || $from.pos <= from || $from.parent.type.spec.code) return IDLE
            const text = state.doc.textBetween(from, $from.pos, '\n', '\n')
            if (!text.startsWith('/') || /\s/.test(text.slice(1)) || text.length > 24) return IDLE
            const query = text.slice(1)
            return { active: true, from, query, index: query === prev.query ? prev.index : 0 }
          },
        },
        props: {
          handleTextInput(view, from, _to, text) {
            if (text !== '/' || key.getState(view.state)!.active) return false
            const $from = view.state.doc.resolve(from)
            if ($from.parent.type.spec.code) return false
            const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 1), $from.parentOffset, '\n', '\n')
            if (before && !/\s/.test(before)) return false
            view.dispatch(view.state.tr.insertText('/', from).setMeta(key, { active: true, from, query: '', index: 0 }).scrollIntoView())
            return true
          },
          handleKeyDown(view, e) {
            const st = key.getState(view.state)!
            if (!st.active) return false
            const list = filter(withOwn(items), st.query)
            if (e.key === 'Escape') {
              view.dispatch(view.state.tr.setMeta(key, 'close'))
              return true
            }
            if (!list.length) return false
            if (e.key === 'ArrowDown' || (e.key === 'n' && e.ctrlKey)) {
              view.dispatch(view.state.tr.setMeta(key, { index: (st.index + 1) % list.length }))
              return true
            }
            if (e.key === 'ArrowUp' || (e.key === 'p' && e.ctrlKey)) {
              view.dispatch(view.state.tr.setMeta(key, { index: (st.index - 1 + list.length) % list.length }))
              return true
            }
            if (e.key === 'Enter' || e.key === 'Tab') {
              choose(view, list[st.index]!, st)
              return true
            }
            return false
          },
        },
        view(view) {
          const popup = caretPopup(view, { label: 'Insert block', onDismiss: () => key.getState(view.state)?.active && view.dispatch(view.state.tr.setMeta(key, 'close')) })
          const update = () => {
            const st = key.getState(view.state)!
            if (!st.active) return popup.hide()
            const list = filter(withOwn(items), st.query)
            popup.show(
              list.map((it) => ({
                key: it.id,
                // Groups only while browsing: a search lists the best matches first
                ...(st.query ? {} : { group: groupOf(it) }),
                speak: `${it.title}${it.hint ? `, ${it.hint}` : ''}`,
                preview: (el) => preview(it, el),
                render: (el) => {
                  const g = document.createElement('span')
                  g.className = 'h-slash-glyph'
                  // An icon from the app's set when there is one, else the short text (H1, H2)
                  const icon = SLASH_ICONS[it.id]
                  if (icon) g.innerHTML = iconSvg(icon)
                  else g.textContent = it.glyph
                  g.setAttribute('aria-hidden', 'true')
                  const t = document.createElement('span')
                  t.className = 'h-slash-title'
                  t.textContent = it.title
                  const h = document.createElement('span')
                  h.className = 'h-slash-hint'
                  h.textContent = it.hint
                  el.append(g, t, h)
                },
              })),
              st.index,
              st.from,
              {
                pick: (i) => list[i] && choose(view, list[i], key.getState(view.state)!),
                hover: (i) => {
                  if (key.getState(view.state)!.index !== i) view.dispatch(view.state.tr.setMeta(key, { index: i }))
                },
              },
            )
          }
          update()
          return { update, destroy: () => popup.destroy() }
        },
      }),
    ],
  })

  function choose(view: EditorView, item: SlashItem, st: SlashState) {
    const tr = view.state.tr.delete(st.from, view.state.selection.from).setMeta(key, 'close')
    view.dispatch(tr)
    item.apply(view, view.state.schema)
    view.focus()
  }
}
