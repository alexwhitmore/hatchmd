// Hatch's dropdown. Use it instead of a native select element: the browser's list is
// drawn by the operating system, so it never matched the app (lint bans the
// raw element in app code). The closed box looks like a field; the open list
// is a Hatch menu. It follows the WAI-ARIA "select-only combobox": focus stays
// on the box, and the list's highlighted option is its aria-activedescendant.

import { type KeyboardEvent, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { visibleViewport } from '@hatch/ui-dom'
import { createPortal } from 'react-dom'
import { Icon } from './Icon.tsx'
import { useFloating } from './ui.tsx'

export interface SelectOption<T extends string | number> {
  value: T
  label: string
  /** Quiet text on the right of the row, such as "(formula)" */
  hint?: string
  disabled?: boolean
}

export interface SelectProps<T extends string | number> {
  /** '' shows the placeholder, with nothing chosen */
  value: T | ''
  options: readonly SelectOption<T>[]
  // NoInfer: T comes from the value and options, so a setState can be passed as it is
  onChange(value: NoInfer<T>): void
  /** The accessible name, when no <label> names it (a label's htmlFor pointing at `id`, or a label around it) */
  label?: string
  id?: string
  /** `sm` for a toolbar, like `.h-input.sm` */
  size?: 'sm'
  className?: string
  disabled?: boolean
  /** Shown when the value matches no option */
  placeholder?: string
  /** Runs as the list opens, for options that load on demand */
  onOpen?(): void
}

/** How long typed letters keep adding to one search ("cl" finds Claude, not C then L) */
const TYPEAHEAD_MS = 500
const PAGE = 8

/** Where the list goes: inside an open modal dialog, the rest of the page can't be used */
const hostFor = (el: HTMLElement) => el.closest('dialog') ?? document.body

export function Select<T extends string | number>({ value, options, onChange, label, id, size, className = '', disabled, placeholder = 'Choose', onOpen }: SelectProps<T>) {
  const own = useId()
  const listId = `${own}-list`
  const optionId = (i: number) => `${own}-opt-${i}`
  // The open list's anchor and name, set as it opens. Null while it's closed
  const [opened, setOpened] = useState<{ anchor: HTMLButtonElement; name: string } | null>(null)
  const open = opened !== null
  const close = () => setOpened(null)
  const [active, setActive] = useState(0)
  const typed = useRef({ text: '', at: 0 })
  const chosen = options.findIndex((o) => o.value === value)
  const current = options[chosen]

  const usable = (i: number) => !!options[i] && !options[i].disabled
  /** The next usable option from `from` going `dir`, or `from` when there is none */
  const step = (from: number, dir: 1 | -1, by = 1) => {
    let at = from
    for (let i = from + dir, moved = 0; i >= 0 && i < options.length; i += dir) {
      if (!usable(i)) continue
      at = i
      if (++moved >= by) break
    }
    return at
  }
  const first = () => step(-1, 1)
  const last = () => step(options.length, -1)

  const show = (box: HTMLButtonElement, at: number) => {
    if (disabled) return
    setActive(at)
    if (!open) {
      // The keys are read on the box. Safari on a Mac doesn't focus a button it's clicked on, so take it here
      box.focus({ preventScroll: true })
      setOpened({ anchor: box, name: label ?? box.labels?.[0]?.textContent ?? placeholder })
      onOpen?.()
    }
  }
  const pick = (i: number) => {
    const o = options[i]
    if (!o || o.disabled) return
    close()
    if (o.value !== value) onChange(o.value)
  }

  /** Letters jump to the next option that starts with them, as a native select does */
  const find = (key: string) => {
    const now = performance.now()
    const t = typed.current
    t.text = now - t.at > TYPEAHEAD_MS ? key : t.text + key
    t.at = now
    const q = t.text.toLowerCase()
    // The same letter again cycles through the options that start with it
    const cycling = /^(.)\1+$/su.test(q)
    const from = open ? active : Math.max(chosen, 0)
    const order = options.map((_, i) => (from + (cycling || q.length === 1 ? 1 : 0) + i) % options.length)
    return order.find((i) => usable(i) && options[i]!.label.toLowerCase().startsWith(cycling ? q[0]! : q))
  }

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.metaKey || e.ctrlKey) return
    const box = e.currentTarget
    const start = chosen >= 0 && usable(chosen) ? chosen : first()
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') show(box, start)
      else if (e.key === 'Home') show(box, first())
      else if (e.key === 'End') show(box, last())
      else if (e.key.length === 1 && /\S/.test(e.key) && !e.altKey) {
        const at = find(e.key)
        if (at !== undefined) show(box, at)
      } else return
      e.preventDefault()
      return
    }
    if (e.key === 'ArrowDown') setActive(e.altKey ? active : step(active, 1))
    else if (e.key === 'ArrowUp') {
      if (e.altKey) pick(active)
      else setActive(step(active, -1))
    } else if (e.key === 'Home') setActive(first())
    else if (e.key === 'End') setActive(last())
    else if (e.key === 'PageDown') setActive(step(active, 1, PAGE))
    else if (e.key === 'PageUp') setActive(step(active, -1, PAGE))
    else if (e.key === 'Enter' || (e.key === ' ' && performance.now() - typed.current.at > TYPEAHEAD_MS)) pick(active)
    else if (e.key === 'Escape') {
      // Only the list closes, not the dialog or panel around it
      e.stopPropagation()
      close()
    } else if (e.key === 'Tab') {
      close()
      return
    } else if (e.key.length === 1 && !e.altKey) {
      // A space in the middle of typing ("new y") is part of the search
      const at = find(e.key)
      if (at !== undefined) setActive(at)
    } else return
    e.preventDefault()
  }

  return (
    <>
      <button
        type="button"
        id={id}
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open && usable(active) ? optionId(active) : undefined}
        aria-label={label}
        disabled={disabled}
        className={`h-input h-select ${size ?? ''} ${className}`}
        onClick={(e) => (open ? close() : show(e.currentTarget, chosen >= 0 && usable(chosen) ? chosen : first()))}
        onKeyDown={onKeyDown}
      >
        <span className={`h-select-value ${current ? '' : 'is-empty'}`}>{current?.label ?? placeholder}</span>
      </button>
      {opened && (
        <SelectList
          anchor={opened.anchor}
          id={listId}
          label={opened.name}
          options={options}
          value={value}
          active={active}
          optionId={optionId}
          onHover={(i) => usable(i) && i !== active && setActive(i)}
          onPick={pick}
          onClose={close}
        />
      )}
    </>
  )
}

type Pos = { left: number; top: number; width: number; above: boolean }

function SelectList<T extends string | number>({
  anchor,
  id,
  label,
  options,
  value,
  active,
  optionId,
  onHover,
  onPick,
  onClose,
}: {
  anchor: HTMLButtonElement
  id: string
  label: string
  options: readonly SelectOption<T>[]
  value: T
  active: number
  optionId(i: number): string
  onHover(i: number): void
  onPick(i: number): void
  onClose(): void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<Pos | null>(null)

  const place = () => {
    const list = ref.current
    if (!list) return
    const r = anchor.getBoundingClientRect()
    // At least as wide as the box, so the options line up under it
    // What's on screen: above a phone's keyboard too
    const v = visibleViewport()
    const width = Math.min(Math.max(r.width, list.scrollWidth), v.right - v.left - 16)
    const h = list.offsetHeight
    let left = Math.min(r.left, v.right - width - 8)
    if (left < v.left + 8) left = v.left + 8
    let top = r.bottom + 4
    const above = top + h > v.bottom - 8 && r.top - h - 4 >= v.top + 8
    if (above) top = r.top - h - 4
    else if (top + h > v.bottom - 8) top = Math.max(v.top + 8, v.bottom - h - 8)
    // The same object when nothing moved, so placing again doesn't draw again
    setPos((p) => (p && p.left === left && p.top === top && p.width === width && p.above === above ? p : { left, top, width, above }))
  }
  // Runs on these dependencies only, on purpose
  useLayoutEffect(place, [anchor])
  useFloating(ref, place)

  // The highlighted option stays in view as the keys move it
  useLayoutEffect(() => {
    ref.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' })
  }, [active, pos !== null])

  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      // A press on the box itself toggles it (its own click handler)
      if (!ref.current?.contains(t) && !anchor.contains(t)) closeRef.current()
    }
    const onBlur = () => closeRef.current()
    addEventListener('pointerdown', onDown, true)
    anchor.addEventListener('blur', onBlur)
    return () => {
      removeEventListener('pointerdown', onDown, true)
      anchor.removeEventListener('blur', onBlur)
    }
  }, [anchor])

  // Options aren't focused: the keys stay on the box, which points at the highlighted one (aria-activedescendant)
  const optionProps = (i: number, o: SelectOption<T>) => ({
    id: optionId(i),
    role: 'option' as const,
    'aria-selected': o.value === value,
    'aria-disabled': o.disabled || undefined,
    'data-active': i === active || undefined,
    onMouseMove: () => onHover(i),
    onClick: () => onPick(i),
  })

  return createPortal(
    <div
      ref={ref}
      id={id}
      role="listbox"
      aria-label={label}
      className="h-menu h-select-list"
      data-side={pos?.above ? 'above' : undefined}
      style={pos ? { left: pos.left, top: pos.top, minWidth: pos.width } : { visibility: 'hidden' }}
      // Pressing a row never takes focus from the box, so the keys keep working there
      onPointerDown={(e) => e.preventDefault()}
    >
      {options.map((o, i) => (
        <div key={String(o.value)} {...optionProps(i, o)} className="h-menu-item">
          <span className="h-menu-label">{o.label}</span>
          {o.hint && <span className="h-menu-hint">{o.hint}</span>}
          {o.value === value ? <Icon name="check" size={14} className="h-select-check" /> : <span className="h-select-check" />}
        </div>
      ))}
      {options.length === 0 && <div className="h-menu-empty">Nothing to choose</div>}
    </div>,
    hostFor(anchor),
  )
}
