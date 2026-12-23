//! Front matter (the YAML between a note's opening `---` lines), read with a YAML parser so
//! lists, quotes, comments and `|` blocks come out the way Hatch and Obsidian read them.

use yaml_rust2::{Yaml, YamlLoader};

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Front {
    /// Each top-level key with its value as one line of text (lists joined with ", ").
    pub props: Vec<(String, String)>,
    /// `tags:` (or `tag:`) as a list or a comma or space separated string, without `#`.
    pub tags: Vec<String>,
}

/// Reads `src`, the whole front matter block including its `---` lines. None when the YAML
/// doesn't parse or isn't a map, so the caller can show the raw text instead of guessing.
pub fn read(src: &str) -> Option<Front> {
    let inner = strip_fences(src);
    // Anchors and aliases can make a few hundred bytes of YAML expand without end; front matter
    // doesn't need them.
    if inner.len() > 64 * 1024 || (has_token(inner, '&') && has_token(inner, '*')) {
        return None;
    }
    if inner.trim().is_empty() {
        return Some(Front::default());
    }
    let y = YamlLoader::load_from_str(inner).ok()?.into_iter().next()?;
    let map = y.as_hash()?;
    let mut out = Front::default();
    for (k, v) in map {
        let key = line(k);
        if key == "tags" || key == "tag" {
            let items: Vec<String> = match v {
                Yaml::Array(a) => a.iter().map(line).collect(),
                other => line(other).split([',', ' ']).map(str::to_owned).collect(),
            };
            out.tags.extend(items.iter().map(|t| t.trim().trim_start_matches('#').to_owned()).filter(|t| !t.is_empty()));
        }
        out.props.push((key, line(v)));
    }
    Some(out)
}

/// `&name` or `*name` as YAML writes an anchor or alias (after a space, `[`, `,` or `-`).
fn has_token(yaml: &str, mark: char) -> bool {
    yaml.match_indices(mark).any(|(i, _)| {
        let before = yaml[..i].chars().next_back();
        let after = yaml[i + 1..].chars().next();
        matches!(before, None | Some(' ' | '[' | ',' | '-' | '\n' | ':')) && after.is_some_and(|c| c.is_alphanumeric())
    })
}

fn strip_fences(src: &str) -> &str {
    let body = src.strip_prefix("---\r\n").or_else(|| src.strip_prefix("---\n")).unwrap_or(src);
    let body = body.trim_end_matches(['\n', '\r']);
    body.strip_suffix("---").unwrap_or(body)
}

/// A YAML value as one line of text.
pub fn line(y: &Yaml) -> String {
    match y {
        Yaml::String(s) => s.trim_end().replace('\n', " "),
        Yaml::Integer(i) => i.to_string(),
        Yaml::Real(r) => r.clone(),
        Yaml::Boolean(b) => b.to_string(),
        Yaml::Array(a) => a.iter().map(line).collect::<Vec<_>>().join(", "),
        Yaml::Hash(h) => h.iter().map(|(k, v)| format!("{}: {}", line(k), line(v))).collect::<Vec<_>>().join("; "),
        _ => String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_like_yaml() {
        let f = read("---\ntitle: \"Fjord & Pine\" # shop\ntags:\n  - travel\n  - \"#maps/offline\"\nnote: |\n  two\n  lines\nempty:\n---").unwrap();
        assert_eq!(
            f.props,
            vec![
                ("title".into(), "Fjord & Pine".into()),
                ("tags".into(), "travel, #maps/offline".into()),
                ("note".into(), "two lines".into()),
                ("empty".into(), "".into()),
            ]
        );
        assert_eq!(f.tags, vec!["travel", "maps/offline"]);
        assert_eq!(read("---\ntags: a, b c\n---").unwrap().tags, vec!["a", "b", "c"]);
        assert_eq!(read("---\r\nstatus: done\r\n---").unwrap().props, vec![("status".into(), "done".into())]);
        assert!(read("---\n: [broken\n---").is_none());
        assert_eq!(read("---\n---"), Some(Front::default()));
        assert!(read("---\na: &a [x, x]\nb: &b [*a, *a]\n---").is_none());
        assert_eq!(read("---\nshop: Fjord & Pine\nnote: 2 * 3\n---").unwrap().props.len(), 2);
    }
}
