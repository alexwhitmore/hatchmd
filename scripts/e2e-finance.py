"""The finance example: a dashboard from bank exports in the vault, sandboxed.

Covers its five components reading their sources, Show more under the transactions, Hatch's charts on its public ones, a
note's own `width`, the budget following an edit to Budget.md, nothing overflowing at phone
width, and both themes.

Usage: python3 scripts/e2e-finance.py <url> [screenshot dir]
"""
import sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
VAULT = Path(__file__).resolve().parent.parent / 'examples' / 'finance'
FILES = {str(p.relative_to(VAULT)): p.read_text() for p in VAULT.rglob('*') if p.is_file()}
failures = []

INSTALL = '''async ({ files }) => {
  const fs = __hatch.state.vault.fs
  for (const [path, text] of Object.entries(files)) await fs.writeText(path, text)
  await __hatch.loadVault(fs, __hatch.state.vaultName, __hatch.state.vaultLocation)
  await __hatch.plugins.setEnabled('finance', true)
}'''

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

def wait_for(fn, ms=10000):
    end = time.time() + ms / 1000
    while time.time() < end:
        try:
            if fn(): return True
        except Exception:
            pass
        time.sleep(0.1)
    return False

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1440, 'height': 900})
    errors = []
    p = ctx.new_page(); p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor')
    p.evaluate(INSTALL, {'files': FILES})
    check('Finance starts in its sandbox', p.evaluate("__hatch.plugins.isEnabled('finance')"), p.evaluate("JSON.stringify(__hatch.plugins.list().filter(x => x.manifest.id === 'finance').map(x => x.error))"))

    p.evaluate("__hatch.open('Money.md')")
    summary = '.hb-x-finance-summary'
    check('the summary shows net worth from every export', wait_for(lambda: '$' in p.locator(f'{summary} .big').first.inner_text()), p.locator('.h-editor').inner_text()[:300])
    check('accounts with detail: no show one total per kind', wait_for(lambda: p.locator('.hb-x-finance-accounts .acct').count() == 5 and p.locator('.hb-x-finance-accounts .group').count() == 0))
    check('the budget with show: watch lists only categories that need a look', wait_for(lambda: 0 < p.locator('.hb-x-finance-budget .cat').count() < 10 and 'on track' in p.locator('.hb-x-finance-budget').inner_text()))
    check('a chart reads a public source', wait_for(lambda: p.locator('.hb-chart .hb-svg:visible polyline').count() == 1))
    check('the net worth axis is in short round numbers', wait_for(lambda: p.locator('.hb-chart .hb-svg:visible .hb-tick').first.text_content().endswith('k')), p.locator('.hb-chart .hb-svg:visible .hb-tick').first.text_content())
    check("a note's own width: wide widens it", p.evaluate("document.querySelector('.h-page').getBoundingClientRect().width") > 900)
    check('width is not listed as a property', p.locator('.h-props').get_by_text('width', exact=True).count() == 0)

    p.evaluate("__hatch.open('Accounts.md')")
    check('accounts: one row per account in Accounts.md', wait_for(lambda: p.locator('.hb-x-finance-accounts .acct').count() == 7))
    p.evaluate("__hatch.open('Budget.md')")
    check('the budget draws a bar per category', wait_for(lambda: p.locator('.hb-x-finance-budget .cat').count() == 10))
    # Change a budget amount: the component follows without a reload
    before = p.locator('.hb-x-finance-budget .cat').first.inner_text()
    p.evaluate("""async () => {
      const fs = __hatch.state.vault.fs
      const t = await fs.readText('Budget.md')
      await __hatch.state.vault.write('Budget.md', t.replace('| Housing | 2,140 |', '| Housing | 3,000 |'))
    }""")
    check('the budget follows Budget.md', wait_for(lambda: '$3,000' in p.locator('.hb-x-finance-budget .cat').first.inner_text()), before)

    p.evaluate("__hatch.open('Transactions.md')")
    check('transactions draw newest first', wait_for(lambda: p.locator('.hb-x-finance-transactions .tx').count() > 20))
    # Show more: 50 at first, then 50 more a click, and a redraw keeps them open
    tx = p.locator('.hb-x-finance-transactions').first
    shown = lambda: tx.locator('.tx:visible').count()
    check('a long list shows its first 50', wait_for(lambda: shown() == 50), shown())
    check('Show more says how many come next', tx.locator('[data-hb-more]').inner_text() == 'Show 50 more' and tx.locator('.hb-more-count').inner_text().startswith('Showing 50 of '), tx.locator('.hb-more').inner_text())
    tx.locator('[data-hb-more]').scroll_into_view_if_needed()
    top = tx.locator('.tx').first.bounding_box()['y']
    tx.locator('[data-hb-more]').click()
    check('a click shows 50 more', wait_for(lambda: shown() == 100), shown())
    check('nothing above the list moves', abs(tx.locator('.tx').first.bounding_box()['y'] - top) < 1, (top, tx.locator('.tx').first.bounding_box()['y']))
    check('focus goes to the first new row', p.evaluate("document.activeElement.matches('.tx') && [...document.activeElement.parentElement.children].indexOf(document.activeElement) === 50"))
    check('the count follows', tx.locator('.hb-more-count').inner_text().startswith('Showing 100 of '), tx.locator('.hb-more-count').inner_text())
    p.keyboard.press('Tab')
    check('Tab from the new rows reaches Show more', p.evaluate("document.activeElement.matches('[data-hb-more]')"))
    p.keyboard.press('Enter')
    check('Enter on Show more shows 50 more', wait_for(lambda: shown() == 150), shown())
    note = lambda: p.evaluate("__hatch.state.vault.fs.readText('Transactions.md')")
    before_text = note()
    for key in ('Backspace', 'Enter', 'a'):
        p.keyboard.press(key)
    time.sleep(0.5)
    check('keys on a shown row never edit the note', note() == before_text and p.evaluate("document.activeElement.dataset.hbN") == '100', p.evaluate("document.activeElement.outerHTML.slice(0, 80)"))
    # A new rule recategorizes the newest row: the list redraws with the new words and stays open
    payee = tx.locator('.tx .payee').first.inner_text()
    p.evaluate("""async (payee) => {
      const t = await __hatch.state.vault.fs.readText('Categories.md')
      await __hatch.state.vault.write('Categories.md', t.replace('| --- | --- |\\n', '| --- | --- |\\n| ' + payee.toLowerCase() + ' | Gifts |\\n'))
    }""", payee)
    check('the list redraws after a rule changes', wait_for(lambda: tx.locator('.tx .cat').first.inner_text() == 'Gifts', 25000), tx.locator('.tx .cat').first.inner_text())
    check('a redraw keeps the rows that were open', shown() == 150, shown())
    check('a redraw keeps focus on the same row', p.evaluate("document.activeElement.dataset.hbN") == '100', p.evaluate("document.activeElement.outerHTML.slice(0, 80)"))
    while tx.locator('.hb-more:visible').count():
        tx.locator('[data-hb-more]').click()
    total = int(tx.locator('.hb-more').get_attribute('data-hb-total'))
    check('the last click shows every row and the button goes', shown() == total and total == 500, (shown(), total))
    check('a list cut at 500 says so', 'the newest 500 here' in tx.locator('.head').inner_text(), tx.locator('.head').inner_text())
    check('an empty filter says so', wait_for(lambda: 'Every transaction has a category' in p.locator('.hb-x-finance-transactions').nth(1).inner_text()))
    p.evaluate("__hatch.open('Spending.md')")
    check('spending lists each category', wait_for(lambda: p.locator('.hb-x-finance-spending .cat').count() >= 5))
    check('the bar chart draws two series a month', wait_for(lambda: p.locator('.hb-chart .hb-svg:visible rect[fill]').count() == 24))

    for theme in ('light', 'dark'):
        p.emulate_media(color_scheme=theme)
        time.sleep(0.4)
        if SHOTS: p.screenshot(path=f'{SHOTS}/finance-desktop-{theme}.png', full_page=True)
    p.set_viewport_size({'width': 390, 'height': 844})
    for note in ('Money.md', 'Transactions.md', 'Spending.md'):
        p.evaluate(f"__hatch.open('{note}')")
        time.sleep(1.2)
        wide = p.evaluate("[...document.querySelectorAll('.hb-custom .row, .hb-custom .tile, .hb-custom .head')].filter(r => r.scrollWidth > r.clientWidth + 1).map(r => r.className)")
        check(f'nothing overflows at phone width in {note}', not wide, wide)
        check(f'the page never scrolls sideways in {note}', p.evaluate("document.querySelector('.h-scroll').scrollWidth <= document.querySelector('.h-scroll').clientWidth + 1"))
    if SHOTS: p.screenshot(path=f'{SHOTS}/finance-phone.png', full_page=True)
    check('no page errors', not errors, errors)
    b.close()

if failures:
    print(f'\n{len(failures)} failed'); sys.exit(1)
print('\nAll finance checks passed')
