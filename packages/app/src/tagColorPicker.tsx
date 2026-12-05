import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useQuietState } from './hooks.ts'
import { createPortal } from 'react-dom'
import { TAG_COLORS } from '@hatch/theme'
import { Button, Popover, tipProps } from './components/ui.tsx'
import type { Store } from './store.ts'
import { DEFAULT_TAG_COLOR, tagColorOf, tagKey } from './tagColors.ts'
import { visibleViewport } from '@hatch/ui-dom'

/** A tag's menu: show its notes, or pick one of the ten colors or Default. Picking saves it and closes. */
export function TagMenu({ store, tag, anchor, onClose }: { store: Store; tag: string; anchor: HTMLElement; onClose(): void }) {
  const colors = useSyncExternalStore(store.tagColors.subscribe, () => store.tagColors.colors)
  const shown = tagColorOf(colors, tag)
  const pick = (color: string) => {
    void store.tagColors.set(tag, color)
    onClose()
  }
  return (
    <Popover anchor={anchor} label={`#${tag}`} onClose={onClose} className="h-tag-picker">
      <Button
        variant="flat"
        size="sm"
        icon="search"
        className="h-tag-show"
        onClick={() => {
          onClose()
          store.openPalette(`#${tag}`)
        }}
      >
        Show notes with #{tag}
      </Button>
      <hr className="h-tag-picker-sep" />
      <div className="h-tag-swatches" role="group" aria-label="Color">
        {TAG_COLORS.map((c) => (
          <button
            key={c.id}
            type="button"
            className="h-swatch h-tag-swatch"
            data-color={c.id}
            style={{ '--sw': `var(--h-tagc-${c.id})` } as React.CSSProperties}
            aria-label={c.label}
            {...tipProps(c.label, undefined)}
            aria-pressed={shown === c.id}
            onClick={() => pick(c.id)}
          />
        ))}
      </div>
      <button type="button" className="h-btn flat sm h-tag-default" aria-pressed={shown === DEFAULT_TAG_COLOR} onClick={() => pick(DEFAULT_TAG_COLOR)}>
        Default
      </button>
    </Popover>
  )
}

const OPEN_EVENT = 'h-tag-menu'

/** Open a tag's menu by an element that shows it (a property chip, a row) */
export function openTagMenu(tag: string, anchor: HTMLElement) {
  dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { tag, anchor } }))
}

/** A tag drawn in a note, if `node` is in one */
function noteTagAt(node: Node | null | undefined): HTMLElement | null {
  const el = node instanceof Element ? node : node?.parentElement
  return el?.closest<HTMLElement>('.h-editor .h-tag[data-tag]') ?? null
}

/** The tag a context menu event is about: one under the pointer, or the one the caret is in (menu key, Shift+F10) */
function tagFor(e: MouseEvent): { tag: string; anchor: HTMLElement } | null {
  if (!(e.target instanceof Element)) return null
  const hit = e.target.closest<HTMLElement>('[data-tag]')
  if (hit) return hit.closest('.h-tag-picker') ? null : { tag: hit.dataset.tag!, anchor: hit }
  if (!e.target.closest('.h-editor')) return null
  const inTag = noteTagAt(getSelection()?.anchorNode)
  return inTag ? { tag: inTag.dataset.tag!, anchor: inTag } : null
}

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/**
 * The small "Color" button over a tag in a note, shown when the pointer rests
 * on the tag. It floats above the line, so it covers no text and moves
 * nothing, and it never takes the caret: a click on the tag itself is for
 * typing, as with any text.
 */
function TagHandle({ el, onOpen, onHover }: { el: HTMLElement; onOpen(): void; onHover(on: boolean): void }) {
  const ref = useRef<HTMLButtonElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null)
  useLayoutEffect(() => {
    const r = el.getBoundingClientRect()
    const w = ref.current?.offsetWidth ?? 0
    const h = ref.current?.offsetHeight ?? 0
    const v = visibleViewport()
    const above = r.top - h - 4
    setPos({ left: Math.max(v.left + 8, Math.min(r.left, v.right - w - 8)), top: above >= v.top + 8 ? above : r.bottom + 4 })
  }, [el])
  return createPortal(
    <Button
      ref={ref}
      size="sm"
      icon="palette"
      className="h-tag-handle"
      aria-label={`Color and more for #${el.dataset.tag!}`}
      aria-haspopup="dialog"
      tooltip={isMac ? 'Or ⌘-click the tag' : 'Or Ctrl-click the tag'}
      style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      // Keep the caret and focus in the note
      onMouseDown={(e) => e.preventDefault()}
      onClick={onOpen}
    >
      Color
    </Button>,
    document.body,
  )
}

/**
 * Tag menus everywhere. In a note a tag is text: a click puts the caret in
 * it. The menu opens from the button that shows when the pointer rests on a
 * tag, with Cmd or Ctrl-click, right-click, or the menu key on the tag the
 * caret is in. A property chip or a Tags panel row opens it with a click.
 */
export function TagColorMenu({ store }: { store: Store }) {
  const [open, setOpen] = useState<{ tag: string; anchor: HTMLElement; back: HTMLElement | null } | null>(null)
  const [hovered, setHovered] = useQuietState<HTMLElement | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    const show = (tag: string, anchor: HTMLElement, back: HTMLElement | null) => setOpen({ tag, anchor, back })
    const focused = () => (document.activeElement instanceof HTMLElement ? document.activeElement : null)
    const onMenu = (e: MouseEvent) => {
      const found = tagFor(e)
      if (!found || !tagKey(found.tag)) return
      e.preventDefault()
      show(found.tag, found.anchor, focused())
    }
    const onOpen = (e: Event) => {
      const { tag, anchor } = (e as CustomEvent<{ tag: string; anchor: HTMLElement }>).detail
      show(tag, anchor, focused())
    }
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || !(isMac ? e.metaKey : e.ctrlKey)) return
      const t = noteTagAt(e.target as Node)
      if (!t) return
      e.preventDefault()
      show(t.dataset.tag!, t, t.closest<HTMLElement>('.h-editor'))
    }
    // The button waits for the pointer to rest, so it doesn't blink while it passes over tags
    const later = (fn: () => void, ms: number) => {
      clearTimeout(timer.current)
      timer.current = setTimeout(fn, ms)
    }
    const onOver = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      const t = noteTagAt(e.target as Node)
      if (t) later(() => setHovered(t), 350)
      else if (!(e.target instanceof Element && e.target.closest('.h-tag-handle'))) later(() => setHovered(null), 200)
    }
    // Typing or scrolling puts it away at once
    const hide = () => {
      clearTimeout(timer.current)
      setHovered(null)
    }
    addEventListener('contextmenu', onMenu)
    addEventListener(OPEN_EVENT, onOpen)
    document.addEventListener('click', onClick, true)
    document.addEventListener('pointerover', onOver)
    document.addEventListener('keydown', hide, true)
    document.addEventListener('scroll', hide, true)
    return () => {
      clearTimeout(timer.current)
      removeEventListener('contextmenu', onMenu)
      removeEventListener(OPEN_EVENT, onOpen)
      document.removeEventListener('click', onClick, true)
      document.removeEventListener('pointerover', onOver)
      document.removeEventListener('keydown', hide, true)
      document.removeEventListener('scroll', hide, true)
    }
  }, [])

  const close = () => {
    // A tag in a note can't take focus, so go back to where the person was typing
    if (open && open.anchor.tabIndex < 0 && open.back?.isConnected) open.back.focus({ preventScroll: true })
    setOpen(null)
  }
  return (
    <>
      {hovered?.isConnected && !open && (
        <TagHandle
          key={hovered.dataset.tag}
          el={hovered}
          onHover={(on) => {
            clearTimeout(timer.current)
            if (!on) timer.current = setTimeout(() => setHovered(null), 200)
          }}
          // The button goes while the menu is open, so focus comes back to the note
          onOpen={() => {
            setHovered(null)
            setOpen({ tag: hovered.dataset.tag!, anchor: hovered, back: hovered.closest<HTMLElement>('.h-editor') })
          }}
        />
      )}
      {open && <TagMenu store={store} tag={open.tag} anchor={open.anchor} onClose={close} />}
    </>
  )
}
