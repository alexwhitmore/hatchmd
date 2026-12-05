"""Compare the speed of two builds on one machine, taking turns so drift hits both.

Usage: python3 scripts/perf-ab.py <A> <B> [--rounds 5]

A and B are each a URL of a running production build, a git ref (main, a branch,
a commit), or "." for this checkout as it is now, uncommitted changes included.
A ref is built in a temporary worktree and served on its own port.

Why not just run perf-budget.py twice: the time budgets have lots of headroom
for slow machines, so a 20% slowdown passes, and two runs minutes apart differ
by more than most changes. Here the builds run in turns (A B, then B A, ...),
each number is the median of its rounds, and a change only counts when the
medians are further apart than either side's own spread. Sizes don't vary, so
any change in a size counts.

Run the same build as A and B (python3 scripts/perf-ab.py main main) to see how
noisy this machine is before trusting a small difference.
"""

import argparse, json, os, shutil, signal, statistics, subprocess, sys, tempfile, time, urllib.error, urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# Same Python as check.sh: the project's .venv when there is one
PY = str(ROOT / '.venv/bin/python') if (ROOT / '.venv/bin/python').exists() else sys.executable


def up(url):
    try:
        urllib.request.urlopen(url, timeout=2)
        return True
    except urllib.error.HTTPError:
        return True  # something answers there, even if not with a page
    except Exception:
        return False


def free_port(start):
    port = start
    while up(f'http://localhost:{port}/'):
        port += 1
    return port


class Build:
    """One side of the comparison: a URL, or a ref built and served here."""

    def __init__(self, spec, port, tmp):
        self.spec, self.proc, self.worktree = spec, None, None
        if spec.startswith('http'):
            self.url = spec.rstrip('/')
            return
        src = ROOT
        if spec != '.':
            self.worktree = Path(tmp) / f'tree-{port}'
            subprocess.run(['git', 'worktree', 'add', '--detach', '--quiet', str(self.worktree), spec], cwd=ROOT, check=True)
            subprocess.run(['pnpm', 'install', '--frozen-lockfile', '--prefer-offline', '--silent'], cwd=self.worktree, check=True)
            src = self.worktree
        out = Path(tmp) / f'build-{port}'
        print(f'building {spec}', flush=True)
        subprocess.run(['npx', 'vite', 'build', '--outDir', str(out), '--logLevel', 'error'], cwd=src / 'apps/web', check=True)
        # Vite allows one preview per checkout unless told otherwise, and this may run two from one
        self.proc = subprocess.Popen(
            ['npx', 'vite', 'preview', '--bypass-lock', '--outDir', str(out), '--port', str(port), '--strictPort'],
            cwd=src / 'apps/web',
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,  # npx starts vite as a child: stopping the group stops both
        )
        self.url = f'http://localhost:{port}'
        for _ in range(60):
            if up(self.url + '/'):
                return
            time.sleep(0.5)
        raise SystemExit(f'{spec}: the preview server did not start')

    def measure(self):
        r = subprocess.run([PY, str(ROOT / 'scripts/perf-budget.py'), self.url, '--json'], capture_output=True, text=True)
        lines = [l for l in r.stdout.splitlines() if l.startswith('{')]
        if r.returncode or not lines:
            raise SystemExit(f'{self.spec}: perf-budget.py failed\n{r.stdout[-800:]}{r.stderr[-800:]}')
        return json.loads(lines[-1])

    def close(self):
        if self.proc:
            os.killpg(self.proc.pid, signal.SIGTERM)
            self.proc.wait()
        if self.worktree:
            subprocess.run(['git', 'worktree', 'remove', '--force', str(self.worktree)], cwd=ROOT)


def verdict(name, a, b):
    ma, mb = statistics.median(a), statistics.median(b)
    if ma == mb:
        return 'same'
    if 'kB' not in name:
        # With two samples a side, one lucky run reads as a change (seen comparing a build with itself)
        if len(a) < 3:
            return 'noise'
        spread = max(max(a) - min(a), max(b) - min(b))
        if abs(mb - ma) <= spread or abs(mb - ma) <= 0.02 * max(ma, 1):
            return 'noise'
    if 'kB' in name:
        return 'B bigger' if mb > ma else 'B smaller'
    return 'B slower' if mb > ma else 'B faster'


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('a')
    ap.add_argument('b')
    ap.add_argument('--rounds', type=int, default=5)
    args = ap.parse_args()
    tmp = tempfile.mkdtemp(prefix='perf-ab-')
    builds = []
    try:
        # A is serving by the time B looks for a port, so they never share one
        builds.append(Build(args.a, free_port(4380), tmp))
        builds.append(Build(args.b, free_port(4380), tmp))
        samples = [{}, {}]
        for r in range(args.rounds):
            order = (0, 1) if r % 2 == 0 else (1, 0)
            for i in order:
                print(f'round {r + 1}/{args.rounds}: {"AB"[i]}', flush=True)
                for name, value in builds[i].measure().items():
                    samples[i].setdefault(name, []).append(value)
        names = [n for n in samples[0] if n in samples[1]]
        width = max(map(len, names))
        print(f'\nA = {args.a}, B = {args.b}, {args.rounds} rounds each, medians\n')
        print(f'{"".ljust(width)}  {"A":>8}  {"B":>8}  {"change":>8}')
        for name in names:
            a, b = samples[0][name], samples[1][name]
            ma, mb = statistics.median(a), statistics.median(b)
            change = f'{(mb - ma) / ma * 100:+.1f}%' if ma else '-'
            print(f'{name.ljust(width)}  {ma:>8g}  {mb:>8g}  {change:>8}  {verdict(name, a, b)}')
    finally:
        for b in builds:
            b.close()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    main()
