"""Careers: publish job posts, apply on the site, bring the application into the vault, move it on the board.

Needs the server on :8787 with HATCH_SITES_HOST=sites.localhost:8787, and an app build pointed at it.
Usage: python3 scripts/e2e-careers.py <url> [screenshot-dir]
"""
import json, os, re, sys, tempfile, time
from playwright.sync_api import sync_playwright
from hatch_browser import choose, launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
OUTBOX = os.environ.get('OUTBOX', '/tmp/claude-0/outbox.jsonl')
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

stamp = int(time.time())
email = f'jobs{stamp}@example.com'
slug = f'acme-{stamp}'
SITE = f'http://{slug}.sites.localhost:8787/'
FILES = {
    'Careers/index.md': '# Work at Acme\n\nWe make small, careful tools for people who write.\n',
    'Careers/Jobs/Product designer.md': '---\nteam: Design\nlocation: Remote\nemployment: Full-time\nsalary: $120k to $150k\nquestions:\n  - What is a product you admire, and why?\n---\n# Product designer\n\nYou will shape how people write every day.\n\n## What you will do\n\n- Design the editor\n- Run research\n',
    'Careers/Jobs/Platform engineer.md': '---\nteam: Engineering\nlocation: Bentonville, AR\nemployment: Full-time\n---\n# Platform engineer\n\nKeep sync fast and safe.\n',
    'Careers/Jobs/Support lead.md': '---\nteam: Support\nlocation: Remote\nemployment: Part-time\n---\n# Support lead\n\nHelp people get unstuck.\n',
}
pdf = tempfile.NamedTemporaryFile(suffix='.pdf', delete=False)
pdf.write(b'%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'); pdf.close()

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1360, 'height': 900}, device_scale_factor=2)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate(f"__hatch.signUp('Alex', '{email}', 'correct horse battery')"); p.wait_for_timeout(500)
    for path, text in FILES.items():
        p.evaluate(f"__hatch.state.vault.write({json.dumps(path)}, {json.dumps(text)})")
    p.wait_for_timeout(300)

    p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')
    p.locator('.h-publish').get_by_label('Title', exact=True).fill('Acme careers')
    p.get_by_role('radio', name='Careers').click()
    p.locator('.h-publish-folders label', has_text='Careers').locator('input').check()
    p.get_by_label('Address').fill(slug)
    p.get_by_role('button', name='Publish', exact=True).click()
    p.wait_for_selector('.h-publish-url', timeout=30000)
    check('the careers site is published', p.locator('.h-publish-url a').get_attribute('href') == SITE)

    # -- the public site
    v = b.new_context(viewport={'width': 1280, 'height': 900}, device_scale_factor=2).new_page()
    v.on('pageerror', lambda e: errors.append(str(e)))
    v.goto(SITE)
    try: v.wait_for_selector('.job-board', timeout=8000)
    except Exception:
        print('DEBUG', v.content()[:1500]); raise
    check('roles are grouped by team', v.locator('.job-team').count() == 3, v.locator('.job-team').count())
    v.select_option('#f-team', 'Design'); v.wait_for_timeout(100)
    check('filters narrow the list', v.locator('.jobs li:visible').count() == 1 and '1 open role' in v.inner_text('.job-count'))
    v.select_option('#f-team', '')
    if SHOTS: v.screenshot(path=f'{SHOTS}/50-careers.png', full_page=True)
    v.click('text=Product designer'); v.wait_for_selector('.apply form')
    check('the job page shows its details', '$120k to $150k' in v.inner_text('.chips'))
    v.get_by_label('Full name').fill('Sam Lee')
    v.get_by_label('Email').fill('sam@example.com')
    v.get_by_label('Links').fill('https://sam.example')
    v.set_input_files('#a-resume', pdf.name)
    v.get_by_label('What is a product you admire, and why?').fill('Hatch, because it keeps my files mine.')
    v.locator('.consent input').check()
    if SHOTS: v.locator('.apply').screenshot(path=f'{SHOTS}/51-apply.png')
    v.get_by_role('button', name='Send application').click(); v.wait_for_load_state()
    check('applying works', 'Application sent' in v.inner_text('body'), v.inner_text('body')[:200])

    # -- into the vault
    p.get_by_role('button', name='Check for applications').click()
    p.wait_for_selector('.h-publish-status:has-text("Brought in 1")', timeout=15000)
    note = 'Candidates/Product designer/Sam Lee.md'
    text = p.evaluate(f"__hatch.state.vault.read({json.dumps(note)}).catch(() => '')")
    check('the application becomes a candidate note', 'stage: Applied' in text and 'Hatch, because it keeps my files mine.' in text, text[:300])
    check('it has a scorecard to fill in', '## Scorecard\n\n- Skills:' in text, text)
    check('the resume is saved next to it', p.evaluate("__hatch.state.vault.has('Candidates/Product designer/Sam Lee.assets/Sam Lee resume.pdf')"))
    p.get_by_role('button', name='Check for applications').click(); p.wait_for_timeout(1500)
    check('and is gone from the server', 'No new applications' in p.inner_text('.h-publish'))

    # -- the resume opens inside the app
    p.keyboard.press('Escape'); p.wait_for_timeout(200)
    p.evaluate(f"__hatch.open({json.dumps(note)})")
    p.wait_for_selector('.h-wikilink:has-text("Resume")')
    p.click('.h-wikilink:has-text("Resume")', modifiers=['ControlOrMeta'])
    p.wait_for_selector('.h-file-bar', timeout=5000)
    check('clicking Resume opens the file', p.evaluate("__hatch.state.activePath") == 'Candidates/Product designer/Sam Lee.assets/Sam Lee resume.pdf', p.evaluate("__hatch.state.activePath"))
    check('a PDF shows in a viewer', p.locator('.h-file-frame').count() == 1)
    check('with a way to keep a copy', p.get_by_role('button', name='Download').count() == 1)
    if SHOTS: p.screenshot(path=f'{SHOTS}/52a-resume.png')
    p.go_back(); p.wait_for_timeout(300)
    check('back returns to the note', p.evaluate("__hatch.state.activePath") == 'Candidates/Product designer/Sam Lee.md', p.evaluate("__hatch.state.activePath"))
    p.evaluate("__hatch.openSettings('publish')"); p.wait_for_selector('.h-publish')

    # -- the board
    p.get_by_role('button', name='Open the board').click()
    p.wait_for_selector('.h-board-card')
    for i, (n, stage) in enumerate([('Ana Ruiz', 'Interview'), ('Kai Moore', 'Screen')]):
        p.evaluate(f"__hatch.state.vault.write('Candidates/Platform engineer/{n}.md', '---\\nstage: {stage}\\nrole: \"[[Platform engineer]]\"\\napplied: 2026-11-2{i}\\n---\\n# {n}\\n')")
    p.wait_for_timeout(400)
    cols = p.locator('.h-board-col h2').all_inner_texts()
    check('the board has a column per stage', cols[:6] == ['Applied', 'Screen', 'Interview', 'Offer', 'Hired', 'Rejected'], cols)
    # The sidebar shows Candidates as one row that opens the board, never a page per person
    row = p.locator('.h-tree-row.board[data-path="Candidates"]')
    check('the sidebar has one Candidates row', row.count() == 1 and p.locator('.h-tree-row[data-path^="Candidates/"]').count() == 0, p.locator('.h-tree-row').all_inner_texts())
    check('it marks the board as open', row.get_attribute('aria-current') == 'page')
    p.evaluate(f"__hatch.open({json.dumps(note)})"); p.wait_for_timeout(200)
    row.click(); p.wait_for_selector('.h-board-card')
    check('clicking it opens the board', p.evaluate("__hatch.state.activePath") == '/board:Candidates')
    sam = p.locator('.h-board-card', has_text='Sam Lee')
    sam.focus(); p.keyboard.press('Alt+ArrowRight'); p.wait_for_timeout(700)
    check('Alt+Right moves a card to the next stage', 'stage: Screen' in p.evaluate(f"__hatch.state.vault.read({json.dumps(note)})"))
    check('focus stays on the moved card', 'Sam Lee' in p.evaluate("document.activeElement.textContent"))
    p.locator('.h-board-card', has_text='Sam Lee').drag_to(p.locator('.h-board-col', has=p.locator('h2', has_text='Offer')))
    p.wait_for_timeout(700)
    check('dragging moves a card', 'stage: Offer' in p.evaluate(f"__hatch.state.vault.read({json.dumps(note)})"))
    p.get_by_label('Filter cards').fill('ana'); p.wait_for_timeout(150)
    check('the filter narrows the board', p.locator('.h-board-card').count() == 1)
    p.get_by_label('Filter cards').fill('')
    if SHOTS: p.screenshot(path=f'{SHOTS}/52-board.png')
    p.locator('.h-board-card', has_text='Sam Lee').click(); p.wait_for_selector('.h-editor h1')
    check('opening a card opens the note', p.evaluate("__hatch.state.activePath") == note)
    p.go_back() if False else p.evaluate("__hatch.goBack()"); p.wait_for_selector('.h-board-card')
    check('back returns to the board', p.locator('.h-board').count() == 1)
    p.emulate_media(color_scheme='dark'); p.wait_for_timeout(300)
    if SHOTS: p.screenshot(path=f'{SHOTS}/53-board-dark.png')
    p.emulate_media(color_scheme='light')

    # -- a busy role: a column shows 50 cards at a time
    p.evaluate("Promise.all(Array.from({ length: 60 }, (_, i) => __hatch.state.vault.write(`Candidates/Bulk/Person ${i}.md`, `---\\nstage: Applied\\n---\\n# Person ${i}\\n`)))")
    p.wait_for_timeout(600)
    applied = p.locator('.h-board-col', has=p.locator('h2', has_text='Applied'))
    check('a long column shows a page of cards', applied.locator('.h-board-card').count() == 50, applied.locator('.h-board-card').count())
    check('its count says how many there are', applied.locator('.h-board-count').inner_text() == '60', applied.locator('.h-board-count').inner_text())
    applied.get_by_role('button', name='Show 10 more').click(); p.wait_for_timeout(200)
    check('Show more shows the rest', applied.locator('.h-board-card').count() == 60)
    p.evaluate("Promise.all(Array.from({ length: 60 }, (_, i) => __hatch.state.vault.remove(`Candidates/Bulk/Person ${i}.md`)))")
    p.wait_for_timeout(600)

    # -- closing stages record when a candidate's process ended
    kai = 'Candidates/Platform engineer/Kai Moore.md'
    p.get_by_role('button', name='Move Kai Moore').click()
    p.get_by_role('menuitem', name='Move to Rejected').click(); p.wait_for_timeout(700)
    kai_text = p.evaluate(f"__hatch.state.vault.read({json.dumps(kai)})")
    check('moving to Rejected records the date', re.search(r'closed: "?\d{4}-\d\d-\d\d', kai_text), kai_text[:300])
    p.get_by_role('button', name='Move Kai Moore').click()
    p.get_by_role('menuitem', name='Move to Screen').click(); p.wait_for_timeout(700)
    check('moving back clears it', 'closed:' not in p.evaluate(f"__hatch.state.vault.read({json.dumps(kai)})"))

    # -- email a candidate: it opens in the sender's own email app
    check('Kai has no Email action (not from the site)', 'Email candidate' not in (p.get_by_role('button', name='Move Kai Moore').click() or p.locator('[role=menu]').inner_text()))
    p.keyboard.press('Escape')
    # Headless Chromium has no mail app: keep the mailto: link it would open
    p.evaluate("""document.addEventListener('click', (e) => { const a = e.target.closest && e.target.closest('a[href^="mailto:"]'); if (a) { window.__mailto = a.href; e.preventDefault() } }, true)""")
    p.get_by_role('button', name='Move Sam Lee').click()
    p.get_by_role('menuitem', name='Email candidate').click()
    dlg = p.get_by_role('dialog', name='Email Sam Lee')
    dlg.wait_for()
    p.wait_for_function("document.querySelector('.h-email-candidate textarea')?.value.includes('Hi Sam')")
    check('the first template is filled in', 'Product designer' in dlg.get_by_label('Subject').input_value(), dlg.get_by_label('Subject').input_value())
    check('opening it writes no files', not p.evaluate("__hatch.state.vault.hasFolder('Hiring/Email templates')"))
    choose(dlg.get_by_label('Template'), 'Invite to interview')
    p.wait_for_function("document.querySelector('.h-email-candidate input')?.value.startsWith('Next step')", timeout=5000)
    check('picking a template fills it', 'Next step for Product designer at Acme careers' == dlg.get_by_label('Subject').input_value(), dlg.get_by_label('Subject').input_value())
    if SHOTS: dlg.screenshot(path=f'{SHOTS}/55-email-candidate.png')
    dlg.get_by_role('link', name='Open in email app').click()
    p.wait_for_selector('.h-email-candidate', state='detached', timeout=10000)
    link = p.evaluate('window.__mailto || ""')
    check('it opens a draft to the candidate', link.startswith('mailto:sam%40example.com?subject=Next%20step%20for%20Product%20designer') and 'Hi%20Sam' in link, link[:120])
    # The dialog hands focus back on the next frame, so wait for it rather than look once
    try: p.wait_for_function("document.activeElement?.getAttribute('aria-label') === 'Move Sam Lee'", timeout=5000)
    except Exception: pass
    check('focus goes back to the board', p.evaluate("document.activeElement?.getAttribute('aria-label')") == 'Move Sam Lee', p.evaluate("document.activeElement?.outerHTML.slice(0, 120)"))
    # Wait for the line itself, not just the heading, so a slow write can't race the read.
    # A failed read counts as not there yet: one rejection would end the wait at once
    emailed = r'## Emails\n\n- \d{4}-\d\d-\d\d: Next step for Product designer at Acme careers \(by Alex\)'
    try:
        p.wait_for_function(f"__hatch.state.vault.read({json.dumps(note)}).then(t => new RegExp({json.dumps(emailed)}).test(t), () => false)", timeout=10000)
    except Exception:
        pass
    text = p.evaluate(f"__hatch.state.vault.read({json.dumps(note)})")
    check('the note records it', re.search(emailed, text), text[-300:])
    # Editing the templates writes the starters as notes to change
    p.get_by_role('button', name='Move Sam Lee').click()
    p.get_by_role('menuitem', name='Email candidate').click()
    dlg.wait_for()
    dlg.get_by_role('button', name='Edit the templates').click()
    p.wait_for_selector('.h-email-candidate', state='detached')
    check('the starter templates become notes', p.evaluate("__hatch.state.vault.has('Hiring/Email templates/Offer.md') && __hatch.state.activePath.startsWith('Hiring/Email templates/')"))
    p.evaluate("__hatch.openBoard('Candidates')"); p.wait_for_selector('.h-board-card')
    p.set_viewport_size({'width': 360, 'height': 780}); p.wait_for_timeout(300)
    # A phone opens the sidebar over the page: close it to reach the board
    p.evaluate('__hatch.toggleSidebar(false)'); p.wait_for_timeout(300)
    p.get_by_role('button', name='Move Sam Lee').click()
    p.get_by_role('menuitem', name='Email candidate').click()
    p.get_by_role('dialog', name='Email Sam Lee').wait_for()
    check('the dialog fits a phone', p.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    p.set_viewport_size({'width': 568, 'height': 320}); p.wait_for_timeout(200)
    check('a landscape phone can reach the buttons', p.get_by_role('dialog', name='Email Sam Lee').get_by_role('button', name='Cancel').is_visible() and p.evaluate("(() => { const d = document.querySelector('.h-email-candidate'); return d.scrollHeight <= d.clientHeight || getComputedStyle(d).overflowY === 'auto' })()"))
    p.set_viewport_size({'width': 360, 'height': 780})
    p.emulate_media(color_scheme='dark'); p.wait_for_timeout(200)
    if SHOTS: p.screenshot(path=f'{SHOTS}/56-email-candidate-phone-dark.png')
    p.emulate_media(color_scheme='light')
    p.get_by_role('dialog', name='Email Sam Lee').get_by_role('button', name='Cancel').click()
    p.set_viewport_size({'width': 1360, 'height': 900})

    # -- retention: the board lists candidates past the rule, and deletes them only when asked
    pat = 'Candidates/Product designer/Old Pat.md'
    p.evaluate("""async () => {
      const v = __hatch.state.vault
      const site = JSON.parse(await v.fs.readText('.hatch/site.json'))
      await v.fs.writeText('.hatch/site.json', JSON.stringify({ ...site, retention: 12 }, null, 2) + '\\n')
      await v.write('Candidates/Product designer/Old Pat.md', '---\\nstage: Rejected\\npublish: false\\napplication: "old-pat"\\nemail: "pat@example.com"\\napplied: 2024-01-02\\nclosed: 2024-02-01\\n---\\n# Old Pat\\n\\nResume: [[Old Pat.assets/cv.pdf|Resume]]\\n')
      await v.saveAttachment('Candidates/Product designer/Old Pat.md', 'cv.pdf', new Uint8Array([37, 80, 68, 70]))
      await v.fs.mkdir('.hatch/comments/Candidates/Product designer')
      await v.fs.writeText('.hatch/comments/Candidates/Product designer/Old Pat.md.json', '{"version":1,"threads":[]}')
      await v.fs.mkdir('.hatch/comments/.deleted/Candidates/Product designer')
      await v.fs.writeText('.hatch/comments/.deleted/Candidates/Product designer/Old Pat.md.json', '{"version":1,"threads":[]}')
    }""")
    # The rule is picked in Settings: closing it shows the board with it
    p.evaluate("__hatch.openSettings('publish')")
    keep = p.get_by_role('radiogroup', name='Keep candidates')
    keep.wait_for()
    check('Settings shows the rule', keep.get_by_role('radio', name='12 months').get_attribute('aria-checked') == 'true')
    p.evaluate("__hatch.closeSettings()")
    p.wait_for_selector('.h-board-retention')
    check('the board lists who is past the rule', '1 candidate is past your 12 month rule' in p.inner_text('.h-board-retention') and 'Old Pat' in p.inner_text('.h-board-retention'), p.inner_text('.h-board-retention'))
    check('hired and recent candidates aren’t listed', 'Sam Lee' not in p.inner_text('.h-board-retention'))
    if SHOTS: p.screenshot(path=f'{SHOTS}/57-retention.png')
    p.locator('.h-board-retention').get_by_role('button', name='Delete candidate').click()
    d = p.get_by_role('alertdialog', name='Delete Old Pat for good?')
    check('it says what goes and that it can’t be undone', 'resumes, saved versions and comments' in d.inner_text() and 'can’t undo this' in d.inner_text())
    d.get_by_role('button', name='Delete candidate').click()
    p.wait_for_selector('.h-board-retention', state='detached')
    # The note goes first, then its resume and the emptied .assets folder, so wait for all three.
    # Polled from here: wait_for_function evaluates a string, which the app's CSP refuses
    gone = f"!__hatch.state.vault.has({json.dumps(pat)}) && !__hatch.state.vault.findPath('Candidates/Product designer/Old Pat.assets/cv.pdf') && !__hatch.state.vault.hasFolder('Candidates/Product designer/Old Pat.assets')"
    deadline = time.time() + 10
    while not p.evaluate(gone) and time.time() < deadline: time.sleep(0.05)
    check('the note and its resume are gone', p.evaluate(gone), p.evaluate("[...__hatch.state.vault.files.keys(), ...__hatch.state.vault.dirs, ...__hatch.state.vault.notes.keys()].filter(p => p.includes('Pat'))"))
    check('its comments are gone, the set-aside copy too', p.evaluate("""async () => !(await __hatch.state.vault.fs.exists('.hatch/comments/Candidates/Product designer/Old Pat.md.json')) && !(await __hatch.state.vault.fs.exists('.hatch/comments/.deleted/Candidates/Product designer/Old Pat.md.json'))"""))
    check('other candidates stay', p.evaluate(f"__hatch.state.vault.has({json.dumps(note)})"))
    p.get_by_role('button', name='Move Sam Lee').click()
    check('a card can be deleted from its menu', p.get_by_role('menuitem', name='Delete candidate').is_visible())
    p.keyboard.press('Escape')

    # -- deleting the account takes the site down and keeps the notes
    p.evaluate("__hatch.openSettings('account')"); p.wait_for_selector('.h-settings')
    p.get_by_role('button', name='Delete account').click()
    d = p.get_by_role('alertdialog', name='Delete your account?')
    d.get_by_label('Password').fill('correct horse battery')
    check('the button says it isn\'t ready', d.get_by_role('button', name='Delete account').get_attribute('aria-disabled') == 'true')
    d.get_by_label('Password').press('Enter'); p.wait_for_timeout(300)
    check('it waits for the word to be typed', d.is_visible())
    d.get_by_label('Type delete to confirm').fill('delete')
    if SHOTS: d.screenshot(path=f'{SHOTS}/54-delete-account.png')
    d.get_by_role('button', name='Delete account').click()
    p.wait_for_selector('text=Your account is deleted', timeout=10000)
    gone = b.new_context().new_page()
    check('the site is gone', gone.goto(SITE).status == 404)
    check('the notes stay on the device', p.evaluate(f"__hatch.state.vault.has({json.dumps(note)})"))
    check('no page errors', not errors, errors)
    b.close()
os.unlink(pdf.name)
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
