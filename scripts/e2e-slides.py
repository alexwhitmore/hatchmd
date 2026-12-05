"""Slides: present a note full screen in the app, and step through it on a published site.

Usage: python3 scripts/e2e-slides.py <url> [screenshot-dir]
Set DARK=1 for dark mode screenshots.
"""
import functools, http.server, io, json, os, sys, tempfile, threading, time, zipfile
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
DARK = bool(os.environ.get('DARK'))
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:400]}]'))
    if not ok: failures.append(name)
def wait_true(page, js, seconds=10):
    end = time.time() + seconds
    while time.time() < end:
        if page.evaluate(js): return True
        page.wait_for_timeout(150)
    return False

DECK = """---
slides: true
---
# Cabin build

Plans for the summer

---

## Budget

| Item | Cost |
| --- | ---: |
| Land | 60 |
| Timber | 24 |

Note: The land price is the one from March. See [the listing](https://example.com/land).

---

## Site plan

![[site-sketch.png]]

---

## Steps

- Pour the footings
- Frame the walls
- Put the roof on
  - Metal, not shingles
- Fit the windows and doors
- Run the wiring
- Insulate every wall
- Hang the drywall
- Paint inside and out
- Move in

```js
const done = steps.every((s) => s.finished)
```

---

## Questions

Read more on [the project page](https://example.com/cabin).
"""

def shot(page, name):
    if SHOTS: page.screenshot(path=f'{SHOTS}/{name}{"-dark" if DARK else ""}.png')

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}, device_scale_factor=2 if SHOTS else 1, accept_downloads=True, color_scheme='dark' if DARK else 'light')
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate(f"__hatch.state.vault.write('Talks/Cabin talk.md', {json.dumps(DECK)}).then(() => __hatch.open('Talks/Cabin talk.md'))")
    p.wait_for_function("document.querySelector('.h-editor')?.innerText.includes('Plans for the summer')")

    # -- Presenting in the app ----------------------------------------------------------
    check('a deck has a Present button in the top bar', p.locator('.h-topbar').get_by_role('button', name='Present').count() == 1)
    p.locator('.h-topbar').get_by_role('button', name='Present').click()
    dlg = p.locator('dialog.h-present')
    dlg.wait_for()
    slide = dlg.locator('section.hs-slide')
    check('it opens on the first slide', slide.get_attribute('aria-label') == '1 of 5: Cabin build', slide.get_attribute('aria-label'))
    check('the title slide sits in the middle', 'hs-title' in slide.get_attribute('class'))
    check('focus is in the presenter', p.evaluate("document.activeElement.closest('dialog.h-present') !== null"))
    width = p.evaluate("[document.querySelector('dialog.h-present').getBoundingClientRect().width, document.documentElement.clientWidth]")
    check('the presenter fills the window from edge to edge', abs(width[0] - width[1]) < 1, width)
    shot(p, 'slides-present-title')

    p.keyboard.press('ArrowRight')
    check('the right arrow steps forward', slide.get_attribute('aria-label') == '2 of 5: Budget', slide.get_attribute('aria-label'))
    check('speaker notes are not on the slide', 'March' not in slide.inner_text())
    check('the table is drawn', slide.locator('table td').count() == 4)
    p.keyboard.press('n')
    notes = dlg.locator('.h-present-notes')
    check('N shows the speaker notes', notes.count() == 1 and 'The land price is the one from March.' in notes.inner_text(), notes.count() and notes.inner_text())
    check('the notes button says it is on', dlg.get_by_role('button', name='Speaker notes').get_attribute('aria-pressed') == 'true')
    shot(p, 'slides-present-notes')
    # A link in the notes opens a new window, and the app stays where it is
    before = p.url
    with ctx.expect_page() as popup:
        notes.locator('a').click()
    popup.value.close()
    check('a link in the notes leaves the app alone', p.url == before and dlg.count() == 1, p.url)
    p.keyboard.press('n')

    p.keyboard.press(' ')
    check('space steps forward', slide.get_attribute('aria-label') == '3 of 5: Site plan')
    check('the picture from the vault shows', wait_true(p, "(() => { const i = document.querySelector('dialog.h-present .hs-slide img'); return !!i && i.complete && i.naturalWidth > 0 && i.src.startsWith('data:') })()"))
    shot(p, 'slides-present-image')

    p.keyboard.press('ArrowRight')
    check('a slide with a lot on it fits by shrinking its text', wait_true(p, "(() => { const b = document.querySelector('dialog.h-present .hs-body'); return b.scrollHeight <= b.clientHeight + 1 && Number(b.style.getPropertyValue('--hs-fit')) < 1 })()"), p.evaluate("document.querySelector('dialog.h-present .hs-body').style.cssText"))
    shot(p, 'slides-present-fit')

    p.keyboard.press('End')
    check('End goes to the last slide', slide.get_attribute('aria-label') == '5 of 5: Questions')
    check('Next is off on the last slide', dlg.get_by_role('button', name='Next slide').is_disabled())
    p.keyboard.press('ArrowRight')
    check('it stays on the last slide', slide.get_attribute('aria-label') == '5 of 5: Questions')
    check('links to the web stay links', slide.locator('a[href="https://example.com/cabin"]').count() == 1)
    p.keyboard.press('Home')
    check('Home goes to the first slide', slide.get_attribute('aria-label') == '1 of 5: Cabin build')
    # Next turns off under focus on the last slide: keys still work after that
    p.keyboard.press('End'); p.keyboard.press('ArrowLeft')
    dlg.get_by_role('button', name='Next slide').click()
    check('Next reaches the last slide', slide.get_attribute('aria-label') == '5 of 5: Questions')
    p.keyboard.press('ArrowLeft')
    check('keys still work once the focused button turns off', slide.get_attribute('aria-label') == '4 of 5: Steps')
    p.keyboard.press('Home')
    box = slide.bounding_box()
    p.mouse.click(box['x'] + box['width'] * 0.8, box['y'] + box['height'] / 2)
    check('pressing the slide steps forward', slide.get_attribute('aria-label') == '2 of 5: Budget')
    p.mouse.click(box['x'] + box['width'] * 0.1, box['y'] + box['height'] / 2)
    check('pressing its left third steps back', slide.get_attribute('aria-label') == '1 of 5: Cabin build')
    dlg.get_by_role('button', name='Next slide').click()
    check('the Next button steps forward', slide.get_attribute('aria-label') == '2 of 5: Budget')
    p.keyboard.press('ArrowLeft')
    check('the left arrow steps back', slide.get_attribute('aria-label') == '1 of 5: Cabin build')

    p.keyboard.press('Escape')
    check('Esc ends it', dlg.count() == 0 and p.evaluate("__hatch.state.presenting") is None)
    check('focus goes back to the Present button', wait_true(p, "document.activeElement?.getAttribute('aria-label') === 'Present'"), p.evaluate("document.activeElement?.outerHTML.slice(0, 120)"))
    check('the note is untouched', p.evaluate("__hatch.state.vault.fs.readText('Talks/Cabin talk.md')") == DECK)

    # Every slide at once: the slide number opens the overview, and so does G
    p.locator('.h-topbar').get_by_role('button', name='Present').click()
    dlg.wait_for()
    counter = dlg.locator('.h-present-count')
    check('the slide number is a button for the overview', counter.get_attribute('aria-expanded') == 'false')
    counter.click()
    grid = dlg.locator('.h-present-overview')
    check('the overview shows every slide', grid.locator('.h-slide-thumb').count() == 5)
    check('focus starts on the slide being shown', p.evaluate("document.activeElement.getAttribute('aria-label')") == '1 of 5: Cabin build')
    shot(p, 'slides-overview')
    p.keyboard.press('ArrowRight'); p.keyboard.press('ArrowRight')
    check('arrows move between thumbnails', p.evaluate("document.activeElement.getAttribute('aria-label')") == '3 of 5: Site plan')
    check('and do not step the slides behind', slide.get_attribute('aria-label') == '1 of 5: Cabin build')
    p.keyboard.press('Enter')
    check('Enter goes to that slide and closes the overview', grid.count() == 0 and slide.get_attribute('aria-label') == '3 of 5: Site plan')
    p.keyboard.press('g')
    check('G opens it too', grid.count() == 1)
    p.keyboard.press('Escape')
    check('Esc closes the overview and keeps presenting', grid.count() == 0 and dlg.count() == 1)
    p.keyboard.press('Escape')
    check('a second Esc ends it', dlg.count() == 0)

    # The Slides panel beside the note
    p.evaluate("__hatch.togglePanel('slides:slides')")
    panel = p.locator('.h-slides-panel')
    panel.wait_for()
    check('the Slides panel shows every slide', wait_true(p, "document.querySelectorAll('.h-slides-panel .h-slide-thumb').length === 5"))
    check('the slide with the caret is marked', panel.locator('.h-slide-thumb[aria-current="true"]').get_attribute('aria-label') == '1 of 5: Cabin build')
    panel.locator('.h-slide-thumb').nth(3).click()
    check('a press goes to that slide in the note', wait_true(p, "document.querySelector('.h-slides-panel .h-slide-thumb[aria-current=true]')?.getAttribute('aria-label') === '4 of 5: Steps'"))
    check('the speaker notes are not in the thumbnails', 'March' not in panel.inner_text())
    shot(p, 'slides-panel')
    panel.get_by_role('button', name='Present').click()
    dlg.wait_for()
    check('Present in the panel starts on that slide', slide.get_attribute('aria-label') == '4 of 5: Steps')
    p.keyboard.press('Escape')
    p.evaluate("__hatch.state.vault.fs.readText('Talks/Cabin talk.md')")
    p.evaluate("__hatch.togglePanel('slides:slides')")

    # A slide that holds too much says so, and Split makes two of it
    long = '---\nslides: true\n---\n# Long\n\n---\n\n## Everything\n\n' + '\n'.join(f'- Point number {i} with a few more words to make it wrap' for i in range(1, 31)) + '\n'
    p.evaluate(f"__hatch.state.vault.write('Talks/Long.md', {json.dumps(long)}).then(() => __hatch.open('Talks/Long.md'))")
    p.wait_for_function("document.querySelector('.h-editor')?.innerText.includes('Point number 30')")
    p.evaluate("__hatch.togglePanel('slides:slides')")
    check('a slide with too much on it says so', wait_true(p, "document.querySelectorAll('.h-slide-overfull').length === 1"))
    shot(p, 'slides-panel-overfull')
    p.get_by_role('button', name='Split slide 2 in two').click()
    check('Split makes two slides of it', wait_true(p, "document.querySelectorAll('.h-slides-panel .h-slide-thumb').length === 3"))
    md = p.evaluate("__hatch.editor.getMarkdown()")
    check('the split is a --- line between list items', md.count('\n---\n') == 3 and '- Point number 1 ' in md and '- Point number 30 ' in md, md[-400:])
    # Thirty points are still too many for two slides: splitting again ends with every slide fitting
    for _ in range(4):
        if not wait_true(p, "document.querySelectorAll('.h-slide-overfull').length > 0", 2): break
        p.locator('.h-slide-overfull button').first.click(); p.wait_for_timeout(700)
    check('splitting until it fits leaves no warning', wait_true(p, "document.querySelectorAll('.h-slide-overfull').length === 0"))
    p.evaluate("__hatch.togglePanel('slides:slides')")
    p.evaluate("__hatch.open('Talks/Cabin talk.md')")
    p.wait_for_function("document.querySelector('.h-editor')?.innerText.includes('Plans for the summer')")

    # Export: PowerPoint, and a PDF with one slide on each page
    with p.expect_download() as dl:
        p.evaluate("__hatch.openPalette('>Export slides as PowerPoint')"); p.wait_for_timeout(200); p.keyboard.press('Enter')
    data = open(dl.value.path(), 'rb').read()
    names = zipfile.ZipFile(io.BytesIO(data)).namelist()
    check('the PowerPoint file is named after the note', dl.value.suggested_filename == 'Cabin talk.pptx', dl.value.suggested_filename)
    check('it has a slide for each slide', len([n for n in names if n.startswith('ppt/slides/slide') and n.endswith('.xml')]) == 5)
    check('the picture goes in', any(n.startswith('ppt/media/') for n in names))
    notes1 = [zipfile.ZipFile(io.BytesIO(data)).read(n).decode() for n in names if n.startswith('ppt/notesSlides/') and n.endswith('.xml')]
    check('speaker notes go in its notes', any('The land price is the one from March.' in n for n in notes1))
    p.evaluate("__hatch.platform.savePdf = async (name, html) => { window.__deckPdf = html; window.__deckPdfName = name; return true }")
    p.evaluate("__hatch.openPalette('>Export slides as PDF')"); p.wait_for_timeout(200); p.keyboard.press('Enter')
    check('the PDF is made', wait_true(p, "!!window.__deckPdf"))
    pdf = {'html': p.evaluate("window.__deckPdf"), 'name': p.evaluate("window.__deckPdfName")}
    check('the PDF is named after the note', pdf['name'] == 'Cabin talk.pdf', pdf['name'])
    check('the PDF has every slide, on pages of its own', pdf['html'].count('class="hs-slide ') == 5 and 'size: 13.333in 7.5in' in pdf['html'])
    check('the PDF leaves the speaker notes out', 'March' not in pdf['html'])
    check('the PDF slides are fitted', 'style="--hs-fit: ' in pdf['html'])
    p.evaluate("delete __hatch.platform.savePdf")

    # Any note can be presented from the palette, even one without slides: true
    p.evaluate("__hatch.state.vault.write('Talks/Plain.md', '# Plain\\n\\nOne\\n\\n---\\n\\nTwo').then(() => __hatch.open('Talks/Plain.md'))")
    p.wait_for_function("document.querySelector('.h-editor')?.innerText.includes('Two')")
    check('a note that is not a deck has no Present button', p.locator('.h-topbar').get_by_role('button', name='Present').count() == 0)
    p.locator('.h-panel-toggle').click()
    check('a note that is not a deck has no Slides tab', p.locator('.h-rightpanel-tab[aria-label="Slides"]').count() == 0, p.locator('.h-rightpanel-tab').count())
    p.locator('.h-panel-toggle').click()
    p.evaluate("__hatch.openPalette('>Present as slides')"); p.wait_for_timeout(200); p.keyboard.press('Enter')
    dlg.wait_for()
    check('the palette presents any note', slide.get_attribute('aria-label') == '1 of 2: Plain')
    dlg.get_by_role('button', name='End presentation').click()
    check('the close button ends it', dlg.count() == 0)
    # Turning a note into slides from the note menu sets the property and shows its slides
    p.get_by_role('button', name='Note actions').click()
    p.get_by_role('menuitem', name='Turn into slides').click()
    check('Turn into slides makes it a deck', wait_true(p, "__hatch.state.vault.get('Talks/Plain.md')?.frontmatter.slides === true"))
    check('and opens the Slides panel', wait_true(p, "document.querySelectorAll('.h-slides-panel .h-slide-thumb').length === 2"))
    check('a deck has its Present button now', p.locator('.h-topbar').get_by_role('button', name='Present').count() == 1)
    p.get_by_role('button', name='Note actions').click()
    check('a deck no longer offers to turn into slides', p.get_by_role('menuitem', name='Turn into slides').count() == 0)
    p.keyboard.press('Escape')
    p.evaluate("__hatch.togglePanel('slides:slides')")

    # A note with nothing to show says so, and opens nothing
    p.evaluate("__hatch.state.vault.write('Talks/Empty.md', '---\\nslides: true\\n---\\n').then(() => __hatch.open('Talks/Empty.md'))")
    p.wait_for_timeout(500)
    p.evaluate("__hatch.openPalette('>Present as slides')"); p.wait_for_timeout(200); p.keyboard.press('Enter')
    check('an empty note says it has nothing to show', wait_true(p, "[...document.querySelectorAll('.h-toast')].some(t => t.innerText.includes('nothing to show'))"))
    check('and nothing opens', dlg.count() == 0 and p.evaluate("__hatch.state.presenting") is None)

    # Phone width
    phone = b.new_context(viewport={'width': 375, 'height': 740}, device_scale_factor=3 if SHOTS else 1, has_touch=True, is_mobile=True, color_scheme='dark' if DARK else 'light').new_page()
    phone.on('pageerror', lambda e: errors.append(str(e)))
    phone.goto(URL); phone.wait_for_selector('.h-editor h1')
    phone.evaluate(f"__hatch.state.vault.write('Talks/Cabin talk.md', {json.dumps(DECK)}).then(() => __hatch.open('Talks/Cabin talk.md'))")
    phone.wait_for_function("document.querySelector('.h-editor')?.innerText.includes('Plans for the summer')")
    phone.evaluate("__hatch.openPalette('>Present as slides')"); phone.wait_for_timeout(200); phone.keyboard.press('Enter')
    phone.locator('dialog.h-present').wait_for()
    check('on a phone the slide fits the width', phone.evaluate("document.querySelector('.hs-slide').getBoundingClientRect().width <= innerWidth && document.documentElement.scrollWidth <= innerWidth"))
    check('on a phone the controls take a full press', phone.evaluate("[...document.querySelectorAll('.h-present-bar button')].every(b => b.getBoundingClientRect().height >= 44)"))
    shot(phone, 'slides-present-phone')
    phone.context.close()

    # -- On a published site ------------------------------------------------------------
    p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')
    p.locator('.h-publish').get_by_label('Title', exact=True).fill('Talks')
    p.locator('.h-publish-folders label', has_text='Talks').locator('input').check()
    with p.expect_download() as dl:
        p.get_by_role('button', name='Download as .zip').click()
    z = zipfile.ZipFile(io.BytesIO(open(dl.value.path(), 'rb').read()))
    page_html = z.read('cabin-talk/index.html').decode()
    check('the deck page has every slide', page_html.count('class="hs-slide ') == 5)
    check('speaker notes are not published', 'March' not in page_html and 'listing' not in page_html and 'March' not in z.read('search.json').decode())
    root = tempfile.mkdtemp()
    z.extractall(root)
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=root))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    site = f'http://127.0.0.1:{srv.server_address[1]}/cabin-talk/'

    v = b.new_context(viewport={'width': 1280, 'height': 860}, device_scale_factor=2 if SHOTS else 1, color_scheme='dark' if DARK else 'light').new_page()
    v.on('pageerror', lambda e: errors.append(str(e)))
    v.goto(site); v.wait_for_selector('.hs-live')
    shown = "[...document.querySelectorAll('.hs-slide')].filter(s => s.offsetParent).map(s => s.id)"
    check('the site shows one slide at a time', v.evaluate(shown) == ['slide-1'], v.evaluate(shown))
    shot(v, 'slides-site')
    v.keyboard.press('ArrowRight')
    check('arrow keys step on the site, and the address keeps the slide', v.evaluate(shown) == ['slide-2'] and v.evaluate('location.hash') == '#slide-2')
    v.get_by_role('button', name='Next slide').click()
    check('the Next button steps on the site', v.evaluate(shown) == ['slide-3'])
    check('the counter follows', v.inner_text('.hs-count').replace(' ', '') == '3/5', v.inner_text('.hs-count'))
    v.goto(site + '#slide-4'); v.wait_for_selector('.hs-live')
    check('a link to a slide opens on it', v.evaluate(shown) == ['slide-4'])
    check('a long slide fits on the site too', v.evaluate("(() => { const b = document.querySelector('#slide-4 .hs-body'); return b.scrollHeight <= b.clientHeight + 1 })()"))
    v.keyboard.press('End')
    check('End goes to the last slide on the site', v.evaluate(shown) == ['slide-5'] and v.get_by_role('button', name='Next slide').is_disabled())

    # Without scripts, every slide shows, one under the other
    ns = b.new_context(java_script_enabled=False, viewport={'width': 1280, 'height': 860}).new_page()
    ns.goto(site)
    check('without scripts every slide shows', ns.locator('.hs-slide:visible').count() == 5)
    ns.context.close()

    ph = b.new_context(viewport={'width': 375, 'height': 740}, device_scale_factor=3 if SHOTS else 1, has_touch=True, is_mobile=True, color_scheme='dark' if DARK else 'light').new_page()
    ph.goto(site); ph.wait_for_selector('.hs-live')
    check('the site deck fits a phone', ph.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    shot(ph, 'slides-site-phone')
    ph.context.close()
    srv.shutdown()

    check('no page errors', not errors, errors)
    b.close()

if failures:
    print(f'{len(failures)} failed'); sys.exit(1)
print('all passed')
