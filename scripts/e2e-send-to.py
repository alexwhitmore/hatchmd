"""Send to AI: from the selection toolbar, the note's actions, the palette and Mod-Shift-J; the prompt each assistant gets; the clipboard for long notes and Gemini; Settings, AI; feature off; keyboard; phone.

No assistant is opened. window.open is recorded instead, and app links (claude-cli://) are caught as they are clicked.

Usage: python3 scripts/e2e-send-to.py <url> [screenshot-dir]
"""
import sys
import time
from urllib.parse import parse_qs, urlparse
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
WORDS = 'plain Markdown file'
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:400]}]'))
    if not ok: failures.append(name)
def wait_true(page, js, seconds=8):
    end = time.time() + seconds
    while time.time() < end:
        if page.evaluate(js): return True
        page.wait_for_timeout(100)
    raise TimeoutError(js)

# What the page tried to open: web links through window.open, app links as clicked anchors
RECORD = """
window.__opened = []
window.open = (url) => { window.__opened.push(String(url)); return null }
const click = HTMLAnchorElement.prototype.click
HTMLAnchorElement.prototype.click = function () { if (!/^https?:/.test(this.href)) { window.__opened.push(this.href); return } return click.call(this) }
"""
SELECT = """(words) => {
  const ed = document.querySelector('.h-editor')
  const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const at = n.textContent.indexOf(words)
    if (at < 0) continue
    ed.focus()
    const r = document.createRange()
    r.setStart(n, at); r.setEnd(n, at + words.length)
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r)
    return true
  }
  return false
}"""
BAR = '.h-bubble:not([hidden])'
MENU = '.h-menu[aria-label^="Send"]'

def opened(p): return p.evaluate('window.__opened')
def rows(p): return p.locator(f'{MENU} [role=menuitem]').all_inner_texts()
def pick(p, name):
    p.locator(MENU).get_by_role('menuitem', name=name, exact=True).click()
    p.wait_for_timeout(200)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}, device_scale_factor=2, permissions=['clipboard-read', 'clipboard-write'])
    ctx.add_init_script(RECORD)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor')
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(300)

    # -- across blocks: a few lines of notes, and a press that never got its mouseup
    p.evaluate("""() => {
      const ps = document.querySelectorAll('.h-editor p')
      const a = ps[0].firstChild, b = ps[1].firstChild
      document.querySelector('.h-editor').focus()
      const r = document.createRange(); r.setStart(a, 0); r.setEnd(b, 5)
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r)
    }""")
    p.wait_for_timeout(300)
    across = p.locator(BAR).get_by_role('button').evaluate_all('(bs) => bs.map((b) => b.getAttribute("aria-label"))') if p.locator(BAR).count() else []
    check('selecting across paragraphs shows the toolbar, with Send to AI but not Ask AI (it rewrites one block)', 'Send to AI' in across and 'Bold' in across and 'Ask AI' not in across, across)
    p.evaluate("document.querySelector('.h-editor').dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }))")
    p.evaluate("document.dispatchEvent(new Event('dragend'))")
    assert p.evaluate(SELECT, WORDS)
    p.wait_for_timeout(300)
    check('a press that ended in a drag, with no mouseup, does not keep the toolbar hidden', p.locator(BAR).count() == 1)
    p.locator('.h-editor').click(); p.wait_for_timeout(150)

    # -- from the selection toolbar
    assert p.evaluate(SELECT, WORDS)
    p.wait_for_selector(BAR)
    labels = p.locator(BAR).get_by_role('button').evaluate_all('(bs) => bs.map((b) => b.getAttribute("aria-label"))')
    check('the toolbar has Send to AI right after Ask AI', labels[:2] == ['Ask AI', 'Send to AI'], labels)
    p.locator(BAR).get_by_role('button', name='Send to AI').click()
    p.wait_for_selector(MENU)
    names = rows(p)
    check('the menu lists chats, then copy, chat and settings', names[:4] == ['Claude', 'ChatGPT', 'Grok', 'Gemini'] and 'Copy for any AI' in names and 'Choose assistants' in names, names)
    check('a browser lists no desktop-app-only assistant', 'Claude app' not in names, names)
    check('the menu is labelled for the selection', p.locator(MENU).get_attribute('aria-label') == 'Send selection to AI')
    if SHOTS: p.screenshot(path=f'{SHOTS}/send-to-menu.png')
    pick(p, 'ChatGPT')
    urls = opened(p)
    check('ChatGPT opens with the prompt in its box', len(urls) == 1 and urls[0].startswith('https://chatgpt.com/?prompt='), urls)
    prompt = parse_qs(urlparse(urls[-1]).query)['prompt'][0]
    check('the prompt quotes the selected words and carries the note', f'> {WORDS}' in prompt and 'The note, for context' in prompt and '"Welcome"' in prompt, prompt[:400])
    check('and says how to write back with Hatch tools', 'append_to_note' in prompt and 'Welcome.md' in prompt)

    # -- last used comes first, from the note's actions
    p.locator('.h-editor').click()
    p.get_by_role('button', name='Note actions').click()
    p.locator('.h-menu').get_by_role('menuitem', name='Send to AI').click()
    p.wait_for_selector(MENU)
    check('the assistant used last comes first', rows(p)[0] == 'ChatGPT', rows(p))
    check('the note menu sends the whole note', p.locator(MENU).get_attribute('aria-label') == 'Send note to AI')
    pick(p, 'Gemini')
    clip = p.evaluate('navigator.clipboard.readText()')
    check('Gemini has no link that fills its box, so the prompt is copied and Gemini opens', opened(p)[-1] == 'https://gemini.google.com/app' and '"Welcome"' in clip, (opened(p)[-1], clip[:100]))
    check('and Hatch says to paste it', 'Paste it into Gemini' in p.inner_text('.h-toasts'), p.inner_text('.h-toasts'))

    # -- by keyboard: Mod-Shift-J, search, Enter
    p.locator('.h-editor').click()
    p.keyboard.press('Control+Shift+J')
    p.wait_for_selector(MENU)
    p.keyboard.type('copy')
    p.keyboard.press('Enter'); p.wait_for_timeout(200)
    clip = p.evaluate('navigator.clipboard.readText()')
    check('Ctrl+Shift+J, typing and Enter copy the prompt for any AI', '"Welcome"' in clip and p.locator(MENU).count() == 0, clip[:100])

    # -- palette
    p.evaluate("__hatch.openPalette('>Send to AI')"); p.wait_for_timeout(300)
    p.keyboard.press('Enter'); p.wait_for_selector(MENU)
    check('the palette opens it too', p.locator(MENU).count() == 1)
    p.keyboard.press('Escape'); p.wait_for_timeout(150)

    # -- a long note: cut for the link, the whole prompt copied
    p.evaluate("(t) => __hatch.state.vault.write('Long.md', t)", '# Long\n\n' + ('A sentence about the cabin. ' * 600))
    p.evaluate("__hatch.open('Long.md')"); p.wait_for_timeout(400)
    p.keyboard.press('Control+Shift+J'); p.wait_for_selector(MENU)
    pick(p, 'Grok')
    link = opened(p)[-1]
    q = parse_qs(urlparse(link).query)['q'][0]
    clip = p.evaluate('navigator.clipboard.readText()')
    check('a long note is cut to fit the link', link.startswith('https://grok.com/?q=') and len(q) <= 6000 and 'on my clipboard' in q, len(q))
    check('and the whole prompt is on the clipboard', len(clip) > 15000, len(clip))

    # -- Settings: hide one, add your own
    p.evaluate("__hatch.openSettings('ai')"); p.wait_for_selector('.h-send-to-row')
    p.locator('.h-send-to-row', has_text='Grok').get_by_role('switch').click()
    p.get_by_label('Another assistant').fill('Le Chat')
    p.get_by_label('Its link').fill('https://chat.example.com/?q={prompt}')
    p.get_by_label('Its link').blur(); p.wait_for_timeout(150)
    if SHOTS: p.screenshot(path=f'{SHOTS}/send-to-settings.png')
    p.keyboard.press('Escape'); p.wait_for_timeout(200)
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(300)
    p.keyboard.press('Control+Shift+J'); p.wait_for_selector(MENU)
    names = rows(p)
    check('a hidden assistant leaves the menu, and your own joins it', 'Grok' not in names and 'Le Chat' in names, names)
    pick(p, 'Le Chat')
    check('your own link gets the prompt', opened(p)[-1].startswith('https://chat.example.com/?q='), opened(p)[-1])
    p.evaluate("__hatch.openSettings('ai')"); p.wait_for_selector('.h-send-to-row')
    p.get_by_label('Its link').fill('javascript:alert({prompt})')
    p.get_by_label('Its link').blur(); p.wait_for_timeout(200)
    check('a link that is not a web address is refused', 'https://' in p.inner_text('.h-toasts'), p.inner_text('.h-toasts'))
    p.keyboard.press('Escape'); p.wait_for_timeout(200)

    # -- AI turned off
    p.evaluate("__hatch.features.set({ ai: false })"); p.wait_for_timeout(200)
    assert p.evaluate(SELECT, 'in a folder'); p.wait_for_selector(BAR)
    check('with AI turned off there is no Send to AI in the toolbar', p.locator(BAR).get_by_role('button', name='Send to AI').count() == 0)
    p.evaluate("__hatch.features.set({ ai: true })")
    check('no page errors', not errors, errors)

    # -- an agent on the desktop: its folder and its link
    p.evaluate("""() => { __hatch.platform.kind = 'desktop'; __hatch.platform.os = 'mac'; __hatch.platform.openApp = (u) => window.__opened.push('app:' + u); __hatch.set({ vaultLocation: '/Users/sam/Notes' }) }""")
    p.locator('.h-editor').click()
    p.keyboard.press('Control+Shift+J'); p.wait_for_selector(MENU)
    names = rows(p)
    check('the desktop app lists the agents', all(n in names for n in ['Claude Code', 'Codex', 'Cursor']), names)
    pick(p, 'Claude Code')
    link = opened(p)[-1]
    check('Claude Code opens through the app channel, in the vault folder', link.startswith('app:claude-cli://open?cwd=%2FUsers%2Fsam%2FNotes&q='), link)
    q = parse_qs(urlparse(link[4:]).query)['q'][0]
    check('it gets the path to read, not the note text', 'Welcome.md in this folder' in q and 'The note, for context' not in q and 'From Claude Code' in q, q)
    b.close()

    # -- phone: no app assistants, menu fits
    pw2 = launch(pw, args=['--no-sandbox'])
    phone = pw2.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2, user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')
    phone.add_init_script(RECORD)
    q = phone.new_page()
    q.goto(URL); q.wait_for_selector('.h-editor')
    q.evaluate("__hatch.open('Welcome.md')"); q.wait_for_timeout(300)
    q.get_by_role('button', name='Note actions').tap()
    q.locator('.h-menu').get_by_role('menuitem', name='Send to AI').tap()
    q.wait_for_selector(MENU)
    names = rows(q)
    check('a phone lists no apps it cannot open', 'Claude Code' not in names and 'Cursor' not in names, names)
    check('the menu fits the screen', q.evaluate(f"(() => {{ const r = document.querySelector('{MENU}').getBoundingClientRect(); return r.left >= 0 && r.right <= 390 }})()"))
    if SHOTS: q.screenshot(path=f'{SHOTS}/send-to-phone.png')
    pw2.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
