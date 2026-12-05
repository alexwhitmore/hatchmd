"""Short demo videos of what you can build on Hatch, for posts: recorded in a
real browser from apps/shadcn-demo, then made into MP4s.

- live.mp4: two people side by side. One types in the chat and the other sees
  "is typing", then the message. The other drags a card and it moves on the
  first screen too. Every card and message is a Markdown note.
- grid.mp4: a million-row CSV opens at once, scrolls, and sorts.
- agent.mp4 (with --agent): a real model, through the AI SDK with a Hatch
  vault as memory, turns a standup into board cards and a chat post while the
  board and chat beside it update (apps/shadcn-demo/src/agent). Needs
  ANTHROPIC_API_KEY (or AI_GATEWAY_API_KEY) in the environment. A run longer
  than 30 seconds is sped up to fit, and the script says by how much.

Usage: python3 scripts/demo-videos.py <out dir> [--agent | --only-agent]
Needs ffmpeg (FFMPEG names another binary). Set HATCH_CHROME to a Chrome binary when Playwright has none.
"""
import base64
import functools
import os
import http.server
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

ROOT = Path(__file__).resolve().parent.parent
ARGS = [a for a in sys.argv[1:] if not a.startswith('--')]
OUT = Path(ARGS[0] if ARGS else 'demo-videos').resolve()
OUT.mkdir(parents=True, exist_ok=True)
W, H = 1920, 1080

site = Path(tempfile.mkdtemp(prefix='hatch-demo-'))
subprocess.run(['npx', 'tsx', 'scripts/build-editor-package.ts'], cwd=ROOT, check=True, stdout=subprocess.DEVNULL)
subprocess.run(['npx', 'vite', 'build', '--outDir', str(site), '--emptyOutDir', '--logLevel', 'error'], cwd=ROOT / 'apps/shadcn-demo', check=True)
# Two people on one screen: the same app twice, as Alex and as Sam. Same origin, so they share the vault and its live hints
(site / 'split.html').write_text(f"""<!doctype html><meta charset="utf-8"><title>Live</title>
<style>html,body{{margin:0;height:100%;background:#0a0a0a}}body{{display:grid;grid-template-columns:1fr 1fr;gap:2px}}
iframe{{border:0;width:100%;height:100%;background:#fff}}</style>
<iframe id="alex" src="/?as=Alex&show=board,chat&title=Alex%27s%20screen&about=Every%20card%20and%20message%20is%20a%20Markdown%20note%20in%20one%20vault."></iframe><iframe id="sam" src="/?as=Sam&show=board,chat&title=Sam%27s%20screen&about=Same%20vault.%20Built%20with%20npx%20shadcn%20add%20%40hatch%2Fboard%20%40hatch%2Fchat."></iframe>""")

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0)); return s.getsockname()[1]
port = free_port()
server = http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Quiet, directory=str(site)))
threading.Thread(target=server.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{port}'

def record(pw, name, run, fit=None):
    """Chrome's screencast (a frame each time the screen changes), timed, then H.264 for X and the rest"""
    b = launch(pw, args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': W, 'height': H}, color_scheme='light')
    p = ctx.new_page()
    cdp = ctx.new_cdp_session(p)
    frames = []
    def frame(e):
        frames.append((e['metadata']['timestamp'], base64.b64decode(e['data'])))
        cdp.send('Page.screencastFrameAck', {'sessionId': e['sessionId']})
    cdp.on('Page.screencastFrame', frame)
    cdp.send('Page.startScreencast', {'format': 'jpeg', 'quality': 92, 'maxWidth': W, 'maxHeight': H})
    ready = run(p)
    end = time.time()
    cdp.send('Page.stopScreencast')
    ctx.close(); b.close()
    # Start when the page had drawn: the last frame before `ready` is the first shown
    start = max([t for t, _ in frames if t <= ready] or [frames[0][0]])
    shown = [(t, d) for t, d in frames if t >= start]
    tmp = Path(tempfile.mkdtemp(prefix='hatch-rec-'))
    lines = []
    for k, (t, d) in enumerate(shown):
        (tmp / f'{k:05}.jpg').write_bytes(d)
        nxt = shown[k + 1][0] if k + 1 < len(shown) else end
        lines += [f"file '{k:05}.jpg'", f'duration {max(nxt - t, 1 / 60):.4f}']
    lines.append(f"file '{len(shown) - 1:05}.jpg'")
    (tmp / 'list.txt').write_text('\n'.join(lines) + '\n')
    mp4 = OUT / name
    # Speed up a long take to fit `fit` seconds
    speed = max(1.0, (end - start) / fit) if fit else 1.0
    if speed > 1: print(f'{name}: sped up {speed:.1f}x')
    subprocess.run([os.environ.get('FFMPEG', 'ffmpeg'), '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', str(tmp / 'list.txt'), '-vf', f'setpts=PTS/{speed:.4f},fps=60,scale={W}:{H}:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-crf', '18', '-preset', 'slow', '-movflags', '+faststart', '-an', str(mp4)], check=True)
    shutil.rmtree(tmp, ignore_errors=True)
    print('wrote', mp4, f'{end - start:.1f}s')

def live(p):
    p.goto(f'{URL}/split.html')
    alex = p.frame_locator('#alex'); sam = p.frame_locator('#sam')
    alex.locator('[aria-label="Website board"]').wait_for(); sam.locator('[aria-label="Website board"]').wait_for()
    sam.locator('section[aria-label="#general"] li').first.wait_for()
    p.wait_for_timeout(400)
    ready = time.time()
    p.wait_for_timeout(900)
    box = alex.get_by_role('textbox', name='Message #general')
    box.click()
    box.press_sequentially('Registry is live. npx shadcn add @hatch/board', delay=55)
    p.wait_for_timeout(700)
    box.press('Enter')
    p.wait_for_timeout(1400)
    # Sam moves a card (focus it, then the right arrow key); it moves on Alex's screen too
    card = sam.locator('section[data-status="Todo"] [aria-roledescription="card"]').first
    card.focus(); p.wait_for_timeout(700)
    p.keyboard.press('ArrowRight')
    p.wait_for_timeout(2200)
    return ready

def grid(p):
    p.goto(f'{URL}/?show=grid&rows=1000000&title=A%20million%20rows&about=A%20CSV%20in%20the%20browser%2C%20drawn%20a%20screen%20at%20a%20time.%20Scroll%2C%20sort%2C%20edit.%20npx%20shadcn%20add%20%40hatch%2Fgrid')
    p.wait_for_function("Number(document.querySelector('.h-csv')?.getAttribute('aria-rowcount')) > 1000000", timeout=60000)
    p.wait_for_timeout(300)
    ready = time.time()
    p.wait_for_timeout(800)
    g = p.locator('.h-csv')
    g.hover()
    for _ in range(14):
        p.mouse.wheel(0, 2400); p.wait_for_timeout(60)
    p.wait_for_timeout(500)
    p.keyboard.press('Control+End' if sys.platform != 'darwin' else 'Meta+ArrowDown')
    p.wait_for_timeout(900)
    g.locator('.h-csv-row').nth(1).locator('.h-csv-cell').nth(5).click(button='right')
    p.wait_for_timeout(500)
    p.get_by_role('menuitem', name='Sort descending').click()
    p.wait_for_timeout(1800)
    return ready

def agent(p):
    port = free_port()
    env = {**os.environ, 'PORT': str(port), 'DEMO_DIST': str(site)}
    srv = subprocess.Popen(['npx', 'tsx', 'src/agent/server.ts'], cwd=ROOT / 'apps/shadcn-demo', env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
    try:
        line = srv.stdout.readline()
        if 'Agent demo on' not in line: raise SystemExit('agent demo server: ' + line + srv.stdout.read())
        base = f'http://127.0.0.1:{port}'
        p.goto(f'{base}/split.html')
        p.frame_locator('#app').locator('[aria-label="Website board"]').wait_for(timeout=20000)
        p.frame_locator('#agent').locator('h1').wait_for()
        p.wait_for_timeout(400)
        ready = time.time()
        p.wait_for_timeout(1200)
        p.evaluate("fetch('/run', { method: 'POST' })")
        # The answer arrives last; then hold on the result
        p.frame_locator('#agent').locator('#answer:not(:empty)').wait_for(timeout=300000)
        p.wait_for_function("() => document.querySelector('#agent').contentDocument.getElementById('answer').dataset.done === '1'", timeout=120000)
        p.wait_for_timeout(3500)
        return ready
    finally:
        srv.terminate()

with sync_playwright() as pw:
    if '--only-agent' not in sys.argv:
        record(pw, 'live.mp4', live)
        record(pw, 'grid.mp4', grid)
    if '--agent' in sys.argv or '--only-agent' in sys.argv:
        record(pw, 'agent.mp4', agent, fit=30)
server.shutdown()
