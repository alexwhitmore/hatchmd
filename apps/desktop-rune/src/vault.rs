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

/// Every `.md` file under `root`, skipping dot folders (`.hatch`, `.git`), sorted with top-level
/// notes first, then by folder and title.
pub fn scan(root: &Path) -> Vec<Note> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            if path.is_dir() {
                stack.push(path);
            } else if let Some(title) = name.strip_suffix(".md") {
                let folder = path
                    .parent()
                    .and_then(|p| p.strip_prefix(root).ok())
                    .map(|p| p.to_string_lossy().into_owned())
                    .unwrap_or_default();
                out.push(Note::read(path, folder, title.to_owned()));
            }
        }
    }
    out.sort_by(|a, b| (!a.folder.is_empty(), &a.folder, a.title.to_lowercase()).cmp(&(!b.folder.is_empty(), &b.folder, b.title.to_lowercase())));
    out
}

pub type Fingerprint = Vec<(PathBuf, Option<SystemTime>)>;

/// Each `.md` file under `root` with its modified time: cheap to read every second, and it
/// changes whenever a note is added, removed, renamed or written.
pub fn fingerprint(root: &Path) -> Fingerprint {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with('.') {
                continue;
            }
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else if name.ends_with(".md") {
                let m = entry.metadata().and_then(|m| m.modified()).ok();
                out.push((path, m));
            }
        }
    }
    out.sort();
    out
}

/// The file a link to something other than a note names (`[[Trip.canvas]]`, `![[map.png]]`):
/// by its path from the vault root, else the first file anywhere in the vault with that name.
pub fn find_file(root: &Path, target: &str) -> Option<PathBuf> {
    let direct = root.join(target);
    if direct.is_file() && direct.starts_with(root) && !target.contains("..") {
        return Some(direct);
    }
    let name = target.rsplit('/').next()?;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            if path.is_dir() {
                stack.push(path);
            } else if entry.file_name().to_string_lossy().eq_ignore_ascii_case(name) {
                return Some(path);
            }
        }
    }
    None
}

/// Writes `text` to `path` so a crash or a full disk never leaves half a note: into a hidden
/// file beside it, flushed, then renamed over the note (keeping the note's permissions).
pub fn write_atomic(path: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let dir = path.parent().ok_or_else(|| std::io::Error::other("no folder"))?;
    let name = path.file_name().ok_or_else(|| std::io::Error::other("no name"))?.to_string_lossy();
    let tmp = dir.join(format!(".{name}.hatch-save"));
    let result = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(text.as_bytes())?;
        f.sync_all()?;
        if let Ok(meta) = fs::metadata(path) {
            fs::set_permissions(&tmp, meta.permissions())?;
        }
        fs::rename(&tmp, path)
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
    pub src: String,
    /// The blank lines up to the next block.
    pub gap: String,
    /// Added in this session and not written yet: while empty it writes nothing at all.
    pub fresh: bool,
}

#[derive(Clone, Debug, Default)]
pub struct Doc {
    /// Blank lines before the first block.
    pub lead: String,
    pub blocks: Vec<Block>,
    /// The file's line ending, kept for text typed into it.
    pub newline: &'static str,
}

impl Doc {
    pub fn parse(text: &str) -> Doc {
        let mut doc = Doc { newline: if text.contains("\r\n") { "\r\n" } else { "\n" }, ..Doc::default() };
        let mut body = text;
        if let Some(rest) = text.strip_prefix("---\n").or_else(|| text.strip_prefix("---\r\n"))
            && let Some(end) = find_front_end(rest) {
                let front_len = text.len() - rest.len() + end;
                let (front, after) = text.split_at(front_len);
                let gap_len = after.len() - after.trim_start_matches(['\n', '\r']).len();
                doc.blocks.push(Block { kind: Kind::Front, src: front.to_owned(), gap: after[..gap_len].to_owned(), fresh: false });
                body = &after[gap_len..];
            }
        let ranges = top_level_ranges(body);
        for (i, r) in ranges.iter().enumerate() {
            if i == 0 && doc.blocks.is_empty() {
                doc.lead = body[..r.start].to_owned();
            } else if i == 0 {
                // Text between the front matter and the first block joins the front matter's gap.
                doc.blocks.last_mut().unwrap().gap.push_str(&body[..r.start]);
            }
            let next = ranges.get(i + 1).map_or(body.len(), |n| n.start);
            doc.blocks.push(Block { kind: Kind::Markdown, src: body[r.start..r.end].to_owned(), gap: body[r.end..next].to_owned(), fresh: false });
        }
        if ranges.is_empty() {
            match doc.blocks.last_mut() {
                Some(last) => last.gap.push_str(body),
                None => doc.lead = body.to_owned(),
            }
        }
        doc
    }

    /// The file's text. Joining parsed blocks gives the exact bytes read; a block emptied by
    /// an edit is left out with its blank lines, and a new one gets a blank line before it.
    pub fn text(&self) -> String {
        let mut s = self.lead.clone();
        let nl = self.newline;
        for b in &self.blocks {
            if b.src.is_empty() && (b.fresh || b.kind == Kind::Markdown) {
                continue;
            }
            if b.fresh && !s.is_empty() {
                while !s.ends_with(&format!("{nl}{nl}")) {
                    s.push_str(nl);
                }
            }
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

    /// Where block `at`, which held `src`, is now: the same place if it still holds it, else
    /// the first block that does.
    pub fn find(&self, at: usize, src: &str) -> Option<usize> {
        if self.blocks.get(at).is_some_and(|b| b.src == src) {
            return Some(at);
        }
        self.blocks.iter().position(|b| b.src == src)
    }

    /// Adds an empty block at the end, for typing into.
    pub fn push_fresh(&mut self, src: String) -> usize {
        self.blocks.push(Block { kind: Kind::Markdown, src, gap: self.newline.to_owned(), fresh: true });
        self.blocks.len() - 1
    }

    /// Text from the editor (always `\n`) in the file's own line ending.
    pub fn own_newlines(&self, typed: &str) -> String {
        if self.newline == "\n" { typed.to_owned() } else { typed.replace("\r\n", "\n").replace('\n', "\r\n") }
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
        // Trailing newlines go to the gap, so a block's source is just the block.
        let text = &body[r.clone()];
        let end = r.start + text.trim_end_matches(['\n', '\r']).len();
        if end > r.start {
            out.push(r.start..end);
        }
    };
    for r in found {
        if r.start < at {
            continue;
        }
        let between = &body[at..r.start];
        if !between.trim().is_empty() {
            let start = at + (between.len() - between.trim_start_matches(['\n', '\r']).len());
            keep(start..r.start, &mut out);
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
    fn edits_keep_the_file_tidy() {
        // An emptied block goes with its blank lines.
        let mut d = Doc::parse("# A\n\nmiddle\n\nend\n");
        d.blocks[1].src.clear();
        assert_eq!(d.text(), "# A\n\nend\n");
        // A new block nothing was typed into writes nothing; typed into, it gets a blank line.
        let mut d = Doc::parse("last line");
        let i = d.push_fresh(String::new());
        assert_eq!(d.text(), "last line");
        d.blocks[i].src = "new".into();
        assert_eq!(d.text(), "last line\n\nnew\n");
        assert_eq!(Doc::parse("").text(), "");
        let mut empty = Doc::parse("");
        let i = empty.push_fresh("first".into());
        assert_eq!((i, empty.text()), (0, "first\n".to_owned()));
        // CRLF files stay CRLF.
        let mut d = Doc::parse("a\r\n\r\nb\r\n");
        let typed = d.own_newlines("b\nc");
        d.blocks[1].src = typed;
        assert_eq!(d.text(), "a\r\n\r\nb\r\nc\r\n");
        let i = d.push_fresh("d".into());
        assert_eq!((i, d.text()), (2, "a\r\n\r\nb\r\nc\r\n\r\nd\r\n".to_owned()));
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
