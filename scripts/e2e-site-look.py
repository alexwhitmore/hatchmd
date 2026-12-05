"""A blog's Look: pick a template, change the common settings and the style JSON, and the preview follows.

Usage: python3 scripts/e2e-site-look.py <url> [screenshot-dir]
"""
import json, sys, time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)
def site(p):
    return json.loads(p.evaluate("__hatch.state.vault.fs.readText('.hatch/site.json')"))
def wait_site(p, test, seconds=5):
    end = time.time() + seconds
    while time.time() < end:
        try:
            if test(site(p)): return True
        except Exception:
            pass
        p.wait_for_timeout(150)
    return False

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 900})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')
    pub = p.locator('.h-publish')
    pub.get_by_label('Title', exact=True).fill('Ada')
    pub.get_by_role('radio', name='Docs').click()
    check('docs sites have no Look section', pub.get_by_role('heading', name='Look', exact=True).count() == 0)
    pub.get_by_role('radio', name='Blog').click()
    p.locator('.h-publish-folders label', has_text='Journal').locator('input').check()
    look = pub.locator('section', has=p.get_by_role('heading', name='Look', exact=True))
    look.wait_for()
    check('a blog gets a Look section', look.is_visible())

    look.get_by_role('button', name='Quiet').click()
    check('picking a template saves it', wait_site(p, lambda s: s.get('template') == 'quiet'), site(p))
    check('the picked template is pressed', look.get_by_role('button', name='Quiet').get_attribute('aria-pressed') == 'true')
    tab = lambda name: look.get_by_role('radiogroup', name='Settings').get_by_role('radio', name=name, exact=True).click()
    front = p.frame_locator('.h-publish-look-frame[data-front]')
    front.locator('.brand').first.wait_for(timeout=15000)
    check('the live preview shows the home page', front.locator('.brand').first.inner_text() == 'Ada')

    tab('Blocks')
    block = lambda name: look.locator('section.h-publish-block', has=p.get_by_role('heading', name=name, exact=True))
    pressed = lambda name: [b.inner_text() for b in block(name).locator('button[aria-pressed="true"]').all()]
    check('blocks show the template’s versions', pressed('Header') == ['Name and tagline'] and pressed('On this page') == ['None'], (pressed('Header'), pressed('On this page')))
    block('On this page').get_by_role('button', name='Beside the text').click()
    check('picking a version saves it', wait_site(p, lambda s: s.get('style', {}).get('toc') == 'side'), site(p))
    check('the picked version is pressed', pressed('On this page') == ['Beside the text'])
    block('Post lists').get_by_role('button', name='Cards in two columns').click()
    check('post lists swap too', wait_site(p, lambda s: s.get('style', {}).get('posts') == 'grid'), site(p))
    front.locator('.posts.grid').first.wait_for(timeout=8000)
    check('the preview swaps the block', front.locator('.posts.grid').count() >= 1)
    # A component of the vault's own made with part: toc shows beside the built-in versions
    p.evaluate('''__hatch.state.vault.write('.hatch/components/dotted-toc.yaml', `title: Dotted contents
description: Headings as dots.
part: toc
keys:
  items:
    type: items
    doc: One per heading
    keys:
      title: text
      link: link
example: |
  items:
    - title: Setup
      link: "#setup"
template: |
  <p class="dots" aria-label="On this page">{{#each items}}<a href="{{link}}">{{title}}</a> {{/each}}</p>
`)''')
    own = block('On this page').get_by_role('button', name='Dotted contents')
    own.wait_for(timeout=8000)
    if SHOTS: block('On this page').screenshot(path=f'{SHOTS}/site-look-blocks.png')
    own.click()
    check('a component swaps in for a block', wait_site(p, lambda s: s.get('parts') == {'toc': 'dotted-toc'}), site(p))
    block('On this page').get_by_role('button', name='Above the text').click()
    check('a built-in version takes the component back out', wait_site(p, lambda s: 'parts' not in s and s.get('style', {}).get('toc') == 'inline'), site(p))
    block('On this page').get_by_role('button', name='Template’s').click()
    block('Post lists').get_by_role('button', name='Template’s').click()
    check('Template’s puts a block back', wait_site(p, lambda s: 'toc' not in s.get('style', {}) and 'posts' not in s.get('style', {})), site(p))
    tab('Header')
    look.get_by_label('Tagline').fill('Design Engineer')
    p.wait_for_function("() => document.querySelector('.h-publish-look-frame[data-front]') && true")
    front.locator('.brand-block .tagline').wait_for(timeout=8000)
    check('the preview follows a change', front.locator('.brand-block .tagline').inner_text() == 'Design Engineer')
    look.get_by_role('combobox', name='Words in the header').click()
    p.get_by_role('listbox', name='Words in the header').get_by_role('option').nth(1).click()
    check('a note goes in the header slot', wait_site(p, lambda s: bool(s.get('slots', {}).get('header'))), site(p))
    front.locator('.top-slot').wait_for(timeout=8000)
    check('the preview shows the header slot', front.locator('.top-slot').count() == 1)
    # A click on a part of the page shows its settings; links there open that page (GrapesJS-style select)
    selected = lambda: look.get_by_role('radiogroup', name='Settings').locator('[aria-checked="true"]').inner_text()
    def shows(name):
        look.get_by_role('radiogroup', name='Settings').get_by_role('radio', name=name, exact=True).and_(look.locator('[aria-checked="true"]')).wait_for(timeout=3000)
        return selected() == name
    tab('Text')
    # The frame is scaled to the panel, so clicks are sent to the element itself
    front.locator('.brand-block .tagline').dispatch_event('click')
    check('a click on the header shows Header settings', shows('Header'), selected())
    front.locator('footer.foot').dispatch_event('click')
    check('a click on the footer shows Details', shows('Details'), selected())
    front.locator('.posts').first.dispatch_event('click')
    check('a click on the post list shows Posts', shows('Posts'), selected())
    tab('Header')
    width = look.get_by_role('radiogroup', name='Preview width')
    width.get_by_role('radio', name='Phone').click()
    p.wait_for_function("() => document.querySelector('.h-publish-look-preview[data-width=phone] .h-publish-look-frame[data-front]')?.offsetWidth >= 390")
    check('Phone draws the page at a phone’s width', front.locator('body').evaluate('() => innerWidth') <= 390, front.locator('body').evaluate('() => innerWidth'))
    if SHOTS: p.wait_for_timeout(800); look.locator('.h-publish-look-view').screenshot(path=f'{SHOTS}/site-look-phone.png')
    width.get_by_role('radio', name='Desktop').click()
    post = front.locator('.posts a').first
    title = post.locator('.post-title').inner_text() if post.locator('.post-title').count() else post.inner_text()
    post.dispatch_event('click')
    look.locator('.h-publish-look-address', has_text='/').wait_for(timeout=8000)
    front.locator('h1', has_text=title.strip()).first.wait_for(timeout=8000)
    check('a link in the preview opens that page there', look.locator('.h-publish-look-address').inner_text().startswith('/'), look.locator('.h-publish-look-address').inner_text())
    look.get_by_role('button', name='Back to the home page').click()
    look.locator('.h-publish-look-address', has_text='Home').wait_for(timeout=8000)
    front.locator('.brand-block .tagline').wait_for(timeout=8000)
    check('Back returns to the home page', look.locator('.h-publish-look-address').inner_text() == 'Home')
    look.get_by_role('combobox', name='Words in the header').click()
    p.get_by_role('listbox', name='Words in the header').get_by_role('option', name='None').click()
    check('None takes the slot out', wait_site(p, lambda s: 'slots' not in s), site(p))
    links = look.get_by_role('switch', name='Page links')
    check('a hidden part shows as a switch that is off', links.get_attribute('aria-checked') == 'false')
    links.click()
    check('turning it on saves show', wait_site(p, lambda s: s.get('style', {}).get('nav') == 'show'), site(p))
    look.locator('.h-publish-field-row').filter(has=p.get_by_role('switch', name='Page links')).get_by_role('button', name='Template’s').click()
    check('Template’s puts one setting back', wait_site(p, lambda s: 'nav' not in s.get('style', {})), site(p))

    tab('Layout')
    check('the column shows the template’s width', '640px' in look.inner_text())
    space = look.get_by_role('slider', name='Spacing')
    space.focus(); p.keyboard.press('ArrowLeft')
    check('a slider saves its value', wait_site(p, lambda s: s.get('style') == {'tagline': 'Design Engineer', 'space': 1.95}), site(p))
    check('it says how many settings differ from the template', '1 setting changed' in look.inner_text(), look.inner_text()[:300])

    tab('Text')
    weight = look.get_by_role('slider', name='Heading weight')
    weight.focus(); p.keyboard.press('ArrowRight')
    check('heading weight steps by 50', wait_site(p, lambda s: s.get('style', {}).get('headingWeight') == 650), site(p))
    if SHOTS: look.screenshot(path=f'{SHOTS}/site-look.png')

    tab('Posts')
    check('Posts reads as Lists, then Each post', [h.inner_text() for h in look.locator('.h-publish-look-part').all()] == ['Lists', 'Each post'])
    look.get_by_role('switch', name='Reading time').click()
    check('a post switch saves', wait_site(p, lambda s: s.get('style', {}).get('readingTime') == 'show'), site(p))
    look.get_by_role('combobox', name='Under each post').click()
    p.get_by_role('listbox', name='Under each post').get_by_role('option').nth(1).click()
    check('a note goes under each post', wait_site(p, lambda s: bool(s.get('slots', {}).get('post'))), site(p))

    tab('Details')
    look.get_by_role('button', name='Add a link').click()
    look.get_by_label('Link 1 text').fill('GitHub')
    look.get_by_label('Link 1 address').fill('https://example.com/')
    check('a footer link saves', wait_site(p, lambda s: s.get('footer', {}).get('links') == [{'label': 'GitHub', 'url': 'https://example.com/'}]), site(p))
    look.get_by_role('switch', name='Made with Hatch').click()
    check('the credit line can be turned off', wait_site(p, lambda s: s.get('footer', {}).get('credit') is False), site(p))
    look.get_by_role('button', name='Take out link 1 (GitHub)').click()
    look.get_by_role('switch', name='Made with Hatch').click()
    check('taking it all back leaves no footer setting', wait_site(p, lambda s: 'footer' not in s), site(p))
    fade = look.get_by_role('switch', name='Fade between pages')
    check('pages don’t fade by default', fade.get_attribute('aria-checked') == 'false')
    fade.click()
    check('the fade can be turned on', wait_site(p, lambda s: s.get('transitions') is True), site(p))
    fade.click()
    check('and off again', wait_site(p, lambda s: 'transitions' not in s), site(p))

    tab('Colors')
    look.get_by_label('Background').first.fill('#fafafa')
    check('a color sets both palettes', wait_site(p, lambda s: s.get('style', {}).get('colors', {}).get('light', {}).get('bg') == '#fafafa' and 'dark' in s['style']['colors']), site(p))
    look.get_by_label('Background', exact=True).first.fill('#abc')
    look.get_by_label('Background', exact=True).first.press('Tab')
    check('a short color saves when you leave the box', wait_site(p, lambda s: s.get('style', {}).get('colors', {}).get('light', {}).get('bg') == '#abc'), site(p))
    look.get_by_role('button', name='Use the theme’s colors').click()
    check('the theme’s colors come back', wait_site(p, lambda s: 'colors' not in s.get('style', {})), site(p))

    tab('JSON')
    box = look.get_by_label('style in .hatch/site.json')
    box.fill('{ "width": 2000 ')
    check('half-typed JSON says so', 'isn’t valid JSON yet' in look.inner_text() and box.get_attribute('aria-invalid') == 'true')
    box.fill('{ "tagline": "Design Engineer", "width": 2000 }')
    check('a value out of range is named, with its range', 'style.width is 2000; it takes 360 to 960.' in look.inner_text(), look.inner_text()[-300:])
    box.fill('{ "tagline": "Design Engineer", "width": 644, "type": { "h2": { "weight": 500 } } }')
    look.get_by_role('button', name='Quiet').focus()
    check('valid JSON is saved when you leave the box', wait_site(p, lambda s: s.get('style', {}).get('width') == 644 and 'space' not in s['style']), site(p))
    tab('Layout')
    check('the slider follows the JSON', '644px' in look.inner_text())

    look.get_by_role('button', name='Use the template’s').click()
    check('Use the template’s keeps only the tagline', wait_site(p, lambda s: s.get('style') == {'tagline': 'Design Engineer'}), site(p))

    # The preview is built with the same settings
    p.get_by_role('button', name='Preview').click()
    fr = p.frame_locator('.h-site-preview-frame')
    fr.locator('.brand-block').first.wait_for(timeout=15000)
    p.wait_for_timeout(600)
    if SHOTS: p.screenshot(path=f'{SHOTS}/site-look-preview.png')
    check('the preview shows the stacked name and tagline', fr.locator('.brand-block .tagline').inner_text() == 'Design Engineer')
    p.locator('.h-site-preview').get_by_role('button', name='Close preview').click()

    # A look saved as a template in the vault, then picked like a built-in
    look.get_by_role('slider', name='Column').focus(); p.keyboard.press('ArrowRight')
    wait_site(p, lambda s: 'width' in s.get('style', {}))
    look.get_by_role('button', name='Save this look as a template').click()
    look.get_by_label('Template name').fill('Mine')
    look.get_by_role('button', name='Save', exact=True).click()
    check('saving a look picks the new template', wait_site(p, lambda s: s.get('template') == 'mine' and s.get('style') == {'tagline': 'Design Engineer'}), site(p))
    saved = json.loads(p.evaluate("__hatch.state.vault.fs.readText('.hatch/site-templates/mine.json')"))
    check('the template file keeps the base and the change', saved.get('name') == 'Mine' and saved.get('base') == 'quiet' and 'width' in saved.get('style', {}), saved)
    check('the saved template shows as picked', look.get_by_role('button', name='Mine').get_attribute('aria-pressed') == 'true')

    look.get_by_role('button', name='Hatch').click()
    check('picking Hatch removes the template from site.json', wait_site(p, lambda s: 'template' not in s), site(p))
    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
