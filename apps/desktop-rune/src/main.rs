//! Hatch on Rune: an experiment, not the desktop app. A vault's notes in a sidebar, a note drawn
//! as rendered Markdown blocks, and click-to-edit on any block (the block's own Markdown in a
//! native text field). Every keystroke saves, changing only that block's bytes in the file. A
//! note another program changes (an agent writing to it) reloads; while you're typing in it,
//! your block is written on top of the new text instead of over it.
//!
//! `HATCH_VAULT=/path/to/vault cargo run --release`. Without it, a copy of the showcase vault in
//! the temp folder opens (when run from a checkout), so trying it never touches a real vault.
//! Headless: `cargo run -- --snap shot.png --scene note --size 1200x780`.

mod vault;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, channel};
use std::sync::{Mutex, OnceLock};
use std::time::{Instant, SystemTime};

use rune::tok::type_;
use rune::{AppSpec, Color, Cx, El, FileDialogOptions, ScrollSpec, TextEdit, TextStyle, Tx, Waker, col, el, row, spacer, text, text_input};
use hatch_rune_markdown::{HatchMarkdown, base, definitions, draws_nothing, renderers};
use rune_kit::{Button, ButtonVariant, ControlSize, Kit, TextInput};
use std::rc::Rc;

use vault::{Doc, Kind, Note};

static STARTED: OnceLock<Instant> = OnceLock::new();
/// The vault the background thread watches for added, removed and changed notes.
static WATCHED: Mutex<Option<PathBuf>> = Mutex::new(None);

/// The block being edited: where it is, and its text as last written to the file.
struct Editing {
    at: usize,
    base: String,
}

struct State {
    vault: PathBuf,
    notes: Vec<Note>,
    query: TextEdit,
    open: Option<usize>,
    doc: Doc,
    editing: Option<Editing>,
    edit: TextEdit,
    /// What the open note holds on disk, as last read or written.
    saved: String,
    saved_mtime: Option<SystemTime>,
    /// The note isn't UTF-8 text (or couldn't be read): shown, never written.
    read_only: bool,
    /// The last save failed; it's tried again every second, and the note stays open until then.
    unsaved: bool,
    status: &'static str,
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
            doc: Doc::default(),
            editing: None,
            edit: TextEdit::new(""),
            saved: String::new(),
            saved_mtime: None,
            read_only: false,
            unsaved: false,
            status: "",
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

    fn open_note(&mut self, i: usize) {
        self.commit();
        if self.unsaved {
            self.status = "Couldn't save, so this note stays open";
            return;
        }
        let Some(path) = self.notes.get(i).map(|n| n.path.clone()) else { return };
        self.open = Some(i);
        self.saved_mtime = vault::modified(&path);
        match vault::read_text(&path) {
            Ok(text) => {
                self.doc = Doc::parse(&text);
                self.saved = text;
                self.read_only = false;
                self.status = "";
            }
            Err(_) => {
                self.doc = Doc::default();
                self.saved.clear();
                self.read_only = true;
                self.status = "Can't read this note as text";
            }
        }
    }

    /// Starts editing block `at`, which the view drew from `src` (found again by its text if
    /// the blocks moved since).
    fn start_edit(&mut self, at: usize, src: &str) {
        if self.read_only || self.editing.as_ref().is_some_and(|e| e.at == at && e.base == src) {
            return;
        }
        self.commit();
        let Some(at) = self.doc.find(at, src) else { return };
        let base = self.doc.blocks[at].src.clone();
        let shown = base.replace("\r\n", "\n");
        self.edit = TextEdit::new(shown.clone());
        self.edit.focused = true;
        self.edit.set_caret(shown.len());
        self.editing = Some(Editing { at, base });
    }

    /// Writes the editor's text into its block and saves.
    fn write_edit(&mut self) {
        let Some(e) = &self.editing else { return };
        let (at, base) = (e.at, e.base.clone());
        let new = self.doc.own_newlines(&self.edit.text);
        if new == base && self.doc.blocks.get(at).is_some_and(|b| b.src == base) {
            return;
        }
        if let Some(at) = self.put(at, &base, new.clone()) {
            self.editing = Some(Editing { at, base: new });
        }
    }

    /// Replaces block `at`, which held `base`, with `new` in the note as it is on disk now, and
    /// saves. Returns where the block ended up.
    fn put(&mut self, at: usize, base: &str, new: String) -> Option<usize> {
        if self.read_only {
            return None;
        }
        self.pull_from_disk();
        let at = match self.doc.find(at, base) {
            Some(at) => at,
            None if new.is_empty() => return None,
            // Someone else removed the block: what was typed goes at the end, not nowhere.
            None => self.doc.push_fresh(String::new()),
        };
        self.doc.blocks[at].src = new;
        let text = self.doc.text();
        self.save(text);
        Some(at)
    }

    /// Stop editing: the edited text is split into blocks again (one edit can make several, or
    /// none).
    fn commit(&mut self) {
        if self.editing.is_none() {
            return;
        }
        self.write_edit();
        self.editing = None;
        let text = self.doc.text();
        self.doc = Doc::parse(&text);
    }

    fn save(&mut self, text: String) {
        if text == self.saved {
            self.unsaved = false;
            return;
        }
        let Some(path) = self.path() else { return };
        match vault::write_atomic(&path, &text) {
            Ok(()) => {
                self.saved_mtime = vault::modified(&path);
                self.saved = text;
                self.unsaved = false;
                self.status = "Saved";
            }
            Err(_) => {
                self.unsaved = true;
                self.status = "Couldn't save, trying again";
            }
        }
    }

    /// Reads the open note again if another program changed it. A block being edited is found
    /// again by its text, or kept at the end if it's gone. Nothing is read over unsaved text.
    fn pull_from_disk(&mut self) -> bool {
        if self.unsaved {
            return false;
        }
        let Some(path) = self.path() else { return false };
        let m = vault::modified(&path);
        if m.is_none() || m == self.saved_mtime {
            return false;
        }
        let Ok(text) = vault::read_text(&path) else { return false };
        self.saved_mtime = m;
        self.read_only = false;
        if text == self.saved {
            return false;
        }
        self.doc = Doc::parse(&text);
        self.saved = text;
        self.status = "Updated on disk";
        if let Some(e) = &mut self.editing {
            e.at = match self.doc.find(e.at, &e.base) {
                Some(at) => at,
                None => self.doc.push_fresh(e.base.clone()),
            };
        }
        true
    }

    /// A new list of notes from the background scan; the open note stays open by its path.
    fn replace_notes(&mut self, notes: Vec<Note>) {
        let open = self.path();
        self.notes = notes;
        self.open = open.as_ref().and_then(|p| self.notes.iter().position(|n| &n.path == p));
        if open.is_some() && self.open.is_none() && !self.unsaved {
            self.editing = None;
            self.doc = Doc::default();
            self.saved.clear();
            self.status = "This note was moved or deleted";
        } else if open.is_some() && self.open.is_none() {
            // Unsaved text for a note that's gone: keep it on screen; saving writes it back.
            self.notes.push(Note::read(open.unwrap_or_default(), String::new(), "Unsaved note".into()));
            self.open = Some(self.notes.len() - 1);
        }
    }

    /// Opens what a `[[wiki link]]` names: a note by its path from the vault root, the end of
    /// its path, or its name; any other file (`.canvas`, `.base`, a picture) in its own app.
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

    /// Ticks or clears the task box whose `[` is at `offset` in block `at` (drawn from `src`).
    fn set_task(&mut self, at: usize, src: &str, offset: usize, checked: bool) {
        self.commit();
        self.pull_from_disk();
        let Some(at) = self.doc.find(at, src) else { return };
        let mut new = self.doc.blocks[at].src.clone();
        if new.get(offset..offset + 1) != Some("[") || new.get(offset + 2..offset + 3) != Some("]") {
            return;
        }
        new.replace_range(offset + 1..offset + 2, if checked { "x" } else { " " });
        self.put(at, src, new);
    }

    fn add_block(&mut self) {
        if self.read_only {
            return;
        }
        self.commit();
        let at = self.doc.push_fresh(String::new());
        self.start_edit(at, "");
    }

    fn new_note(&mut self) {
        self.commit();
        if self.unsaved {
            self.status = "Couldn't save, so this note stays open";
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
                    if let Ok(Some(dir)) = picked {
                        s.commit();
                        let scans = s.scans.take();
                        *s = State::load(dir);
                        s.scans = scans;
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
    if h1.is_none_or(|i| s.editing.as_ref().is_none_or(|e| e.at != i)) {
        let mut title = text(title_text).key("title").font(TextStyle::new(30.0, 700.0)).color(k.c.text_strong).wrap().pb(6.0).px(8.0);
        if let Some(i) = h1 {
                let src = s.doc.blocks[i].src.clone();
            title = title.on_press(move |s: &mut State| s.start_edit(i, &src));
        }
        body = body.child(title);
    }
    for (i, b) in s.doc.blocks.iter().enumerate() {
        let editing = s.editing.as_ref().is_some_and(|e| e.at == i);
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
            properties(s, &b.src, k)
        } else if draws_nothing(&b.src) {
            // Link definitions and the like: nothing to draw, so show the source.
            source(&b.src, k)
        } else {
            let src = b.src.clone();
            HatchMarkdown::new(&b.src, format!("md-{i}"))
                .on_wiki(|s: &mut State, target, tx| s.open_target(target, tx))
                .on_tag(|s: &mut State, tag, _| s.query = TextEdit::new(format!("#{tag}")))
                .on_task(move |s: &mut State, offset, checked| s.set_task(i, &src, offset, checked))
                .definitions(defs.clone())
                .renderers(fences.clone())
                .build(k)
        };
        let mut wrap = col().key(format!("blk-{i}")).w_full().radius(k.radius.md).px(8.0).py(2.0).child(inner);
        if !editing && !s.read_only {
            let src = b.src.clone();
            wrap = wrap.hover_fill(k.c.layer_01).on_press(move |s: &mut State| s.start_edit(i, &src));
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

/// Runs each frame and once a second: takes new note lists, retries a failed save, saves
/// edits as they happen, notices blur, and reloads a note another program changed.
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
    if s.unsaved {
        let text = s.doc.text();
        s.save(text);
        changed = true;
    }
    if s.editing.is_some() {
        if !s.edit.focused {
            s.commit();
            return true;
        }
        let typed = s.doc.own_newlines(&s.edit.text);
        if s.editing.as_ref().is_some_and(|e| e.base != typed) {
            s.write_edit();
            changed = true;
        } else if s.pull_from_disk() {
            changed = true;
        }
        return changed;
    }
    s.pull_from_disk() || changed
}

/// A thread that wakes the app every second, and when the vault's notes change on disk (added,
/// removed, renamed, written), reads them again off the UI thread.
fn setup(s: &mut State, wake: Waker) {
    let (send, scans) = channel();
    s.scans = Some(scans);
    std::thread::spawn(move || {
        let mut last: Option<(PathBuf, vault::Fingerprint)> = None;
        loop {
            std::thread::sleep(std::time::Duration::from_secs(1));
            let root = WATCHED.lock().unwrap_or_else(|e| e.into_inner()).clone();
            if let Some(root) = root {
                let now = vault::fingerprint(&root);
                // The first look at a vault only records it: opening it already read the notes.
                if last.as_ref().is_some_and(|(r, f)| *r == root && *f != now) && send.send((root.clone(), vault::scan(&root))).is_err() {
                    return;
                }
                last = Some((root, now));
            }
            wake();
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
                if let Some(src) = s.doc.blocks.get(i).map(|b| b.src.clone()) {
                    s.start_edit(i, &src);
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

    fn type_in(s: &mut State, text: &str) {
        s.edit = TextEdit::new(text);
        s.edit.focused = true;
        s.write_edit();
    }

    fn block(s: &State, i: usize) -> String {
        s.doc.blocks[i].src.clone()
    }

    #[test]
    fn typing_keeps_what_another_program_wrote() {
        let dir = vault("merge", &[("a.md", b"one\n\ntwo\n\nthree\n")]);
        let mut s = State::load(dir.clone());
        s.start_edit(0, &block(&s, 0));
        type_in(&mut s, "one!");
        // An agent rewrites another block while the first is being edited.
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(dir.join("a.md"), "one!\n\nzero\n\ntwo\n\nthree (agent)\n").unwrap();
        type_in(&mut s, "one!!");
        s.commit();
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "one!!\n\nzero\n\ntwo\n\nthree (agent)\n");
        // The block is deleted by the agent while being edited: what was typed lands at the end.
        s.start_edit(1, "zero");
        std::thread::sleep(std::time::Duration::from_millis(20));
        fs::write(dir.join("a.md"), "one!!\n\ntwo\n").unwrap();
        type_in(&mut s, "zero, kept");
        s.commit();
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "one!!\n\ntwo\n\nzero, kept\n");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn task_ticks_land_on_the_right_block_after_a_split() {
        let dir = vault("tasks", &[("a.md", b"intro\n\n- [ ] first\n- [ ] second\n")]);
        let mut s = State::load(dir.clone());
        let list = block(&s, 1);
        // Editing block 0 into two blocks moves the list from index 1 to 2; the view still says 1.
        s.start_edit(0, "intro");
        type_in(&mut s, "intro\n\nmore");
        let offset = list.find("[ ] second").unwrap();
        s.set_task(1, &list, offset, true);
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "intro\n\nmore\n\n- [ ] first\n- [x] second\n");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn notes_that_are_not_text_are_never_written() {
        let bytes: &[u8] = &[0x23, 0x20, 0xff, 0xfe, 0x0a];
        let dir = vault("binary", &[("a.md", bytes)]);
        let mut s = State::load(dir.clone());
        assert!(s.read_only);
        s.add_block();
        s.edit = TextEdit::new("typed");
        s.write_edit();
        s.commit();
        assert_eq!(fs::read(dir.join("a.md")).unwrap(), bytes);
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn an_empty_new_block_writes_nothing() {
        let dir = vault("empty", &[("a.md", b"text")]);
        let mut s = State::load(dir.clone());
        s.add_block();
        s.commit();
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "text");
        s.add_block();
        type_in(&mut s, "more");
        s.commit();
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "text\n\nmore\n");
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn a_failed_save_keeps_the_note_open() {
        let dir = vault("fail", &[("a.md", b"a"), ("b.md", b"b")]);
        let mut s = State::load(dir.clone());
        // The vault folder goes away, so the save can't happen.
        fs::remove_dir_all(&dir).unwrap();
        s.start_edit(0, "a");
        type_in(&mut s, "a, unsaved");
        assert!(s.unsaved);
        s.open_note(1);
        assert_eq!(s.open, Some(0));
        assert_eq!(s.doc.text(), "a, unsaved");
        // Once the folder is back, the retry writes it.
        fs::create_dir_all(&dir).unwrap();
        let text = s.doc.text();
        s.save(text);
        assert!(!s.unsaved);
        assert_eq!(fs::read_to_string(dir.join("a.md")).unwrap(), "a, unsaved");
        let _ = fs::remove_dir_all(dir);
    }
}
