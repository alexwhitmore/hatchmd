"""Videos in notes: dropping one in, the player's keys, holds and taps, chapters and resuming.

Usage: python3 scripts/e2e-video.py <url> [screenshot-dir]
The test clip is VP9 (scripts/fixtures/clip.webm), which Chromium plays without
the H.264 codec.
"""
import sys, os, base64
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
CLIP = base64.b64encode(open(os.path.join(os.path.dirname(__file__), 'fixtures', 'clip.webm'), 'rb').read()).decode()
NOTE = 'Video test.md'
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:300]}]'))
    if not ok: failures.append(name)

DROP = """async ([b64, note]) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  const dt = new DataTransfer()
  dt.items.add(new File([bytes], 'clip.webm', { type: 'video/webm' }))
  const ed = document.querySelector('.h-editor')
  const p = ed.querySelector('p:last-of-type') || ed
  const r = p.getBoundingClientRect()
  p.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + 4, clientY: r.bottom - 4 }))
}"""

def video(p, expr):
    return p.evaluate(f"(() => {{ const v = document.querySelector('.h-editor .h-video video'); return {expr} }})()")

def wait_meta(p):
    p.wait_for_function("(() => { const v = document.querySelector('.h-editor .h-video video'); return v && v.readyState >= 1 && v.duration > 0 })()", timeout=10000)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox', '--autoplay-policy=no-user-gesture-required'])
    p = b.new_page(viewport={'width': 1200, 'height': 860})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')

    # Dropping a video saves it next to the note and plays it in place
    p.evaluate(f"__hatch.state.vault.write({NOTE!r}, '# Video test\\n\\nWatch this:\\n')"); p.wait_for_timeout(300)
    p.evaluate(f"__hatch.open({NOTE!r})"); p.wait_for_selector('.h-editor h1')
    p.evaluate(DROP, [CLIP, NOTE])
    p.wait_for_selector('.h-editor .h-video.hb-video-ready', timeout=8000)
    wait_meta(p)
    p.wait_for_timeout(900)
    md = p.evaluate(f"__hatch.state.vault.read({NOTE!r})")
    check('the dropped video is written as an embed', 'clip.webm' in md and '![' in md, md)
    check('the file is saved beside the note', p.evaluate("__hatch.state.vault.has('Video test.assets/clip.webm')"))
    check('the browser controls are swapped for the player', video(p, 'v.controls') is False and p.locator('.h-video .hb-video-bar').count() == 1)
    check('it starts with a play button in the middle', p.locator('.h-video .hb-video-big').is_visible())
    if SHOTS: p.screenshot(path=f'{SHOTS}/video-start.png')

    box = p.locator('.h-editor .h-video')
    # A video just added has the keys: K plays it without clicking it first
    check('a new video has the keys', p.evaluate("document.activeElement?.classList.contains('h-video')"))
    p.keyboard.press('k'); p.wait_for_timeout(200)
    check('k plays a video right after adding it', video(p, 'v.paused') is False)
    p.keyboard.press('k'); video(p, 'v.currentTime = 0'); p.wait_for_timeout(600)
    md2 = p.evaluate(f"__hatch.state.vault.read({NOTE!r})")
    check('k does not type into the note', md2 == md, (md, md2))
    # Back in the note, keys type again. Pressing play with the mouse is enough for them to reach the player: no tabbing to it
    p.locator('.h-editor h1').click()
    box.hover(); p.locator('.h-editor .h-video .hb-video-play').click(); p.wait_for_timeout(200)
    t0 = video(p, 'v.currentTime')
    p.keyboard.press('ArrowRight'); p.keyboard.press('k')
    check('after clicking play, Right skips ahead and k pauses', video(p, 'v.currentTime') - t0 >= 4.5 and video(p, 'v.paused') is True, (t0, video(p, 'v.currentTime')))
    # The shortcuts are listed: from the button, and from ?
    p.keyboard.press('Shift+Slash'); p.wait_for_timeout(100)
    check('? lists the keyboard shortcuts', p.locator('.h-editor .hb-video-keys:not([hidden])').count() == 1 and 'Back or ahead 5 seconds' in p.inner_text('.h-editor .hb-video-keys'))
    if SHOTS: box.hover(); p.wait_for_timeout(250); p.screenshot(path=f'{SHOTS}/video-keys.png')
    p.keyboard.press('Escape')
    check('Escape closes the list', p.locator('.h-editor .hb-video-keys:not([hidden])').count() == 0)
    check('the list has a button too', p.locator('.h-editor .hb-video-keys-btn').get_attribute('aria-label') == 'Keyboard shortcuts')
    # K with nothing focused plays or pauses the video on screen; hovering one picks it; with a caret, k types
    video(p, 'v.pause()'); p.evaluate("document.activeElement?.blur()"); p.mouse.move(5, 5); p.wait_for_timeout(100)
    p.keyboard.press('k'); p.wait_for_timeout(200)
    check('with nothing focused, k plays the video on screen', video(p, 'v.paused') is False)
    p.keyboard.press('k'); p.wait_for_timeout(100)
    check('and k again pauses it', video(p, 'v.paused') is True)
    p.evaluate("document.activeElement?.blur()"); box.hover(); p.wait_for_timeout(100)
    p.keyboard.press('k'); p.wait_for_timeout(200)
    check('hovering the video, k plays it without clicking it', video(p, 'v.paused') is False)
    video(p, 'v.pause()')
    p.locator('.h-editor h1').click(); box.hover(); p.keyboard.press('k'); p.wait_for_timeout(200)
    check('with a caret in the note, k types instead', video(p, 'v.paused') is True and 'k' in p.inner_text('.h-editor h1'))
    p.keyboard.press('Backspace')
    # The volume slider opens beside the mute button
    p.locator('.h-editor .hb-video-mute').hover(); p.wait_for_timeout(250)
    vb0 = p.locator('.h-editor .hb-video-vol').bounding_box()
    check('hovering the mute button shows a volume slider', vb0['width'] > 40, vb0)
    p.mouse.click(vb0['x'] + vb0['width'] * 0.3, vb0['y'] + vb0['height'] / 2); p.wait_for_timeout(100)
    check('clicking the slider sets the volume', video(p, 'v.volume') < 0.5, video(p, 'v.volume'))
    video(p, 'v.volume = 1'); video(p, 'v.currentTime = 0'); p.wait_for_timeout(200)
    box.focus()
    # Left and Right skip 5 seconds. Quick presses add up, to 15
    for _ in range(4): p.keyboard.press('ArrowRight')
    t = video(p, 'v.currentTime')
    check('quick Right presses add up to 15 seconds', abs(t - 15) < 0.6, t)
    check('the skip shows on screen', '+15s' in p.inner_text('.h-video .hb-video-hud'), p.inner_text('.h-video .hb-video-hud'))
    p.wait_for_timeout(900)
    p.keyboard.press('ArrowLeft')
    t = video(p, 'v.currentTime')
    check('Left goes back 5 seconds', abs(t - 10) < 0.6, t)

    # Up and Down change the volume and show the level
    p.keyboard.press('ArrowDown'); p.keyboard.press('ArrowDown')
    check('Down lowers the volume', abs(video(p, 'v.volume') - 0.8) < 0.01, video(p, 'v.volume'))
    check('the level shows on screen', '80%' in p.inner_text('.h-video .hb-video-hud'))
    p.keyboard.press('ArrowUp')
    check('Up raises it', abs(video(p, 'v.volume') - 0.9) < 0.01)

    # Space: a press plays and pauses, a hold plays at 2x until let go
    p.keyboard.press(' ')
    p.wait_for_timeout(300)
    check('Space plays', video(p, 'v.paused') is False)
    p.keyboard.press(' ')
    check('Space again pauses', video(p, 'v.paused') is True)
    p.keyboard.down(' '); p.wait_for_timeout(600)
    check('holding Space plays at 2x', video(p, 'v.playbackRate') == 2 and video(p, 'v.paused') is False)
    check('2x shows while held', p.locator('.h-video.fast .hb-video-fast').is_visible())
    p.keyboard.up(' ')
    check('letting go goes back to 1x and keeps playing', video(p, 'v.playbackRate') == 1 and video(p, 'v.paused') is False)
    # Holding the picture does the same
    vb = box.bounding_box()
    p.mouse.move(vb['x'] + vb['width'] / 2, vb['y'] + vb['height'] / 3)
    p.mouse.down(); p.wait_for_timeout(600)
    check('holding the video plays at 2x', video(p, 'v.playbackRate') == 2)
    p.mouse.up()
    check('letting go of the video goes back to 1x, still playing', video(p, 'v.playbackRate') == 1 and video(p, 'v.paused') is False)
    p.mouse.click(vb['x'] + vb['width'] / 2, vb['y'] + vb['height'] / 3)
    check('a click pauses', video(p, 'v.paused') is True)

    # The spinner waits 300ms, so quick seeks never flash it
    seen = p.evaluate("""() => new Promise((res) => {
      const box = document.querySelector('.h-editor .h-video'); const v = box.querySelector('video'); let shown = false
      const obs = new MutationObserver(() => { if (box.classList.contains('loading')) shown = true }); obs.observe(box, { attributes: true })
      v.currentTime = 3; setTimeout(() => { obs.disconnect(); res(shown) }, 500)
    })""")
    check('a quick seek shows no spinner', seen is False)

    # Keys belong to the player only while it has focus: typing in the note never reaches it
    p.get_by_text('Watch this').click()
    p.keyboard.press('End'); p.keyboard.type(' kim')
    p.wait_for_timeout(200)
    check('typing in the note never plays, mutes or pops out the video', video(p, 'v.paused') is True and video(p, 'v.muted') is False and p.evaluate("!document.pictureInPictureElement"))
    check('the typed text stays in the note', 'Watch this: kim' in p.inner_text('.h-editor'))

    # Chapters: lines starting with a time, right under the video
    p.wait_for_timeout(1200)  # the typing above saves first
    p.evaluate(f"(async () => __hatch.state.vault.write({NOTE!r}, (await __hatch.state.vault.read({NOTE!r})).replace(/(!\\[[^\\n]*\\))\\n/, '$1\\n\\n0:00 Intro\\n0:10 The middle part\\n0:20 The end\\n')))()")
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(400)
    p.evaluate(f"__hatch.open({NOTE!r})"); p.wait_for_selector('.h-editor .h-video.hb-video-ready'); wait_meta(p); p.wait_for_timeout(300)
    marks = p.locator('.h-editor .h-video .hb-video-mark').count()
    check('chapters under the video mark the bar', marks == 2, marks)
    video(p, 'v.currentTime = 12')
    p.wait_for_timeout(300)
    check('the current chapter shows next to the time', 'The middle part' in p.inner_text('.h-editor .h-video .hb-video-time'), p.inner_text('.h-editor .h-video .hb-video-time'))
    # Hovering the bar shows the time, the chapter there and a frame
    box.hover(); p.wait_for_timeout(100)
    tb = p.locator('.h-editor .h-video .hb-video-track').bounding_box()
    p.mouse.move(tb['x'] + tb['width'] * 0.75, tb['y'] + tb['height'] / 2); p.wait_for_timeout(700)
    text = p.inner_text('.h-editor .h-video .hb-video-preview-text')
    check('hovering the bar shows the time and chapter there', '0:22' in text and 'The end' in text, text)
    check('and a frame from that moment', p.locator('.h-editor .h-video .hb-video-preview.framed').count() == 1)
    if SHOTS: p.screenshot(path=f'{SHOTS}/video-scrub.png')
    p.mouse.move(5, 5)

    # It picks up where you left off, per vault file
    video(p, 'v.currentTime = 17'); p.wait_for_timeout(200)
    p.evaluate("document.querySelector('.h-editor .h-video video').dispatchEvent(new Event('pause'))")
    p.evaluate("__hatch.open('Welcome.md')"); p.wait_for_timeout(500)
    p.evaluate(f"__hatch.open({NOTE!r})"); p.wait_for_selector('.h-editor .h-video.hb-video-ready'); wait_meta(p); p.wait_for_timeout(300)
    t = video(p, 'v.currentTime')
    check('it picks up where you left off', abs(t - 17) < 1, t)

    # Double-click for full screen, i for picture in picture
    vb = p.locator('.h-editor .h-video').bounding_box()
    p.mouse.dblclick(vb['x'] + vb['width'] / 2, vb['y'] + vb['height'] / 3); p.wait_for_timeout(400)
    check('double-click goes full screen', p.evaluate("document.fullscreenElement?.classList.contains('h-video')"))
    if SHOTS: p.screenshot(path=f'{SHOTS}/video-full.png')
    p.keyboard.press('f'); p.wait_for_timeout(400)
    check('f leaves full screen', p.evaluate("!document.fullscreenElement"))
    if p.evaluate("document.pictureInPictureEnabled"):
        p.locator('.h-editor .h-video').focus(); p.keyboard.press('i'); p.wait_for_timeout(500)
        check('i opens picture in picture', p.evaluate("!!document.pictureInPictureElement"))
        p.keyboard.press('i'); p.wait_for_timeout(300)
    check('the player is named for screen readers', p.get_attribute('.h-editor .h-video', 'aria-label') == 'Video: clip.webm')
    check('no page errors', not errors, errors)

    # /video: paste a link, or choose a file
    p.evaluate("__hatch.state.vault.write('Slash video.md', '# Slash\\n\\nIntro\\n')"); p.wait_for_timeout(200)
    p.evaluate("__hatch.open('Slash video.md')"); p.wait_for_selector('.h-editor h1')
    p.get_by_text('Intro').click(); p.keyboard.press('End'); p.keyboard.press('Enter')
    p.keyboard.type('/video'); p.wait_for_selector('.h-slash:not(.hb-suggest) [role=option]')
    check('/video is in the slash menu', 'Video' in p.inner_text('.h-slash [aria-selected=true]'), p.inner_text('.h-slash [aria-selected=true]'))
    p.keyboard.press('Enter'); p.wait_for_selector('.h-video-ask')
    check('it asks for a link, with the field focused', p.evaluate("document.activeElement?.getAttribute('aria-label') === 'Video link'"))
    check('and offers to choose a file', p.locator('.h-video-ask button', has_text='Choose a file').count() == 1)
    if SHOTS: p.screenshot(path=f'{SHOTS}/video-ask.png')
    p.keyboard.type('https://example.com/page'); p.keyboard.press('Enter')
    check('a link that is not a video says so', "isn't a video" in p.inner_text('.h-video-ask'))
    p.fill('.h-video-ask input', 'https://www.loom.com/share/0123456789abcdef0123456789abcdef'); p.keyboard.press('Enter')
    p.wait_for_timeout(900)
    md = p.evaluate("__hatch.state.vault.read('Slash video.md')")
    check('a Loom link goes in as an embed on its own line', '\n![](https://www.loom.com/share/0123456789abcdef0123456789abcdef)\n' in md, md)
    check('and shows as a video card', p.locator('.h-editor .h-web-embed').count() == 1 and p.locator('.h-video-ask').count() == 0)
    p.keyboard.press('Enter')
    p.keyboard.type('/video'); p.wait_for_selector('.h-slash:not(.hb-suggest) [role=option]'); p.keyboard.press('Enter'); p.wait_for_selector('.h-video-ask')
    p.keyboard.press('Escape')
    check('Escape closes it and returns to the note', p.locator('.h-video-ask').count() == 0 and p.evaluate("document.activeElement?.classList.contains('ProseMirror')"))
    p.keyboard.type('/video'); p.wait_for_selector('.h-slash:not(.hb-suggest) [role=option]'); p.keyboard.press('Enter'); p.wait_for_selector('.h-video-ask')
    with p.expect_file_chooser() as fc:
        p.click('.h-video-ask button:has-text("Choose a file")')
    fc.value.set_files(os.path.join(os.path.dirname(__file__), 'fixtures', 'clip.webm'))
    p.wait_for_selector('.h-editor .h-video.hb-video-ready', timeout=8000)
    check('choosing a file saves it and plays it in the note', p.evaluate("__hatch.state.vault.has('Slash video.assets/clip.webm')"))
    check('no page errors after /video', not errors, errors)

    # Dark mode
    if SHOTS:
        p.emulate_media(color_scheme='dark'); p.evaluate("__hatch.setTheme && __hatch.setTheme('dark')"); p.wait_for_timeout(300)
        p.screenshot(path=f'{SHOTS}/video-dark.png')

    # On a phone: a tap shows the controls instead of pausing, a double-tap on a side skips 10s
    ph = b.new_context(viewport={'width': 390, 'height': 800}, has_touch=True, is_mobile=True, device_scale_factor=2)
    q = ph.new_page(); q.on('pageerror', lambda e: errors.append(str(e)))
    q.goto(URL); q.wait_for_selector('.h-editor h1')
    q.evaluate(f"__hatch.state.vault.write('Phone video.md', '# Phone\\n\\nWatch:\\n')"); q.wait_for_timeout(200)
    q.evaluate("__hatch.open('Phone video.md')"); q.wait_for_selector('.h-editor h1')
    q.evaluate(DROP, [CLIP, 'Phone video.md']); q.wait_for_selector('.h-editor .h-video.hb-video-ready', timeout=8000); wait_meta(q)
    q.evaluate("document.querySelector('.h-editor .h-video video').play()"); q.wait_for_timeout(300)
    qb = q.locator('.h-editor .h-video').bounding_box()
    q.touchscreen.tap(qb['x'] + qb['width'] / 2, qb['y'] + qb['height'] / 3); q.wait_for_timeout(100)
    check('on a phone a tap does not pause', video(q, 'v.paused') is False)
    t0 = video(q, 'v.currentTime')
    q.touchscreen.tap(qb['x'] + qb['width'] * 0.9, qb['y'] + qb['height'] / 3); q.wait_for_timeout(120)
    q.touchscreen.tap(qb['x'] + qb['width'] * 0.9, qb['y'] + qb['height'] / 3); q.wait_for_timeout(100)
    t1 = video(q, 'v.currentTime')
    check('a double-tap on the right skips 10 seconds', 9 < t1 - t0 < 11.5, (t0, t1))
    check('a double-tap does not go full screen', q.evaluate('!document.fullscreenElement'))
    check('the player fits a phone', q.evaluate("document.documentElement.scrollWidth <= innerWidth"))
    if SHOTS: q.screenshot(path=f'{SHOTS}/video-phone.png')
    check('no page errors on a phone', not errors, errors)
    b.close()

print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
