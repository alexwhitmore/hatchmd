"""Performance budgets for a production build: what the app ships before it can start, how fast it opens, and how it types.

Usage: python3 scripts/perf-budget.py <url>
       python3 scripts/perf-budget.py <url> --measure   print the numbers only, never fail
       python3 scripts/perf-budget.py <url> --json      the numbers as one JSON line (scripts/perf-ab.py reads it)

The budgets live in scripts/perf-budgets.json. Sizes are what the first paint
needs (the page's own scripts, the modules it preloads, its stylesheets), compressed,
and get little headroom: a jump means something heavy joined the startup path,
which belongs in a lazily loaded chunk. Times
get more, since machines differ: a jump there is a real slowdown, not noise.
Lower a budget when the app gets faster, so the gain is kept.
To tell whether a change made something slower, compare builds with scripts/perf-ab.py:
the time budgets are too loose to catch it.
"""
import gzip, json, re, statistics, sys, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

BASE = sys.argv[1].rstrip('/')
MEASURE = '--measure' in sys.argv
JSON = '--json' in sys.argv
BUDGETS = json.loads((Path(__file__).parent / 'perf-budgets.json').read_text())['budgets']
got = {}

def fetch(url):
    with urllib.request.urlopen(url) as r: return r.read()

# -- What the first paint loads -----------------------------------------------------
html = fetch(BASE + '/').decode()
scripts = re.findall(r'<script[^>]*\bsrc="([^"]+)"', html)
preloads = re.findall(r'<link[^>]*rel="modulepreload"[^>]*href="([^"]+)"', html) + re.findall(r'<link[^>]*href="([^"]+)"[^>]*rel="modulepreload"', html)
styles = re.findall(r'<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"', html) + re.findall(r'<link[^>]*href="([^"]+)"[^>]*rel="stylesheet"', html)
url = lambda src: src if src.startswith('http') else BASE + '/' + src.lstrip('./')
kb = lambda srcs: round(sum(len(gzip.compress(fetch(url(s)), 9)) for s in dict.fromkeys(srcs)) / 1024, 1)
got['startup JS (kB, gzip)'] = kb([s for s in scripts if not s.endswith('boot.js')] + preloads)
got['startup CSS (kB, gzip)'] = kb(styles)
got['boot.js (kB, gzip)'] = kb([s for s in scripts if s.endswith('boot.js')])

# Total blocking time: the part of each long task past 50 ms, from navigation start
LONG_TASKS = """() => {
  window.__long = []
  new PerformanceObserver((l) => { for (const e of l.getEntries()) __long.push([e.startTime, e.duration]) }).observe({ type: 'longtask', buffered: true })
}"""
UNTIL_TEXT = """() => new Promise((resolve) => {
  const tick = () => document.querySelector('.h-editor h1')?.textContent.trim() ? resolve(performance.now()) : requestAnimationFrame(tick)
  tick()
})"""
blocking = lambda tasks, until: round(sum(max(0, min(s + d, until) - max(s, 0) - 50) for s, d in tasks if s < until and d > 50))

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1440, 'height': 900})
    ctx.add_init_script('(' + LONG_TASKS + ')()')
    p = ctx.new_page()
    p.goto(BASE + '/?e2e')
    first = p.evaluate(UNTIL_TEXT)
    got['first visit: note text (ms)'] = round(first)
    p.wait_for_timeout(1000)
    got['first visit: blocking time (ms)'] = blocking(p.evaluate('window.__long'), first + 1000)
    p.wait_for_timeout(1500)  # the service worker and the index snapshot settle
    visits, tbt = [], []
    for _ in range(5):
        p.reload()
        t = p.evaluate(UNTIL_TEXT)
        p.wait_for_timeout(1000)
        visits.append(t)
        tbt.append(blocking(p.evaluate('window.__long'), t + 1000))
    got['repeat visit: note text (ms)'] = round(statistics.median(visits))
    got['repeat visit: blocking time (ms)'] = round(statistics.median(tbt))

    # A 2,000-block note: opening it, then typing in the middle
    p.evaluate("""async () => {
      const parts = ['# Big note']
      for (let i = 0; i < 2000; i++) {
        if (i % 50 === 0) parts.push('## Section ' + i)
        else if (i % 7 === 0) parts.push('- [ ] task ' + i + ' with #tag and [[Welcome]]')
        else parts.push('Paragraph ' + i + ' with **bold** text, a [[Welcome|link]], some `code` and #tags to decorate. Lorem ipsum dolor sit amet consectetur.')
      }
      await __hatch.state.vault.write('Big.md', parts.join('\\n\\n') + '\\n')
    }""")
    opens = []
    for name in ['Big.md', 'Welcome.md', 'Big.md', 'Welcome.md', 'Big.md']:
        t = p.evaluate("""async (name) => { const t = performance.now(); __hatch.open(name); await new Promise(r => { const check = () => (name !== 'Big.md' || document.querySelectorAll('.h-editor p').length > 1500) && __hatch.state.activePath === name ? r() : requestAnimationFrame(check); check() }); return performance.now() - t }""", name)
        if name == 'Big.md': opens.append(t)
        p.wait_for_timeout(400)
    got['open a 2,000-block note (ms)'] = round(statistics.median(opens))
    p.evaluate("""() => { const v = __hatch.editor.view; const pos = Math.floor(v.state.doc.content.size / 2); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(v.state.doc.resolve(pos)))); v.focus() }""")
    p.wait_for_timeout(500)
    p.evaluate("""() => { window.__lat = []; window.__long = []; addEventListener('keydown', () => { const t = performance.now(); requestAnimationFrame(() => setTimeout(() => __lat.push(performance.now() - t), 0)) }, true) }""")
    for ch in 'the quick brown fox jumps over the lazy dog ' * 2:
        p.keyboard.type(ch); p.wait_for_timeout(20)
    p.wait_for_timeout(300)
    lat = sorted(p.evaluate('window.__lat'))
    got['typing in a 2,000-block note: p95 keystroke (ms)'] = round(lat[int(len(lat) * 0.95)], 1)
    got['typing in a 2,000-block note: long tasks'] = len([d for _, d in p.evaluate('window.__long') if d > 50])

    # A 10,000-note collection: opening its board, and the work after one card's property changes
    p.evaluate("""async () => { const fs = __hatch.state.vault.fs, st = ['todo', 'doing', 'done', 'later'], jobs = []
      for (let i = 0; i < 10000; i++) jobs.push(fs.writeText(`Many/Note ${String(i).padStart(5, '0')}.md`, `---\\nstatus: ${st[i % 4]}\\nrating: ${i % 5}\\ntags: [a, b${i % 7}]\\n---\\n# Note ${i}\\n\\nText with [[Note ${i + 1}]].\\n`))
      await Promise.all(jobs)
      await fs.writeText('Many.base', 'filters:\\n  and:\\n    - file.inFolder("Many")\\nviews:\\n  - type: board\\n    name: Board\\n    groupBy:\\n      property: note.status\\n      direction: ASC\\n')
      await __hatch.state.vault.syncFromDisk() }""")
    p.wait_for_timeout(1500)
    boards = []
    for name in ['Many.base', 'Welcome.md', 'Many.base', 'Welcome.md', 'Many.base']:
        t = p.evaluate("""async (name) => { const t = performance.now(); __hatch.open(name); await new Promise(r => { const check = () => __hatch.state.activePath === name && (name !== 'Many.base' || document.querySelectorAll('.h-base-bcard').length >= 200) ? r() : requestAnimationFrame(check); check() }); return performance.now() - t }""", name)
        if name == 'Many.base': boards.append(t)
        p.wait_for_timeout(400)
    got['open a 10,000-note board (ms)'] = round(statistics.median(boards))
    p.evaluate("window.__long = []")
    p.evaluate("__hatch.setNoteProperty('Many/Note 00003.md', 'status', 'done')")
    p.wait_for_timeout(1000)
    got['10,000-note board: longest task after a card changes (ms)'] = round(max([d for _, d in p.evaluate('window.__long')] or [0]))
    b.close()

if JSON:
    print(json.dumps(got))
    sys.exit(0)

failures = []
width = max(map(len, got))
for name, value in got.items():
    limit = BUDGETS.get(name)
    over = limit is not None and value > limit
    if over: failures.append(name)
    print(f"{'FAIL' if over and not MEASURE else 'PASS'} {name.ljust(width)}  {value:>8}  budget {limit}")
missing = [n for n in BUDGETS if n not in got]
if missing: print('FAIL budgets with no measurement (renamed?): ' + ', '.join(missing))
bad = (failures or missing) and not MEASURE
print(f'\n{len(failures) + len(missing)} failed' if bad else '\nall passed')
sys.exit(1 if bad else 0)
