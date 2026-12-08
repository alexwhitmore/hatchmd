"""Chart axis labels never run into each other, at any width, in either theme.

Every chart's words are measured as drawn, in a note (light and dark, phone to wide desktop
widths, a full-width note, and the collection chart view) and on published pages (a blog with a
full-width page, and a docs site, light and dark, phone and desktop):
  - no two labels along the bottom overlap: each ends 2px or more before the next starts
  - they sit below the plot, clear of its bars and lines
  - the newest label always shows, and at least two do when there's more than one
  - names (Zion, Marketing) all show, cut with … where they must be, never hidden
  - dates read short (Dec 1), never 2026-12-01
  - every axis word stays inside its chart, so none runs off the card or the screen
  - words are drawn 10px tall or more on screen

Usage: python3 scripts/e2e-chart-labels.py <url> [screenshot-dir]
"""
import json
import re
import os
import subprocess
import sys
import tempfile

from hatch_browser import launch
from playwright.sync_api import sync_playwright

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
failures = []
# Dates, times and numbers may skip labels; names may not (SKIPPABLE in packages/blocks/src/axisLabels.ts)
SKIPPABLE = re.compile(r"^(?:[A-Z][a-z]{2}(?: \d{1,2})?(?:,? \d{4})?|[A-Z][a-z]+ \d{4}|[A-Z][a-z]{2} '\d{2}|\d{1,2}:\d{2}|[-−$€£]?[\d.,]+[%kKMB]?|Q[1-4](?: \d{4})?|\d{4})$")
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:800]}]'))
    if not ok: failures.append(name)

def days(n, start=(2026, 11, 1)):
    import datetime
    d = datetime.date(*start)
    return [(d + datetime.timedelta(days=i)).isoformat() for i in range(n)]

def chart(kind, labels, data, extra=''):
    return f"```chart\ntype: {kind}\n{extra}labels: [{', '.join(labels)}]\nseries:\n  - title: A\n    data: [{', '.join(str(x) for x in data)}]\n```\n"

# The docs' npm downloads chart, a month of days, days across a new year, twelve months,
# long words, money, and two series
CHARTS = '\n'.join([
    chart('line', days(7, (2026, 11, 30)), [46e6, 53e6, 51e6, 51e6, 47e6, 29e6, 29e6], 'title: vite downloads, last 7 days\n'),
    chart('line', days(30), list(range(30))),
    chart('bar', days(14, (2025, 12, 25)), [3, 5, 2, 8, 6, 4, 7, 9, 1, 2, 5, 6, 3, 4]),
    chart('bar', [f'2026-{m:02d}' for m in range(1, 13)], [120000 + 9000 * m for m in range(12)], 'format: currency\n'),
    chart('bar', ['Engineering', 'Marketing and sales', 'Customer support', 'Operations', 'Research', 'Finance and legal'], [12, 8, 15, 6, 9, 4], 'values: true\n'),
    "```chart\ntype: bar\nlabels: [Mon, Tue, Wed, Thu, Fri, Sat, Sun]\nseries:\n  - title: This week\n    data: [12, 30, 8, 22, 15, 3, 9]\n  - title: Last week\n    data: [10, 20, 18, 12, 25, 6, 4]\n```\n",
])
NOTE = '# Charts\n\n' + CHARTS
WIDE = '---\nwidth: full\n---\n# Wide charts\n\n' + CHARTS
# A collection charted by day: one note per day it finished
BOOKS = {f'Books/Book {i}.md': f'---\nfinished: {d}\npages: {100 + i * 7}\n---\n# Book {i}\n' for i, d in enumerate(days(24))}
BASE = 'filters:\n  and:\n    - file.inFolder("Books")\nviews:\n  - type: chart\n    name: By day\n    chart: line\n    x: note.finished\n    y: note.pages\n'

# Every chart on the page, measured as drawn. Only labels that show count: a drawing or a label
# hidden by the CSS has no box
MEASURE = r'''() => {
  const out = []
  const shown = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden' }
  for (const fig of document.querySelectorAll('.hb-chart, .h-base-chart')) {
    const svg = [...fig.querySelectorAll('svg')].find((s) => shown(s) && !s.classList.contains('hb-pie'))
    if (!svg || !shown(fig)) continue
    const box = fig.getBoundingClientRect()
    const scale = svg.getBoundingClientRect().width / svg.viewBox.baseVal.width
    const rect = (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom } }
    const all = [...svg.querySelectorAll('.hb-xl, .h-base-xl, .hb-tick[text-anchor=middle], .h-base-axis[text-anchor=middle]')]
    // A label can have versions (cut to fit at some widths): data-hb-x says which label it is
    const at = (e, i) => (e.dataset.hbX === undefined ? i : Number(e.dataset.hbX))
    const n = all.length ? Math.max(...all.map(at)) + 1 : 0
    const xl = all.map((e, i) => ({ e, i: at(e, i) })).filter(({ e }) => shown(e)).map(({ e, i }) => ({ text: e.textContent, i, ...rect(e), last: i === n - 1 }))
    const names = [...fig.querySelectorAll('table tbody th')].map((t) => t.textContent)
    const ticks = [...svg.querySelectorAll('.hb-tick, .h-base-axis')].filter(shown).map((e) => ({ text: e.textContent, size: parseFloat(getComputedStyle(e).fontSize) * scale, ...rect(e) }))
    // The bottom of the plot: its lowest grid line
    const floor = Math.max(...[...svg.querySelectorAll('.hb-grid, .h-base-grid')].map((g) => g.getBoundingClientRect().bottom))
    out.push({ title: fig.querySelector('figcaption')?.textContent || '', count: n, names, xl, ticks, floor, box: { l: box.left, r: box.right, t: box.top, b: box.bottom } })
  }
  return out
}'''

def chart_checks(label, charts, want):
    check(f'{label}: finds every chart', len(charts) >= want, len(charts))
    for i, c in enumerate(charts):
        name = f'{label} chart {i + 1}' + (f' ({c["title"]})' if c['title'] else '')
        xl = sorted(c['xl'], key=lambda x: x['l'])
        hits = [(a['text'], b['text'], round(b['l'] - a['r'], 1)) for a, b in zip(xl, xl[1:]) if b['l'] < a['r'] + 2]
        check(f'{name}: no two axis labels overlap', not hits, hits)
        check(f'{name}: the newest label shows, and more than one', not c['count'] or (any(x['last'] for x in xl) and (len(xl) >= 2 or c['count'] < 2)), [x['text'] for x in xl])
        low = [x['text'] for x in xl if x['t'] < c['floor'] + 1]
        check(f'{name}: axis labels sit below the plot, clear of its bars and lines', not low, {'floor': round(c['floor'], 1), 'tops': [(x['text'], round(x['t'], 1)) for x in xl[:3]]})
        named = [l for l in c['names'] if not SKIPPABLE.match(l.strip())]
        if len(named) * 2 > len(c['names']):
            missing = sorted(set(range(c['count'])) - {x['i'] for x in xl})
            check(f'{name}: every name along the bottom shows (cut to fit, never hidden)', not missing, [c['names'][i] for i in missing if i < len(c['names'])])
        iso = [x['text'] for x in xl if len(x['text']) >= 7 and x['text'][:4].isdigit() and x['text'][4] == '-']
        check(f'{name}: dates read short', not iso, iso)
        b = c['box']
        out = [t['text'] for t in c['ticks'] if t['l'] < b['l'] - 1 or t['r'] > b['r'] + 1 or t['b'] > b['b'] + 1]
        check(f'{name}: every axis word stays inside the chart', not out, {'out': out, 'box': b, 'ticks': [(t['text'], round(t['l']), round(t['r'])) for t in c['ticks'] if t['text'] in out][:4]})
        small = sorted({round(t['size'], 1) for t in c['ticks'] if t['size'] < 9.9})
        check(f'{name}: words are 10px or more on screen', not small, small)

def shoot(p, name):
    if not SHOTS: return
    os.makedirs(SHOTS, exist_ok=True)
    p.screenshot(path=os.path.join(SHOTS, f'chart-labels-{name}.png'), full_page=True)

WIDTHS = [300, 320, 375, 390, 430, 600, 768, 1024, 1280, 1600, 1920]

def note(p, path, text, sel):
    p.evaluate("([p, t]) => __hatch.state.vault.write(p, t)", [path, text])
    p.evaluate(f"__hatch.open({json.dumps(path)})")
    p.wait_for_selector(sel)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    for scheme in ['light', 'dark']:
        p = b.new_page(viewport={'width': 1280, 'height': 900}, color_scheme=scheme)
        p.goto(URL); p.wait_for_selector('.h-editor')
        for path, text in BOOKS.items(): p.evaluate("([p, t]) => __hatch.state.vault.write(p, t)", [path, text])
        for path, text, sel, want in [('Charts.md', NOTE, '.hb-chart svg', 6), ('Wide charts.md', WIDE, '.hb-chart svg', 6), ('Books by day.base', BASE, '.h-base-chart svg', 1)]:
            note(p, path, text, sel)
            p.wait_for_timeout(300)
            for w in WIDTHS:
                p.set_viewport_size({'width': w, 'height': 900})
                p.wait_for_timeout(120)
                chart_checks(f'{path} {scheme} {w}px', p.evaluate(MEASURE), want)
                if w in (390, 1280): shoot(p, f'note-{path.split(".")[0].replace(" ", "-").lower()}-{scheme}-{w}')
            p.set_viewport_size({'width': 1280, 'height': 900})
        p.close()

    with tempfile.TemporaryDirectory() as tmp:
        spec = {'sites': [
            {'name': 'blog', 'config': {'title': 'Blog', 'kind': 'blog', 'folders': ['']}, 'files': {'Charts.md': NOTE, 'Wide charts.md': WIDE}},
            {'name': 'docs', 'config': {'title': 'Docs', 'kind': 'docs', 'folders': ['Docs']}, 'files': {'Docs/index.md': '# Docs\n\nStart here.\n', 'Docs/Charts.md': NOTE}},
        ]}
        with open(os.path.join(tmp, 'spec.json'), 'w') as f: f.write(json.dumps(spec))
        done = subprocess.run(['npx', 'tsx', os.path.join(HERE, 'responsive-sites.ts'), os.path.join(tmp, 'spec.json'), os.path.join(tmp, 'out')], cwd=ROOT, capture_output=True, text=True, check=False)
        pages = []
        if done.returncode == 0:
            with open(os.path.join(tmp, 'out', 'pages.json')) as f: pages = json.load(f)
        found = [x for x in pages if 'chart' in x.lower()]
        check('the sites build with their chart pages', len(found) >= 3, done.stderr[-300:] or pages)
        for path in found:
            for scheme in ['light', 'dark']:
                p = b.new_page(viewport={'width': 1280, 'height': 900}, color_scheme=scheme)
                p.goto('file://' + os.path.join(tmp, 'out', path))
                p.wait_for_selector('.hb-chart svg')
                for w in WIDTHS:
                    p.set_viewport_size({'width': w, 'height': 900})
                    p.wait_for_timeout(80)
                    chart_checks(f'{path} {scheme} {w}px', p.evaluate(MEASURE), 6)
                    if w in (390, 1280): shoot(p, f'{path.replace("/", "-").replace(".html", "")}-{scheme}-{w}')
                p.close()
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nAll passed')
sys.exit(1 if failures else 0)
