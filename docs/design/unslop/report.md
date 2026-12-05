# Unslop UI report

The rules now live in `docs/design-rules.md`. Screenshots are in `before/` and `after/` next to this file. They're the same 20 screens, taken by `scripts/tour.py` with a realistic vault: light, dark and phone.

## Phase 1: what was found

- **Type:** 16 font sizes (10 to 22px, with halves like 12.5 and 13.5). Nine weights (400 to 700, with 450, 550, 620, 650 and 680).
- **Caps:** uppercase labels on badges and one collection label, plus uppercase, letter-spaced section titles on published sites.
- **Fake logo:** a letter in an orange rounded square standing in for the vault's logo.
- **Icons in circles and boxes:**
  - a person icon in a circle on the account button
  - boxed glyphs in the slash menu
  - boxed icons on template gallery cards
- **Check in a circle:** marking the selected theme.
- **Shadows on things that don't float:** board cards, collection board cards, theme studio cards, the switch thumb and the graph scope toggle.
- **Raw colors:** `#fff` on cover buttons, the danger hover, the switch thumb, editor image tools and peer avatars. A theme-unaware white on a dark scrim used the accent's foreground, which is near black in dark themes.
- **Accent where nothing was active:** the progress bar fill and the first chart color.
- **Gradient:** the blank card placeholder on published sites.
- **Motion:**
  - the "Saved" status faded over about half a second
  - buttons moved down on press instead of scaling
- **Copy:** no marketing words found. "Unlock" appears only for encrypted vaults, where it's the literal action.

What was already in place and kept:
- the theme token set
- the 100, 160 and 220ms motion tokens
- `--h-ease` and `--h-ease-exit`
- instant keyboard highlights in menus and lists
- the control tokens from the Campsite pass

## Phase 2: rules

`docs/design-rules.md` has a Never list and an Always list. The Always list covers the token table, the 7-step type scale, two weights, five corner radii, control sizes, shadows and motion in milliseconds.

Decided against the prompt's defaults:
- **Buttons keep a shadow.** It's a hairline and a soft drop. It was asked for in the Campsite pass and is the one written exception to "shadows only on floating things."
- **Notes keep their own type.** Headings, bold and tables inside a person's notes are content, so the two-weight rule covers the interface only.
- **Links and tags keep their colors.** Links use `--h-link` and tags use `--h-tag`, so they aren't the accent.
- **Data colors are allowed.** Charts, canvas cards and live-editing peers use them. The first chart color is now neutral.

## Phase 3: fixes

- **Type:** every interface size now uses one of 7 tokens (11, 12, 13, 14, 15, 18, 22px). Every interface weight is 400 or 500. 27 style files were changed, plus published site styles.
- **Corners:** stray values (2, 3, 7, 9, 10, 12px) moved onto the radius tokens.
- **Caps:** all uppercase and its letter spacing removed, in the app and on published sites.
- **Vault logo:** the letter square is gone. The vault's name stands alone.
- **Account button:** a plain person icon with no circle. Signed-in avatars use a neutral background instead of the accent.
- **Slash menu and gallery:** glyphs stand on their own. Gallery cards lost their icons, since the kind ("Template", "Collection") is already written on each card.
- **Selected theme:** shown by an accent border, with no check in a circle.
- **Shadows:** removed from board cards, collection cards, studio cards, the switch thumb and the graph toggle.
- **Colors:** a new `--h-on-image` token for text on photos and scrims, used for cover buttons and peer avatars. The danger hover now uses the page color.
- **Neutral data:** progress fills use the text color, and the first chart color is a neutral gray.
- **Motion:** "Saved" stays for 1.4 seconds, then leaves in 200ms. Buttons press to `scale(0.97)`.
- **Published sites:** the blank card placeholder is a flat surface.

## Phase 4: checks

- All 20 screens were re-taken: light, dark and phone. No clipped text, no broken dark mode, no gradients or glows.
- `scripts/a11y-check.py` passes.
- The full `scripts/check.sh` passes.

## Phase 5: cuts

- The vault's letter logo.
- Icons on gallery cards.
- The selected-theme badge.
- Second shadows on cards.

## Found, not fixed

- **The sync dot pulses** while syncing. It's an activity indicator, and the rules allow it in writing.
- **Note covers can be gradients.** They're a person's choice, like a photo.
- **Opening the drawer on a phone draws a focus ring around the current note.** This only shows when the drawer opens without a tap, as in the tour script. A real tap doesn't show it.
- **The canvas dot grid** is a background pattern that marks the canvas. It stays.
