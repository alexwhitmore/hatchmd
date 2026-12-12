"""Search filters: `#tag`, `path:`, `file:`, a property like `status:planning`, `"exact words"` and `-left out`
narrow the palette's results and are colored in the box. The box stays a native input, so undo works,
and the colored shapes sit exactly under the letters, also once a long query scrolls (phone and desktop, light and dark).

Usage: python3 scripts/e2e-search-filters.py <url> [screenshot dir]
"""
import io, sys
from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

INPUT = 'dialog.h-palette[open] input'

def palette(p, query):
    if not p.locator(INPUT).count(): p.evaluate("__hatch.openPalette()")
    p.wait_for_selector(INPUT)
    p.fill(INPUT, '')
    p.keyboard.type(query, delay=2)
    p.wait_for_timeout(250)

def results(p):
    return p.evaluate("[...document.querySelectorAll('dialog.h-palette[open] .h-palette-title')].map(x => x.textContent)")

def marks(p):
    return p.evaluate("[...document.querySelectorAll('.h-qmark')].map(x => [x.dataset.kind, x.textContent])")

def aligned(p):
    """Draws the copy's letters and then the input's, in the same color: they must cover the same pixels"""
    host = p.locator('dialog.h-palette[open] .h-qmarks-host')
    style = p.evaluate("""() => { const s = document.createElement('style'); s.id = 'qa'; document.head.append(s); return 1 }""")
    def shot(css):
        p.evaluate("css => { document.getElementById('qa').textContent = css }", css)
        p.wait_for_timeout(50)
        return Image.open(io.BytesIO(host.screenshot(animations='disabled', caret='hide'))).convert('L')
    hide = '.h-qmark { background: none !important; outline: 0 !important; } .h-qmarks-host { background: #fff !important; }'
    a = shot(hide + '.h-qmarks-host > input { color: transparent !important; } .h-qmarks { color: #000 !important; }')
    b = shot(hide + '.h-qmarks-host > input { color: #000 !important; } .h-qmarks { color: transparent !important; }')
    p.evaluate("document.getElementById('qa').remove()")
    # Letters land on fractions of a pixel, so edges may differ by a shade: the copy is in place
    # when no shift of a whole pixel either way matches the input better, and few pixels differ
    def differ(dx):
        moved = ImageChops.offset(a, dx, 0)
        return ImageChops.difference(moved, b).point(lambda v: 255 if v > 64 else 0).histogram()[255]
    ink = b.point(lambda v: 255 if v < 128 else 0).histogram()[255] or 1
    here = differ(0)
    best = min(range(-2, 3), key=differ)
    if SHOTS and (best != 0 or here >= ink * 0.1):
        a.save(f'{SHOTS}/align-copy.png'); b.save(f'{SHOTS}/align-input.png')
    return (0 if best == 0 and here < ink * 0.1 else here), style

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor')

    # Plain words stay plain: nothing colored, results as before
    palette(p, 'cabin')
    check('plain words get no colored shapes', marks(p) == [], marks(p))
    plain_box = p.locator(INPUT).bounding_box()

    # Each kind of filter is found and colored
    palette(p, 'cabin #build path:Projects status:planning "cabin" -draft file:cab')
    want = [['tag', '#build'], ['path', 'path:Projects'], ['property', 'status:planning'], ['phrase', '"cabin"'], ['not', '-draft'], ['file', 'file:cab']]
    check('filters are colored by kind', marks(p) == want, marks(p))
    check('filters narrow the results', results(p) == ['Cabin build'], results(p))
    check('no "Create" item or command matches for a filtered query', not p.locator('dialog.h-palette[open] .h-palette-item', has_text='Create').count())
    check('the box does not move or resize', p.locator(INPUT).bounding_box() == plain_box, (plain_box, p.locator(INPUT).bounding_box()))
    if SHOTS: p.locator('dialog.h-palette').screenshot(path=f'{SHOTS}/search-filters.png')

    palette(p, '#off')
    check('a tag on its own lists the notes that have it, matching as it is typed', results(p) == ['Cabin build'], results(p))
    palette(p, 'status:planning -path:Projects')
    check('a left-out filter removes notes', results(p) == [], results(p))
    palette(p, 'issue #12 status: done')
    check('things that only look like filters stay words', marks(p) == [], marks(p))
    palette(p, '[toString:a]')
    check('a name from the object prototype is not a property', marks(p) == [] and not errors, (marks(p), errors))
    palette(p, 'mood:happy')
    check('a name no note has as a property stays a word', marks(p) == [], marks(p))

    # Still a native input: undo takes back the last typing
    palette(p, '#build')
    p.keyboard.type(' path:Reading', delay=2)
    p.keyboard.press('Control+z')
    p.wait_for_timeout(150)
    v = p.input_value(INPUT)
    check('undo works in the box', v != '#build path:Reading' and v.startswith('#'), v)
    check('the colors follow undo', [t for _, t in marks(p)] == [w for w in v.split(' ') if w], (v, marks(p)))

    for scheme in ['light', 'dark']:
        for name, vp in [('desktop', {'width': 1280, 'height': 800}), ('phone', {'width': 390, 'height': 844})]:
            phone = name == 'phone'
            q = b.new_page(viewport=vp, color_scheme=scheme, is_mobile=phone, has_touch=phone)
            q.on('pageerror', lambda e: errors.append(str(e)))
            q.goto(URL); q.wait_for_selector('.h-editor')
            palette(q, 'cabin #build path:Projects status:planning')
            if phone: check(f'a touch screen gets Cancel, not an Esc key ({scheme})', q.locator('.h-palette-cancel').is_visible() and not q.locator('.h-palette-input .h-keys').is_visible())
            bad, _ = aligned(q)
            check(f'colored shapes sit under the letters ({name} {scheme})', bad == 0, f'{bad} pixels differ')
            # A long query scrolls the box: the shapes scroll with it
            q.keyboard.type(' "cedar roof" -draft file:cabin path:"Projects/Big ones" #build/porch', delay=1)
            q.wait_for_timeout(200)
            scrolled = q.evaluate(f"document.querySelector('{INPUT}').scrollLeft")
            bad, _ = aligned(q)
            check(f'shapes follow a scrolled box ({name} {scheme})', scrolled > 0 and bad == 0, f'scrollLeft {scrolled}, {bad} pixels differ')
            check(f'the text fades where it runs past the start ({name} {scheme})', q.evaluate("document.querySelector('.h-qmarks-host').dataset.overflow") == 'start')
            if SHOTS: q.locator('dialog.h-palette').screenshot(path=f'{SHOTS}/search-filters-{name}-{scheme}-scrolled.png')
            q.keyboard.press('Home')
            q.wait_for_timeout(200)
            bad, _ = aligned(q)
            check(f'and back to the start ({name} {scheme})', bad == 0, f'{bad} pixels differ')
            if SHOTS: q.locator('dialog.h-palette').screenshot(path=f'{SHOTS}/search-filters-{name}-{scheme}.png')
            q.close()

    check('no page errors', not errors, errors)
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
