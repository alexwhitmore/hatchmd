"""A collection as a calendar: notes on their days, drag or press Alt and an arrow to move one, add one on a day.

Usage: python3 scripts/e2e-calendar.py <url> [screenshot dir]
"""
import datetime, json, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

base = sys.argv[1].rstrip('/')
url = base + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f'  [{detail}]' if not ok and detail else ''))
    if not ok: failures.append(name)

def wait_true(p, js, tries=40):
    for _ in range(tries):
        if p.evaluate(js): return True
        p.wait_for_timeout(100)
    return False

today = datetime.date.today()
first = today.replace(day=1)
d = lambda n: (first + datetime.timedelta(days=n)).isoformat()
BASE = 'filters:\n  and:\n    - file.inFolder("Trips")\nviews:\n  - type: table\n    name: Table\n'
NOTES = {
    'Trips/Cabin.md': f'---\ndue: {d(2)}\n---\n# Cabin\n',
    'Trips/Coast.md': f'---\ndue: {d(9)}T09:30\n---\n# Coast\n',
    'Trips/Someday.md': '---\nkind: idea\n---\n# Someday\n',
    'Trips/A trip with a name far too long for one day of the month.md': f'---\ndue: {d(9)}\n---\n# Long\n',
    'Trips/Ferry.md': f'---\ndue: {d(9)}\n---\n# Ferry\n',
}
DAY = lambda k: f'.h-base-cal-day[data-day="{k}"]'
NOTE = lambda name: p.locator('.h-base-cal-note', has_text=name)
# The grid is one surface: every day in a week starts and ends level, with no margin
# pushing it down (a note's own list spacing once did, inside a note), and each note
# stays inside its day however long its name
GRID_PROBLEMS = """[...document.querySelectorAll('.h-base-cal-grid')].flatMap(g => {
  const days = [...g.children], out = []
  for (let i = 0; i < days.length; i += 7) {
    const week = days.slice(i, i + 7).map(e => e.getBoundingClientRect())
    if (week.some(r => Math.abs(r.top - week[0].top) > 0.5 || Math.abs(r.bottom - week[0].bottom) > 0.5)) out.push('week ' + (i / 7 + 1) + ' is uneven')
  }
  if (parseFloat(getComputedStyle(g).paddingLeft)) out.push('the grid has padding')
  for (const e of days) {
    for (const m of [e, ...e.querySelectorAll('ul, li')]) if (parseFloat(getComputedStyle(m).marginTop)) out.push(e.dataset.day + ' has a margin')
    const r = e.getBoundingClientRect()
    for (const n of e.querySelectorAll('.h-base-cal-note')) { const q = n.getBoundingClientRect(); if (q.left < r.left - 0.5 || q.right > r.right + 0.5) out.push(n.textContent + ' sticks out of ' + e.dataset.day) }
  }
  return out
})"""

with sync_playwright() as pw:
    b = launch(pw)
    ctx = b.new_context(viewport={'width': 1400, 'height': 900})
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(url)
    p.wait_for_selector('.h-editor h1')
    writes = ''.join(f".then(() => __hatch.state.vault.fs.writeText({json.dumps(k)}, {json.dumps(v)}))" for k, v in NOTES.items())
    p.evaluate(f"Promise.resolve(){writes}.then(() => __hatch.state.vault.fs.writeText('Trips/Trips.base', {json.dumps(BASE)})).then(() => __hatch.state.vault.syncFromDisk()).then(() => __hatch.open('Trips/Trips.base'))")
    p.wait_for_selector('.h-base-table')

    p.locator('button[aria-label="Add a view"]').click()
    p.locator('[role=menuitem]', has_text='Calendar').click()
    p.wait_for_selector('.h-base-cal')
    check('a calendar view picks the date property', wait_true(p, "__hatch.state.vault.read('Trips/Trips.base').then(t => t.includes('date: note.due'))"))
    check('it opens on this month', today.strftime('%B') in p.locator('.h-base-cal-head h2').inner_text())
    check('each note sits on its day', p.locator(f'{DAY(d(2))} .h-base-cal-note', has_text='Cabin').count() == 1 and p.locator(f'{DAY(d(9))} .h-base-cal-note', has_text='Coast').count() == 1)
    check('notes without a date are listed apart', p.locator('.h-base-cal-undated .h-base-cal-note', has_text='Someday').count() == 1)
    check('today is marked', p.locator(f'{DAY(today.isoformat())}.today[aria-current="date"]').count() == 1)
    probs = p.evaluate(GRID_PROBLEMS)
    check('the grid is seamless and notes stay in their day', not probs, '; '.join(probs))
    check('the first of a month names it, and only the first', p.locator(f'{DAY(first.isoformat())} .h-base-cal-month').count() == 1 and p.evaluate("[...document.querySelectorAll('.h-base-cal-month')].every(m => m.closest('[data-day]').dataset.day.endsWith('-01'))"))
    if SHOTS: p.screenshot(path=f'{SHOTS}/calendar-light.png')

    NOTE('Cabin').drag_to(p.locator(DAY(d(4))))
    check('dragging a note to another day saves its date', wait_true(p, f"__hatch.state.vault.read('Trips/Cabin.md').then(t => t.includes('due: {d(4)}'))"))
    check('and it shows there', wait_true(p, f"!!document.querySelector('{DAY(d(4))} [data-path=\"Trips/Cabin.md\"]')"))

    NOTE('Coast').focus()
    p.keyboard.press('Alt+ArrowDown')
    check('Alt and an arrow moves it a week, keeping its time', wait_true(p, f"__hatch.state.vault.read('Trips/Coast.md').then(t => t.includes('due: {d(16)}T09:30'))"))
    check('and focus follows it', wait_true(p, f"document.activeElement?.closest('[data-day]')?.dataset.day === '{d(16)}'"))

    NOTE('Someday').drag_to(p.locator(DAY(d(6))))
    check('a note without a date gets one by dragging it to a day', wait_true(p, f"__hatch.state.vault.read('Trips/Someday.md').then(t => t.includes('due: {d(6)}'))"))

    p.locator('button[aria-label="Next month"]').click()
    nxt = (first + datetime.timedelta(days=32)).replace(day=1)
    check('the arrows change the month', nxt.strftime('%B') in p.locator('.h-base-cal-head h2').inner_text())
    p.get_by_role('button', name='Today', exact=True).click()
    check('Today comes back', today.strftime('%B') in p.locator('.h-base-cal-head h2').inner_text())

    NOTE('Cabin').click()
    p.wait_for_selector('.h-peek')
    check('a note opens beside the calendar', p.evaluate("__hatch.state.activePath") == 'Trips/Trips.base')
    p.keyboard.press('Escape')

    p.locator(DAY(d(12))).hover()
    p.locator(f'{DAY(d(12))} .h-base-cal-add').click()
    p.wait_for_function("__hatch.state.activePath !== 'Trips/Trips.base'")
    check('a new note on a day gets that date', wait_true(p, f"__hatch.state.vault.read(__hatch.state.activePath).then(t => t.includes('due: {d(12)}'))"), p.evaluate("__hatch.state.activePath"))
    p.evaluate("__hatch.open('Trips/Trips.base')")
    p.wait_for_selector('.h-base-tab')
    if not p.locator('.h-base-cal').count(): p.locator('.h-base-tab', has_text='Calendar').click()
    p.wait_for_selector('.h-base-cal')

    ph = b.new_context(viewport={'width': 390, 'height': 800}, is_mobile=True, has_touch=True).new_page()
    ph.on('pageerror', lambda e: errors.append(str(e)))
    ph.goto(url)
    ph.wait_for_selector('.h-editor h1')
    ph.evaluate(f"Promise.resolve(){writes}.then(() => __hatch.state.vault.fs.writeText('Trips/Trips.base', {json.dumps(BASE.replace('views:', 'views:\n  - type: calendar\n    name: Calendar\n    date: due'))})).then(() => __hatch.state.vault.syncFromDisk()).then(() => __hatch.open('Trips/Trips.base'))")
    ph.wait_for_selector('.h-base-cal')
    ph.wait_for_timeout(300)
    check('on a phone, days without notes are left out', ph.locator('.h-base-cal-day:visible').count() <= 3, str(ph.locator('.h-base-cal-day:visible').count()))
    check('and nothing scrolls sideways', ph.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    if SHOTS: ph.screenshot(path=f'{SHOTS}/calendar-phone.png')

    # Inside a note, the note's own list spacing must not reach the grid
    p.evaluate(f"__hatch.state.vault.fs.writeText('Plan.md', {json.dumps('# Plan\n\n```base\nfilters:\n  and:\n    - file.inFolder(\"Trips\")\nviews:\n  - type: calendar\n    name: Calendar\n    date: note.due\n```\n')}).then(() => __hatch.state.vault.syncFromDisk()).then(() => __hatch.open('Plan.md'))")
    p.wait_for_selector('.h-base-embed .h-base-cal-day')
    probs = p.evaluate(GRID_PROBLEMS)
    check('a calendar inside a note is just as seamless', not probs, '; '.join(probs))
    if SHOTS: p.locator('.h-base-embed').screenshot(path=f'{SHOTS}/calendar-in-note.png')
    p.evaluate("__hatch.open('Trips/Trips.base')")
    p.wait_for_selector('.h-base-tab')
    if not p.locator('.h-base-cal').count(): p.locator('.h-base-tab', has_text='Calendar').click()
    p.wait_for_selector('.h-base-cal')

    if SHOTS:
        p.set_viewport_size({'width': 1400, 'height': 900})
        p.evaluate("__hatch.toggleDark()")
        p.wait_for_timeout(500)
        p.screenshot(path=f'{SHOTS}/calendar-dark.png')

    check('no page errors', not errors, '; '.join(errors))
    b.close()

if failures:
    print(f'\n{len(failures)} failed')
    sys.exit(1)
print('\nAll passed')
