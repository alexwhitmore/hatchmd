"""Find layout shift: load every screen cold on a slow connection, at a phone and a desktop width, and record what moved.

Usage:
  python3 scripts/layout-shift.py run <url> <label> [--only name,name] [--network slow4g|3g|off]
  python3 scripts/layout-shift.py compare <before> <after>

The Hatch port of `fix-layout-shift/scripts/shifts.cjs` from Emil Kowalski's skills
(MIT, `scripts/layout-shift.LICENSE`), on the browser every suite uses
(`hatch_browser.launch`).

`run` opens each SCREEN (a cold load of one address) and each FLOW (a cold load,
then the steps a person takes) at both WIDTHS, with the cache off, the network
throttled and, on the phone, the CPU 4x slower. Every layout shift is kept with
its time, score, phase (load or flow), whether it came within 500ms of an input,
and the elements that moved (from where to where). Each run is also a video with
every moved element outlined in red. Out: out/layout-shift/<label>/report.md,
report.json and one .webm per screen and width. Test against a build
(`pnpm --filter @hatch/web build`, then `npx vite preview` in apps/web), not the
dev server: the dev server serves hundreds of unbundled files, so its shifts aren't the user's.

`compare` puts the before and after videos side by side, before on the left, in
out/layout-shift/compare/<name>-<width>.mp4. Needs ffmpeg on the PATH.

Elements are named by selector, never by their text: a vault holds anyone's
writing and the report is read by an agent.
"""
import json, os, re, shutil, subprocess, sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

ROOT = os.path.join(os.getcwd(), 'out', 'layout-shift')
WIDTHS = {'phone': (390, 844), 'desktop': (1440, 900)}
# DevTools' presets. Throughput is in bytes per second
NETWORK = {
    'slow4g': {'latency': 562.5, 'downloadThroughput': 1.6 * 1024 * 1024 * 0.9 / 8, 'uploadThroughput': 750 * 1024 * 0.9 / 8},
    '3g': {'latency': 2000, 'downloadThroughput': 500 * 1024 * 0.8 / 8, 'uploadThroughput': 500 * 1024 * 0.8 / 8},
}
SETTLE = 3000

# Cold loads: one address each. The demo vault's files, readable addresses (routeAddress.ts)
SCREENS = [
    ('home', '/'),
    ('note', '/Welcome'),
    ('note with a picture', '/Projects/Cabin'),
    ('note with outline', '/Welcome?panel=outline'),
    ('canvas', '/Projects/Cabin-board.canvas'),
    ('board', '/board/Projects'),
    ('search', '/search?q=cabin'),
    ('settings appearance', '/settings/appearance'),
    ('settings account', '/settings/account'),
    ('settings editor', '/settings/editor'),
]


def wait_app(p):
    p.wait_for_selector('#root .h-app', timeout=120000)


def flow_typing(p):
    """Typing in a note: the word count and the save status update as you type"""
    p.click('.ProseMirror p >> nth=0')
    p.keyboard.press('End')
    p.keyboard.type(' and a few more words to count', delay=60)
    p.wait_for_timeout(1500)


def flow_palette(p):
    """The command palette: open, type a query, results arrive"""
    p.keyboard.press('Control+k')
    p.wait_for_timeout(400)
    p.keyboard.type('cab', delay=120)
    p.wait_for_timeout(800)
    p.keyboard.press('Escape')


def flow_slash(p):
    """The slash menu in a note"""
    p.click('.ProseMirror p >> nth=0')
    p.keyboard.press('End')
    p.keyboard.press('Enter')
    p.keyboard.type('/', delay=60)
    p.wait_for_timeout(600)
    p.keyboard.type('hea', delay=120)
    p.wait_for_timeout(600)
    p.keyboard.press('Escape')


def flow_panels(p):
    """Every side panel tab, one after another"""
    for panel in ['outline:outline', 'backlinks:backlinks', 'comments:comments', 'history:history', 'graph:graph', 'ai:chat']:
        p.evaluate(f"__hatch.state.panel !== '{panel}' && __hatch.togglePanel('{panel}')")
        p.wait_for_timeout(1200)


def flow_sidebar(p):
    """Close and reopen the sidebar"""
    p.evaluate('__hatch.toggleSidebar(false)')
    p.wait_for_timeout(800)
    p.evaluate('__hatch.toggleSidebar(true)')
    p.wait_for_timeout(800)


def flow_open_notes(p):
    """Open one note after another, as the file tree and links do"""
    for path in ['Projects/Cabin.md', 'Projects/Solar sizing.md', 'Reading/Red Rising.md', 'Welcome.md']:
        p.evaluate(f"__hatch.open('{path}')")
        p.wait_for_timeout(1200)


FLOWS = [
    ('typing', '/Welcome', flow_typing),
    ('palette', '/Welcome', flow_palette),
    ('slash menu', '/Welcome', flow_slash),
    ('side panels', '/Welcome', flow_panels),
    ('sidebar', '/Welcome', flow_sidebar),
    ('open notes', '/Welcome', flow_open_notes),
]

# Runs in the page before any of its scripts. %s: whether to outline what moved
OBSERVE = """((outline) => {
  window.__shifts = []
  window.__phase = 'load'
  const selector = (el) => {
    let s = el.tagName.toLowerCase()
    if (el.id) s += '#' + el.id
    const cls = typeof el.className === 'string' ? el.className.trim().split(/\\s+/).filter(Boolean).slice(0, 3) : []
    if (cls.length) s += '.' + cls.join('.')
    return s
  }
  const describe = (node) => {
    if (!node) return '(removed)'
    let el = node.nodeType === 1 ? node : node.parentElement
    if (!el) return node.nodeName
    const parts = []
    for (let i = 0; el && i < 3; i++, el = el.parentElement) {
      parts.unshift(selector(el))
      if (el === document.body) break
    }
    return parts.join(' > ')
  }
  const rect = (r) => r && { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
  const flash = (r) => {
    if (!outline || !r || !document.documentElement) return
    const box = document.createElement('div')
    box.style.cssText = `position:fixed;left:${r.x}px;top:${r.y}px;width:${r.width}px;height:${r.height}px;` +
      'outline:3px solid #ff2d2d;background:rgba(255,45,45,.15);pointer-events:none;z-index:2147483647;transition:opacity .4s .5s'
    document.documentElement.appendChild(box)
    requestAnimationFrame(() => requestAnimationFrame(() => (box.style.opacity = '0')))
    setTimeout(() => box.remove(), 1200)
  }
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) {
      window.__shifts.push({
        t: Math.round(e.startTime), phase: window.__phase, value: Number(e.value.toFixed(4)), afterInput: e.hadRecentInput,
        sources: (e.sources || []).map((src) => {
          const el = src.node && (src.node.nodeType === 1 ? src.node : src.node.parentElement)
          flash(src.currentRect)
          return {
            node: describe(src.node),
            interactive: !!(el && el.closest('a,button,input,select,textarea,[role=button],[role=tab],[role=link]')),
            from: rect(src.previousRect), to: rect(src.currentRect),
          }
        }),
      })
    }
  }).observe({ type: 'layout-shift', buffered: true })
})(%s)"""


def slug(s):
    return re.sub(r'^-|-$', '', re.sub(r'[^a-z0-9]+', '-', s.lower())) or 'home'


def cls(shifts):
    """CLS as Chrome scores it: the largest window of shifts without recent input, under 1s apart, at most 5s long"""
    best = total = 0
    start = last = float('-inf')
    for s in shifts:
        if s['afterInput']:
            continue
        if s['t'] - last > 1000 or s['t'] - start > 5000:
            total, start = 0, s['t']
        total += s['value']
        last = s['t']
        best = max(best, total)
    return round(best, 4)


def address(base, route):
    sep = '&' if '?' in route else '?'
    return base + route + sep + 'e2e'


def measure(b, base, network, name, route, steps, width_name, dir):
    w, h = WIDTHS[width_name]
    phone = width_name == 'phone'
    ctx = b.new_context(viewport={'width': w, 'height': h}, is_mobile=phone, has_touch=phone,
                        record_video_dir=os.path.join(dir, '.tmp'), record_video_size={'width': w, 'height': h})
    ctx.add_init_script(OBSERVE % ('false' if os.environ.get('NO_OUTLINES') == '1' else 'true'))
    p = ctx.new_page()
    cdp = ctx.new_cdp_session(p)
    cdp.send('Network.enable')
    cdp.send('Network.setCacheDisabled', {'cacheDisabled': True})
    if network:
        cdp.send('Network.emulateNetworkConditions', {'offline': False, **NETWORK[network]})
    if phone:
        cdp.send('Emulation.setCPUThrottlingRate', {'rate': 4})
    error = None
    try:
        p.goto(address(base, route), wait_until='load', timeout=120000)
        try:
            p.wait_for_load_state('networkidle', timeout=30000)
        except Exception:
            pass
        wait_app(p)
        p.wait_for_timeout(SETTLE)
        if steps:
            p.evaluate("window.__phase = 'flow'")
            steps(p)
            p.wait_for_timeout(SETTLE)
    except Exception as e:
        error = str(e).split('\n')[0]
    try:
        shifts = p.evaluate('window.__shifts || []')
    except Exception:
        shifts = []
    video = p.video
    ctx.close()
    file = f'{slug(name)}-{width_name}.webm'
    if video:
        video.save_as(os.path.join(dir, file))
    return {'name': name, 'route': route, 'width': width_name, 'video': file, 'error': error,
            'cls': cls([s for s in shifts if s['phase'] == 'load']), 'shifts': shifts}


def write_report(dir, label, results):
    with open(os.path.join(dir, 'report.json'), 'w') as f:
        json.dump(results, f, indent=2)
    lines = [f'# Layout shifts: {label}', '', '| Screen | Width | CLS on load | Shifts | Moved a control | After input |', '| --- | --- | --- | --- | --- | --- |']
    for r in results:
        moved = sum(1 for s in r['shifts'] if any(x['interactive'] for x in s['sources']))
        after = sum(1 for s in r['shifts'] if s['afterInput'])
        lines.append(f"| {r['name']} | {r['width']} | {r['cls']} | {len(r['shifts'])} | {moved} | {after} |")
    for r in results:
        lines += ['', f"## {r['name']} ({r['width']})", '', f"Route `{r['route']}` · video `{r['video']}`"]
        if r['error']:
            lines += ['', f"**Error:** {r['error']}"]
        if not r['shifts']:
            lines += ['', 'No shifts recorded.']
            continue
        for s in r['shifts']:
            tags = ', '.join(t for t in [s['phase'], s['afterInput'] and 'after input', any(x['interactive'] for x in s['sources']) and 'moved a control'] if t)
            lines += ['', f"- **{s['t']}ms**, score {s['value']} ({tags})"]
            for x in s['sources']:
                fr, to = x['from'], x['to']
                move = f"({fr['x']},{fr['y']} {fr['w']}×{fr['h']}) → ({to['x']},{to['y']} {to['w']}×{to['h']})" if fr and to else ''
                lines.append(f"  - `{x['node']}` {move}")
    with open(os.path.join(dir, 'report.md'), 'w') as f:
        f.write('\n'.join(lines) + '\n')


def run(base, label, only, network):
    base = base.rstrip('/')
    dir = os.path.join(ROOT, slug(label))
    shutil.rmtree(dir, ignore_errors=True)
    os.makedirs(dir)
    targets = [(n, r, None) for n, r in SCREENS] + list(FLOWS)
    if only:
        targets = [t for t in targets if slug(t[0]) in {slug(o) for o in only}]
    results = []
    with sync_playwright() as pw:
        b = launch(pw)
        for name, route, steps in targets:
            for width_name in WIDTHS:
                r = measure(b, base, network, name, route, steps, width_name, dir)
                results.append(r)
                mark = '!' if r['error'] else ('x' if r['shifts'] else 'ok')
                print(f"{mark} {name} {width_name}: {len(r['shifts'])} shifts, CLS {r['cls']}" + (f" ({r['error']})" if r['error'] else ''), flush=True)
        b.close()
    shutil.rmtree(os.path.join(dir, '.tmp'), ignore_errors=True)
    write_report(dir, label, results)
    print('\n' + os.path.relpath(os.path.join(dir, 'report.md')))
    return results


def compare(before_label, after_label):
    before, after = os.path.join(ROOT, slug(before_label)), os.path.join(ROOT, slug(after_label))
    out = os.path.join(ROOT, 'compare')
    os.makedirs(out, exist_ok=True)
    for file in sorted(f for f in os.listdir(before) if f.endswith('.webm')):
        if not os.path.exists(os.path.join(after, file)):
            continue
        dest = os.path.join(out, file[:-5] + '.mp4')
        # Before on the left, after on the right, a white gap between
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', os.path.join(before, file), '-i', os.path.join(after, file),
                        '-filter_complex', '[0:v]pad=iw+24:ih:0:0:white[l];[l][1:v]hstack=inputs=2,pad=ceil(iw/2)*2:ceil(ih/2)*2',
                        '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', dest], check=True)
        print(os.path.relpath(dest))


if __name__ == '__main__':
    args = sys.argv[1:]
    opts = {}
    for key in ('--only', '--network'):
        if key in args:
            i = args.index(key)
            opts[key] = args[i + 1]
            del args[i:i + 2]
    if len(args) == 3 and args[0] == 'run':
        net = opts.get('--network', 'slow4g')
        run(args[1], args[2], opts['--only'].split(',') if '--only' in opts else None, None if net == 'off' else net)
    elif len(args) == 3 and args[0] == 'compare':
        compare(args[1], args[2])
    else:
        print(__doc__)
        sys.exit(2)
