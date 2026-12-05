"""Comments on notes: comment on selected text, reply, resolve, delete, by keyboard too. Comments follow a renamed
note, come back with a deleted one, and are merged with changes made to the file from another device.

Usage: python3 scripts/e2e-comments.py <url> [screenshot-dir]
"""
import json
import os
import sys
import time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def wait_true(page, js, seconds):
    """Poll an async check until it's true. (wait_for_function treats a pending promise as true.)"""
    end = time.time() + seconds
    while time.time() < end:
        if page.evaluate(js): return True
        page.wait_for_timeout(200)
    raise TimeoutError(js)
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

FILE = '.hatch/comments/Welcome.md.json'
READ = "__hatch.state.vault.fs.readText('%s').then(t => JSON.parse(t)).catch(() => null)"
THREAD = '.h-comments-list .h-comment-thread'

def select_word(p, word):
    """Select the first copy of a word in the note, the way a double click would"""
    p.evaluate("""(word) => {
      const ed = __hatch.editor
      let from = -1
      ed.view.state.doc.descendants((n, pos) => { if (from < 0 && n.isText && n.text.includes(word)) from = pos + n.text.indexOf(word) })
      const S = ed.view.state.selection.constructor
      ed.view.focus()
      ed.view.dispatch(ed.view.state.tr.setSelection(S.create(ed.view.state.doc, from, from + word.length)))
    }""", word)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1360, 'height': 900}, device_scale_factor=2)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(400)
    original = p.evaluate("__hatch.state.vault.read('Welcome.md')")
    word = p.evaluate("__hatch.editor.view.state.doc.textContent.match(/[A-Za-z]{6,}/g).find((w, i, all) => all.indexOf(w) === all.lastIndexOf(w))")

    # the empty panel says how to add one, with the shortcut
    p.evaluate("__hatch.togglePanel('comments:comments')"); p.wait_for_selector('.h-comments-empty')
    hint = ' '.join(p.inner_text('.h-comments-empty').split())
    check('the empty panel names the shortcut', 'No comments yet' in hint and 'Ctrl' in hint and 'Alt' in hint and 'M' in hint and p.locator('.h-comments-empty kbd').count() >= 1, hint)
    if SHOTS: p.screenshot(path=f'{SHOTS}/49-comments-empty.png')

    # the selection toolbar offers Comment, and the panel opens on a box to write in
    select_word(p, word)
    p.wait_for_selector('.h-bubble:not([hidden])')
    check('the selection toolbar has a Comment button', p.locator('.h-bubble button[aria-label="Comment"]').is_visible())
    if SHOTS: p.screenshot(path=f'{SHOTS}/50-comments-toolbar.png')
    p.locator('.h-bubble button[aria-label="Comment"]').click()
    p.wait_for_selector('.h-comment-draft')
    check('the panel opens on Comments', p.locator('.h-rightpanel-title').inner_text() == 'Comments')
    check('the new comment shows the selected text', word in p.inner_text('.h-comment-draft .h-comment-quote'))
    check('the comment box has focus', p.evaluate("document.activeElement?.getAttribute('aria-label')") == 'Comment')
    check('the text being commented on is highlighted', p.locator('.h-editor .h-comment-mark.is-active').inner_text() == word)
    p.keyboard.type('Is this still right?')
    if SHOTS: p.screenshot(path=f'{SHOTS}/51-comments-draft.png')
    p.keyboard.press('Control+Enter')
    p.wait_for_selector(THREAD)
    wait_true(p, f"({READ % FILE}).then(f => !!f && f.threads.length === 1)", 8)
    saved = p.evaluate(READ % FILE)
    t = saved['threads'][0]
    check('the comment is saved beside the note', saved['version'] == 1 and t['anchor']['quote'] == word and t['resolved'] is False and t['messages'][0]['text'] == 'Is this still right?' and t['messages'][0]['author'] == 'You', json.dumps(saved))
    check('the anchor keeps text around the quote', len(t['anchor']['prefix']) + len(t['anchor']['suffix']) > 0, json.dumps(t['anchor']))
    check('the note itself is unchanged', p.evaluate("__hatch.state.vault.read('Welcome.md')") == original)
    check('comments are not notes', p.evaluate("__hatch.state.vault.allNotes().every(n => !n.path.includes('.hatch')) && __hatch.state.vault.allFiles().every(f => !f.includes('.hatch'))"))

    # reply
    p.locator(f'{THREAD} textarea[aria-label^="Reply"]').fill('Yes, checked today.')
    p.locator(f'{THREAD} button:has-text("Reply")').click()
    wait_true(p, f"({READ % FILE}).then(f => !!f && f.threads[0].messages.length === 2)", 8)
    check('a reply joins the thread', p.locator(f'{THREAD} .h-comment-message').count() == 2)
    if SHOTS: p.screenshot(path=f'{SHOTS}/52-comments-thread.png')

    # clicking the highlight picks the thread, clicking the thread goes to the text
    p.evaluate("__hatch.togglePanel('comments:comments')"); p.wait_for_timeout(200)
    p.locator('.h-editor .h-comment-mark').first.click()
    p.wait_for_selector(f'{THREAD}.is-active')
    check('clicking a highlight opens its thread', p.locator('.h-rightpanel-title').inner_text() == 'Comments')
    p.locator(f'{THREAD} .h-comment-quote').click(); p.wait_for_timeout(300)
    check('the thread in view is marked in the note', p.locator('.h-editor .h-comment-mark.is-active').count() == 1)

    # the highlight follows edits, and a thread whose text is gone is detached
    p.evaluate("__hatch.editor.focus('start')"); p.keyboard.type('Moved down. ')
    p.wait_for_timeout(600)
    check('the highlight stays on its text after an edit', p.locator('.h-editor .h-comment-mark').first.inner_text() == word)
    select_word(p, word); p.keyboard.press('Backspace'); p.wait_for_timeout(700)
    check('a thread whose text was deleted is detached', 'Detached' in p.inner_text(THREAD) and p.locator('.h-editor .h-comment-mark').count() == 0, p.inner_text(THREAD))
    if SHOTS: p.screenshot(path=f'{SHOTS}/53-comments-detached.png')
    p.keyboard.press('Control+z'); p.wait_for_timeout(700)
    check('it attaches again when the text comes back', 'Detached' not in p.inner_text(THREAD) and p.locator('.h-editor .h-comment-mark').count() == 1)

    # the palette command and the hotkey
    select_word(p, word)
    p.evaluate("__hatch.openPalette('>Add comment')"); p.wait_for_selector('.h-palette, [role="listbox"]'); p.keyboard.press('Enter')
    p.wait_for_selector('.h-comment-draft')
    check('Add comment in the palette starts a comment', word in p.inner_text('.h-comment-draft'))
    p.keyboard.press('Escape'); p.wait_for_timeout(200)
    check('Escape cancels it', p.locator('.h-comment-draft').count() == 0)
    select_word(p, word); p.keyboard.press('Control+Alt+m')
    p.wait_for_selector('.h-comment-draft')
    check('Ctrl+Alt+M starts a comment', True)
    p.keyboard.type('Second thread'); p.locator('.h-comment-draft button:has-text("Comment")').click()
    wait_true(p, f"({READ % FILE}).then(f => !!f && f.threads.length === 2)", 8)

    # resolve, show resolved, reopen
    first = p.locator(THREAD).first
    first.get_by_role('button', name='Resolve').click(); p.wait_for_timeout(300)
    check('a resolved thread leaves the list', p.locator(THREAD).count() == 1, p.locator(THREAD).count())
    check('the count says so', '1 open, 1 resolved' in p.inner_text('.h-comments-count'), p.inner_text('.h-comments-count'))
    p.get_by_role('switch', name='Show resolved').click(); p.wait_for_timeout(200)
    check('Show resolved brings it back', p.locator(THREAD).count() == 2 and p.locator(f'{THREAD}.is-resolved').count() == 1)
    if SHOTS: p.screenshot(path=f'{SHOTS}/54-comments-resolved.png')
    p.locator(f'{THREAD}.is-resolved').get_by_role('button', name='Reopen').click(); p.wait_for_timeout(300)
    check('Reopen makes it open again', p.locator(f'{THREAD}.is-resolved').count() == 0)
    p.get_by_role('switch', name='Show resolved').click()

    # by keyboard: each thread is a button named after its text, Enter goes to the text, Tab moves on to the reply box
    p.evaluate("__hatch.editor.focus('start')"); p.wait_for_timeout(200)
    named = p.locator(THREAD).nth(1).get_by_role('button', name=f'Comment on “{word}”. Go to this text in the note')
    check('a thread is named after the text it is about', named.count() == 1, p.locator(f'{THREAD} .h-comment-quote').nth(1).get_attribute('aria-label'))
    check('thread controls say which thread they belong to', word in (p.locator(f'{THREAD} textarea').nth(1).get_attribute('aria-label') or '') and word in (p.locator(THREAD).nth(1).get_by_role('button', name='Delete thread').get_attribute('aria-label') or ''))
    p.locator(f'{THREAD} .h-comment-quote').first.click(); p.wait_for_timeout(200)
    named.focus(); p.keyboard.press('Enter'); p.wait_for_timeout(300)
    check('Enter on a thread goes to its text', 'is-active' in p.locator(THREAD).nth(1).get_attribute('class') and p.locator('.h-editor .h-comment-mark.is-active').count() >= 1)
    check('focus stays in the panel', p.evaluate("document.activeElement?.classList.contains('h-comment-quote')"))
    p.keyboard.press('Tab')
    check('Tab moves on to the reply box', (p.evaluate("document.activeElement?.getAttribute('aria-label')") or '').startswith('Reply to'))

    # comments move with a renamed note
    p.evaluate("__hatch.renameNote('Welcome.md', 'Hello there')")
    wait_true(p, f"({READ % '.hatch/comments/Hello there.md.json'}).then(f => !!f && f.threads.length === 2)", 8)
    check('renaming a note moves its comments', p.evaluate(f"({READ % FILE}).then(f => f === null)"))
    check('the panel keeps showing them', p.locator(THREAD).count() == 2, p.locator(THREAD).count())
    p.locator(f'{THREAD} textarea[aria-label^="Reply"]').first.fill('After the rename'); p.keyboard.press('Control+Enter')
    wait_true(p, f"({READ % '.hatch/comments/Hello there.md.json'}).then(f => !!f && f.threads.some(t => t.messages.some(m => m.text === 'After the rename')))", 8)
    check('new replies go to the moved file', p.evaluate(f"({READ % FILE}).then(f => f === null)"))

    # another note has its own comments, and coming back finds them again
    other = p.evaluate("__hatch.state.vault.allNotes().find(n => n.path !== 'Hello there.md').path")
    p.evaluate(f"__hatch.open({json.dumps(other)})"); p.wait_for_timeout(600)
    check('another note starts with no comments', p.locator(THREAD).count() == 0 and p.locator('.h-editor .h-comment-mark').count() == 0)
    p.evaluate("__hatch.open('Hello there.md')")
    p.wait_for_selector(THREAD)
    p.wait_for_selector('.h-editor .h-comment-mark')
    check('opening the note again finds its comments', p.locator(THREAD).count() == 2 and 'Detached' not in p.inner_text('.h-comments-list'))

    # a comment being written waits while another note is open
    select_word(p, word); p.keyboard.press('Control+Alt+m')
    p.wait_for_selector('.h-comment-draft'); p.keyboard.type('Half written')
    p.evaluate(f"__hatch.open({json.dumps(other)})"); p.wait_for_timeout(600)
    check('the other note does not show it', p.locator('.h-comment-draft').count() == 0)
    p.evaluate("__hatch.open('Hello there.md')")
    p.wait_for_selector('.h-comment-draft')
    check('a comment being written is still there when its note opens again', p.locator('.h-comment-draft textarea').input_value() == 'Half written' and word in p.inner_text('.h-comment-draft .h-comment-quote'), p.locator('.h-comment-draft textarea').input_value())
    check('it does not take focus from the note', p.evaluate("document.activeElement?.getAttribute('aria-label')") != 'Comment')
    p.locator('.h-comment-draft textarea').focus(); p.keyboard.press('Escape'); p.wait_for_timeout(200)
    p.evaluate(f"__hatch.open({json.dumps(other)})"); p.wait_for_timeout(400)
    p.evaluate("__hatch.open('Hello there.md')"); p.wait_for_selector(THREAD)
    check('a cancelled one does not come back', p.locator('.h-comment-draft').count() == 0)
    p.locator(f'{THREAD} textarea[aria-label^="Reply"]').first.fill('Half a reply')
    p.evaluate(f"__hatch.open({json.dumps(other)})"); p.wait_for_timeout(400)
    p.evaluate("__hatch.open('Hello there.md')"); p.wait_for_selector(THREAD)
    check('a reply being written waits too', p.locator(f'{THREAD} textarea[aria-label^="Reply"]').first.input_value() == 'Half a reply')
    p.locator(f'{THREAD} textarea[aria-label^="Reply"]').first.fill('')

    # comments written on another device while the note is open are kept
    MOVED = '.hatch/comments/Hello there.md.json'
    REMOTE = """(async (change) => {
      const fs = __hatch.state.vault.fs
      const f = JSON.parse(await fs.readText('%s'))
      if (change === 'add') f.threads.push({ id: 'remote1', anchor: { quote: 'Moved down', prefix: '', suffix: '' }, resolved: false, messages: [{ id: 'rm1', author: 'Sam', at: new Date().toISOString(), text: 'From another device' }] })
      if (change === 'reply') f.threads.find(t => t.id === 'remote1').messages.push({ id: 'rm2', author: 'Sam', at: new Date().toISOString(), text: 'And one more' })
      if (change === 'delete') f.threads = f.threads.filter(t => t.id !== 'remote1')
      await fs.writeText('%s', JSON.stringify(f))
    })""" % (MOVED, MOVED)
    p.evaluate(f"{REMOTE}('add')")
    p.locator(f'{THREAD} textarea[aria-label^="Reply"]').first.fill('Written here meanwhile'); p.keyboard.press('Control+Enter')
    wait_true(p, f"({READ % MOVED}).then(f => !!f && f.threads.some(t => t.messages.some(m => m.text === 'Written here meanwhile')))", 8)
    merged = p.evaluate(READ % MOVED)
    check('saving keeps a thread that arrived from another device', any(t['id'] == 'remote1' for t in merged['threads']) and len(merged['threads']) == 3, json.dumps(merged)[:300])
    p.wait_for_selector(f'{THREAD}[data-thread="remote1"]')
    check('and the panel shows it', 'From another device' in p.inner_text(f'{THREAD}[data-thread="remote1"]'))
    p.evaluate(f"{REMOTE}('reply')"); p.evaluate("__hatch.comments.diskChanged()")
    wait_true(p, "document.querySelector('[data-thread=\"remote1\"]')?.innerText.includes('And one more') ?? false", 8)
    check('a change to the file shows without reopening the note', True)
    p.evaluate(f"{REMOTE}('delete')"); p.evaluate("__hatch.comments.diskChanged()")
    wait_true(p, "!document.querySelector('[data-thread=\"remote1\"]')", 8)
    p.locator(f'{THREAD} textarea[aria-label^="Reply"]').first.fill('After it was deleted there'); p.keyboard.press('Control+Enter')
    wait_true(p, f"({READ % MOVED}).then(f => !!f && f.threads.some(t => t.messages.some(m => m.text === 'After it was deleted there')))", 8)
    check('a thread deleted on another device stays deleted', all(t['id'] != 'remote1' for t in p.evaluate(READ % MOVED)['threads']) and p.locator(THREAD).count() == 2)

    # dark and phone
    if SHOTS:
        p.evaluate("__hatch.setTheme('hatch-dark')"); p.wait_for_timeout(300)
        p.locator(f'{THREAD} .h-comment-quote').first.click(); p.wait_for_timeout(400)
        p.screenshot(path=f'{SHOTS}/55-comments-dark.png')
        p.set_viewport_size({'width': 390, 'height': 800}); p.wait_for_timeout(400)
        p.screenshot(path=f'{SHOTS}/56-comments-phone-dark.png')
        p.evaluate("__hatch.setTheme('hatch-light')"); p.wait_for_timeout(300)
        p.screenshot(path=f'{SHOTS}/57-comments-phone.png')
        p.set_viewport_size({'width': 1360, 'height': 900}); p.wait_for_timeout(300)

    # delete a thread, with a question first
    p.locator(THREAD).first.get_by_role('button', name='Delete thread').click()
    p.wait_for_selector('dialog[open]')
    if SHOTS: p.screenshot(path=f'{SHOTS}/58-comments-delete.png')
    p.locator('dialog[open]').get_by_role('button', name='Cancel').click(); p.wait_for_timeout(200)
    check('Cancel keeps the thread', p.locator(THREAD).count() == 2)
    p.locator(THREAD).first.get_by_role('button', name='Delete thread').click()
    p.locator('dialog[open]').get_by_role('button', name='Delete').click()
    wait_true(p, f"({READ % '.hatch/comments/Hello there.md.json'}).then(f => !!f && f.threads.length === 1)", 8)
    check('Delete removes the thread', p.locator(THREAD).count() == 1)

    # deleting the note sets its comments aside, and History brings both back
    KEPT = '.hatch/comments/.deleted/Hello there.md.json'
    p.evaluate("__hatch.deleteNote('Hello there.md')")
    wait_true(p, f"({READ % '.hatch/comments/Hello there.md.json'}).then(f => f === null)", 8)
    wait_true(p, f"({READ % KEPT}).then(f => !!f && f.threads.length === 1)", 8)
    check('deleting a note keeps its comments aside', True)
    p.evaluate("__hatch.togglePanel('history:history')")
    p.wait_for_selector('.h-history-deleted .h-history-item', timeout=8000)
    p.locator('.h-history-deleted .h-history-item', has_text='Hello there').click()
    p.get_by_role('button', name='Bring back this note').click()
    wait_true(p, "__hatch.state.activePath === 'Hello there.md'", 8)
    wait_true(p, f"({READ % '.hatch/comments/Hello there.md.json'}).then(f => !!f && f.threads.length === 1)", 8)
    check('bringing the note back brings its comments back', p.evaluate(f"({READ % KEPT}).then(f => f === null)"))
    p.evaluate("__hatch.togglePanel('comments:comments')")
    p.wait_for_selector(THREAD)
    check('and the panel shows them', p.locator(THREAD).count() == 1)

    check('no page errors', not errors, errors)
    b.close()

print(f"\n{len(failures)} failed" if failures else '\nall passed')
sys.exit(1 if failures else 0)
