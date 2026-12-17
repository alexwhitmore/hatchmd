//! Hatch on Rune: an experiment, not the desktop app. A vault's notes in a sidebar, a note drawn
//! as rendered Markdown blocks, and click-to-edit on any block (the block's own Markdown in a
//! native text field). Typing is written a moment after you pause and when you leave the block,
//! changing only that block's bytes. A note another program changes (an agent writing to it)
//! is read again; while you're typing in it, your block goes back in where its old text is now.
//!
//! `HATCH_VAULT=/path/to/vault cargo run --release`. Without it, a copy of the showcase vault in
//! the temp folder opens (when run from a checkout), so trying it never touches a real vault.
//! Headless: `cargo run -- --snap shot.png --scene note --size 1200x780`.

mod vault;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use rune::tok::type_;
use rune::{AppSpec, Color, Cx, El, FileDialogOptions, ScrollSpec, TextEdit, TextStyle, Tx, Waker, col, el, row, spacer, text, text_input};
use hatch_rune_markdown::{HatchMarkdown, base, definitions, draws_nothing, renderers};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, TextInput};
use std::rc::Rc;

use vault::{Doc, Kind, Note};

static STARTED: OnceLock<Instant> = OnceLock::new();
/// The vault the background thread watches for added, removed and changed notes.
static WATCHED: Mutex<Option<PathBuf>> = Mutex::new(None);

/// The block being edited, as a span of the note's text: `start..end` holds
/// `prefix + typed + suffix` (nothing at all while the editor is empty).
struct Editing {
    start: usize,
    end: usize,
    /// A blank line before a new block; empty for a block that was already there.
    prefix: String,
    /// The block's own blank lines after it (a line ending for a new block).
    suffix: String,
    /// The block as it was, and as the editor first showed it: while the editor still shows
    /// that, the bytes stay exactly as they were (mixed line endings included).
    src0: String,
    shown0: String,
    /// The line ending typed text is written with: the block's own, else the file's.
    newline: &'static str,
    /// What the file held in this span when last read or written.
    base: String,
}

impl Editing {
    fn region(&self, typed: &str) -> String {
        if typed.is_empty() {
            return String::new();
        }
        let body = if typed == self.shown0 {
            self.src0.clone()
        } else if self.newline == "\r\n" {
            typed.replace('\n', "\r\n")
        } else {
            typed.to_owned()
        };
        format!("{}{body}{}", self.prefix, self.suffix)
    }
}

/// How long typing pauses before it's written.
const SAVE_AFTER: Duration = Duration::from_millis(300);

struct State {
    vault: PathBuf,
    notes: Vec<Note>,
    query: TextEdit,
    open: Option<usize>,
    /// The open note's text with every edit in it, and its blocks.
    text: String,
    doc: Doc,
    editing: Option<Editing>,
    edit: TextEdit,
    /// What the open note holds on disk, as last read or written.
    saved: String,
    /// The note can't be written: it isn't UTF-8 text, can't be read, or was moved or deleted.
    read_only: bool,
    /// The last save failed; it's tried again every second, and the note stays open until then.
    unsaved: bool,
    status: &'static str,
    last_change: Option<Instant>,
    last_read: Option<Instant>,
    /// Time from process start to the first view, in ms.
    first_view_ms: Option<f64>,
    /// Fresh note lists from the background scan.
    scans: Option<Receiver<(PathBuf, Vec<Note>)>>,
}

fn default_vault() -> PathBuf {
    if let Some(v) = std::env::var_os("HATCH_VAULT") {
        return PathBuf::from(v);
    }
    let dst = std::env::temp_dir().join("hatch-rune-vault");
    if !dst.exists() {
        // The showcase vault, when this binary runs from a checkout; else an empty folder.
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/showcase-vault");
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

/// Newlines to add after `text` so the next block starts after a blank line.
fn separator(text: &str, nl: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let mut sep = String::new();
    while !format!("{text}{sep}").ends_with(&format!("{nl}{nl}")) {
        sep.push_str(nl);
    }
    sep
}

/// Where `base` (at `start` when last seen) is in `disk` now: still there, else the nearest copy.
/// An empty span stays put only if everything before it is unchanged.
fn place(disk: &str, saved: &str, base: &str, start: usize) -> Option<usize> {
    if base.is_empty() {
        return (saved.get(..start).is_some_and(|before| disk.starts_with(before))).then_some(start);
    }
    if disk.get(start..start + base.len()) == Some(base) {
        return Some(start);
    }
    disk.match_indices(base).map(|(at, _)| at).min_by_key(|at| at.abs_diff(start))
}

impl State {
    fn load(vault: PathBuf) -> State {
        let notes = vault::scan(&vault);
        *WATCHED.lock().unwrap_or_else(|e| e.into_inner()) = Some(vault.clone());
        let first = notes.iter().position(|n| n.folder.is_empty()).or(if notes.is_empty() { None } else { Some(0) });
        let mut s = State {
            vault,
            notes,
            query: TextEdit::new(""),
            open: None,
            text: String::new(),
            doc: Doc::default(),
            editing: None,
            edit: TextEdit::new(""),
            saved: String::new(),
            read_only: false,
            unsaved: false,
            status: "",
            last_change: None,
            last_read: None,
            first_view_ms: None,
            scans: None,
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

    fn path(&self) -> Option<PathBuf> {
        self.open.and_then(|i| self.notes.get(i)).map(|n| n.path.clone())
    }

    fn set_text(&mut self, text: String) {
        self.text = text;
        self.doc = Doc::parse(&self.text);
    }

    /// Saves and closes the editor; false (with a message) if the open note has text that
    /// couldn't be saved, so it mustn't be left.
    fn leave(&mut self) -> bool {
        self.commit();
        if self.unsaved {
            self.status = "Couldn't save, so this note stays open";
            return false;
        }
        true
    }

    fn open_note(&mut self, i: usize) {
        if !self.leave() {
            return;
        }
        let Some(path) = self.notes.get(i).map(|n| n.path.clone()) else { return };
        self.open = Some(i);
        self.last_read = Some(Instant::now());
        match vault::read_text(&path) {
            Ok(text) => {
                self.saved = text.clone();
                self.set_text(text);
                self.read_only = false;
                self.status = "";
            }
            Err(_) => {
                self.saved.clear();
                self.set_text(String::new());
                self.read_only = true;
                self.status = "Can't read this note as text";
            }
        }
    }

    /// Starts editing the block the view drew at byte `at` from `src`.
    fn start_edit(&mut self, at: usize, src: &str) {
        if self.read_only || self.editing.as_ref().is_some_and(|e| e.start == at && e.src0 == src) {
            return;
        }
        self.commit();
        let Some(b) = self.doc.find(at, src) else { return };
        let start = b.at;
        let end = start + b.src.len() + b.gap.len();
        let newline = if b.src.contains("\r\n") {
            "\r\n"
        } else if b.src.contains('\n') {
            "\n"
        } else {
            self.doc.newline
        };
        let shown = b.src.replace("\r\n", "\n");
        self.editing = Some(Editing {
            start,
            end,
            prefix: String::new(),
            suffix: b.gap.clone(),
            src0: b.src.clone(),
            shown0: shown.clone(),
            newline,
            base: self.text[start..end].to_owned(),
        });
        self.edit = TextEdit::new(shown.clone());
        self.edit.focused = true;
        self.edit.set_caret(shown.len());
    }

    /// Puts the editor's text into the note (not on disk yet). True if anything changed.
    fn apply_edit(&mut self) -> bool {
        let Some(e) = &self.editing else { return false };
        let region = e.region(&self.edit.text.replace("\r\n", "\n"));
        if self.text[e.start..e.end] == region {
            return false;
        }
        let (start, end) = (e.start, e.end);
        let mut text = std::mem::take(&mut self.text);
        text.replace_range(start..end, &region);
        if let Some(e) = &mut self.editing {
            e.end = start + region.len();
        }
        self.set_text(text);
        self.last_change = Some(Instant::now());
        true
    }

    /// Stop editing: what was typed is written, and drawn as blocks again.
    fn commit(&mut self) {
        if self.editing.is_none() {
            return;
        }
        self.apply_edit();
        self.flush();
        self.editing = None;
    }

    /// Writes the note if it has changes, on top of what the file holds now.
    fn flush(&mut self) {
        if self.read_only || self.open.is_none() {
            return;
        }
        // A failed save keeps its text over anything read since; otherwise read first.
        if !self.unsaved && !self.pull() {
            return;
        }
        if self.text == self.saved {
            self.unsaved = false;
            return;
        }
        let Some(path) = self.path() else { return };
        match vault::write_atomic(&path, &self.text) {
            Ok(()) => {
                self.saved = self.text.clone();
                self.unsaved = false;
                self.status = "Saved";
                if let Some(e) = &mut self.editing {
                    e.base = self.text[e.start..e.end].to_owned();
                }
            }
            Err(_) => {
                self.unsaved = true;
                self.status = "Couldn't save, trying again";
            }
        }
    }

    /// Reads the open note and takes in any change another program made. False when the note
    /// can't be written now (moved, deleted, unreadable, or not text), which makes it read-only.
    fn pull(&mut self) -> bool {
        let Some(path) = self.path() else { return false };
        self.last_read = Some(Instant::now());
        let disk = match vault::read_text(&path) {
            Ok(disk) => disk,
            Err(e) => {
                self.read_only = true;
                self.status = if e.kind() == std::io::ErrorKind::NotFound { "This note was moved or deleted" } else { "Can't read this note as text" };
                return false;
            }
        };
        if disk == self.saved && !self.read_only {
            return true;
        }
        self.read_only = false;
        self.merge(disk);
        true
    }

    /// The file changed under us: take its text, and put the block being edited back in, where
    /// its old text is now. If that's gone, typed text goes at the end; untouched, it's dropped.
    fn merge(&mut self, disk: String) {
        let mut text = disk.clone();
        if let Some(mut e) = self.editing.take() {
            let ours = self.text[e.start..e.end].to_owned();
            let typed = self.edit.text.replace("\r\n", "\n");
            match place(&disk, &self.saved, &e.base, e.start) {
                Some(at) => {
                    text.replace_range(at..at + e.base.len(), &ours);
                    e.end = at + ours.len();
                    e.start = at;
                    self.editing = Some(e);
                }
                None if ours == e.base || typed.is_empty() => {}
                None => {
                    let nl = Doc::parse(&disk).newline;
                    e.prefix = separator(&disk, nl);
                    e.suffix = nl.to_owned();
                    e.src0.clear();
                    e.shown0.clear();
                    e.base.clear();
                    e.start = disk.len();
                    let region = e.region(&typed);
                    text.push_str(&region);
                    e.end = e.start + region.len();
                    self.editing = Some(e);
                }
            }
        }
        self.saved = disk;
        self.set_text(text);
        self.status = "Updated on disk";
    }

    /// A new list of notes from the background scan; the open note stays open by its path.
    fn replace_notes(&mut self, notes: Vec<Note>) {
        let open = self.path();
        self.notes = notes;
        self.open = open.as_ref().and_then(|p| self.notes.iter().position(|n| &n.path == p));
        let Some(gone) = open.filter(|_| self.open.is_none()) else { return };
        if gone.exists() {
            // A scan from before the note was made: keep it open until the next one.
            self.notes.push(Note::read(gone.clone(), String::new(), "Untitled".into()));
            self.open = Some(self.notes.len() - 1);
        } else if self.text == self.saved {
            self.editing = None;
            self.saved.clear();
            self.set_text(String::new());
            self.status = "This note was moved or deleted";
        } else {
            // Text that isn't on disk stays on screen, read-only, rather than recreating the note.
            self.notes.push(Note { path: gone, folder: String::new(), title: "Moved or deleted".into(), props: Vec::new(), tags: Vec::new(), modified: None });
            self.open = Some(self.notes.len() - 1);
            self.read_only = true;
            self.status = "This note was moved or deleted";
        }
    }

    /// Opens what a `[[wiki link]]` names: a note by its path from the vault root, the end of
    /// its path, or its name; else a picture, PDF, canvas or other safe file in its own app.
    fn open_target(&mut self, target: &str, tx: &mut Tx) {
        let path = target.split(['#', '^']).next().unwrap_or(target).trim();
        if path.is_empty() {
            // `[[#Heading]]` in this note: it's already open.
            return;
        }
        let want = path.trim_end_matches(".md").replace('\\', "/").to_lowercase();
        let rel = |n: &Note| n.rel().trim_end_matches(".md").to_lowercase();
        let found = self
            .notes
            .iter()
            .position(|n| rel(n) == want)
            .or_else(|| self.notes.iter().position(|n| rel(n).ends_with(&format!("/{want}"))))
            .or_else(|| self.notes.iter().position(|n| n.title.to_lowercase() == want));
        if let Some(i) = found {
            return self.open_note(i);
        }
        match vault::find_file(&self.vault, path) {
            Some(file) if tx.open_path(&file).is_ok() => {}
            _ => self.status = "No note or file with that name",
        }
    }

    /// Ticks or clears the task box whose `[` is at `offset` in the block drawn at byte `at`
    /// from `src`.
    fn set_task(&mut self, at: usize, src: &str, offset: usize, checked: bool) {
        if self.read_only {
            return;
        }
        self.commit();
        if !self.unsaved && !self.pull() {
            return;
        }
        let Some(b) = self.doc.find(at, src) else { return };
        let i = b.at + offset;
        if self.text.get(i..i + 1) != Some("[") || self.text.get(i + 2..i + 3) != Some("]") {
            return;
        }
        let mut text = std::mem::take(&mut self.text);
        text.replace_range(i + 1..i + 2, if checked { "x" } else { " " });
        self.set_text(text);
        self.flush();
    }

    fn add_block(&mut self) {
        if self.read_only {
            return;
        }
        self.commit();
        let nl = self.doc.newline;
        let start = self.text.len();
        self.editing = Some(Editing {
            start,
            end: start,
            prefix: separator(&self.text, nl),
            suffix: nl.to_owned(),
            src0: String::new(),
            shown0: String::new(),
            newline: nl,
            base: String::new(),
        });
        self.edit = TextEdit::new("");
        self.edit.focused = true;
    }

    fn new_note(&mut self) {
        if !self.leave() {
            return;
        }
        let mut n = 1;
        let path = loop {
            let name = if n == 1 { "Untitled.md".to_owned() } else { format!("Untitled {n}.md") };
            let p = self.vault.join(name);
            if !p.exists() {
                break p;
            }
            n += 1;
        };
        if vault::write_atomic(&path, "").is_ok() {
            self.notes = vault::scan(&self.vault);
            if let Some(i) = self.notes.iter().position(|x| x.path == path) {
                self.open_note(i);
                self.add_block();
            }
        } else {
            self.status = "Couldn't make a note in this folder";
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
                    if let Ok(Some(dir)) = picked
                        && s.leave()
                    {
                        let (scans, first_view_ms) = (s.scans.take(), s.first_view_ms);
                        *s = State::load(dir);
                        s.scans = scans;
                        s.first_view_ms = first_view_ms;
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
    let note = s.open.and_then(|i| s.notes.get(i));
    let crumb = match note {
        Some(n) if n.folder.is_empty() => n.title.clone(),
        Some(n) => format!("{} / {}", n.folder, n.title),
        None => String::new(),
    };
    let bar = row()
        .key("bar")
        .h(40.0)
        .px(16.0)
        .center_y()
        .child(text(crumb).font(type_::LABEL).color(k.c.text_muted).truncate())
        .child(spacer())
        .child(text(s.status).key("status").font(type_::LABEL).color(k.c.text_faint));
    let Some(note) = note else {
        let empty = if s.notes.is_empty() { "No notes in this folder" } else { "Pick a note" };
        return col().grow(1.0).h_full().min_w(0.0).child(bar).child(
            col().w_full().grow(1.0).center().child(text(empty).font(type_::BODY).color(k.c.text_muted)),
        );
    };

    // The vault's notes as rows, only for a note that has a ```base block.
    let has_base = s.doc.blocks.iter().any(|b| b.kind == Kind::Markdown && b.src.contains("```base"));
    let rows: Rc<Vec<base::Row>> = Rc::new(if has_base {
        s.notes
            .iter()
            .map(|n| base::Row { name: n.title.clone(), folder: n.folder.clone(), path: n.rel(), props: n.props.clone(), tags: n.tags.clone() })
            .collect()
    } else {
        Vec::new()
    });
    let defs: String = s.doc.blocks.iter().filter(|b| draws_nothing(&b.src)).map(|b| definitions(&b.src)).collect();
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
    // While a block is edited, the blocks its text now makes are hidden and the editor is drawn
    // in their place (after all of them for a new block).
    let span = s.editing.as_ref().map(|e| (e.start, e.end));
    let hidden = |b: &vault::Block| span.is_some_and(|(start, end)| b.at >= start && b.at < end);
    if h1.is_none_or(|i| !hidden(&s.doc.blocks[i])) {
        let mut title = text(title_text).key("title").font(TextStyle::new(30.0, 700.0)).color(k.c.text_strong).wrap().pb(6.0).px(8.0);
        if let Some(i) = h1
            && !s.read_only
        {
            let (at, src) = (s.doc.blocks[i].at, s.doc.blocks[i].src.clone());
            title = title.on_press(move |s: &mut State| s.start_edit(at, &src));
        }
        body = body.child(title);
    }
    let editor = || {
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
    };
    let mut drew_editor = false;
    for (i, b) in s.doc.blocks.iter().enumerate() {
        if hidden(b) {
            if !drew_editor {
                body = body.child(col().key(format!("blk-{i}")).w_full().px(8.0).py(2.0).child(editor()));
                drew_editor = true;
            }
            continue;
        }
        if h1 == Some(i) {
            continue;
        }
        if !drew_editor && span.is_some_and(|(start, _)| b.at >= start) {
            body = body.child(col().key("blk-new").w_full().px(8.0).py(2.0).child(editor()));
            drew_editor = true;
        }
        let (at, src) = (b.at, b.src.clone());
        let inner = if b.kind == Kind::Front {
            properties(s, &b.src, k)
        } else if draws_nothing(&b.src) {
            // Link definitions and the like: nothing to draw, so show the source.
            source(&b.src, k)
        } else {
            let task_src = src.clone();
            HatchMarkdown::new(&b.src, format!("md-{i}"))
                .on_wiki(|s: &mut State, target, tx| s.open_target(target, tx))
                .on_tag(|s: &mut State, tag, _| s.query = TextEdit::new(format!("#{tag}")))
                .on_task(move |s: &mut State, offset, checked| s.set_task(at, &task_src, offset, checked))
                .definitions(defs.clone())
                .renderers(fences.clone())
                .build(k)
        };
        let mut wrap = col().key(format!("blk-{i}")).w_full().radius(k.radius.md).px(8.0).py(2.0).child(inner);
        if !s.read_only {
            wrap = wrap.hover_fill(k.c.layer_01).on_press(move |s: &mut State| s.start_edit(at, &src));
        }
        body = body.child(wrap);
    }
    if span.is_some() && !drew_editor {
        body = body.child(col().key("blk-new").w_full().px(8.0).py(2.0).child(editor()));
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

fn properties(s: &State, src: &str, k: &Kit) -> El {
    let Some(front) = s.doc.front() else {
        // YAML that doesn't parse: shown as written.
        return source(src, k);
    };
    let mut grid = col().key("props").w_full().gap(4.0).py(6.0);
    for (key, value) in front.props {
        grid = grid.child(
            row()
                .gap(12.0)
                .child(text(key).font(type_::LABEL).color(k.c.text_muted).w(110.0))
                .child(text(value).font(type_::BODY).color(k.c.text_base).wrap().grow(1.0).shrink()),
        );
    }
    grid
}

fn source(src: &str, k: &Kit) -> El {
    text(src.replace("\r\n", "\n")).font(TextStyle::new(13.0, 400.0).mono().lh(20.0)).color(k.c.text_muted).wrap().py(4.0)
}

/// Runs each frame and four times a second: takes new note lists, notices blur, writes typing
/// after a pause, retries a failed save, and reads the open note again once a second.
fn poll(s: &mut State, _t: f64, _tx: &mut Tx) -> bool {
    let mut changed = false;
    if s.first_view_ms.is_none() {
        s.first_view_ms = STARTED.get().map(|t| t.elapsed().as_secs_f64() * 1000.0);
        changed = true;
    }
    if let Some(rx) = &s.scans {
        let mut latest = None;
        while let Ok(scan) = rx.try_recv() {
            latest = Some(scan);
        }
        if let Some((root, notes)) = latest
            && root == s.vault
            && notes != s.notes
        {
            s.replace_notes(notes);
            changed = true;
        }
    }
    if s.editing.is_some() && !s.edit.focused {
        s.commit();
        return true;
    }
    changed |= s.apply_edit();
    let before = (s.status, s.saved.len(), s.read_only);
    if s.text != s.saved && !s.read_only {
        let paused = s.last_change.is_none_or(|t| t.elapsed() >= SAVE_AFTER);
        let retry = s.unsaved && s.last_read.is_none_or(|t| t.elapsed() >= Duration::from_secs(1));
        if paused && (!s.unsaved || retry) {
            s.last_read = Some(Instant::now());
            s.flush();
        }
    } else if s.open.is_some() && s.last_read.is_none_or(|t| t.elapsed() >= Duration::from_secs(1)) {
        s.pull();
    }
    changed || before != (s.status, s.saved.len(), s.read_only)
}

/// A thread that wakes the app four times a second, and when the vault's notes change on disk
/// (added, removed, renamed, written), reads the changed ones again off the UI thread.
fn setup(s: &mut State, wake: Waker) {
    let (send, scans) = channel();
    s.scans = Some(scans);
    let known = s.notes.clone();
    std::thread::spawn(move || {
        let mut last: Option<(PathBuf, vault::Fingerprint)> = None;
        let mut known = known;
        for tick in 0u64.. {
            std::thread::sleep(Duration::from_millis(250));
            wake();
            if tick % 4 != 3 {
                continue;
            }
            let root = WATCHED.lock().unwrap_or_else(|e| e.into_inner()).clone();
            let Some(root) = root else { continue };
            let now = vault::fingerprint(&root);
            // The first look at a vault only records it: opening it already read the notes.
            let moved = last.as_ref().is_some_and(|(r, f)| *r == root && *f != now);
            if last.as_ref().is_some_and(|(r, _)| *r != root) {
                known.clear();
            }
            if moved {
                let notes = std::panic::catch_unwind(|| vault::rescan(&root, &now, &known)).unwrap_or_default();
                known = notes.clone();
                if send.send((root.clone(), notes)).is_err() {
                    return;
                }
            }
            last = Some((root, now));
        }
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
                let i = s.doc.blocks.iter().position(|b| b.kind == Kind::Markdown && b.src.starts_with("##")).unwrap_or(0) + 1;
                if let Some((at, src)) = s.doc.blocks.get(i).map(|b| (b.at, b.src.clone())) {
                    s.start_edit(at, &src);
                }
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

#[cfg(test)]
mod tests {
    use super::*;

    fn vault(name: &str, files: &[(&str, &[u8])]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("hatch-rune-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        for (f, bytes) in files {
            fs::write(dir.join(f), bytes).unwrap();
        }
        dir
    }

    /// Opens the vault's only note and starts editing its block `i`.
    fn editing(dir: &Path, i: usize) -> State {
        let mut s = State::load(dir.to_path_buf());
        let (at, src) = (s.doc.blocks[i].at, s.doc.blocks[i].src.clone());
        s.start_edit(at, &src);
        s
    }

    fn type_in(s: &mut State, text: &str) {
        s.edit = TextEdit::new(text);
        s.edit.focused = true;
        s.apply_edit();
        s.flush();
    }

    fn disk(dir: &Path) -> String {
        fs::read_to_string(dir.join("a.md")).unwrap()
    }

    #[test]
    fn typing_keeps_what_another_program_wrote() {
        let dir = vault("merge", &[("a.md", b"one\n\ntwo\n\nthree\n")]);
        let mut s = editing(&dir, 0);
        type_in(&mut s, "one!");
        fs::write(dir.join("a.md"), "one!\n\nzero\n\ntwo\n\nthree (agent)\n").unwrap();
        type_in(&mut s, "one!!");
        s.commit();
        assert_eq!(disk(&dir), "one!!\n\nzero\n\ntwo\n\nthree (agent)\n");
        // The block is deleted by the agent while being edited: what was typed lands at the end.
        let mut s = editing(&dir, 1);
        fs::write(dir.join("a.md"), "one!!\n\ntwo\n").unwrap();
        type_in(&mut s, "zero, kept");
        s.commit();
        assert_eq!(disk(&dir), "one!!\n\ntwo\n\nzero, kept\n");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn several_paragraphs_typed_stay_one_edit() {
        let dir = vault("split", &[("a.md", b"intro\n\nend\n")]);
        let mut s = editing(&dir, 0);
        type_in(&mut s, "intro\n\nmore\n");
        fs::write(dir.join("a.md"), "intro\n\nmore\n\n\nend (agent)\n").unwrap();
        type_in(&mut s, "intro\n\nmore!");
        s.commit();
        assert_eq!(disk(&dir), "intro\n\nmore!\n\nend (agent)\n");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_block_only_looked_at_is_not_brought_back() {
        let dir = vault("look", &[("a.md", b"one\n\ntwo\n\n- [ ] t\n")]);
        let mut s = editing(&dir, 0);
        fs::write(dir.join("a.md"), "ONE (agent)\n\ntwo\n\n- [ ] t\n").unwrap();
        s.pull();
        assert!(s.editing.is_none());
        let list = s.doc.blocks[2].clone();
        s.set_task(list.at, &list.src, 2, true);
        assert_eq!(disk(&dir), "ONE (agent)\n\ntwo\n\n- [x] t\n");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn an_outside_write_with_the_same_time_is_still_seen() {
        let dir = vault("mtime", &[("a.md", b"one\n\ntwo\n")]);
        let p = dir.join("a.md");
        let mut s = editing(&dir, 0);
        let m = fs::metadata(&p).unwrap().modified().unwrap();
        fs::write(&p, "one\n\nTWO\n").unwrap();
        fs::File::options().write(true).open(&p).unwrap().set_modified(m).unwrap();
        type_in(&mut s, "one!");
        assert_eq!(disk(&dir), "one!\n\nTWO\n");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn task_ticks_land_on_the_right_block_after_a_split() {
        let dir = vault("tasks", &[("a.md", b"intro\n\n- [ ] first\n- [ ] second\n")]);
        let mut s = editing(&dir, 0);
        let list = s.doc.blocks[1].clone();
        // Editing block 0 into two blocks moves the list; the view drew it where it was.
        type_in(&mut s, "intro\n\nmore");
        let offset = list.src.find("[ ] second").unwrap();
        s.set_task(list.at, &list.src, offset, true);
        assert_eq!(disk(&dir), "intro\n\nmore\n\n- [ ] first\n- [x] second\n");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn notes_that_are_not_text_are_never_written() {
        let bytes: &[u8] = &[0x23, 0x20, 0xff, 0xfe, 0x0a];
        let dir = vault("binary", &[("a.md", bytes)]);
        let mut s = State::load(dir.clone());
        assert!(s.read_only);
        s.add_block();
        type_in(&mut s, "typed");
        s.commit();
        assert_eq!(fs::read(dir.join("a.md")).unwrap(), bytes);
        // A note that turns into something else while open isn't written either.
        fs::write(dir.join("a.md"), "one\n").unwrap();
        let mut s = editing(&dir, 0);
        fs::write(dir.join("a.md"), bytes).unwrap();
        type_in(&mut s, "one!");
        s.commit();
        assert!(s.read_only);
        assert_eq!(fs::read(dir.join("a.md")).unwrap(), bytes);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_moved_note_is_not_made_again() {
        let dir = vault("moved", &[("a.md", b"one\n")]);
        let mut s = editing(&dir, 0);
        fs::rename(dir.join("a.md"), dir.join("b.md")).unwrap();
        type_in(&mut s, "one!");
        assert!(!dir.join("a.md").exists());
        assert_eq!(s.status, "This note was moved or deleted");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn new_and_emptied_blocks_keep_the_file_tidy() {
        let dir = vault("tidy", &[("a.md", b"text")]);
        let mut s = State::load(dir.clone());
        s.add_block();
        s.commit();
        assert_eq!(disk(&dir), "text");
        s.add_block();
        type_in(&mut s, "more");
        s.commit();
        assert_eq!(disk(&dir), "text\n\nmore\n");
        // Emptying a block takes its blank lines with it.
        fs::write(dir.join("a.md"), "# A\n\nmiddle\n\nend\n").unwrap();
        let mut s = editing(&dir, 1);
        type_in(&mut s, "");
        s.commit();
        assert_eq!(disk(&dir), "# A\n\nend\n");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn line_endings_are_kept() {
        let dir = vault("crlf", &[("a.md", b"a\r\n\r\nb\r\nc\r\n")]);
        let mut s = editing(&dir, 1);
        type_in(&mut s, "b\nc\nd");
        s.commit();
        assert_eq!(disk(&dir), "a\r\n\r\nb\r\nc\r\nd\r\n");
        // A mixed file isn't touched by opening a block and leaving it.
        fs::write(dir.join("a.md"), "a\nb\n\nc\r\nd\r\n").unwrap();
        let mut s = editing(&dir, 0);
        s.apply_edit();
        s.commit();
        assert_eq!(disk(&dir), "a\nb\n\nc\r\nd\r\n");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_failed_save_keeps_the_note_open() {
        let dir = vault("fail", &[("a.md", b"a"), ("b.md", b"b")]);
        let mut s = editing(&dir, 0);
        type_in(&mut s, "a");
        // The vault folder goes away while the text is pending, so the save can't happen.
        fs::remove_dir_all(&dir).unwrap();
        s.unsaved = true;
        type_in(&mut s, "a, unsaved");
        assert!(s.unsaved);
        s.open_note(1);
        assert_eq!(s.open, Some(0));
        assert_eq!(s.text, "a, unsaved");
        fs::create_dir_all(&dir).unwrap();
        s.flush();
        assert!(!s.unsaved);
        assert_eq!(disk(&dir), "a, unsaved");
        let _ = fs::remove_dir_all(dir);
    }
}
