import { useListbox } from '../listbox.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { appCommands } from '../commands.ts'
import { withHotkeys } from '../hotkeys.ts'
import { useAppState, useExternal, useStore } from '../store.ts'
import { hasFilters, rankingText } from '@hatch/search'
import { Icon } from './Icon.tsx'
import { QueryMarks } from './QueryMarks.tsx'
import { Button, Keys } from './ui.tsx'

interface Item {
  id: string
  icon: string
  title: string
  hint?: string
  hotkey?: string
  run: () => void
}

/** Combobox + listbox in a modal dialog. Focus never leaves the input. */
export function CommandPalette() {
  const store = useStore()
  const open = useAppState((s) => s.paletteOpen)
  const initial = useAppState((s) => s.paletteQuery)
  const vault = useAppState((s) => s.vault)
  // Notes changing in the background update the results while the box is open
  const indexVersion = useAppState((s) => s.indexVersion)
  const [query, setQuery] = useState('')
  const [announce, setAnnounce] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const pluginCommands = useExternal(store.plugins.commands, store.plugins.commands.all)
  const isMac = store.platform.os === 'mac' || store.platform.os === 'ios'

  // Layout effect, and focus at once: keys typed right after the shortcut must land in the box
  useLayoutEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) {
      setQuery(initial)
      d.showModal()
      const el = input.current
      if (el) {
        el.value = initial
        el.focus()
        el.select()
      }
    } else if (!open && d.open) d.close()
  }, [open, initial])

  const hotkeys = useAppState((s) => s.prefs.hotkeys)
  const commands: Item[] = useMemo(() => {
    const app = appCommands(store)
      .filter((c) => !c.when || c.when())
      .map((c): Item => ({
        id: c.id,
        icon: c.icon,
        title: c.title,
        run: c.run,
        ...(c.hotkey ? { hotkey: c.hotkey } : {}),
      }))
    const fromPlugins = pluginCommands
      .filter((c) => !c.when || c.when())
      .map((c): Item => ({
        id: `${c.pluginId}:${c.id}`,
        icon: c.icon ?? 'command',
        title: c.title,
        ...(c.hotkey ? { hotkey: c.hotkey } : {}),
        run: () => void c.run(),
      }))
    return withHotkeys([...app, ...fromPlugins], hotkeys)
  }, [store, pluginCommands, isMac, open, hotkeys])

  const commandMode = query.startsWith('>')
  // Filters in the query (tag:work, path:Projects, status:done) get colored in the box
  const parts = useMemo(() => (vault && open && !commandMode ? vault.parseQuery(query, true) : []), [vault, open, commandMode, query, indexVersion])
  const filtered = hasFilters(parts)
  const items: Item[] = useMemo(() => {
    if (!vault || !open) return []
    if (commandMode) {
      const q = query.slice(1).trim().toLowerCase()
      return commands.filter((c) => !q || c.title.toLowerCase().includes(q) || fuzzy(c.title.toLowerCase(), q))
    }
    const hits = vault.search(query, 40, true).map((h): Item => {
      const meta = vault.get(h.path)
      const icon = typeof meta?.frontmatter.icon === 'string' ? meta.frontmatter.icon : 'file'
      return {
        id: h.path,
        icon,
        title: h.title,
        hint: h.path.includes('/') ? h.path.slice(0, h.path.lastIndexOf('/')) : '',
        run: () => store.open(h.path),
      }
    })
    const q = query.trim()
    if (q && !filtered && !q.startsWith('#') && !hits.some((h) => h.title.toLowerCase() === q.toLowerCase())) {
      hits.push({
        id: '__create',
        icon: 'plus',
        title: `Create “${q}”`,
        run: () => void store.openLink(q),
      })
    }
    // Commands matching the query show after notes, so "theme" or "today" just work
    if (q.length > 1 && !filtered) {
      const lq = q.toLowerCase()
      hits.push(...commands.filter((c) => c.title.toLowerCase().includes(lq)).slice(0, 4))
    }
    return hits
  }, [query, vault, commands, store, open, commandMode, filtered, indexVersion])

  // The filters are colored for the eye, so a screen reader hears how many there are
  const filterCount = parts.filter((p) => p.kind !== 'word' || p.not).length
  useEffect(() => {
    const found = items.length ? `${items.length} result${items.length === 1 ? '' : 's'}` : 'No results'
    const t = setTimeout(() => setAnnounce(filterCount ? `${found}, ${filterCount} filter${filterCount === 1 ? '' : 's'}` : found), 400)
    return () => clearTimeout(t)
  }, [items.length, filterCount])

  const choose = (item: Item | undefined) => {
    if (!item) return
    // Running an item moves focus where it needs to go (e.g. the opened note)
    store.closePalette({ restore: false })
    store.editor?.view.focus()
    item.run()
  }

  const lb = useListbox(items, {
    onPick: (item) => choose(item),
    resetOn: `${open}|${query}`,
  })
  const firstCommand = commandMode ? 0 : items.findIndex((i) => commands.some((c) => c.id === i.id))

  return (
    <dialog
      ref={dialog}
      className="h-palette"
      aria-label="Search notes and commands"
      onClose={() => store.state.paletteOpen && store.closePalette()}
      onMouseDown={(e) => e.target === dialog.current && store.closePalette()}
    >
      <div className="h-palette-input">
        <Icon name={commandMode ? 'command' : 'search'} size={16} />
        <div className="h-qmarks-host">
          <QueryMarks input={input} value={query} parts={parts} active={open} />
          <input
            ref={input}
            value={query}
            placeholder="Search notes, or type > for commands"
            {...lb.inputProps}
            aria-label="Search notes and commands"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              // One tab stop: Tab never leaves the box
              if (e.key === 'Tab') e.preventDefault()
              else lb.onKeyDown(e)
            }}
          />
        </div>
        <Keys hotkey="Escape" isMac={isMac} />
        {/* A touch screen has no Esc key */}
        <Button variant="ghost" className="h-palette-cancel" onClick={() => store.closePalette()}>
          Cancel
        </Button>
      </div>
      <div className="h-palette-list" {...lb.listProps} aria-label="Results">
        {!query && items.length > 0 && (
          <div className="h-palette-section" role="presentation">
            Recent
          </div>
        )}
        {items.map((item, i) => (
          <div key={item.id} role="presentation">
            {i === firstCommand && i > 0 && (
              <div className="h-palette-section" role="presentation">
                Commands
              </div>
            )}
            <div {...lb.optionProps(i)} className="h-palette-item">
              <Icon name={item.icon} size={15} />
              <span className="h-palette-title">
                <Highlight text={item.title} query={commandMode ? query.slice(1) : filtered ? rankingText(parts) : query} />
              </span>
              {item.hint && <span className="h-palette-hint">{item.hint}</span>}
              {item.hotkey && <Keys hotkey={item.hotkey} isMac={isMac} />}
            </div>
          </div>
        ))}
        {items.length === 0 && <div className="h-palette-empty">Nothing found</div>}
      </div>
      <div className="h-palette-foot" aria-hidden>
        <span>
          <kbd>↑</kbd>
          <kbd>↓</kbd> Navigate
        </span>
        <span>
          <kbd>↵</kbd> Open
        </span>
        <span>
          <kbd>&gt;</kbd> Commands
        </span>
        <span className="h-palette-filters">
          Filter with <code>#tag</code> <code>path:folder</code> <code>-word</code>
        </span>
      </div>
      <div className="sr-only" role="status" aria-live="polite">
        {announce}
      </div>
    </dialog>
  )
}

function fuzzy(hay: string, needle: string) {
  let i = 0
  for (const c of hay) if (c === needle[i]) i++
  return i === needle.length
}

function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim().toLowerCase()
  if (!q) return <>{text}</>
  const i = text.toLowerCase().indexOf(q)
  if (i === -1) return <>{text}</>
  return (
    <>
      {text.slice(0, i)}
      <mark className="h-match">{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  )
}
