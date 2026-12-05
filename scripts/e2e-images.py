"""Image sizing, full-size view and the attachments panel.

Usage: python3 scripts/e2e-images.py <url> [screenshot-dir]
"""
import json, re, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch
from fit_detect import FIT

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1360, 'height': 860}, device_scale_factor=2)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.open('Projects/Cabin.md')"); p.wait_for_selector('.h-image.ready img')
    img = p.locator('.h-image').first
    img.hover(); p.wait_for_timeout(150)
    box = p.locator('.h-image-handle').first.bounding_box()
    before = img.bounding_box()['width']
    p.mouse.move(box['x'] + 7, box['y'] + 7); p.mouse.down(); p.mouse.move(box['x'] - 150, box['y'] + 7, steps=8); p.mouse.up()
    p.wait_for_timeout(900)
    md = p.evaluate("__hatch.state.vault.read('Projects/Cabin.md')")
    after = p.locator('.h-image').first.bounding_box()['width']
    check('dragging the corner resizes the image', after < before - 100, f'{before} -> {after}')
    check('width is saved Obsidian-style', '|' in md.split('site-sketch.png')[1].split(']]')[0] or 'site-sketch.png|' in md, md[:400])
    # keyboard: select the image and make it wider
    p.locator('.h-image').first.click(); p.keyboard.press('Shift+ArrowRight'); p.wait_for_timeout(700)
    md2 = p.evaluate("__hatch.state.vault.read('Projects/Cabin.md')")
    check('Shift+Right makes a selected image wider', md2 != md, md2[:300])
    # Wider than the picture itself, all the way to the column's edge: the width is kept (it used to be dropped, so a reload showed it small)
    cabin = md2.replace(md2[md2.index('![[site-sketch.png'):md2.index(']]', md2.index('![[site-sketch.png')) + 2], '![[site-sketch.png]]')
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(300)
    p.evaluate(f"__hatch.state.vault.write('Projects/Cabin.md', {json.dumps(cabin)})"); p.wait_for_timeout(300)
    p.evaluate("__hatch.open('Projects/Cabin.md')"); p.wait_for_selector('.h-image.ready img')
    img = p.locator('.h-image').first
    natural = img.bounding_box()['width']
    img.hover(); p.wait_for_timeout(150)
    box = p.locator('.h-image-handle').first.bounding_box()
    p.mouse.move(box['x'] + 7, box['y'] + 7); p.mouse.down(); p.mouse.move(box['x'] + 900, box['y'] + 7, steps=8); p.mouse.up()
    p.wait_for_timeout(900)
    md3 = p.evaluate("__hatch.state.vault.read('Projects/Cabin.md')")
    m = re.search(r'site-sketch\.png\|(\d+)\]\]', md3)
    check('a small picture dragged to the edge keeps its new width', bool(m) and int(m.group(1)) > natural + 100, [natural, md3[:300]])
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(300)
    p.evaluate("__hatch.open('Projects/Cabin.md')"); p.wait_for_selector('.h-image.ready img'); p.wait_for_timeout(300)
    check('and opens at that width again', abs(p.locator('.h-image').first.bounding_box()['width'] - (int(m.group(1)) if m else 0)) <= 2, p.locator('.h-image').first.bounding_box())
    # Its hints are short and whole: one for the picture, one for the corner (Alex saw the old one cut off)
    tips = [f for f in p.evaluate(FIT, {'width': 1360, 'height': 860}) if f['kind'] == 'long-tip']
    check('no tooltip on the note is too long for one line', not tips, tips)
    p.locator('.h-image-handle').first.hover(); p.wait_for_selector('.h-tooltip:not([hidden])')
    shown = p.evaluate("(() => { const s = document.querySelector('.h-tooltip > span'); return [document.querySelector('.h-tooltip').textContent, s.scrollWidth <= s.clientWidth] })()")
    check('the corner says it resizes, in full', shown[0].startswith('Drag to resize') and shown[1], shown)
    p.mouse.move(5, 5); p.wait_for_timeout(300)
    # Alignment, from the picture's own toolbar
    # Never write a note while it's open in the editor: go elsewhere first
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(300)
    p.evaluate(f"__hatch.state.vault.write('Projects/Cabin.md', {json.dumps(cabin.replace('![[site-sketch.png]]', '![[site-sketch.png|300]]'))})"); p.wait_for_timeout(600)
    p.evaluate("__hatch.open('Projects/Cabin.md')"); p.wait_for_selector('.h-image.ready img')
    img = p.locator('.h-image').first
    img.hover(); p.wait_for_timeout(150)
    check('the toolbar shows on hover, with left pressed', p.get_by_role('button', name='Align left').first.get_attribute('aria-pressed') == 'true')
    if SHOTS: p.screenshot(path=f'{SHOTS}/18-image-align.png', clip={**img.bounding_box(), 'x': img.bounding_box()['x'] - 8, 'y': img.bounding_box()['y'] - 8, 'width': img.bounding_box()['width'] + 16, 'height': img.bounding_box()['height'] + 16})
    p.get_by_role('button', name='Align center').first.click(); p.wait_for_timeout(700)
    md4 = p.evaluate("__hatch.state.vault.read('Projects/Cabin.md')")
    check('center is saved before the width', 'site-sketch.png|center|300]]' in md4, md4[:300])
    col = p.locator('.h-editor p:has(> .h-image)').first.bounding_box()
    r = p.locator('.h-image').first.bounding_box()
    left_gap = r['x'] - col['x']; right_gap = col['x'] + col['width'] - r['x'] - r['width']
    check('a centered picture sits in the middle', left_gap > 50 and abs(left_gap - right_gap) < 60, [left_gap, right_gap])
    p.locator('.h-image').first.hover(); p.get_by_role('button', name='Align right').first.focus(); p.keyboard.press('Enter'); p.wait_for_timeout(700)
    md5 = p.evaluate("__hatch.state.vault.read('Projects/Cabin.md')")
    check('right works from the keyboard, and focus stays on the toolbar', 'site-sketch.png|right|300]]' in md5 and p.evaluate("document.activeElement?.dataset.alignTo") == 'right', [md5[:300], p.evaluate("document.activeElement?.outerHTML?.slice(0, 120)")])
    p.get_by_role('button', name='Align left').first.click(); p.wait_for_timeout(700)
    check('left is the default and isn\'t written', 'site-sketch.png|300]]' in p.evaluate("__hatch.state.vault.read('Projects/Cabin.md')"))
    # The report's case: a picture that already has a width, dragged to the edge
    img = p.locator('.h-image').first
    img.hover(); p.wait_for_timeout(150)
    box = p.locator('.h-image-handle').first.bounding_box()
    p.mouse.move(box['x'] + 7, box['y'] + 7); p.mouse.down(); p.mouse.move(box['x'] + 900, box['y'] + 7, steps=8); p.mouse.up()
    p.wait_for_timeout(900)
    m = re.search(r'site-sketch\.png\|(\d+)\]\]', p.evaluate("__hatch.state.vault.read('Projects/Cabin.md')"))
    check('a picture with a width, dragged to the edge, keeps the new width', bool(m) and int(m.group(1)) > natural + 100, m and m.group(0))
    # A tiny picture (Alex's report): its toolbar and grip never cover each other or the picture
    for spec, side in (('|90', 'end'), ('|right|90', 'start')):
        p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(300)
        p.evaluate(f"__hatch.state.vault.write('Projects/Cabin.md', {json.dumps(cabin.replace('![[site-sketch.png]]', '![[site-sketch.png' + spec + ']]'))})"); p.wait_for_timeout(500)
        p.evaluate("__hatch.open('Projects/Cabin.md')"); p.wait_for_selector('.h-image.ready img'); p.wait_for_timeout(200)
        img = p.locator('.h-image').first
        img.hover(); p.wait_for_timeout(250)
        r = img.bounding_box(); t = p.locator('.h-image-tools').first.bounding_box(); g = p.locator('.h-image-handle').first.bounding_box()
        apart = lambda a, c: a['x'] + a['width'] <= c['x'] or c['x'] + c['width'] <= a['x'] or a['y'] + a['height'] <= c['y'] or c['y'] + c['height'] <= a['y']
        check(f'a tiny picture ({spec}) has its toolbar beside it, on the {side} side', apart(t, r) and apart(t, g) and (t['x'] >= r['x'] + r['width'] if side == 'end' else t['x'] + t['width'] <= r['x']), [r, t, g])
        if SHOTS and side == 'end': p.screenshot(path=f'{SHOTS}/18-image-tiny.png', clip={'x': r['x'] - 16, 'y': r['y'] - 16, 'width': r['width'] + t['width'] + 40, 'height': r['height'] + 32})
        p.get_by_role('button', name='Align center').first.hover(); p.wait_for_timeout(200)
        check(f'the pointer reaches the toolbar ({spec}) without it hiding', p.evaluate("getComputedStyle(document.querySelector('.h-image-tools')).opacity") == '1')
        p.mouse.move(5, 5); p.wait_for_timeout(200)
    # It can't be dragged smaller than 64 pixels
    img = p.locator('.h-image').first
    img.hover(); p.wait_for_timeout(150)
    box = p.locator('.h-image-handle').first.bounding_box()
    p.mouse.move(box['x'] + 7, box['y'] + 7); p.mouse.down(); p.mouse.move(box['x'] - 600, box['y'] + 7, steps=8); p.mouse.up()
    p.wait_for_timeout(700)
    m = re.search(r'site-sketch\.png\|right\|(\d+)\]\]', p.evaluate("__hatch.state.vault.read('Projects/Cabin.md')"))
    check('a picture stops at 64 pixels wide', bool(m) and int(m.group(1)) == 64, m and m.group(0))
    p.mouse.move(5, 5)
    p.locator('.h-image').first.dblclick(); p.wait_for_selector('.h-lightbox[open]')
    check('double-click opens it full size', p.locator('.h-lightbox[open] img').is_visible())
    check('close button has focus', p.evaluate("document.activeElement.classList.contains('h-lightbox-close')"))
    if SHOTS: p.wait_for_timeout(300); p.screenshot(path=f'{SHOTS}/18-lightbox.png')
    check('one picture shows no arrows or count', p.locator('.h-lightbox-step:visible, .h-lightbox-count:visible').count() == 0)
    p.keyboard.press('Escape'); p.wait_for_timeout(500)
    check('Escape closes it', p.locator('.h-lightbox[open]').count() == 0)
    # With more pictures in the note, it steps through them and always fits the screen
    p.evaluate(f"__hatch.state.vault.write('Projects/Cabin.md', {json.dumps(cabin.replace('![[site-sketch.png]]', '![[site-sketch.png]]\n\n![[site-sketch.png]]\n\n![[site-sketch.png]]'))})"); p.wait_for_timeout(600)
    p.wait_for_function("document.querySelectorAll('.h-image.ready img').length === 3")
    p.locator('.h-image').nth(1).dblclick(); p.wait_for_selector('.h-lightbox[open]'); p.wait_for_timeout(400)
    count = lambda: p.inner_text('.h-lightbox-count')
    check('it says where you are', count() == '2 of 3', count())
    p.keyboard.press('ArrowRight'); p.wait_for_timeout(300)
    check('the arrow key steps to the next picture', count() == '3 of 3' and p.locator('.h-lightbox-next').is_disabled(), count())
    p.locator('.h-lightbox-prev').click(); p.wait_for_timeout(300)
    check('the previous button steps back and keeps it open', count() == '2 of 3' and p.locator('.h-lightbox[open]').count() == 1, count())
    fits = p.evaluate("(() => { const d = document.querySelector('.h-lightbox'), r = d.querySelector(':scope > img').getBoundingClientRect(); return r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && d.scrollHeight <= d.clientHeight && d.scrollWidth <= d.clientWidth })()")
    check('the picture fits the screen with nothing to scroll', fits)
    sides = p.evaluate("(() => { const a = document.querySelector('.h-lightbox-prev').getBoundingClientRect(), b = document.querySelector('.h-lightbox-next').getBoundingClientRect(); return a.left < 40 && b.right > innerWidth - 40 && Math.abs(a.top - b.top) < 1 })()")
    check('the arrows stay at the sides when one has focus', sides)
    if SHOTS: p.screenshot(path=f'{SHOTS}/18-lightbox-steps.png')
    p.mouse.click(10, 300); p.wait_for_timeout(500)
    check('a click outside the arrows closes it', p.locator('.h-lightbox[open]').count() == 0)
    p.evaluate(f"__hatch.state.vault.write('Projects/Cabin.md', {json.dumps(cabin)})"); p.wait_for_timeout(600)
    p.keyboard.press('Control+k'); p.keyboard.type('>attachments'); p.keyboard.press('Enter')
    p.wait_for_selector('.h-attach')
    check('attachments panel lists the image', 'site-sketch.png' in p.inner_text('.h-attach-list'))
    check('panel shows a thumbnail', p.locator('.h-attach-thumb img').count() == 1)
    # an unused attachment can be cleaned up
    p.evaluate("__hatch.state.vault.saveAttachment('Projects/Cabin.md', 'old.png', new Uint8Array([137,80,78,71]))"); p.wait_for_timeout(600)
    check('unused file is flagged', 'Not used' in p.inner_text('.h-attach-list'))
    if SHOTS: p.screenshot(path=f'{SHOTS}/19-attachments.png')
    p.get_by_role('button', name='Delete old.png').click(); p.wait_for_timeout(100)
    p.get_by_role('button', name='Confirm deleting old.png').click(); p.wait_for_timeout(500)
    check('deleting asks twice, then removes it', not p.evaluate("__hatch.state.vault.has('Projects/Cabin.assets/old.png')"))
    # Images never jump or blink: coming back to a note, reloading, and the picture a reload shows first
    p.keyboard.press('Escape')
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(600)
    back = p.evaluate("""() => new Promise((res) => {
      __hatch.open('Projects/Cabin.md')
      const t = () => { const w = document.querySelector('.h-editor .h-image'); if (!w) return requestAnimationFrame(t); res([w.className, getComputedStyle(w.querySelector('img')).opacity]) }
      requestAnimationFrame(t)
    })""")
    check('an image shown before is there in the first frame when you come back', 'ready' in back[0] and back[1] == '1', back)
    p.wait_for_timeout(1200)
    final = p.evaluate("(() => { const r = document.querySelector('.h-editor .h-image').getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)] })()")
    p.add_init_script("""(() => {
      window.__imgs = []
      const t0 = performance.now()
      const tick = () => {
        const cover = document.querySelector('.h-last-frame')
        const w = (cover || document).querySelector('.h-editor .h-image')
        if (w) {
          const r = w.getBoundingClientRect(), i = w.querySelector('img')
          __imgs.push([cover ? 'frame' : 'live', Math.round(r.width), Math.round(r.height), Math.round(r.top), (i.getAttribute('src') || '').slice(0, 5), getComputedStyle(i).opacity])
        }
        if (performance.now() - t0 < 2500) requestAnimationFrame(tick)
      }
      requestAnimationFrame(tick)
    })()""")
    p.reload(); p.wait_for_timeout(2500)
    seen = p.evaluate("window.__imgs")
    check('after a reload the image has its own size from its first frame', bool(seen) and all(abs(x[1] - final[0]) <= 1 and abs(x[2] - final[1]) <= 1 for x in seen), [final, seen[:4]])
    # Without ?e2e a reload first shows the last frame: the image is in it, and the live app puts it in the same place
    plain = URL.replace('/?e2e', '/') + 'Projects/Cabin'
    p.goto(plain); p.wait_for_selector('.h-app .h-editor .h-image.ready'); p.wait_for_timeout(1200)
    p.reload(); p.wait_for_timeout(2500)
    seen = p.evaluate("window.__imgs")
    shown = [x for i, x in enumerate(seen) if i == 0 or x != seen[i - 1]]
    check('a reload shows the image in the last frame, then live in the same place', len(shown) >= 2 and shown[0][0] == 'frame' and shown[0][4] == 'data:'
          and shown[-1][0] == 'live' and all(x[1:4] == shown[0][1:4] and x[5] == '1' for x in shown), shown)
    check('no page errors', not errors, errors)
    # First showing on a new device: the size comes from the file's header as it's read,
    # so the picture has its final box when its address is set, before it decodes
    fresh = b.new_page(viewport={'width': 1360, 'height': 860})
    fresh.add_init_script("""(() => {
      window.__firstSrc = null
      new MutationObserver((ms) => { for (const m of ms) if (m.target.tagName === 'IMG' && m.target.closest('.h-image') && !window.__firstSrc)
        window.__firstSrc = [m.target.getAttribute('width'), m.target.getAttribute('height')] }).observe(document, { subtree: true, attributes: true, attributeFilter: ['src'] })
    })()""")
    fresh.goto(URL); fresh.wait_for_selector('.h-editor h1')
    fresh.evaluate("__hatch.open('Projects/Cabin.md')"); fresh.wait_for_selector('.h-image.ready img')
    first = fresh.evaluate('window.__firstSrc')
    check('a picture never seen on this device gets its size from its header before it draws', first == ['480', '270'], first)
    # Pictures on one line sit side by side; words beside them keep it a paragraph; a phone stacks them
    fresh.evaluate("__hatch.open('Welcome.md')"); fresh.wait_for_timeout(300)
    fresh.evaluate(f"__hatch.state.vault.write('Projects/Cabin.md', {json.dumps(cabin.replace('![[site-sketch.png]]', '![[site-sketch.png|260]] ![[site-sketch.png|300]]'))})"); fresh.wait_for_timeout(500)
    fresh.evaluate("__hatch.open('Projects/Cabin.md')"); fresh.wait_for_selector('.h-image-row .h-image.ready img'); fresh.wait_for_timeout(300)
    a, c = [fresh.locator('.h-image-row > .h-image').nth(i).bounding_box() for i in (0, 1)]
    row = fresh.locator('p.h-image-row').bounding_box()
    check('two pictures on one line sit side by side, inside the column', abs(a['y'] - c['y']) < 1 and c['x'] >= a['x'] + a['width'] + 8 and c['x'] + c['width'] <= row['x'] + row['width'] + 1 and abs(a['width'] - 260) <= 2, [a, c, row])
    if SHOTS: fresh.screenshot(path=f'{SHOTS}/18-image-row.png', clip={'x': row['x'] - 8, 'y': row['y'] - 8, 'width': row['width'] + 16, 'height': max(a['height'], c['height']) + 16})
    fresh.set_viewport_size({'width': 390, 'height': 844}); fresh.wait_for_timeout(400)
    a, c = [fresh.locator('.h-image-row > .h-image').nth(i).bounding_box() for i in (0, 1)]
    check('on a phone they stack', c['y'] >= a['y'] + a['height'], [a, c])
    fresh.close()
    # Columns: a picture from the vault next to text, side by side; stacked on a phone
    cols = b.new_page(viewport={'width': 1360, 'height': 860})
    cols.goto(URL); cols.wait_for_selector('.h-editor h1')
    cols.evaluate(f"__hatch.state.vault.write('Projects/Columns.md', {json.dumps('# Columns' + chr(10)*2 + '```columns' + chr(10) + 'column: 2' + chr(10) + '![[site-sketch.png]]' + chr(10)*2 + 'column:' + chr(10) + 'The porch faces **south**.' + chr(10) + '```' + chr(10))})"); cols.wait_for_timeout(300)
    cols.evaluate("__hatch.open('Projects/Columns.md')"); cols.wait_for_selector('.hb-column img[src]'); cols.wait_for_timeout(300)
    l, r = [cols.locator('.hb-column').nth(i).bounding_box() for i in (0, 1)]
    check('columns sit side by side, the "column: 2" one twice as wide', abs(l['y'] - r['y']) < 1 and abs(l['width'] - 2 * r['width']) < 4, [l, r])
    check('in a note there is no line between columns, the gap is enough', cols.evaluate("getComputedStyle(document.querySelectorAll('.hb-column')[1]).borderLeftWidth") == '0px')
    check('a picture from the vault shows inside a column', cols.evaluate("document.querySelector('.hb-column img').naturalWidth") > 0)
    cols.set_viewport_size({'width': 390, 'height': 844}); cols.wait_for_timeout(300)
    l, r = [cols.locator('.hb-column').nth(i).bounding_box() for i in (0, 1)]
    check('on a phone columns stack', r['y'] >= l['y'] + l['height'], [l, r])
    # In the slash menu's preview the placeholder text gets a line between, so it reads as columns
    cols.set_viewport_size({'width': 1360, 'height': 860}); cols.wait_for_timeout(200)
    cols.locator('.h-editor h1').click(); cols.keyboard.press('End'); cols.keyboard.press('Enter'); cols.keyboard.type('/columns'); cols.wait_for_selector('.h-slash-sample-block .hb-columns'); cols.wait_for_timeout(200)
    bw = cols.evaluate("getComputedStyle(document.querySelectorAll('.h-slash-sample-block .hb-column')[1]).borderLeftWidth")
    check('the slash menu preview shows a line between columns', bw not in ('0px', ''), bw)
    cols.keyboard.press('Escape')
    cols.close()
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
