//! Hatch's Markdown additions found in plain text, with no UI: wiki links, tags and callouts.

use std::ops::Range;

use rune_markdown::{Event, Options, Parser, Tag};

/// A `[[target]]` or `[[target|label]]` link, or a `#tag`, in a run of text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Found {
    Wiki { range: Range<usize>, target: String, label: String },
    Tag { range: Range<usize>, tag: String },
}

/// Wiki links and tags in `run`, in order and never overlapping.
pub fn find(run: &str) -> Vec<Found> {
    let mut out = Vec::new();
    let b = run.as_bytes();
    let mut i = 0;
    while i < b.len() {
        // `![[Note]]` (an embed) shows as a link to the note, `!` included.
        let bang = usize::from(b[i] == b'!');
        let at = i + bang;
        if b.get(at) == Some(&b'[') && b.get(at + 1) == Some(&b'[')
            && let Some(end) = run[at + 2..].find("]]") {
                let inner = &run[at + 2..at + 2 + end];
                if !inner.trim().is_empty() && !inner.starts_with('|') && !inner.contains('\n') && !inner.contains("[[") {
                    let (target, label) = match inner.split_once('|') {
                        Some((t, l)) => (t.trim(), l.trim()),
                        None => (inner.trim(), inner.trim()),
                    };
                    // `[[Folder/Note#Heading]]` reads as "Note > Heading" without its folder.
                    let label = if label == target { short_label(target) } else { label.to_owned() };
                    let close = at + 2 + end + 2;
                    out.push(Found::Wiki { range: i..close, target: target.to_owned(), label });
                    i = close;
                    continue;
                }
            }
        if b[i] == b'#' && (i == 0 || b[i - 1].is_ascii_whitespace() || b[i - 1] == b'(') {
            let start = i + 1;
            let len = run[start..]
                .char_indices()
                .find(|(_, c)| !(c.is_alphanumeric() || matches!(c, '-' | '_' | '/')))
                .map_or(run.len() - start, |(at, _)| at);
            let tag = &run[start..start + len];
            // A tag needs a letter: `#1` is an issue number, not a tag.
            if tag.chars().any(char::is_alphabetic) {
                out.push(Found::Tag { range: i..start + len, tag: tag.to_owned() });
                i = start + len;
                continue;
            }
        }
        i += run[i..].chars().next().map_or(1, char::len_utf8);
    }
    out
}

fn short_label(target: &str) -> String {
    let (path, heading) = match target.split_once('#') {
        Some((p, h)) => (p, Some(h)),
        None => (target, None),
    };
    let name = path.rsplit('/').next().unwrap_or(path).trim_end_matches(".md");
    match heading {
        Some(h) if name.is_empty() => h.to_owned(),
        Some(h) => format!("{name} > {h}"),
        None => name.to_owned(),
    }
}

/// `|` inside `[[target|label]]` in a table would split the cell (and in a header row, stop the
/// table being a table), so it's escaped before parsing; Hatch's vaults write it bare. Outside
/// tables `\\|` still reads as `|`, so every wiki link is escaped except in code. Returns the
/// byte offsets to put a `\\` before.
pub fn table_pipe_escapes(src: &str) -> Vec<usize> {
    if !src.contains("[[") {
        return Vec::new();
    }
    let code = code_ranges(src);
    let mut out = Vec::new();
    let mut i = 0;
    while let Some(open) = src[i..].find("[[") {
        let start = i + open + 2;
        let Some(close) = src[start..].find("]]") else { break };
        let inner = &src[start..start + close];
        if !inner.contains('\n') && !code.iter().any(|r| r.contains(&start)) {
            for (p, _) in inner.match_indices('|') {
                if p == 0 || inner.as_bytes()[p - 1] != b'\\' {
                    out.push(start + p);
                }
            }
        }
        i = start + close + 2;
    }
    out
}

/// Obsidian block ids (` ^m-sc001` at the end of a line) are anchors for links, not text, so
/// they're hidden when drawn. Returns the ranges to leave out, space included; never in code.
pub fn block_ids(src: &str) -> Vec<Range<usize>> {
    if !src.contains('^') {
        return Vec::new();
    }
    let code = code_ranges(src);
    let mut out = Vec::new();
    let mut at = 0;
    for line in src.split_inclusive('\n') {
        let body = line.trim_end_matches(['\n', '\r']);
        if let Some(caret) = body.rfind(" ^") {
            let id = &body[caret + 2..];
            // Ids have a letter (`E = mc ^2` is maths, not an id).
            if !id.is_empty()
                && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
                && id.chars().any(|c| c.is_ascii_alphabetic())
                && !code.iter().any(|r| r.contains(&(at + caret))) {
                out.push(at + caret..at + body.len());
            }
        }
        at += line.len();
    }
    out
}

fn code_ranges(src: &str) -> Vec<Range<usize>> {
    Parser::new_ext(src, Options::ENABLE_TABLES | Options::ENABLE_GFM)
        .into_offset_iter()
        .filter(|(e, _)| matches!(e, Event::Start(Tag::CodeBlock(_)) | Event::Code(_) | Event::Html(_) | Event::InlineHtml(_)))
        .map(|(_, r)| r)
        .collect()
}

/// Inline Markdown as plain text, for places that can't draw it (a callout's title):
/// `**Beta** on [[Launch plan|launch]]` reads as "Beta on launch".
pub fn plain(src: &str) -> String {
    let mut out = String::new();
    for event in Parser::new_ext(src, Options::ENABLE_STRIKETHROUGH) {
        match event {
            Event::Text(t) | Event::Code(t) => out.push_str(&t),
            Event::SoftBreak | Event::HardBreak => out.push(' '),
            _ => {}
        }
    }
    let mut shown = String::new();
    let mut last = 0;
    for f in find(&out) {
        if let Found::Wiki { range, label, .. } = f {
            shown.push_str(&out[last..range.start]);
            shown.push_str(&label);
            last = range.end;
        }
    }
    shown.push_str(&out[last..]);
    shown
}

/// What kind of callout, by Obsidian's names and their aliases.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tone {
    Note,
    Tip,
    Success,
    Question,
    Warning,
    Danger,
    Quote,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Callout {
    pub tone: Tone,
    /// The written title, or the kind's own name ("Tip").
    pub title: String,
    /// The Markdown inside, with the `> ` taken off each line.
    pub body: String,
    /// `[!note]-`: starts folded.
    pub folded: bool,
}

/// Reads a block quote written as a callout (`> [!tip] Title`). Anything else is None.
pub fn callout(block: &str) -> Option<Callout> {
    let mut lines = block.lines();
    let first = lines.next()?.strip_prefix('>')?.trim_start();
    let rest = first.strip_prefix("[!")?;
    let close = rest.find(']')?;
    let kind = rest[..close].trim().to_ascii_lowercase();
    let after = &rest[close + 1..];
    let (folded, title) = match after.strip_prefix('-').or_else(|| after.strip_prefix('+')) {
        Some(t) => (after.starts_with('-'), t.trim()),
        None => (false, after.trim()),
    };
    let tone = match kind.as_str() {
        "tip" | "hint" | "important" => Tone::Tip,
        "success" | "check" | "done" => Tone::Success,
        "question" | "help" | "faq" => Tone::Question,
        "warning" | "caution" | "attention" => Tone::Warning,
        "danger" | "error" | "failure" | "fail" | "missing" | "bug" => Tone::Danger,
        "quote" | "cite" => Tone::Quote,
        _ => Tone::Note,
    };
    let title = if title.is_empty() {
        let mut c = kind.chars();
        c.next().map(|f| f.to_uppercase().chain(c).collect()).unwrap_or_default()
    } else {
        title.to_owned()
    };
    let body = lines
        .map(|l| l.strip_prefix("> ").or_else(|| l.strip_prefix('>')).unwrap_or(l))
        .collect::<Vec<_>>()
        .join("\n");
    Some(Callout { tone, title, body, folded })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wiki_links_and_tags() {
        let run = "See [[Projects/Trailhead 2.0/Launch plan|the launch plan]] and [[Welcome]] #mobile, #1 a#b #maps/offline";
        let found = find(run);
        assert_eq!(
            found,
            vec![
                Found::Wiki { range: 4..58, target: "Projects/Trailhead 2.0/Launch plan".into(), label: "the launch plan".into() },
                Found::Wiki { range: 63..74, target: "Welcome".into(), label: "Welcome".into() },
                Found::Tag { range: 75..82, tag: "mobile".into() },
                Found::Tag { range: 91..104, tag: "maps/offline".into() },
            ]
        );
        assert_eq!(find("[[Folder/Note#Plan]]"), vec![Found::Wiki { range: 0..20, target: "Folder/Note#Plan".into(), label: "Note > Plan".into() }]);
        assert!(find("[[ ]] [[a\nb]] [[").is_empty());
        assert_eq!(find("![[Map.png]]"), vec![Found::Wiki { range: 0..12, target: "Map.png".into(), label: "Map.png".into() }]);
        assert_eq!(plain("**Beta** on [[A/Launch plan|launch]] `x`"), "Beta on launch x");
    }

    #[test]
    fn escapes_pipes_in_table_wiki_links() {
        let src = "| [[A/B|Bee]] | x |\n|---|---|\n| [[C\\|D]] | [[G|H|I]] |\n\n[[E|F]]\n\n```\n| [[J|K]] |\n```\n";
        assert_eq!(table_pipe_escapes(src), vec![7, 46, 48, 59]);
        // A table without outer pipes.
        assert_eq!(table_pipe_escapes("a | [[B|C]]\n--|--\n"), vec![7]);
    }

    #[test]
    fn hides_block_ids() {
        assert!(block_ids("E = mc ^2").is_empty());
        let src = "Priya · 09:14 ^m-sc001\nnot ^ this\n`code ^keep`\n";
        assert_eq!(block_ids(src), vec![14..23]);
    }

    #[test]
    fn callouts() {
        let c = callout("> [!tip] This week\n> Beta on **Dec 12**.\n> More").unwrap();
        assert_eq!((c.tone, c.title.as_str(), c.body.as_str(), c.folded), (Tone::Tip, "This week", "Beta on **Dec 12**.\nMore", false));
        let c = callout("> [!WARNING]-\n> Careful").unwrap();
        assert_eq!((c.tone, c.title.as_str(), c.folded), (Tone::Warning, "Warning", true));
        assert_eq!(callout("> just a quote"), None);
        assert_eq!(callout("> [!tip]").unwrap().body, "");
    }
}
