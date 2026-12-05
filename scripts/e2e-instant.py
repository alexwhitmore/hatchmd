"""The web app keeps the vault in the browser and opens it at once on the next visit.

Usage: python3 scripts/e2e-instant.py <url>
"""
import sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

# Time from navigation start until the open note's text is on screen, and whether a loading state ever showed
PROBE = """() => new Promise((resolve) => {
  let sawLoading = false
  const tick = () => {
    if (document.querySelector('.h-loading')) sawLoading = true
    const h1 = document.querySelector('.h-editor h1')
    if (h1 && h1.textContent.trim()) return resolve({ ms: Math.round(performance.now()), sawLoading })
    requestAnimationFrame(tick)
  }
  tick()
})"""

# Every animation frame from navigation start: what the app shows. A reload should go from nothing straight to the
# finished app, with no frame where the sidebar, note, word count, side panel or comment highlights are still missing
FRAMES = """() => {
  window.__frames = []
  let last = null
  const text = (s) => document.querySelector(s)?.innerText.replace(/\\s+/g, ' ').trim() ?? null
  const tick = () => {
    const now = JSON.stringify([!!document.querySelector('.h-sidebar'), text('.h-topbar-title'), text('.ProseMirror'), text('.h-statusbar'),
      text('.h-rightpanel-body'), document.querySelectorAll('.h-editor .h-comment-mark').length, !!document.querySelector('.h-loading, .h-spinner')])
    if (now !== last) { last = now; window.__frames.push(now) }
    if (performance.now() < 3000) requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}"""

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.add_init_script("window.__probe = " + PROBE + "; window.__first = window.__probe()")

    p.goto(URL); p.wait_for_selector('.h-editor h1')
    first = p.evaluate("window.__first")
    check('the browser vault starts from the starter notes', p.evaluate("__hatch.state.vault.has('Welcome.md')"))
    # An edit survives a reload
    p.evaluate("__hatch.state.vault.write('Kept.md', '# Kept across visits\\n')")
    p.evaluate("__hatch.open('Kept.md')"); p.wait_for_timeout(800)
    p.wait_for_function("navigator.serviceWorker && navigator.serviceWorker.controller !== undefined", timeout=5000)
    p.wait_for_timeout(1500)  # let the index snapshot and the service worker settle

    times = []
    for i in range(3):
        p.reload(); p.wait_for_selector('.h-editor h1')
        r = p.evaluate("window.__first")
        times.append(r['ms'])
        if i == 0:
            check('notes are kept across visits', p.evaluate("__hatch.state.vault.has('Kept.md')"))
            check('the last open note comes back', p.evaluate("__hatch.state.activePath") == 'Kept.md')
        check(f'visit {i + 2} shows no loading state', not r['sawLoading'], r)
    print(f'first visit: {first["ms"]}ms to note text, repeat visits: {times}ms')
    check('repeat visits show the note fast', min(times) < 600, times)

    # A theme added behind the app's back (another app, a file manager) shows up after the disk check
    p.evaluate("""__hatch.state.vault.fs.writeText('.hatch/themes/outside.json', JSON.stringify({ id: 'outside', appearance: 'dark', tokens: { bg: '#101010', text: '#eeeeee', accent: '#33aa88' } }))""")
    p.reload(); p.wait_for_selector('.h-editor h1')
    end = time.time() + 8
    while time.time() < end and not p.evaluate("__hatch.allThemes().some(t => t.id === 'outside')"): p.wait_for_timeout(200)
    check('themes added outside the app are picked up', p.evaluate("__hatch.allThemes().some(t => t.id === 'outside')"))

    # A reload paints the whole app in one go, side panels and comment highlights included
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(600)
    p.evaluate("""() => {
      const ed = __hatch.editor
      let from = -1
      ed.view.state.doc.descendants((n, pos) => { if (from < 0 && n.isText && n.text.includes('different')) from = pos + n.text.indexOf('different') })
      const S = ed.view.state.selection.constructor
      ed.view.dispatch(ed.view.state.tr.setSelection(S.create(ed.view.state.doc, from, from + 'different'.length)))
      __hatch.comments.begin()
    }""")
    p.wait_for_selector('.h-comment-draft'); p.keyboard.type('Still true?'); p.keyboard.press('Control+Enter')
    p.wait_for_selector('.h-comments-list .h-comment-thread'); p.wait_for_timeout(1500)
    p.add_init_script("(" + FRAMES + ")()")
    for panel in ['comments:comments', 'history:history', 'outline:outline']:
        p.evaluate("(id) => __hatch.state.panel !== id && __hatch.togglePanel(id)", panel); p.wait_for_timeout(800)
        p.reload(); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(1500)
        frames = [f for f in p.evaluate("window.__frames") if f != '[false,null,null,null,null,0,false]']
        check(f'a reload with {panel.split(":")[0]} open paints once, complete', len(frames) == 1 and 'Welcome to Hatch' in frames[0], frames)
    check('the comment is highlighted on reload', p.locator('.h-editor .h-comment-mark').count() >= 1)
    p.evaluate("__hatch.open('Kept.md')"); p.wait_for_timeout(800)

    # Without ?e2e a reload shows the last frame before any script runs, then the live app takes its place.
    # Every frame, from the very first, is the finished screen
    plain = URL.replace('/?e2e', '/')
    p.goto(plain); p.wait_for_selector('.h-app .h-editor h1'); p.wait_for_timeout(1200)
    p.reload(); p.wait_for_timeout(2000)
    frames = p.evaluate("window.__frames")
    check('a plain reload shows the last frame from the first frame on', len(frames) == 1 and 'Kept across visits' in frames[0], frames)
    check('the live app replaced the last frame', p.locator('.h-last-frame').count() == 0 and p.locator('.h-app').count() == 1)

    # The app's fonts are made once. Chrome remakes the fonts a stylesheet declares, unloaded, whenever one is added
    # or removed, and text drew a frame in a stand-in font each time the app added or dropped a style while starting
    p.add_init_script("""(() => {
      window.__fontRemakes = []
      const seen = new WeakSet()
      let first = true
      const tick = () => {
        let made = 0
        for (const f of document.fonts) if (!seen.has(f)) { seen.add(f); made++ }
        if (made && !first) __fontRemakes.push([Math.round(performance.now()), made])
        if (document.fonts.size) first = false
        if (performance.now() < 2500) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })()""")
    p.reload(); p.wait_for_timeout(2600)
    remakes = p.evaluate("window.__fontRemakes")
    check('the app fonts are never remade while the app starts', not remakes, remakes)
    p.locator('.ProseMirror').click(); p.keyboard.press('End'); p.keyboard.type(' typed')
    check('the live note takes typing', 'typed' in p.inner_text('.ProseMirror'))
    p.goto(URL); p.wait_for_selector('.h-editor h1')

    # Charts, math and diagrams: the last frame stays until the live ones are drawn, and the note keeps its scroll
    rich = '# Rendered\n\n' + '\n\n'.join(f'Line {i}.' for i in range(40)) + '\n\nSome $E=mc^2$ math.\n\n```chart\ntype: bar\nlabels: [Mon, Tue]\nseries:\n  - title: Words\n    data: [120, 340]\n```\n\n```mermaid\ngraph LR\n  A --> B\n```\n\nEnd.\n'
    p.evaluate("(t) => __hatch.state.vault.write('Rendered.md', t)", rich); p.wait_for_timeout(300)
    p.evaluate("__hatch.open('Rendered.md')"); p.wait_for_timeout(800)
    p.goto(plain + 'Rendered'); p.wait_for_selector('.h-app .h-rendered-mermaid svg'); p.wait_for_timeout(800)
    p.evaluate("document.querySelector('#root .hb-chart').scrollIntoView({ block: 'center' })"); p.wait_for_timeout(300)
    top = p.evaluate("Math.round(document.querySelector('#root .hb-chart').getBoundingClientRect().top)")
    p.add_init_script("""(() => {
      window.__rich = []
      const tick = () => {
        const cover = document.querySelector('.h-last-frame'), chart = document.querySelector('#root .hb-chart')
        __rich.push(cover ? 'cover' : [!!document.querySelector('#root .h-rendered-mermaid svg'), !!document.querySelector('#root .katex'), chart && Math.round(chart.getBoundingClientRect().top)].join())
        if (__rich.length < 150) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })()""")
    p.reload(); p.wait_for_timeout(2500)
    shown = [f for i, f in enumerate(p.evaluate("window.__rich")) if i == 0 or f != p.evaluate("window.__rich")[i - 1]]
    # Scroll offsets are whole pixels when read, so the place can round by one
    check('a reload with a chart, math and a diagram shows them drawn in every frame, scrolled where it was', len(shown) == 2 and shown[0] == 'cover' and shown[1].startswith('true,true,') and abs(int(shown[1].split(',')[2]) - top) <= 1, [shown, top])
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.open('Kept.md')"); p.wait_for_timeout(800)

    # Offline: the app itself comes from the service worker
    ctx.set_offline(True)
    p.reload(); p.wait_for_selector('.h-editor h1', timeout=8000)
    check('the app opens offline', 'Kept across visits' in p.inner_text('.h-editor'))
    ctx.set_offline(False)
    check('no page errors', not errors, errors)

    # A reload in a fresh tab: the last frame's text is drawn in the app's font from its first visible frame,
    # never in a stand-in font that reflows a frame later when the real one lands
    # No service worker, and the font files come slowly, so the font can't be ready before the first frame
    fresh = b.new_context(viewport={'width': 1280, 'height': 800}, service_workers='block')
    f = fresh.new_page()
    f.goto(plain); f.wait_for_selector('.h-app .h-editor h1'); f.keyboard.press('Escape'); f.wait_for_timeout(1500)
    f.add_init_script("""(() => {
      window.__fontFrames = []
      const tick = () => {
        const cover = document.querySelector('.h-last-frame')
        if (cover && getComputedStyle(cover).visibility === 'visible') __fontFrames.push(document.fonts.check('16px "Inter Variable"', cover.textContent))
        if (performance.now() < 2000) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })()""")
    f.route('**/*.woff2', lambda r: (time.sleep(0.15), r.continue_()))
    f.reload(); f.wait_for_timeout(2000)
    fonts = f.evaluate("window.__fontFrames")
    check('the last frame shows only once its font has loaded', len(fonts) > 0 and all(fonts), fonts)

    # A side panel open on reload stays put: no slide-in once the app has drawn, and the same width
    # in the last frame as in the live app (the app widens it to fit its row of tabs)
    f.goto(plain + 'Welcome?panel=outline'); f.wait_for_selector('#root .h-rightpanel'); f.wait_for_timeout(1500)
    f.add_init_script("""(() => {
      window.__panel = []
      const tick = () => {
        const el = document.querySelector('.h-last-frame .h-rightpanel') ?? document.querySelector('#root .h-rightpanel')
        if (el) { const s = getComputedStyle(el); __panel.push([Math.round(el.getBoundingClientRect().left), s.opacity, s.transform]) }
        if (performance.now() < 2500) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })()""")
    f.reload(); f.wait_for_timeout(2600)
    seen = {tuple(x) for x in f.evaluate("window.__panel")}
    check('a side panel open on reload never moves or fades', len(seen) == 1 and list(seen)[0][1] == '1', sorted(seen)[:6])

    # Intent: resting the pointer on a note in the tree reads it before the click. A touch never does
    g = ctx.new_page()
    g.goto(URL); g.wait_for_selector('.h-editor h1'); g.wait_for_timeout(500)
    g.evaluate("""() => {
      const v = __hatch.state.vault, read = v.read.bind(v)
      window.__reads = []
      v.read = (path) => (__reads.push(path), read(path))
    }""")
    target = g.evaluate("""() => [...document.querySelectorAll('.h-sidebar [data-path$=".md"]')].map((e) => e.dataset.path).find((x) => x !== __hatch.state.activePath)""")
    row = g.locator(f'.h-sidebar [data-path="{target}"]').first
    row.dispatch_event('pointerover', {'pointerType': 'touch', 'bubbles': True}); g.wait_for_timeout(300)
    check('a touch on a note loads nothing early', target not in g.evaluate('window.__reads'), g.evaluate('window.__reads'))
    g.mouse.move(0, 0); row.hover(); g.wait_for_timeout(40)
    check('a pointer just passing over a note loads nothing', target not in g.evaluate('window.__reads'))
    g.wait_for_timeout(300)
    check('resting on a note in the tree reads it before the click', g.evaluate('window.__reads').count(target) == 1, g.evaluate('window.__reads'))
    row.click(); g.wait_for_function(f'() => __hatch.state.activePath === {target!r}'); g.wait_for_timeout(300)
    check('opening it takes the early read instead of reading again', g.evaluate('window.__reads').count(target) == 1, g.evaluate('window.__reads'))
    same = g.evaluate("""async (path) => (await __hatch.state.vault.fs.readText(path)) === __hatch.editor.getMarkdown()""", target)
    check('the note opened from its early parse is exactly the file', same)
    g.close()
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
