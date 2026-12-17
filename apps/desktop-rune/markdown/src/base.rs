//! ```` ```base ```` blocks: a table of the vault's notes, filtered and sorted by their
//! properties. A small part of Obsidian Bases: `file.inFolder`, `file.hasProperty`,
//! `file.hasTag` (any of several), `prop == "x"`, `prop != "x"`, `and`/`or`/`not`, the file keys
//! `file.name`, `file.basename`, `file.path`, `file.folder`, `file.ext`, and the first view's
//! `order` and `sort` (numbers sort as numbers). Formulas, summaries, view-level filters and
//! other views aren't read; a filter it doesn't know keeps every note.

use std::cmp::Ordering;
use std::rc::Rc;

use rune::tok::type_;
use rune::{Color, El, TextStyle, Tx, col, row, text};
use rune_kit::Kit;
use yaml_rust2::{Yaml, YamlLoader};

/// One note as a base sees it.
#[derive(Clone, Debug, Default)]
pub struct Row {
    pub name: String,
    pub folder: String,
    /// Path from the vault root, with the extension (`Projects/Billing.md`).
    pub path: String,
    pub props: Vec<(String, String)>,
    pub tags: Vec<String>,
}

impl Row {
    fn prop(&self, key: &str) -> Option<&str> {
        match key {
            "file.name" | "file.basename" => Some(&self.name),
            "file.folder" => Some(&self.folder),
            "file.path" => Some(&self.path),
            "file.ext" => Some(self.path.rsplit_once('.').map_or("", |(_, e)| e)),
            _ => self.props.iter().find(|(k, _)| k == key.strip_prefix("note.").unwrap_or(key)).map(|(_, v)| v.as_str()),
        }
    }
}

#[derive(Debug, PartialEq)]
pub struct Base {
    pub name: String,
    pub columns: Vec<String>,
    /// Indexes into the rows given, in the order to show them.
    pub rows: Vec<usize>,
}

/// The quoted arguments of `call("a", "b")`.
fn args(expr: &str, call: &str) -> Option<Vec<String>> {
    let rest = expr.trim().strip_prefix(call)?.trim().strip_prefix('(')?.strip_suffix(')')?;
    Some(rest.split(',').map(|a| a.trim().trim_matches(['"', '\'']).to_owned()).filter(|a| !a.is_empty()).collect())
}

fn matches_expr(expr: &str, r: &Row) -> bool {
    if let Some(f) = args(expr, "file.inFolder") {
        return f.iter().any(|f| r.folder == *f || r.folder.starts_with(&format!("{f}/")));
    }
    if let Some(p) = args(expr, "file.hasProperty") {
        return p.iter().any(|p| r.prop(p).is_some_and(|v| !v.is_empty()));
    }
    if let Some(tags) = args(expr, "file.hasTag") {
        return tags.iter().any(|t| {
            let t = t.trim_start_matches('#');
            r.tags.iter().any(|x| x == t || x.starts_with(&format!("{t}/")))
        });
    }
    // Expressions with more than one part (`a == "x" || b`) aren't read: they keep every note.
    if ["||", "&&", "(", "!"].iter().any(|t| expr.replace("!=", "").contains(t)) {
        return true;
    }
    for (op, want) in [("!=", false), ("==", true)] {
        if let Some((l, rhs)) = expr.split_once(op) {
            let v = rhs.trim().trim_matches(['"', '\'']);
            return (r.prop(l.trim()).unwrap_or("") == v) == want;
        }
    }
    // A filter this doesn't know keeps every note rather than hiding them.
    true
}

fn matches(f: &Yaml, r: &Row) -> bool {
    match f {
        Yaml::String(s) => matches_expr(s, r),
        Yaml::Hash(_) => {
            if let Some(all) = f["and"].as_vec() {
                all.iter().all(|x| matches(x, r))
            } else if let Some(any) = f["or"].as_vec() {
                any.iter().any(|x| matches(x, r))
            } else if let Some(none) = f["not"].as_vec() {
                !none.iter().any(|x| matches(x, r))
            } else {
                true
            }
        }
        _ => true,
    }
}

/// A finite number, or None.
fn number(v: &str) -> Option<f64> {
    v.trim().parse::<f64>().ok().filter(|n| n.is_finite())
}

pub fn plan(src: &str, rows: &[Row]) -> Option<Base> {
    let y = YamlLoader::load_from_str(src).ok()?.into_iter().next()?;
    let view = &y["views"][0];
    let columns: Vec<String> = view["order"]
        .as_vec()
        .map(|v| v.iter().filter_map(|c| c.as_str().map(str::to_owned)).collect())
        .unwrap_or_else(|| vec!["file.name".into()]);
    let mut keep: Vec<usize> = (0..rows.len()).filter(|&i| matches(&y["filters"], &rows[i])).collect();
    if let Some(sorts) = view["sort"].as_vec() {
        // Per property: numbers when every value that's there is a number, else text, so the
        // order is always a total one.
        let keys: Vec<(&str, bool, bool)> = sorts
            .iter()
            .filter_map(|s| {
                let p = s["property"].as_str()?;
                let desc = s["direction"].as_str().is_some_and(|d| d.eq_ignore_ascii_case("desc"));
                let numeric = keep.iter().filter_map(|&i| rows[i].prop(p)).filter(|v| !v.trim().is_empty()).all(|v| number(v).is_some());
                Some((p, desc, numeric))
            })
            .collect();
        keep.sort_by(|&a, &b| {
            for &(p, desc, numeric) in &keys {
                let (x, y) = (rows[a].prop(p).unwrap_or(""), rows[b].prop(p).unwrap_or(""));
                let o = if numeric {
                    // Empty values last.
                    match (number(x), number(y)) {
                        (Some(x), Some(y)) => x.total_cmp(&y),
                        (Some(_), None) => Ordering::Less,
                        (None, Some(_)) => Ordering::Greater,
                        (None, None) => Ordering::Equal,
                    }
                } else {
                    x.cmp(y)
                };
                let o = if desc { o.reverse() } else { o };
                if o != Ordering::Equal {
                    return o;
                }
            }
            rows[a].name.cmp(&rows[b].name)
        });
    }
    Some(Base { name: view["name"].as_str().unwrap_or("").to_owned(), columns, rows: keep })
}

fn heading(col: &str) -> String {
    let c = col.strip_prefix("note.").unwrap_or(col);
    let c = if c == "file.name" { "name" } else { c.strip_prefix("file.").unwrap_or(c) };
    let mut ch = c.chars();
    ch.next().map(|f| f.to_uppercase().chain(ch).collect()).unwrap_or_default()
}

/// Opens the note at an index of the rows given to [`view`].
pub type Open<S> = Rc<dyn Fn(&mut S, usize, &mut Tx)>;

/// The table, with each note's name opening it through `open` (the row's index in `rows`).
pub fn view<S: 'static>(src: &str, rows: &[Row], k: &Kit, open: Open<S>) -> Option<El> {
    let b = plan(src, rows)?;
    let cell = |s: String, c: Color| text(s).font(type_::BODY).color(c).truncate();
    // Names give way when narrow (they truncate); other columns keep room for a date.
    let part = |n: usize| row().grow(if n == 0 { 2.0 } else { 1.0 }).shrink().min_w(if n == 0 { 0.0 } else { 88.0 });
    let line = |i: usize| -> El {
        b.columns.iter().enumerate().fold(row().w_full().h(32.0).px(10.0).gap(12.0).center_y(), |r, (n, c)| {
            let v = rows[i].prop(c).unwrap_or("").to_owned();
            let part = part(n);
            if n == 0 {
                let open = open.clone();
                r.child(
                    part.child(cell(v, k.c.text_accent))
                        .role("link")
                        .focusable(true)
                        .on_press(move |s: &mut S, tx: &mut Tx| open(s, i, tx)),
                )
            } else {
                r.child(part.child(cell(v, k.c.text_base)))
            }
        })
    };
    let head = b.columns.iter().enumerate().fold(row().w_full().h(30.0).px(10.0).gap(12.0).center_y(), |r, (n, c)| {
        r.child(part(n).child(text(heading(c)).font(TextStyle::new(13.0, 500.0)).color(k.c.text_base).truncate()))
    });
    let mut table = col().w_full().radius(k.radius.md).border(1.0, crate::edge(k)).clip_rounded(k.radius.md).child(head.fill(crate::head_fill(k)));
    for &i in &b.rows {
        table = table.child(line(i).border_sides([1.0, 0.0, 0.0, 0.0], crate::edge(k)));
    }
    if b.rows.is_empty() {
        table = table.child(row().h(40.0).px(10.0).center_y().child(cell("No notes match".into(), k.c.text_muted)));
    }
    let title = if b.name.is_empty() { format!("{} notes", b.rows.len()) } else { format!("{} · {} notes", b.name, b.rows.len()) };
    Some(col().w_full().gap(8.0).py(6.0).child(text(title).font(type_::LABEL).color(k.c.text_muted)).child(table))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(name: &str, folder: &str, props: &[(&str, &str)]) -> Row {
        let path = if folder.is_empty() { format!("{name}.md") } else { format!("{folder}/{name}.md") };
        Row { name: name.into(), folder: folder.into(), path, props: props.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect(), tags: vec![] }
    }

    #[test]
    fn filters_and_sorts() {
        let rows = vec![
            r("Offline maps", "Projects", &[("status", "in progress"), ("due", "2026-12-10")]),
            r("Billing", "Projects", &[("status", "done"), ("due", "2026-11-01")]),
            r("Launch plan", "Projects/Trailhead 2.0", &[("status", "planned"), ("due", "2026-12-01")]),
            r("Welcome", "", &[("status", "x")]),
            r("No status", "Projects", &[]),
        ];
        let src = "filters:\n  and:\n    - file.inFolder(\"Projects\")\n    - file.hasProperty(\"status\")\n    - status != \"done\"\nviews:\n  - type: table\n    name: Active\n    order: [file.name, status, due]\n    sort:\n      - property: due\n        direction: ASC\n";
        let b = plan(src, &rows).unwrap();
        assert_eq!(b, Base { name: "Active".into(), columns: vec!["file.name".into(), "status".into(), "due".into()], rows: vec![2, 0] });
        assert_eq!(heading("file.name"), "Name");

        let mut rows = rows;
        rows[0].tags = vec!["maps/offline".into()];
        rows[1].tags = vec!["billing".into()];
        let tagged = plan("filters: 'file.hasTag(\"billing\", \"maps\")'\nviews:\n  - type: table\n", &rows).unwrap();
        assert_eq!(tagged.rows, vec![0, 1]);
        let n = vec![r("a", "", &[("n", "10")]), r("b", "", &[("n", "9")])];
        let sorted = plan("views:\n  - type: table\n    order: [file.ext]\n    sort:\n      - property: n\n", &n).unwrap();
        assert_eq!(sorted.rows, vec![1, 0]);
        assert_eq!(n[0].prop("file.ext"), Some("md"));
        // A column of numbers and words sorts as text and never panics.
        let mixed: Vec<Row> = ["10", "9", "1a", "nan", "2", "abc", "", "inf", "-1"].iter().cycle().take(60).enumerate()
            .map(|(i, v)| r(&format!("n{i}"), "", &[("n", v)])).collect();
        assert_eq!(plan("views:\n  - type: table\n    sort:\n      - property: n\n", &mixed).unwrap().rows.len(), 60);
        let compound = plan("filters: 'status == \"a\" || status == \"b\"'\nviews:\n  - type: table\n", &rows).unwrap();
        assert_eq!(compound.rows.len(), rows.len());
    }
}
