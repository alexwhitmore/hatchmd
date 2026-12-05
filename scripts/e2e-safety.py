"""Data-safety checks from code review 1 (C1, H1, H2, H3).

Usage: python3 scripts/e2e-safety.py <url>
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

disk = lambda p, path: p.evaluate('p => __hatch.state.vault.fs.readText(p).catch(() => null)', path)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1'); p.wait_for_timeout(400)

    # H2: an agent appends while the user is typing
    p.evaluate("__hatch.open('Obsidian.md')"); p.wait_for_timeout(400)
    p.click('.h-editor h1'); p.keyboard.press('End'); p.keyboard.type(' (edited)')
    p.evaluate("async () => { const fs = __hatch.state.vault.fs; const t = await fs.readText('Obsidian.md'); await fs.writeText('Obsidian.md', t + '\\n- appended by an agent\\n') }")
    p.keyboard.type(' more')
    p.wait_for_timeout(900)
    t = disk(p, 'Obsidian.md')
    check('agent append survives a concurrent edit', 'appended by an agent' in t and '# Obsidian (edited) more' in t, t)

    # H2: an outside edit to an untouched open note is picked up
    p.evaluate("async () => { const fs = __hatch.state.vault.fs; await fs.writeText('Obsidian.md', '# Obsidian\\n\\nChanged outside.\\n') }")
    p.evaluate("dispatchEvent(new Event('focus'))"); p.wait_for_timeout(600)
    check('outside edit reloads the open note', 'Changed outside.' in p.inner_text('.h-editor'), p.inner_text('.h-editor')[:80])

    # H1: rename with a pending save
    p.click('.h-editor h1'); p.keyboard.press('End'); p.keyboard.type(' typed-before-rename')
    p.evaluate("__hatch.renameNote('Obsidian.md', 'Obsidian notes')"); p.wait_for_timeout(900)
    new = disk(p, 'Obsidian notes.md'); old = disk(p, 'Obsidian.md')
    check('rename keeps pending edits in the new file', new is not None and 'typed-before-rename' in new, str(new))
    check('rename leaves no stale copy behind', old is None, str(old))
    p.keyboard.type(' after')
    p.wait_for_timeout(800)
    check('edits after rename go to the new file', 'after' in (disk(p, 'Obsidian notes.md') or '') and disk(p, 'Obsidian.md') is None)

    # Delete with a pending save does not resurrect the file
    p.keyboard.type(' x')
    p.evaluate("__hatch.deleteNote('Obsidian notes.md')"); p.wait_for_timeout(900)
    check('delete with a pending save stays deleted', disk(p, 'Obsidian notes.md') is None)

    # C1: switching vaults never writes the old editor into the new vault
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(400)
    p.click('.h-editor h1'); p.keyboard.press('End'); p.keyboard.type(' unsaved')
    p.evaluate("""async () => {
      const Mem = window.__hatchMemoryFS
      window.__fs2 = new Mem({ 'Welcome.md': '# Other vault welcome\\n\\nKeep me.\\n', 'Two.md': '# Two\\n' })
      await __hatch.loadVault(window.__fs2, 'Other', 'other')
    }""")
    p.wait_for_timeout(900)
    other = p.evaluate("window.__fs2.readText('Welcome.md')")
    check('vault switch does not overwrite the new vault', other == '# Other vault welcome\n\nKeep me.\n', repr(other))
    check('the new vault opens', 'Other vault welcome' in p.inner_text('.h-editor'))

    # H3: a failed write is retried, not dropped
    p.evaluate("""() => {
      const fs = __hatch.state.vault.fs
      const real = fs.writeText.bind(fs); let fails = 2
      fs.writeText = async (path, t) => { if (fails-- > 0) throw new Error('disk busy'); return real(path, t) }
    }""")
    p.click('.h-editor h1'); p.keyboard.press('End'); p.keyboard.type(' retried')
    p.wait_for_timeout(4500)
    check('failed save is retried until it lands', 'retried' in p.evaluate("window.__fs2.readText('Welcome.md')"))

    check('no page errors', not errors, '; '.join(errors))
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
