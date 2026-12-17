//! Vault files and the block split, with no UI. A note's text is cut into top-level Markdown
//! blocks; joining them back gives the exact same bytes, so editing one block never rewrites
//! the rest of the file.

use std::fs;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use rune_markdown::{Event, Options, Parser};

pub struct Note {
    pub path: PathBuf,
    /// Folder inside the vault ("" at the top).
    pub folder: String,
    pub title: String,
    /// Front matter as flat `key: value` rows.
    pub props: Vec<(String, String)>,
    /// `tags:` in front matter and `#tags` in the text, without `#`.
    pub tags: Vec<String>,
}

impl Note {
    pub fn read(path: PathBuf, folder: String, title: String) -> Note {
        let text = fs::read_to_string(&path).unwrap_or_default();
        let doc = Doc::parse(&text);
        let props = doc.properties();
        let mut tags: Vec<String> = props
            .iter()
            .filter(|(k, _)| k == "tags")
            .flat_map(|(_, v)| v.split(',').map(|t| t.trim().trim_start_matches('#').to_owned()))
            .filter(|t| !t.is_empty())
            .collect();
        for b in doc.blocks.iter().filter(|b| b.kind == Kind::Markdown && !b.src.starts_with("```")) {
            for f in hatch_rune_markdown::syntax::find(&b.src) {
                if let hatch_rune_markdown::Found::Tag { tag, .. } = f {
                    tags.push(tag);
                }
            }
        }
        tags.sort();
        tags.dedup();
        Note { path, folder, title, props, tags }
    }
}

/// Every `.md` file under `root`, skipping dot folders (`.hatch`, `.git`), sorted by folder then
/// title.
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
    // Top-level notes first, then folders in order.
    out.sort_by(|a, b| (!a.folder.is_empty(), &a.folder, a.title.to_lowercase()).cmp(&(!b.folder.is_empty(), &b.folder, b.title.to_lowercase())));
    out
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
    /// The whitespace (and anything the parser skips, like link definitions) up to the next block.
    pub gap: String,
}

#[derive(Clone, Debug, Default)]
pub struct Doc {
    /// Anything before the first block (usually empty).
    pub lead: String,
    pub blocks: Vec<Block>,
}

impl Doc {
    pub fn parse(text: &str) -> Doc {
        let mut doc = Doc::default();
        let mut body = text;
        if let Some(rest) = text.strip_prefix("---\n").or_else(|| text.strip_prefix("---\r\n"))
            && let Some(end) = find_front_end(rest) {
                let front_len = text.len() - rest.len() + end;
                let (front, after) = text.split_at(front_len);
                let gap_len = after.len() - after.trim_start_matches(['\n', '\r']).len();
                doc.blocks.push(Block { kind: Kind::Front, src: front.to_owned(), gap: after[..gap_len].to_owned() });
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
            doc.blocks.push(Block { kind: Kind::Markdown, src: body[r.start..r.end].to_owned(), gap: body[r.end..next].to_owned() });
        }
        if ranges.is_empty() {
            match doc.blocks.last_mut() {
                Some(last) => last.gap.push_str(body),
                None => doc.lead = body.to_owned(),
            }
        }
        doc
    }

    pub fn text(&self) -> String {
        let mut s = self.lead.clone();
        for b in &self.blocks {
            s.push_str(&b.src);
            s.push_str(&b.gap);
        }
        s
    }

    /// Front matter as `key: value` rows (flat keys only; nested YAML shows as its first line).
    pub fn properties(&self) -> Vec<(String, String)> {
        let Some(front) = self.blocks.first().filter(|b| b.kind == Kind::Front) else { return Vec::new() };
        front
            .src
            .lines()
            .filter(|l| *l != "---" && !l.starts_with(' ') && !l.starts_with('-'))
            .filter_map(|l| l.split_once(':'))
            .map(|(k, v)| (k.trim().to_owned(), unquote(v.trim().trim_matches(['[', ']']).trim())))
            .collect()
    }
}

/// `"Fjord & Pine"` reads as Fjord & Pine.
fn unquote(v: &str) -> String {
    let b = v.as_bytes();
    if b.len() >= 2 && (b[0] == b'"' || b[0] == b'\'') && b[b.len() - 1] == b[0] { v[1..v.len() - 1].to_owned() } else { v.to_owned() }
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

fn top_level_ranges(body: &str) -> Vec<std::ops::Range<usize>> {
    let opts = Options::ENABLE_TABLES
        | Options::ENABLE_STRIKETHROUGH
        | Options::ENABLE_TASKLISTS
        | Options::ENABLE_FOOTNOTES
        | Options::ENABLE_GFM;
    let mut out: Vec<std::ops::Range<usize>> = Vec::new();
    let mut depth = 0usize;
    for (event, range) in Parser::new_ext(body, opts).into_offset_iter() {
        match event {
            Event::Start(_) => {
                if depth == 0 {
                    out.push(range.clone());
                }
                depth += 1;
            }
            Event::End(_) => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(range.clone()),
            _ => {}
        }
    }
    // Trim trailing newlines into the gap so a block's source is just the block.
    for r in &mut out {
        while r.end > r.start && matches!(body.as_bytes()[r.end - 1], b'\n' | b'\r') {
            r.end -= 1;
        }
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
        assert_eq!(d.properties(), vec![("a".into(), "1".into())]);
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
