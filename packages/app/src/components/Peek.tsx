import { basename } from '@hatch/vault'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { followEmbedLink, useNoteHtml } from '../embeds.tsx'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { listedProp, Properties } from './Properties.tsx'
import { IconButton, MenuButton, type MenuEntry } from './ui.tsx'
import { hideFromAgentsItem } from './agentsItem.ts'
import { MovePicker } from './MovePicker.tsx'
import type { Store } from '../store.ts'

/**
 * A note from a collection, opened beside it: its properties to edit and its text to read, while
 * the table stays in view. Open as page goes to the note itself. Escape or the x closes it, and
 * focus goes back to the row it came from.
 */
export function Peek() {
  const store = useStore()
  const path = useAppState((s) => s.peek)
  const meta = useAppState((s) => (s.peek ? s.vault?.get(s.peek) : undefined))
  useAppState((s) => s.indexVersion)
  const ref = useRef<HTMLElement>(null)
  const from = useRef<HTMLElement | null>(null)
  const [moving, setMoving] = useState<string | null>(null)

  // Focus moves in when it opens, and back to the row when it closes
  useLayoutEffect(() => {
    if (!path) return
    if (!ref.current?.contains(document.activeElement)) from.current = document.activeElement as HTMLElement | null
    ref.current?.querySelector<HTMLElement>('.h-peek-title')?.focus()
  }, [path])
  useEffect(() => {
    if (!path || !meta) return
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      // Only when nothing inside it (a field, a menu) took the Escape first
      if (document.activeElement?.closest('input, textarea, [role=menu], .h-menu, [role=dialog]:not(.h-peek)')) return
      close()
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [path, meta])
  // A click outside closes it, like a dialog, but nothing behind it is blocked. Another row
  // of the collection switches it to that note instead, and Option+click peeks another link
  useEffect(() => {
    if (!path) return
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null
      if (!t?.isConnected || ref.current?.contains(t) || e.altKey) return
      if (t.closest('[data-path], [role=menu], .h-menu, [role=dialog], .h-popover, .h-toasts, .h-tooltip')) return
      store.set({ peek: null })
    }
    addEventListener('pointerdown', down, true)
    return () => removeEventListener('pointerdown', down, true)
  }, [path, store])
  // A note that goes away (deleted, moved, another vault) closes it
  useEffect(() => {
    if (path && !meta) store.set({ peek: null })
  }, [path, meta, store])

  if (!path || !meta) return null
  const close = () => {
    store.set({ peek: null })
    const back = from.current
    if (back?.isConnected) requestAnimationFrame(() => back.focus())
  }
  const name = basename(path).replace(/\.md$/, '')
  const icon = typeof meta.frontmatter.icon === 'string' ? meta.frontmatter.icon : null
  const props = Object.entries(meta.frontmatter).filter(listedProp)
  return (
    <aside ref={ref} className="h-peek" role="dialog" aria-modal="false" aria-label={name}>
      <div className="h-peek-head">
        <IconButton icon="x" label="Close" hotkey="Escape" onClick={close} />
        <IconButton
          icon="expand"
          label="Open as page"
          onClick={() => {
            store.set({ peek: null })
            void store.flushActive().then(() => store.open(path))
          }}
        />
        <MenuButton label="Note actions" items={() => noteRowActions(store, path, setMoving)} />
      </div>
      <MovePicker path={moving} onClose={() => setMoving(null)} />
      <div className="h-peek-scroll">
        <h1 className="h-peek-title" tabIndex={-1}>
          {icon && <span className="h-emoji">{icon}</span>}
          {name}
        </h1>
        <Properties key={path} path={path} props={props} locked={meta.frontmatter.locked === true} />
        <PeekBody path={path} />
      </div>
    </aside>
  )
}

/** The note's text, read-only. Links in it open their note */
function PeekBody({ path }: { path: string }) {
  const store = useStore()
  const { html } = useNoteHtml(path, '', undefined, true)
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || html === null) return
    // Drawn by the site renderer, which sanitizes any HTML in the note
    el.innerHTML = html
    // A note link leaves the collection (saved first) for that note. A web link opens beside, and this stays
    const click = (e: MouseEvent) =>
      followEmbedLink(store, e, {
        from: path,
        beforeNote: () => {
          store.set({ peek: null })
          return store.flushActive()
        },
      })
    el.addEventListener('click', click)
    return () => el.removeEventListener('click', click)
  }, [html, store, path])
  if (html === '') {
    return (
      <p className="h-peek-empty">
        <Icon name="file" size={14} /> Nothing written yet. Open as page to start.
      </p>
    )
  }
  return <div ref={ref} className="h-editor h-peek-body" />
}

/** What you can do to a note from a collection, without opening it: in the peek's ⋯ and on a right-click */
export function noteRowActions(store: Store, path: string, move: (path: string) => void): MenuEntry[] {
  const locked = store.state.vault?.get(path)?.frontmatter.locked === true
  return [
    { label: 'Duplicate', icon: 'copy', onSelect: () => void store.duplicateNote(path, false) },
    { label: 'Move to', icon: 'folder', onSelect: () => move(path) },
    { label: 'Lock page', icon: 'lock', checked: locked, onSelect: () => void store.setLocked(path, !locked) },
    hideFromAgentsItem(store, path),
    'separator',
    { label: 'Delete note', icon: 'trash', danger: true, onSelect: () => void store.deleteNote(path) },
  ]
}
