# Hatch design review 2

Scope: the 11 screenshots in `/tmp/claude-0/shots2/`, plus `app.css`, `editor.css`, `plugins.css`, `theme/src/index.ts` and the components. Current state only.

## Verdict

Hatch now beats Obsidian on the things people see in the first ten seconds: the cover plus icon page header, a calm type scale (the Paper serif theme is excellent), tables with rounded corners and right-aligned tabular numbers, a command palette with fuzzy-match highlighting and a hint footer, and a settings modal with real theme preview cards. Obsidian has none of that polish out of the box. What still reads as unfinished is the seams. A grey shadow smear sits in the top-left corner of every screen. On phone, the drawer slides under the top bar and hides the vault header. The status bar and sidebar footer form two bands of different heights that don't line up. Focus rings flash on dialogs opened by mouse or tap. The page header reserves blank space for hover controls. These are all small, but together they are why it looks like a very good beta and not like Linear.

---

## The 12 fixes, ranked

### 1. Kill the shadow smear in the top-left corner (every screenshot)

The skip link sits at `top: -40px` but carries `--h-shadow-lg` (`0 16px 40px`), so about 50px of shadow bleeds into the viewport over the vault name. You can see it in all 11 shots, phone included.

```css
/* app.css */
.h-skip {
  top: 8px;
  transform: translateY(calc(-100% - 16px));
  box-shadow: none;
}
.h-skip:focus {
  transform: none;
  box-shadow: var(--h-shadow-lg);
}
```

Why: it is the first thing the eye lands on and it reads as a rendering bug.

### 2. Phone drawer opens under the top bar (10-phone-drawer)

`.h-sidebar` is `z-index: 20` (`--h-z-sidebar`), `.h-topbar` is 30 and `.h-scrim` is 15. So the drawer's own header ("Demo vault" plus the New note button) is hidden behind the top bar. The top bar is also not dimmed, and its sidebar button still shows a pressed state. On phone today there is no visible way to create a note from the drawer.

```css
@media (max-width: 759px) {
  .h-scrim { z-index: calc(var(--h-z-topbar) + 1); }
  .h-sidebar,
  .sidebar-closed .h-sidebar { z-index: calc(var(--h-z-topbar) + 2); }
}
```

Why: the drawer should own the full height like iOS Notes or Notion. Right now it looks clipped.

### 3. No focus ring on dialog open, and no "selected" row in the phone settings list (05, 06, 11)

`showModal()` focuses the first tabbable element, so the Appearance tab (desktop) and Done (phone) get a 2px orange ring on open. In 06 the ring stays on Appearance while Plugins is selected, which shows two competing highlights. On phone, the root list also paints Appearance as selected even though no page is open.

Component change in `Settings.tsx`: focus the dialog surface, not a control.

```tsx
<dialog className="h-dialog h-settings" autoFocus tabIndex={-1} ...>
```

```css
.h-settings:focus { outline: none; }

@media (max-width: 759px) {
  .h-settings-layout:not(.page-open) .h-settings-tab[aria-selected='true'] {
    background: none;
    font-weight: inherit;
  }
  .h-settings-tab:active { background: var(--h-surface-active); }
}
```

Keyboard users still get `:focus-visible` the moment they press Tab or an arrow key.

Why: a ring that shows on mouse or tap open is the clearest sign of an app that is not finished.

### 4. Tighten the page header rhythm (01, 07, 08, 09)

Two problems:

- `.h-header-controls` is `opacity: 0` but still takes up a 28px row between the icon and the properties. In 07 (no cover) that leaves a 60px gap under the books icon.
- `.h-props` draws a full-width `border-bottom`. The note body often starts with its own `---` or H1, so you get two identical rules stacked (01 and 03 both show it).

```css
.h-page-header.has-icon .h-header-controls {
  position: absolute;
  left: 80px;            /* just right of the 72px icon */
  bottom: 20px;          /* sits on the icon's baseline */
}
.h-page-header.has-cover.has-icon .h-header-controls { bottom: 12px; }

.h-props {
  border-bottom: 0;
  padding-bottom: 0;
  margin: 4px 0 28px;
  gap: 2px 16px;
}
.h-prop-key { line-height: 28px; }
.h-prop-val { line-height: 28px; }

@media (max-width: 759px) {
  .h-props { grid-template-columns: max-content 1fr; column-gap: 24px; }
  .h-page-header.has-icon .h-header-controls { left: 64px; bottom: 12px; }
}
```

Why: icon, then properties, then title should read as one block on an 8px rhythm. Right now it reads as three separate blocks with a rule in the middle. On phone, the 88px key column pushes values to the middle of the screen (09).

### 5. Images glued to text, and the code language label off its baseline (01, 03, 09)

When an image follows text in the same paragraph (the Cabin note), `.h-image` is `display: block; margin: 0`, so it touches the line above. The `ts` label on code blocks sits at `top: 0.55em` with no line-height, so it floats about 4px above the first line of code.

```css
/* editor.css */
.h-editor p > .h-image:not(:first-child) { margin-top: 0.75em; }
.h-editor p > .h-image:not(:last-child)  { margin-bottom: 0.75em; }

.h-editor pre.h-code[data-lang]::before {
  top: 0.9em;                 /* same as pre padding-top */
  line-height: 1.55;          /* same as the code line */
  font-size: 11px;
  letter-spacing: 0.02em;
  opacity: 0;
  transition: opacity var(--h-dur-1) var(--h-ease);
}
.h-editor pre.h-code[data-lang]:hover::before,
.h-editor pre.h-code[data-lang]:focus-within::before { opacity: 1; }
```

Why: blocks need air on both sides. A label that only shows on hover keeps short snippets clean, the way Linear and Vercel docs do it.

### 6. Status bar and sidebar footer don't line up, and "Local only" shows twice (every desktop shot)

The sidebar footer is about 45px tall (`6px + 32px + 6px + border`) and the status bar is 24px. That gives two top borders at different heights across the bottom of the window. Both also say "Local only".

```css
.h-statusbar {
  background: transparent;
  border-top: 0;
  height: 28px;
  padding: 0 12px;
}
.h-sidebar-foot { height: 44px; padding: 0 8px; }
```

Component change in `Chrome.tsx`: render the sync item only when the sidebar is closed (`store.sidebarOpen === false`) or on phone. The sidebar footer already shows it.

Why: one band of chrome at the bottom, not two that don't match. A borderless status bar also makes word count feel like part of the page, not a toolbar.

### 7. Slash menu cuts off a row, and hints mix fonts (02, 04)

`max-height: 360px` with `6px` padding and 40px rows cuts "Callout" at 34 of 40px. The description column uses the mono font for "Plain paragraph", which looks like code. Keycaps are also formatted three ways: `Ctrl K` in the sidebar (hardcoded in `Sidebar.tsx:197`), `Ctrl+Shift+L` in the palette, `esc` in lowercase.

```css
/* plugins.css */
.h-slash {
  max-height: calc(6px * 2 + 40px * 8.5); /* half a row shows there is more */
  scroll-padding-block: 6px;
  mask-image: linear-gradient(to bottom, #000 calc(100% - 24px), transparent);
}
.h-slash:has(.h-slash-item:last-child[aria-selected='true']) { mask-image: none; }
.h-slash-hint { font-family: var(--h-font-ui); font-size: 12px; }
.h-slash-hint.md { font-family: var(--h-font-mono); font-size: 11.5px; } /* only for #, ##, - [ ] */
```

Component changes:

- Add the `md` class only to hints that are Markdown syntax. Drop the "Plain paragraph" hint, since the title already says it.
- Make `formatHotkey` in `plugin-api/src/host.ts` return `string[]`, and render one `<kbd>` per key with `gap: 2px` everywhere (palette, sidebar, settings hotkeys). Replace the hardcoded sidebar string with `formatHotkey('Mod-k', isMac)`. Render Escape as `Esc`.

```css
.h-keys { display: inline-flex; gap: 2px; }
.h-keys kbd { min-width: 18px; text-align: center; }
```

Why: a clipped last row looks like a layout bug. Keycaps that look the same everywhere are a big part of why Raycast and Linear feel coherent.

### 8. Selected mode segment is invisible in dark (05)

`.h-segmented button[aria-checked='true']` uses `--h-surface-elevated`, which is the modal's own background. In the dark theme, "Dark" barely stands out from "Light" and "System".

```css
.h-segmented button[aria-checked='true'] {
  background: var(--h-surface-elevated);
  box-shadow: var(--h-shadow), inset 0 0 0 1px var(--h-border-strong);
}
.h-segmented button {
  transition: color var(--h-dur-1) var(--h-ease), background var(--h-dur-1) var(--h-ease);
}
.h-segmented button:active { transform: scale(0.97); }
```

Why: it is the main control on the first settings page. It has to read at a glance in every theme.

### 9. Outline has no "you are here" state and the rail crowds the text (01, 02, 03)

The rail is at `left: 3px` and items have `padding: 3px 8px`, so text starts 5px from the line. Nothing marks the current section.

```css
/* plugins.css */
.h-outline-item { padding: 3px 8px 3px 14px; position: relative; }
.h-outline-item[aria-current='true'] { color: var(--h-text); font-weight: 500; }
.h-outline-item[aria-current='true']::before {
  content: '';
  position: absolute;
  left: 2px; top: 5px; bottom: 5px;
  width: 3px;
  border-radius: 2px;
  background: var(--h-accent);
}
```

Component change in the outline plugin (`core-plugins.ts`): use one `IntersectionObserver` on the editor headings with `rootMargin: '-56px 0px -70% 0px'`. Set `aria-current="true"` on the item for the last heading that crossed the top. No scroll listeners.

Why: an outline without a position marker is a static list. With one, it works like a minimap, the way Notion's TOC and Vercel docs do.

### 10. Every plugin row has the same puzzle icon and "0.0.0" (06)

Seven identical icons and seven `0.0.0` labels add noise and no information. The list looks like a stub.

Component change:

- Add `icon?: string` to `PluginManifest` (`plugin-api/src/types.ts`). Set it on core plugins: slash `command`, outline `list`, backlinks `link`, tags `hash`, word count `type`, daily notes `calendar`, templates `file`. Fall back to `puzzle`.
- In `Settings.tsx` `row()`, hide `.h-plugin-version` when `manifest.builtin`.

```css
.h-plugin-row { align-items: center; padding: 14px 0; }
.h-plugin-row .h-switch { margin-top: 0; }
.h-plugin-icon { width: 30px; height: 30px; color: var(--h-text); }
.h-plugin-row:has(.h-switch[aria-checked='false']) .h-plugin-icon,
.h-plugin-row:has(.h-switch[aria-checked='false']) .h-plugin-name { opacity: 0.55; }
.h-setting-desc { max-width: 52ch; }
```

Why: when you scan a list, icons are how you find a row. Dimming disabled rows lets you see the state without reading each toggle.

### 11. Backlink cards don't align (03, 04)

The emoji is inline inside `.h-backlink-title`, so "Vault" lines up under the emoji, not under the title. A card with no icon ("Obsidian" in 04) has its title further left than its neighbor. "Vault" as the path tells you nothing.

Component change in `NoteView.tsx`: render the icon in its own cell, with a `file` icon as the fallback. Show the folder only when one exists. Otherwise show the line that contains the link (first 80 characters), which is what people actually need.

```css
.h-backlink {
  display: grid;
  grid-template-columns: 20px 1fr;
  column-gap: 8px;
  row-gap: 2px;
  align-items: center;
  padding: 10px 12px;
}
.h-backlink-icon { grid-row: 1; font-size: 15px; color: var(--h-text-faint); display: grid; place-items: center; }
.h-backlink-path { grid-column: 2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.h-backlink:active { transform: scale(0.99); }
```

Why: the cards sit right under the note, so misaligned text is easy to spot. Showing the line with the link makes the card actually useful, which Obsidian's plain list does not do.

### 12. New tables open as an empty grid with a blank header (03)

The new table has an empty third header cell and empty rows with no hint. It looks broken, not new.

```css
/* editor.css */
.h-editor th > p:only-child:has(> br.ProseMirror-trailingBreak:only-child)::before {
  content: 'Column';
  color: var(--h-text-faint);
  font-weight: 450;
  pointer-events: none;
  position: absolute;
}
.h-editor td { transition: background var(--h-dur-1) var(--h-ease); }
.h-editor td:hover { background: var(--h-bg-subtle); }
```

Component change: the slash-menu "Table" command should insert 2 columns by default (not 3) and put the caret in the first header cell. That way the first thing a person sees is "Column" with a blinking caret.

Why: empty states are where Notion feels premium. A placeholder plus a caret already in place shows what to do next.

---

## Three delight details

### A. A selection highlight that slides between rows (palette and slash menu)

Today the selected row just swaps its background. Instead, render one absolutely positioned highlight `div` per list and move it with `transform`.

- In `CommandPalette.tsx` and the slash menu, add `<div class="h-hl" />` inside the list. When the selection changes, set `style.transform = translateY(${row.offsetTop}px)` and `height = row.offsetHeight`.
- CSS: `.h-hl { position: absolute; inset-inline: 6px; top: 0; border-radius: var(--h-radius-sm); background: var(--h-surface-active); transition: transform 90ms var(--h-ease); will-change: transform; z-index: 0 }`. Rows get `position: relative; z-index: 1; background: none`.
- Turn off the transition while the pointer is moving, so mouse hover snaps and keyboard navigation glides. Respects the existing reduced-motion rule.
- Cost: one composited layer, no layout.

### B. Task check that draws itself

When a task is checked, the box fills and the tick strokes in over about 160ms. The strike-through then sweeps left to right.

- `.h-check::after`: switch from a CSS border tick to an inline SVG `path` with `stroke-dasharray: 12; stroke-dashoffset: 12`. On `li.task.done`, set `stroke-dashoffset: 0` with `transition: stroke-dashoffset 160ms var(--h-ease) 40ms`.
- Strike-through: replace `text-decoration` on `.h-task-body > p` with `background: linear-gradient(currentColor, currentColor) 0 55% / 0% 1px no-repeat`. Animate to `100% 1px` over 200ms. Keep `color: var(--h-text-faint)`.
- Add only on user toggle (a `.just-done` class removed on `animationend`), so opening a note full of done tasks doesn't animate.

### C. Theme switches crossfade instead of snapping

Changing theme in settings (05) or the palette (04) repaints the whole window in one frame.

- Wrap the theme apply call: `document.startViewTransition ? document.startViewTransition(apply) : apply()`.
- CSS: `::view-transition-old(root), ::view-transition-new(root) { animation-duration: 220ms; animation-timing-function: var(--h-ease); }`. Optionally, for Light/Dark only, use a circular `clip-path` reveal from the clicked segment using `--x` and `--y` set from the click event.
- Skip it under `prefers-reduced-motion`. It costs one snapshot, then runs on the GPU. The theme cards then feel like a preview of a real change, not a reload.
