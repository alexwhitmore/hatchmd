"""Every block lines up: one note with every kind of block, each between two lines of text.

For each block, in the editor (light and dark, desktop and phone) and on a published page:
  - its left edge lines up with the text column (centered ones stay inside it)
  - the space above and below it is the same as a code block's (the note's block rhythm)
  - hovered, its grip sits beside its first line: on that line's middle when the block starts
    with text, else beside the top of what it shows, never above it or halfway down
  - nothing pokes out of the page on a phone
It also fails when a component in packages/blocks/src/defs.ts is missing from the note.

Usage: python3 scripts/e2e-block-layout.py <url> [screenshot-dir]
"""
import base64, json, os, re, struct, subprocess, sys, tempfile, zlib
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:1500]}]'))
    if not ok: failures.append(name)

def png(w, h):
    raw = b''.join(b'\x00' + b'\x80\x90\xa0' * w for _ in range(h))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(raw)) + chunk(b'IEND', b'')
PIC = base64.b64encode(png(320, 180)).decode()
CAROUSEL = open(os.path.join(ROOT, 'packages/blocks/src/testdata/carousel.yaml')).read()

# (name, Markdown, how it lines up). align: 'left' starts on the text column, 'center' sits inside it,
# None for blocks whose text starts after a marker (lists). box: spaced by the block rhythm, like a code block
BLOCKS = [
    ('heading 2', '## A heading', dict(align='left')),
    ('heading 3', '### A smaller heading', dict(align='left')),
    ('bullets', '- One\n- Two', dict(align=None)),
    ('numbers', '1. One\n2. Two', dict(align=None)),
    ('tasks', '- [ ] Open\n- [x] Done', dict(align=None)),
    ('quote', '> A quote.', dict(align='left')),
    ('callout', '> [!note] A callout\n> Its body.', dict(align='left', box=True)),
    ('folded callout', '> [!tip]- Folded\n> Hidden.', dict(align='left', box=True)),
    ('code', '```js\nconst a = 1\n```', dict(align='left', box=True)),
    ('code with a file name', '```ts app.ts\nconst a = 1\n```', dict(align='left', box=True)),
    ('equation', '$$\nE = mc^2\n$$', dict(align='center', box=True)),
    ('diagram', '```mermaid\nflowchart LR\n  A --> B\n```', dict(align='center', box=True)),
    ('table', '| Name | Value |\n| --- | --- |\n| One | 1 |', dict(align='left', box=True, below=8, site_below=0)),
    ('divider', '---', dict(align='left')),
    ('picture', '![[pic.png]]', dict(align='left', box=True)),
    ('video embed', '![](https://www.youtube.com/watch?v=dQw4w9WgXcQ)', dict(align='left', box=True)),
    ('collection', '```base\nviews:\n  - type: table\n    name: All\n```', dict(align='left', box=True)),
    ('form', '```form\ntitle: Get in touch\nfolder: Leads\nfields:\n  - Name*\n  - Email (email)*\nbutton: Send\n```', dict(align='left', box=True, site_gap=False)),
    ('chart', '```chart\ntype: bar\nlabels: [Mon, Tue, Wed]\nseries:\n  - title: Pages\n    data: [12, 30, 8]\n```', dict(align='left', box=True)),
    ('progress', '```progress\ntitle: Chapters written\nvalue: 7\nmax: 12\n```', dict(align='left', box=True)),
    ('button', '```button\ntext: Read the guide\nlink: "[[Welcome]]"\n```', dict(align='left', box=True)),
    ('secondary button', '```button\ntext: Read more\nlink: "[[Welcome]]"\nstyle: secondary\n```', dict(align='left', box=True)),
    ('toc', '```toc\ndepth: 3\n```', dict(align='left', box=True)),
    ('page tree', '```pages\ndepth: 1\n```', dict(align='left', box=True)),
    ('posts', '```posts\ntitle: Writing\n```', dict(align='left', box=True, site_gap=False)),
    ('tabs', '```tabs\ntab: First\nWhat the first tab says.\n\ntab: Second\nWhat the second tab says.\n```', dict(align='left', box=True)),
    ('steps', '```steps\nstep: Install the app\nDownload it and open it.\n\nstep: Make your first note\nPress **New note**.\n```', dict(align='left', box=True)),
    ('columns', '```columns\ncolumn:\nWhat goes on the left.\n\ncolumn:\nWhat goes on the right.\n```', dict(align='left', box=True)),
    ('preview', '```preview\n> [!tip] Previews\n> Readers see this as it looks.\n```', dict(align='left', box=True)),
    ('demo', '```demo\nsrc: "[[previews/button/index.html]]"\nheight: 240\n```', dict(align='left', box=True)),
    ('files', '```files\n- src/\n  - components/\n    - button.tsx\n  - app.tsx\n- package.json\n```', dict(align='left', box=True)),
    ('sketch', '```sketch\nidea -> draft -> *ship*\n```', dict(align='left', box=True)),
    ('prompt', '```prompt\ntitle: Set up with your agent\ncommand: npm install ridge\nprompt: |\n  Set up Ridge in this project.\n```', dict(align='left', box=True)),
    ('cards', '```cards\ncols: 2\nitems:\n  - title: Quickstart\n    text: Set up in five minutes.\n  - title: Guides\n    text: Step by step help.\n```', dict(align='left', box=True)),
    ('custom component', '```carousel\nlabel: The cabin\nslides:\n  - image: "[[pic.png]]"\n    caption: The first sketch\n```', dict(align='left', box=True)),
]

# Every built-in component must be on the page, so a new one can't skip this suite
defs = open(os.path.join(ROOT, 'packages/blocks/src/defs.ts')).read()
names = re.findall(r"^    name: '([a-z]+)'", defs, re.M)
fences = {m.split('\n')[0][3:].split(' ')[0] for _, m, _ in BLOCKS if m.startswith('```')}
check('the note has every component', names and not [n for n in names if n not in fences], [n for n in names if n not in fences])

NOTE = '# Every block\n\nThe text column starts here.\n\n' + ''.join(f'Before the {name}.\n\n{md}\n\nAfter the {name}.\n\n' for name, md, _ in BLOCKS)
FILES = {
    'Every block.md': NOTE,
    'previews/button/index.html': '<!doctype html><button>Hi</button>',
    'Welcome.md': '# Welcome\n',
    '.hatch/components/carousel.yaml': CAROUSEL,
}

# The block's visible extent (what it paints and its text, not its empty frame), its first line,
# and where the text column starts. Hidden things (a closed tab, the source under a drawing,
# tools that show on hover) take no part
MEASURE = r'''([sel, name]) => {
  const root = document.querySelector(sel)
  const kids = [...root.children]
  const before = kids.findIndex((e) => e.textContent.trim() === `Before the ${name}.`)
  const after = kids.findIndex((e) => e.textContent.trim() === `After the ${name}.`)
  if (before < 0 || after < 0) return null
  const els = kids.slice(before + 1, after)
  const hidden = (e) => { const s = getComputedStyle(e); return s.display === 'none' || s.visibility === 'hidden' || s.opacity === '0' }
  let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity, first = null
  const add = (r) => { if (!r.width && !r.height) return; top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom); left = Math.min(left, r.left); right = Math.max(right, r.right) }
  // What a scrolling or clipping box hides isn't shown: rects are cut to it
  const cut = (r, c) => { const t = Math.max(r.top, c.top), b = Math.min(r.bottom, c.bottom), l = Math.max(r.left, c.left), rt = Math.min(r.right, c.right); return b > t && rt > l ? { top: t, bottom: b, left: l, right: rt, width: rt - l, height: b - t } : { width: 0, height: 0 } }
  const walk = (e, inWidget, clip) => {
    if (hidden(e) || e.matches('.h-fold, .h-block-actions, .h-image-tools, .h-table-add, .h-code-tools, .h-block-handles')) return
    const r = e.getBoundingClientRect()
    const s = getComputedStyle(e)
    // Text only screen readers get (a chart's table), clipped to a pixel
    if (r.width <= 1 && r.height <= 1 && s.overflow === 'hidden') return
    if (/^(IMG|svg|CANVAS|IFRAME|VIDEO|HR|INPUT|TEXTAREA|SELECT|BUTTON)$/.test(e.tagName) || s.backgroundColor !== 'rgba(0, 0, 0, 0)' || parseFloat(s.borderTopWidth) > 0 || parseFloat(s.borderBottomWidth) > 0 || parseFloat(s.borderLeftWidth) > 0) add(cut(r, clip))
    if (e.tagName === 'svg') return
    const inner = s.overflowX !== 'visible' || s.overflowY !== 'visible' ? cut(r, clip) : clip
    if (!inner.width) return
    const widget = inWidget || (e.getAttribute('contenteditable') === 'false' && !e.matches('.h-rendered-out, .h-callout-title'))
    for (const n of e.childNodes) {
      if (e.tagName === 'DETAILS' && !e.open && n.nodeName !== 'SUMMARY') continue
      if (n.nodeType === 3 && n.nodeValue.trim()) {
        const rg = document.createRange(); rg.selectNodeContents(n)
        for (const rr of rg.getClientRects()) add(cut(rr, inner))
        const one = document.createRange(); one.setStart(n, 0); one.setEnd(n, 1)
        const line = one.getClientRects()[0]
        if (!widget && line && line.height && cut(line, inner).height && (!first || line.top < first.top - 0.5)) first = { top: line.top, mid: line.top + line.height / 2 }
      } else if (n.nodeType === 1) walk(n, widget, inner)
    }
  }
  const all = { top: -1e9, bottom: 1e9, left: -1e9, right: 1e9, width: 2e9, height: 2e9 }
  for (const e of els) walk(e, false, all)
  const prev = kids[before], next = kids[after]
  const rg = document.createRange(); rg.selectNodeContents(prev)
  const col = rg.getClientRects()[0].left
  const ps = getComputedStyle(prev)
  const lead = Math.max(0, (parseFloat(ps.lineHeight) - parseFloat(ps.fontSize)) / 2)
  const box = els[0]?.getBoundingClientRect()
  return { top, bottom, left, right, first: first && first.top < top + 48 ? first.mid : null, above: top - prev.getBoundingClientRect().bottom, below: next.getBoundingClientRect().top - bottom, lead, col, colRight: prev.getBoundingClientRect().right, box: box && [box.left, box.top, box.width, box.height] }
}'''

GRIP = r'''() => { const g = document.querySelector('.h-block-handles.on .h-bh-grip'); if (!g) return null; const r = g.getBoundingClientRect(); return { mid: r.top + r.height / 2, right: r.right } }'''

def setup(page):
    page.goto(URL); page.wait_for_selector('.h-editor')
    page.evaluate("(b64) => __hatch.state.vault.saveAttachment('Every block.md', 'pic.png', Uint8Array.from(atob(b64), c => c.charCodeAt(0)))", PIC)
    page.evaluate("(files) => Promise.all(Object.entries(files).map(([p, t]) => __hatch.state.vault.write(p, t)))", FILES)
    page.evaluate("__hatch.open('Every block.md')")
    page.wait_for_selector('.hb-chart'); page.wait_for_selector('.hb-x-carousel', timeout=8000)
    page.wait_for_timeout(1200)

def layout_checks(where, page, sel, gaps, site=False):
    """Alignment and rhythm for every block. gaps: the code block's gaps, measured first"""
    ref = page.evaluate(MEASURE, [sel, 'code'])
    bad_left, bad_gap, out = [], [], []
    for n, (name, _md, how) in enumerate(BLOCKS):
        m = page.evaluate(MEASURE, [sel, name])
        if not m or m['top'] == float('inf'): bad_left.append(f'{name}: nothing shown'); continue
        if how.get('align') == 'left' and abs(m['left'] - m['col']) > 1: bad_left.append(f"{name}: {m['left'] - m['col']:+.1f}px")
        if how.get('align') == 'center' and (m['left'] < m['col'] - 1 or m['right'] > m['colRight'] + 1): bad_left.append(f'{name}: outside the column')
        if m['right'] > m['colRight'] + 1 and how.get('align') and name not in ('table',): out.append(f"{name}: {m['right'] - m['colRight']:+.1f}px")
        if how.get('align') == 'center':
            # A centered drawing has a frame (it shows on hover): the rhythm spaces the frame
            m['above'] += m['box'][1] - m['top']; m['below'] += m['bottom'] - (m['box'][1] + m['box'][3])
        extra = how.get('site_below', how.get('below', 0)) if site else how.get('below', 0)
        if gaps and how.get('box') and not (site and how.get('site_gap') is False):
            if not -2 <= m['above'] - ref['above'] <= m['lead'] + 1: bad_gap.append(f"{name} above {m['above']:.1f} vs {ref['above']:.1f}")
            if not -2 <= m['below'] - ref['below'] - extra <= m['lead'] + 1: bad_gap.append(f"{name} below {m['below']:.1f} vs {ref['below']:.1f}")
    check(f'{where}: every block starts on the text column', not bad_left, bad_left)
    check(f'{where}: nothing reaches past the text column', not out, out)
    if gaps: check(f'{where}: every block is spaced like a code block', not bad_gap, bad_gap)

TREE_LINES = """(sel) => [...document.querySelectorAll(`${sel} .hb-files ul ul`)].map((ul) => {
  const icon = ul.closest('details')?.querySelector(':scope > summary .hb-files-i')
  if (!icon) return null
  const i = icon.getBoundingClientRect(), u = ul.getBoundingClientRect()
  return u.left + 0.5 - (i.left + i.width / 2)
}).filter((d) => d !== null)"""

def tree_line_checks(where, page, sel):
    """A file tree's guide line runs straight down from the middle of its folder's icon"""
    offs = page.evaluate(TREE_LINES, sel)
    bad = [f'{d:+.1f}px' for d in offs if abs(d) > 1]
    check(f'{where}: file tree lines start under the middle of their folder icon', offs and not bad, bad or 'no nested folders found')

def shoot(page, sel, prefix, with_handles):
    if not SHOTS: return
    for n, (name, _md, _how) in enumerate(BLOCKS):
        box = page.evaluate("([sel, name]) => { const e = [...document.querySelector(sel).children].find((e) => e.textContent.trim() === `Before the ${name}.`)?.nextElementSibling; if (!e) return null; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height] }", [sel, name])
        if not box: continue
        if with_handles: page.mouse.move(box[0] + min(box[2] / 2, 160), box[1] + 6); page.wait_for_timeout(100)
        vw = page.viewport_size['width']
        x = max(0, box[0] - (72 if with_handles else 16))
        page.screenshot(path=f"{SHOTS}/{prefix}-{n:02d}-{name.replace(' ', '-')}.png", clip={'x': x, 'y': max(0, box[1] - 40), 'width': min(vw - x, box[2] + (88 if with_handles else 32)), 'height': min(box[3] + 80, 560)})

def handle_checks(where, page):
    bad = []
    for n, (name, _md, how) in enumerate(BLOCKS):
        page.evaluate("(name) => [...__hatch.editor.view.dom.children].find((e) => e.textContent.trim() === `Before the ${name}.`).nextElementSibling.scrollIntoView({ block: 'center' })", name)
        m = page.evaluate(MEASURE, ['.ProseMirror.h-editor', name])
        page.mouse.move(m['left'] + min((m['right'] - m['left']) / 2, 160), m['first'] if m['first'] is not None else m['top'] + 6)
        page.wait_for_timeout(80)
        g = page.evaluate(GRIP)
        if not g: bad.append(f'{name}: no handle'); continue
        # Beside its first line: that line's middle, else no higher than the top of what it shows and within its first row
        if how.get('align') == 'center':
            # A centered drawing (an equation, a diagram): the grip sits by its box, level with what it draws
            if not (m['top'] - 1 <= g['mid'] <= m['bottom'] + 1): bad.append(f"{name}: grip outside its height")
            if not (m['box'][0] - 40 <= g['right'] <= m['box'][0] - 4): bad.append(f"{name}: grip {m['box'][0] - g['right']:.1f}px from its box")
            continue
        if m['first'] is not None and abs(g['mid'] - m['first']) > 2: bad.append(f"{name}: {g['mid'] - m['first']:+.1f}px from its first line")
        if m['first'] is None and not (m['top'] - 1 <= g['mid'] <= m['top'] + 24): bad.append(f"{name}: {g['mid'] - m['top']:+.1f}px from its top")
        if not (m['left'] - 40 <= g['right'] <= m['left'] - 4): bad.append(f"{name}: grip {m['left'] - g['right']:.1f}px from it")
    check(f'{where}: every grip sits beside its block\'s first line', not bad, bad)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ed = '.ProseMirror.h-editor'
    for scheme in ['light', 'dark']:
        p = b.new_page(viewport={'width': 1280, 'height': 900}, device_scale_factor=2 if SHOTS else 1, color_scheme=scheme)
        errors = []
        p.on('pageerror', lambda e: errors.append(str(e)))
        setup(p)
        layout_checks(f'editor {scheme}', p, ed, True)
        tree_line_checks(f'editor {scheme}', p, ed)
        handle_checks(f'editor {scheme}', p)
        shoot(p, ed, f'editor-{scheme}', True)
        check(f'editor {scheme}: no page errors', not errors, errors)
        p.close()

    # Phone: no handles (touch), the same column, nothing wider than the screen
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=3 if SHOTS else 1, is_mobile=True, has_touch=True)
    p = ctx.new_page()
    setup(p)
    layout_checks('editor phone', p, ed, True)
    tree_line_checks('editor phone', p, ed)
    wide = p.evaluate("(() => { const s = document.querySelector('.h-editor').closest('[class*=scroll], main') || document.documentElement; return [document.documentElement.scrollWidth, innerWidth] })()")
    check('editor phone: the page never scrolls sideways', wide[0] <= wide[1], wide)
    shoot(p, ed, 'editor-phone', False)
    ctx.close()

    # A published page of the same note
    with tempfile.TemporaryDirectory() as tmp:
        spec = {'sites': [{'name': 'site', 'config': {'title': 'Blocks', 'kind': 'blog', 'folders': ['']}, 'files': {k: v for k, v in FILES.items()}, 'images': {'pic.png': PIC, 'Every block.assets/pic.png': PIC}}]}
        open(os.path.join(tmp, 'spec.json'), 'w').write(json.dumps(spec))
        done = subprocess.run(['npx', 'tsx', os.path.join(HERE, 'responsive-sites.ts'), os.path.join(tmp, 'spec.json'), os.path.join(tmp, 'out')], cwd=ROOT, capture_output=True, text=True)
        pages = json.load(open(os.path.join(tmp, 'out', 'pages.json'))) if done.returncode == 0 else []
        page_path = next((x for x in pages if 'every-block' in x.lower()), None)
        check('the site builds with every block', page_path, done.stderr[-300:] or pages)
        if page_path:
            for label, vp in [('desktop', {'width': 1280, 'height': 900}), ('phone', {'width': 390, 'height': 844})]:
                p = b.new_page(viewport=vp, device_scale_factor=2 if SHOTS else 1)
                p.goto('file://' + os.path.join(tmp, 'out', page_path))
                body = p.evaluate("(() => { const e = [...document.querySelectorAll('p')].find((e) => e.textContent.trim() === 'The text column starts here.'); if (e) e.parentElement.dataset.blocks = ''; return !!e })()")
                check(f'site {label}: finds the page text', body)
                if body:
                    layout_checks(f'site {label}', p, '[data-blocks]', True, site=True)
                    tree_line_checks(f'site {label}', p, '[data-blocks]')
                    shoot(p, '[data-blocks]', f'site-{label}', False)
                p.close()
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nAll passed')
sys.exit(1 if failures else 0)
