"""Community plugin and theme flow, end to end.

Usage: python3 scripts/e2e-plugins.py <url>
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
failures = []
JS_INSTALL = '''async (code) => {
  const fs = __hatch.state.vault.fs
  await fs.writeText('.hatch/plugins/probe/manifest.json', JSON.stringify({ id: 'probe', name: 'Probe', version: '1.0.0', permissions: ['ui'] }))
  await fs.writeText('.hatch/plugins/probe/main.js', code)
  await __hatch.loadVault(fs, __hatch.state.vaultName, __hatch.state.vaultLocation)
  await __hatch.plugins.setEnabled('probe', true)
}'''
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1360, 'height': 860})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(400)

    # Graph: the layout is settled before it is drawn, so the picture holds still.
    # Sampled as pixels, which is what a person sees. The mouse stays off the canvas.
    # A throwaway read first: Chrome on a Mac moves the canvas off the GPU at the first
    # read, which rounds faint edge pixels by 1 compared with every read after it
    INK = """() => { const c = document.querySelector('.h-graph-canvas'); const x = c.getContext('2d'); x.getImageData(0, 0, c.width, c.height); const d = x.getImageData(0, 0, c.width, c.height).data; let h = 0, ink = 0; for (let i = 0; i < d.length; i += 4) { if (d[i + 3]) ink++; h = (h * 31 + d[i] + d[i + 1] * 3 + d[i + 2] * 7 + d[i + 3] * 11) | 0 } return [h, ink] }"""
    def still(label):
        p.wait_for_timeout(350); a = p.evaluate(INK)
        p.wait_for_timeout(500); b2 = p.evaluate(INK)
        p.wait_for_timeout(900); c = p.evaluate(INK)
        check(label, a[1] > 500 and a == b2 == c, (a, b2, c))
        return a
    p.evaluate("__hatch.plugins.run('graph:open')"); p.wait_for_selector('.h-graph-canvas')
    g1 = still('graph opens settled: nothing moves after 350ms')
    p.evaluate("__hatch.open('Projects/Solar sizing.md')")
    g2 = still('graph is still again 350ms after going to another note')
    check('and it did redraw around the new note', g1 != g2)
    p.get_by_role('radio', name='Whole vault').click()
    still('switching to the whole vault settles within 350ms')
    p.get_by_role('radio', name='This note').click()
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(400)
    p.keyboard.press('Escape')

    check('community plugin listed but off', p.evaluate("__hatch.plugins.list().some(x => x.manifest.id === 'word-goal' && !x.enabled)"))
    check('example theme loaded', p.evaluate("__hatch.allThemes().some(t => t.id === 'forest')"))

    p.evaluate("__hatch.openSettings('plugins')"); p.wait_for_timeout(300)
    p.click('button[role=switch][aria-label="Word goal enabled"]')
    p.wait_for_selector('dialog[role=alertdialog]')
    body = p.inner_text('dialog[role=alertdialog]')
    check('turning it on shows its permissions', 'add commands' in body.lower() and 'note you have open' in body.lower(), body)
    p.get_by_role('button', name='Turn on', exact=True).click(); p.wait_for_timeout(500)
    check('plugin is on', p.evaluate("__hatch.plugins.isEnabled('word-goal')"))
    p.keyboard.press('Escape'); p.wait_for_timeout(300)

    p.keyboard.press('Control+k'); p.keyboard.type('>word goal'); p.wait_for_timeout(200)
    check('its command is in the palette', 'Set a word goal' in p.inner_text('.h-palette-list'))
    p.keyboard.press('Enter'); p.wait_for_timeout(1200)
    check('command ran and edited the note', 'goal: 500' in p.evaluate("__hatch.state.vault.fs.readText('Welcome.md')"))
    check('status bar shows progress', 'of 500 words' in p.inner_text('.h-statusbar'), p.inner_text('.h-statusbar'))

    p.evaluate("__hatch.plugins.setEnabled('word-goal', false)"); p.wait_for_timeout(400)
    check('turning it off removes its status item', 'of 500 words' not in p.inner_text('.h-statusbar'))

    # A plugin that tries to break out of its sandbox
    probe = """export default { activate(ctx) {
      const r = []
      try { parent.document.title; r.push('dom') } catch { r.push('no-dom') }
      try { localStorage.length; r.push('storage') } catch { r.push('no-storage') }
      return fetch('https://example.com').then(() => r.push('net'), () => r.push('no-net')).finally(() => {
        ctx.ui.addStatusItem({ id: 'probe', text: () => 'probe ' + r.join(' ') })
      })
    } }"""
    p.evaluate(JS_INSTALL, probe)
    p.wait_for_timeout(2500)
    bar = p.inner_text('.h-statusbar')
    check('sandboxed plugin cannot reach the app, storage or network', 'probe no-dom no-storage no-net' in bar, bar)
    check('plugin frames are sandboxed', p.evaluate("[...document.querySelectorAll('iframe.h-plugin-frame')].every(f => f.getAttribute('sandbox') === 'allow-scripts')"))

    # A panel plugin: renders inside its own sandboxed frame in the side panel
    panel = """export default { activate(ctx) {
      ctx.ui.addPanel({ id: 'count', title: 'Note count', icon: '🔢', render(el) {
        const draw = async () => { el.innerHTML = '<p id="n">' + ctx.vault.notes().length + ' notes, open: ' + ctx.workspace.activeNote() + '</p><button id="b">Search hatch</button>' ; el.querySelector('#b').onclick = async () => { const hits = await ctx.vault.search('hatch'); el.querySelector('#n').textContent = hits.length + ' hits' } }
        draw(); ctx.workspace.onActiveNoteChange(draw)
      } })
      ctx.ui.addCommand({ id: 'show', title: 'Show note count', run: () => ctx.ui.showPanel('count') })
    } }"""
    p.evaluate(JS_INSTALL.replace("'probe'", "'counter'").replace('probe/', 'counter/').replace("name: 'Probe'", "name: 'Counter'").replace("['ui']", "['ui', 'vault:read']"), panel)
    p.wait_for_timeout(1500)
    p.evaluate("__hatch.plugins.run('counter:show')"); p.wait_for_timeout(1500)
    frame = p.frame_locator('.h-rightpanel iframe.h-plugin-frame')
    txt = frame.locator('#n').inner_text(timeout=5000)
    check('panel renders in its own frame with vault data', 'notes, open:' in txt, txt)
    frame.locator('#b').click(); p.wait_for_timeout(800)
    check('panel can call the vault through the app', 'hits' in frame.locator('#n').inner_text(), frame.locator('#n').inner_text())

    p.evaluate("__hatch.setTheme('forest')"); p.wait_for_timeout(200)
    check('community theme applies', p.evaluate("getComputedStyle(document.documentElement).getPropertyValue('--h-bg').trim()") == '#121a16')

    # A community plugin with site: a component and a look, sent from its sandbox as data
    sitekit = '''export default { activate(ctx) {
      ctx.site.addComponent({ name: 'kit-badge', source: 'title: Kit badge\\ndescription: A small badge.\\nkeys:\\n  text:\\n    type: text\\nexample: |\\n  text: Hi\\ntemplate: |\\n  <span class="badge">{{text}}</span>' })
      ctx.site.addLook({ id: 'kit-look', name: 'Kit look', base: 'essay', style: { size: 18 } })
      ctx.site.addComponent({ name: 'Bad Name', source: 'x' })
    } }'''
    p.evaluate(JS_INSTALL.replace("'probe'", "'sitekit'").replace('probe/', 'sitekit/').replace("name: 'Probe'", "name: 'Site kit'").replace("['ui']", "['site']"), sitekit)
    p.wait_for_timeout(1200)
    check('a site plugin brings its component and look, and a bad name is refused', p.evaluate("[__hatch.plugins.components.all().map((c) => c.name), __hatch.plugins.looks.all().map((l) => l.id)]") == [['kit-badge'], ['kit-look']], p.evaluate("[__hatch.plugins.components.all().map((c) => c.name), __hatch.plugins.looks.all().map((l) => l.id)]"))
    p.evaluate("async () => { await __hatch.state.vault.fs.writeText('Kit badge.md', '# Badge\\n\\n```kit-badge\\ntext: From a plugin\\n```\\n'); await __hatch.loadVault(__hatch.state.vault.fs, __hatch.state.vaultName, __hatch.state.vaultLocation); await __hatch.plugins.setEnabled('sitekit', true) }")
    p.wait_for_timeout(1200)
    p.evaluate("__hatch.open('Kit badge.md')"); p.wait_for_timeout(1200)
    check('its component draws in a note', p.locator('.h-editor .badge').count() > 0 and 'From a plugin' in p.locator('.h-editor .badge').first.inner_text(), p.locator('.h-editor').inner_text()[:300])

    check('no page errors', not errors, '; '.join(errors))
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
