import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { iconButton, menuItem, menuSeparator, segmented } from '@hatch/ui-dom'
import { IconButton, Segmented } from './components/ui.tsx'
import { Icon } from './components/Icon.tsx'

/**
 * One set of controls. docs/design-rules.md forbids one-off buttons, tabs, fields
 * and menus, and this is what holds the line:
 *
 * 1. The builders in @hatch/ui-dom make the same markup as the React
 *    components, so one set of CSS draws both.
 * 2. No source file makes a control any other way. A <button>, <input>,
 *    <select> or <textarea> must carry a shared class, come from a shared
 *    builder or component, or be on one of the short lists below with a reason.
 *
 * When this fails on your change: use `Button`, `Segmented`, `Switch` and the
 * rest from components/ui.tsx in React, or `button`, `iconButton`,
 * `segmented`, `row` and the rest from @hatch/ui-dom anywhere else. If the
 * shared control can't do what you need, give it a variant or a flag.
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

// -- 1. Same markup from both ----------------------------------------------------------

/** Just enough DOM for the builders to run in Node and print what they made */
class FakeEl {
  attrs = new Map<string, string>()
  children: (FakeEl | string)[] = []
  raw = ''
  style = { setProperty: (k: string, v: string) => this.attrs.set('style', `${k}:${v}`) }
  constructor(readonly tag: string) {}
  set className(v: string) {
    this.attrs.set('class', v)
  }
  set type(v: string) {
    this.attrs.set('type', v)
  }
  set title(v: string) {
    this.attrs.set('title', v)
  }
  set tabIndex(v: number) {
    this.attrs.set('tabindex', String(v))
  }
  set disabled(v: boolean) {
    if (v) this.attrs.set('disabled', '')
  }
  set innerHTML(v: string) {
    this.raw = v
  }
  get content() {
    const raw = new FakeEl('#raw')
    raw.raw = this.raw
    return { firstChild: raw }
  }
  setAttribute(k: string, v: string) {
    this.attrs.set(k, v)
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null
  }
  removeAttribute(k: string) {
    this.attrs.delete(k)
  }
  append(...kids: (FakeEl | string)[]) {
    this.children.push(...kids)
  }
  querySelector() {
    return null
  }
  addEventListener() {}
  focus() {}
  get html(): string {
    if (this.tag === '#raw') return this.raw
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
    const attrs = [...this.attrs].map(([k, v]) => (v === '' && k === 'disabled' ? ` ${k}=""` : ` ${k}="${esc(v)}"`)).join('')
    return `<${this.tag}${attrs}>${this.children.map((c) => (typeof c === 'string' ? esc(c) : c.html)).join('')}</${this.tag}>`
  }
}

/** Attribute order is not markup: compare with each tag's attributes sorted */
const normal = (html: string) => html.replace(/<([a-z]+)((?:\s+[\w:-]+="[^"]*")*)\s*\/?>/g, (_, tag: string, attrs: string) => `<${tag} ${(attrs.match(/[\w:-]+="[^"]*"/g) ?? []).sort().join(' ')}>`)
const dom = (el: unknown) => normal((el as FakeEl).html)
const react = (el: Parameters<typeof renderToStaticMarkup>[0]) => normal(renderToStaticMarkup(el))

describe('controls built without React match the React components', () => {
  const g = globalThis as { document?: unknown }
  const before = g.document
  beforeAll(() => {
    g.document = { createElement: (tag: string) => new FakeEl(tag) }
  })
  afterAll(() => {
    g.document = before
  })

  it('icon button: the markup the app writes for .h-icon-btn', () => {
    const jsx = (cls: string, size: number, extra: Record<string, string> = {}) =>
      react(createElement('button', { type: 'button', className: cls, 'aria-label': 'Zoom in', ...extra }, createElement(Icon, { name: 'plus', size })))
    expect(dom(iconButton({ label: 'Zoom in', icon: 'plus' }))).toBe(jsx('h-icon-btn', 16))
    expect(dom(iconButton({ label: 'Zoom in', icon: 'plus', size: 'sm' }))).toBe(jsx('h-icon-btn sm', 14))
    expect(dom(iconButton({ label: 'Zoom in', icon: 'plus', size: 'sm', pressed: true }))).toBe(jsx('h-icon-btn sm', 14, { 'aria-pressed': 'true' }))
    expect(dom(iconButton({ label: 'Zoom in', icon: 'plus', popup: 'menu' }))).toBe(jsx('h-icon-btn', 16, { 'aria-haspopup': 'menu', 'aria-expanded': 'false' }))

    // Hatch's tooltip: a shorter text than the name, and a shortcut
    expect(dom(iconButton({ label: 'Delete thread on Intro', title: 'Delete thread', icon: 'plus' }))).toBe(
      normal(react(createElement(IconButton, { label: 'Delete thread on Intro', tooltip: 'Delete thread', icon: 'plus' }))),
    )
    expect(dom(iconButton({ label: 'Back', icon: 'back', hotkey: 'Mod-Alt-ArrowLeft' }))).toBe(react(createElement(IconButton, { label: 'Back', icon: 'back', hotkey: 'Mod-Alt-ArrowLeft' })))
    expect(dom(iconButton({ label: 'Zoom in', icon: 'plus', size: 'sm', variant: 'raised' }))).toBe(react(createElement(IconButton, { label: 'Zoom in', icon: 'plus', size: 'sm', variant: 'raised' })))
  })

  it('segmented: a radio group with one Tab stop', () => {
    const options = [
      { value: 'local', label: 'This note' },
      { value: 'all', label: 'Whole vault' },
    ]
    expect(dom(segmented({ label: 'Show', options, value: 'all', onChange() {} }).el)).toBe(react(createElement(Segmented, { label: 'Show', options, value: 'all', onChange() {} })))
  })

  it('menu rows: the same as the Menu component draws', () => {
    const jsx = (icon: string | null, danger: boolean) =>
      react(
        createElement(
          'div',
          { role: 'menuitem', tabIndex: -1, className: `h-menu-item ${danger ? 'danger' : ''}` },
          icon ? createElement(Icon, { name: icon, size: 15 }) : createElement('span', { className: 'h-menu-pad' }),
          createElement('span', { className: 'h-menu-label' }, 'Delete row'),
        ),
      )
    expect(dom(menuItem({ label: 'Delete row', onSelect() {} }))).toBe(jsx(null, false))
    expect(dom(menuItem({ label: 'Delete row', icon: 'trash', danger: true, onSelect() {} }))).toBe(jsx('trash', true))
    expect(dom(menuSeparator())).toBe(react(createElement('div', { role: 'separator', className: 'h-menu-sep' })))
  })
})

// -- 2. No control made any other way ---------------------------------------------------

/** Classes that are the shared controls. An element with one of these is fine wherever it is */
const SHARED = new Set([
  'h-btn',
  'h-icon-btn',
  'h-ghost-btn',
  'h-linkbtn',
  'h-row',
  'h-swatch',
  'h-switch',
  'h-input',
  'h-checkbox',
  'h-radio-input',
  'h-range',
  // Tabs: the three tab strips share the control focus ring (01-buttons.css)
  'h-base-tab',
  'h-settings-tab',
  'h-rightpanel-tab',
  'h-toast-action',
])

/** Fields that are not drawn as controls at all */
const PLAIN_INPUT_TYPES = new Set(['hidden', 'file'])

/** The shared controls themselves */
const SOURCES = new Set(['packages/ui-dom/src/index.ts', 'packages/app/src/components/ui.tsx', 'packages/app/src/components/Select.tsx'])

/**
 * Files that write HTML for somewhere the app's CSS never loads. They can't
 * import app code, and they have their own single set of control styles.
 */
const OTHER_SURFACES: [RegExp, string][] = [
  [/^packages\/publish\/src\//, 'Published sites: one button rule in templates.ts (.btn and the form buttons), fields from the site CSS'],
  [/^packages\/text\/src\/html\.ts$/, 'Note HTML for sites and email: the fold button is styled by the hb-* set in blocks/css.ts'],
  [/^apps\/server\/src\//, 'Pages the server sends (sign in to a site, unsubscribe): drawn by the published site CSS'],
  [/^packages\/blocks\/src\//, 'Components in notes and on sites: their controls are the hb-* set in blocks/css.ts, one definition for both'],
  [/^packages\/app\/src\/export\/pdf\.ts$/, 'Reads component HTML with a pattern. Makes no controls'],
  [/^packages\/theme\/src\/controls\.ts$/, 'The doc comment for the shared checkbox'],
  [/^packages\/mcp\/src\//, 'No interface'],
  [/^apps\/(registry|shadcn-demo)\/src\//, "shadcn components: copied into other apps, so they use that app's shadcn tokens and Tailwind classes, not Hatch's controls"],
]

/**
 * Pressable things that are content or a row, not a control: a card, a title,
 * a table cell. They take the plain focus outline. New rows built by hand use
 * `row()` / `.h-row`. Key: `file | tag | classes`.
 */
const ROWS_AND_CONTENT: Record<string, string> = {
  'apps/editor-docs/src/toolbar.ts | createElement | button':
    "The editor docs' example of a toolbar of your own: the shared .h-btn from the editor's style.css, made by hand so readers can copy it (@hatch/ui-dom isn't published)",
  'packages/app/src/attention/AttentionView.tsx | button | h-attn-dot': 'A note on the attention map, a dot sized by the work on it, like a point on a chart',
  'packages/app/src/components/Sessions.tsx | button | h-board-card h-sessions-card': 'A session on the board, a card like the folder board’s',
  'packages/app/src/components/Sessions.tsx | button | h-sessions-row': 'A session in the list, a two-line row',
  'packages/app/src/components/SessionsCorrections.tsx | button | h-correction-quote': 'A quote of what was said, a row that opens its session',
  'packages/app/src/components/SessionsNotes.tsx | button | h-correction-quote': 'A note to keep, quoted, a row that opens the session it came from',
  'packages/app/src/components/VaultButton.tsx | button | h-vault no-drag': 'The vault name at the top of the sidebar, a row',
  'packages/app/src/components/SidebarButtons.tsx | button | h-search-btn': 'The search row in the sidebar, laid out like a tree row',
  'packages/app/src/components/NoteView.tsx | textarea | h-inline-title': 'The note title, drawn as its first heading, not a form field',
  'packages/app/src/components/DatePicker.tsx | button | h-datepicker-day': 'A day in the date picker, a cell of the month grid',
  'apps/team/src/ui/Sidebar.tsx | button | h-vault': "Team: the workspace name at the top of the sidebar, the notes app's vault row",
  'apps/team/src/ui/Sidebar.tsx | button | h-search-btn': "Team: the search row in the sidebar, the notes app's own",
  'apps/team/src/ui/Sidebar.tsx | button | h-side-head': "Team: a sidebar section heading that folds it, the notes app's own",
  'packages/app/src/components/TitleField.tsx | textarea | t-title h-inline-title': "Team and Wiki: a page's title, drawn as its heading, not a form field",
  'apps/wiki/src/ui/Sidebar.tsx | button | h-vault': "Wiki: the wiki's name at the top of the sidebar, the notes app's vault row",
  'apps/wiki/src/ui/Sidebar.tsx | button | h-side-head': "Wiki: a sidebar section heading that folds it, the notes app's own",
  'apps/wiki/src/ui/Sidebar.tsx | button | w-fold': "Wiki: the chevron that folds a row of the page tree, like the notes app's file tree",
  'apps/wiki/src/ui/PageView.tsx | button | w-page-icon': "Wiki: a page's emoji above its title; pressing it changes it",
  'apps/wiki/src/ui/PlacePicker.tsx | button | h-tree-row w-place': "Wiki: a row of the tree in the Move dialog, drawn as the sidebar's tree rows",
  'packages/app/src/components/Sidebar.tsx | button | h-side-head': 'A sidebar list heading that folds the list, like a tree folder',
  'packages/app/src/components/Sidebar.tsx | button | h-side-item': 'A favorite or recent note in the sidebar, laid out like a tree row',
  'packages/app/src/components/CommandPalette.tsx | input | (no class)': 'The search line of a palette: one style (.h-palette-input) for all three pickers',
  'packages/app/src/components/MovePicker.tsx | input | (no class)': 'The search line of a palette (.h-palette-input)',
  'packages/app/src/components/TemplatePicker.tsx | input | (no class)': 'The search line of a palette (.h-palette-input)',
  'packages/app/src/components/Sidebar.tsx | input | h-rename': 'Renaming in place: the field takes the shape of the tree row it replaces',
  'packages/app/src/components/NoteView.tsx | button | h-backlink': 'A linked note in the list under a note',
  'packages/app/src/components/Properties.tsx | button | h-tag-chip': 'A tag on a note: content you can press',
  'packages/app/src/components/NoteView.tsx | button | h-page-icon': "The note's own icon (an emoji the person picked)",
  'packages/app/src/embeds.tsx | button | h-note-embed-title': 'The title of an embedded note: a heading you can press',
  'packages/app/src/components/CommentThreads.tsx | button | h-comment-quote': 'The quoted text of a comment: content you can press',
  'packages/app/src/tagsPanel.tsx | button | h-tag-row': 'A tag in the tags panel, a row',
  'packages/app/src/historyView.tsx | button | h-history-item': 'A version in the history list, a row',
  'apps/wiki/src/ui/History.tsx | button | h-history-item': 'A version in the Wiki page history, a row (the notes app draws the same)',
  'apps/team/src/ui/History.tsx | button | h-history-item': "Opens a version's diff in the History panel, as the Wiki's does",
  'packages/app/src/components/SlideThumbs.tsx | button | h-slide-thumb': 'A slide thumbnail: the press target laid over a small picture of the slide',
  'packages/app/src/gitBackupView.tsx | button | h-history-item': 'A backup in the history list, a row',
  'packages/app/src/components/Sites.tsx | button | h-sites-row': 'A site in the list, a row',
  'packages/app/src/components/Sites.tsx | button | h-sites-row h-sites-extra': 'A site in the list, a row',
  'packages/app/src/components/TemplateGallery.tsx | button | h-gallery-card': 'A template card',
  'packages/app/src/components/PublishStart.tsx | button | h-gallery-card': 'A starter site card, the same card as a template',
  'packages/app/src/components/Welcome.tsx | button | h-gallery-card': 'A way to start a new vault, the same card as a starter site',
  'packages/app/src/components/SiteLook.tsx | button | h-gallery-card': 'A site template card, the same card as a starter site',
  'packages/app/src/components/SiteBlocks.tsx | button | h-gallery-card h-publish-block-choice': 'A version of a site block, the same card as a site template',
  'packages/app/src/components/settings/Appearance.tsx | button | h-theme-card': 'A theme card (a radio in a group)',
  'packages/app/src/components/settings/Sync.tsx | button | h-sync-choice': 'A card for one way to sync',
  'packages/app/src/components/CoverPicker.tsx | button | h-cover-swatch': 'A cover picture to pick: a thumbnail, not a color swatch',
  'packages/app/src/components/bases/Results.tsx | button | h-base-card-title': 'The title of a card in a collection',
  'packages/app/src/components/bases/Board.tsx | button | h-base-card-title': 'The title of a card on a collection board',
  'packages/app/src/components/bases/Calendar.tsx | button | h-base-cal-note': 'A note on a calendar day: a chip you can press or drag',
  'packages/app/src/components/bases/Results.tsx | button | h-base-name': "A row's name in a collection table: a cell you can press",
  'packages/app/src/components/bases/cells.tsx | button | h-base-link': 'A linked note inside a cell',
  'packages/app/src/components/Properties.tsx | button | h-prop-link': 'A property that links to a note, drawn as the link',
  'packages/app/src/components/bases/Results.tsx | button | h-base-th': 'A column heading: a table cell that sorts',
  'packages/app/src/components/CsvGridHead.tsx | button | h-base-th': 'A column heading: a cell that selects its column',
  'packages/app/src/components/CsvGrid.tsx | input | h-csv-edit': 'The editor laid over a grid cell while it is edited, the size of the cell',
  'packages/app/src/components/bases/Results.tsx | button | h-base-sum': 'A summary cell under a column',
  'packages/app/src/components/bases/cells.tsx | button | h-base-newrow': 'The "new row" row at the foot of a table',
  'packages/app/src/components/bases/Toolbar.tsx | button | h-base-choice': 'An option in a picker list, a row',
  'packages/app/src/components/bases/Results.tsx | input | h-base-cell-input': 'Editing a cell in place: the field takes the shape of the cell',
  'packages/app/src/components/canvas/nodes.tsx | textarea | h-canvas-textarea': 'Editing a card in place: the field is the card',
  'packages/app/src/components/canvas/nodes.tsx | input | h-canvas-group-input': "Renaming a group in place, in the group's label",
  'packages/editor/src/media.ts | createElement | button': 'The cover of a web embed ("load this video"): a card over content, styled with the hb-web component',
  'packages/editor/src/highlight.ts | createElement | textarea': 'Never shown: the fallback way to copy text',
  'packages/editor/src/editor.ts | createElement | input': 'Never shown: opens the file picker for pictures (choosePictures)',
  'apps/wiki/src/ui/actions.ts | createElement | input': 'Never shown: opens the file picker for an import (pickFiles)',
}

/**
 * One-off controls from before this test. Each should move to a shared control
 * (or a variant of one). The list only shrinks: an entry nothing uses fails
 * the test, and nothing new may be added. Key: `file | tag | classes`.
 */
const TO_CONVERT: Record<string, string> = {}

/** Roles that make a control. Only the shared controls and these files may set them */
const ROLE = /role(?:="|='|=\{'|=\{"|', '|: ')(tab|radio|radiogroup|switch|menuitem|checkbox)\b/g
const ROLE_FILES: Record<string, string> = {
  'apps/wiki/src/ui/PlacePicker.tsx': 'Where a page goes: the page tree as one radio group, with arrow keys (no shared tree picker yet)',
  'packages/app/src/components/Chrome.tsx': 'The right panel tabs (.h-rightpanel-tab, a shared tab class)',
  'packages/app/src/components/Settings.tsx': 'Settings tabs (.h-settings-tab)',
  'packages/app/src/components/settings/Appearance.tsx': 'The theme cards, a radio group of cards',
  'packages/app/src/components/BasesView.tsx': 'View tabs on an embedded collection (.h-base-tab, a shared tab class)',
  'packages/app/src/components/bases/Toolbar.tsx': 'View tabs (.h-base-tab, a shared tab class)',
  'packages/app/src/components/Kit.tsx': 'The review page shows the tab strips and a menu laid open',
  'packages/app/src/components/SidebarCard.tsx': "A guide step's tick: the shared .h-checkbox, hidden from screen readers (the row's name says done)",
  'packages/app/src/sheets/painter.ts': 'A TRUE or FALSE cell in a CSV grid: the shared .h-checkbox with role=checkbox, drawn outside React',
  'packages/editor/src/core.ts': "A task's checkbox in a note: .h-checkbox with role=checkbox, the shared tick box",
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (/\.(tsx?|html)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path)
  }
  return out
}

function walkCss(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walkCss(join(dir, name)) : name.endsWith('.css') ? [join(dir, name)] : []))
}

function sourceFiles(): string[] {
  const files: string[] = []
  for (const group of ['packages', 'apps']) {
    for (const pkg of readdirSync(join(root, group))) {
      const src = join(root, group, pkg, 'src')
      try {
        if (statSync(src).isDirectory()) walk(src, files)
      } catch {
        // No src folder
      }
    }
  }
  return files.map((f) => relative(root, f).replace(/\\/g, '/')).sort()
}

interface Found {
  file: string
  line: number
  key: string
  ok: boolean
}

/** Every control a file makes by hand, and whether a shared class covers it */
function controlsIn(file: string, text: string): Found[] {
  const found: Found[] = []
  const lineOf = (i: number) => text.slice(0, i).split('\n').length
  // JSX, and HTML written in strings
  for (const m of text.matchAll(/<(button|input|select|textarea)\b/g)) {
    let i = m.index + m[0].length
    let depth = 0
    for (; i < text.length; i++) {
      const c = text[i]
      if (c === '{') depth++
      else if (c === '}') depth--
      else if (c === '>' && depth <= 0 && text[i - 1] !== '=') break
    }
    const tag = text.slice(m.index, i + 1)
    const cls = /class(?:Name)?=(?:"([^"]*)"|\{`([^`]*)`\}|\{([^}]*)\}|'([^']*)')/.exec(tag)
    const classes = (cls?.[1] ?? cls?.[2] ?? cls?.[3] ?? cls?.[4] ?? '').trim()
    const type = /type="(\w+)"/.exec(tag)?.[1] ?? ''
    // In a template string the shared class may sit beside a ${...}: look at whole words
    const ok = (classes.match(/[\w-]+/g) ?? []).some((c) => SHARED.has(c)) || (m[1] === 'input' && PLAIN_INPUT_TYPES.has(type))
    found.push({ file, line: lineOf(m.index), key: `${file} | ${m[1]} | ${classes.replace(/\s*\$\{[^}]*\}\s*/g, ' ').trim() || '(no class)'}`, ok })
  }
  // DOM made by hand: document.createElement('button'), el('button', ...)
  for (const m of text.matchAll(/\b(?:createElement|el|h)\(\s*['"](button|input|select|textarea)['"]/g)) {
    found.push({ file, line: lineOf(m.index), key: `${file} | createElement | ${m[1]}`, ok: false })
  }
  return found
}

describe('no one-off controls', () => {
  const files = sourceFiles().filter((f) => !SOURCES.has(f) && !OTHER_SURFACES.some(([re]) => re.test(f)))
  const texts = new Map(files.map((f) => [f, readFileSync(join(root, f), 'utf8')]))
  const all = files.flatMap((f) => controlsIn(f, texts.get(f)!))

  it('finds the source it is meant to read', () => {
    expect(files.length).toBeGreaterThan(80)
    expect(all.length).toBeGreaterThan(150)
  })

  it('every button, field and select is a shared control, or listed with a reason', () => {
    const bad = all.filter((c) => !c.ok && !(c.key in ROWS_AND_CONTENT) && !(c.key in TO_CONVERT)).map((c) => `${c.file}:${c.line}  ${c.key.split(' | ').slice(1).join(' | ')}`)
    expect(bad, 'hand-made controls. Use components/ui.tsx or @hatch/ui-dom, or add a variant there').toEqual([])
  })

  it('the lists hold nothing that is gone (so they only shrink)', () => {
    const used = new Set(all.filter((c) => !c.ok).map((c) => c.key))
    const stale = [...Object.keys(ROWS_AND_CONTENT), ...Object.keys(TO_CONVERT)].filter((k) => !used.has(k))
    expect(stale, 'remove these entries: nothing matches them any more').toEqual([])
  })

  it('tabs, radios, switches and menu rows come from the shared controls', () => {
    const bad: string[] = []
    for (const f of files) {
      if (f in ROLE_FILES) continue
      for (const m of texts.get(f)!.matchAll(ROLE)) bad.push(`${f}:${texts.get(f)!.slice(0, m.index).split('\n').length}  role ${m[1]}`)
    }
    expect(bad, 'use Segmented, Switch, Menu (React) or segmented, menuItem (@hatch/ui-dom)').toEqual([])
    const stale = Object.keys(ROLE_FILES).filter((f) => ![...(texts.get(f) ?? '').matchAll(ROLE)].length)
    expect(stale, 'remove these files from ROLE_FILES: they set no such role any more').toEqual([])
  })

  it("nothing in the app uses the browser's tooltip", () => {
    // The browser's title tooltip shows late, far away and in the system font,
    // and beside Hatch's own when both are set. An iframe's title is its name, not a tooltip
    const bad: string[] = []
    for (const f of files) {
      if (!f.endsWith('.tsx')) continue
      const text = texts.get(f)!
      for (const m of text.matchAll(/<([a-z][a-z0-9]*|Button|IconButton)\b/g)) {
        if (m[1] === 'iframe') continue
        let i = m.index + m[0].length
        let depth = 0
        for (; i < text.length; i++) {
          const c = text[i]
          if (c === '{') depth++
          else if (c === '}') depth--
          else if (c === '>' && depth <= 0 && text[i - 1] !== '=') break
        }
        if (/\stitle=/.test(text.slice(m.index, i))) bad.push(`${f}:${text.slice(0, m.index).split('\n').length}`)
      }
    }
    expect(bad, 'use data-tip (or the tooltip prop of Button and IconButton) instead of title').toEqual([])
  })

  it('demo pages style no control of their own', () => {
    // The editor docs' demos load the editor's style.css, which has the shared buttons and
    // fields. A rule of their own for a control is how the Post button went unreadable in dark
    const bad: string[] = []
    for (const dir of ['apps/editor-docs/src/pages']) {
      for (const f of walkCss(join(root, dir))) {
        const css = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
        for (const m of css.matchAll(/([^{}]+)\{/g)) {
          if (/(^|[\s,>+~(])(button|input|select|textarea)\b|\.h-(btn|icon-btn|input|ghost-btn)\b|\.primary\b/.test(m[1]!)) bad.push(`${relative(root, f)}: ${m[1]!.trim()}`)
        }
      }
    }
    expect(bad, 'use the shared classes (.h-btn, .h-input...) and leave their look to them').toEqual([])
  })

  it('built-in plugins and the editor make no controls by hand at all', () => {
    const strict = all.filter((c) => /^packages\/(plugins|editor|plugin-api)\//.test(c.file) && !c.ok && !(c.key in ROWS_AND_CONTENT))
    expect(strict.map((c) => `${c.file}:${c.line}  ${c.key}`)).toEqual([])
  })
})
