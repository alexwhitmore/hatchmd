//! ```` ```base ```` blocks: a live table of the vault's notes, filtered and sorted by their
//! properties (the common part of Obsidian Bases: `file.inFolder`, `file.hasProperty`,
//! `file.hasTag`, `prop == "x"`, `prop != "x"`, `and`/`or`, one view's `order` and `sort`).

use std::cmp::Ordering;
use std::rc::Rc;

use rune::tok::type_;
use rune::{Color, El, Tx, col, row, text};
use rune_kit::Kit;
use yaml_rust2::{Yaml, YamlLoader};

/// One note as a base sees it.
#[derive(Clone, Debug, Default)]
pub struct Row {
    pub name: String,
    pub folder: String,
    pub props: Vec<(String, String)>,
    pub tags: Vec<String>,
}

impl Row {
    fn prop(&self, key: &str) -> Option<&str> {
        match key {
            "file.name" => Some(&self.name),
            "file.folder" => Some(&self.folder),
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

fn arg(expr: &str, call: &str) -> Option<String> {
    let rest = expr.trim().strip_prefix(call)?.trim().strip_prefix('(')?.strip_suffix(')')?;
    Some(rest.trim().trim_matches(['"', '\'']).to_owned())
}

fn matches_expr(expr: &str, r: &Row) -> bool {
    if let Some(f) = arg(expr, "file.inFolder") {
        return r.folder == f || r.folder.starts_with(&format!("{f}/"));
    }
    if let Some(p) = arg(expr, "file.hasProperty") {
        return r.prop(&p).is_some_and(|v| !v.is_empty());
    }
    if let Some(t) = arg(expr, "file.hasTag") {
        let t = t.trim_start_matches('#');
        return r.tags.iter().any(|x| x == t || x.starts_with(&format!("{t}/")));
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

pub fn plan(src: &str, rows: &[Row]) -> Option<Base> {
    let y = YamlLoader::load_from_str(src).ok()?.into_iter().next()?;
    let view = &y["views"][0];
    let columns: Vec<String> = view["order"]
        .as_vec()
        .map(|v| v.iter().filter_map(|c| c.as_str().map(str::to_owned)).collect())
        .unwrap_or_else(|| vec!["file.name".into()]);
    let mut keep: Vec<usize> = (0..rows.len()).filter(|&i| matches(&y["filters"], &rows[i])).collect();
    if let Some(sorts) = view["sort"].as_vec() {
        keep.sort_by(|&a, &b| {
            for s in sorts {
                let Some(p) = s["property"].as_str() else { continue };
                let desc = s["direction"].as_str().is_some_and(|d| d.eq_ignore_ascii_case("desc"));
                let o = rows[a].prop(p).unwrap_or("").cmp(rows[b].prop(p).unwrap_or(""));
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
    let line = |i: usize| -> El {
        b.columns.iter().enumerate().fold(row().w_full().h(32.0).px(10.0).gap(12.0).center_y(), |r, (n, c)| {
            let v = rows[i].prop(c).unwrap_or("").to_owned();
            let part = row().grow(if n == 0 { 2.0 } else { 1.0 }).shrink().min_w(0.0);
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
        r.child(row().grow(if n == 0 { 2.0 } else { 1.0 }).shrink().min_w(0.0).child(cell(heading(c), k.c.text_muted)))
    });
    let mut table = col().w_full().radius(k.radius.md).border(1.0, k.c.border_weak).clip_rounded(k.radius.md).child(head.fill(k.c.layer_01));
    for &i in &b.rows {
        table = table.child(line(i).border_sides([1.0, 0.0, 0.0, 0.0], k.c.border_weak));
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
        Row { name: name.into(), folder: folder.into(), props: props.iter().map(|(a, b)| (a.to_string(), b.to_string())).collect(), tags: vec![] }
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
    }
}
