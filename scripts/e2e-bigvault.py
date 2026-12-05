"""A 3,000-note folder: the tree stays small in the DOM and keyboard use still reaches every row.

Usage: python3 scripts/e2e-bigvault.py <url>
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("""(async () => { const fs = __hatch.state.vault.fs
      for (let i = 0; i < 3000; i++) await fs.writeText(`Big/Note ${String(i).padStart(4, '0')}.md`, `# Note ${i}\\n`)
      await __hatch.state.vault.syncFromDisk(); __hatch.toggleFolder('Big', true) })()""")
    p.wait_for_timeout(500)
    n = p.evaluate("document.querySelectorAll('[role=treeitem]').length")
    check('only visible rows are rendered', n < 200, n)
    p.locator('[role=treeitem][data-path="Big"]').focus()
    p.keyboard.press('End'); p.wait_for_timeout(300)
    check('End reaches the last row', p.evaluate("document.activeElement.dataset.path") == 'Welcome.md', p.evaluate("document.activeElement.dataset.path"))
    p.keyboard.press('Home'); p.wait_for_timeout(300)
    for _ in range(40): p.keyboard.press('ArrowDown')
    p.wait_for_timeout(300)
    cur = p.evaluate("document.activeElement.dataset.path")
    check('arrowing down walks through rows', cur and cur.startswith('Big/Note 00'), cur)
    check('focused row has posinset', p.evaluate("document.activeElement.getAttribute('aria-posinset')") is not None)
    p.evaluate("__hatch.open('Big/Note 2500.md')"); p.wait_for_timeout(300)
    p.keyboard.press('Control+Shift+e'); p.wait_for_timeout(400)
    check('reveal scrolls to a far row', p.evaluate("document.activeElement.dataset.path") == 'Big/Note 2500.md', p.evaluate("document.activeElement.dataset.path"))
    # A board over a big collection draws a page of cards per column, and Show more reaches the rest
    p.evaluate("""(async () => { const fs = __hatch.state.vault.fs
      for (let i = 0; i < 130; i++) await fs.writeText(`Tasks/Task ${String(i).padStart(3, '0')}.md`, `---\\nstatus: ${i % 2 ? 'done' : 'todo'}\\n---\\n`)
      await fs.writeText('Tasks.base', 'filters:\\n  and:\\n    - file.inFolder("Tasks")\\nviews:\\n  - type: board\\n    name: Board\\n    groupBy:\\n      property: note.status\\n      direction: ASC\\n')
      await __hatch.state.vault.syncFromDisk(); __hatch.open('Tasks.base') })()""")
    p.wait_for_selector('.h-base-col')
    col = p.locator('.h-base-col').first
    check('a board column draws one page of cards', col.locator('.h-base-bcard').count() == 50, col.locator('.h-base-bcard').count())
    col.locator('.h-base-more').click(); p.wait_for_timeout(200)
    check('Show more draws the next page', col.locator('.h-base-bcard').count() == 65, col.locator('.h-base-bcard').count())
    check('nothing is left to show', col.locator('.h-base-more').count() == 0)
    check('no page errors', not errors, errors)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
