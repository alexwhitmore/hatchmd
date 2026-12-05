"""Size and speed budgets for the desktop app: how big the installed app is, how fast it opens and how much memory it holds.

Usage: python3 scripts/desktop-budget.py             build the app, measure it, fail on any budget it's over
       python3 scripts/desktop-budget.py --no-build  measure the app already in apps/desktop/release
       python3 scripts/desktop-budget.py --measure   print the numbers only, never fail
       python3 scripts/desktop-budget.py --record    also add this run to scripts/desktop-history.jsonl (commit it)
       python3 scripts/desktop-budget.py --history   print the recorded runs, oldest first

It builds an unpacked app (electron-builder --dir, no installer, no signing),
then opens it several times with HATCH_PERF set: the app uses a throwaway
profile, reports when it was ready and its memory once settled, and quits.
The first launch has empty caches (a fresh install); the rest are the
everyday case. On Linux without a screen it runs under xvfb-run.

Budgets live in scripts/desktop-budgets.json. Sizes differ by platform (the
Electron runtime is most of the app), so each platform has its own. When a
change makes the app smaller or faster, lower the budget so the gain is kept.
"""
import gzip, json, os, platform, re, shutil, signal, statistics, subprocess, sys, tempfile, time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DESKTOP = ROOT / 'apps' / 'desktop'
RELEASE = DESKTOP / 'release'
BUDGETS = json.loads((Path(__file__).parent / 'desktop-budgets.json').read_text())
HISTORY = Path(__file__).parent / 'desktop-history.jsonl'
PLATFORM = {'darwin': 'mac', 'win32': 'windows'}.get(sys.platform, 'linux')
LAUNCHES = 5


def history():
    rows = [json.loads(l) for l in HISTORY.read_text().splitlines() if l.strip()] if HISTORY.exists() else []
    if not rows:
        print('No runs recorded yet. Run with --record to add one.')
        return
    keys = list(dict.fromkeys(k for r in rows for k in r['numbers']))
    for k in keys:
        print(f'{k}:')
        for r in rows:
            if k in r['numbers']: print(f"  {r['date']}  {r['commit']}  {r['platform']:7}  {r['numbers'][k]}")


def du(path: Path) -> int:
    if path.is_file() or path.is_symlink(): return path.lstat().st_size
    return sum(f.lstat().st_size for f in path.rglob('*') if f.is_file() and not f.is_symlink())


def mb(n): return round(n / 1024 / 1024, 1)


def fail(why):
    print('FAIL ' + why)
    sys.exit(1)


def find_app():
    """The unpacked app electron-builder made: (folder to size, executable, resources folder)"""
    if PLATFORM == 'mac':
        # This Mac's own architecture only, so a leftover build for the other one is never measured
        for d in (('mac-arm64',) if platform.machine() == 'arm64' else ('mac', 'mac-x64')):
            app = RELEASE / d / 'Hatch.app'
            if app.exists(): return app, app / 'Contents' / 'MacOS' / 'Hatch', app / 'Contents' / 'Resources'
    elif PLATFORM == 'windows':
        d = RELEASE / 'win-unpacked'
        if d.exists(): return d, d / 'Hatch.exe', d / 'resources'
    else:
        d = RELEASE / 'linux-unpacked'
        if d.exists(): return d, d / 'hatch', d / 'resources'
    fail(f'No unpacked app in {RELEASE}. Run without --no-build.')


def build():
    print('building the desktop app (unpacked, unsigned)...', flush=True)
    # Only this machine's architecture, never signed or notarized: this measures the app, it isn't a release
    # shutil.which finds pnpm.cmd on Windows, which a plain 'pnpm' doesn't
    args = [shutil.which('pnpm') or 'pnpm', '--filter', '@hatch/desktop', 'dist:dir', '-c.mac.notarize=false', '-c.mac.target=dir']
    env = {**os.environ, 'CSC_IDENTITY_AUTO_DISCOVERY': 'false'}
    if PLATFORM == 'mac': args += ['--arm64' if platform.machine() == 'arm64' else '--x64']
    r = subprocess.run(args, cwd=ROOT, env=env, capture_output=True, text=True)
    if r.returncode:
        print(r.stdout[-3000:], r.stderr[-3000:])
        fail('The desktop build failed.')


def startup_js(dist: Path) -> float:
    """What the window loads before it can draw: the page's scripts and the modules it preloads, gzipped, in kB"""
    html = (dist / 'index.html').read_text()
    srcs = re.findall(r'<script[^>]*\bsrc="([^"]+)"', html) + re.findall(r'<link[^>]*rel="modulepreload"[^>]*href="([^"]+)"', html)
    return round(sum(len(gzip.compress((dist / s.lstrip('./')).read_bytes(), 9)) for s in dict.fromkeys(srcs)) / 1024, 1)


def launch(exe: Path, profile: Path, vault: Path) -> dict:
    env = {**os.environ, 'HATCH_PERF': str(profile), 'HATCH_VAULT': str(vault), 'HATCH_NO_UPDATES': '1'}
    args = [str(exe)]
    if PLATFORM == 'linux':
        args += ['--no-sandbox'] if os.geteuid() == 0 else []
        if not os.environ.get('DISPLAY') and not os.environ.get('WAYLAND_DISPLAY'):
            if not shutil.which('xvfb-run'): fail('No screen and no xvfb-run: install xvfb (apt install xvfb) to open the app here.')
            args = ['xvfb-run', '-a'] + args
    # Its own process group, so a hung launch is stopped with everything it started (xvfb-run's X server too)
    p = subprocess.Popen(args, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=PLATFORM != 'windows')
    try:
        out, err = p.communicate(timeout=60)
    except subprocess.TimeoutExpired:
        os.killpg(p.pid, signal.SIGKILL) if PLATFORM != 'windows' else p.kill()
        p.communicate()
        fail('The app did not quit within 60 seconds of launching.')
    line = next((l for l in out.splitlines() if l.startswith('[perf] ')), None)
    if not line:
        print(out[-2000:], err[-2000:])
        fail('The app quit without reporting its timings.')
    return json.loads(line[7:])


def main():
    if '--history' in sys.argv: return history()
    measure, record = '--measure' in sys.argv, '--record' in sys.argv
    if '--no-build' not in sys.argv: build()
    app, exe, resources = find_app()
    got = {}
    got['app on disk (MB)'] = mb(du(app))
    got["Hatch's own files (MB)"] = mb(du(resources / 'app.asar') + (du(resources / 'app.asar.unpacked') if (resources / 'app.asar.unpacked').exists() else 0))
    got['main process JS (kB)'] = round((DESKTOP / 'out' / 'main.cjs').stat().st_size / 1024)
    # The packaged copy (it's unpacked from the asar), so --no-build measures the app it launches
    got['MCP server JS (kB)'] = round((resources / 'app.asar.unpacked' / 'out' / 'mcp.cjs').stat().st_size / 1024)
    got['window startup JS (kB, gzip)'] = startup_js(DESKTOP / 'dist')

    budgets = {**BUDGETS['budgets'], **BUDGETS.get(PLATFORM, {})}
    is_over = lambda k: budgets.get(k) is not None and got[k] > budgets[k]
    with tempfile.TemporaryDirectory() as tmp:
        vault = Path(tmp) / 'vault'
        vault.mkdir()
        (vault / 'Welcome.md').write_text('# Welcome\n\n' + '\n\n'.join(f'Paragraph {i} of a note with some words in it.' for i in range(200)) + '\n')
        for i in range(300): (vault / f'Note {i}.md').write_text(f'# Note {i}\n\nA link to [[Welcome]] and #tag{i % 7}.\n')
        profile = Path(tmp) / 'profile'
        first = launch(exe, profile, vault)
        rest = [launch(exe, profile, vault) for _ in range(LAUNCHES - 1)]
        got['first launch: window shown (ms)'] = first['shown']
        timed = ['launch: main process JS ran (ms)', 'launch: app ready (ms)', 'launch: window shown (ms)', 'memory once settled (MB)']

        def settle(runs):
            med = lambda k: round(statistics.median(r[k] for r in runs))
            # From the first line of Hatch's main process code to the last import loaded: what main.cjs costs every launch
            return dict(zip(timed, [round(statistics.median(r['main'] - r['code'] for r in runs)), med('ready'), med('shown'), med('memory')]))

        got.update(settle(rest))
        # A busy machine can slow one series of launches: times over budget get one more series, and the better of the two counts
        if any(is_over(k) for k in timed) and not measure:
            print('a launch time or memory is over budget; launching again to rule out a busy machine', flush=True)
            again = settle([launch(exe, profile, vault) for _ in range(LAUNCHES - 1)])
            got.update({k: min(got[k], again[k]) for k in timed})

    over = []
    for k, v in got.items():
        b = budgets.get(k)
        mark = '  OVER' if is_over(k) else ''
        print(f'{k:40} {v:>9}' + (f'   budget {b}' if b is not None else '   (no budget on this platform)') + mark)
        if is_over(k): over.append(k)
    print('memory by process (MB): ' + ', '.join(f'{t} {statistics.median(r["byType"].get(t, 0) for r in rest):.0f}' for t in rest[0]['byType']))

    if record:
        commit = subprocess.run(['git', 'rev-parse', '--short', 'HEAD'], cwd=ROOT, capture_output=True, text=True).stdout.strip()
        # Measured before committing: the numbers belong to the change about to be committed on top of HEAD
        if subprocess.run(['git', 'status', '--porcelain', '--untracked-files=no'], cwd=ROOT, capture_output=True, text=True).stdout.strip(): commit += '+changes'
        with HISTORY.open('a') as f:
            f.write(json.dumps({'date': time.strftime('%Y-%m-%d'), 'commit': commit, 'platform': f'{PLATFORM}-{platform.machine()}', 'numbers': got}) + '\n')
        print(f'recorded in {HISTORY.relative_to(ROOT)}')
    if over and not measure:
        print('FAIL over budget: ' + ', '.join(over) + '. Find what grew (see docs/desktop-size.md); raise a budget only with a reason in the commit.')
        sys.exit(1)
    print('desktop budgets passed')


main()
