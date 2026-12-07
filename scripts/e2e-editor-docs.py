"""The editor docs' live demos (apps/editor-docs): each one starts in light and dark, on a computer and a phone, with no errors and no sideways scroll. Every button is a shared control whose label reads on its background at rest, hovered and pressed (4.5:1), and the form demo posts the Markdown it was given.

Usage: python3 scripts/e2e-editor-docs.py [<url>]   (the url is ignored: the suite builds and serves the demos itself)
"""
import functools
import http.server
import subprocess
import sys
import tempfile
import textwrap
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

ROOT = Path(__file__).resolve().parent.parent
DEMOS = ['playground', 'roundtrip', 'core', 'toolbar', 'form', 'react']
SHARED = ('h-btn', 'h-icon-btn', 'h-ghost-btn', 'h-input', 'h-checkbox')

failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

out = Path(tempfile.mkdtemp(prefix='hatch-editor-docs-'))
subprocess.run(['node_modules/.bin/tsx', 'apps/editor-docs/build.ts', '--out', str(out)], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
frames = out / 'frames/demos'
check('the build wrote every demo', all((frames / f'{d}.html').exists() for d in DEMOS), sorted(p.name for p in frames.glob('*.html')))

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(out)))
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{server.server_address[1]}/frames/demos'

# Contrast of each control's label on what is really behind it: the first background
# up the tree that isn't see-through, with every half-see-through layer laid over it
CONTRAST = """(el) => {
  const rgba = (c) => { const m = c.match(/[\\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return [m[0], m[1], m[2], m[3] ?? 1] }
  const ctx = document.createElement('canvas').getContext('2d')
  const solid = (c) => { ctx.fillStyle = '#000'; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3) }
  const over = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]))
  const layers = []
  for (let n = el; n; n = n.parentElement) {
    const bg = getComputedStyle(n).backgroundColor
    const c = bg.startsWith('color') || bg.startsWith('oklab') || bg.startsWith('oklch') ? [...solid(bg), rgba(bg)[3]] : rgba(bg)
    if (c[3] > 0) layers.push(c)
    if (c[3] >= 1) break
  }
  let back = [255, 255, 255]
  const pageBg = getComputedStyle(document.documentElement).colorScheme.includes('dark') ? [0, 0, 0] : back
  back = layers.length && layers[layers.length - 1][3] >= 1 ? layers.pop().slice(0, 3) : pageBg
  for (const l of layers.reverse()) back = over(l, back)
  const fgRaw = getComputedStyle(el).color
  const fg = fgRaw.startsWith('rgb') ? rgba(fgRaw).slice(0, 3) : solid(fgRaw)
  const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const [a, b] = [lum(fg), lum(back)].sort((x, y) => y - x)
  return Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100
}"""

SIZES = {'desktop': dict(viewport={'width': 760, 'height': 680}), 'phone': dict(viewport={'width': 360, 'height': 680}, is_mobile=True, has_touch=True)}

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    for size, opts in SIZES.items():
        for theme in ('light', 'dark'):
            ctx = b.new_context(color_scheme=theme, **opts)
            for demo in DEMOS:
                p = ctx.new_page()
                errors = []
                p.on('pageerror', lambda e: errors.append(str(e)))
                p.on('console', lambda m: m.type == 'error' and not m.text.startswith('Failed to load resource') and errors.append(m.text))
                p.on('response', lambda r: r.status >= 400 and not r.url.endswith('favicon.ico') and errors.append(f'{r.status} {r.url}'))
                p.goto(f'{BASE}/{demo}.html' + ('?theme=dark' if theme == 'dark' else ''))
                p.wait_for_selector('.ProseMirror')
                p.wait_for_timeout(200)
                name = f'{demo} ({size}, {theme})'
                check(f'{name}: no errors', not errors, errors[:2])
                wide = p.evaluate('document.documentElement.scrollWidth - innerWidth')
                check(f'{name}: no sideways scroll', wide <= 0, f'{wide}px')
                buttons = p.locator('button:visible, input:visible')
                for i in range(buttons.count()):
                    el = buttons.nth(i)
                    # The editor's own controls (handles, table tools, menus) are the package's, checked in e2e-editor-package
                    if el.evaluate("(el) => !!el.closest('#editor, hatch-editor, .demo-editor, .h-menu, .h-popover, .h-bubble, .h-block-handles, [class*=h-tt]')"): continue
                    label = (el.text_content() or el.get_attribute('aria-label') or '').strip()
                    cls = el.get_attribute('class') or ''
                    check(f'{name}: "{label}" is a shared control', any(c in cls.split() for c in SHARED), cls or '(no class)')
                    states = [('at rest', None)]
                    if size == 'desktop': states.append(('hovered', 'hover'))
                    if el.get_attribute('aria-pressed') is not None: states.append(('pressed', 'press'))
                    for state, how in states:
                        if how == 'hover': el.hover()
                        if how == 'press':
                            el.evaluate("(el) => el.setAttribute('aria-pressed', 'true')")
                        p.wait_for_timeout(150)
                        ratio = el.evaluate(CONTRAST)
                        check(f'{name}: "{label}" reads {state}', ratio >= 4.5, f'{ratio}:1')
                        if how == 'press': el.evaluate("(el) => el.setAttribute('aria-pressed', 'false')")
                    p.mouse.move(0, 0)
                if demo == 'form' and size == 'desktop' and theme == 'light':
                    html = (frames / 'form.html').read_text()
                    given = textwrap.dedent(html.split('<script type="text/markdown">')[1].split('</script>')[0]).strip('\n')
                    p.click('button[type=submit]')
                    posted = p.text_content('#posted') or ''
                    check('form: posts the Markdown it was given, unedited', posted.strip() == given.strip(), repr(posted[:120]))
                p.close()
            ctx.close()
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
