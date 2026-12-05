import { definePlugin, localVault } from '@hatch/plugin-api'
import { fillTemplate, formatDate } from '@hatch/vault'

export { fillTemplate, formatDate }
import { Blocks, countWords, followHeadings, headingsOf, jumpToHeading, RichRender, type HeadingTracker } from '@hatch/editor'
import { input as textField, row } from '@hatch/ui-dom'

type Props = { className?: string; textContent?: string; id?: string; htmlFor?: string; value?: string }
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props)
  e.append(...kids)
  return e
}

// -- Outline -------------------------------------------------------------------

export const outlinePlugin = definePlugin({
  id: 'outline',
  icon: 'list',
  name: 'Outline',
  description: 'A table of contents for the open note. Click a heading to jump to it.',
  permissions: ['ui', 'editor'],
  activate(ctx) {
    ctx.ui.addPanel({
      id: 'outline',
      title: 'Outline',
      icon: 'list',
      // The app's "Toggle outline" command
      hotkey: 'Mod-Shift-o',
      render(root) {
        let tracker: HeadingTracker | null = null
        // What is on screen now, so typing that leaves the headings alone changes nothing there
        let shown = ''
        let shownDoms: (Node | null)[] = []
        let items: HTMLButtonElement[] = []
        const at: number[] = []
        // Only touch what changes, so nothing repaints while it holds still
        const mark = (current: number) => {
          for (const [i, b] of items.entries()) {
            if (i === current && b.getAttribute('aria-current') !== 'true') b.setAttribute('aria-current', 'true')
            else if (i !== current && b.hasAttribute('aria-current')) b.removeAttribute('aria-current')
          }
        }
        const draw = () => {
          const editor = ctx.editor.active()
          const headings = editor ? headingsOf(editor.view.state.doc) : []
          const sig = JSON.stringify(headings.map((h) => [h.level, h.text]))
          const doms = editor ? headings.map((h) => editor.view.nodeDOM(h.pos)) : []
          at.length = 0
          headings.forEach((h, i) => (at[i] = h.pos))
          if (sig === shown && doms.every((d, i) => d === shownDoms[i])) {
            // Same headings in the same places on the page: only where they start in the text moved
            tracker?.update()
            return
          }
          // Keep the one marked before, so a redraw doesn't jump to the top before the first check
          const before = tracker?.current() ?? 0
          tracker?.dispose()
          tracker = null
          shown = sig
          shownDoms = doms
          if (!editor || !headings.length) {
            items = []
            root.replaceChildren(el('p', { className: 'h-panel-empty', textContent: 'No headings in this note' }))
            return
          }
          const view = editor.view
          const min = Math.min(...headings.map((h) => h.level))
          const list = el('ul', { className: 'h-outline' })
          items = headings.map((h, i) => {
            const btn = row({ className: 'h-outline-item', children: [el('span', { textContent: h.text || 'Untitled heading' })] })
            btn.style.paddingLeft = `${8 + (h.level - min) * 12}px`
            btn.addEventListener('click', () => {
              jumpToHeading(view, at[i] ?? h.pos)
              // A heading near the end can't scroll to the top: it stays marked until you scroll
              tracker?.pin(i)
              // The address follows, so a copied link lands on this heading
              ctx.workspace.setHeading(h.id)
            })
            list.append(el('li', {}, btn))
            return btn
          })
          root.replaceChildren(list)
          mark(Math.min(before, headings.length - 1))
          // "You are here", with the same rules as the marks at the page edge and docs sites
          tracker = followHeadings(view, () => at, mark)
        }
        let frame = 0
        const schedule = () => {
          cancelAnimationFrame(frame)
          frame = requestAnimationFrame(draw)
        }
        draw()
        // Headings only change on edits that touch them; redraw at most once a frame
        const a = ctx.editor.onChange(schedule)
        let later: ReturnType<typeof setTimeout> | undefined
        const b = ctx.workspace.onActiveNoteChange(() => {
          // Another note: start over, even when its headings look the same
          shown = ''
          clearTimeout(later)
          later = setTimeout(draw, 50)
        })
        return () => {
          cancelAnimationFrame(frame)
          clearTimeout(later)
          tracker?.dispose()
          a.dispose()
          b.dispose()
        }
      },
    })
  },
})

// -- Word count ------------------------------------------------------------------

export const wordCountPlugin = definePlugin({
  id: 'word-count',
  icon: 'type',
  name: 'Word count',
  description: 'Words and reading time in the status bar.',
  permissions: ['ui', 'editor'],
  activate(ctx) {
    ctx.ui.addStatusItem({
      id: 'words',
      priority: 10,
      text() {
        const doc = ctx.editor.active()?.view.state.doc
        const words = doc ? countWords(doc) : 0
        const mins = Math.max(1, Math.round(words / 230))
        const count = `${words.toLocaleString()} ${words === 1 ? 'word' : 'words'}`
        return words ? `${count} · ${mins} min read` : count
      },
    })
  },
})

// -- Daily notes ------------------------------------------------------------------

export const dailyNotesPlugin = definePlugin({
  id: 'daily-notes',
  icon: 'calendar',
  name: 'Daily notes',
  description: "Open today's note with one shortcut. Works with Obsidian's Journal folders.",
  permissions: ['ui', 'vault:write'],
  activate(ctx) {
    const open = async (offset: number) => {
      const folder = ctx.settings.get('folder', 'Journal')
      const format = ctx.settings.get('format', 'YYYY-MM-DD')
      const d = new Date()
      d.setDate(d.getDate() + offset)
      const name = formatDate(d, format)
      const want = `${folder ? folder + '/' : ''}${name}.md`
      // An Obsidian "journal/" folder counts as "Journal/"
      let path = localVault(ctx.vault).findPath(want)
      if (!path) {
        const heading = formatDate(d, ctx.settings.get('heading', 'dddd, MMM D'))
        const dir = want.includes('/') ? want.slice(0, want.lastIndexOf('/')) : ''
        path = await ctx.vaultWrite.create(dir, name, `# ${heading}\n\n`)
      }
      ctx.workspace.openNote(path)
    }
    ctx.ui.addCommand({ id: 'today', title: "Open today's note", icon: 'calendar', hotkey: 'Mod-Shift-d', run: () => open(0) })
    ctx.ui.addCommand({ id: 'yesterday', title: "Open yesterday's note", icon: 'calendar', run: () => open(-1) })
    ctx.ui.addCommand({ id: 'tomorrow', title: "Open tomorrow's note", icon: 'calendar', run: () => open(1) })
    ctx.ui.addSettingsTab({
      id: 'daily-notes',
      title: 'Daily notes',
      render(root) {
        const field = (label: string, key: string, fallback: string, help: string) => {
          const id = `daily-${key}`
          const input = textField({ id, value: ctx.settings.get(key, fallback) })
          input.addEventListener('change', () => ctx.settings.set(key, input.value.trim()))
          return el('div', { className: 'h-field' }, el('label', { htmlFor: id, textContent: label }), input, el('p', { className: 'h-help', textContent: help }))
        }
        root.replaceChildren(
          field('Folder', 'folder', 'Journal', 'Where new daily notes go.'),
          field('File name', 'format', 'YYYY-MM-DD', 'Tokens: YYYY MM DD MMM MMMM ddd dddd.'),
          field('Heading', 'heading', 'dddd, MMM D', 'The first line of a new daily note.'),
        )
      },
    })
  },
})

// -- Tags ---------------------------------------------------------------------------

export const tagsPlugin = definePlugin({
  id: 'tags',
  icon: 'hash',
  name: 'Tags',
  description: 'Every tag in the vault, with counts. Click one to search.',
  permissions: ['ui', 'vault:read'],
  activate(ctx) {
    ctx.ui.addPanel({
      id: 'tags',
      title: 'Tags',
      icon: 'hash',
      render(root) {
        const draw = () => {
          const tags = [...localVault(ctx.vault).tags()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
          if (!tags.length) return root.replaceChildren(el('p', { className: 'h-panel-empty', textContent: 'No tags yet' }))
          const list = el('div', { className: 'h-tag-cloud' })
          for (const [tag, n] of tags) {
            const b = row({ className: 'h-tag-row', children: [el('span', { className: 'h-tag-name', textContent: `#${tag}` }), el('span', { className: 'h-tag-count', textContent: String(n) })] })
            b.setAttribute('aria-label', `${tag}, ${n} ${n === 1 ? 'note' : 'notes'}`)
            // A host that colors tags does it through this attribute
            b.dataset.tag = tag.toLowerCase()
            b.addEventListener('click', () => ctx.workspace.search(`#${tag}`))
            list.append(b)
          }
          root.replaceChildren(list)
        }
        draw()
        const sub = ctx.vault.on(() => draw())
        return () => sub.dispose()
      },
    })
  },
})

// -- Backlinks panel ------------------------------------------------------------------

export const backlinksPlugin = definePlugin({
  id: 'backlinks',
  icon: 'link',
  name: 'Backlinks',
  description: 'Notes that link to the one you are reading.',
  permissions: ['ui', 'vault:read'],
  activate(ctx) {
    ctx.ui.addPanel({
      id: 'backlinks',
      title: 'Backlinks',
      icon: 'link',
      render(root) {
        const draw = () => {
          const path = ctx.workspace.activeNote()
          const links = path ? localVault(ctx.vault).backlinks(path) : []
          if (!links.length) return root.replaceChildren(el('p', { className: 'h-panel-empty', textContent: 'Nothing links here yet' }))
          root.replaceChildren(
            ...links.map(({ note }) => {
              const b = row({ className: 'h-panel-link', children: [el('span', { textContent: note.title }), el('small', { textContent: note.folder || 'Vault' })] })
              b.addEventListener('click', () => ctx.workspace.openNote(note.path))
              return b
            }),
          )
        }
        draw()
        const a = ctx.workspace.onActiveNoteChange(draw)
        const b = ctx.vault.on(draw)
        return () => {
          a.dispose()
          b.dispose()
        }
      },
    })
  },
})

// -- Command: copy as Markdown, reveal file, random note ----------------------------------

export const utilitiesPlugin = definePlugin({
  id: 'utilities',
  icon: 'command',
  name: 'Utilities',
  description: 'Small helpers: random note, copy note as Markdown.',
  permissions: ['ui', 'vault:read', 'editor'],
  activate(ctx) {
    ctx.ui.addCommand({
      id: 'random',
      title: 'Open a random note',
      icon: 'shuffle',
      run() {
        const notes = ctx.vault.notes()
        if (notes.length) ctx.workspace.openNote(notes[Math.floor(Math.random() * notes.length)]!.path)
      },
    })
    ctx.ui.addCommand({
      id: 'copy-markdown',
      title: 'Copy note as Markdown',
      icon: 'copy',
      when: () => !!ctx.editor.active(),
      async run() {
        const md = ctx.editor.active()?.getMarkdown()
        if (md === undefined) return
        await navigator.clipboard.writeText(md)
        ctx.workspace.notify('Copied as Markdown')
      },
    })
  },
})

// -- Math and diagrams ---------------------------------------------------------------------

export const mathDiagramsPlugin = definePlugin({
  id: 'math-diagrams',
  icon: 'graph',
  name: 'Math and diagrams',
  description: 'Shows $math$ with KaTeX and ```mermaid blocks as diagrams. Click one to edit its source.',
  permissions: ['editor'],
  activate(ctx) {
    ctx.editor.registerExtension(RichRender)
  },
})

// -- Components ------------------------------------------------------------------------

export const componentsPlugin = definePlugin({
  id: 'components',
  icon: 'table',
  name: 'Components',
  description: 'Charts, progress bars, tabs, buttons, forms and a table of contents, written as ```blocks. Suggestions pop up as you type, and problems are marked on their line.',
  permissions: ['editor'],
  activate(ctx) {
    ctx.editor.registerExtension(Blocks)
  },
})
