"""Every device: the key screens on phones, tablets, laptops and ultrawide screens, zoomed in, with
large text, and in Chrome, Safari (WebKit) and Firefox.

Large text is zoom here: every size in Hatch is in px, and Chrome on Android, Safari's text size
and browser zoom all scale the page, which narrows it (android-large-text, zoom-200, zoom-400).

It runs the screens of scripts/responsive-check.py with all of its checks, on each device below,
and adds what only shows on real devices:
- safe-area: a control or text at rest under a notch, the home bar or a rounded corner
  (Chromium emulates the insets an installed app, the Capacitor app or landscape Safari gets)
- tiny-text: text too small to read (under 11px, Apple's smallest)
- hidden-control: a control you can tap but can't see on a touch screen (shown only on hover)
- long-lines: paragraphs wider than about 100 characters on a big screen
- tall-float, page-scroll, offscreen... from responsive-check, at short heights too
  (400% zoom is 320x256, a phone in landscape is under 400 tall)

Usage: python3 scripts/device-check.py <url> [shots-dir]
  ENGINE=chromium,webkit,firefox   the browsers to run (default chromium; webkit is Safari's engine)
  DEVICES=iphone,ipad              run only devices whose name contains one of these
  ONLY=sidebar,palette             run only states whose name contains one of these
  ALL_SHOTS=1                      screenshot every state
  DEVICE_JOBS=4                    run devices in that many browsers at once (default: half the cores)

WebKit and Firefox come from `python3 -m playwright install webkit firefox` in the same Python.
"""
import importlib.util, json, os, re, sys
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
_spec = importlib.util.spec_from_file_location('responsive_check', os.path.join(HERE, 'responsive-check.py'))
rc = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(rc)

ENGINES = [e for e in os.environ.get('ENGINE', 'chromium').split(',') if e]
PICK = [d for d in os.environ.get('DEVICES', '').split(',') if d]
ONLY = [s for s in os.environ.get('ONLY', '').split(',') if s]

# name, width, height, touch, safe-area insets (top, right, bottom, left), 16 (or 'mac' for the desktop app)
# Phones in a browser get no insets in portrait: the browser's own bars cover the notch and home bar.
# An installed app (Capacitor, a home screen web app) and Safari in landscape do.
DEVICES = [
    ('iphone-se-app', 375, 667, True, (20, 0, 0, 0), 16),
    ('iphone-chrome-bottom-bar', 393, 664, True, (0, 0, 0, 0), 16),
    ('iphone-safari-top-bar', 393, 739, True, (0, 0, 0, 0), 16),
    ('iphone-app', 393, 852, True, (59, 0, 34, 0), 16),
    ('iphone-landscape', 852, 393, True, (0, 59, 21, 59), 16),
    ('android-fold', 344, 882, True, (32, 0, 16, 0), 16),
    ('android', 412, 915, True, (40, 0, 24, 0), 16),
    ('ipad-mini', 744, 1133, True, (24, 0, 20, 0), 16),
    ('ipad-landscape', 1180, 820, True, (24, 0, 20, 0), 16),
    ('ipad-pro', 1024, 1366, True, (24, 0, 20, 0), 16),
    ('zoom-400', 320, 256, False, None, 16),
    ('zoom-200', 640, 400, False, None, 16),
    ('laptop', 1280, 800, False, None, 16),
    # Large text on a phone: Chrome on Android and Safari's text size zoom the page, so a 412px phone at 130% is 317px wide
    ('android-large-text', 317, 704, True, (31, 0, 18, 0), 16),
    ('desktop', 1920, 1080, False, None, 16),
    ('ultrawide', 3440, 1440, False, None, 16),
    # The Mac desktop app: its window has no title bar, so the traffic lights sit on the page (Chromium only)
    ('desktop-app-mac', 1280, 820, False, None, 'mac'),
    ('desktop-app-mac-smallest', 520, 420, False, None, 'mac'),
]

# The screens worth seeing on every device (the full set runs at phone widths in responsive-check)
STATES = [
    'note', 'note: components', 'note: wide things', 'note: wide things, end', 'note: long name',
    'editor: slash menu', 'editor: selection toolbar', 'editor: table controls', 'editor: table menu',
    'menu: note actions', 'sites popover', 'sidebar', 'sidebar: new menu', 'sidebar: note menu',
    'palette', 'palette: search', 'panel: outline', 'panel: backlinks', 'panel: chat', 'panel: comments, writing one',
    'collection: board', 'collection: table', 'collection: filter popover', 'canvas', 'canvas: selection bar',
    'templates: gallery', 'templates: gallery, one picked', 'import', 'note: not found', 'picker: icon', 'collection: view options menu', 'toasts', 'settings: list', 'settings: appearance', 'settings: account', 'theme studio',
]

DEVICE = r"""
(o) => {
  const out = [], W = o.width, H = o.height, [it, ir, ib, il] = o.insets || [0, 0, 0, 0]
  const coarse = matchMedia('(pointer: coarse)').matches
  const desc = (el) => {
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.') : ''
    const label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 28)
    const up = el.parentElement && typeof el.parentElement.className === 'string' ? el.parentElement.className.trim().split(/\s+/)[0] : ''
    return el.tagName.toLowerCase() + (cls ? '.' + cls : '') + (up ? ' in .' + up : '') + (label ? ' "' + label + '"' : '')
  }
  const seen = new Set()
  const push = (kind, el, detail) => { const k = kind + desc(el).replace(/ ".*$/, ''); if (seen.has(k)) return; seen.add(k); out.push({ kind, el: desc(el), detail, n: 1 }) }
  const hidden = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) { const s = getComputedStyle(e)
    if (s.visibility === 'hidden' || s.display === 'none') return true
    if (s.position === 'absolute' && (s.clipPath === 'inset(50%)' || s.clip === 'rect(0px, 0px, 0px, 0px)') && e.offsetWidth <= 2) return true } return false }
  const faded = (el) => { for (let e = el; e && e !== document.documentElement; e = e.parentElement) if (parseFloat(getComputedStyle(e).opacity) < 0.05) return true; return false }
  // under a bar but able to scroll clear of it: content may pass under the home bar on its way up
  const canClear = (el, r) => { for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
    const st = getComputedStyle(e)
    if (e.scrollHeight > e.clientHeight + 2 && /auto|scroll/.test(st.overflowY)) {
      if (r.bottom > H - ib && e.scrollTop < e.scrollHeight - e.clientHeight - 1) return true
      if (r.top < it && e.scrollTop > 1) return true
    }
    if (e.scrollWidth > e.clientWidth + 2 && /auto|scroll/.test(st.overflowX)) {
      if (r.right > W - ir && e.scrollLeft < e.scrollWidth - e.clientWidth - 1) return true
      if (r.left < il && e.scrollLeft > 1) return true
    } } return false }
  const scrolledUp = (el) => { for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) if (e.scrollTop > 1) return true; return false }
  // writing: the note's header controls step aside on purpose until the next tap outside the text
  const writing = !!document.activeElement?.closest?.('[contenteditable=true]')
  // something else (a sheet, a backdrop) is on top of it at that point
  const covered = (el, x, y) => { const t = document.elementFromPoint(Math.min(Math.max(x, 0), W - 1), Math.min(Math.max(y, 0), H - 1)); return !!t && t !== el && !el.contains(t) && !t.contains(el) }
  const CONTROL = 'button, a[href], input:not([type=hidden]), textarea, [role=button], [role=tab], [role=menuitem], [role=option], [role=switch], [role=checkbox], [contenteditable=true]'
  const vis = (r) => r.width >= 1 && r.height >= 1 && r.right > 0 && r.left < W && r.bottom > 0 && r.top < H
  // text, one check per element that holds it directly
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const textEls = new Set()
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.textContent.trim() && n.parentElement) textEls.add(n.parentElement)
  for (const el of textEls) {
    if (el.closest('svg, script, style, noscript, .h-canvas-node, [aria-hidden=true], .h-kit-swatch')) continue
    const r = el.getBoundingClientRect()
    if (!vis(r) || hidden(el) || faded(el)) continue
    const s = getComputedStyle(el), fs = parseFloat(s.fontSize)
    // Apple's smallest text size is 11pt, the same on every screen
    if (fs < 10.99 && !el.closest('sub, sup, .h-shortcut, kbd, .katex, math')) push('tiny-text', el, `${fs}px`)
    if (covered(el, r.left + Math.min(r.width, 8), r.top + Math.min(r.height / 2, 8))) continue
    // (a list scrolled part way passes under them on purpose)
    if (o.mac && r.left < 79 && r.top < 33 && r.right > 19 && r.bottom > 19 && !scrolledUp(el)) {
      const range = document.createRange(); range.selectNodeContents(el)
      if ([...range.getClientRects()].some((q) => q.width > 0 && q.left < 79 && q.top < 33 && q.right > 19 && q.bottom > 19)) push('traffic-lights', el, `text at ${Math.round(r.left)},${Math.round(r.top)}, under the window buttons`)
    }
    if (o.insets && !canClear(el, r) && (r.top < it - 0.5 || r.bottom > H - ib + 0.5 || r.left < il - 0.5 || r.right > W - ir + 0.5)) {
      // where the text itself is, not its whole box
      const range = document.createRange(); range.selectNodeContents(el)
      for (const q of range.getClientRects()) {
        if (q.width < 1 || q.bottom <= 0 || q.top >= H || q.right <= 0 || q.left >= W) continue
        if (q.top < it - 0.5 || q.bottom > H - ib + 0.5 || q.left < il - 0.5 || q.right > W - ir + 0.5) { push('safe-area', el, `text at ${Math.round(q.left)},${Math.round(q.top)} under the insets ${it}/${ir}/${ib}/${il}`); break }
      }
    }
    // long lines on wide screens: prose, not code or tables
    if (W >= 1200 && el.matches('p, li') && !el.closest('pre, table, .h-kit, .footnotes, section[data-footnotes]')) {
      // the characters on its first full line, counted from the text's own line boxes
      const range = document.createRange(); range.selectNodeContents(el)
      const lines = [...range.getClientRects()].reduce((m, q) => m.set(Math.round(q.top), (m.get(Math.round(q.top)) || 0) + q.width), new Map())
      if (lines.size > 1) {
        const perLine = el.textContent.length / (([...lines.values()].reduce((a, b) => a + b, 0)) / Math.max(...lines.values()))
        if (perLine > 100) push('long-lines', el, `about ${Math.round(perLine)} characters a line`)
      }
    }
  }
  for (const el of document.querySelectorAll(CONTROL)) {
    const r = el.getBoundingClientRect()
    if (!vis(r) || hidden(el) || el.disabled || getComputedStyle(el).pointerEvents === 'none') continue
    if (coarse && !writing && faded(el)) push('hidden-control', el, 'tappable but invisible until hovered')
    // a canvas pans: its cards go under any edge on purpose
    if (el.closest('.h-canvas-node')) continue
    const cx = r.left + r.width / 2, cy = r.top + r.height / 2
    if (covered(el, cx, cy)) continue
    // the close, minimise and zoom buttons: 16px in, 15px down, three 12px lights 8px apart (16 to 68 across, 15 to 27 down)
    if (o.mac && !el.isContentEditable && !scrolledUp(el) && r.left < 83 && r.top < 37 && r.right > 15 && r.bottom > 15 && !faded(el)) push('traffic-lights', el, `at ${Math.round(r.left)},${Math.round(r.top)}, under the window buttons`)
    if (o.insets && !canClear(el, r) && !faded(el)) {
      if (cy < it || cy > H - ib || cx < il || cx > W - ir) push('safe-area', el, `control centre ${Math.round(cx)},${Math.round(cy)} under the insets ${it}/${ir}/${ib}/${il}`)
    }
  }
  return out
}
"""

# The web build dressed as the Mac desktop app: its styles, and the classes App.tsx sets there
MAC_APP = r"""
const css = document.createElement('style')
css.textContent = '@layer hatch.app {' + __CSS__ + '}'
addEventListener('DOMContentLoaded', () => document.head.append(css))
new MutationObserver(() => {
  const app = document.querySelector('.h-app')
  if (app && !app.classList.contains('os-mac')) { app.classList.remove('is-web', 'os-linux', 'os-windows', 'os-other'); app.classList.add('is-desktop', 'os-mac') }
}).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] })
""".replace('__CSS__', json.dumps(open(os.path.join(HERE, '../packages/app/src/styles/37-desktop.css')).read()))


def in_parallel(jobs):
    """Split the devices over `jobs` copies of this script and print their findings as one report"""
    import subprocess
    names = [d[0] for d in DEVICES if not PICK or any(x in d[0] for x in PICK)]
    groups = [names[i::jobs] for i in range(jobs)]
    procs = [subprocess.Popen([sys.executable, __file__, *sys.argv[1:]], env={**os.environ, 'DEVICE_JOBS': '1', 'DEVICES': ','.join(g), 'EXACT': '1'},
                              stdout=subprocess.PIPE, text=True) for g in groups if g]
    lines, states, bad = [], 0, 0
    for pr in procs:
        out = pr.communicate()[0]
        bad |= pr.returncode
        for line in out.splitlines():
            if line.startswith('FAIL'): lines.append(line)
            m = re.match(r'(\d+) states checked', line)
            if m: states += int(m.group(1))
    for line in sorted(set(lines), key=lambda l: (re.search(r'\[([a-z-]+)\]', l) or [None, ''])[1] + l): print(line)
    print(f'{states} states checked')
    if bad:
        print(f'{len(lines)} problems: failed')
        sys.exit(1)
    print('all passed')


def main():
    jobs = int(os.environ.get('DEVICE_JOBS') or max(1, (os.cpu_count() or 2) // 2))
    if jobs > 1: return in_parallel(jobs)
    BASE = sys.argv[1].rstrip('/')
    SHOTS = sys.argv[2] if len(sys.argv) > 2 else ''
    rc.SHOTS = SHOTS
    if SHOTS: os.makedirs(SHOTS, exist_ok=True)
    states = [s for s in STATES if not ONLY or any(o in s for o in ONLY)]
    # Published sites: each kind's home page and the page with everything wide in it
    sites_too = not ONLY or any('site' in o for o in ONLY)
    site_page = lambda name: name.startswith('site: ') and (name.count('/') == 0 or 'wide' in name)
    rc.want = lambda name: name in states or (sites_too and site_page(name))

    extra = {}
    base_check = rc.Run.check

    def check(self, name, scroll=None, settle=250):
        # As it opens, then (responsive-check scrolls `scroll` to its end) at the end
        self.p.wait_for_timeout(settle)
        more = self.p.evaluate(DEVICE, extra[self.vp])
        found = base_check(self, name, scroll, 0)
        if scroll:
            have = {(f['kind'], f['el'].split(' "')[0]) for f in more}
            more += [f for f in self.p.evaluate(DEVICE, extra[self.vp]) if (f['kind'], f['el'].split(' "')[0]) not in have]
        for f in more:
            rc.failures.append((self.vp, name, f['kind'], f['el'], f['detail']))
        if SHOTS and more and not found:
            self.p.screenshot(path=f'{SHOTS}/{self.vp}-{re.sub(r"[^a-z0-9]+", "-", name.lower())}.png')
        return found + more
    rc.Run.check = check

    sites = rc.build_sites() if sites_too else None
    with sync_playwright() as pw:
        for engine in ENGINES:
            if engine == 'chromium':
                b = rc.launch(pw, args=['--no-sandbox'])
            else:
                b = getattr(pw, engine).launch()
            for name, w, h, touch, insets, font in DEVICES:
                if PICK and not (name in PICK if os.environ.get('EXACT') else any(d in name for d in PICK)): continue
                if font != 16 and engine != 'chromium': continue
                mac = font == 'mac'
                vp = f'{engine}/{name}'
                print(f'{vp}', file=sys.stderr, flush=True)
                if sites and font == 16:
                    extra[vp] = {'width': w, 'height': h, 'insets': None, 'mac': False}
                    rc.site_states(b, sites, vp, w, h, touch, engine == 'firefox')
                opts = {'viewport': {'width': w, 'height': h}, 'device_scale_factor': 2, 'has_touch': touch}
                if engine != 'firefox': opts['is_mobile'] = touch and w < 1000
                ctx = b.new_context(**opts)
                p = ctx.new_page()
                p.set_default_timeout(8000)
                p.on('pageerror', lambda e, vp=vp: rc.setup_errors.append((vp, 'page error', str(e).split('\n')[0][:300])))
                use = insets if engine == 'chromium' else None
                if engine == 'chromium':
                    cdp = ctx.new_cdp_session(p)
                    if insets:
                        t, r_, bt, l = insets
                        cdp.send('Emulation.setSafeAreaInsetsOverride', {'insets': {'top': t, 'right': r_, 'bottom': bt, 'left': l}})
                extra[vp] = {'width': w, 'height': h, 'insets': list(use) if use else None, 'mac': mac}
                if mac: p.add_init_script(MAC_APP)
                try:
                    p.goto(BASE + '/?e2e'); p.wait_for_selector('.h-editor h1', timeout=20000)
                    rc.seed(p)
                    run = rc.Run(p, vp, (w, h))
                    rc.app_states(run)
                except Exception as e:
                    rc.setup_errors.append((vp, 'start', str(e).split('\n')[0][:200]))
                ctx.close()
            b.close()

    by_state = {}
    for vp, name, kind, el, detail in rc.failures:
        name = re.sub(r', part \d+$', '', name)
        by_state.setdefault((name, kind, el.split(' "')[0]), []).append((vp, detail, el))
    for (name, kind, _), hits in sorted(by_state.items(), key=lambda x: (x[0][1], x[0][0])):
        vps = ','.join(dict.fromkeys(v for v, _, _ in hits))
        print(f'FAIL {name} [{kind}] {hits[0][2]}: {hits[0][1]} @ {vps}')
    for vp, name, err in rc.setup_errors:
        print(f'FAIL could not open "{name}" at {vp}: {err}')
    print(f'{len(rc.counts)} states checked')
    if rc.failures or rc.setup_errors:
        print(f'{len(by_state)} problems, {len(rc.setup_errors)} states not reached: failed')
        sys.exit(1)
    print('all passed')


if __name__ == '__main__':
    main()
