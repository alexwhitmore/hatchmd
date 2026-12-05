# Hatch design review 1

Scope: the 5 screenshots in `screenshots/`, `packages/theme`, `packages/app/src/app.css`, `packages/editor/src/editor.css`, and the components in `packages/app/src/components`.

Verdict: the bones are good. Restrained palette, sane spacing, a real type scale. It already beats default Obsidian on calm. It loses to Linear/Notion on four things: low-contrast secondary text, a sidebar with two competing hierarchies, an empty top bar, and content blocks (tables, callouts) that look unfinished. Fix those and the planned features have a solid base to land on.

Conventions in this doc:

- Token names map to CSS vars through `themeToCss` (`textFaint` → `--h-text-faint`).
- Contrast ratios are WCAG 2.x relative luminance, computed, not eyeballed.
- "Desktop" means ≥ 760px wide (current breakpoint). "Phone" means a 390px viewport.

---

## 0. Foundations to add first

Everything below uses these. Add to `packages/theme/src/base.css` `:root`.

```css
:root {
  /* spacing, 4px grid */
  --h-space-1: 4px;  --h-space-2: 8px;  --h-space-3: 12px;
  --h-space-4: 16px; --h-space-5: 20px; --h-space-6: 24px;
  --h-space-8: 32px; --h-space-10: 40px; --h-space-12: 48px;

  /* radius (replace 5/8/12) */
  --h-radius-xs: 4px;  /* kbd, inline code, checkbox */
  --h-radius-sm: 6px;  /* rows, icon buttons, inputs */
  --h-radius: 8px;     /* cards, code blocks, menus items group */
  --h-radius-lg: 12px; /* popovers, palette, modals */

  /* motion */
  --h-ease: cubic-bezier(0.2, 0, 0, 1);      /* enter / state change */
  --h-ease-exit: cubic-bezier(0.4, 0, 1, 1); /* leave */
  --h-dur-1: 100ms;  /* hover, press, color */
  --h-dur-2: 160ms;  /* popovers, menus, chevrons */
  --h-dur-3: 220ms;  /* drawers, modals, panels */
  --h-fast: var(--h-dur-1); /* keep old name working */

  /* layers */
  --h-z-sidebar: 20; --h-z-topbar: 30; --h-z-popover: 60;
  --h-z-modal: 100;  --h-z-toast: 120;

  /* layout */
  --h-measure: 680px; /* note text column */
  --h-tap: 44px;      /* phone minimum target */
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 1ms !important;
    transition-duration: 1ms !important;
  }
}
```

Motion rules used throughout:

- Enter uses `--h-ease`, exit uses `--h-ease-exit` at 75% of the enter duration.
- Only animate `opacity` and `transform`. Never width, height, margin. The sidebar today animates `margin-left`, which relayouts the editor on every frame. Change in issue 4.
- Popovers enter with `opacity 0 → 1` and `translateY(-4px) → 0` (or `+4px` when opening upward). No scale on anything taller than 200px.

---

## 1. Top 10 visual problems and fixes

### 1. Secondary text fails contrast everywhere

Seen in: sidebar "Search" placeholder, `Ctrl K` kbd, palette "Recent" header and folder hints, property keys (`tags`, `created`), breadcrumbs, list numbers, done tasks, backlink paths.

All of these use `textFaint`: `#9b9ba5` on white is **2.75:1**, `#66666f` on `#111113` is **3.32:1**. Both fail 4.5:1, and these labels carry meaning.

Fix: replace the token values with the set in section 2 (`textFaint` light `#686873` = 5.50:1, dark `#8b8b95` = 5.59:1). Add `textDecorative` for things that are truly decorative (separators, empty placeholders that duplicate a label). Then:

```css
.h-crumb-sep { opacity: 1; color: var(--h-text-decorative); }
/* faint text on an active row drops below 4.5, so promote it */
.h-tree-row.active .h-tree-meta,
.h-palette-item[aria-selected='true'] .h-palette-hint { color: var(--h-text-muted); }
```

### 2. Markdown tables render as raw monospace

`pre.h-raw-table` shows pipes and `---:` to the user. This is the single most "unfinished" thing on screen and it's a planned feature anyway.

Fix: ship the table node (spec in 3.4). Until then, at minimum stop it looking like code:

```css
.h-editor pre.h-raw-table {
  font-family: var(--h-font-mono);
  font-size: 13px;
  background: transparent;
  border: 1px dashed var(--h-border-strong);
  color: var(--h-text-muted);
}
```

### 3. Image block causes inconsistent gaps and layout jump

Light screenshot has ~84px between image and "Requirements", dark has ~50px for the same note. The image wrapper has `margin: 0.4em 0` on top of the paragraph's sibling margin, and `.loading` reserves `min-height: 120px` then snaps to the real height.

```css
.h-editor .h-image { margin: 0; }
.h-editor > p:has(> .h-image:only-child) { line-height: 0; }
.h-editor .h-image.loading {
  width: 100%;
  min-height: 0;
  aspect-ratio: var(--h-img-ratio, 16 / 9); /* set --h-img-ratio from cached naturalWidth/Height */
  background: var(--h-surface);
}
.h-editor .h-image img { display: block; }
```

Also cache `naturalWidth/naturalHeight` per asset path next to `assetCache` in `NoteView.tsx` and set `--h-img-ratio` on the wrapper. Second open of a note then has zero layout shift.

### 4. Sidebar has two competing hierarchies and slow collapse

- Folders are `--h-text` weight 500, notes are `--h-text-muted` weight 400. The eye reads folders as headings and notes as disabled.
- Folders have no icon, notes do, so the icon column is ragged.
- Active row is a gray slab whose only accent is a 14px icon.
- Collapse animates `margin-left`, forcing editor relayout for 200ms.

```css
.h-tree-row {
  height: 28px;
  gap: 6px;
  font-size: 13px;
  font-weight: 450;
  color: var(--h-text-muted);
  border-radius: var(--h-radius-sm);
  transition: background var(--h-dur-1) var(--h-ease), color var(--h-dur-1) var(--h-ease);
}
.h-tree-row.folder { color: var(--h-text-muted); font-weight: 450; }
.h-tree-row:hover { background: var(--h-surface-hover); color: var(--h-text); }
.h-tree-row[aria-selected='true'] {
  background: var(--h-surface-active);
  color: var(--h-text);
  font-weight: 550;
}
.h-tree-row[aria-selected='true'] .h-tree-icon { color: var(--h-accent); }

/* collapse without relayout: sidebar overlays, main gets padding via a single class swap */
.h-sidebar { transition: transform var(--h-dur-3) var(--h-ease); will-change: transform; }
.sidebar-closed .h-sidebar { margin-left: 0; transform: translateX(-100%); position: absolute; inset: 0 auto 0 0; }
```

Row anatomy is in 3.2.

### 5. Top bar is empty and disconnected from content

Left: three icons. Right: one theme toggle. No title, no state. When scrolled, content butts into it with no separation (desktop screenshots show the props divider sitting at y=49 like a stray rule).

```css
.h-topbar {
  height: 44px;
  padding: 0 var(--h-space-2);
  gap: var(--h-space-2);
  background: var(--h-bg);
  border-bottom: 1px solid transparent;
  transition: border-color var(--h-dur-2) var(--h-ease);
}
.h-topbar.is-scrolled { border-bottom-color: var(--h-border); }
.h-topbar-title {
  flex: 1; min-width: 0;
  display: flex; align-items: center; gap: 6px; justify-content: center;
  font-size: 13px; font-weight: 500; color: var(--h-text);
  opacity: 0; transform: translateY(4px);
  transition: opacity var(--h-dur-2) var(--h-ease), transform var(--h-dur-2) var(--h-ease);
}
.h-topbar.is-scrolled .h-topbar-title { opacity: 1; transform: none; }
```

- Set `.is-scrolled` from an `IntersectionObserver` on the page header (icon + H1), not a scroll listener.
- Title shows page icon (16px) + note name.
- Right cluster becomes: save state, outline toggle, `…` note menu. Theme toggle moves to Settings and the palette. A theme toggle is not a top-level action in a notes app.

### 6. Command palette looks muddy

- Light backdrop `rgba(0,0,0,.18)` turns the whole app gray (screenshot 3), the palette itself then has low figure-ground.
- Selected row is `surfaceHover` on `bg`: 1.16:1 against unselected rows. Hard to see which item Enter hits.
- 38px rows with 14px text feel loose next to Raycast/Linear (32–36px).

```css
.h-palette-backdrop {
  background: var(--h-overlay);
  padding-top: max(12vh, 64px);
  animation: h-in var(--h-dur-2) var(--h-ease);
}
.h-palette {
  width: min(640px, calc(100vw - 32px));
  max-height: min(460px, 70vh);
  background: var(--h-surface-elevated);
  border: 1px solid var(--h-border);
  border-radius: var(--h-radius-lg);
  box-shadow: var(--h-shadow-lg);
  animation: h-pop var(--h-dur-2) var(--h-ease);
}
@keyframes h-pop { from { opacity: 0; transform: translateY(-4px); } }
.h-palette-input { height: 48px; padding: 0 16px; gap: 10px; }
.h-palette-input input { font-size: 15px; letter-spacing: -0.009em; }
.h-palette-list { padding: 6px; scroll-padding: 6px; }
.h-palette-section { font-size: 12px; font-weight: 500; color: var(--h-text-faint); padding: 8px 10px 4px; }
.h-palette-item { height: 36px; gap: 10px; padding: 0 10px; border-radius: var(--h-radius-sm); }
.h-palette-item[aria-selected='true'] { background: var(--h-surface-active); }
.h-palette-item[aria-selected='true'] .h-palette-title { font-weight: 500; }
.h-palette-hint { font-size: 12px; color: var(--h-text-faint); }
.h-palette-foot {
  height: 36px; border-top: 1px solid var(--h-border);
  display: flex; align-items: center; gap: 16px; padding: 0 14px;
  font-size: 12px; color: var(--h-text-faint);
}
```

Add the footer: `↑↓ Navigate`, `↵ Open`, `⌘↵ Open in new tab`, `> Commands`. Highlight matched characters in titles with `font-weight: 600; color: var(--h-text)` (no background).

### 7. Task checkbox and done state fail non-text contrast

- Checkbox border `#dcdce1` on white is 1.37:1. WCAG 1.4.11 needs 3:1 for a control boundary.
- Done text is `textFaint` + strikethrough in `borderStrong`. The text is still content.

```css
.h-editor .h-check {
  width: 16px; height: 16px;
  margin-top: calc((1lh - 16px) / 2);
  border: 1.5px solid var(--h-border-control);
  border-radius: var(--h-radius-xs);
}
.h-editor li.task.done > .h-task-body > p {
  color: var(--h-text-muted);
  text-decoration: line-through;
  text-decoration-color: var(--h-text-faint);
  text-decoration-thickness: 1px;
}
.h-editor li::marker { color: var(--h-text-faint); }
```

### 8. Callouts hardcode colors and the title fails contrast

`#3b82f6`, `#f59e0b`, `#ef4444`, `#22c55e` are hardcoded in `editor.css`, so community themes can't restyle them. The "Try it" title on mobile is `#e2562b` on ~`#fdf3f0` = 3.39:1.

Add semantic tokens (section 2) and:

```css
.h-editor blockquote.h-callout {
  --c-fg: var(--h-accent-text); --c-bg: var(--h-accent-soft); --c-bd: var(--h-accent-border);
  background: var(--c-bg);
  border: 1px solid var(--c-bd);
  border-radius: var(--h-radius);
  padding: 12px 16px;
}
.h-callout[data-callout='note'], .h-callout[data-callout='info']    { --c-fg: var(--h-info);    --c-bg: var(--h-info-bg);    --c-bd: var(--h-info-border); }
.h-callout[data-callout='warning'], .h-callout[data-callout='caution'] { --c-fg: var(--h-warning); --c-bg: var(--h-warning-bg); --c-bd: var(--h-warning-border); }
.h-callout[data-callout='danger'], .h-callout[data-callout='bug']   { --c-fg: var(--h-danger);  --c-bg: var(--h-danger-bg);  --c-bd: var(--h-danger-border); }
.h-callout[data-callout='success'], .h-callout[data-callout='check'] { --c-fg: var(--h-success); --c-bg: var(--h-success-bg); --c-bd: var(--h-success-border); }
.h-editor .h-callout-title {
  display: flex; align-items: center; gap: 6px;
  font-size: 0.875em; font-weight: 600; letter-spacing: -0.003em;
  color: var(--c-fg);
  margin-bottom: 4px;
}
```

Add a 16px icon before the title per kind (info, alert-triangle, octagon, check-circle, flame for default).

### 9. Phone drawer in dark mode has no depth

Screenshot 5:

- Drawer bg `#0c0c0e` is darker than the page. Elevated surfaces in dark UI should be lighter, not darker.
- Scrim `rgba(0,0,0,.32)` over `#111113` is invisible, so the page text bleeds through at the edge.
- The vault button shows a stuck highlight after tap.
- No close affordance besides tapping the 14% sliver.

```css
@media (max-width: 759px) {
  .h-sidebar {
    width: min(84vw, 320px);
    background: var(--h-surface-elevated);
    border-right: 1px solid var(--h-border);
    box-shadow: var(--h-shadow-lg);
    transition: transform var(--h-dur-3) var(--h-ease);
  }
  .h-sidebar:not(.open) { transition-timing-function: var(--h-ease-exit); transition-duration: 165ms; }
  .h-scrim { background: var(--h-overlay); }
  .h-sidebar-top { height: 52px; padding: 0 8px 0 12px; }
  .h-vault { height: 40px; font-size: 15px; }
  .h-search-btn { height: 40px; margin: 4px 12px 8px; font-size: 15px; }
  .h-tree-row { height: 40px; font-size: 15px; gap: 10px; }
  .h-foot-btn { height: 44px; font-size: 15px; }
}
@media (hover: none) {
  .h-vault:hover, .h-tree-row:hover:not([aria-selected='true']), .h-icon-btn:hover { background: none; }
  .h-vault:focus:not(:focus-visible) { background: none; }
}
```

- Swipe from the left 20px edge opens, swipe left on the drawer closes. Drawer follows the finger, commits at 40% or velocity > 0.3px/ms.
- Footer gets `Settings` and the account avatar (see 3.6/3.8), not the theme cycler.

### 10. Phone reading rhythm is too loose and top bar is under-used

Screenshot 4: 17px text at `line-height: 1.7` = 29px leading, H1 at 34px wraps hard, list items have 0.5em between them on top of 29px leading. It reads double-spaced. The top bar shows no title, the crumb "Welcome" floats below it.

```css
@media (max-width: 759px) {
  .h-page { padding: 4px 20px 0; }
  .h-editor { font-size: 17px; line-height: 1.6; }
  .h-editor h1 { font-size: 1.75em; line-height: 1.15; }
  .h-editor h2 { font-size: 1.3em; }
  .h-editor ul, .h-editor ol { padding-left: 1.35em; }
  .h-editor ul:not(.tight) > li + li, .h-editor ol:not(.tight) > li + li { margin-top: 0.25em; }
  .h-crumbs { display: none; }               /* path moves into the top bar title */
  .h-topbar-title { opacity: 1; transform: none; justify-content: flex-start; font-size: 15px; }
  .h-icon-btn { width: 40px; height: 40px; }  /* 24px is the AA floor, 40 is the comfort floor */
  .h-props { grid-template-columns: 88px 1fr; font-size: 14px; }
}
```

---

## 2. Refined tokens

Changes to the `ThemeTokens` interface (all new fields optional for community themes, derived when missing, see 3.9):

- Add: `surfaceElevated`, `borderControl`, `textDecorative`, `accentText`, `accentBorder`, `focus`, `overlay`, `shadowLg`, `info`, `infoBg`, `infoBorder`, `warning`, `warningBg`, `warningBorder`, `dangerBg`, `dangerBorder`, `successBg`, `successBorder`.
- Rename nothing. `shadow` stays as the small shadow.

### Hatch Light

```ts
tokens: {
  bg: '#ffffff',
  bgSubtle: '#f7f7f8',          // sidebar
  surface: '#f1f1f3',           // code, chips, image placeholder
  surfaceHover: '#ececef',
  surfaceActive: '#e4e4e9',
  surfaceElevated: '#ffffff',   // palette, menus, modals
  border: '#e6e6ea',
  borderStrong: '#d3d3d9',
  borderControl: '#8a8a95',     // checkbox, input, table cell focus edge
  text: '#18181b',
  textMuted: '#575762',
  textFaint: '#686873',
  textDecorative: '#a6a6b0',    // decorative only, never meaning
  accent: '#c8441b',            // fills, focus, selected icons
  accentFg: '#ffffff',
  accentText: '#b13a13',        // accent used as text on tinted bg
  accentSoft: '#fcf4f1',
  accentBorder: '#f3d3c6',
  selection: 'rgba(200, 68, 27, 0.16)',
  focus: '#c8441b',
  link: '#b13a13',
  tag: '#6941c6',
  tagBg: '#f2effb',
  highlight: 'rgba(250, 204, 21, 0.38)',
  codeBg: '#f3f3f5',
  codeText: '#a33a12',
  info: '#1d5fd1',    infoBg: '#f2f6fe',    infoBorder: '#d3e1fb',
  warning: '#9a5b00', warningBg: '#fdf8ec', warningBorder: '#f3e1b5',
  danger: '#b42318',  dangerBg: '#fdf2f2',  dangerBorder: '#f6d0cd',
  success: '#13773a', successBg: '#f0f9f3', successBorder: '#cbe8d5',
  overlay: 'rgba(17, 17, 22, 0.20)',
  shadow: '0 1px 2px rgba(16,16,20,0.05)',
  shadowLg: '0 0 0 1px rgba(16,16,20,0.04), 0 4px 8px rgba(16,16,20,0.04), 0 16px 40px rgba(16,16,20,0.12)',
}
```

### Hatch Dark

```ts
tokens: {
  bg: '#111113',
  bgSubtle: '#0d0d0f',          // desktop sidebar (recessed)
  surface: '#18181b',
  surfaceHover: '#1f1f23',
  surfaceActive: '#28282d',
  surfaceElevated: '#1c1c20',   // palette, menus, modals, phone drawer
  border: '#232327',
  borderStrong: '#34343a',
  borderControl: '#6e6e78',
  text: '#ededf0',
  textMuted: '#a3a3ad',
  textFaint: '#8b8b95',
  textDecorative: '#55555e',
  accent: '#f26b3f',
  accentFg: '#1a0b05',          // dark text on orange. White on #f26b3f is 3.02, fails
  accentText: '#ff9370',
  accentSoft: '#2a1812',
  accentBorder: '#4a2619',
  selection: 'rgba(242, 107, 63, 0.28)',
  focus: '#f26b3f',
  link: '#ff9370',
  tag: '#b9a8ff',
  tagBg: '#25232f',
  highlight: 'rgba(250, 204, 21, 0.24)',
  codeBg: '#18181b',
  codeText: '#ffa587',
  info: '#6ea8ff',    infoBg: '#141c2b',    infoBorder: '#22324f',
  warning: '#f5b544', warningBg: '#221b0e', warningBorder: '#43331a',
  danger: '#ff8a80',  dangerBg: '#2a1515',  dangerBorder: '#4d2424',
  success: '#5fd68a', successBg: '#11231a', successBorder: '#1f4230',
  overlay: 'rgba(0, 0, 0, 0.55)',
  shadow: '0 1px 2px rgba(0,0,0,0.5)',
  shadowLg: '0 0 0 1px rgba(255,255,255,0.06), 0 8px 16px rgba(0,0,0,0.35), 0 24px 56px rgba(0,0,0,0.55)',
}
```

`shadowLg` in dark includes a 1px white ring at 6% because dark shadows on dark backgrounds don't read. That ring is what makes Linear's dark popovers look crisp.

### Contrast checks (computed)

Text, threshold 4.5:1.

| Pair | Light | Dark |
|---|---|---|
| text on bg | 17.72 | 16.14 |
| text on surfaceActive | 13.98 | 12.55 |
| text on surfaceElevated | 17.72 | 14.54 |
| textMuted on bg | 7.13 | 7.54 |
| textMuted on bgSubtle | 6.66 | 7.77 |
| textMuted on surfaceActive | 5.63 | 5.87 |
| textFaint on bg | 5.50 | 5.59 |
| textFaint on bgSubtle | 5.14 | 5.76 |
| textFaint on surface | 4.88 | 5.25 |
| textFaint on surfaceHover | 4.67 | 4.87 |
| textFaint on surfaceActive | **4.34, use textMuted** | **4.35, use textMuted** |
| accentFg on accent (buttons) | 4.89 | 6.35 |
| accent on bg (as text) | 4.89 | 6.24 |
| link on bg | 6.03 | 8.68 |
| accentText on accentSoft | 5.53 | 7.80 |
| tag on tagBg | 5.84 | 8.11 |
| codeText on codeBg | 5.98 | 8.88 (on elevated) |
| info / warning / danger / success title on own bg | 5.37 / 5.12 / 6.00 / 5.24 | 7.08 / 9.40 / 7.56 / 8.97 |

Non-text, threshold 3:1.

| Pair | Light | Dark |
|---|---|---|
| borderControl on bg | 3.41 | 3.74 |
| borderControl on bgSubtle | 3.19 | 3.85 |
| focus ring on bg | 4.89 | 6.24 |
| focus ring on surfaceActive | 3.86 | 4.85 |

Decorative only (fails by design, must never carry meaning): `textDecorative` 2.41 light, 2.56 dark. Allowed uses: breadcrumb `/`, the empty-editor placeholder ("Start writing…" duplicates the field's accessible name), divider dots in the status bar.

Rule for the whole app: faint text on any `surfaceActive` or selected row switches to `textMuted`. Selectors are in issue 1.

Add `@media (prefers-contrast: more)` that maps `textFaint → textMuted`, `border → borderStrong`, `borderStrong → borderControl`. Add `@media (forced-colors: active) { .h-tree-row[aria-selected='true'] { outline: 2px solid Highlight; } }`.

Nord also needs a pass: `textFaint #7b88a1` on `#2e3440` is ~3.5:1. Set it to `#9aa5bb`.

---

## 3. Feature specs

### 3.1 Page icon and cover

Storage: frontmatter, so it round-trips through Obsidian.

- `icon: 🏕️` or `icon: lucide:tent`
- `cover: attachments/cabin.jpg` (also read `banner` from the Obsidian Banners plugin)
- `cover_y: 0.42` (vertical focal point, 0 to 1)

Hide these keys from the props grid.

Layout, desktop:

- Cover spans the full width of `.h-main` (edge to edge, not the text column). Height `clamp(160px, 28vh, 280px)`. `object-fit: cover; object-position: 50% calc(var(--cover-y) * 100%)`.
- Icon: 72px box, emoji at `font-size: 64px; line-height: 72px`. Left-aligned to the text column.
  - With cover: `margin-top: -40px` so it overlaps the cover bottom. Give it no background. Emoji reads fine over images, Lucide icons get a 72px `surfaceElevated` rounded tile (radius 16px) with `shadowLg`.
  - Without cover: sits 48px below the top bar.
- Gap icon → title: 12px.
- Header controls row (above title, 28px tall, gap 4px): `Add icon`, `Add cover`, `Add property`. Ghost buttons, 12.5px/500, `textFaint`, 6px 8px padding, 16px leading icon. Hidden at `opacity: 0`, shown on `.h-page-header:hover` or `:focus-within`, fade `--h-dur-2`. Always focusable (opacity, not `display:none`), so keyboard users get them.
- Cover hover: bottom-right cluster, `Change cover`, `Reposition`, `Remove`, on a `rgba(0,0,0,.55)` pill, white 12.5px text, radius 6px, 28px tall.
- Reposition: drag vertically, cursor `ns-resize`. Keyboard alternative required by WCAG 2.5.7: in reposition mode, ↑/↓ move 2%, Shift+↑/↓ move 10%, Enter saves, Esc cancels. Show `Drag or use arrow keys · Enter to save` centered on the cover.

Icon picker popover:

- 352 × 400px, anchored 8px below the icon, `surfaceElevated`, radius 12px, `shadowLg`.
- Tabs row 36px: `Emoji`, `Icons`, `Upload`, right side `Remove`.
- Search input 32px, autofocused.
- Grid: 9 columns of 36px cells (Emoji), 8 columns of 40px cells (Icons, rendered 20px, color picker of 8 swatches above grid). Cell hover `surfaceHover`, selected cell 2px `focus` inset ring.
- Emoji render with system color emoji fonts, so nothing is downloaded: `'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji'`.
- Icon set: Lucide (ISC), bundled as a path JSON and lazy-loaded with the picker. Keep `Icon.tsx` for chrome.
- Keyboard: grid is `role="grid"`, arrows move, Enter picks, Esc closes and returns focus to the icon.

Where the icon shows: sidebar row (16px, replaces the file glyph), top bar title, palette rows, tabs, wikilink hover card. Emoji at 15px in 16px slots looks right. At 16px it clips on Windows.

Phone (390px):

- Cover height 140px, icon 56px box / 48px emoji, `margin-top: -28px`, column gutter 20px.
- No hover controls. Put `Add icon`, `Add cover`, `Reposition` in the note `…` menu. Tapping the icon opens the picker as a bottom sheet (full width, 70vh, 8 columns of 40px cells, drag handle 36×4px at top).
- Reposition on phone: touch-drag plus `Up` / `Down` buttons in a bottom toolbar.

### 3.2 Sidebar folder and file icons

Row anatomy, left to right (desktop):

| Slot | Width | Notes |
|---|---|---|
| Indent | 12px + 16px × depth | |
| Chevron | 16px | Folders only. Files get an empty 16px slot so labels align |
| Icon | 16px | Folder, folder-open, file, page icon, image, pdf, canvas |
| Gap | 6px | |
| Label | flex | 13px/450, ellipsis |
| Trailing | auto | count or `…` button on hover, 20px |

- Row 28px, radius 6px, `padding-right: 6px`. Tree container `padding: 4px 8px`.
- Chevron icon 12px drawn inside its 16px slot, `textFaint`, rotates 90° in `--h-dur-2`. Clicking the chevron toggles only. Clicking the label of a folder also toggles (Obsidian habit).
- Folder icon `textFaint`, swaps to folder-open when expanded. Custom folder icons and colors come from `.hatch/folders.json` (not frontmatter, folders have none).
- Indent guides: 1px `border` line at the chevron center of each ancestor, shown only while the pointer is over the tree (`.h-tree:hover .h-guide { opacity: 1 }`). Calm by default, legible on demand.
- Hover: `surfaceHover` bg, label to `text`, show trailing `…` (opens context menu).
- Selected (current note): `surfaceActive`, `text`, 550 weight, icon `accent`. Emoji icons stay as-is.
- Focus-visible: `outline: 2px solid var(--h-focus); outline-offset: -2px` (inset, so it isn't clipped by the scroller).
- Drag-and-drop to move: drop target row gets `accentSoft` bg + 1px `accentBorder`. Between-rows insertion line 2px `accent`. Keyboard alternative (2.5.7): context menu `Move to…` opens a palette scoped to folders.
- Section headers above the tree, for later: `Pinned`, `Notes`. 12px/500 `textFaint`, 28px tall, collapsible.

Phone: row 40px, 15px text, icon 18px, indent 16px per level, chevron slot 20px. Long-press opens the context menu as a bottom sheet. No drag-to-move on phone, use `Move to…`.

### 3.3 Slash command menu

Trigger: `/` at start of a block or after a space. Filter as the user types. Close on Esc, on a space with zero matches, or on caret leaving the range.

Desktop:

- 320px wide, max-height 360px, `surfaceElevated`, 1px `border`, radius 12px, `shadowLg`, padding 6px.
- Position: 6px below the caret line box, left-aligned to the `/`. Flip above when less than 380px of space below. Shift left to keep 12px from the viewport edge.
- Groups: `Basic` (Text, H1, H2, H3, Bulleted, Numbered, Todo, Quote, Divider), `Media` (Image, Cover, Embed note), `Advanced` (Table, Callout, Code, Math), `Insert` (Date, Link to note). Group label 12px/500 `textFaint`, padding `8px 8px 4px`.
- Item: 40px tall, padding 0 8px, gap 10px, radius 6px.
  - 28px icon tile (`surface` bg, 1px `border`, radius 6px, 16px icon `textMuted`).
  - Title 13.5px/500 `text`, description 12px `textFaint` on one line below. Description hides when the menu is filtered to keep scanning fast.
  - Right side: markdown shortcut hint (`#`, `-`, `[]`) in 12px mono `textFaint`.
- Selected item: `surfaceActive`, icon tile border `borderStrong`. Hover moves selection (only on real pointer movement, not on scroll under a still pointer).
- Motion: enter `--h-dur-2` opacity + 4px translate. Filtering does not animate height, it snaps. Exit 120ms opacity only.
- Empty: one row `No results` in `textFaint`, menu stays open until the next space.
- Ordering: last-used commands float to the top of an unfiltered list (max 3, under a `Recent` group).

Phone:

- Do not float over text. Render as a bar docked to the top of the on-screen keyboard (use `visualViewport` to position), full width, max height `min(50% of visual viewport, 320px)`, radius 12px top corners only.
- Rows 44px, icon tile 32px, no descriptions.
- Also add a `+` button to the keyboard accessory toolbar that inserts `/` and opens the menu, because typing `/` on iOS needs the symbols keyboard.

### 3.4 Editable table

Model: GFM table, read and written as pipes. Alignment from `:---:` preserved. Cells are inline-only (Markdown can't hold blocks or newlines in cells), so Enter moves down a row instead of inserting a line break. Shift+Enter inserts `<br>` only if the user turns it on.

Layout:

```css
.h-editor .h-table-wrap { position: relative; margin: 4px 0; overflow-x: auto; overscroll-behavior-x: contain; }
.h-editor table { border-collapse: separate; border-spacing: 0; min-width: 100%; font-size: 15px; line-height: 1.5; }
.h-editor th, .h-editor td {
  min-width: 96px; padding: 7px 12px; text-align: left; vertical-align: top;
  border-right: 1px solid var(--h-border); border-bottom: 1px solid var(--h-border);
}
.h-editor tr > :first-child { border-left: 1px solid var(--h-border); }
.h-editor thead th { border-top: 1px solid var(--h-border); background: var(--h-bg-subtle); font-weight: 550; color: var(--h-text); }
.h-editor thead th:first-child { border-top-left-radius: var(--h-radius); }
.h-editor thead th:last-child  { border-top-right-radius: var(--h-radius); }
.h-editor tbody tr:last-child td:first-child { border-bottom-left-radius: var(--h-radius); }
.h-editor tbody tr:last-child td:last-child  { border-bottom-right-radius: var(--h-radius); }
.h-editor td[data-align='right'], .h-editor th[data-align='right'] { text-align: right; font-variant-numeric: tabular-nums; }
.h-editor td[data-align='center'], .h-editor th[data-align='center'] { text-align: center; }
.h-editor td.selectedCell { background: var(--h-selection); }
.h-editor td:focus-within, .h-editor th:focus-within { box-shadow: inset 0 0 0 2px var(--h-focus); }
```

Handles (desktop, appear on table hover, `--h-dur-1` fade):

- Column handle: 20 × 12px grip centered above each column, 6px above the top border. Click selects the column and opens a menu: `Align left/center/right`, `Insert left/right`, `Sort ascending/descending`, `Delete column`.
- Row handle: 12 × 20px grip in a 20px gutter left of the row. Menu: `Insert above/below`, `Duplicate`, `Delete row`.
- Grips: `textFaint` 6-dot glyph on `surfaceElevated`, 1px `border`, radius 4px. Hover `surfaceHover`. Hit area padded to 24 × 24px (2.5.8).
- Add row: 20px bar under the table, full width, `+` centered, shown on hover. Add column: 20px bar on the right edge. Both `surfaceHover` on hover.
- Column resize: 6px hit zone on each column's right border, 2px `accent` line while dragging, `col-resize` cursor. Widths are view state only (stored in `.hatch/` cache, not the Markdown), so files stay clean.
- Scroll affordance: when overflowing, a 16px gradient from `bg` to transparent on the clipped edge.

Keyboard:

- Tab / Shift+Tab: next / previous cell. Tab in the last cell adds a row.
- Enter: cell below (adds row at the end). Esc: select the whole table node.
- Arrow keys at a cell text boundary move to the neighbor cell.
- `Mod+Alt+↑/↓/←/→`: insert row or column in that direction. `Mod+Shift+Backspace`: delete row.
- All handle menu actions are also in the slash menu and the palette, so nothing requires a pointer.

Phone:

- Table scrolls horizontally inside `.h-table-wrap`, page never scrolls sideways. First column becomes `position: sticky; left: 0; background: var(--h-bg)` with a right `border-strong`.
- Cells min-width 120px, padding 10px 12px, 16px text.
- No hover grips. Tap a cell, then a floating 40px toolbar appears above the keyboard: `Row +`, `Col +`, `Align`, `…` (rest of the actions).

### 3.5 Outline panel

- Right side panel, 248px wide, `bg` background, 1px left `border`. Toggle with the top bar button and `Mod+Shift+O`. Remember open/closed per window.
- Open/close: `transform: translateX(100%) → 0`, `--h-dur-3`. The note column keeps its centered position by reserving space with a single class change on `.h-main`, not an animated width.
- Header 36px: `Outline` 12px/600 `textFaint`, padding 0 16px.
- Items: 26px tall, 13px, padding-left `16px + 12px × (level - 1)`, ellipsis.
  - H1/H2 `textMuted` 450, H3+ `textFaint`.
  - Track: 1px `border` vertical rule at x=8px. Active heading gets a 2px × 16px `accent` bar on that rule, `text` color, 500 weight. The bar slides between items with `transform` in `--h-dur-2`.
  - Hover `surfaceHover`, radius 6px.
- Active heading = last heading whose top is above 30% of the scroller, from one `IntersectionObserver`. Do not compute on every scroll event.
- Click scrolls with `scroll-margin-top: 64px` on headings and moves the caret to the heading start. Smooth scroll only when the distance is under 3 viewports, otherwise jump (fast feels better than a long smooth scroll).
- Collapse a subtree: chevron on hover, same as the tree.
- Hide the panel when a note has fewer than 2 headings, show `No headings yet` in `textFaint`.
- 760 to 1199px wide: panel overlays the content as a popover anchored to the top bar button (same size, `shadowLg`) instead of docking.
- Phone: entry in the `…` menu opens a bottom sheet, 60vh, rows 44px, tapping an item closes the sheet and scrolls.

### 3.6 Status bar

- Desktop only. 24px tall, full width of `.h-main` (not under the sidebar), `bgSubtle`, top 1px `border`. Font 12px/450, `textFaint`, `font-variant-numeric: tabular-nums`.
- Left: sync state (dot 6px + label: `Synced`, `Syncing`, `Offline`, `Local only`). Dot colors: `success`, `textFaint` with pulse, `warning`, none. The label always carries the state, the dot is decorative.
- Right, separated by 12px gaps: backlinks count (clickable, scrolls to backlinks), word count, reading time, cursor `Ln 12, Col 4` only while the editor is focused, then the save state (`Saved` fades, `Not saved` stays in `danger` with a retry button).
- Items are buttons when they do something: 20px tall, padding 0 6px, radius 4px, hover `surfaceHover` + `textMuted`.
- Word count recompute is debounced 300ms and uses the vault index for unfocused notes. Never walk the doc on every keystroke.
- On by default. Toggle in Settings › Editor.
- Phone: no status bar. Word count and backlinks go in the `…` menu. Sync state becomes a 6px dot on the account avatar in the drawer footer.

### 3.7 Settings modal

Desktop:

- Modal 800 × 580px (max `calc(100vw - 64px)` × `calc(100vh - 96px)`), `surfaceElevated`, radius 12px, `shadowLg`, backdrop `overlay`. Opens with `Mod+,`.
- Enter: opacity + `translateY(8px) → 0`, `--h-dur-3`. Exit 165ms opacity.
- Left nav 200px, `bgSubtle`, right border, padding 12px 8px. Groups `App` (General, Appearance, Editor, Hotkeys), `Extensions` (Plugins, Themes), `Account` (Account & sync). Nav items 30px, 13px, icon 16px, same states as tree rows. Search field 30px on top of the nav filters settings across all pages.
- Content: padding 24px 32px, scrolls independently. Page title 18px/600, 24px below it.
- Setting row: two columns, label + description left (label 13.5px/500 `text`, description 12.5px `textMuted`, max 420px), control right. Row min height 56px, 12px vertical padding, separated by 1px `border`. Grouped under 12px/600 `textFaint` section headers with 32px above.
- Controls: switch 32 × 18px (thumb 14px, `--h-dur-2`), select 28px tall min 160px, segmented control 28px for small enums (e.g. `Light / Dark / System`).
- Appearance page: theme gallery grid of cards, 3 columns, card 160 × 120: top 88px is a live mini-render (sidebar strip + 3 text lines + accent dot drawn from the theme's tokens), bottom row name 13px/500 + author 12px `textFaint`. Selected card: 2px `focus` ring + check badge. Hover lifts border to `borderStrong`. Below the grid: accent color swatches (8 × 24px circles), font size slider (14 to 20px, step 1), line width select (`Narrow 600 / Default 680 / Wide 800 / Full`).
- Plugins page: list rows 64px: icon 32px, name + description, version in `textFaint`, switch right, `…` for settings/uninstall. Community browser opens as a sub-page with a search field and cards. Installing shows a permission summary (what the plugin can read and write) before enabling.
- Close: Esc, close button 28px top-right of content, backdrop click. Return focus to the invoking element.

Phone:

- Full-screen sheet sliding up (`translateY(100%) → 0`, `--h-dur-3`). Top bar 52px with title and `Done` on the right.
- First screen is the nav as a grouped list (rows 48px, chevron right). Selecting pushes the page in from the right (`translateX(100%) → 0`), back button top-left.
- Setting rows stack: label + description full width, control below or right if it's a switch. Theme gallery is 2 columns.

### 3.8 Sign-in screen

Account is optional, so sign-in is never a gate. Entry points: Settings › Account, the drawer/sidebar footer avatar slot (`Sign in to sync` when signed out), and one dismissible card on first run.

Layout (desktop, inside the Account settings page or as its own window on first run):

- Centered column 360px wide, top offset 15vh.
- Hatch mark 40px (rounded 10px), 24px gap.
- Heading `Sync your vault` 22px/650, -0.02em. Subtext 14px `textMuted`, 2 lines max: `Your notes stay as files on this device. An account adds encrypted sync across devices.` 24px gap.
- Provider buttons, full width, 40px tall, radius 8px, gap 8px: `Continue with Apple`, `Continue with Google`, `Continue with GitHub`. Style: `surfaceElevated`, 1px `borderStrong`, 14px/500, 18px provider logo left-aligned at 14px, label centered. Hover `surfaceHover`. Pressed `surfaceActive`.
- Divider `or` 12px `textFaint` with 1px `border` lines, 16px vertical margin.
- Email field 40px, label above (13px/500, visible, not placeholder-only). Primary button `Email me a sign-in link`: `accent` bg, `accentFg` text, 40px. Disabled until the email is valid. Loading shows a 14px spinner and keeps the label.
- Below, 24px gap: `Continue without an account` as a text button, 14px/500 `textMuted`, hover `text`. It must be as easy to find as the primary actions.
- Legal line 12px `textFaint` at the bottom.
- After submitting: same card swaps to `Check your email` with the address in bold, a `Open mail app` button (phone) and `Use a different email`. Code entry fallback: 6 single-char inputs 44 × 52px, auto-advance, paste fills all, `autocomplete="one-time-code"`.
- Errors: inline under the field, 13px `danger`, with an icon, and `aria-describedby` on the input. No toasts for form errors.
- WCAG 3.3.8 (accessible authentication): magic link and OTP both pass. Never block paste in the code field.

Phone: same column with 20px gutters, buttons 48px tall, fields 48px with 16px text (prevents iOS zoom). Keyboard-aware: the primary button stays visible above the keyboard.

### 3.9 Community themes

Format: tokens-only JSON for v1. No arbitrary CSS. This keeps themes fast (no style recalcs from heavy selectors), safe, and stable across Hatch updates.

```json
{
  "$schema": "https://hatch.app/schema/theme-1.json",
  "id": "rose-pine-dawn",
  "name": "Rosé Pine Dawn",
  "author": "…",
  "version": "1.0.0",
  "appearance": "light",
  "tokens": { "bg": "#faf4ed", "text": "#575279", "accent": "#d7827e" },
  "fonts": { "text": "serif" }
}
```

- Required tokens: `bg`, `text`, `accent`. Everything else is derived if missing, using `color-mix()` from the base theme of the same appearance:
  - `bgSubtle = mix(bg, text 3%)`, `surface = mix(bg, text 5%)`, `surfaceHover 7%`, `surfaceActive 10%`
  - `border = mix(bg, text 10%)`, `borderStrong 16%`, `borderControl 45%`
  - `textMuted = mix(text, bg 30%)`, `textFaint = mix(text, bg 42%)`, then nudged toward `text` until 4.5:1 on `surfaceHover`.
  - `accentSoft = mix(bg, accent 7%)`, `link = accent` nudged to 4.5:1 on `bg`.
- `fonts.text` may be `sans` (Inter), `serif` (bundled Source Serif 4 variable), or `mono`. No remote fonts.
- Lint on load in `@hatch/theme` (`checkTheme(theme): Issue[]`): runs every pair from the contrast table in section 2. Themes that fail still install, but the gallery card shows a `Low contrast` badge (12px, `warning`) and the detail view lists the failing pairs. Users with `prefers-contrast: more` get auto-corrected faint/muted values.
- Applying a theme sets CSS vars on `<html>` in one `style` assignment (build a cssText string, not 40 `setProperty` calls) inside the same frame, with `transition: none` on everything for that frame to avoid a color animation flash.
- Gallery card spec is in 3.7. Preview the theme live on hover-focus for 300ms (debounced), revert on leave.

---

## 4. Typography

### Fonts (all bundled, offline)

- UI and text: **Inter Variable** via `@fontsource-variable/inter`. Import the optical-size build so large headings get Inter Display shapes automatically: `import '@fontsource-variable/inter/opsz.css'` (if that entry is absent in the installed version, use the default `index.css`, wght axis only).
- Code: **JetBrains Mono Variable** via `@fontsource-variable/jetbrains-mono`.
- Optional serif for themes: **Source Serif 4 Variable** via `@fontsource-variable/source-serif-4`, lazy-loaded only when a theme asks for it.
- Today `base.css` names `'Inter var'` but no fontsource package is installed, so every user gets a system fallback. Fix the stacks:

```css
:root {
  --h-font-ui: 'Inter Variable', -apple-system, BlinkMacSystemFont, 'Segoe UI', system-ui, sans-serif;
  --h-font-text: var(--h-font-ui);
  --h-font-mono: 'JetBrains Mono Variable', ui-monospace, 'SF Mono', Menlo, Consolas, monospace;
  --h-font-emoji: 'Apple Color Emoji', 'Segoe UI Emoji', 'Noto Color Emoji';
}
body {
  font-optical-sizing: auto;
  font-feature-settings: 'cv11', 'ss03'; /* single-storey a, round quotes. Drop ss01 (open digits look off in body text) */
}
```

- Ship latin + latin-ext subsets only. Preload the latin woff2 in `index.html` with `<link rel="preload" as="font" type="font/woff2" crossorigin>`. `font-display: swap` (fontsource default). Total cost about 110KB, one request each, cached forever in the desktop app.

### UI scale

| Role | Size / line-height | Weight | Tracking |
|---|---|---|---|
| Modal title | 18 / 24 | 600 | -0.014em |
| Palette input | 15 / 20 | 400 | -0.009em |
| Body UI (tree, menus, palette rows, settings labels) | 13 / 20 | 450, selected 550 | -0.003em |
| Secondary (descriptions, hints, crumbs) | 12.5 / 18 | 400 | 0 |
| Meta (section labels, status bar, kbd) | 12 / 16 | 500 | 0 |
| kbd | 11 / 16 | 500 | 0.01em, `tnum` |

- No uppercase section labels. Sentence case at 12px/500 reads calmer and passes contrast at smaller sizes.
- Phone: every UI size +2px (13 → 15, 12 → 14), weights unchanged.

### Note content

Base 16px desktop, 17px phone, user setting 14 to 20px. All below in `em` of the base.

| Element | Size | Line-height | Weight | Tracking | Margin top |
|---|---|---|---|---|---|
| Body | 1em | 1.65 | 400 | -0.011em | 0.75em between blocks |
| Page title (H1 first) | 2em | 1.15 | 700 | -0.022em | 0 |
| H1 | 1.75em | 1.2 | 680 | -0.02em | 1.6em |
| H2 | 1.375em | 1.25 | 650 | -0.017em | 1.5em |
| H3 | 1.125em | 1.35 | 600 | -0.012em | 1.25em |
| H4–H6 | 1em | 1.5 | 600 | -0.011em | 1.25em, H5/H6 `textMuted` |
| Heading → next block | | | | | 0.35em |
| Inline code | 0.875em | inherit | 450 | 0 | padding 0.12em 0.35em |
| Code block | 13.5px fixed | 1.55 | 400 | 0 | 1em |
| Blockquote / callout | 1em | 1.6 | 400 | -0.011em | 1em |
| Table | 15px fixed | 1.5 | 400 (th 550) | -0.006em | 1em |
| Strong | | | 620 | | |

- Text column `max-width: var(--h-measure)` (680px ≈ 72 characters at 16px), page padding 56px desktop, 20px phone.
- `text-wrap: pretty` on paragraphs, `text-wrap: balance` on headings.
- `hanging-punctuation: first` for quotes (Safari only, harmless elsewhere).
- Lists: `padding-left: 1.5em`, item spacing 0.3em, markers `textFaint` with `tnum` on ordered lists.

---

## 5. Accessibility fixes

### Focus

Replace the global rule in `base.css`:

```css
:focus-visible {
  outline: 2px solid var(--h-focus);
  outline-offset: 2px;
  border-radius: inherit;
}
/* rows inside scrollers: inset so overflow doesn't clip the ring */
.h-tree-row:focus-visible,
.h-palette-item:focus-visible,
.h-outline-item:focus-visible,
.h-menu-item:focus-visible { outline-offset: -2px; }
/* the editor shows the caret, not a ring */
.h-editor:focus-visible { outline: none; }
```

- Ring is ≥ 3.86:1 on every surface (table in section 2), meets 2.4.13 sizing at 2px.
- 2.4.11 Focus not obscured: `.h-scroll { scroll-padding-top: 56px; scroll-padding-bottom: 40px; }` so the sticky top bar and status bar never cover a focused element.
- Every icon-only button gets `aria-label` (today they only have `title`, which screen readers treat inconsistently). Keep `title` for the tooltip, or replace with a real tooltip that appears on hover and focus after 500ms.
- `kbd` hint in the search button: `aria-hidden="true"` and add `aria-keyshortcuts="Control+K"` (or `Meta+K`) to the button.

### Landmarks and live regions

- `<aside aria-label="Sidebar">`, `<nav aria-label="Notes">` around the tree, `<main>` for the note, status bar as `<footer role="contentinfo">` inside main.
- Save state: visually present, but announce only failures. `role="alert"` on `Not saved`. Do not put `Saving/Saved` in a live region, it would talk on every pause.
- Sync state change to `Offline`: `role="status"`, polite.
- Editor root: `role="textbox" aria-multiline="true" aria-label="Note: {name}"`.
- Task checkbox element: `role="checkbox"`, `aria-checked` (already set), `tabindex="-1"`, toggled with `Mod+Enter` on the line.

### Sidebar tree

Markup:

```html
<div role="tree" aria-label="Notes" aria-multiselectable="false">
  <div role="treeitem" aria-level="1" aria-setsize="5" aria-posinset="2"
       aria-expanded="true" tabindex="-1" id="t-Projects">
    <span class="h-tree-row folder">…Projects</span>
    <div role="group">
      <div role="treeitem" aria-level="2" aria-setsize="1" aria-posinset="1"
           aria-selected="true" aria-current="page" tabindex="0">…Cabin</div>
    </div>
  </div>
</div>
```

- Rows stop being `<button>`s. Each row is the `treeitem` with roving `tabindex` (one `0`, rest `-1`).
- `aria-selected` follows keyboard focus only if you want selection-follows-focus. Recommended: no. Arrow keys move focus, Enter opens. `aria-current="page"` marks the open note.

Keyboard:

| Key | Action |
|---|---|
| ↓ / ↑ | Next / previous visible item |
| → | Closed folder: expand. Open folder: first child. File: nothing |
| ← | Open folder: collapse. Otherwise: move to parent |
| Home / End | First / last visible item |
| Enter | Open note (`Mod+Enter` in new tab). Folder: toggle |
| Space | Same as Enter (toggle for folders) |
| `*` | Expand all siblings |
| Type characters | Typeahead to next item starting with typed string (500ms buffer) |
| F2 | Rename inline |
| Delete | Move to trash, with confirm dialog |
| Shift+F10 / Menu key | Context menu |
| Mod+Shift+E | Focus the tree from anywhere (reveal current note) |
| Esc | Return focus to the editor |

Virtualize the tree at > 500 visible rows, but keep `aria-setsize`/`aria-posinset` from the full model so counts stay right.

### Command palette (combobox + listbox in a dialog)

```html
<div role="dialog" aria-modal="true" aria-label="Search notes and commands">
  <input role="combobox" aria-expanded="true" aria-controls="pal-list"
         aria-autocomplete="list" aria-activedescendant="pal-opt-3">
  <div id="pal-list" role="listbox" aria-label="Results">
    <div role="group" aria-labelledby="pal-g-recent">
      <div id="pal-g-recent" role="presentation">Recent</div>
      <div id="pal-opt-3" role="option" aria-selected="true">Obsidian</div>
    </div>
  </div>
  <div role="status" aria-live="polite" class="sr-only">5 results</div>
</div>
```

- Options are `div role="option"`, not buttons, and are not tabbable. Focus never leaves the input. Today the list is `<button>`s, which puts every result in the Tab order.
- Keys: ↓/↑ move (wrap at ends), PageDown/PageUp jump 8, Home/End when the input is empty, Enter runs, `Mod+Enter` opens in new tab, Esc closes, Tab does nothing (focus trap with one stop).
- On open, save `document.activeElement`. On close, restore it. If it was the editor, restore the selection too.
- Result count announced in the polite status, debounced 400ms.
- Backdrop is `aria-hidden` and the rest of the app gets `inert` while open.

### Menus (context menu, `…` note menu, table handle menus)

- `role="menu"` container, `role="menuitem"` items, `menuitemcheckbox`/`menuitemradio` for toggles, `role="separator"` between groups. Trigger has `aria-haspopup="menu"` and `aria-expanded`.
- Focus moves to the first item on open. ↓/↑ wrap, Home/End, typeahead, → opens a submenu, ← or Esc closes it, Enter/Space activates, Tab closes the menu and moves on.
- Items 30px desktop, 44px phone. Destructive items use `danger` text and come last.

### Slash menu (listbox driven from the editor)

- Popup `role="listbox" aria-label="Insert block"`, items `role="option"`.
- While open, set on the editor's contenteditable: `aria-haspopup="listbox"`, `aria-expanded="true"`, `aria-controls="slash-list"`, `aria-activedescendant="slash-opt-n"`. Remove all four on close. Focus stays in the editor so typing keeps filtering.
- ↑/↓ move, Enter/Tab insert, Esc closes and leaves the `/text` in place.

### Dialogs (settings, confirm, icon picker)

- `role="dialog"` + `aria-modal="true"` + `aria-labelledby` the visible title. Confirm dialogs use `role="alertdialog"` with `aria-describedby`.
- Use native `<dialog>` with `showModal()`. It gives you the top layer, inert background and Esc for free, and costs no JS.
- Initial focus: the first field, or the least destructive button in confirms.
- Settings nav is `role="tablist" aria-orientation="vertical"`, items `role="tab"` with `aria-controls`, pages `role="tabpanel"`. ↑/↓ move between tabs, activation is automatic.

### Target size and pointer alternatives (WCAG 2.2)

- 2.5.8 Target size: every control ≥ 24 × 24px including spacing. Grips and the chevron hit area are specified at 24px above. Phone targets are 40 to 48px.
- 2.5.7 Dragging: every drag (tree move, cover reposition, table column resize, row reorder) has a non-drag path: `Move to…`, arrow keys in reposition mode, `Resize column` in the column menu with a numeric input.
- 3.2.6 Consistent help: put `Help & feedback` in the same spot (sidebar footer `…` and Settings) on every screen.

---

## Suggested order

1. Tokens + contrast fixes (sections 2, issues 1, 7, 8). Half a day, biggest visible win.
2. Fonts bundled (section 4). Everything after this is judged against the real typeface.
3. Sidebar rows + tree a11y (issue 4, 3.2, 5 tree). Same component, do it once.
4. Palette restyle + combobox semantics (issue 6, 5 palette).
5. Top bar + status bar + outline (issue 5, 3.5, 3.6). They share the scroll observer.
6. Table node (3.4), slash menu (3.3), then page icon/cover (3.1).
7. Settings modal (3.7), themes (3.9), sign-in (3.8).
