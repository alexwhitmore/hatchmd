// Small accessible primitives. No UI library: these are the only patterns the
// app needs, and each follows the WAI-ARIA authoring practices.

import { type ButtonHTMLAttributes, Fragment, type KeyboardEvent, type ReactNode, type Ref, type RefObject, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { lockScroll } from '@hatch/editor'
import { hotkeyAria, hotkeyKeys, isImeKey, isMacDevice, onViewportChange, pressedControl, touchFirst, visibleViewport } from '@hatch/ui-dom'
import { Icon, type IconName } from './Icon.tsx'

// -- Floating things -----------------------------------------------------------------

/**
 * For anything that opens beside something else (a menu, a popover, a picker).
 * While it is showing, the page behind it holds still: the wheel, touch drags
 * and scrolling keys only work inside it. So it never drifts from its anchor.
 * `place` runs again when the window is resized, or if the page moves anyway.
 */
export function useFloating(ref: RefObject<HTMLElement | null>, place: () => void) {
  const placeRef = useRef(place)
  placeRef.current = place
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const unlock = lockScroll(el)
    const again = (e: Event) => {
      // Its own list scrolling is not the page moving
      if (e.type === 'scroll' && e.target instanceof Node && el.contains(e.target)) return
      placeRef.current()
    }
    // Also when a phone's keyboard opens or closes, or the page pans under it
    // Once more on the next frame, after the visible height in the styles (--h-visible-h) has caught up
    const off = onViewportChange(() => {
      placeRef.current()
      requestAnimationFrame(() => requestAnimationFrame(() => placeRef.current()))
    })
    document.addEventListener('scroll', again, true)
    return () => {
      unlock()
      off()
      document.removeEventListener('scroll', again, true)
    }
  }, [ref])
}

/**
 * Swallow the click that ends a press on `el`. A floating panel closes when a
 * press starts outside it; when that press is on the button that opened it, the
 * button's click would open it again straight away. Lets go after that click,
 * or a second, whichever comes first
 */
export function swallowClick(el: HTMLElement) {
  const off = () => {
    removeEventListener('click', onClick, true)
    clearTimeout(timer)
  }
  const onClick = (e: MouseEvent) => {
    off()
    if (!(e.target instanceof Node) || !el.contains(e.target)) return
    e.preventDefault()
    e.stopPropagation()
  }
  addEventListener('click', onClick, true)
  const timer = setTimeout(off, 1000)
}

/** Where a floating panel sits. `above` when it had no room under its anchor, so it grows from the anchor's side */
type Pos = { left: number; top: number; above?: boolean }
/** Keep the same object when nothing moved, so placing again doesn't draw again */
const samePos = (next: Pos) => (prev: Pos | null) => (prev && prev.left === next.left && prev.top === next.top && prev.above === next.above ? prev : next)

// -- Button ----------------------------------------------------------------------

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'accent' | 'flat' | 'ghost' | 'danger' | 'on-image'
  size?: 'sm' | 'md' | 'lg'
  /** Busy: the label stays, a spinner shows after it, and presses do nothing */
  loading?: boolean
  /** Shown before the label */
  icon?: IconName
  /** Hatch's tooltip (see `installTooltips`), for a button whose label doesn't say it all */
  tooltip?: string
  /** The shortcut that does the same, as commands write it ("Mod-n"). Shown in the tooltip and set as `aria-keyshortcuts` */
  hotkey?: string
  ref?: Ref<HTMLButtonElement>
}

/** The attributes that give a control Hatch's tooltip and its shortcut */
export function tipProps(tooltip: string | undefined, hotkey: string | undefined) {
  return { 'data-tip': tooltip || undefined, 'aria-keyshortcuts': hotkey ? hotkeyAria(hotkey) : undefined }
}

/**
 * The one button. A busy button keeps its label and its focus: it is marked
 * disabled and busy for screen readers and ignores presses, so the text never
 * swaps for "Saving" and the keyboard doesn't lose its place.
 */
export function Button({ variant = 'default', size = 'md', loading = false, icon, tooltip, hotkey, className, children, type = 'button', onClick, ...rest }: ButtonProps) {
  const cls = ['h-btn', variant !== 'default' && variant, size !== 'md' && size, className].filter(Boolean).join(' ')
  return (
    <button
      type={type === 'submit' ? 'submit' : type === 'reset' ? 'reset' : 'button'}
      className={cls}
      {...tipProps(tooltip, hotkey)}
      {...rest}
      aria-disabled={loading || rest['aria-disabled'] || undefined}
      aria-busy={loading || undefined}
      onClick={(e) => {
        // Also stops a submit button from sending its form twice
        if (loading) e.preventDefault()
        else onClick?.(e)
      }}
    >
      {icon && <Icon name={icon} size={14} />}
      {children}
      {loading && <Spinner />}
    </button>
  )
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'type'> {
  /** The accessible name, and the tooltip unless `tooltip` says it shorter */
  label: string
  icon: IconName
  /** `sm` is 26px for toolbars and tight rows. `xs` is 22px, for a button inside a row, so the row's hover shows around it. The default is 30px */
  size?: 'xs' | 'sm' | 'md'
  /** The icon's size in pixels. 16 by default, 14 in a small button */
  iconSize?: number
  /** `raised` is lit like a button, for one that floats over content. `on-image` reads on a photo or a scrim */
  variant?: 'plain' | 'raised' | 'on-image'
  /** A shorter tooltip than the label, when the label names what it acts on ("Delete thread" for "Delete thread on Intro") */
  tooltip?: string
  /** The shortcut that does the same, as commands write it ("Mod-Shift-o") */
  hotkey?: string
  ref?: Ref<HTMLButtonElement>
}

/** A button that is only an icon (`.h-icon-btn`), with its name and Hatch's tooltip. The twin of `iconButton` in @hatch/ui-dom */
export function IconButton({ label, icon, size = 'md', iconSize, variant = 'plain', tooltip, hotkey, className, ...rest }: IconButtonProps) {
  const cls = ['h-icon-btn', size !== 'md' && 'sm', size === 'xs' && 'xs', variant !== 'plain' && variant, className].filter(Boolean).join(' ')
  return (
    <button type="button" className={cls} aria-label={label} {...tipProps(tooltip !== label ? tooltip : undefined, hotkey)} {...rest}>
      <Icon name={icon} size={iconSize ?? (size === 'md' ? 16 : 14)} />
    </button>
  )
}

/**
 * A row that opens in place to show more: the steps behind an answer, the
 * notes it used. The chevron turns when it is open. The body is only drawn
 * while open, so a long list costs nothing until someone asks for it.
 */
export function Disclosure({
  summary,
  icon,
  open,
  onToggle,
  label,
  className,
  children,
}: {
  summary: ReactNode
  icon?: ReactNode
  open: boolean
  onToggle(): void
  label?: string
  className?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <div className={['h-disclosure', className].filter(Boolean).join(' ')}>
      <button type="button" className="h-row h-disclosure-head" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={label} onClick={onToggle}>
        {icon}
        <span className="h-disclosure-summary">{summary}</span>
        <Icon name="chevron" size={12} className="h-disclosure-chevron" />
      </button>
      {open && (
        <div id={id} className="h-disclosure-body">
          {children}
        </div>
      )}
    </div>
  )
}

/** Turning arc for work in progress. Still when motion is turned down. */
export function Spinner({ size = 14 }: { size?: number }) {
  return <Icon name="loader" size={size} className="h-spinner" />
}

// -- Menu ------------------------------------------------------------------------

export interface MenuItem {
  label: string
  icon?: IconName
  hint?: string
  /** A second, quieter line under the label (a vault's folder). Search finds it too */
  detail?: string
  /** The shortcut that does the same, as commands write it ("Mod-d"). Shown on the right, the way this device writes it */
  hotkey?: string
  /** A setting the row turns on and off. It shows a switch, and the menu stays open when it's pressed */
  checked?: boolean
  /** Other words a search should find it by */
  keywords?: string
  danger?: boolean
  disabled?: boolean
  /** Used now and then (exports, slides). On a phone these fold under one "More actions" row, so the menu isn't a wall of rows. Search still finds them */
  rare?: boolean
  /** The menu stays open when it's pressed (it changes the menu itself) */
  stayOpen?: boolean
  onSelect(): void
}
export type MenuEntry = MenuItem | 'separator'

interface MenuProps {
  /** Element the menu is anchored to; focus returns there on close */
  anchor: HTMLElement | { x: number; y: number }
  items: MenuEntry[]
  label: string
  onClose(): void
  /** A field at the top that narrows the rows as you type. Its placeholder */
  search?: string
  /** Quiet lines under the rows, such as when the note was last edited */
  footer?: ReactNode
}

/** A phone, where a long menu fills the screen: touch, no hover, narrow */
const phoneMenu = () => typeof matchMedia === 'function' && matchMedia('(hover: none) and (pointer: coarse) and (max-width: 759px)').matches

/** No separator first, last or twice in a row (rows were taken out around it) */
function tidy(entries: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = []
  for (const e of entries) if (e !== 'separator' || (out.length && out[out.length - 1] !== 'separator')) out.push(e)
  while (out[out.length - 1] === 'separator') out.pop()
  return out
}

/** A row matches when every word typed starts a word of its label or keywords */
export function menuMatches(item: MenuItem, query: string): boolean {
  const words = `${item.label} ${item.detail ?? ''} ${item.keywords ?? ''}`.toLowerCase().split(/[^\p{L}\p{N}]+/u)
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((q) => words.some((w) => w.startsWith(q)))
}

export function Menu({ anchor, items, label, onClose, search, footer }: MenuProps) {
  const ref = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLInputElement>(null)
  const [pos, setPos] = useState<Pos | null>(null)
  const [query, setQuery] = useState('')
  const q = query.trim()
  // On a phone the rare rows wait under "More actions" until it's pressed
  const [moreOpen, setMoreOpen] = useState(false)
  const fold = !q && !moreOpen && phoneMenu() && items.some((i) => i !== 'separator' && i.rare)
  // "More actions" takes the first rare row's place, so Delete stays last
  const more: MenuItem = { label: 'More actions', icon: 'more', stayOpen: true, onSelect: () => setMoreOpen(true) }
  const firstRare = items.findIndex((i) => i !== 'separator' && i.rare)
  const folded: MenuEntry[] = fold ? tidy(items.flatMap((i, n) => (n === firstRare ? [more] : i !== 'separator' && i.rare ? [] : [i]))) : items
  // While searching, separators would only split a short list
  const shown = q ? items.filter((i): i is MenuItem => i !== 'separator' && menuMatches(i, q)) : folded
  const actionable = shown.filter((i): i is MenuItem => i !== 'separator' && !i.disabled)

  const place = () => {
    const menu = ref.current
    if (!menu) return
    const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y }
    const w = menu.offsetWidth
    // What's on screen: above a phone's keyboard too
    const v = visibleViewport()
    // Taller than the room above or below its button: it takes the bigger side and scrolls, never covering the button
    const room = Math.floor(Math.max(v.bottom - r.bottom, r.top - v.top)) - 12
    if (anchor instanceof HTMLElement) menu.style.maxHeight = menu.scrollHeight + menu.offsetHeight - menu.clientHeight > room ? `${room}px` : ''
    const h = menu.offsetHeight
    let left = anchor instanceof HTMLElement ? r.right - w : r.left
    let top = r.bottom + 4
    if (left < v.left + 8) left = Math.max(v.left + 8, r.left)
    if (left + w > v.right - 8) left = v.right - w - 8
    if (top + h > v.bottom - 8) top = Math.max(v.top + 8, Math.min(r.top - h - 4, v.bottom - h - 8))
    setPos(samePos({ left, top, above: top < r.top }))
  }
  // Runs on these dependencies only, on purpose
  useLayoutEffect(place, [anchor])
  useFloating(ref, place)

  // Focus the search field, or the first item, once the menu is visible (a hidden element can't take focus)
  useEffect(() => {
    if (!pos) return
    // A tap on a phone doesn't open the keyboard over the menu just to show it: the field is there to tap. From the keyboard, it takes focus
    if (field.current && !touchFirst()) field.current.focus()
    else ref.current?.querySelector<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')?.focus()
  }, [pos])

  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const prev = anchor instanceof HTMLElement ? anchor : (document.activeElement as HTMLElement | null)
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      if (ref.current?.contains(t)) return
      closeRef.current()
      // Pressing the button that opened the menu closes it, and its click must not open it again
      if (anchor instanceof HTMLElement && anchor.contains(t)) swallowClick(anchor)
    }
    // One menu at a time: menus at the caret (slash, suggestions) close when this opens
    dispatchEvent(new Event('hatch:menu-open'))
    // The button that opened it shows as pressed while it's open, like any menu button. MenuButton sets this itself
    const marks = anchor instanceof HTMLElement && !anchor.hasAttribute('aria-expanded')
    if (marks) anchor.setAttribute('aria-expanded', 'true')
    addEventListener('pointerdown', onDown, true)
    return () => {
      removeEventListener('pointerdown', onDown, true)
      if (marks) anchor.removeAttribute('aria-expanded')
      if (prev?.isConnected) prev.focus()
    }
  }, [anchor])

  const rows = () => [...ref.current!.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])')]
  const move = (dir: 1 | -1 | 'first' | 'last') => {
    const els = rows()
    const i = els.indexOf(document.activeElement as HTMLElement)
    // Up from the first row goes back to the search field
    if (field.current && dir === -1 && i <= 0) {
      field.current.focus()
      return
    }
    const next = dir === 'first' ? 0 : dir === 'last' ? els.length - 1 : i < 0 ? (dir === 1 ? 0 : els.length - 1) : (i + dir + els.length) % els.length
    els[next]?.focus()
  }
  const choose = (item: MenuItem) => {
    if (item.disabled) return
    // A switch flips in place, so you can see it change. "More actions" opens in place too
    if (item.checked === undefined && !item.stayOpen) onClose()
    item.onSelect()
  }

  const list = shown.map((item, i) =>
    item === 'separator' ? (
      <div key={i} role="separator" className="h-menu-sep" />
    ) : (
      <div
        key={item.label}
        role="menuitem"
        {...(item.checked !== undefined && { role: 'menuitemcheckbox', 'aria-checked': item.checked })}
        tabIndex={-1}
        aria-disabled={item.disabled || undefined}
        aria-keyshortcuts={item.hotkey ? hotkeyAria(item.hotkey) : undefined}
        className={`h-menu-item ${item.danger ? 'danger' : ''} ${item.detail ? 'has-detail' : ''} ${q && item === actionable[0] ? 'first-match' : ''}`}
        onClick={() => choose(item)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            e.stopPropagation()
            choose(item)
          }
        }}
      >
        {item.icon ? <Icon name={item.icon} size={15} /> : <span className="h-menu-pad" />}
        {item.detail ? (
          <span className="h-menu-label">
            {item.label}
            <span className="h-menu-detail">{item.detail}</span>
          </span>
        ) : (
          <span className="h-menu-label">{item.label}</span>
        )}
        {item.hint && <span className="h-menu-hint">{item.hint}</span>}
        {item.hotkey && (
          <span className="h-menu-hint h-menu-keys">
            <Keys hotkey={item.hotkey} />
          </span>
        )}
        {item.checked !== undefined && (
          <span className="h-switch h-menu-switch" aria-hidden="true">
            <span className="h-switch-thumb" />
          </span>
        )}
      </div>
    ),
  )

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const inField = e.target === field.current
    // Keys that go to an input method's list of candidates are not for the menu
    if (inField && isImeKey(e)) return
    if (e.key === 'ArrowDown') move(1)
    else if (e.key === 'ArrowUp') move(-1)
    else if (e.key === 'Home' && !inField) move('first')
    else if (e.key === 'End' && !inField) move('last')
    else if (e.key === 'Escape' || e.key === 'Tab') onClose()
    else if (inField && e.key === 'Enter') {
      if (q && actionable[0]) choose(actionable[0])
    } else if (!inField && e.key.length === 1 && /\S/.test(e.key) && !e.metaKey && !e.ctrlKey) {
      // With a search field, typing goes there. Without one, it jumps to the row
      if (field.current) {
        field.current.focus()
        return
      }
      rows()
        .find((el) => el.textContent?.toLowerCase().startsWith(e.key.toLowerCase()))
        ?.focus()
    } else return
    e.preventDefault()
  }
  const shell = {
    ref,
    className: `h-menu ${search ? 'has-search' : ''}`,
    'aria-label': label,
    'data-side': pos?.above ? 'above' : undefined,
    style: pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' as const },
    onKeyDown,
  }
  const body = (
    <>
      {search && (
        <div className="h-menu-search">
          <Icon name="search" size={14} />
          <input
            ref={field}
            className="h-input sm"
            type="text"
            value={query}
            placeholder={search}
            aria-label={search}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      )}
      {search ? (
        <div role="menu" aria-label={label}>
          {list}
        </div>
      ) : (
        list
      )}
      {actionable.length === 0 && <div className="h-menu-empty">{q ? 'Nothing matches' : 'No actions'}</div>}
      {footer && <div className="h-menu-footer">{footer}</div>}
    </>
  )
  // With a search field the menu is the list under it (a menu holds only its items), inside a group with the field
  return createPortal(
    search ? (
      <div role="group" {...shell}>
        {body}
      </div>
    ) : (
      <div role="menu" {...shell}>
        {body}
      </div>
    ),
    document.body,
  )
}

/** A button that opens a menu. */
export function MenuButton({
  label,
  icon = 'more',
  items,
  className = 'h-icon-btn',
  search,
  footer,
  hotkey,
  tooltip,
}: {
  label: string
  icon?: IconName
  items: () => MenuEntry[]
  className?: string
  search?: string
  footer?: () => ReactNode
  hotkey?: string
  /** Shorter text for the tooltip than the label, when the label names something long (a note) */
  tooltip?: string
}) {
  const [open, setOpen] = useState<HTMLElement | null>(null)
  return (
    <>
      <button type="button" className={className} aria-label={label} aria-haspopup="menu" aria-expanded={!!open} {...tipProps(tooltip, hotkey)} onClick={(e) => setOpen(open ? null : e.currentTarget)}>
        <Icon name={icon} />
      </button>
      {open && <Menu anchor={open} items={items()} label={label} search={search} footer={footer?.()} onClose={() => setOpen(null)} />}
    </>
  )
}

// -- Dialog ------------------------------------------------------------------------

interface DialogProps {
  open: boolean
  onClose(): void
  title: string
  /** Visually hide the title (still the accessible name) */
  hideTitle?: boolean
  className?: string
  children: ReactNode
  role?: 'dialog' | 'alertdialog'
  describedBy?: string
  /** A × in the top corner, for dialogs without a Cancel or Done of their own */
  closeButton?: boolean
}

/**
 * What had focus as a dialog opens. Safari on a Mac doesn't focus a button it's
 * clicked on, so with nothing focused it's the control that was just pressed.
 */
function opener(): HTMLElement | null {
  const at = document.activeElement as HTMLElement | null
  return at && at !== document.body ? at : (pressedControl() ?? at)
}

/** Native <dialog>: top layer, inert background and Esc for free. */
export function Dialog({ open, onClose, title, hideTitle, className = '', children, role = 'dialog', describedBy, closeButton }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const returnTo = useRef<HTMLElement | null>(null)
  const wasOpen = useRef(false)

  // Remember the opener before the dialog renders, and return focus to it
  // after it closes (the dialog element is gone by then, so do it here).
  if (open && !wasOpen.current) returnTo.current = opener()
  useEffect(() => {
    if (open) {
      const d = ref.current
      if (d && !d.open) {
        d.showModal()
        // showModal focuses the first control. Start on the control marked
        // data-autofocus (Cancel, in a confirm), else the first field to type
        // in (a dialog with a field is there to be typed in), else the surface.
        // The dialog is still moving into place, and opens at its top: focus without a scroll
        ;(d.querySelector<HTMLElement>('[data-autofocus]') ?? d.querySelector<HTMLElement>('input:not([type=hidden], [type=checkbox], [type=radio], :disabled), textarea:not(:disabled)') ?? d).focus({
          preventScroll: true,
        })
      }
    } else if (wasOpen.current) {
      const back = returnTo.current
      returnTo.current = null
      if (back?.isConnected) requestAnimationFrame(() => back.focus())
    }
    wasOpen.current = open
  }, [open])

  if (!open) return null
  return (
    <dialog
      ref={ref}
      tabIndex={-1}
      className={`h-dialog ${className}`}
      role={role}
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      onClose={() => {
        if (open) onClose()
      }}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose()
      }}
    >
      <h2 id={titleId} className={hideTitle ? 'sr-only' : 'h-dialog-title'}>
        {title}
      </h2>
      {closeButton && (
        <button type="button" className="h-icon-btn h-dialog-close" aria-label="Close" onClick={onClose}>
          <Icon name="x" size={14} />
        </button>
      )}
      {children}
    </dialog>
  )
}

/** Confirm a destructive action. Resolves on choice. */
export function Confirm({
  open,
  title,
  body,
  action,
  onResult,
  tone = 'danger',
}: {
  open: boolean
  title: string
  body: string
  action: string
  onResult(ok: boolean): void
  tone?: 'danger' | 'primary'
}) {
  const bodyId = useId()
  return (
    <Dialog open={open} onClose={() => onResult(false)} title={title} role="alertdialog" describedBy={bodyId} className="h-confirm">
      <p id={bodyId} className="h-confirm-body">
        {body}
      </p>
      <div className="h-confirm-actions">
        <button type="button" className="h-btn" data-autofocus onClick={() => onResult(false)}>
          Cancel
        </button>
        <button type="button" className={`h-btn ${tone}`} onClick={() => onResult(true)}>
          {action}
        </button>
      </div>
    </Dialog>
  )
}

// -- Range ----------------------------------------------------------------------------

/** A slider: a quiet track, the chosen part filled, and a round thumb */
export function Range({ value, min, max, step = 1, onChange, label, id }: { value: number; min: number; max: number; step?: number; onChange(v: number): void; label?: string; id?: string }) {
  const fill = max > min ? ((value - min) / (max - min)) * 100 : 0
  return (
    <input
      id={id}
      type="range"
      className="h-range"
      min={min}
      max={max}
      step={step}
      value={value}
      aria-label={label}
      style={{ '--h-range-fill': `${fill}%` } as React.CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  )
}

// -- Switch ---------------------------------------------------------------------------

export function Switch({ checked, onChange, label, id, describedBy }: { checked: boolean; onChange(v: boolean): void; label: string; id?: string; describedBy?: string }) {
  return (
    <button type="button" id={id} role="switch" aria-checked={checked} aria-label={label} aria-describedby={describedBy} className="h-switch" onClick={() => onChange(!checked)}>
      <span className="h-switch-thumb" />
    </button>
  )
}

/** A switch with its label and an optional line of help beside it */
export function SwitchRow({ checked, onChange, label, description, className }: { checked: boolean; onChange(v: boolean): void; label: string; description?: React.ReactNode; className?: string }) {
  const id = useId()
  return (
    <div className={className ? `h-setting ${className}` : 'h-setting'}>
      <div className="h-setting-text">
        <span className="h-setting-label" aria-hidden="true">
          {label}
        </span>
        {description && (
          <p className="h-setting-desc" id={`${id}-desc`}>
            {description}
          </p>
        )}
      </div>
      <Switch checked={checked} onChange={onChange} label={label} describedBy={description ? `${id}-desc` : undefined} />
    </div>
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange(v: T): void; label: string }) {
  return (
    <div className="h-segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          type="button"
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          tabIndex={value === o.value ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => {
            const i = options.findIndex((x) => x.value === value)
            if (e.key === 'ArrowRight' || e.key === 'ArrowDown') onChange(options[(i + 1) % options.length]!.value)
            else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') onChange(options[(i - 1 + options.length) % options.length]!.value)
            else return
            e.preventDefault()
            const group = e.currentTarget.parentElement
            requestAnimationFrame(() => group?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus())
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Mount a plugin's DOM renderer into React. */
export function DomSlot({ render, className, deps = [] }: { render: (el: HTMLElement) => void | (() => void); className?: string; deps?: unknown[] }) {
  const ref = useRef<HTMLDivElement>(null)
  // Before paint, so a panel never shows up empty for a frame
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let cleanup: void | (() => void)
    try {
      cleanup = render(el)
    } catch (e) {
      el.textContent = `This panel failed to load: ${e instanceof Error ? e.message : String(e)}`
    }
    return () => {
      try {
        cleanup?.()
      } catch {}
      el.replaceChildren()
    }
    // Runs on these dependencies only, on purpose
  }, deps)
  return <div ref={ref} className={className} />
}

/**
 * A shortcut as keycaps, one per key, the same everywhere (menus, the palette,
 * Settings, tooltips): "⇧ ⌘ G" on a Mac, "Ctrl + Shift + G" elsewhere.
 * `isMac` follows the device when it's left out
 */
export function Keys({ hotkey, isMac = isMacDevice }: { hotkey: string; isMac?: boolean }) {
  const keys = hotkeyKeys(hotkey, isMac)
  return (
    <span className="h-keys" aria-hidden>
      {keys.map((k, i) => (
        <Fragment key={i}>
          {i > 0 && !isMac && <span className="h-keys-plus">+</span>}
          <kbd>{k}</kbd>
        </Fragment>
      ))}
    </span>
  )
}

// -- Popover -----------------------------------------------------------------------

/** A small panel under a button. Escape or a click outside closes it, and focus goes back to the button. The page holds still while it is open. */
export function Popover({ anchor, label, onClose, children, className = '' }: { anchor: HTMLElement; label: string; onClose(): void; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<Pos | null>(null)
  const place = () => {
    const el = ref.current
    if (!el) return
    const r = anchor.getBoundingClientRect()
    const w = el.offsetWidth
    const h = el.offsetHeight
    const v = visibleViewport()
    let left = Math.min(r.left, v.right - w - 8)
    if (left < v.left + 8) left = v.left + 8
    let top = r.bottom + 6
    if (top + h > v.bottom - 8) top = Math.max(v.top + 8, r.top - h - 6)
    setPos(samePos({ left, top, above: top < r.top }))
  }
  // Runs on these dependencies only, on purpose
  useLayoutEffect(place, [anchor])
  useFloating(ref, place)
  // Focus moves in once, when it first shows: moving later (a resize) must not pull focus back
  const focused = useRef(false)
  useEffect(() => {
    if (!pos || focused.current) return
    focused.current = true
    // What the popover marks to start on (a date picker's day), else its first field or button
    const el = ref.current
    ;(el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>('input, select, textarea, button'))?.focus()
  }, [pos])
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node
      // Menus opened from inside the popover live in their own portal
      if (!ref.current?.contains(t) && !anchor.contains(t) && !(t instanceof Element && t.closest('.h-menu'))) closeRef.current()
    }
    addEventListener('pointerdown', onDown, true)
    return () => {
      removeEventListener('pointerdown', onDown, true)
      if (anchor.isConnected) anchor.focus()
    }
  }, [anchor])
  return createPortal(
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      className={`h-popover ${className}`}
      data-side={pos?.above ? 'above' : undefined}
      style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onClose()
        }
      }}
    >
      {children}
    </div>,
    document.body,
  )
}
