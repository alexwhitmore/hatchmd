# Rune issues found while building Hatch on Rune

Each one was hit building this app, against Rune `dev` at `38491be`. They're written up to send to [anomalyco/rune](https://github.com/anomalyco/rune/issues), which takes issues, not pull requests.

## 1. On stable Rust, a git dependency on Rune fails with "no matching package named `rune`"

**Repro.** A new crate on Rust 1.97 (stable when this was written) with only:

```toml
[dependencies]
rune = { git = "https://github.com/anomalyco/rune", rev = "38491be6f1639599929992e62c70a1c94fd6dbc9" }
```

`cargo build` says:

```
error: no matching package named `rune` found
location searched: Git repository https://github.com/anomalyco/rune?rev=38491be6f1639599929992e62c70a1c94fd6dbc9
```

**Cause.** Cargo 1.97 can't load Rune's workspace: `crates/rune/Cargo.toml` sets `default-features = false` on `rune-codecs`, which the workspace dependency already declares, and older Cargo refuses that (`default-features = false cannot override workspace's default-features`). Cargo then drops the whole workspace and reports the package as missing. Rune's own `rust-toolchain.toml` pins 1.99.1, but a downstream crate doesn't read it.

**Fix asked for.** Set `rust-version = "1.99"` in `[workspace.package]` (and inherit it in each crate), so older Cargo says which Rust is needed, and mention the minimum Rust in "Add it" in the README.

**Workaround.** Put `rust-toolchain.toml` with `channel = "1.99.1"` in the app.

## 2. Unticked task boxes in `Markdown` are below 3:1 contrast in both themes

**Repro.** `Markdown::new("- [ ] one\n- [x] two").on_task(..).build(&Kit::neutral(dark))`, snapshot at scale 2, read the outline pixel against the page.

| Theme | Page | Outline | Contrast |
| --- | --- | --- | --- |
| dark | `#121314` | `#1F2021` | 1.14:1 |
| light | `#F0F1F4` | `#D1D2D4` | 1.34:1 |

WCAG 2.2 (1.4.11, non-text contrast) asks 3:1 for the edge that shows a control is there. The outline is `c.border_weak` (`crates/rune-kit-core/src/markdown/style.rs`, `TaskPaint::border_off`). Unticked boxes are nearly invisible in dark mode.

**Fix asked for.** Default `border_off` to a token that clears 3:1 on `page` (for example `c.icon_muted`, which measures 7.5:1 dark and 5.3:1 light).

**Workaround.** `MarkdownStyle::task_checkbox(.., border_off: k.c.icon_muted)`, as `markdown/src/lib.rs` does.

## 3. Markdown table edges and the quote bar nearly vanish in the dark theme

**Repro.** `Markdown::new("> quote\n\n| a | b |\n|---|---|\n| 1 | 2 |").build(&Kit::neutral(true))`, snapshot at scale 2, read the pixels.

**Seen.** The table outline and row rules are `#1F2021` on a `#121314` page, about 1.14:1, and the quote bar is about the same. In light they're plainly visible. `MarkdownStyle::from_kit` takes `table_outline`, `table_rule` and `quote_rule` from `border_muted` / `layer_03`, which in `Kit::neutral(true)` are white at 5.5% and 8.5%.

**Fix asked for.** A stronger hairline in the dark neutral kit for these, or `border_base`/`border_strong` values that reach about 1.5:1 or more. WCAG doesn't require 3:1 for table rules, but at 1.1:1 a table reads as loose text.

**Workaround.** `.table_outline(Some(Color::WHITE.alpha(0.12))).table_rules(..).quote_rule(..)` on the style when dark (`markdown/src/lib.rs`, `edge`).
