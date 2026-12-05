"""A screenshot tour of Hatch with a realistic vault: every main screen, light, dark and phone.

Usage: python3 scripts/tour.py <url> <out-dir>
"""
import json, os, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
OUT = sys.argv[2]
os.makedirs(OUT, exist_ok=True)

NOTES = {
    'Projects/Website refresh.md': '---\nstatus: doing\nowner: Sam\ndue: 2026-12-15\ntags: [work, web]\n---\n# Website refresh\n\nA faster home page with clearer pricing, before the January launch.\n\n```progress\nlabel: Pages rebuilt\nvalue: 7\nmax: 12\n```\n\n## Tasks\n\n- [x] Audit the current pages\n- [x] New pricing table\n- [ ] Rewrite the onboarding copy\n- [ ] Launch\n\n## Notes\n\nMet with [[Dana Reyes]] about the pilot. See [[Q4 planning]] for the budget.\n',
    'Projects/Hiring plan.md': '---\nstatus: todo\nowner: Priya\ndue: 2027-01-10\ntags: [work]\n---\n# Hiring plan\n\n- [ ] Write the role\n- [ ] Pick interviewers\n',
    'Projects/Q4 report.md': '---\nstatus: done\nowner: Sam\ndue: 2026-11-20\ntags: [work]\n---\n# Q4 report\n\nShipped on time.\n',
    'Projects/Mobile app.md': '---\nstatus: doing\nowner: Alex\ndue: 2027-02-01\ntags: [work, mobile]\n---\n# Mobile app\n\nCapacitor builds for iOS and Android.\n',
    'Projects/Docs site.md': '---\nstatus: todo\nowner: Alex\ndue: 2027-01-20\n---\n# Docs site\n',
    'Projects.base': 'filters:\n  and:\n    - file.inFolder("Projects")\n    - file.ext == "md"\nviews:\n  - type: board\n    name: Board\n    groupBy:\n      property: status\n      direction: ASC\n    order: [file.name, owner, due]\n  - type: table\n    name: All projects\n    order: [file.name, status, owner, due]\n    sort:\n      - property: due\n        direction: ASC\n',
    'Books/Piranesi.md': '---\nauthor: Susanna Clarke\nstatus: finished\nrating: 5\npages: 272\n---\n# Piranesi\n',
    'Books/Project Hail Mary.md': '---\nauthor: Andy Weir\nstatus: reading\npages: 496\n---\n# Project Hail Mary\n',
    'Books/The Left Hand of Darkness.md': '---\nauthor: Ursula K. Le Guin\nstatus: to read\npages: 304\n---\n',
    'Books/Circe.md': '---\nauthor: Madeline Miller\nstatus: finished\nrating: 4\npages: 393\n---\n',
    'Books/Dune.md': '---\nauthor: Frank Herbert\nstatus: reading\npages: 412\n---\n',
    'Books.base': 'filters:\n  and:\n    - file.inFolder("Books")\n    - file.ext == "md"\nviews:\n  - type: table\n    name: Shelf\n    order: [file.name, author, status, rating, pages]\n    sort:\n      - property: status\n        direction: ASC\n    summaries:\n      pages: Sum\n  - type: cards\n    name: Cards\n',
    'People/Dana Reyes.md': '---\ncompany: Northwind\nrole: Head of Ops\nlast_contact: 2026-11-02\n---\n# Dana Reyes\n\n- Met at the November meetup.\n- Interested in a pilot in Q1.\n',
    'Q4 planning.md': '---\ntags: [work, planning]\n---\n# Q4 planning\n\n```toc\ndepth: 2\n```\n\n## Where the time went\n\n```chart\ntype: bar\ntitle: Projects by status\ncollection: Projects.base\nx: status\n```\n\n## Budget\n\n| Area | Planned | Spent |\n| --- | --- | --- |\n| Hosting | $1,200 | $940 |\n| Design | $3,000 | $3,400 |\n| Hiring | $8,000 | $2,100 |\n\n> [!warning] Design is over\n> Pause new contractor work until January.\n\n## Launch plan\n\n```tabs\ntab: Web\nShip the new pricing page first, then onboarding.\ntab: Mobile\nBeta to 50 people from the waitlist.\n```\n\n## Reading this quarter\n\n```base\nfilters:\n  and:\n    - file.inFolder("Books")\nviews:\n  - type: table\n    name: Reading now\n    filters: status == "reading"\n    order: [file.name, author, pages]\n```\n',
    'Journal/2026-11-29.md': '---\ntags: [daily]\n---\n# Sunday, November 29\n\n## Top three\n\n- [x] Finish the [[Q4 planning]] draft\n- [ ] Call [[Dana Reyes]]\n- [ ] Climb at 6\n\n## Notes\n\nGood session this morning. The board view for [[Projects.base|projects]] is finally useful.\n\n![[Website refresh#Tasks]]\n',
}

def shot(p, name, full=False):
    p.wait_for_timeout(350)
    p.screenshot(path=f'{OUT}/{name}.png', full_page=full)
    print('saved', name)

def seed(p):
    for path, text in NOTES.items():
        p.evaluate(f"__hatch.state.vault.fs.writeText({json.dumps(path)}, {json.dumps(text)})")
    p.evaluate("__hatch.state.vault.syncFromDisk()")
    p.wait_for_timeout(500)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])

    # Desktop, light
    p = b.new_page(viewport={'width': 1440, 'height': 900}, device_scale_factor=2)
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    seed(p)
    p.evaluate("__hatch.open('Projects/Website refresh.md')"); p.wait_for_selector('.hb-progress')
    shot(p, '01-note')
    p.evaluate("__hatch.open('Q4 planning.md')"); p.wait_for_selector('.hb-chart'); p.wait_for_selector('.h-base-embed tbody tr', timeout=10000)
    shot(p, '02-components')
    p.mouse.move(900, 500); p.mouse.wheel(0, 1100); p.wait_for_timeout(600); shot(p, '03-components-lower')
    p.evaluate("__hatch.open('Projects.base')"); p.wait_for_selector('.h-base-bcard')
    shot(p, '04-collection-board')
    p.click('[role=tab]:has-text("All projects")'); p.wait_for_selector('.h-base-table')
    shot(p, '05-collection-table')
    p.evaluate("__hatch.open('Books.base')"); p.wait_for_selector('.h-base-table')
    shot(p, '06-reading-list')
    p.evaluate("__hatch.open('Journal/2026-11-29.md')"); p.wait_for_selector('.h-note-embed-body', timeout=10000)
    shot(p, '07-daily-note-with-embed')
    p.evaluate("__hatch.openPalette('')"); p.wait_for_selector('.h-palette-item')
    shot(p, '08-command-palette')
    p.keyboard.type('>new'); shot(p, '09-commands')
    p.keyboard.press('Escape')
    p.evaluate("__hatch.open('Journal/2026-11-29.md')"); p.wait_for_timeout(400)
    p.evaluate("(() => { const v = __hatch.editor.view; const S = v.state.selection.constructor; v.dispatch(v.state.tr.setSelection(S.atEnd(v.state.doc))); v.focus() })()")
    p.keyboard.press('Enter'); p.keyboard.type('/')
    p.wait_for_selector('.h-slash:not(.hb-suggest) [role=option]')
    shot(p, '10-slash-menu')
    p.keyboard.press('Escape'); p.keyboard.press('Backspace')
    p.evaluate("__hatch.open('Projects/Cabin board.canvas')"); p.wait_for_selector('.h-canvas-node')
    shot(p, '11-canvas')
    p.evaluate("__hatch.set({ galleryOpen: true })"); p.wait_for_selector('.h-gallery-card')
    p.click('.h-gallery-card:has-text("Project board")'); shot(p, '12-template-gallery')
    p.evaluate("__hatch.set({ galleryOpen: false })")
    p.evaluate("__hatch.open('Projects/Website refresh.md')"); p.wait_for_timeout(500)
    p.keyboard.press('Control+Shift+g'); p.wait_for_timeout(1200)
    shot(p, '13-graph-panel')
    p.keyboard.press('Control+,'); p.wait_for_selector('.h-settings')
    shot(p, '14-settings')
    p.click('[role=tab]:has-text("Publish")'); shot(p, '15-settings-publish')
    p.keyboard.press('Escape')
    p.close()

    # Desktop, dark
    p = b.new_page(viewport={'width': 1440, 'height': 900}, device_scale_factor=2, color_scheme='dark')
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.setTheme('hatch-dark')")
    seed(p)
    p.evaluate("__hatch.open('Q4 planning.md')"); p.wait_for_selector('.hb-chart'); p.wait_for_selector('.h-base-embed tbody tr', timeout=10000)
    shot(p, '16-dark-components')
    p.evaluate("__hatch.open('Projects.base')"); p.wait_for_selector('.h-base-bcard')
    shot(p, '17-dark-board')
    p.close()

    # Phone
    p = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=3, is_mobile=True, has_touch=True)
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    seed(p)
    p.evaluate("__hatch.open('Projects/Website refresh.md')"); p.wait_for_selector('.hb-progress')
    shot(p, '18-phone-note')
    p.evaluate("__hatch.open('Projects.base')"); p.wait_for_selector('.h-base-bcard')
    shot(p, '19-phone-board')
    p.evaluate("__hatch.toggleSidebar(true)"); p.wait_for_timeout(500)
    shot(p, '20-phone-sidebar')
    b.close()
