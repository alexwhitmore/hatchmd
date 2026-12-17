//! Hatch on Rune: an experiment, not the desktop app. A vault's notes in a sidebar, a note drawn
//! as rendered Markdown blocks, and click-to-edit on any block (the block's own Markdown in a
//! native text field). Every edit saves at once, and a note changed on disk (an agent writing
//! to it) reloads while you aren't editing it.
//!
//! `HATCH_VAULT=/path/to/vault cargo run --release`. Without it, a copy of the showcase vault in
//! the temp folder opens, so trying it never touches a real vault.
//! Headless: `cargo run -- --snap shot.png --scene note --size 1200x780`.

mod vault;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Instant, SystemTime};

use rune::tok::type_;
use rune::{AppSpec, Color, Cx, El, FileDialogOptions, ScrollSpec, TextEdit, TextStyle, Tx, Waker, col, el, row, spacer, text, text_input};
use hatch_rune_markdown::{HatchMarkdown, base, renderers};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, TextInput};
use std::rc::Rc;

use vault::{Doc, Kind, Note};

static STARTED: OnceLock<Instant> = OnceLock::new();

struct State {
    vault: PathBuf,
    notes: Vec<Note>,
    query: TextEdit,
    open: Option<usize>,
    doc: Doc,
    /// The block being edited, and its text in `edit`.
    editing: Option<usize>,
    edit: TextEdit,
    /// What the open note holds on disk, as last read or written.
    saved: String,
    saved_mtime: Option<SystemTime>,
    status: &'static str,
    /// Time from process start to the first view, in ms.
    first_view_ms: Option<f64>,
}

fn default_vault() -> PathBuf {
    if let Some(v) = std::env::var_os("HATCH_VAULT") {
        return PathBuf::from(v);
    }
    let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/showcase-vault");
    let dst = std::env::temp_dir().join("hatch-rune-vault");
    if !dst.exists() {
        copy_dir(&src, &dst);
    }
    dst
}

fn copy_dir(src: &Path, dst: &Path) {
    let _ = fs::create_dir_all(dst);
    let Ok(entries) = fs::read_dir(src) else { return };
    for e in entries.flatten() {
        let to = dst.join(e.file_name());
        if e.path().is_dir() {
            copy_dir(&e.path(), &to);
        } else {
            let _ = fs::copy(e.path(), to);
        }
    }
}

impl State {
    fn load(vault: PathBuf) -> State {
        let notes = vault::scan(&vault);
        let first = notes.iter().position(|n| n.folder.is_empty()).or(if notes.is_empty() { None } else { Some(0) });
        let mut s = State {
            vault,
            notes,
            query: TextEdit::new(""),
            open: None,
            doc: Doc::default(),
            editing: None,
            edit: TextEdit::new(""),
            saved: String::new(),
            saved_mtime: None,
            status: "",
            first_view_ms: None,
        };
        // HATCH_NOTE=<folder/title> opens that note first (for pictures of every note).
        let wanted = std::env::var("HATCH_NOTE").ok().and_then(|w| {
            s.notes.iter().position(|n| if n.folder.is_empty() { n.title == w } else { format!("{}/{}", n.folder, n.title) == w })
        });
        if let Some(i) = wanted.or(first) {
            s.open_note(i);
        }
        s
    }

    fn open_note(&mut self, i: usize) {
        self.commit();
        let Some(note) = self.notes.get(i) else { return };
        self.saved = fs::read_to_string(&note.path).unwrap_or_default();
        self.saved_mtime = vault::modified(&note.path);
        self.doc = Doc::parse(&self.saved);
        self.open = Some(i);
        self.status = "";
    }

    fn start_edit(&mut self, i: usize) {
        if self.editing == Some(i) {
            return;
        }
        self.commit();
        let Some(block) = self.doc.blocks.get(i) else { return };
        self.edit = TextEdit::new(block.src.clone());
        self.edit.focused = true;
        self.edit.set_caret(block.src.len());
        self.editing = Some(i);
    }

    /// The note's text with the block being edited put back in.
    fn current_text(&self) -> String {
        match self.editing {
            Some(i) if i < self.doc.blocks.len() => {
                let mut d = self.doc.clone();
                d.blocks[i].src = self.edit.text.clone();
                d.text()
            }
            _ => self.doc.text(),
        }
    }

    /// Stop editing: the edited text is split into blocks again (one edit can make several).
    fn commit(&mut self) {
        let Some(i) = self.editing.take() else { return };
        let mut d = self.doc.clone();
        if let Some(b) = d.blocks.get_mut(i) {
            b.src = self.edit.text.clone();
        }
        let text = d.text();
        self.doc = Doc::parse(&text);
        self.save(text);
    }

    fn save(&mut self, text: String) {
        if text == self.saved {
            return;
        }
        let Some(note) = self.open.and_then(|i| self.notes.get(i)) else { return };
        match fs::write(&note.path, &text) {
            Ok(()) => {
                self.saved_mtime = vault::modified(&note.path);
                self.saved = text;
                self.status = "Saved";
            }
            Err(_) => self.status = "Couldn't save",
        }
    }

    /// Opens the note a `[[wiki link]]` names: by path from the vault root, else by name.
    fn open_target(&mut self, target: &str) {
        let path = target.split('#').next().unwrap_or(target).trim().trim_end_matches(".md").to_lowercase();
        let by_path = |n: &Note| {
            let rel = if n.folder.is_empty() { n.title.clone() } else { format!("{}/{}", n.folder, n.title) };
            rel.to_lowercase() == path
        };
        let found = self.notes.iter().position(by_path).or_else(|| self.notes.iter().position(|n| n.title.to_lowercase() == path));
        match found {
            Some(i) => self.open_note(i),
            None => self.status = "No note with that name",
        }
    }

    /// Ticks or clears the task box whose `[` is at `offset` in block `i`.
    fn set_task(&mut self, i: usize, offset: usize, checked: bool) {
        self.commit();
        let Some(b) = self.doc.blocks.get_mut(i) else { return };
        if b.src.get(offset..offset + 1) != Some("[") || b.src.get(offset + 2..offset + 3) != Some("]") {
            return;
        }
        b.src.replace_range(offset + 1..offset + 2, if checked { "x" } else { " " });
        let text = self.doc.text();
        self.save(text);
    }

    fn add_block(&mut self) {
        self.commit();
        if let Some(last) = self.doc.blocks.last_mut()
            && !last.gap.ends_with("\n\n") {
                last.gap = format!("{}{}", last.gap.trim_end_matches('\n'), "\n\n");
            }
        self.doc.blocks.push(vault::Block { kind: Kind::Markdown, src: String::new(), gap: "\n".into() });
        let i = self.doc.blocks.len() - 1;
        self.start_edit(i);
    }

    fn new_note(&mut self) {
        self.commit();
        let mut n = 1;
        let path = loop {
            let name = if n == 1 { "Untitled.md".to_owned() } else { format!("Untitled {n}.md") };
            let p = self.vault.join(name);
            if !p.exists() {
                break p;
            }
            n += 1;
        };
        if fs::write(&path, "").is_ok() {
            self.notes = vault::scan(&self.vault);
            if let Some(i) = self.notes.iter().position(|x| x.path == path) {
                self.open_note(i);
                self.add_block();
            }
        }
    }
}

fn init() -> State {
    State::load(default_vault())
}

fn kit(cx: &Cx<State>) -> Kit {
    Kit::neutral(cx.system_dark())
}

fn view(s: &State, cx: &mut Cx<State>) -> El {
    let k = kit(cx);
    row().w_full().h_full().fill(k.c.page).child(sidebar(s, &k)).child(page(s, &k))
}

fn sidebar(s: &State, k: &Kit) -> El {
    let name = s.vault.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "Vault".into());
    let head = row()
        .h(36.0)
        .gap(6.0)
        .center_y()
        .child(text(name).font(type_::TITLE).color(k.c.text_base).grow(1.0).truncate())
        .child(small_button(k, "new-note", "New", |s: &mut State, _| s.new_note()))
        .child(small_button(k, "open-vault", "Open…", |_: &mut State, tx: &mut Tx| {
            tx.open_folder(
                FileDialogOptions { title: "Open vault".into(), ..Default::default() },
                |s: &mut State, picked, _| {
                    if let Ok(Some(dir)) = picked {
                        *s = State::load(dir);
                    }
                },
            );
        }));
    let search = TextInput::new(&s.query).width(None).placeholder("Search notes").on_edit(|s: &mut State| &mut s.query).build(k);
    let q = s.query.text.trim().to_lowercase();
    let mut list = col().key("notes").w_full().gap(1.0);
    let mut folder: Option<&str> = None;
    let selected = if k.dark { k.c.layer_03 } else { k.c.layer_02 };
    for (i, n) in s.notes.iter().enumerate() {
        let hit = match q.strip_prefix('#') {
            Some(t) => n.tags.iter().any(|x| x.to_lowercase() == t || x.to_lowercase().starts_with(&format!("{t}/"))),
            None => n.title.to_lowercase().contains(&q) || n.folder.to_lowercase().contains(&q),
        };
        if !q.is_empty() && !hit {
            continue;
        }
        if folder != Some(n.folder.as_str()) {
            folder = Some(n.folder.as_str());
            if !n.folder.is_empty() {
                list = list.child(
                    text(n.folder.clone()).key(format!("folder-{i}")).font(type_::SECTION).color(k.c.text_faint).pt(12.0).pb(4.0).px(8.0),
                );
            }
        }
        let on = s.open == Some(i);
        list = list.child(
            row()
                .key(format!("note-{i}"))
                .role("button")
                .label(n.title.clone())
                .focusable(true)
                .h(28.0)
                .px(8.0)
                .radius(k.radius.sm)
                .center_y()
                .fill(if on { selected } else { Color::TRANSPARENT })
                .hover_fill(if on { selected } else { k.c.hover })
                .child(text(n.title.clone()).font(type_::BODY).color(if on { k.c.text_strong } else { k.c.text_base }).truncate())
                .on_press(move |s: &mut State| s.open_note(i)),
        );
    }
    let foot = match s.first_view_ms {
        Some(ms) => format!("{} notes · first view {ms:.0} ms", s.notes.len()),
        None => format!("{} notes", s.notes.len()),
    };
    col()
        .key("sidebar")
        .w(264.0)
        .h_full()
        .fill(k.c.layer_01)
        .border_sides([0.0, 1.0, 0.0, 0.0], k.c.border_weak)
        .px(10.0)
        .pt(12.0)
        .pb(10.0)
        .gap(8.0)
        .child(head)
        .child(search)
        .child(list.scroll(ScrollSpec::default()).grow(1.0).min_h(0.0))
        .child(text(foot).key("foot").font(type_::LABEL).color(k.c.text_faint).px(4.0))
}

fn small_button(k: &Kit, key: &str, label: &str, f: impl Fn(&mut State, &mut Tx) + 'static) -> El {
    Button::new(label).control_size(ControlSize::Small).variant(ButtonVariant::Ghost).on_press(f).build(k).key(key)
}

fn page(s: &State, k: &Kit) -> El {
    let Some(note) = s.open.and_then(|i| s.notes.get(i)) else {
        return col().grow(1.0).h_full().center().child(text("No notes in this folder").font(type_::BODY).color(k.c.text_muted));
    };
    let crumb = if note.folder.is_empty() { note.title.clone() } else { format!("{} / {}", note.folder, note.title) };
    let bar = row()
        .key("bar")
        .h(40.0)
        .px(16.0)
        .center_y()
        .child(text(crumb).font(type_::LABEL).color(k.c.text_muted).truncate())
        .child(spacer())
        .child(text(s.status).key("status").font(type_::LABEL).color(k.c.text_faint));

    let rows: Rc<Vec<base::Row>> = Rc::new(
        s.notes.iter().map(|n| base::Row { name: n.title.clone(), folder: n.folder.clone(), props: n.props.clone(), tags: n.tags.clone() }).collect(),
    );
    let bk = k.clone();
    let fences = renderers(k).with_fence("base", move |src, _| {
        base::view(src, &rows, &bk, Rc::new(|s: &mut State, i: usize, _: &mut Tx| s.open_note(i)))
    });
    let mut body = col().key("doc").w_full().max_w(720.0).px(24.0).pt(32.0).pb(160.0).gap(10.0);
    // A note that starts with its own `# Heading` shows it as the page title, in place of the
    // file name; clicking it edits that heading.
    let h1 = s.doc.blocks.iter().position(|b| b.kind == Kind::Markdown).filter(|&i| {
        let src = &s.doc.blocks[i].src;
        src.starts_with("# ") && !src.contains('\n')
    });
    let title_text = h1.map_or_else(|| note.title.clone(), |i| s.doc.blocks[i].src[2..].trim().to_owned());
    if h1.is_none_or(|i| s.editing != Some(i)) {
        let mut title = text(title_text).key("title").font(TextStyle::new(30.0, 700.0)).color(k.c.text_strong).wrap().pb(6.0).px(8.0);
        if let Some(i) = h1 {
            title = title.on_press(move |s: &mut State| s.start_edit(i));
        }
        body = body.child(title);
    }
    for (i, b) in s.doc.blocks.iter().enumerate() {
        let editing = s.editing == Some(i);
        if h1 == Some(i) && !editing {
            continue;
        }
        let inner = if editing {
            col()
                .key("editor-wrap")
                .w_full()
                .radius(k.radius.md)
                .fill(k.c.layer_02)
                .border(1.0, k.c.border_focus)
                .padding(10.0)
                .child(
                    text_input(&s.edit, TextStyle::new(14.0, 400.0).mono().lh(22.0))
                        .key("editor")
                        .w_full()
                        .return_inserts_newline(true)
                        .on_edit(|s: &mut State| &mut s.edit),
                )
                .on_escape(|s: &mut State, _| s.commit())
        } else if b.kind == Kind::Front {
            properties(s, k)
        } else {
            HatchMarkdown::new(&b.src, format!("md-{i}"))
                .on_wiki(|s: &mut State, target, _| s.open_target(target))
                .on_tag(|s: &mut State, tag, _| s.query = TextEdit::new(format!("#{tag}")))
                .on_task(move |s: &mut State, offset, checked| s.set_task(i, offset, checked))
                .renderers(fences.clone())
                .build(k)
        };
        let mut wrap = col().key(format!("blk-{i}")).w_full().radius(k.radius.md).px(8.0).py(2.0).child(inner);
        if !editing {
            wrap = wrap.hover_fill(k.c.layer_01).on_press(move |s: &mut State| s.start_edit(i));
        }
        body = body.child(wrap);
    }
    body = body.child(
        el().key("add-block")
            .w_full()
            .h(80.0)
            .on_press(|s: &mut State| s.add_block()),
    );
    col()
        .grow(1.0)
        .h_full()
        .min_w(0.0)
        .child(bar)
        .child(col().key("scroller").w_full().grow(1.0).min_h(0.0).items_center().child(body).scroll(ScrollSpec::default()))
}

fn properties(s: &State, k: &Kit) -> El {
    let mut grid = col().key("props").w_full().gap(4.0).py(6.0);
    for (key, value) in s.doc.properties() {
        grid = grid.child(
            row()
                .gap(12.0)
                .child(text(key).font(type_::LABEL).color(k.c.text_muted).w(110.0))
                .child(text(value).font(type_::BODY).color(k.c.text_base).wrap().grow(1.0).shrink()),
        );
    }
    grid
}

/// Runs each frame and once a second: saves edits as they happen, notices blur, and reloads a
/// note another program changed.
fn poll(s: &mut State, _t: f64, _tx: &mut Tx) -> bool {
    let mut changed = false;
    if s.first_view_ms.is_none() {
        s.first_view_ms = STARTED.get().map(|t| t.elapsed().as_secs_f64() * 1000.0);
        changed = true;
    }
    if s.editing.is_some() {
        if !s.edit.focused {
            s.commit();
            return true;
        }
        let text = s.current_text();
        if text != s.saved {
            s.save(text);
            changed = true;
        }
        return changed;
    }
    if let Some(note) = s.open.and_then(|i| s.notes.get(i)) {
        let m = vault::modified(&note.path);
        if m.is_some() && m != s.saved_mtime {
            let text = fs::read_to_string(&note.path).unwrap_or_default();
            s.saved_mtime = m;
            if text != s.saved {
                s.doc = Doc::parse(&text);
                s.saved = text;
                s.status = "Updated on disk";
                changed = true;
            }
        }
    }
    changed
}

fn setup(_: &mut State, wake: Waker) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_secs(1));
        wake();
    });
}

/// `HATCH_PERF=1`: a moment after the first frame, print Rune's launch marks (µs since the
/// process started) as one JSON line; with `HATCH_PERF_QUIT_MS=<n>`, quit that long after.
fn report_launch() {
    let Some(&(main_at, age)) = BOOT.get() else { return };
    let mut line = String::from("hatch-rune-launch {");
    for (i, (name, at)) in rune::marks::marks().iter().enumerate() {
        let us = (age + at.saturating_duration_since(main_at)).as_micros();
        line.push_str(&format!("{}\"{name}\":{us}", if i == 0 { "" } else { "," }));
    }
    line.push('}');
    println!("{line}");
}

/// When `main` began, and how long the process had run by then.
static BOOT: OnceLock<(Instant, std::time::Duration)> = OnceLock::new();

fn main() {
    let _ = STARTED.set(Instant::now());
    let _ = BOOT.set((Instant::now(), rune::process_age().unwrap_or_default()));
    rune::marks::mark("main.entered");
    #[cfg(target_os = "macos")]
    rune::prewarm_gpu();
    let spec = AppSpec {
        min_size: Some((720.0, 480.0)),
        setup: Some(setup),
        poll: Some(poll),
        scenes: &[
            ("note", |_| {}),
            ("editing", |s| {
                let i = s.doc.blocks.iter().position(|b| b.kind == Kind::Markdown && b.src.starts_with("##")).unwrap_or(0);
                s.start_edit(i + 1);
            }),
            ("search", |s| s.query = TextEdit::new("bill")),
        ],
        ..AppSpec::new("Hatch", (1200.0, 780.0), init, view)
    };
    let app = rune::App::new(spec);
    if std::env::var_os("HATCH_PERF").is_none() {
        return app.run();
    }
    let handle = app.handle();
    app.on_ready(move |_| {
        let handle = handle.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(300));
            report_launch();
            if let Some(ms) = std::env::var("HATCH_PERF_QUIT_MS").ok().and_then(|v| v.parse().ok()) {
                std::thread::sleep(std::time::Duration::from_millis(ms));
                handle.quit();
            }
        });
    })
    .run();
}
