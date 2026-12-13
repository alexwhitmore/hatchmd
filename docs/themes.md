# Making a theme

Make a custom Hatch theme by adding a JSON file at `.hatch/themes/<id>.json` in your vault with three required colors (`bg`, `text` and `accent`). Your custom themes appear alongside Hatch's seven built-in themes in **Settings**, **Appearance**.

![Settings, Appearance, with the built-in themes](images/app/themes-light.webp#gh-light-mode-only)
![Settings, Appearance, with the built-in themes](images/app/themes-dark.webp#gh-dark-mode-only)

```json
{
  "id": "forest",
  "name": "Forest",
  "appearance": "dark",
  "tokens": { "bg": "#121a16", "text": "#e3ece6", "accent": "#7fc79a" }
}
```

Hatch fills in every other token from those three: surfaces, borders, muted text, links, tags, code and callouts.

## Readable by default

After filling in tokens, Hatch checks every pair of text and background colors that carries meaning. Anything under WCAG AA (4.5:1 for text, 3:1 for controls) is nudged until it passes, including values you set yourself. A theme can't ship unreadable labels.

The nudge changes lightness only, worked out in OKLCH (where lightness is what the eye sees). A pale yellow accent becomes a darker yellow link, not a brown one, and the move is the smallest that passes. `ensureContrast()`, `toOklch()` and `fromOklch()` in `@hatchmd/theme` do this.

## More contrast

Settings, Appearance, Contrast: Standard, More, or System (follows `prefers-contrast: more`). More works on any theme, built in or yours, because it only moves lightness (`moreContrast()`):

- Secondary text, hints and links reach 7:1 (WCAG AAA), body text about 15:1.
- Icons and field edges reach 4.5:1.
- Dividers get one step stronger.
- Backgrounds and the accent stay as the theme has them.
- Tag colors read at 7:1 too, a tag's remove button shows at full strength, and progress bars get a stronger track.

Secondary text is also checked on the app window around the page (`windowBg()`), a step deeper than `bgSubtle` in light themes, since the sidebar sits on it.

Pages that don't choose for themselves (published sites, the editor package) follow the system: hints use the secondary text color and dividers get one step stronger.

- Every theme carries two extra tokens for this: `borderHc` and `borderStrongHc`.
- Hatch works them out from your `borderStrong` and `borderControl`, so you don't need to set them. You can if you want other colors.
- In high-contrast mode, Hatch switches borders to those two tokens automatically.

## Every token, described

Each token has a plain description, a kind of value and the words people use for it, in `TOKENS` from `@hatch/theme` (`--h-accent` is "the brand color", "more room between paragraphs" is `--h-gap`). The same map drives:

- `.hatch/theme.schema.json`, written by "Create a starter theme". A theme that points at it with `"$schema": "../theme.schema.json"` gets each token explained on hover in VS Code, and a misspelled one flagged.
- `checkTokens()`, which checks names and values the way a type checker would: unknown names get the nearest real one, a size must be a length, a time must be a time, nothing may load a file, and colors that change readable pairs must still pass contrast.
- The MCP tool `design_tokens` (the whole map, the best matches for a request in words, or a check of values), so an agent picks the right token and checks it before writing.

## Design tokens (Figma, Tokens Studio, Style Dictionary)

`toDesignTokens(theme)` writes a theme in the W3C Design Tokens format (2025.10), every token with its `$type` and `$description`. Colors and shadows come from the theme, and fonts, sizes, corners, weights and motion from Hatch's defaults.

A design tokens file works as a theme file too. Put it in `.hatch/themes/` with the theme's id and appearance in its root `$extensions["md.hatch"]` (`toDesignTokens` writes them). A token counts when its last name is a theme key (`accent`, `bg-subtle`), and aliases like `{brand.primary}` are followed. `fromDesignTokens()` returns what it found, the paths it couldn't place and any problems.

## Overriding theme tokens

Override any token in the `tokens` object of `.hatch/themes/<id>.json`:

```json
{
  "tokens": {
    "bg": "#121a16",
    "text": "#e3ece6",
    "accent": "#7fc79a",
    "link": "#9cd9b3",
    "codeText": "#d8e6dd"
  }
}
```

Color tokens accept plain colors only: hex, `rgb()`, `rgba()`, `hsl()` or `hsla()`. Shadow tokens accept plain CSS `box-shadow` lists. Any other value is ignored so a theme can't load images or URLs. Use `.hatch/theme.schema.json` or the `design_tokens` MCP tool for the full token list.

## Code colors

Code blocks are colored by seven tokens: `syntaxComment`, `syntaxKeyword`, `syntaxString`, `syntaxNumber`, `syntaxFunction`, `syntaxType` and `syntaxProperty`. A theme that leaves them out gets Hatch's palette, nudged until each color reads on its own `codeBg`.

To change them without writing JSON, open the theme studio and expand Code colors. Only the colors you change are saved.

The highlighter is `@hatch/highlight`. It knows JavaScript and TypeScript, Python, Rust, Go, Java and its relatives, C and C++, shell, SQL, CSS, HTML and XML, JSON, YAML, TOML and diffs. Other fences stay plain.

## Fonts

Add `"fonts": { "text": "serif" }` to use Source Serif for note text. `sans` and `mono` also work. Fonts ship with the app, so nothing downloads.

## Try it

Settings, Community themes, then "Create a starter theme". Edit the file and press "Reload themes".

## Controls

Buttons, fields and badges share one set of tokens in `packages/theme/src/base.css`:
- Heights: `--h-control-sm` (26px), `--h-control` (30px), `--h-control-lg` (40px), `--h-field` (32px), `--h-menu-item` (32px).
- Radius: `--h-radius-xs` (4px) for small buttons and badges, `--h-radius-sm` (6px) for buttons and fields, `--h-radius` (8px) for large buttons, `--h-radius-lg` (10px) for menus and dialogs.
- `--h-shadow-md` (the `shadowMd` token) is under menus and popovers. `--h-shadow-lg` (`shadowLg`) is under dialogs and toasts.
- `--h-shadow-button` lights a button from above. `--h-shadow-button-primary` is for dark buttons.
- `--h-focus-ring` is the keyboard focus look: a ring in the theme's focus color, with a gap and a soft halo.
- Checkboxes and radio buttons have one look, `CONTROLS_CSS` in `packages/theme/src/controls.ts`. Put `h-checkbox` on a checkbox and `h-radio-input` on a radio button. The app installs the rules with its theme, and sites carry them in `site.css`.

Published sites use the same spacing, radius and shadow tokens.

Button classes: `.h-btn` with `primary`, `flat`, `ghost` or `danger`, and `sm` or `lg`. Badges: `.h-badge` with `caps`, `accent`, `success`, `warning` or `danger`.
