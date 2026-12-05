import json, sys, statistics
from playwright.sync_api import sync_playwright
from hatch_browser import launch
URL = sys.argv[1].rstrip('/') + '/?e2e'
with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1440, 'height': 900})
    p.goto(URL)
    p.wait_for_selector('.h-editor h1')
    nav = p.evaluate("JSON.stringify(performance.getEntriesByType('navigation')[0].toJSON())")
    nav = json.loads(nav)
    fcp = p.evaluate("performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null")
    ready = p.evaluate("performance.now()")
    print(f"load: domContentLoaded {nav['domContentLoadedEventEnd']:.0f}ms, FCP {fcp:.0f}ms, editor ready by {ready:.0f}ms")
    # Build a big note: 2,000 blocks (~180KB)
    p.evaluate("""async () => {
      const parts = ['# Big note']
      for (let i = 0; i < 2000; i++) {
        if (i % 50 === 0) parts.push('## Section ' + i)
        else if (i % 7 === 0) parts.push('- [ ] task ' + i + ' with #tag and [[Welcome]]')
        else parts.push('Paragraph ' + i + ' with **bold** text, a [[Welcome|link]], some `code` and #tags to decorate. Lorem ipsum dolor sit amet consectetur.')
      }
      await __hatch.state.vault.write('Big.md', parts.join('\\n\\n') + '\\n')
    }""")
    t = p.evaluate("""async () => { const t = performance.now(); __hatch.open('Big.md'); await new Promise(r => { const check = () => document.querySelectorAll('.h-editor p').length > 1500 ? r() : requestAnimationFrame(check); check() }); return performance.now() - t }""")
    print(f"open 2,000-block note: {t:.0f}ms")
    # Typing latency: keydown to next paint, in the middle of the doc
    p.evaluate("""() => { const v = __hatch.editor.view; const pos = Math.floor(v.state.doc.content.size / 2); v.dispatch(v.state.tr.setSelection(v.state.selection.constructor.near(v.state.doc.resolve(pos)))); v.focus() }""")
    p.evaluate("""() => { window.__lat = []; addEventListener('keydown', () => { const t = performance.now(); requestAnimationFrame(() => setTimeout(() => window.__lat.push(performance.now() - t), 0)) }, true) }""")
    for ch in 'the quick brown fox jumps over the lazy dog ' * 2:
        p.keyboard.type(ch)
        p.wait_for_timeout(20)
    lat = p.evaluate("window.__lat")
    print(f"typing latency (keydown to paint) in big note: median {statistics.median(lat):.1f}ms, p95 {sorted(lat)[int(len(lat)*0.95)]:.1f}ms, n={len(lat)}")
    p.wait_for_timeout(600)
    # Save cost
    s = p.evaluate("""() => { const t = performance.now(); __hatch.editor.getMarkdown(); return performance.now() - t }""")
    print(f"serialize big note (first): {s:.1f}ms")
    p.keyboard.type('z')
    s = p.evaluate("""() => { const t = performance.now(); __hatch.editor.getMarkdown(); return performance.now() - t }""")
    print(f"serialize big note after one edit: {s:.1f}ms")
    # Palette search latency
    p.keyboard.press('Control+k')
    p.evaluate("""() => { window.__lat = [] }""")
    for ch in 'paragraph':
        p.keyboard.type(ch); p.wait_for_timeout(20)
    lat = p.evaluate("window.__lat")
    print(f"palette typing latency: median {statistics.median(lat):.1f}ms")
    b.close()
