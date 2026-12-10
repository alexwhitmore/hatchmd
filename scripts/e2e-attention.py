"""The attention map shows where the work in a vault went, by area, split between the person and agents, and says which areas got none.

Seeds notes made weeks ago, agent writes in .hatch/agent-writes.jsonl and the person's saves on this
device, then opens the Attention panel and checks the summary, the rows, the dots, the filters, the
range, keyboard use, opening a note, a save being recorded, and turning the plugin off.

Usage: python3 scripts/e2e-attention.py <url> [screenshot-dir]
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:500]}]'))
    if not ok: failures.append(name)

# Notes made 20 days ago (so their change time says nothing about this week), agents' writes, and the person's saves
SEED = r'''async () => {
  const v = __hatch.state.vault
  const real = Date.now, H = 3600e3, D = 24 * H, now = real()
  // Only this vault's areas: the demo notes are left out of the map by moving them out of range
  for (const n of v.allNotes()) n.mtime = now - 40 * D
  const notes = ['Work/Launch plan.md', 'Work/Pricing.md', 'Work/Hiring.md', 'Health/Running.md', 'Family/Trip.md', 'Writing/Blog draft.md', 'Archive/Old.md']
  Date.now = () => real() - 20 * D
  try { for (const p of notes) await v.write(p, `# ${p.split('/').pop().slice(0, -3)}\n`) } finally { Date.now = real }
  for (const n of v.allNotes()) if (!notes.includes(n.path)) n.mtime = now - 40 * D
  const log = [['Work/Launch plan.md', 1 * H, 'claude-code'], ['Work/Pricing.md', 3 * D, 'codex'], ['Writing/Blog draft.md', 2 * D, 'claude-code']]
    .map(([path, ago, agent]) => JSON.stringify({ at: new Date(now - ago).toISOString(), path, agent })).join('\n') + '\n'
  await v.fs.writeText('.hatch/agent-writes.jsonl', log)
  const key = 'attention:mine:' + (__hatch.state.vaultLocation || __hatch.state.vaultName)
  __hatch.platform.settings.set(key, { 'Work/Launch plan.md': [now - 3 * H, now - 5 * D], 'Work/Hiring.md': [now - 30 * H], 'Writing/Blog draft.md': [now - 6 * D] })
}'''

def open_map(p):
    p.evaluate("__hatch.openPalette('>attention map')"); p.wait_for_timeout(250); p.keyboard.press('Enter')
    p.wait_for_selector('.h-attn-area', timeout=8000); p.wait_for_timeout(300)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    for theme in ['light', 'dark']:
        ctx = b.new_context(viewport={'width': 1280, 'height': 860}, color_scheme=theme)
        p = ctx.new_page()
        errors = []
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.goto(URL); p.wait_for_selector('.h-editor h1')
        p.evaluate(SEED)
        open_map(p)
        tab = p.locator('.h-rightpanel-tab[aria-selected="true"]')
        check(f'{theme}: the command opens the Attention panel', 'Attention' in (tab.get_attribute('aria-label') or tab.inner_text()), tab.get_attribute('aria-label'))
        summary = p.inner_text('.h-attn-summary')
        check(f'{theme}: the summary names the area that led, the agents and the quiet ones', summary.startswith('Most of your week went to Work') and 'Agents did' in summary and 'Nothing happened in six areas.' in summary, summary)
        names = p.locator('.h-attn-name').all_inner_texts()
        check(f'{theme}: one row per area that got work, most first', names[:2] == ['Work', 'Writing'] and 'Archive' not in names, names)
        quiet = p.locator('.h-attn-quiet li').all_inner_texts()
        check(f'{theme}: areas that got none are listed, archives are not', quiet[:2] == ['Family', 'Health'] and 'Archive' not in quiet, quiet)
        work = p.locator('.h-attn-area').first
        kinds = work.locator('.h-attn-dot').evaluate_all("ds => ds.map(d => d.className.split(' ').pop())")
        check(f'{theme}: dots say who did the work', 'agents' in kinds and ('you' in kinds or 'both' in kinds), kinds)
        colors = p.evaluate("""() => {
          const c = (sel) => getComputedStyle(document.querySelector(sel)).backgroundColor
          return [c('.h-attn-dot.agents'), c('.h-attn-dot.you, .h-attn-dot.both')]
        }""")
        check(f'{theme}: agents and you are different colors', colors[0] != colors[1], colors)
        label = work.locator('.h-attn-dot.agents').first.get_attribute('aria-label')
        check(f'{theme}: a dot names the note, the day and who', 'codex once' in label or 'claude-code once' in label, label)
        # Nothing sticks out of the panel
        out = p.evaluate("""() => { const b = document.querySelector('.h-rightpanel-body').getBoundingClientRect()
          return [...document.querySelectorAll('.h-attn-dot')].filter(d => { const r = d.getBoundingClientRect(); return r.left < b.left - 1 || r.right > b.right + 1 }).length }""")
        check(f'{theme}: no dot sticks out of the panel', out == 0, out)
        if SHOTS: p.screenshot(path=f'{SHOTS}/attention-{theme}.png')
        if theme == 'dark':
            ctx.close(); continue

        # Filters
        p.get_by_role('radio', name='Agents').click(); p.wait_for_timeout(150)
        s = p.inner_text('.h-attn-summary')
        check('Agents shows only agents’ work, in their words', s.startswith('Agents spent most of their time in') and p.locator('.h-attn-dot.you, .h-attn-dot.both').count() == 0, s)
        p.get_by_role('radio', name='You').click(); p.wait_for_timeout(150)
        check('You shows only the person’s work', p.locator('.h-attn-dot.agents, .h-attn-dot.both').count() == 0 and p.locator('.h-attn-dot').count() > 0)
        p.get_by_role('radio', name='All').click(); p.wait_for_timeout(150)
        # Range
        p.get_by_role('combobox', name='Range').click(); p.get_by_role('option', name='30 days').click(); p.wait_for_timeout(200)
        s = p.inner_text('.h-attn-summary')
        check('a longer range says so', 'the last 30 days' in s.lower(), s)
        check('the range is kept', p.evaluate("__hatch.platform.settings.get('attention:days', 7)") == 30)

        # Keyboard: a row is one Tab stop, arrows move along it, Enter opens the note
        first = work.locator('.h-attn-dot[tabindex="0"]')
        check('each row has one dot in the Tab order', first.count() == 1, first.count())
        first.focus(); p.keyboard.press('ArrowLeft')
        focused = p.evaluate("document.activeElement.className")
        check('arrow keys move between dots', 'h-attn-dot' in focused and p.evaluate("document.activeElement.tabIndex") == 0, focused)
        target = p.evaluate("document.activeElement.getAttribute('aria-label').split(',')[0]")
        p.keyboard.press('Enter'); p.wait_for_timeout(300)
        check('a dot opens its note', p.evaluate("__hatch.state.activePath").endswith(f'{target}.md'), [target, p.evaluate("__hatch.state.activePath")])

        # Typing in a note is recorded as the person's
        p.evaluate("__hatch.open('Family/Trip.md')"); p.wait_for_timeout(300)
        p.click('.h-editor h1'); p.keyboard.press('End'); p.keyboard.type(' to the coast')
        p.wait_for_function("() => document.querySelector('.h-attn-quiet') === null || !document.querySelector('.h-attn-quiet').innerText.includes('Family')", timeout=8000)
        check('a save in a quiet area brings it onto the map', 'Family' in p.locator('.h-attn-name').all_inner_texts(), p.locator('.h-attn-name').all_inner_texts())

        # Turned off, it's gone and records nothing
        p.evaluate("__hatch.plugins.setEnabled('attention', false)"); p.wait_for_timeout(200)
        check('turned off, the panel is gone', p.locator('.h-attn').count() == 0 and p.evaluate("!!__hatch.ownEdits.enabled") is False)
        check('no page errors', not errors, errors)
        ctx.close()

    # Phone: the panel is a sheet, and every dot takes a finger
    ctx = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    p = ctx.new_page(); p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate(SEED); open_map(p)
    small = p.evaluate("""() => [...document.querySelectorAll('.h-attn-dot')].filter(d => { const r = d.getBoundingClientRect(), b = getComputedStyle(d, '::before'); return r.width + parseFloat(b.left) * -2 < 43.5 }).length""")
    check('phone: every dot has a 44px press area', small == 0, small)
    sel = p.locator('.h-attn-controls .h-select')
    gap = sel.evaluate("e => e.getBoundingClientRect().right - e.querySelector('.h-select-value').getBoundingClientRect().right")
    check('the range field keeps its text clear of the chevron', gap >= 20, gap)
    if SHOTS: p.screenshot(path=f'{SHOTS}/attention-phone.png')
    ctx.close()
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
