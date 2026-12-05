---
name: hatch-design-system
description: Use before building or changing any Hatch interface (a screen, component, style, plugin UI, block or published site) or any user-facing code. Makes new work match the existing design exactly and meet Hatch's accessibility, performance and security bar.
---

# Building Hatch UI that matches

Hatch has one look, and new work must be indistinguishable from what's already there. Don't invent. Find the closest existing thing and reuse it.

The rules live in the repo. This skill tells you which to read and in what order. It doesn't repeat them, so read the files.

## 1. Read first

1. `AGENTS.md`: commands, where things live, rules, traps.
2. `docs/design-rules.md`: binding. The Never list, tokens, type scale, corners, controls, shadows, motion. When a rule and a screenshot disagree, the screenshot is wrong.
3. `docs/design/unslop/report.md` and `docs/design/unslop/after/*.png`: what the design looks like now, and why some defaults were rejected (button shadows, note content type, link and tag colors).
4. For the area you're touching, the matching `docs/*.md` and any `docs/reviews/*.md`. Read their Resolution sections so you don't undo a fix.

## 2. Find the closest existing pattern

Before writing markup or CSS:

- Open the kit page (`pnpm dev`, then `http://localhost:5173/?kit`, source in `packages/app/src/components/Kit.tsx`). Every shared control and state is there: buttons, icon buttons, toolbars, swatches, fields, tabs, menus, popovers, sites, dialogs, toasts, sidebar rows, note content, component editing.
- Find a screen that already does something like what you need (`packages/app/src/components/`, styles in `packages/app/src/styles/NN-area.css`) and copy its structure and classes.
- If nothing fits, extend the shared piece with a variant or a flag. Don't make a one-off.

## 3. Build with the shared pieces only

- React: `packages/app/src/components/ui.tsx` (`Button`, `Menu`, `MenuButton`, `Dialog`, `Confirm`, `Popover`, `Segmented`, `Switch`, `SwitchRow`, `Range`, `Keys`, `Spinner`, `useFloating`), and `Select` in `components/Select.tsx` for every dropdown (lint bans a native `<select>` in the app).
- Outside React (plugins, editor): `@hatch/ui-dom` (`button`, `iconButton`, `segmented`, `toolbar`, `row`, `menuItem`, `input`, `swatch` and more). Same markup as the React ones.
- Icons: `components/Icon.tsx` in React, `iconSvg` from `@hatch/icons` outside it. New ones only through `scripts/icons.map.json` and `scripts/build-icons.py`. Icons stand alone, never in a box or circle.
- Styles: `var(--h-*)` tokens only, in the matching `src/styles/` file inside `layer(hatch.app)`, with specific class names (`h-<area>-…`). Need a value no token has? Add the token in `packages/theme`, don't hardcode it.
- Busy buttons use the `loading` flag. Never swap the label to "Saving…".
- `packages/app/src/controls.test.ts` fails on any hand-made button or field.

## 4. Copy and text

Sentence case. No em dashes, semicolons, ellipses, emojis or marketing words. Speak to the person ("Your notes stay on this device"). No subtitle that repeats its heading.

## 5. Every UI also must

- Work by keyboard and screen reader. Clickable things are buttons, not divs with `onClick`. Keyboard highlights move instantly.
- Work at 320 to 390px wide with 44px touch targets and 16px fields. Add new controls to a list in `styles/34-touch.css`. Nothing scrolls the page sideways.
- Look right in light and dark.
- Respect `prefers-reduced-motion`. Motion uses `--h-dur-*` and `--h-ease*`, under 300ms.

## 6. Performance

- Don't add a dependency for something small. Most features are our own packages. Check bundle size with `pnpm --filter @hatch/web build` when you add imports.
- Long lists are virtualized like the file tree (`scripts/e2e-bigvault.py` covers 3,000 notes). Don't render a whole vault.
- Compute derived data during render or with `useMemo`. `useEffect` only syncs with things outside React.
- Don't block typing: saves are debounced, heavy work is deferred or batched. `scripts/perf.py <url>` measures load and a 2,000-block note. Run it when you touch the editor, vault or startup.
- Movement uses `transform` and `opacity`, never width, height or position, so it doesn't cause layout.

## 7. Security

- The vault is the user's. Never rewrite files they didn't change, never save over one you couldn't parse, keep fields you don't understand.
- Nothing secret in the vault. Tokens go in device settings.
- User HTML goes through `sanitizeHtml`. No `dangerouslySetInnerHTML` or `innerHTML` with unsanitized input.
- Server input is hostile: size limits, ownership checks, rate limits by `clientIp`, mail only to confirmed addresses.
- Community plugins stay in their sandboxed iframe and get only what their permissions allow.
- Desktop (Electron): keep `contextIsolation`, `sandbox`, `nodeIntegration: false`, the window-open handler and the `will-navigate` block in `apps/desktop/main/main.ts` as they are.
- Security-sensitive work gets a written review in `docs/reviews/review-<area>-<n>.md`.

## 8. Check before you say it's done

1. `pnpm lint` and `pnpm typecheck` are clean. Fix the code, never the lint baseline or a disable comment.
2. `scripts/check.sh affected` while building, the full `scripts/check.sh` once at the end.
3. Look at the new state on `?kit`, or add it there if it's a new shared state.
4. `python3 scripts/tour.py <url> <dir>`, then look at the light, dark and phone screenshots next to `docs/design/unslop/after/`. If yours looks different from its neighbors, it's wrong.
5. `scripts/a11y-check.py` and `scripts/responsive-check.py` pass.
6. A new user-facing feature gets a browser suite in `scripts/` and an entry in `scripts/affected.py`.
