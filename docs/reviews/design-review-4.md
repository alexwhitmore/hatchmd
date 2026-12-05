# Design review 4: graph, import, images, attachments, theme studio, panel tabs

Scope: the six new surfaces, in Hatch Light and Hatch Dark at 1360px and 390px (touch), driven with Playwright against `:4173/?e2e`. Screenshots are in `/tmp/claude-0/review4/` (`d-` desktop, `m-` phone).

What works: text contrast passes everywhere measured (lowest 4.67:1), reduced motion is honoured, import copy is plain and honest, the lightbox returns focus, and the graph has a real list twin.

Not verified: reaching an image with the keyboard alone (my arrow-key attempt did not select it, which may be my test), and behaviour with a real screen reader.

## High

**H1. Arrow keys in the panel tabs move the panel but not focus** (`Chrome.tsx`, `RightPanel`. `m-light-attachments.png`)
Measured in all four configs: after ArrowRight the panel switches, but `document.activeElement` stays on the old tab, now `tabindex="-1"`. The focus ring sits on Graph while Attachments is selected. Cause: `e.currentTarget` is null inside `requestAnimationFrame`.
Fix:
```tsx
const list = e.currentTarget
requestAnimationFrame(() => list.querySelector<HTMLElement>('[aria-selected="true"]')?.focus())
```
Also give each tab `id={`h-tab-${id}`}` and the panel `aria-labelledby` pointing at it. Today the tabpanel has no name.

**H2. Graph links are close to invisible** (`graph.ts`, `colors.line`. `d-dark-graph-all.png`)
Edges use `--h-border-strong`: 1.39:1 on the light canvas, 1.57:1 on dark. The links are the content (WCAG 1.4.11 asks 3:1).
Fix: `line: css('--h-border-control')` (3.2:1 light, about 3.9:1 dark). Keep the dimmed state at `globalAlpha = 0.5`.

**H3. Opening a panel leaves keyboard focus behind** (`graph:open`, `attachments:open`, Close panel)
After `>graph` or Ctrl+Shift+G focus is on `body`. The panel comes after the whole editor and the status bar in tab order. After "Close panel" focus is `body` again.
Fix:
- When a command shows a panel, focus the selected tab.
- On close, focus `.h-panel-toggle` in the top bar.

**H4. Delete confirm in attachments times out and drops focus** (`attachments.ts`)
"Sure?" disarms after 3 seconds, the list is rebuilt and focus lands on `body` (measured). That is too short for many users (WCAG 2.2.1), and delete has no undo.
Fix:
- Remove the timer. Disarm on `blur` and on Escape, then put focus back on that row's Delete button.
- Label: "Delete?" is clearer than "Sure?".
- Toast: `Deleted old.png` with an `Undo` action that writes the bytes back.
- The summary `<p>` should be `role="status"` so "2 files, 1 not used" is announced after a delete.

**H5. Theme studio accepts a bad colour silently** (`ThemeStudio.tsx`. `d-light-studio-form-invalid.png`)
Typing `zzz` in Accent turns the swatch black, the status still says "Readable everywhere (WCAG AA)" and Save writes the previous colour. Nothing tells the user.
Fix:
- On the hex input: `aria-invalid={!valid}`, with `border-color: var(--h-danger)`.
- Replace the help text while invalid: "Use a hex colour like #2f6fdb." Keep the swatch on the last good colour.
- Use `aria-disabled` on Save while any field is invalid.

## Medium

**M1. Panel title truncates at 1360px** (`d-dark-attachments-sure.png`)
Five tabs plus close leave 55px, so the header reads "Attach…". The title also repeats the selected tab.
Fix: hide it visually above 760px (`.h-rightpanel-title { position:absolute; clip-path: inset(50%); }`) and left-align the tabs with `padding-left: 8px`. Keep the visible title on the phone sheet, where it fits.

**M2. Selected tab and scope button rely on a 1.27:1 fill**
`--h-surface-active` on `--h-bg` is 1.27:1 (1.16:1 on the phone sheet in dark).
Fix: `.h-rightpanel-tab[aria-selected='true'] { box-shadow: inset 0 -2px 0 var(--h-accent); }`. For `.h-graph-scope[aria-pressed='true']` add `box-shadow: inset 0 0 0 1px var(--h-border-control)`.

**M3. Touch targets shrink on the phone**
- Panel tabs and close are 28px. `.h-rightpanel-tools .h-icon-btn` overrides the 40px phone rule.
- `.h-graph-scope` is 26px, `.h-attach-btn` 24px, import buttons 30px (the studio buttons are 44px).
Fix inside `@media (max-width: 759px)`:
```css
.h-rightpanel-tools .h-icon-btn { width: 40px; height: 40px; }
.h-graph-scope, .h-attach-btn { height: 36px; padding: 0 12px; }
.h-import .h-btn { height: 44px; }
```

**M4. Graph has no zoom or pan without a mouse wheel**
The canvas sets `touch-action: none` and only listens to `wheel`, so a phone cannot zoom at all. Keyboard users cannot pan or zoom, and dragging has no alternative (WCAG 2.5.7).
Fix: add three 28px icon buttons at the right of `.h-graph-bar`: "Zoom out", "Zoom in", "Fit". Fit sets `userView = false`.

**M5. The list twin jumps the layout and clips its focus ring** (`d-light-graph-list-focus.png`)
Tabbing in reveals a 160px list, the canvas shrinks and the graph refits. Only the bottom edge of the ring shows because the list scrolls.
Fix:
- Overlay the list instead: `.h-graph { position: relative }` and `.h-graph-list:focus-within { position: absolute; inset: auto 0 0 0; background: var(--h-surface-elevated); border-top: 1px solid var(--h-border); padding: 4px; }`.
- `.h-graph-list button:focus-visible { outline-offset: -2px; }`.
- The list stops at 200 notes while the label says "the same notes". Add a last item: "And 340 more. Use search to open them."

**M6. Import errors land far from the action, in terse words** (`m-light-import-error.png`)
"Not a zip file" appears under the source list, 4px below the last line.
Fix:
- Render the error inside `.h-drop`, above the button, with `margin-top: 12px` if it stays outside.
- Copy: "That .zip could not be opened. Export again and pick the new file."
- "Reading files…" is not announced. Give the `<p>` in `.h-drop` `role="status"`.
- On touch, hide "Drop an export here" (`@media (pointer: coarse)`).
- Add the standard close button to the dialog header. On a phone the only way out is tapping the backdrop.

**M7. Studio loses focus and context**
- Focus is on `body` after "Make a theme" and after Cancel (measured). Fix: focus the Name input on mount, and the "Make a theme" button on return.
- The heading still says "Community themes". Fix: add `<h3>Make a theme</h3>` at the top of the form.
- At 1360px the readability status and Save sit below the fold. On the phone the preview scrolls away before the first colour field. Fix: make `.h-row-actions` and `.h-studio-check` a sticky footer (`position: sticky; bottom: 0; background: var(--h-surface-elevated); padding: 12px 0`). On phones use `.h-studio-preview { position: sticky; top: 0; min-height: 0; height: 168px; z-index: 1 }`.

**M8. "Adjusted slightly" undersells what happened**
With `#5a625a` on `#15161a` the text is replaced by a far lighter colour, but the field keeps the typed value and the saved JSON stores the dim one.
Fix copy: "Your text colour was too dim on this background. Hatch uses {theme.tokens.text} instead." Show the colour actually used.

**M9. Resize handle is hard to see and hard to hit** (`d-dark-image-selected.png`)
14px target on desktop. On light images the white handle with a `#d3d3d9` border is about 1.5:1 against the image.
Fix:
```css
.h-image-handle { background: #fff; border: 1px solid rgb(0 0 0 / 0.55); box-shadow: 0 0 0 1px rgb(255 255 255 / 0.7); }
.h-image-handle::after { content: ''; position: absolute; inset: -6px; }
```

## Low

- **Image has no hints.** Double-click and Shift+Arrow are invisible. Add `title="Double-click to view. Shift+Arrow to resize."` on `.h-image`, and announce "Width 442 pixels" through a polite live region after a keyboard resize.
- **Lightbox backdrop.** At 0.82 the note text shows through on the light theme (`d-light-lightbox.png`). Use `rgb(0 0 0 / 0.9)`.
- **Label halo colour.** Labels are stroked with `--h-bg` on a `--h-bg-subtle` canvas, which leaves a white glow in light. Use `css('--h-bg-subtle')`.
- **Labels collide.** "Welcome to Hatch" and "Cabin build" touch at 264px. Skip a label when its box overlaps one already drawn.
- **Graph count is silent.** Add `aria-live="polite"` to `.h-graph-count`.
- **Attachment actions are 2px off the filename.** Row padding is 6px, the offset is 4px. Use `.h-attach-actions { margin-left: -6px; margin-top: 2px; }`.
- **Switch target is 32x18.** Wrap the "Try it on the whole app" row in a `<label>` so the whole row toggles.
- **Import step two.** "Put them in a new folder named" reads oddly with one note. Use "New folder name".
