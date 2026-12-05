"""Lighthouse audit of a production build: best practices, accessibility, SEO and performance, with minimum scores.

Usage: python3 scripts/web-audit.py <url> [more urls]

Slow (about half a minute a page) and it downloads Lighthouse the first time,
so it isn't part of every check. Run it now and then, and before a release:
  cd apps/web && npx vite build && npx vite preview --port 4290
  python3 scripts/web-audit.py http://localhost:4290/
Published sites can be audited too: build them with build_sites() from
scripts/responsive-check.py and serve each site at its own port root, since
robots.txt and llms.txt are looked up there.

Each failing category lists the audits that cost it points. Lighthouse's
throttled performance score swings by 20 points between runs on a busy
machine, so a page gets up to three runs and keeps its best. A real slowdown
fails all three; scripts/perf-budget.py holds the exact numbers.
"""
import json, os, subprocess, sys, tempfile
from pathlib import Path

URLS = [u for u in sys.argv[1:] if u.startswith('http')]
if not URLS: sys.exit(__doc__)
MIN = {'best-practices': 100, 'accessibility': 100, 'seo': 100, 'performance': 90}
LIGHTHOUSE = 'lighthouse@13'
CHROME = os.environ.get('CHROME_PATH') or next((p for p in ['/opt/pw-browsers/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'] if Path(p).exists()), None)

failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:900]}]'))
    if not ok: failures.append(name)

def lighthouse(url, form):
    """One Lighthouse run's report, or the error it gave"""
    out = Path(tempfile.mkdtemp()) / 'report.json'
    args = ['npx', '-y', LIGHTHOUSE, url, '--quiet', '--output=json', f'--output-path={out}', '--only-categories=' + ','.join(MIN),
            '--chrome-flags=--headless=new --no-sandbox']
    if form == 'desktop': args.append('--preset=desktop')
    env = {**os.environ, **({'CHROME_PATH': CHROME} if CHROME else {})}
    run = subprocess.run(args, env=env, capture_output=True, text=True)
    return json.loads(out.read_text()) if not run.returncode and out.exists() else run.stderr[-600:]

score = lambda report, cat: round((report['categories'][cat]['score'] or 0) * 100)

for url in URLS:
    for form in ['mobile', 'desktop']:
        report = lighthouse(url, form)
        for _ in range(2):
            if isinstance(report, str) or score(report, 'performance') >= MIN['performance']: break
            again = lighthouse(url, form)
            if not isinstance(again, str) and score(again, 'performance') > score(report, 'performance'): report = again
        if isinstance(report, str):
            check(f'{url} ({form}): Lighthouse ran', False, report)
            continue
        for cat, least in MIN.items():
            c = report['categories'][cat]
            got = score(report, cat)
            # What cost the points: each audit in the category that didn't pass
            lost = [a['id'] for ref in c['auditRefs'] if ref['weight'] > 0 and (a := report['audits'][ref['id']])['score'] is not None and a['score'] < 1]
            check(f'{url} ({form}): {c["title"]} {got} (at least {least})', got >= least, lost)
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
