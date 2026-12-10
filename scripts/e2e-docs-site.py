"""Hatch's own docs site (docs/ and apps/editor-docs, as scripts/build-docs-site.ts builds them), on a computer and a phone, in light and dark:

- no page scrolls sideways
- every picture in a page's text opens in the picture viewer (readers shouldn't have to guess which do), after a theme switch too
- code set into a home page tile has no right or bottom border, and only its top-left corner is rounded
- "Start in a few minutes" is centered, and its commands fit their boxes on a computer
- the editor's home is centered, and its header links back to the docs
- the Examples link opens the gallery, and every card links to a live site with its picture loaded

Usage: python3 scripts/e2e-docs-site.py   (builds the site into a temporary folder and serves it)
"""
import functools
import http.server
import subprocess
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

ROOT = Path(__file__).resolve().parent.parent
PAGES = ['/', '/examples/', '/editor/', '/get-started/introduction/', '/writing/collections-obsidian-bases/']
SIZES = {'computer': {'width': 1280, 'height': 900}, 'phone': {'width': 390, 'height': 844}}

failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

out = Path(tempfile.mkdtemp(prefix='hatch-docs-site-'))
subprocess.run(['node_modules/.bin/tsx', 'scripts/build-docs-site.ts', '--out', str(out)], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)

class Served(http.server.SimpleHTTPRequestHandler):
    # The editor's demo frames load their scripts across origins (Pages sends this header from _headers)
    def end_headers(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        super().end_headers()
    def log_message(self, *a): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Served, directory=str(out)))
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{server.server_address[1]}'

# Pictures in a page's text that don't open: the viewer marks the ones that do .zoomable once they load
NOT_ZOOMABLE = """async () => {
  const sel = 'article.doc img, article.note .prose img, .docs-home.is-html img'
  const imgs = [...document.querySelectorAll(sel)].filter((im) => !im.closest('a,button,.hb-cards,.hb-demo') && im.getClientRects().length)
  for (const im of imgs) { im.loading = 'eager'; if (!im.complete) await new Promise((r) => { im.addEventListener('load', r, { once: true }); im.addEventListener('error', r, { once: true }) }) }
  await new Promise((r) => setTimeout(r, 100))
  return imgs.filter((im) => !im.classList.contains('zoomable')).map((im) => im.getAttribute('src'))
}"""

with sync_playwright() as pw:
    browser = launch(pw)
    for size, viewport in SIZES.items():
        for theme in ('light', 'dark'):
            page = browser.new_page(viewport=viewport, color_scheme=theme)
            for path in PAGES:
                page.goto(BASE + path, wait_until='networkidle')
                wide = page.evaluate('document.documentElement.scrollWidth - innerWidth')
                check(f'{path} has no sideways scroll ({size}, {theme})', wide <= 0, f'{wide}px')
                stuck = page.evaluate(NOT_ZOOMABLE)
                check(f'every picture on {path} opens ({size}, {theme})', not stuck, stuck[:3])

            # After switching theme, the other copy of each light or dark only picture opens too
            page.goto(BASE + '/', wait_until='networkidle')
            page.evaluate(NOT_ZOOMABLE)
            page.evaluate(f"document.documentElement.dataset.theme = '{'dark' if theme == 'light' else 'light'}'")
            page.wait_for_timeout(100)
            stuck = page.evaluate(NOT_ZOOMABLE)
            check(f'every picture on / opens after switching theme ({size}, {theme})', not stuck, stuck[:3])
            frames = page.evaluate("""() => [...document.querySelectorAll('.tile > .prose')].map((p) => {
              const box = p.querySelector('.hb-pre') || p.querySelector('pre'); const s = getComputedStyle(box)
              const inner = p.querySelector('.hb-pre > pre'); const t = inner ? getComputedStyle(inner) : null
              return { right: s.borderRightWidth, bottom: s.borderBottomWidth, tr: s.borderTopRightRadius, br: s.borderBottomRightRadius, bl: s.borderBottomLeftRadius,
                inner: t ? [t.borderTopWidth, t.borderRightWidth, t.borderBottomWidth, t.borderLeftWidth].join(' ') : '0px 0px 0px 0px' }
            })""")
            check(f'home tiles have code set in ({size}, {theme})', len(frames) >= 2, frames)
            bad = [f for f in frames if f['right'] != '0px' or f['bottom'] != '0px' or f['tr'] != '0px' or f['br'] != '0px' or f['bl'] != '0px' or f['inner'] != '0px 0px 0px 0px']
            check(f'tile code has no right or bottom border, only a top-left corner ({size}, {theme})', not bad, bad[:2])

            start = page.evaluate("""() => { const s = document.querySelector('.start'); const h = s.querySelector('h2'); const w = s.getBoundingClientRect(); const r = document.createRange(); r.selectNodeContents(h); const t = r.getBoundingClientRect()
              return { off: Math.abs((t.left + t.right) / 2 - (w.left + w.right) / 2), over: [...s.querySelectorAll('li pre')].map((p) => p.scrollWidth - p.clientWidth) } }""")
            check(f'"Start in a few minutes" is centered ({size}, {theme})', start['off'] <= 2, start['off'])
            if size == 'computer':
                check(f'quickstart commands fit their boxes ({theme})', all(o <= 0 for o in start['over']), start['over'])

            page.goto(BASE + '/editor/', wait_until='networkidle')
            hero = page.evaluate("""() => { const h = document.querySelector('.docs-hero h1') || document.querySelector('main h1'); const r = document.createRange(); r.selectNodeContents(h); const t = r.getBoundingClientRect(); return Math.abs((t.left + t.right) / 2 - innerWidth / 2) }""")
            check(f'the editor home is centered ({size}, {theme})', hero <= 12, hero)
            back = page.evaluate("""() => [...document.querySelectorAll('header a, nav a')].some((a) => new URL(a.href).pathname === '/' && /docs/i.test(a.textContent))""")
            check(f'the editor home links back to the docs ({size}, {theme})', back)
            page.close()

    page = browser.new_page(viewport=SIZES['computer'])
    page.goto(BASE + '/', wait_until='networkidle')
    link = page.evaluate("""() => [...document.querySelectorAll('header a')].find((a) => a.textContent.trim() === 'Examples')?.getAttribute('href')""")
    check('the Examples link opens the gallery', bool(link) and link.rstrip('/').endswith('examples'), link)
    page.goto(BASE + '/examples/', wait_until='networkidle')
    cards = page.evaluate("""async () => { const cards = [...document.querySelectorAll('a.ex')]
      for (const im of document.querySelectorAll('a.ex img')) { im.loading = 'eager'; if (!im.complete) await new Promise((r) => { im.addEventListener('load', r, { once: true }); im.addEventListener('error', r, { once: true }) }) }
      return cards.map((a) => ({ href: a.href, name: a.querySelector('.ex-name')?.textContent, shown: [...a.querySelectorAll('img')].filter((im) => im.getClientRects().length).map((im) => im.naturalWidth) })) }""")
    check('the gallery shows every example site', len(cards) >= 9, len(cards))
    check('every card has a name and a live address', all(c['name'] and c['href'].startswith('http') for c in cards), cards)
    check('every card shows its picture', all(c['shown'] and all(w > 0 for w in c['shown']) for c in cards), [c['name'] for c in cards if not c['shown'] or 0 in c['shown']])
    browser.close()

print(f'\n{len(failures)} failed' if failures else '\nAll passed')
raise SystemExit(1 if failures else 0)
