//! Hatch's Markdown for Rune. One top-level block of a note, drawn the way Hatch draws it:
//! callouts (`> [!tip] Title`), `[[wiki links]]`, `#tags`, task boxes you can tick, hidden
//! `^block-ids`, and
//! ```` ```progress ```` and ```` ```chart ```` blocks, on top of rune-kit's `Markdown` (tables,
//! code, Mermaid, links, images).
//!
//! ```no_run
//! # use hatch_rune_markdown::HatchMarkdown;
//! # struct App;
//! # impl App { fn open(&mut self, _: &str) {} fn filter(&mut self, _: &str) {} }
//! # let kit = rune_kit::Kit::neutral(true);
//! let view = HatchMarkdown::new("> [!tip] Ship it\n> Read [[Launch plan]] #beta", "b0")
//!     .on_wiki(|s: &mut App, target, _| s.open(target))
//!     .on_tag(|s: &mut App, tag, _| s.filter(tag))
//!     .build(&kit);
//! ```

pub mod base;
pub mod blocks;
pub mod front;
pub mod syntax;

use std::rc::Rc;

use rune::{Color, El, Tx, col};
use rune_kit::{Callout, CalloutVariant, InputEdit, InputTransform, Kit, Markdown, MarkdownRenderers, MarkdownStyle, TextLink};

pub use syntax::{Found, Tone};

type Handler<S> = Rc<dyn Fn(&mut S, &str, &mut Tx)>;
type TaskHandler<S> = Rc<dyn Fn(&mut S, usize, bool)>;

/// Progress and chart blocks; add your own with `.with_fence(..)` and pass the set to
/// [`HatchMarkdown::renderers`].
pub fn renderers(k: &Kit) -> MarkdownRenderers {
    let (k1, k2) = (k.clone(), k.clone());
    MarkdownRenderers::new()
        .with_fence("progress", move |src, _| blocks::progress(src, &k1))
        .with_fence("chart", move |src, _| {
            use std::hash::{Hash, Hasher};
            let mut h = std::collections::hash_map::DefaultHasher::new();
            src.hash(&mut h);
            blocks::chart(src, &format!("chart-{:x}", h.finish()), &k2)
        })
}

pub struct HatchMarkdown<'a, S> {
    src: &'a str,
    key: String,
    on_wiki: Option<Handler<S>>,
    on_tag: Option<Handler<S>>,
    on_task: Option<TaskHandler<S>>,
    renderers: Option<MarkdownRenderers>,
    defs: String,
}

impl<'a, S: 'static> HatchMarkdown<'a, S> {
    pub fn new(src: &'a str, key: impl Into<String>) -> Self {
        HatchMarkdown { src, key: key.into(), on_wiki: None, on_tag: None, on_task: None, renderers: None, defs: String::new() }
    }

    /// A `[[wiki link]]` was clicked: its target as written (`Folder/Note#Heading`).
    pub fn on_wiki(mut self, f: impl Fn(&mut S, &str, &mut Tx) + 'static) -> Self {
        self.on_wiki = Some(Rc::new(f));
        self
    }

    /// A `#tag` was clicked: the tag without `#`.
    pub fn on_tag(mut self, f: impl Fn(&mut S, &str, &mut Tx) + 'static) -> Self {
        self.on_tag = Some(Rc::new(f));
        self
    }

    /// A task box was ticked: the byte offset of `[` in this block's source, and the new state.
    /// Replace `src[offset + 1..offset + 2]` with `x` or a space.
    pub fn on_task(mut self, f: impl Fn(&mut S, usize, bool) + 'static) -> Self {
        self.on_task = Some(Rc::new(f));
        self
    }

    pub fn renderers(mut self, r: MarkdownRenderers) -> Self {
        self.renderers = Some(r);
        self
    }

    /// The note's link reference definitions (`[ref]: https://..`), which can sit anywhere in
    /// the note, so `[text][ref]` links in this block resolve.
    pub fn definitions(mut self, defs: impl Into<String>) -> Self {
        self.defs = defs.into();
        self
    }

    pub fn build(self, k: &Kit) -> El {
        if let Some(c) = syntax::callout(self.src) {
            return self.callout(c, k);
        }
        self.markdown(self.src, true, k)
    }

    fn callout(&self, c: syntax::Callout, k: &Kit) -> El {
        let variant = match c.tone {
            Tone::Success => CalloutVariant::Success,
            Tone::Warning | Tone::Question => CalloutVariant::Warning,
            Tone::Danger => CalloutVariant::Danger,
            Tone::Quote => CalloutVariant::Neutral,
            Tone::Note | Tone::Tip => CalloutVariant::Info,
        };
        // Folded callouts (`[!note]-`) are drawn open: there's no fold toggle here yet, and a
        // body you can't reach is worse than one that's always shown.
        let mut out = Callout::new().variant(variant).title(syntax::plain(&c.title));
        if !c.body.trim().is_empty() {
            // Task offsets inside a callout would point into the unquoted copy, so its boxes
            // stay read-only here.
            out = out.child(self.markdown(&c.body, false, k));
        }
        col().key(self.key.clone()).w_full().py(4.0).child(out.build(k))
    }

    /// rune-kit's task boxes draw their unticked outline in `border_weak`, about 1.2:1 on the
    /// page (WCAG asks 3:1 for a control's edge), so they're drawn in the muted icon colour, and
    /// ticked ones solid like Hatch's.
    /// Table edges and the quote bar use [`edge`], which reads in both themes.
    fn style(k: &Kit) -> MarkdownStyle {
        MarkdownStyle::from_kit(k)
            .task_checkbox(16.0, k.radius.sm, 8.0, None, k.c.text_base, k.c.bg_base, Color::TRANSPARENT, k.c.icon_muted)
            .table_outline(Some(edge(k)))
            .table_rules(edge(k))
            .table_header_weight(500.0)
            .table_header_fill(head_fill(k))
            .quote_rule(edge(k))
    }

    fn markdown(&self, src: &str, tasks: bool, k: &Kit) -> El {
        // Definitions go after the block, so task offsets into `src` stay the same.
        // Not after code, where an unclosed fence would swallow them.
        let code = src.trim_start().starts_with("```") || src.trim_start().starts_with("~~~") || src.starts_with("    ");
        let src = if self.defs.is_empty() || code || !src.contains(']') { src.to_owned() } else { format!("{src}\n\n{}", self.defs) };
        let wiki = self.on_wiki.clone();
        let tag = self.on_tag.clone();
        let mut md = Markdown::new(&src)
            .key(format!("{}-md", self.key))
            .input_transform(InputTransform::new(|raw: &str| {
                let mut edits: Vec<(usize, InputEdit)> = syntax::table_pipe_escapes(raw).into_iter().map(|at| (at, InputEdit::insert(at, "\\"))).collect();
                edits.extend(syntax::block_ids(raw).into_iter().map(|r| (r.start, InputEdit::delete(r))));
                edits.sort_by_key(|(at, _)| *at);
                edits.into_iter().map(|(_, e)| e).collect()
            }))
            .text_links(1u8, |run: &str| {
                syntax::find(run)
                    .into_iter()
                    .map(|f| match f {
                        Found::Wiki { range, target, label } => TextLink::new(range, format!("hatch-wiki:{target}")).text(label),
                        Found::Tag { range, tag } => TextLink::new(range, format!("hatch-tag:{tag}")),
                    })
                    .collect()
            })
            .on_link_tx(move |s: &mut S, url: &str, tx: &mut Tx| {
                if let Some(t) = url.strip_prefix("hatch-wiki:") {
                    if let Some(f) = &wiki {
                        f(s, t, tx);
                    }
                } else if let Some(t) = url.strip_prefix("hatch-tag:") {
                    if let Some(f) = &tag {
                        f(s, t, tx);
                    }
                } else if url.starts_with("https://") || url.starts_with("http://") || url.starts_with("mailto:") {
                    let _ = tx.open_url(url);
                }
            })
            .renderers(self.renderers.clone().unwrap_or_else(|| renderers(k)))
            .style(Self::style(k));
        match (&self.on_task, tasks) {
            (Some(f), true) => {
                let f = f.clone();
                md = md.on_task(move |s: &mut S, _key: &str, offset: usize, checked: bool| f(s, offset, checked));
            }
            _ => md = md.tasks_read_only(),
        }
        md.build(k)
    }
}

/// True when `src` draws nothing on its own, like a block of link reference definitions; show
/// such a block as its source so it can still be seen and edited.
pub fn draws_nothing(src: &str) -> bool {
    !src.trim().is_empty() && rune_markdown::Parser::new(src).next().is_none()
}

/// Every link reference definition in `src` (lines like `[ref]: https://..`), one per line.
pub fn definitions(src: &str) -> String {
    let mut out = String::new();
    for line in src.lines() {
        let t = line.trim_start();
        if line.len() - t.len() < 4
            && t.starts_with('[')
            && !t.starts_with("[^")
            && t.find("]:").is_some_and(|at| at > 1)
        {
            out.push_str(t);
            out.push('\n');
        }
    }
    out
}

/// A table's header row: the window colour in light, a faint lift in dark (the dark window
/// colour would read as a hole in the page).
pub fn head_fill(k: &Kit) -> Color {
    if k.dark { Color::WHITE.alpha(0.04) } else { k.c.layer_01 }
}

/// Hairlines (table edges, the quote bar, empty progress) that stay visible in the dark theme,
/// where rune-kit's own weak border is about 1.1:1 on the page.
pub fn edge(k: &Kit) -> Color {
    if k.dark { Color::WHITE.alpha(0.12) } else { k.c.border_weak }
}
