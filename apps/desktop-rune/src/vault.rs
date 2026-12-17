//! Vault files and the block split, with no UI. A note's text is cut into top-level Markdown
//! blocks; joining them back gives the exact same bytes, so editing one block never rewrites
//! the rest of the file.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use rune_markdown::{Event, Options, Parser, Tag, TagEnd};

#[derive(Clone, Debug, PartialEq)]
pub struct Note {
    pub path: PathBuf,
    /// Folder inside the vault ("" at the top).
    pub folder: String,
    pub title: String,
    /// Front matter, one line of text per key.
    pub props: Vec<(String, String)>,
    /// Front matter `tags:` and `#tags` in the text (not in code or links), without `#`.
    pub tags: Vec<String>,
    pub modified: Option<SystemTime>,
}

/// A note's text. Anything that isn't UTF-8 text is an error, so it's never shown empty and
/// then saved over.
pub fn read_text(path: &Path) -> std::io::Result<String> {
    String::from_utf8(fs::read(path)?).map_err(|_| std::io::Error::new(std::io::ErrorKind::InvalidData, "not UTF-8 text"))
}

impl Note {
    pub fn read(path: PathBuf, folder: String, title: String) -> Note {
        let modified = modified(&path);
        let text = read_text(&path).unwrap_or_default();
        let doc = Doc::parse(&text);
        let front = doc.front().unwrap_or_default();
        let mut tags = front.tags;
        tags.extend(body_tags(&doc));
        tags.sort();
        tags.dedup();
        Note { path, folder, title, props: front.props, tags, modified }
    }

    /// Path from the vault root with the extension, `/` between folders.
    pub fn rel(&self) -> String {
        if self.folder.is_empty() { format!("{}.md", self.title) } else { format!("{}/{}.md", self.folder.replace('\\', "/"), self.title) }
    }
}

/// `#tags` in the text the parser reads as text: not in code, links, or HTML.
fn body_tags(doc: &Doc) -> Vec<String> {
    let mut out = Vec::new();
    for b in doc.blocks.iter().filter(|b| b.kind == Kind::Markdown) {
        let mut skip = 0usize;
        for event in Parser::new_ext(&b.src, OPTIONS) {
            match event {
                Event::Start(Tag::CodeBlock(_) | Tag::Link { .. } | Tag::Image { .. } | Tag::HtmlBlock) => skip += 1,
                Event::End(TagEnd::CodeBlock | TagEnd::Link | TagEnd::Image | TagEnd::HtmlBlock) => skip = skip.saturating_sub(1),
                Event::Text(t) if skip == 0 => {
                    for f in hatch_rune_markdown::syntax::find(&t) {
                        if let hatch_rune_markdown::Found::Tag { tag, .. } = f {
                            out.push(tag);
                        }
                    }
                }
                _ => {}
            }
        }
    }
    out
}

const OPTIONS: Options = Options::ENABLE_TABLES
    .union(Options::ENABLE_STRIKETHROUGH)
    .union(Options::ENABLE_TASKLISTS)
    .union(Options::ENABLE_FOOTNOTES)
    .union(Options::ENABLE_GFM);

/// Calls `f` for every file under `root`, skipping dot files and dot folders (`.hatch`, `.git`)
/// and never following a linked folder (a link back up would loop forever).
fn walk(root: &Path, mut f: impl FnMut(fs::DirEntry)) {
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            match entry.file_type() {
                Ok(t) if t.is_dir() => stack.push(entry.path()),
                Ok(t) if t.is_symlink() && entry.path().is_dir() => {}
                Ok(_) => f(entry),
                Err(_) => {}
            }
        }
    }
}

pub type Fingerprint = Vec<(PathBuf, Option<SystemTime>)>;

/// Each `.md` file under `root` with its modified time: cheap to read every second, and it
/// changes when a note is added, removed or renamed, or written with a new modified time.
pub fn fingerprint(root: &Path) -> Fingerprint {
    let mut out = Vec::new();
    walk(root, |entry| {
        if entry.file_name().to_string_lossy().ends_with(".md") {
            out.push((entry.path(), entry.metadata().and_then(|m| m.modified()).ok()));
        }
    });
    out.sort();
    out
}

/// Every note under `root` (see [`walk`]), sorted with top-level notes first, then by folder and
/// title.
pub fn scan(root: &Path) -> Vec<Note> {
    rescan(root, &fingerprint(root), &[])
}

/// The notes in `fp`, reading again only those not in `known` with the same modified time.
pub fn rescan(root: &Path, fp: &Fingerprint, known: &[Note]) -> Vec<Note> {
    let mut out: Vec<Note> = fp
        .iter()
        .map(|(path, m)| {
            if let Some(n) = known.iter().find(|n| &n.path == path && n.modified == *m && m.is_some()) {
                return n.clone();
            }
            let title = path.file_name().map(|n| n.to_string_lossy().trim_end_matches(".md").to_owned()).unwrap_or_default();
            let folder = path
                .parent()
                .and_then(|p| p.strip_prefix(root).ok())
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default();
            Note::read(path.clone(), folder, title)
        })
        .collect();
    out.sort_by(|a, b| (!a.folder.is_empty(), &a.folder, a.title.to_lowercase()).cmp(&(!b.folder.is_empty(), &b.folder, b.title.to_lowercase())));
    out
}

/// Kinds of file a link may open in their own app. Anything else (scripts, apps, shortcuts) a
/// shared vault could hold is never launched by a click.
const OPENABLE: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "pdf", "canvas", "base", "csv", "txt", "mp3", "m4a", "wav", "mp4", "mov", "webm",
];

/// The file a link to something other than a note names (`[[Trip.canvas]]`, `![[map.png]]`):
/// by its path from the vault root, else the first file in the vault with that name. Only kinds
/// in [`OPENABLE`], and only files whose real location is inside the vault.
pub fn find_file(root: &Path, target: &str) -> Option<PathBuf> {
    let ext = target.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase())?;
    if !OPENABLE.contains(&ext.as_str()) {
        return None;
    }
    let inside = |p: &Path| {
        let (Ok(real), Ok(root)) = (fs::canonicalize(p), fs::canonicalize(root)) else { return false };
        real.starts_with(root) && real.is_file()
    };
    let direct = root.join(target);
    if inside(&direct) {
        return Some(direct);
    }
    let name = target.rsplit('/').next()?;
    let mut found = None;
    walk(root, |entry| {
        if found.is_none() && entry.file_name().to_string_lossy().eq_ignore_ascii_case(name) && inside(&entry.path()) {
            found = Some(entry.path());
        }
    });
    found
}

/// Writes `text` to the note at `path` so a crash or a full disk never leaves half a note: into
/// a temp file beside it (a dot file), flushed, then renamed over the note, as Hatch's desktop
/// app does. A linked note is written where the link points. The note's permission bits are
/// kept; other metadata (owner, extended attributes, creation date) isn't. A note marked
/// read-only is refused.
pub fn write_atomic(path: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let path = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let meta = fs::metadata(&path).ok();
    if meta.as_ref().is_some_and(|m| m.permissions().readonly()) {
        return Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "the note is read-only"));
    }
    let dir = path.parent().ok_or_else(|| std::io::Error::other("no folder"))?;
    let tmp = dir.join(format!(".hatch-save-{}.tmp", std::process::id()));
    let result = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_data()?;
        if let Some(meta) = &meta {
            fs::set_permissions(&tmp, meta.permissions())?;
        }
        fs::rename(&tmp, &path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    /// YAML front matter between `---` lines, shown as properties.
    Front,
    Markdown,
}

#[derive(Clone, Debug)]
pub struct Block {
    pub kind: Kind,
    /// Where the block starts in the note's text, in bytes.
    pub at: usize,
    pub src: String,
    /// The blank lines up to the next block.
    pub gap: String,
}

#[derive(Clone, Debug)]
pub struct Doc {
    /// Anything before the first block: blank lines, or a byte order mark.
    pub lead: String,
    pub blocks: Vec<Block>,
    /// The line ending the file mostly uses, for new blocks.
    pub newline: &'static str,
}

impl Default for Doc {
    fn default() -> Doc {
        Doc { lead: String::new(), blocks: Vec::new(), newline: "\n" }
    }
}

impl Doc {
    pub fn parse(text: &str) -> Doc {
        let crlf = text.matches("\r\n").count();
        let lf = text.matches('\n').count() - crlf;
        let mut doc = Doc { newline: if crlf > lf { "\r\n" } else { "\n" }, ..Doc::default() };
        // A byte order mark stays in the lead, so front matter after it is still seen.
        let bom = if text.starts_with('\u{feff}') { '\u{feff}'.len_utf8() } else { 0 };
        let mut body = &text[bom..];
        let mut base = bom;
        if let Some(rest) = body.strip_prefix("---\n").or_else(|| body.strip_prefix("---\r\n"))
            && let Some(end) = find_front_end(rest)
        {
            let front_len = body.len() - rest.len() + end;
            let (front, after) = body.split_at(front_len);
            let gap_len = after.len() - after.trim_start_matches(['\n', '\r']).len();
            doc.blocks.push(Block { kind: Kind::Front, at: base, src: front.to_owned(), gap: after[..gap_len].to_owned() });
            base += front_len + gap_len;
            body = &after[gap_len..];
        }
        doc.lead = text[..bom].to_owned();
        let ranges = top_level_ranges(body);
        for (i, r) in ranges.iter().enumerate() {
            if i == 0 {
                match doc.blocks.last_mut() {
                    // Text between the front matter and the first block joins the front matter's gap.
                    Some(front) => front.gap.push_str(&body[..r.start]),
                    None => doc.lead.push_str(&body[..r.start]),
                }
            }
            let next = ranges.get(i + 1).map_or(body.len(), |n| n.start);
            doc.blocks.push(Block { kind: Kind::Markdown, at: base + r.start, src: body[r.start..r.end].to_owned(), gap: body[r.end..next].to_owned() });
        }
        if ranges.is_empty() {
            match doc.blocks.last_mut() {
                Some(last) => last.gap.push_str(body),
                None => doc.lead.push_str(body),
            }
        }
        doc
    }

    /// The file's text: the exact bytes parsed.
    #[cfg(test)]
    pub fn text(&self) -> String {
        let mut s = self.lead.clone();
        for b in &self.blocks {
            s.push_str(&b.src);
            s.push_str(&b.gap);
        }
        s
    }

    /// Front matter, read as YAML. None when there's none or it doesn't parse.
    pub fn front(&self) -> Option<hatch_rune_markdown::front::Front> {
        let front = self.blocks.first().filter(|b| b.kind == Kind::Front)?;
        hatch_rune_markdown::front::read(&front.src)
    }

    /// The block the view drew at byte `at` from `src`: that one if it's still there, else the
    /// block with that text nearest to `at`.
    pub fn find(&self, at: usize, src: &str) -> Option<&Block> {
        self.blocks
            .iter()
            .filter(|b| b.src == src)
            .min_by_key(|b| b.at.abs_diff(at))
    }
}

/// Byte offset in `rest` just past the closing `---` line of front matter.
fn find_front_end(rest: &str) -> Option<usize> {
    let mut at = 0;
    for line in rest.split_inclusive('\n') {
        if line.trim_end() == "---" {
            return Some(at + line.trim_end_matches(['\n', '\r']).len());
        }
        at += line.len();
    }
    None
}

/// The top-level blocks the parser finds, plus anything between them it draws nothing for (link
/// reference definitions), so that text is a block you can see and edit, not hidden in a gap.
fn top_level_ranges(body: &str) -> Vec<std::ops::Range<usize>> {
    let mut found: Vec<std::ops::Range<usize>> = Vec::new();
    let mut depth = 0usize;
    for (event, range) in Parser::new_ext(body, OPTIONS).into_offset_iter() {
        match event {
            Event::Start(_) => {
                if depth == 0 {
                    found.push(range.clone());
                }
                depth += 1;
            }
            Event::End(_) => depth = depth.saturating_sub(1),
            _ if depth == 0 => found.push(range.clone()),
            _ => {}
        }
    }
    let mut out = Vec::new();
    let mut at = 0;
    let keep = |r: std::ops::Range<usize>, out: &mut Vec<std::ops::Range<usize>>| {
        // Trailing newlines go to the gap, so a block's source is just the block; indentation
        // on its first line stays with it (an indented list is still a list).
        let text = &body[r.clone()];
        let end = r.start + text.trim_end_matches(['\n', '\r']).len();
        let line_start = body[..r.start].rfind('\n').map_or(0, |n| n + 1);
        let start = if body[line_start..r.start].bytes().all(|b| b == b' ' || b == b'\t') { line_start } else { r.start };
        if end > r.start {
            out.push(start..end);
        }
    };
    for r in found {
        if r.start < at {
            continue;
        }
        let between = &body[at..r.start];
        if !between.trim().is_empty() {
            let start = at + (between.len() - between.trim_start_matches(['\n', '\r']).len());
            let end = at + between.trim_end().len();
            keep(start..end, &mut out);
        }
        at = r.end;
        keep(r, &mut out);
    }
    let tail = &body[at..];
    if !tail.trim().is_empty() {
        keep(at + (tail.len() - tail.trim_start_matches(['\n', '\r']).len())..body.len(), &mut out);
    }
    out
}

pub fn modified(path: &Path) -> Option<SystemTime> {
    fs::metadata(path).and_then(|m| m.modified()).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_exactly() {
        let samples = [
            "",
            "plain",
            "# Title\n\nSome *text*.\n\n- a\n- b\n\n```chart\ntype: bar\n```\n",
            "---\nstatus: done\ntags: [a, b]\n---\n# Note\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[ref]: https://x.y\n",
            "\n\n> quote\n> more\n\n---\n\ntext  \nbreak\n",
            "---\nnot closed\n# Heading\n",
            "[a]: https://a\n\ntext\n\n[b]: https://b\n",
            "a\r\n\r\n- b\r\n",
        ];
        for s in samples {
            assert_eq!(Doc::parse(s).text(), s, "{s:?}");
        }
    }

    #[test]
    fn splits_top_level_blocks() {
        let d = Doc::parse("---\na: 1\n---\n# T\n\npara\n\n- x\n- y\n");
        let kinds: Vec<_> = d.blocks.iter().map(|b| (b.kind, b.src.as_str())).collect();
        assert_eq!(kinds, vec![(Kind::Front, "---\na: 1\n---"), (Kind::Markdown, "# T"), (Kind::Markdown, "para"), (Kind::Markdown, "- x\n- y")]);
        assert_eq!(d.front().unwrap().props, vec![("a".into(), "1".into())]);
        // Link definitions are a block of their own.
        let d = Doc::parse("See [docs][d].\n\n[d]: https://x.y\n\n# Next\n");
        let srcs: Vec<_> = d.blocks.iter().map(|b| b.src.as_str()).collect();
        assert_eq!(srcs, vec!["See [docs][d].", "[d]: https://x.y", "# Next"]);
    }

    #[test]
    fn blocks_know_where_they_are() {
        let text = "\u{feff}---\na: 1\n---\n\n  - a\n  - b\n\n[d]: https://x\n\npara\r\n";
        let d = Doc::parse(text);
        assert_eq!(d.text(), text);
        for b in &d.blocks {
            assert_eq!(&text[b.at..b.at + b.src.len()], b.src);
        }
        assert_eq!(d.blocks[0].kind, Kind::Front);
        assert_eq!(d.blocks[1].src, "  - a\n  - b");
        assert_eq!(d.blocks[2].src, "[d]: https://x");
        assert_eq!(d.newline, "\n");
        assert_eq!(Doc::default().newline, "\n");
        assert_eq!(Doc::parse("a\r\nb\r\n").newline, "\r\n");
    }

    #[test]
    fn tags_skip_code_and_links() {
        let d = Doc::parse("---\ntags:\n  - travel\n---\nText #real [jump](#heading) `#code`\n\n```\n#not\n```\n\n~~~\n#nope\n~~~\n\n    #indented\n");
        assert_eq!(body_tags(&d), vec!["real"]);
        assert_eq!(d.front().unwrap().tags, vec!["travel"]);
    }

    #[test]
    fn writes_atomically() {
        let dir = std::env::temp_dir().join(format!("hatch-rune-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let p = dir.join("n.md");
        write_atomic(&p, "one").unwrap();
        write_atomic(&p, "two").unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "two");
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::write(&p, [0xff, 0xfe]).unwrap();
        assert!(read_text(&p).is_err());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn showcase_vault_round_trips() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/showcase-vault");
        let notes = scan(&root);
        assert!(notes.len() > 10);
        for n in notes {
            let s = fs::read_to_string(&n.path).unwrap();
            assert_eq!(Doc::parse(&s).text(), s, "{}", n.path.display());
        }
    }
}
