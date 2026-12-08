"""Data from plugins: the Fleet example's sources, components, actions and chart, sandboxed.

Covers a plugin's components reading its private source, a chart reading its public
one, values read again on their `every`, an action button that runs (and one that
asks first), the line a block shows when its plugin is off, and both themes on
desktop and phone. On the web there is no desktop, so it runs on sample data.

Usage: python3 scripts/e2e-data-sources.py <url> [screenshot dir]
"""
import os, sys, time
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
VAULT = Path(__file__).resolve().parent.parent / 'examples' / 'fleet'
FILES = {str(p.relative_to(VAULT)): p.read_text() for p in VAULT.rglob('*') if p.is_file()}
# Any chart in the vault can read Fleet's public source: a note of its own, wide like a dashboard
FILES['Runs chart.md'] = '---\nwidth: full\n---\n# Runs\n\n```chart\ntype: bar\nsource: fleet/runs?repo=acme/app&sample=yes\nx: hours.*.at\nseries:\n  - title: Started\n    y: hours.*.started\n  - title: Failed\n    y: hours.*.failed\n```\n'
failures = []

INSTALL = '''async ({ files }) => {
  const fs = __hatch.state.vault.fs
  for (const [path, text] of Object.entries(files)) await fs.writeText(path, text)
  await __hatch.loadVault(fs, __hatch.state.vaultName, __hatch.state.vaultLocation)
  await __hatch.plugins.setEnabled('fleet', true)
}'''

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

def wait_for(fn, ms=8000):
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
    ctx = b.new_context(viewport={'width': 1360, 'height': 900})
    errors = []
    p = ctx.new_page(); p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate(INSTALL, {'files': FILES})
    check('Fleet starts in its sandbox', p.evaluate("__hatch.plugins.isEnabled('fleet')"), p.evaluate("JSON.stringify(__hatch.plugins.list().filter(x => x.manifest.id === 'fleet').map(x => x.error))"))
    p.evaluate("__hatch.open('Fleet.md')")
    hosts = '.hb-x-fleet-hosts'
    check("the plugin's own component reads its private source", wait_for(lambda: p.locator(f'{hosts} .row:not(.head)').count() == 6), p.locator(hosts).inner_text() if p.locator(hosts).count() else 'no block')
    check('labelled as sample data', 'Sample data' in p.locator(hosts).inner_text())
    check('meters carry their percent', p.evaluate(f"[...document.querySelectorAll('{hosts} .fill')].every(f => /%/.test(f.style.getPropertyValue('--hb-percent')))"))
    check('the runners component draws its runners and failed runs', wait_for(lambda: p.locator('.hb-x-fleet-runners .row').count() == 6), p.locator('.hb-x-fleet-runners').inner_text())
    runs = '.hb-x-fleet-runs'
    check('the runs component stacks failed runs on each hour', wait_for(lambda: p.locator(f'{runs} .col').count() == 12) and p.evaluate(f"[...document.querySelectorAll('{runs} .seg.fail')].some(s => s.style.getPropertyValue('--hb-percent') !== '0%')"), p.locator(runs).inner_text() if p.locator(runs).count() else 'no block')

    # An action from one of its own components runs at once, with the plugin's own words as its tooltip
    hide = p.locator(f'{hosts} button[data-hb-action^="fleet/snooze"]').first
    check("an action button's tooltip is the plugin's", hide.get_attribute('data-tip') == 'Snooze this machine’s warning for an hour', hide.get_attribute('data-tip'))
    before = p.locator(f'{hosts} button[data-hb-action^="fleet/unsnooze"]').count()
    hide.click()
    check('an action runs and its source is read again', wait_for(lambda: p.locator(f'{hosts} button[data-hb-action^="fleet/unsnooze"]').count() == before + 1))
    check('clicking it never opens the source', p.locator('.h-editor .hb-source:visible, .h-editor pre.is-editing').count() == 0)

    # One with a confirm asks in Hatch's own dialog first
    p.locator('.hb-x-fleet-runners button[data-hb-action^="fleet/rerun"]').first.click()
    dialog = p.locator('[role=alertdialog]')
    check('an action with a confirm asks first, with its values filled in', wait_for(lambda: 'run 9001 in acme/app' in dialog.inner_text()), dialog.inner_text() if dialog.count() else 'no dialog')
    if dialog.count(): dialog.get_by_role('button', name='Cancel').click()

    # Read again on its every: the sample drifts, so the runners' busy count changes within a minute
    if os.environ.get('SLOW'):
        first = p.locator(f'{hosts} .meter small').first.inner_text()
        check('values are read again on their every', wait_for(lambda: p.locator(f'{hosts} .meter small').first.inner_text() != first, 65_000))

    for theme in ('light', 'dark'):
        p.emulate_media(color_scheme=theme)
        time.sleep(0.4)
        if SHOTS: p.screenshot(path=f'{SHOTS}/fleet-desktop-{theme}.png', full_page=True)
    # Fleet.md is width: full. In the window it reads as a dashboard: a table with headings, two panes of runners, the wide chart
    p.set_viewport_size({'width': 1600, 'height': 1000})
    time.sleep(0.4)
    check('width: full makes the note as wide as the window', p.evaluate("document.querySelector('.h-page').getBoundingClientRect().width") > 1200)
    check('the machines list shows its column headings', p.locator(f'{hosts} .row.head').is_visible())
    check('the runners card puts failed runs beside the runners', p.evaluate("(() => { const [a, b] = document.querySelectorAll('.hb-x-fleet-runners .pane'); return !!b && b.getBoundingClientRect().left > a.getBoundingClientRect().right - 2 })()"))
    overflow = p.evaluate(f"[...document.querySelectorAll('{hosts} .row, .hb-x-fleet-runners .row')].some(r => r.scrollWidth > r.clientWidth + 1)")
    check('no row overflows in a wide window', not overflow)
    p.set_viewport_size({'width': 390, 'height': 844})
    time.sleep(0.4)
    check('no column headings on a phone', not p.locator(f'{hosts} .row.head').is_visible())
    overflow = p.evaluate(f"[...document.querySelectorAll('{hosts} .row:not(.head), .hb-x-fleet-runners .row')].some(r => r.scrollWidth > r.clientWidth + 1)")
    check('no row overflows at phone width', not overflow)
    if SHOTS: p.screenshot(path=f'{SHOTS}/fleet-phone.png', full_page=True)
    # A chart in another note reads the public source, and in a wide note draws its wide version
    p.set_viewport_size({'width': 1600, 'height': 1000})
    p.evaluate("__hatch.open('Runs chart.md')")
    check('a chart reads the public source', wait_for(lambda: p.locator('.hb-chart rect, .hb-chart path').count() > 4), p.locator('.hb-chart').first.inner_html()[:300] if p.locator('.hb-chart').count() else 'no chart')
    check('the chart draws its wide version', p.locator('.hb-chart .hb-svg-wide').first.is_visible() and not p.locator('.hb-chart .hb-svg:not(.hb-svg-wide)').first.is_visible())
    p.set_viewport_size({'width': 1360, 'height': 900})

    # Turned off: its components go back to their source, and the chart says why it's empty
    p.evaluate("__hatch.plugins.setEnabled('fleet', false)")
    check('with the plugin off, a chart on its source says so', wait_for(lambda: 'Turn on the Fleet plugin' in p.locator('.hb-live-problem').first.inner_text()), p.locator('.h-editor').inner_text()[-300:])
    check('no page errors', not errors, errors)
    b.close()

if failures:
    print(f'\n{len(failures)} failed'); sys.exit(1)
print('\nAll data source checks passed')
