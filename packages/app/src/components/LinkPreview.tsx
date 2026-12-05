import { basename } from '@hatch/vault'
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useQuietState } from '../hooks.ts'
import { createPortal } from 'react-dom'
import { followEmbedLink, useNoteHtml } from '../embeds.tsx'
import { useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { Button } from './ui.tsx'
import { visibleViewport } from '@hatch/ui-dom'

/** How long the pointer rests on a link before its preview shows, and lingers after it leaves */
const SHOW_MS = 450
const HIDE_MS = 180
/** A preview is the start of the note, not all of it */
const BLOCKS = 12

interface Showing {
  el: HTMLElement
  target: string
}

/**
 * Rest the pointer on a [[link]] in a note and the note it points to shows in a card, so you can
 * read it without leaving. Nothing shows until you hover. The card stays while the pointer moves
 * into it, so its links work. Pointer only: on touch a tap opens the link as before.
 */
export function LinkPreview({ host, from }: { host: RefObject<HTMLElement | null>; from: () => string | null }) {
  const [showing, setShowing] = useQuietState<Showing | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const later = (fn: () => void, ms: number) => {
    clearTimeout(timer.current)
    timer.current = setTimeout(fn, ms)
  }

  useEffect(() => {
    const el = host.current
    if (!el) return
    const linkOf = (t: EventTarget | null) => (t as HTMLElement | null)?.closest?.<HTMLElement>('.h-editor .h-wikilink[data-target]:not(.unresolved)') ?? null
    const over = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const link = linkOf(e.target)
      if (!link) return
      const target = link.dataset.target!
      later(() => setShowing({ el: link, target }), SHOW_MS)
    }
    const out = (e: PointerEvent) => {
      if (!linkOf(e.target) || linkOf(e.relatedTarget) === linkOf(e.target)) return
      later(() => setShowing(null), HIDE_MS)
    }
    const away = () => {
      clearTimeout(timer.current)
      setShowing(null)
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && away()
    el.addEventListener('pointerover', over)
    el.addEventListener('pointerout', out)
    // Pressing the link opens it. Typing or scrolling means you've moved on
    el.addEventListener('pointerdown', away)
    el.addEventListener('keydown', away)
    addEventListener('keydown', key)
    const scroller = el.closest('.h-scroll')
    scroller?.addEventListener('scroll', away, { passive: true })
    return () => {
      clearTimeout(timer.current)
      el.removeEventListener('pointerover', over)
      el.removeEventListener('pointerout', out)
      el.removeEventListener('pointerdown', away)
      el.removeEventListener('keydown', away)
      removeEventListener('keydown', key)
      scroller?.removeEventListener('scroll', away)
    }
  }, [host])

  if (!showing || !showing.el.isConnected) return null
  return (
    <PreviewCard
      key={showing.target}
      showing={showing}
      from={from() ?? ''}
      onEnter={() => clearTimeout(timer.current)}
      onLeave={() => later(() => setShowing(null), HIDE_MS)}
      onDone={() => setShowing(null)}
    />
  )
}

/** The note's start, drawn by the site renderer (which sanitizes any HTML in the note). Links in it open their note */
function PreviewBody({ html, onLink }: { html: string; onLink(): void }) {
  const store = useStore()
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.innerHTML = html
    const click = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('a')) return
      onLink()
      followEmbedLink(store, e)
    }
    el.addEventListener('click', click)
    return () => el.removeEventListener('click', click)
  }, [html, store, onLink])
  return <div ref={ref} className="h-editor h-link-preview-body" />
}

function PreviewCard({ showing, from, onEnter, onLeave, onDone }: { showing: Showing; from: string; onEnter(): void; onLeave(): void; onDone(): void }) {
  const store = useStore()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  const { path, html } = useNoteHtml(showing.target, from, BLOCKS, true)

  // Below the link, or above it when there's no room, always inside the window
  useLayoutEffect(() => {
    const card = ref.current
    if (!card) return
    const r = showing.el.getBoundingClientRect()
    const w = card.offsetWidth
    const h = card.offsetHeight
    const v = visibleViewport()
    const left = Math.max(v.left + 8, Math.min(r.left, v.right - w - 8))
    const top = r.bottom + 6 + h > v.bottom - 8 ? Math.max(v.top + 8, r.top - h - 6) : r.bottom + 6
    setPos((p) => (p && p.left === left && p.top === top ? p : { left, top }))
  }, [showing, html])

  if (!path) return null
  const name = basename(path).replace(/\.md$/, '')
  const meta = store.state.vault?.get(path)
  const icon = typeof meta?.frontmatter.icon === 'string' ? meta.frontmatter.icon : null
  const open = () => {
    onDone()
    void store.openLink(showing.target)
  }
  return createPortal(
    <div ref={ref} className="h-link-preview" role="tooltip" style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }} onPointerEnter={onEnter} onPointerLeave={onLeave}>
      <div className="h-link-preview-head">
        {icon ? <span className="h-emoji">{icon}</span> : <Icon name="file" size={14} />}
        <span className="h-link-preview-title">{name}</span>
        <Button size="sm" variant="ghost" onClick={open}>
          Open
        </Button>
      </div>
      {html ? <PreviewBody html={html} onLink={onDone} /> : html === '' ? <p className="h-link-preview-empty">This note is empty</p> : null}
    </div>,
    document.body,
  )
}
