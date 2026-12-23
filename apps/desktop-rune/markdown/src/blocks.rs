//! Hatch's fenced blocks (```` ```progress ```` and ```` ```chart ````) read from their YAML and
//! drawn with rune-kit, with the key names of Hatch's web blocks (packages/blocks/src/defs.ts).
//! Progress reads all of its keys. Chart reads `type`, `labels`, `series` (`title`, `data`),
//! `title` and `format` (number, currency in dollars, percent). One series of bars or a pie is
//! drawn as bars, anything else as lines; live
//! sources (`collection`, `url`, `source`), colors and the other options aren't read yet.

use rune::tok::type_;
use rune::{El, TextStyle, col, el, row, text};
use rune_kit::{BarChart, Kit, LineChart};
use yaml_rust2::{Yaml, YamlLoader};

fn load(src: &str) -> Option<Yaml> {
    YamlLoader::load_from_str(src).ok()?.into_iter().next().filter(|y| y.as_hash().is_some())
}

fn num(y: &Yaml) -> Option<f64> {
    match y {
        Yaml::Integer(i) => Some(*i as f64),
        Yaml::Real(_) => y.as_f64(),
        Yaml::String(s) => s.trim().parse().ok(),
        _ => None,
    }
    // `.nan` and `.inf` are valid YAML numbers but can't be drawn.
    .filter(|v: &f64| v.is_finite())
}

fn str_of(y: &Yaml) -> Option<String> {
    match y {
        Yaml::String(s) => Some(s.clone()),
        Yaml::Integer(i) => Some(i.to_string()),
        Yaml::Real(r) => Some(r.clone()),
        Yaml::Boolean(b) => Some(b.to_string()),
        _ => None,
    }
}

/// A number as Hatch writes it: no trailing `.0`.
fn fmt(v: f64) -> String {
    if v.abs() >= 1e15 {
        format!("{v:e}")
    } else if v.fract() == 0.0 {
        format!("{v:.0}")
    } else {
        format!("{v}")
    }
}

pub struct Progress {
    pub title: String,
    pub value: f64,
    pub max: f64,
}

pub fn progress_of(src: &str) -> Option<Progress> {
    let y = load(src)?;
    let max = num(&y["max"]).filter(|m| *m > 0.0).unwrap_or(100.0);
    let value = num(&y["value"])?.clamp(0.0, max);
    let title = str_of(&y["title"]).or_else(|| str_of(&y["label"])).unwrap_or_default();
    Some(Progress { title, value, max })
}

pub fn progress(src: &str, k: &Kit) -> Option<El> {
    let p = progress_of(src)?;
    let pct = (p.value / p.max * 100.0).round();
    let amount = if p.max == 100.0 { format!("{pct:.0}%") } else { format!("{} of {}", fmt(p.value), fmt(p.max)) };
    let head = row()
        .w_full()
        .justify_between()
        .child(text(p.title.clone()).font(type_::BODY).color(k.c.text_base).truncate())
        .child(text(amount).font(type_::BODY.features("tnum")).color(k.c.text_muted));
    // Done and left as two growing parts, so the bar fills its share of any width.
    let done = (pct as f32).clamp(0.0, 100.0);
    let bar = row()
        .w_full()
        .h(8.0)
        .radius(4.0)
        .fill(if k.dark { rune::Color::WHITE.alpha(0.1) } else { k.c.layer_02 })
        .clip_rounded(4.0)
        .child(el().grow(done).shrink().h_full().radius(4.0).fill(k.c.text_base))
        .child(el().grow(100.0 - done).shrink());
    Some(
        col()
            .w_full()
            .gap(6.0)
            .py(6.0)
            .role("progressbar")
            .label(if p.title.is_empty() { "Progress".to_owned() } else { p.title })
            .range_value(p.value, 0.0, p.max)
            .child(head)
            .child(bar),
    )
}

pub struct Chart {
    pub kind: String,
    pub title: String,
    pub labels: Vec<String>,
    pub series: Vec<(String, Vec<f32>)>,
    pub format: String,
}

pub fn chart_of(src: &str) -> Option<Chart> {
    let y = load(src)?;
    let labels = y["labels"].as_vec().map(|v| v.iter().filter_map(str_of).collect()).unwrap_or_default();
    let series: Vec<(String, Vec<f32>)> = y["series"]
        .as_vec()?
        .iter()
        .map(|s| {
            let data = s["data"].as_vec().map(|d| d.iter().map(|v| num(v).map(|n| n as f32).filter(|n| n.is_finite()).unwrap_or(0.0)).collect()).unwrap_or_default();
            (str_of(&s["title"]).unwrap_or_default(), data)
        })
        .filter(|(_, d): &(String, Vec<f32>)| !d.is_empty())
        .collect();
    if series.is_empty() {
        return None;
    }
    Some(Chart {
        kind: str_of(&y["type"]).unwrap_or_else(|| "bar".into()),
        title: str_of(&y["title"]).unwrap_or_default(),
        labels,
        series,
        format: str_of(&y["format"]).unwrap_or_else(|| "number".into()),
    })
}

fn formatter(format: &str) -> impl Fn(f32) -> String + 'static {
    let format = format.to_owned();
    move |v: f32| {
        let v = f64::from(v);
        match format.as_str() {
            "percent" => format!("{}%", fmt((v * 10.0).round() / 10.0)),
            "currency" if v.abs() >= 1000.0 => format!("${}k", fmt((v / 100.0).round() / 10.0)),
            "currency" => format!("${}", fmt(v.round())),
            _ if v.abs() >= 10_000.0 => format!("{}k", fmt((v / 100.0).round() / 10.0)),
            _ => fmt((v * 100.0).round() / 100.0),
        }
    }
}

pub fn chart(src: &str, key: &str, k: &Kit) -> Option<El> {
    let c = chart_of(src)?;
    let label_at = |i: usize| c.labels.get(i).cloned().unwrap_or_else(|| (i + 1).to_string());
    let body = if c.kind != "line" && c.series.len() == 1 {
        // Bars, and pie drawn as bars until there's a native pie.
        // The first chart colour is neutral, like the progress bar; accent is for links.
        BarChart::new(format!("{key}-bars"))
            .label(c.title.clone())
            .color(k.c.text_muted)
            .bars(c.series[0].1.iter().enumerate().map(|(i, v)| (label_at(i), *v)))
            .format(formatter(&c.format))
            .height(200.0)
            .build(k)
    } else {
        let mut line = LineChart::new(format!("{key}-lines"))
            .label(c.title.clone())
            .labels((0..c.series[0].1.len()).map(label_at))
            .format(formatter(&c.format))
            .height(200.0);
        for (name, data) in &c.series {
            line = line.series(name.clone(), data.clone());
        }
        line.build(k)
    };
    let mut out = col().w_full().gap(14.0).py(6.0);
    if !c.title.is_empty() {
        out = out.child(text(c.title).font(TextStyle::new(14.0, 600.0)).color(k.c.text_base));
    }
    Some(out.child(body))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_progress_like_hatch() {
        let p = progress_of("title: Trailhead 2.0 beta\nvalue: 72\n").unwrap();
        assert_eq!((p.title.as_str(), p.value, p.max), ("Trailhead 2.0 beta", 72.0, 100.0));
        let p = progress_of("label: Chapters\nvalue: 20\nmax: 12").unwrap();
        assert_eq!((p.title.as_str(), p.value, p.max), ("Chapters", 12.0, 12.0));
        assert!(progress_of("title: x").is_none());
        assert!(progress_of("not: [valid").is_none());
        assert!(progress_of("value: .nan").is_none());
        assert_eq!(progress_of("value: 5\nmax: .inf").unwrap().max, 100.0);
    }

    #[test]
    fn reads_charts_like_hatch() {
        let c = chart_of("type: bar\ntitle: Size (MB)\nlabels: [Yosemite, Zion]\nseries:\n  - title: Size\n    data: [42, 28.5]\n").unwrap();
        assert_eq!((c.kind.as_str(), c.title.as_str()), ("bar", "Size (MB)"));
        assert_eq!(c.labels, vec!["Yosemite", "Zion"]);
        assert_eq!(c.series, vec![("Size".to_owned(), vec![42.0, 28.5])]);
        assert!(chart_of("type: bar\nseries: []").is_none());
        assert_eq!(formatter("currency")(250_000.0), "$250k");
        assert_eq!(formatter("percent")(40.0), "40%");
    }
}
