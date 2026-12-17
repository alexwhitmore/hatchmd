//! Hatch's Markdown additions found in plain text, with no UI: wiki links, tags and callouts.

use std::ops::Range;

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
        if b[i] == b'[' && b.get(i + 1) == Some(&b'[')
            && let Some(end) = run[i + 2..].find("]]") {
                let inner = &run[i + 2..i + 2 + end];
                if !inner.trim().is_empty() && !inner.starts_with('|') && !inner.contains('\n') && !inner.contains("[[") {
                    let (target, label) = match inner.split_once('|') {
                        Some((t, l)) => (t.trim(), l.trim()),
                        None => (inner.trim(), inner.trim()),
                    };
                    // `[[Folder/Note#Heading]]` reads as "Note > Heading" without its folder.
                    let label = if label == target { short_label(target) } else { label.to_owned() };
                    let close = i + 2 + end + 2;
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

/// `|` inside `[[target|label]]` on a table row would split the cell, so it's escaped
/// before parsing (Hatch's vaults write it bare). Returns (byte offset, "\\") inserts.
pub fn table_pipe_escapes(src: &str) -> Vec<usize> {
    let mut out = Vec::new();
    let mut at = 0;
    for line in src.split_inclusive('\n') {
        if line.trim_start().starts_with('|') {
            let mut i = 0;
            while let Some(open) = line[i..].find("[[") {
                let start = i + open + 2;
                let Some(close) = line[start..].find("]]") else { break };
                let inner = &line[start..start + close];
                if let Some(p) = inner.find('|')
                    && (p == 0 || inner.as_bytes()[p - 1] != b'\\') {
                        out.push(at + start + p);
                    }
                i = start + close + 2;
            }
        }
        at += line.len();
    }
    out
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
    }

    #[test]
    fn escapes_pipes_in_table_wiki_links() {
        let src = "| [[A/B|Bee]] | x |\n| [[C\\|D]] |\n[[E|F]]\n";
        assert_eq!(table_pipe_escapes(src), vec![7]);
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
