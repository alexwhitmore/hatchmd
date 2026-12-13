# Design rules

Binding for every change to Hatch's interface: the app, its plugins' built-in UI, components in notes, and published sites. Read this before touching a style or a component. Every line is a decision. When a rule and a screenshot disagree, the screenshot is wrong.

These rules cover the interface. A person's own notes (their headings, bold text, tables) follow the editor's content styles, not these.

## Never

- Raw hex colors outside token definitions. Use the tokens below.
- Gradients for decoration. Allowed: the canvas dot grid, a fade that says "there's more" (mask), and the covers a person picks for a note.
- Glows, and shadows on anything that doesn't float. The one exception is buttons, which use `--h-shadow-button` (a hairline and a soft drop, lit from above).
- Cards inside cards.
- All caps, small-caps labels, or "eyebrow" labels above headings.
- Title Case in headings, buttons or menus. Sentence case everywhere.
- Font weights other than 400 and 500 in the interface.
- Font sizes off the type scale.
- Icons inside rounded boxes or circles. Icons stand on their own.
- Emojis in interface copy. (Emojis people choose as a note's icon are content.)
- Numbered list styling (01, 02, 03) for anything that isn't an ordered list in a note.
- A check in a circle as a status. Say the status in words, or use a plain check.
- Avatars that fan out on hover.
- Colored bars on the edge of selected rows. Selection is a background tint. A contents list's "you are here" mark on its rail (the Outline panel, a docs page's On this page) is not a selection and stays.
- A letter in a rounded square standing in for a logo.
- Accent color on anything that isn't active, selected, focused or a link. A badge counting active filters may use it. Anything else stays neutral.
- Interface animations of 300ms or more, bounce or overshoot easing, staggered entrances.
- Transitions on keyboard-driven highlights (menus, lists). They move at once. Only pointer hover may ease.
- Vague marketing words in the interface: seamless, unlock (except encryption), supercharge, effortless, powerful, magic, robust, blazing, cutting-edge, world-class. Say what it literally does.
- Em dashes and exclamation marks in interface text. Use a period, comma or colon, and say what happened calmly. `scripts/lint/copy.mjs` fails on these, on trailing ellipses and on the words above in the app's own strings.
- A subtitle that restates its heading.
- Ellipses (…) in interface text: not in buttons, menu items, labels, placeholders or status text. "Delete account", not "Delete account…". "Search notes", not "Search notes…".
- Skeletons and loading screens. Content holds its final size from the start: render it sooner, keep the previous content until the new arrives, or reserve the space empty (a spinner only through `.h-wait`).
- Hand-written loading labels ("Saving…", "Loading…"). A busy button keeps its own label, turns disabled and shows a spinner after the label. Use the shared Button's `loading` flag, never swap the text.
- One-off controls. Buttons, checkboxes, inputs, menus and focus rings come from the shared components and classes. Extend those (a variant or a flag) instead of styling a new one.
- A toast that repeats what the screen already shows. A rename, a move, a switch turned on, a passkey added, a list that lost a row: the change itself is the feedback.
  - A toast is for what the person can't see: an error, a save that failed, a background job's result, a copy to the clipboard, a file written outside the app, or a side effect elsewhere (links updated in other notes).
  - Deleting is the one action that keeps an Undo toast, because it is the quick way back. Everything else that can be taken back goes on Cmd+Z outside text fields (`store.files.undoLast`), not a toast button.

## Always

### Color tokens

All defined in `packages/theme/src/index.ts`. Themes set them, components read them.

| Role | Token |
| --- | --- |
| Page background | `--h-bg` |
| Quiet background (sidebar, board columns) | `--h-bg-subtle` |
| Surface (fields, chips) | `--h-surface` |
| Raised surface (buttons, menus, dialogs) | `--h-surface-elevated` |
| Hover and pressed | `--h-surface-hover`, `--h-surface-active` |
| Text | `--h-text` |
| Secondary text | `--h-text-muted` |
| Tertiary text, hints | `--h-text-faint` |
| Borders | `--h-border`, `--h-border-strong` |
| Field borders (3:1 against the page) | `--h-border-control` |
| Accent (active, selected) | `--h-accent`, `--h-accent-soft`, `--h-accent-text` |
| Focus | `--h-focus` |
| Links | `--h-link` |
| Tags | `--h-tag`, `--h-tag-bg` |
| Status | `--h-info`, `--h-warning`, `--h-danger`, `--h-success` and their `-bg` and `-border` |
| Text on photos and scrims | `--h-on-image` |
| Code (one per kind of token, read on `--h-code-bg`) | `--h-syntax-comment`, `-keyword`, `-string`, `-number`, `-function`, `-type`, `-property` |

Data colors (`--hb-c1` to `--hb-c8` for charts, `--h-canvas-*` for canvas cards, `--h-peer-*` for people editing together) are token definitions too. The first chart color is neutral.

### Type scale

Interface only. Defined in `packages/theme/src/base.css`.

| Token | Size | Use |
| --- | --- | --- |
| `--h-text-xs` | 11px | Keys, counts |
| `--h-text-sm` | 12px | Hints, captions, section labels |
| `--h-text-ui` | 13px | Secondary UI text, menus on dense screens |
| `--h-text-base` | 14px | Default interface text, buttons |
| `--h-text-md` | 15px | Phone interface text |
| `--h-text-lg` | 18px | Dialog and panel titles |
| `--h-text-xl` | 22px | Page titles (a collection's name) |

In the desktop app (a pointer, not a finger) the sidebar's rows are `--h-text-ui` and the name in the top bar is `--h-text-base` (`styles/37-desktop.css`). A narrow desktop window keeps these sizes: it isn't a phone.

Weights: `--h-weight-regular` (400) and `--h-weight-medium` (500). Nothing else in the interface. What people write in a note has its own reading weights, so headings stay bold: `--h-weight-note-title`, `-h1`, `-h2`, `-heading`, `-strong`, `-label` and `-soft` (packages/theme/src/base.css). Only the editor's note content and published pages use them.

### Corners

| Token | Radius | Use |
| --- | --- | --- |
| `--h-radius-xs` | 4px | Small buttons, badges, keys |
| `--h-radius-sm` | 6px | Buttons, fields, menu items, rows |
| `--h-radius` | 8px | Large buttons, cards |
| `--h-radius-lg` | 10px | Menus, popovers, dialogs |
| `--h-radius-xl` | 12px | Sheets on phones |
| `50%` | | Avatars, color swatches, handles |

### Controls

- Heights: 26px (`sm`), 30px (default), 40px (`lg`). Fields are 32px. Menu items are 32px.
- Buttons: `.h-btn` (lit white), `.primary` (dark), `.flat` (tint), `.ghost` (nothing until hovered), `.danger`. A ghost button that toggles has `aria-pressed="true"` when on.
- A control's label is one line. When space runs short, the text beside it wraps or the control moves under it, never the label itself. The shared classes set `white-space: nowrap`, and `controlLabels.test.ts` fails on a stylesheet that undoes it.
- Icon buttons: `.h-icon-btn` (30px), `.sm` (26px) and `.sm.xs` (22px, `size="xs"`). A button inside a row (a file in the tree) is `xs`, so the row's hover shows all around it, never edge to edge. `.raised` is lit, for one that floats over content. `.on-image` reads on a photo. A toggle that is on has `aria-pressed="true"`.
- Toolbars: `.h-toolbar` holds buttons that float together (canvas tools, the toolbar over selected text, zoom on the graph). `.sm` is the tight one for small icon buttons. `.h-toolbar-sep` divides groups.
- Rows you can press: `.h-row`. Color swatches: `.h-swatch`.
- Tooltips: every icon button and swatch shows Hatch's own (`installTooltips` in `@hatch/ui-dom`), never the browser's `title`. The text is the button's `aria-label`, or `data-tip` when that should be shorter. A shortcut goes in `aria-keyshortcuts` (`hotkey` on `IconButton`, `Button` and `iconButton`) and shows after the text. Anything else that needs a tooltip opts in with `data-tip`.
- Outside React (plugins, the editor) the same controls come from `@hatch/ui-dom`. `packages/app/src/controls.test.ts` fails on a control made any other way.
- Badges: `.h-badge`, sentence case, 11px, medium.
- Checkboxes and radio buttons: `.h-checkbox` and `.h-radio-input` (16px, from `CONTROLS_CSS` in `packages/theme`). One definition for tasks, forms, settings and sites. Never a native or one-off box.
- Menu rows keep 2px between them, so a focused row and a hovered one never merge.
- An open menu or popover holds the page still (`useFloating`, or `lockScroll` outside React), so it stays beside its anchor.
- On touch screens (`pointer: coarse`) every control takes a press on at least 44px (`--h-tap`), and text fields are 16px so iOS doesn't zoom. `packages/app/src/styles/34-touch.css` does this for the shared controls: big ones grow, small ones keep their look and get a larger press area. A new control goes in one of its two lists.
- Nothing makes the page scroll sideways. Only wide content (a table, code, a chart, a board) scrolls, inside its own box.
- Focus: `--h-focus-ring` on controls (a 2px ring with a 1px gap and a soft halo). Plain elements get a 2px outline, offset 2px.

### Layout

- At 760px and up the open page is one panel (`.h-main`): the page background, a hairline border, `--h-radius-lg`, inset `--h-gap` (8px) from the window. The sidebar and a docked side panel are the window's chrome, on `--h-bg-subtle` with no dividers of their own (`styles/43-panel.css`). Phones and narrow windows stay edge to edge.
- The first rows of the sidebar, the page's top bar and the side panel center on one line, and so do the Mac window buttons. A new top row keeps to it.
- Don't add lines to the chrome. Group with space and the panel edge instead.

### Shadows

- Floating things only. Menus, popovers, the selection toolbar and tooltips sit close to the page: `--h-shadow-md`. Dialogs, toasts, the canvas toolbar and things being dragged: `--h-shadow-lg`.
- Buttons: `--h-shadow-button`, `--h-shadow-button-primary`.

### Motion

| Token | Time | Use |
| --- | --- | --- |
| `--h-dur-1` | 100ms | Hover, press, color changes |
| `--h-dur-2` | 160ms | Menus and popovers appearing |
| `--h-dur-3` | 220ms | Panels and dialogs appearing |

- Easing: `--h-ease` in, `--h-ease-exit` out. Exits are faster than entries, or instant.
- Buttons press to `scale(0.97)`.
- A status that shows and goes ("Saved") may stay longer, but its fade is 200ms. Activity indicators (the sync dot) may pulse while work is happening.
- `prefers-reduced-motion` turns movement off.

### Checking

- Every screen change gets screenshots: light, dark, and a 375px to 390px phone. `scripts/tour.py` takes the full set with a realistic vault.
- `scripts/a11y-check.py` must pass.
- `scripts/fit-check.py` must pass. It opens every panel (and its empty state), settings tab, menu and dialog on desktop with the sidebar and panel at their narrowest, in light and dark, and fails on a label that wraps, text cut off with no ellipsis, a control squashed narrower than its label, or an icon button that fills its row.
- Anything that loads late or changes after a click (a count, a status, an error, a panel's data): run `python3 scripts/layout-shift.py run <url> <label> --only <screen or flow>` and fix what moves. It loads cold on a slow connection at phone and desktop width, which `e2e-steady` doesn't.
- `scripts/responsive-check.py` must pass. It opens every screen at 320, 375 and 390 wide and in landscape, and fails on anything that sticks out of the screen, a touch target under 44px, a text field under 16px, or any of the fit-check problems above.

## Rule checks

Every rule in this document maps to an automated check or is marked manual with the reason a machine can't decide it reliably.

| Rule | Check |
| --- | --- |
| Raw hex or rgb colors outside token definitions | `design/no-raw-color` in `scripts/lint/design.mjs` |
| New CSS colors or `var(--h-*)` colors without a `TOKENS` entry | `design/unknown-color-token` in `scripts/lint/design.mjs`, plus `packages/theme/src/catalog.test.ts` and `packages/theme/src/theme.test.ts` |
| Gradients for decoration | `design/no-gradient` in `scripts/lint/design.mjs` |
| Glows, drop shadows and hand-made shadows | `design/shadow` in `scripts/lint/design.mjs` (whether the element actually floats is manual: layout context) |
| Cards inside cards | Manual (visual nesting depends on rendered layout and surface roles, not one class name) |
| All caps, small caps or eyebrow labels | `design/no-caps` in `scripts/lint/design.mjs` (CSS transforms and small-caps). Literal all-caps strings and eyebrow copy are manual (acronyms like SSO, SCIM and PDF would false-positive) |
| Title Case instead of sentence case | Manual (proper nouns, product names and acronyms make static detection noisy) |
| Font weights other than 400 and 500, or raw numeric weights | `design/font-weight` in `scripts/lint/design.mjs` |
| Font sizes off the type scale, or raw sizes in `font` shorthand | `design/font-size` in `scripts/lint/design.mjs` |
| Raw px spacing off the 4px spacing tokens (`--h-space-1` to `--h-space-12`) | `design/spacing` in `scripts/lint/design.mjs` |
| Raw `z-index` literals instead of `--h-z-*` tokens | `design/z-index` in `scripts/lint/design.mjs` |
| Corners off the radius scale or undefined `--h-radius-*` tokens | `design/radius` in `scripts/lint/design.mjs` |
| Icons from Lucide via `<Icon>` / `@hatch/icons` only | `hatch/use-icon` in `scripts/lint/conventions.mjs` (blocks external icon libs, inline `<svg>` and unknown `<Icon name>`) |
| Icons inside rounded boxes or circles | Manual (depends on computed ancestor box styles around the icon) |
| Emojis in interface copy | `design/copy-emoji` in `scripts/lint/copy.mjs` |
| Numbered list styling (`01`, `02`, `03`) outside note lists | Manual (can't tell decorative numbering from real numbers or dates statically) |
| Check in a circle as a status | Manual (depends on whether the icon stands for a status vs a category or callout) |
| Avatars that fan out on hover | Manual (visual hover transform pattern) |
| Colored bars on the edge of selected rows | Manual (can't distinguish a selection bar from a blockquote, callout or outline rail border statically) |
| Letter in a rounded square as a logo | Manual (visual composition) |
| Accent color only on active, selected, focused or link states | Manual (semantic state of an element can't be decided from CSS alone) |
| Animations 300ms or more, raw durations, overshoot easing | `design/motion` in `scripts/lint/design.mjs`, plus `browser/transition-all` and `browser/animate-layout` in `scripts/lint/browser.mjs` (staggered entrances are manual) |
| Transitions on keyboard highlights, ungated `:hover` on touch | `design/hover-gate` in `scripts/lint/design.mjs` (keyboard-vs-pointer class semantics are manual) |
| Vague marketing words in interface copy | `design/copy-hype` in `scripts/lint/copy.mjs` |
| Em dashes and exclamation marks in interface text | `design/copy-em-dash` and `design/copy-exclamation` in `scripts/lint/copy.mjs` |
| Subtitle that restates its heading | Manual (semantic comparison of two strings) |
| Ellipses (`…`) in interface text and hand-written loading labels | `design/copy-ellipsis` in `scripts/lint/copy.mjs` (swapping a button label without an ellipsis is manual) |
| Skeletons and loading screens | Manual (visual pattern), guarded for shift by `e2e-steady` and `scripts/layout-shift.py` |
| One-off controls and external UI libraries (Radix, raw shadcn UI) | `hatch/no-external-ui` in `scripts/lint/conventions.mjs` and `packages/app/src/controls.test.ts` (checks shared classes, DOM/React parity, control ARIA roles and demo CSS) |
| Native `<select>` dropdowns in app code | `hatch/use-select` in `scripts/lint/conventions.mjs` and `e2e-select` |
| Native `<input type="date">` / time inputs in app code | `hatch/use-date-picker` in `scripts/lint/conventions.mjs` |
| Browser `title` tooltips instead of Hatch tooltips | `hatch/no-title-tooltip` in `scripts/lint/conventions.mjs`, `packages/app/src/controls.test.ts` and `e2e-tooltips` |
| Control labels stay on one line | `packages/app/src/controlLabels.test.ts`, `scripts/fit-check.py` and `scripts/responsive-check.py` |
| Menu rows keep 2px gap, open menus lock scroll | `scripts/e2e-select.py` and `scripts/e2e-keyboard.py` (new floating surfaces are also reviewed manually for `useFloating` / `lockScroll`) |
| Touch targets 44px+, text fields 16px+, no horizontal page scroll | `scripts/responsive-check.py` and `scripts/device-check.py` |
| Keyboard focus rings and screen reader behavior | `scripts/a11y-check.py`, `e2e-focus-ring` and `e2e-ring-clip` (no ring cut off by a scrolling or clipping box) |
| Floating placement clears notch, home bar and keyboard | `hatch/visible-viewport` in `scripts/lint/conventions.mjs`, `scripts/device-check.py` and `e2e-keyboard` |
| Redundant toasts and Undo toast policy | Manual (depends on whether the screen already shows the state change) |
| `prefers-reduced-motion` turns movement off | Global rule in `packages/theme/src/base.css` (custom JS animations are manual) |
| Visual match in light, dark and phone width | Manual review of `scripts/tour.py` screenshots |

