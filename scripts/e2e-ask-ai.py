"""Ask AI in the selection toolbar: ask, watch the answer arrive, Replace, Insert below, Undo, Stop, Escape, no key, keyboard only, feature off, phone.

No real service is called. Requests to api.anthropic.com are answered here, as server-sent events.

Usage: python3 scripts/e2e-ask-ai.py <url> [screenshot-dir]
"""
import json
import sys
import time
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
KEY = 'sk-ant-e2e-not-a-real-key'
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

CORS = {'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*'}
def ev(name, data): return f'event: {name}\ndata: {json.dumps(data)}\n\n'
def answer(text):
    out = ev('message_start', {'type': 'message_start', 'message': {'id': 'msg_e2e'}})
    out += ev('content_block_start', {'type': 'content_block_start', 'index': 0, 'content_block': {'type': 'text', 'text': ''}})
    for i in range(0, len(text), 5):
        out += ev('content_block_delta', {'type': 'content_block_delta', 'index': 0, 'delta': {'type': 'text_delta', 'text': text[i:i + 5]}})
    out += ev('content_block_stop', {'type': 'content_block_stop', 'index': 0})
    return out + ev('message_delta', {'type': 'message_delta', 'delta': {'stop_reason': 'end_turn'}}) + ev('message_stop', {'type': 'message_stop'})

class Fake:
    """Anthropic, as far as the app can tell"""
    def __init__(self):
        self.requests = []
        self.held = []
    def messages(self, route):
        req = route.request
        if req.method == 'OPTIONS': return route.fulfill(status=204, headers=CORS)
        body = json.loads(req.post_data)
        self.requests.append(body)
        asked = body['messages'][-1]['content']
        if 'wait forever' in asked:
            self.held.append(route)
            return
        text = 'plain text file' if 'shorter' in asked.lower() else '**plain** Markdown file'
        if 'two lines' in asked: text = 'A new line.\n\nAnd another.'
        route.fulfill(status=200, headers={**CORS, 'content-type': 'text/event-stream'}, body=answer(text))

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
NOTE_TEXT = "document.querySelector('.h-editor').innerText"
BAR = '.h-bubble:not([hidden])'

def select(p, words=WORDS):
    assert p.evaluate(SELECT, words), words
    p.wait_for_selector(BAR)

def open_ai(p):
    p.locator(BAR).get_by_role('button', name='Ask AI').click()
    p.wait_for_selector('.h-bubble-ai')

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1280, 'height': 800}, device_scale_factor=2)
    fake = Fake()
    ctx.route('https://api.anthropic.com/v1/messages', fake.messages)
    p = ctx.new_page()
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(300)

    # -- the button
    select(p)
    buttons = p.locator(BAR).get_by_role('button')
    check('the selection toolbar starts with Ask AI', buttons.first.get_attribute('aria-label') == 'Ask AI', buttons.first.get_attribute('aria-label'))
    open_ai(p)
    check('the field to ask has the focus', p.evaluate("document.activeElement.getAttribute('aria-label')") == 'Ask AI to change the selected text')
    picks = p.locator('.h-bubble-ai-picks [role=menuitem]')
    check('it offers a few one-press asks', picks.all_inner_texts() == ['Improve writing', 'Fix spelling and grammar', 'Make shorter', 'Make simpler'], picks.all_inner_texts())
    check('the text it is about stays marked', p.locator('.h-editor .h-ai-picked').inner_text() == WORDS)
    if SHOTS: p.screenshot(path=f'{SHOTS}/ask-ai-open.png')

    # -- no key
    picks.nth(2).click()
    p.wait_for_selector('.h-bubble-ai .h-bubble-note:not([hidden])')
    check('without a key it says where to add one', 'Settings, AI' in p.inner_text('.h-bubble-ai .h-bubble-note'), p.inner_text('.h-bubble-ai .h-bubble-note'))
    check('and nothing was sent', len(fake.requests) == 0)
    p.keyboard.press('Escape')
    check('Escape closes it and leaves the text as it was', p.locator('.h-bubble-ai').count() == 0 and WORDS in p.evaluate(NOTE_TEXT))

    # -- ask, then Replace
    p.evaluate("(k) => __hatch.ai.config.setKey('anthropic', k)", KEY)
    before = p.evaluate(NOTE_TEXT)
    select(p); open_ai(p)
    p.keyboard.type('Make it shorter')
    p.keyboard.press('Enter')
    p.wait_for_selector('.h-bubble-ai-actions:not([hidden])')
    check('the answer shows under the field', p.inner_text('.h-bubble-ai-out') == 'plain text file', p.inner_text('.h-bubble-ai-out'))
    check('the note has not changed yet', p.evaluate(NOTE_TEXT) == before)
    check('Replace has the focus, so Enter takes it', p.evaluate("document.activeElement.textContent") == 'Replace')
    sent = fake.requests[-1]
    prompt = sent['messages'][0]['content']
    check('only the passage, its neighbours, the note name and the ask are sent', f'<passage>\n{WORDS}\n</passage>' in prompt and 'Note: Welcome' in prompt and 'What to do: Make it shorter' in prompt and 'Agents can' not in prompt, prompt)
    check('with no tools', 'tools' not in sent, list(sent))
    if SHOTS: p.screenshot(path=f'{SHOTS}/ask-ai-answer.png')
    p.keyboard.press('Enter')
    p.wait_for_timeout(200)
    after = p.evaluate(NOTE_TEXT)
    check('Replace puts the new words in place of the old', 'plain text file' in after and WORDS not in after, after[:300])
    check('and the panel goes', p.locator('.h-bubble-ai').count() == 0)
    p.keyboard.press('Control+z'); p.wait_for_timeout(200)
    check('Undo takes it back in one step', p.evaluate(NOTE_TEXT) == before)

    # -- a pick, Markdown in the answer, Insert below
    select(p); open_ai(p)
    picks.first.click()
    p.wait_for_selector('.h-bubble-ai-actions:not([hidden])')
    check('a pick asks at once', 'Improve the writing' in fake.requests[-1]['messages'][0]['content'])
    p.get_by_role('button', name='Replace').click(); p.wait_for_timeout(200)
    check('Markdown in the answer becomes formatting', p.locator('.h-editor strong', has_text='plain').count() == 1)
    p.keyboard.press('Control+z'); p.wait_for_timeout(200)
    select(p); open_ai(p)
    p.keyboard.type('Write two lines'); p.keyboard.press('Enter')
    p.wait_for_selector('.h-bubble-ai-actions:not([hidden])')
    p.get_by_role('button', name='Insert below').click(); p.wait_for_timeout(200)
    paras = p.locator('.h-editor p').all_inner_texts()
    at = next(i for i, t in enumerate(paras) if WORDS in t)
    check('Insert below keeps the text and adds the answer after its block', paras[at + 1:at + 3] == ['A new line.', 'And another.'], paras[at:at + 3])
    p.keyboard.press('Control+z'); p.wait_for_timeout(200)
    check('and Undo takes that back too', p.evaluate(NOTE_TEXT) == before)

    # -- Stop, Discard, Try again
    select(p); open_ai(p)
    p.keyboard.type('wait forever'); p.keyboard.press('Enter')
    p.get_by_role('button', name='Stop').wait_for()
    check('while it writes, Ask becomes Stop', p.locator('.h-bubble-ai').get_by_role('button', name='Ask', exact=True).count() == 0)
    p.get_by_role('button', name='Stop').click()
    check('Stop goes back to asking', p.locator('.h-bubble-ai').get_by_role('button', name='Ask', exact=True).is_visible() and p.locator('.h-bubble-ai-actions').is_hidden())
    p.fill('.h-bubble-ai .h-bubble-input', 'Make shorter')
    p.keyboard.press('Enter')
    p.wait_for_selector('.h-bubble-ai-actions:not([hidden])')
    n = len(fake.requests)
    p.get_by_role('button', name='Try again').click()
    p.wait_for_timeout(300)
    if SHOTS: p.screenshot(path=f'{SHOTS}/ask-ai-again.png')
    p.wait_for_selector('.h-bubble-ai-actions:not([hidden])')
    check('Try again asks the same again', len(fake.requests) == n + 1 and 'Make it shorter' in fake.requests[-1]['messages'][0]['content'], len(fake.requests) - n)
    p.get_by_role('button', name='Discard').click()
    check('Discard closes it and changes nothing', p.locator('.h-bubble-ai').count() == 0 and p.evaluate(NOTE_TEXT) == before)
    for r in fake.held:
        try: r.abort()
        except Exception: pass

    # -- keyboard only
    select(p)
    p.keyboard.press('Alt+F10')
    check('Alt+F10 lands on Ask AI first', p.evaluate("document.activeElement.getAttribute('aria-label')") == 'Ask AI')
    p.keyboard.press('Enter')
    p.wait_for_selector('.h-bubble-ai')
    p.keyboard.press('ArrowDown')
    check('Down arrow moves into the picks', p.evaluate("document.activeElement.textContent") == 'Improve writing')
    p.keyboard.press('ArrowDown'); p.keyboard.press('ArrowDown')
    p.keyboard.press('Enter')
    p.wait_for_selector('.h-bubble-ai-actions:not([hidden])')
    p.keyboard.press('Enter'); p.wait_for_timeout(200)
    check('the whole thing works by keyboard', 'plain text file' in p.evaluate(NOTE_TEXT))
    check('and the text has the focus again', p.evaluate("document.activeElement.classList.contains('ProseMirror')"))
    p.keyboard.press('Control+z'); p.wait_for_timeout(200)

    # -- dark
    p.evaluate("__hatch.toggleDark()")
    select(p); open_ai(p)
    p.keyboard.type('Make it shorter'); p.keyboard.press('Enter')
    p.wait_for_selector('.h-bubble-ai-actions:not([hidden])')
    box = p.locator('.h-bubble').bounding_box()
    sel_box = p.locator('.h-editor .h-ai-picked').bounding_box()
    check('the panel sits under the text it is about, inside the window', box['y'] >= sel_box['y'] + sel_box['height'] and box['x'] >= 0 and box['x'] + box['width'] <= 1280, [box, sel_box])
    if SHOTS: p.screenshot(path=f'{SHOTS}/ask-ai-dark.png')
    p.keyboard.press('Escape')
    p.evaluate("__hatch.toggleDark()")

    # -- feature off
    p.evaluate("__hatch.features.set({ ai: false })"); p.wait_for_timeout(200)
    select(p, 'in a folder')
    check('with AI chat turned off there is no Ask AI', p.locator(BAR).get_by_role('button', name='Ask AI').count() == 0 and p.locator(BAR).get_by_role('button', name='Bold').count() == 1)
    p.evaluate("__hatch.features.set({ ai: true })")
    check('no page errors', not errors, errors)

    # -- phone
    phone = b.new_context(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True, device_scale_factor=2)
    phone.route('https://api.anthropic.com/v1/messages', Fake().messages)
    q = phone.new_page()
    errors2 = []
    q.on('pageerror', lambda e: errors2.append(str(e)))
    q.goto(URL); q.wait_for_selector('.h-editor h1')
    q.evaluate("(k) => __hatch.ai.config.setKey('anthropic', k)", KEY)
    q.evaluate("__hatch.open('Welcome.md')"); q.wait_for_timeout(300)
    select(q)
    q.locator(BAR).get_by_role('button', name='Ask AI').tap()
    q.wait_for_selector('.h-bubble-ai')
    check('on a phone the field is 16px so the page does not zoom', q.evaluate("parseFloat(getComputedStyle(document.querySelector('.h-bubble-ai .h-bubble-input')).fontSize)") >= 16)
    q.fill('.h-bubble-ai .h-bubble-input', 'Make shorter')
    q.locator('.h-bubble-ai').get_by_role('button', name='Ask', exact=True).tap()
    q.wait_for_selector('.h-bubble-ai-actions:not([hidden])')
    check('nothing sticks out of the screen', q.evaluate("[...document.querySelectorAll('.h-bubble, .h-bubble *')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.right <= 390 })"))
    if SHOTS: q.screenshot(path=f'{SHOTS}/ask-ai-phone.png')
    q.get_by_role('button', name='Replace').tap(); q.wait_for_timeout(200)
    check('Replace works on a phone', 'plain text file' in q.evaluate(NOTE_TEXT))
    check('no page errors on the phone', not errors2, errors2)
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
