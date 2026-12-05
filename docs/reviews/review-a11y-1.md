# Hatch web build: accessibility review 1 (WCAG 2.2 AA)

Audited 2026-11-28 against `http://localhost:4173/?e2e` with Chrome + Playwright + axe-core 4.x.
Viewports 1440x900 and 390x844, themes `hatch-light` and `hatch-dark`, plus 320x640 and 720x450 (1440 at 200% zoom).
Scripts live in `/tmp/a11y` (`axe_run.py`, `kb*.py`, `phone.py`, `p*.py`).

## Summary

The base is solid. Landmarks, tree semantics, the palette combobox, settings tabs, switches and radio groups all expose correct names and roles. Focus rings are visible in both themes (2px accent outline, offset 2px, verified on screenshots). No horizontal scroll at 320px or 200% zoom. Palette and settings dialogs are axe-clean in all 8 runs.

What fails is focus management and two editor widgets:

| # | Impact | Issue | WCAG |
|---|---|---|---|
| 1 | Critical | Popup menus never receive focus (Note actions, tree context menu) | 2.1.1, 2.4.3 |
| 2 | Serious | Closing Settings (Esc, Close, Done) drops focus to `<body>` | 2.4.3 |
| 3 | Serious | Task checkboxes have no `aria-checked` and no name on first render | 4.1.2 |
| 4 | Serious | Phone drawer: focus not moved in, background still focusable, Esc does not close, toggle has no state | 2.4.3, 4.1.2 |
| 8 | Serious | Slash menu hint text on the selected row is 4.34:1 | 1.4.3 |
| 5 | Moderate | Phone settings: focus goes into the off-screen pane, and stays on the hidden list after opening a page | 2.4.3, 2.4.11 |
| 6 | Moderate | Skip link moves focus to `<body>` and lands before the top bar | 2.4.1 |
| 7 | Moderate | Palette always returns focus to the editor, not the invoking control | 2.4.3 |
| 9 | Minor | Settings tabs ignore Home/End | APG (2.1.1 best practice) |
| 10 | Minor | Setting descriptions not linked to their controls | 1.3.1 |
| 11 | Minor | Vault button name does not start with its visible text (axe) | 2.5.3 |
| 12 | Minor | Theme gallery: 7 radios = 7 tab stops, no arrow keys | APG |

Passed and verified: tree arrows, Left to parent, Right into child, Home/End, `*`, typeahead, Enter opens note; Control+K opens the palette with focus in the input; Tab stays in the palette; Escape closes it; settings tabs Up/Down with roving tabindex; slash menu Up/Down/Enter/Escape with `aria-activedescendant`; no keyboard trap in the editor (Tab leaves from a paragraph; in lists, tables and code blocks Tab indents or moves by cell, and arrowing out then Tab works).

Target size (2.5.8): undersized targets are `.h-check` 16x16, `.h-switch` 32x18 and `.h-status-item` 70x20. All pass the spacing exception (no other target inside the 24px circle), so no failure. Raise switch height to 24px anyway if you touch the component.

axe noise (not reported): `region` and `scrollable-region-focusable` on `#h-slash-N`. The listbox is driven by `aria-activedescendant` from the editor, so it does not need its own focus.

---

## Critical

### 1. Popup menus never receive keyboard focus

- WCAG 2.1.1 Keyboard, 2.4.3 Focus Order
- Where: `packages/app/src/components/ui.tsx`, `Menu` (used by `MenuButton` "Note actions" in the top bar, and the tree context menu in `Sidebar.tsx`)
- Reproduce:
  1. Tab to "Note actions", press Enter. The menu appears, but `document.activeElement` stays on the button. ArrowDown does nothing. Escape does not close it (the menu `onKeyDown` never fires). The menu stays open until the button is pressed again.
  2. Focus a tree row, press Shift+F10 or the ContextMenu key. The "Welcome actions" menu renders, focus stays on the row, ArrowDown moves the tree, Escape jumps to the editor and leaves the menu open.
  3. Calling `.focus()` on the first `menuitem` after paint works, and then ArrowDown/Escape behave. So the bug is the timing.
- Cause: the `useLayoutEffect` calls `focus()` while the menu still has `style={{ visibility: 'hidden' }}` (`pos` is `null` on the first render). Browsers refuse focus on `visibility: hidden` elements. Every action in these menus (Copy as Markdown, Reveal in sidebar, Set icon, Delete) is unreachable by keyboard. Rename and Delete have tree shortcuts (F2, Del). The others have none.
- Fix: focus after the position is applied.

```tsx
// ui.tsx, Menu
useLayoutEffect(() => {
  const menu = ref.current!
  // ...measure exactly as now...
  setPos({ left, top })
}, [anchor])

useEffect(() => {
  if (!pos) return
  ref.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus()
}, [pos === null])   // runs once, after the visible render
```

  Also stop the focus-return cleanup from firing on every parent render: `onClose` is a new arrow on each render (`onClose={() => setMenu(null)}`), so the `[anchor, onClose]` effect re-runs and calls `prev.focus()`. Keep `onClose` in a ref:

```tsx
const closeRef = useRef(onClose); closeRef.current = onClose
useEffect(() => {
  const prev = anchor instanceof HTMLElement ? anchor : (document.activeElement as HTMLElement | null)
  const onDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) closeRef.current() }
  addEventListener('pointerdown', onDown, true)
  return () => { removeEventListener('pointerdown', onDown, true); prev?.focus?.() }
}, [anchor])
```

## Serious

### 2. Closing Settings loses focus

- WCAG 2.4.3 Focus Order
- Where: `packages/app/src/components/ui.tsx`, `Dialog`. Affects Settings and `Confirm` (delete note).
- Reproduce: Tab to the Settings button, press Enter, press Escape. Focus is `<body>`. Same with "Close settings" and "Done". Ctrl+, then close: same.
- Cause: when `open` turns false the component returns `null` first, so `ref.current` is gone. `d.close()` never runs, the `onClose` handler that restores focus never fires, and the unmount cleanup only runs when the parent unmounts (Settings is always mounted).
- Fix: tie restore to the `open` effect.

```tsx
useLayoutEffect(() => {
  if (!open) return
  const d = ref.current!
  returnTo.current = document.activeElement as HTMLElement | null
  if (!d.open) d.showModal()
  return () => {
    const t = returnTo.current
    requestAnimationFrame(() => { if (t?.isConnected) t.focus() })
  }
}, [open])
```

  Then drop the old `useEffect(() => () => returnTo.current?.focus?.(), [])` and the `returnTo.current?.focus?.()` in `onClose`. For `Confirm` after a delete, the row is gone, so fall back to the tree (`dispatchEvent(new Event('hatch:focus-tree'))`) when `!t.isConnected`.

### 3. Task checkboxes: no state and no name until toggled

- WCAG 4.1.2 Name, Role, Value (axe `aria-required-attr` critical, `aria-toggle-field-name` serious; all 18 runs that show a note)
- Where: `packages/editor/src/core.ts` ~L265, `list_item` node view, `.h-check[role="checkbox"]`
- Reproduce: open `Projects/Cabin.md`. The three tasks under "Open questions" expose `role=checkbox` with no `aria-checked` and no name. "Pick a region" is checked visually but announced as a plain checkbox. `aria-checked` is set only in `update()`, never on creation.
- Fix:

```ts
let n = 0 // module scope
// in list_item nodeView, when creating the box:
const bodyId = `h-task-${++n}`
box.setAttribute('role', 'checkbox')
box.setAttribute('aria-checked', String(!!node.attrs.checked))
box.setAttribute('aria-labelledby', bodyId)
content = document.createElement('div')
content.className = 'h-task-body'
content.id = bodyId
```

  Keyboard toggling already exists (Mod+Enter in the item), so the box itself can stay out of the tab order. Add `aria-keyshortcuts="Control+Enter"` (Meta on Mac) on the box so it is discoverable.

### 4. Phone drawer focus and state

- WCAG 2.4.3 Focus Order, 4.1.2 Name, Role, Value
- Where: `components/Chrome.tsx` (`.h-sidebar-toggle`), `components/Sidebar.tsx` (`aside.h-sidebar`, `.h-scrim`), `store.ts` `toggleSidebar`
- Reproduce at 390x844: open Cabin, Tab to "Toggle sidebar", press Enter.
  1. Focus stays on the toggle. The next Tab goes to Search, Note actions, the editor, all behind the scrim. The drawer is only reached by tabbing past the end of the page.
  2. Escape does not close the drawer (`sidebarOpen` stays `true`).
  3. The toggle has no `aria-expanded`, at any width.
- Fix:

```tsx
// Chrome.tsx
<button className="h-icon-btn h-sidebar-toggle" aria-expanded={sidebarOpen} aria-controls="h-sidebar" ...>

// Sidebar.tsx
<aside id="h-sidebar" ... onKeyDown={(e) => {
  if (e.key === 'Escape' && isMobile()) { store.toggleSidebar(false); document.querySelector<HTMLElement>('.h-sidebar-toggle')?.focus() }
}}>
useEffect(() => {
  if (open && isMobile()) focusRow(active ?? rows[0]!.node.path)
}, [open])

// App.tsx: make the page behind the drawer inert on phones
<main className="h-main" id="h-main" {...(kind === 'mobile' && sidebarOpen ? { inert: true } : {})}>
```

  The tree already handles Escape (it focuses the editor). On mobile, run the close branch first in `onKeyDown` (`if (isMobile()) { store.toggleSidebar(false); ... }`).

### 8. Slash menu hint contrast on the selected row

- WCAG 1.4.3 Contrast (Minimum)
- Where: `packages/plugins/src/plugins.css`, `.h-slash-hint`
- Reproduce: in the editor type `/`. The selected row's hint (`#h-slash-N-text > .h-slash-hint`) is #686873 on #e4e4e9 (light) and #8b8b95 on #28282d (dark), both 4.34:1 at 12px. Unselected rows pass.
- Fix:

```css
.h-slash-item[aria-selected='true'] .h-slash-hint {
  color: var(--h-text-muted);
}
```

## Moderate

### 5. Phone settings: focus in the hidden pane

- WCAG 2.4.3 Focus Order, 2.4.11 Focus Not Obscured (Minimum)
- Where: `components/Settings.tsx` (`.h-settings-nav`, `section.h-settings-page`), `app.css` ~L1730-1765
- Reproduce at 320x640 (also 720x450, i.e. 200% zoom):
  1. Open Settings. Focus is on "Done". Shift+Tab goes into the off-screen page (`transform: translateX(320px)`, not inert): theme radios get focus and the dialog scrolls sideways, leaving half of each pane on screen.
  2. Focus the "Appearance" tab and press Enter. The page slides over, but focus stays on the now-covered tab. The next Tab goes to "Back to settings".
- Fix:

```tsx
const pageOpen = narrow && !!phonePage
<nav className="h-settings-nav" {...(pageOpen ? { inert: true } : {})}>
<section className="h-settings-page" {...(narrow && !phonePage ? { inert: true } : {})}>

const backRef = useRef<HTMLButtonElement>(null)
useEffect(() => {
  if (!narrow) return
  if (phonePage) requestAnimationFrame(() => backRef.current?.focus())
  else requestAnimationFrame(() => document.getElementById(`set-tab-${current.id}`)?.focus())
}, [phonePage])
// <button ref={backRef} className="h-icon-btn h-settings-back" ...>
```

### 6. Skip link does not move focus to the note

- WCAG 2.4.1 Bypass Blocks
- Where: `packages/app/src/App.tsx` L86 (`<a href="#h-main">`) and L96 (`<main id="h-main">`)
- Reproduce: load, Tab (the skip link shows with a ring), press Enter. `activeElement` is `<body>`. The next Tab goes to "Toggle sidebar", because `#h-main` contains the top bar, not the note.
- Fix: skip to the editor.

```tsx
<a href="#h-main" className="h-skip" onClick={(e) => {
  e.preventDefault()
  if (store.editor) store.editor.view.focus()
  else document.getElementById('h-main')?.focus()
}}>Skip to note</a>
<main className="h-main" id="h-main" tabIndex={-1} ...>
```

  Add `.h-main:focus { outline: none }`, because the main region only takes focus programmatically.

### 7. Palette always sends focus to the editor

- WCAG 2.4.3 Focus Order
- Where: `store.ts` L353 `closePalette()`, `components/CommandPalette.tsx`
- Reproduce: focus a tree row (or the sidebar Search button), press Control+K, press Escape. Focus lands in the editor, not on the row or button.
- Fix: remember the opener and restore it on dismiss. Focus the editor only when an item was chosen.

```ts
// store.ts
private paletteReturn: HTMLElement | null = null
openPalette(query = '') {
  this.paletteReturn = document.activeElement as HTMLElement | null
  this.set({ paletteOpen: true, paletteQuery: query })
}
closePalette(restore = true) {
  this.set({ paletteOpen: false })
  const t = this.paletteReturn
  if (restore && t?.isConnected && t !== document.body) t.focus()
  else this.editor?.view.focus()
}
```

  In `CommandPalette.choose`, call `store.closePalette(false)` before `item.run()`.

## Minor

### 9. Settings tabs: no Home/End

- APG tabs pattern (supports 2.1.1)
- Where: `components/Settings.tsx` ~L67, tab `onKeyDown`
- Reproduce: focus the "Editor" tab, press End. Nothing happens. Home: nothing.
- Fix:

```ts
const next =
  e.key === 'ArrowDown' ? tabs[(i + 1) % tabs.length]
  : e.key === 'ArrowUp' ? tabs[(i - 1 + tabs.length) % tabs.length]
  : e.key === 'Home' ? tabs[0]
  : e.key === 'End' ? tabs[tabs.length - 1]
  : null
```

### 10. Setting descriptions not linked to controls

- WCAG 1.3.1 Info and Relationships
- Where: `components/Settings.tsx` `Row` (~L104). `descId` is set on the `<p>` but nothing references it. Examples: "Text size" says "16px. Applies to note text only." The plugin switches ("Slash commands enabled") have their descriptions only as nearby text.
- Fix: pass the id to the control.

```tsx
function Row({ label, description, control, htmlFor }: ...) {
  const descId = useId()
  // ...
  <div className="h-setting-control">
    {isValidElement(control) && description ? cloneElement(control, { 'aria-describedby': descId }) : control}
  </div>
}
```

  `Switch` and `Segmented` need to forward `aria-describedby` to the `button` or `radiogroup`. Do the same in the plugin rows in `Plugins()` (~L320): `aria-describedby` on the switch, pointing at the description `<p>`.

### 11. Vault button: accessible name does not start with visible text

- WCAG 2.5.3 Label in Name (axe `label-content-name-mismatch`, desktop and phone drawer)
- Where: `components/Sidebar.tsx` L158, `.h-vault`
- Reproduce: the visible text is "D Demo vault". The name is "Vault: Demo vault. Open another vault".
- Fix: drop `aria-label` and let the content name it, with the extra action text hidden visually:

```tsx
<button className="h-vault no-drag" title={location} onClick={() => store.pickVault()}>
  <span className="h-vault-mark" aria-hidden>{name[0]}</span>
  <span>{name}</span>
  <span className="sr-only">, open another vault</span>
</button>
```

### 12. Theme gallery radios are each a tab stop

- APG radio group pattern
- Where: `components/Settings.tsx` `ThemeGallery` (~L162)
- Reproduce: on the Appearance tab, Tab moves through all 7 theme cards one by one. Arrow keys do nothing. The Mode `Segmented` control right above does this correctly, so the two radio groups behave differently.
- Fix: reuse the `Segmented` approach. Set `tabIndex={pref === t.id ? 0 : -1}` (or 0 on the first card when `pref === 'system'`). Add `onKeyDown` so ArrowRight/ArrowDown and ArrowLeft/ArrowUp call `store.setTheme(next.id)` and focus the next card.
