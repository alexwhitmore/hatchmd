/**
 * Hatch's shared controls, for code that builds DOM by hand: plugins, the
 * editor's toolbars and anything else outside React.
 *
 * Each builder makes exactly the markup, classes and ARIA of its React twin in
 * `packages/app/src/components/ui.tsx`, so one set of CSS draws both and hover,
 * press and focus look the same everywhere. `packages/app/src/controls.test.ts`
 * holds the two to that, and fails on a control made any other way.
 *
 * Need something these don't do? Add a variant or a flag here and in the React
 * component. Never style a new control beside them (see docs/design-rules.md).
 */
import { type IconName, iconSvg } from '@hatch/icons'
import { hotkeyAria } from './tooltip.ts'

export { iconSvg, type IconName }
export { hotkeyAria, installTooltips, shortcutKeys, tipFor } from './tooltip.ts'
export { eventHotkey, eventKey, hotkeyKeys, hotkeyText, isMacDevice, isModifierKey, keyLabel, keysElement, matchHotkey, normalizeHotkey, parseHotkey, type ParsedHotkey } from './hotkeys.ts'
export { installInputModality, pressedControl } from './modality.ts'
export { fitTextarea, needsAutosize } from './autosize.ts'
export { isImeKey } from './ime.ts'
export { installKeyboardWatch, keyboardState, onViewportChange, reportKeyboard, reportKeyboardBar, touchFirst, type ViewportBox, visibleViewport } from './viewport.ts'

/** What every builder takes besides its own options */
export interface ControlOptions {
  /** Extra classes: hooks for layout and tests, never a new look */
  className?: string
  /** Tooltip, Hatch's own (see tooltip.ts), never the browser's. Icon buttons and swatches use their label when this is left out */
  title?: string
  disabled?: boolean
  onClick?: (e: MouseEvent) => void
  /** Any other attributes, such as `aria-controls` or `data-*` */
  attrs?: Record<string, string>
  /** The press never takes focus from where it is (the caret stays in the editor) */
  keepFocus?: boolean
}

const cls = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(' ')

function apply<E extends HTMLElement>(el: E, o: ControlOptions): E {
  if (o.title) el.setAttribute('data-tip', o.title)
  if (o.disabled) (el as unknown as HTMLButtonElement).disabled = true
  for (const [k, v] of Object.entries(o.attrs ?? {})) el.setAttribute(k, v)
  if (o.keepFocus) el.addEventListener('mousedown', (e) => e.preventDefault())
  if (o.onClick) el.addEventListener('click', o.onClick as EventListener)
  return el
}

/** An icon as an element, drawn the same as the React `Icon` */
export function icon(name: IconName, size = 16, className = ''): Element {
  const t = document.createElement('template')
  t.innerHTML = iconSvg(name, size, className)
  return t.content.firstChild as Element
}

// -- Button ------------------------------------------------------------------------

/** Options for {@link button} */
export interface ButtonOptions extends ControlOptions {
  label: string
  variant?: 'default' | 'primary' | 'accent' | 'flat' | 'ghost' | 'danger' | 'on-image'
  size?: 'sm' | 'md' | 'lg'
  /** Shown before the label */
  icon?: IconName
  /** Busy: the label stays, a spinner shows after it, and presses do nothing */
  loading?: boolean
  /** The accessible name, when it should say more than the label */
  ariaLabel?: string
  type?: 'button' | 'submit'
}

/**
 * The one button (`.h-btn`), the twin of the React `Button`. Use
 * {@link setLoading} while its work runs, never a swapped label.
 */
export function button(o: ButtonOptions): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = o.type ?? 'button'
  b.className = cls('h-btn', o.variant && o.variant !== 'default' && o.variant, o.size && o.size !== 'md' && o.size, o.className)
  if (o.ariaLabel) b.setAttribute('aria-label', o.ariaLabel)
  if (o.icon) b.append(icon(o.icon, 14))
  b.append(o.label)
  // A busy button ignores presses, before any other listener hears them
  b.addEventListener(
    'click',
    (e) => {
      if (b.getAttribute('aria-busy') !== 'true') return
      e.preventDefault()
      e.stopImmediatePropagation()
    },
    true,
  )
  apply(b, o)
  if (o.loading) setLoading(b, true)
  return b
}

/** Mark a {@link button} busy or done. It keeps its label and its focus */
export function setLoading(b: HTMLButtonElement, loading: boolean): void {
  const spinner = b.querySelector('.h-spinner')
  if (loading) {
    b.setAttribute('aria-disabled', 'true')
    b.setAttribute('aria-busy', 'true')
    if (!spinner) b.append(icon('loader', 14, 'h-spinner'))
  } else {
    b.removeAttribute('aria-disabled')
    b.removeAttribute('aria-busy')
    spinner?.remove()
  }
}

/** Options for {@link iconButton} */
export interface IconButtonOptions extends ControlOptions {
  /** The accessible name, and the tooltip unless `title` says it shorter */
  label: string
  icon: IconName
  /** The shortcut that does the same, as commands write it ("Mod-Shift-o"). Shown in the tooltip and set as `aria-keyshortcuts` */
  hotkey?: string
  /** `sm` is 26px for toolbars and tight rows. `xs` is 22px, for a button inside a row, so the row's hover shows around it. The default is 30px */
  size?: 'xs' | 'sm' | 'md'
  /** The icon's size in pixels. 16 by default, 14 in a small button */
  iconSize?: number
  /** A toggle: sets `aria-pressed`. Change it later with {@link setPressed} */
  pressed?: boolean
  /** `raised` is lit like a button, for one that floats over content (the copy button on code). `nested` sits inside a chip or a hovered row and hovers a step darker than it. `on-image` reads on a photo or a scrim */
  variant?: 'plain' | 'raised' | 'nested' | 'on-image'
  /** Opens a menu or a dialog: sets `aria-haspopup` and `aria-expanded="false"` */
  popup?: 'menu' | 'dialog'
}

/** A button that is only an icon (`.h-icon-btn`), named for screen readers and with a tooltip */
export function iconButton(o: IconButtonOptions): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = cls('h-icon-btn', (o.size === 'sm' || o.size === 'xs') && 'sm', o.size === 'xs' && 'xs', o.variant && o.variant !== 'plain' && o.variant, o.className)
  b.setAttribute('aria-label', o.label)
  if (o.title && o.title !== o.label) b.setAttribute('data-tip', o.title)
  if (o.hotkey) b.setAttribute('aria-keyshortcuts', hotkeyAria(o.hotkey))
  if (o.popup) {
    b.setAttribute('aria-haspopup', o.popup)
    b.setAttribute('aria-expanded', 'false')
  }
  if (o.pressed !== undefined) b.setAttribute('aria-pressed', String(o.pressed))
  b.append(icon(o.icon, o.iconSize ?? (o.size === 'sm' || o.size === 'xs' ? 14 : 16)))
  return apply(b, { ...o, title: undefined })
}

/** Turn a toggle {@link iconButton} on or off */
export function setPressed(b: HTMLElement, pressed: boolean): void {
  b.setAttribute('aria-pressed', String(pressed))
}

/** Swap the icon of an {@link iconButton} (copy turns into a check), keeping its size */
export function setIcon(b: HTMLElement, name: IconName): void {
  const old = b.querySelector('svg')
  const next = icon(name, Number(old?.getAttribute('width')) || 16)
  if (old) old.replaceWith(next)
  else b.prepend(next)
}

/** A quiet text button (`.h-ghost-btn`): nothing until hovered, for actions beside content. Add the class `danger` for one that is about to delete */
export function ghostButton(o: ControlOptions & { label: string; icon?: IconName; ariaLabel?: string }): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = cls('h-ghost-btn', o.className)
  if (o.ariaLabel) b.setAttribute('aria-label', o.ariaLabel)
  if (o.icon) b.append(icon(o.icon, 14))
  b.append(o.label)
  return apply(b, o)
}

/** A button that reads as a link in running text (`.h-linkbtn`): it does something here, where a real link would go somewhere */
export function linkButton(o: ControlOptions & { label: string }): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = cls('h-linkbtn', o.className)
  b.append(o.label)
  return apply(b, o)
}

/**
 * A row in a list that does something when pressed (`.h-row`): a heading in
 * the outline, a tag, a linked note. The shared class gives the hover tint and
 * the focus outline. `className` lays out what is inside.
 */
export function row(o: ControlOptions & { children: (Node | string)[]; ariaLabel?: string }): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = cls('h-row', o.className)
  if (o.ariaLabel) b.setAttribute('aria-label', o.ariaLabel)
  b.append(...o.children)
  return apply(b, o)
}

/** A round color to pick (`.h-swatch`). `color` is any CSS color, usually a token: `var(--h-canvas-1)` */
export function swatch(o: ControlOptions & { label: string; color: string; pressed?: boolean }): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = cls('h-swatch', o.className)
  b.style.setProperty('--sw', o.color)
  b.setAttribute('aria-label', o.label)
  if (o.pressed !== undefined) b.setAttribute('aria-pressed', String(o.pressed))
  return apply(b, { ...o, title: undefined })
}

// -- Segmented -----------------------------------------------------------------------

/** A {@link segmented} control: the element, and a way to set what is chosen from outside */
export interface SegmentedControl<T extends string> {
  el: HTMLDivElement
  /** Show `value` as chosen. Does not call `onChange` */
  set(value: T): void
}

/**
 * A choice between a few options (`.h-segmented`), the twin of the React
 * `Segmented`: a radio group with one Tab stop, where the arrow keys choose.
 */
export function segmented<T extends string>(o: { label: string; options: { value: T; label: string }[]; value: T; onChange(value: T): void; className?: string }): SegmentedControl<T> {
  const el = document.createElement('div')
  el.className = cls('h-segmented', o.className)
  el.setAttribute('role', 'radiogroup')
  el.setAttribute('aria-label', o.label)
  let value = o.value
  const buttons = o.options.map((opt) => {
    const b = document.createElement('button')
    b.type = 'button'
    b.setAttribute('role', 'radio')
    b.append(opt.label)
    b.addEventListener('click', () => choose(opt.value))
    b.addEventListener('keydown', (e) => {
      const i = o.options.findIndex((x) => x.value === value)
      const n = o.options.length
      let next: number
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % n
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + n) % n
      else return
      e.preventDefault()
      choose(o.options[next]!.value)
      buttons[next]!.focus()
    })
    el.append(b)
    return b
  })
  const set = (v: T) => {
    value = v
    o.options.forEach((opt, i) => {
      buttons[i]!.setAttribute('aria-checked', String(opt.value === v))
      buttons[i]!.tabIndex = opt.value === v ? 0 : -1
    })
  }
  const choose = (v: T) => {
    if (v === value) return
    set(v)
    o.onChange(v)
  }
  set(value)
  return { el, set }
}

// -- Toolbar -------------------------------------------------------------------------

/**
 * A floating bar of buttons (`.h-toolbar`): the zoom buttons on the graph, the
 * toolbar over selected text. `sm` is the tight one for small icon buttons.
 * Whoever makes it places it.
 */
export function toolbar(o: { label: string; children?: (Node | string)[]; size?: 'sm' | 'md'; role?: 'toolbar' | 'group'; className?: string }): HTMLDivElement {
  const el = document.createElement('div')
  el.className = cls('h-toolbar', o.size === 'sm' && 'sm', o.className)
  el.setAttribute('role', o.role ?? 'toolbar')
  el.setAttribute('aria-label', o.label)
  el.append(...(o.children ?? []))
  return el
}

/** The thin line between groups of buttons in a {@link toolbar} */
export function toolbarSeparator(): HTMLSpanElement {
  const el = document.createElement('span')
  el.className = 'h-toolbar-sep'
  el.setAttribute('aria-hidden', 'true')
  return el
}

// -- Fields --------------------------------------------------------------------------

/** A text field (`.h-input`). Give it an `id` a label points at, or an `ariaLabel`. `sm` is 26px, for a toolbar */
export function input(o: { id?: string; value?: string; placeholder?: string; ariaLabel?: string; type?: string; size?: 'sm' | 'md'; className?: string } = {}): HTMLInputElement {
  const el = document.createElement('input')
  if (o.type) el.type = o.type
  el.className = cls('h-input', o.size === 'sm' && 'sm', o.className)
  if (o.id) el.id = o.id
  if (o.placeholder) el.placeholder = o.placeholder
  if (o.ariaLabel) el.setAttribute('aria-label', o.ariaLabel)
  if (o.value !== undefined) el.value = o.value
  return el
}

// -- Menu ----------------------------------------------------------------------------

/** Options for {@link menuItem} */
export interface MenuItemOptions {
  label: string
  icon?: IconName
  /** Quiet text on the right, usually the shortcut */
  hint?: string
  danger?: boolean
  disabled?: boolean
  onSelect(): void
  /** The press never takes focus from where it is */
  keepFocus?: boolean
}

/**
 * One row of a menu (`.h-menu-item` inside a `.h-menu` with `role="menu"`), as
 * the React `Menu` draws it. A click, Enter or Space selects it. The menu that
 * holds the rows opens, closes and moves focus between them.
 */
export function menuItem(o: MenuItemOptions): HTMLDivElement {
  const el = document.createElement('div')
  el.setAttribute('role', 'menuitem')
  el.tabIndex = -1
  if (o.disabled) el.setAttribute('aria-disabled', 'true')
  el.className = `h-menu-item ${o.danger ? 'danger' : ''}`
  if (o.icon) el.append(icon(o.icon, 15))
  else {
    const pad = document.createElement('span')
    pad.className = 'h-menu-pad'
    el.append(pad)
  }
  const label = document.createElement('span')
  label.className = 'h-menu-label'
  label.append(o.label)
  el.append(label)
  if (o.hint) {
    const hint = document.createElement('span')
    hint.className = 'h-menu-hint'
    hint.append(o.hint)
    el.append(hint)
  }
  if (o.keepFocus) el.addEventListener('mousedown', (e) => e.preventDefault())
  el.addEventListener('click', () => {
    if (!o.disabled) o.onSelect()
  })
  el.addEventListener('keydown', (e) => {
    if ((e.key !== 'Enter' && e.key !== ' ') || o.disabled) return
    e.preventDefault()
    o.onSelect()
  })
  return el
}

/** The line between groups of rows in a menu */
export function menuSeparator(): HTMLDivElement {
  const el = document.createElement('div')
  el.setAttribute('role', 'separator')
  el.className = 'h-menu-sep'
  return el
}
