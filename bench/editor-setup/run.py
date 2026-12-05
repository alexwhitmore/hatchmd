"""One prompt, a fresh app: how well does a coding agent set up Hatch's editor, compared with Tiptap?

Each run copies template/ (a bare Vite + React app with a note in src/note.md)
to a folder outside the repo, gives the agent task.md with the library named,
and scores the result with grade.py: it builds, the note shows with its task
list, table and code block, edits save to localStorage as Markdown and survive
a reload, Ctrl+B works, the console is clean, and the saved Markdown is the
note changed only where it was typed.

    python3 bench/editor-setup/run.py                       # claude:haiku, both libraries, 3 runs each
    python3 bench/editor-setup/run.py --model sonnet --repeat 1 --libs hatch

Results: .eval-editor/<time>/report.md, with each run's app, agent log and checks.
For @hatch/editor the run installs the package built from this checkout (scripts/build-editor-package.ts),
since it isn't on npm. Tiptap comes from npm, installed by the agent.
"""
import argparse
import json
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
LIBS = {
    'hatch': '@hatch/editor (already installed)',
    'tiptap': 'Tiptap (install the packages you need from npm)',
}
TOOLS = 'Read,Edit,Write,MultiEdit,Glob,Grep,TodoWrite,WebFetch,WebSearch,Bash(npm:*),Bash(npx:*),Bash(ls:*),Bash(cat:*),Bash(head:*),Bash(tail:*),Bash(grep:*),Bash(find:*)'

ap = argparse.ArgumentParser()
ap.add_argument('--model', default='haiku')
ap.add_argument('--repeat', type=int, default=3)
ap.add_argument('--libs', nargs='+', default=list(LIBS))
ap.add_argument('--jobs', type=int, default=3)
ap.add_argument('--out', default=None, help='folder for results (default: .eval-editor/<time> next to the repo)')
args = ap.parse_args()

out = Path(args.out) if args.out else ROOT.parent / '.eval-editor' / time.strftime('%Y%m%d-%H%M%S')
out.mkdir(parents=True, exist_ok=True)
py = str(ROOT / '.venv/bin/python') if (ROOT / '.venv/bin/python').exists() else sys.executable

# One install of the template's packages, copied into every run
cache = out / '_template'
shutil.copytree(HERE / 'template', cache)
subprocess.run(['npm', 'install', '--silent', '--no-audit', '--no-fund'], cwd=cache, check=True)
tarball = None
if 'hatch' in args.libs:
    subprocess.run(['node_modules/.bin/tsx', 'scripts/build-editor-package.ts'], cwd=ROOT, check=True)
    subprocess.run(['npm', 'pack', '--silent', '--pack-destination', str(out)], cwd=ROOT / 'packages/editor/dist', check=True, capture_output=True)
    tarball = next(out.glob('hatch-editor-*.tgz'))


def one(lib: str, n: int) -> dict:
    run = out / f'{lib}-{n}'
    app = run / 'app'
    shutil.copytree(cache, app, symlinks=True)
    if lib == 'hatch':
        (app / 'vendor').mkdir()
        shutil.copy(tarball, app / 'vendor')
        subprocess.run(['npm', 'install', '--silent', '--no-audit', '--no-fund', f'./vendor/{tarball.name}'], cwd=app, check=True)
    prompt = (HERE / 'task.md').read_text().replace('{LIBRARY}', LIBS[lib])
    t = time.time()
    agent = subprocess.run(
        ['claude', '-p', prompt, '--model', args.model, '--output-format', 'json', '--permission-mode', 'acceptEdits', '--no-session-persistence', '--allowedTools', TOOLS],
        cwd=app, capture_output=True, text=True, timeout=1800,
    )
    minutes = (time.time() - t) / 60
    (run / 'agent.log').write_text(agent.stdout + '\n' + agent.stderr)
    try:
        info = json.loads(agent.stdout)
    except json.JSONDecodeError:
        info = {}
    graded = subprocess.run([py, str(HERE / 'grade.py'), str(app)], capture_output=True, text=True, timeout=900)
    (run / 'grade.log').write_text(graded.stdout + '\n' + graded.stderr)
    try:
        score = json.loads(graded.stdout.strip().splitlines()[-1])
    except (json.JSONDecodeError, IndexError):
        score = {'score': 0, 'max': 9, 'checks': [{'name': 'grader ran', 'weight': 0, 'ok': False, 'detail': graded.stderr[-300:]}]}
    return {'lib': lib, 'n': n, 'minutes': round(minutes, 1), 'cost': info.get('total_cost_usd'), 'turns': info.get('num_turns'), **score}


jobs = [(lib, n) for lib in args.libs for n in range(1, args.repeat + 1)]
with ThreadPoolExecutor(args.jobs) as pool:
    results = list(pool.map(lambda j: one(*j), jobs))
(out / 'results.json').write_text(json.dumps(results, indent=2))

lines = [f'# Editor setup eval: claude:{args.model}, {args.repeat} runs per library', '', '| Library | Run | Score | Minutes | Cost | Turns | Failed checks |', '|---|---|---|---|---|---|---|']
for r in results:
    failed = ', '.join(c['name'] for c in r['checks'] if not c['ok']) or 'none'
    cost = f"${r['cost']:.2f}" if r['cost'] is not None else '?'
    lines.append(f"| {r['lib']} | {r['n']} | {r['score']}/{r['max']} | {r['minutes']} | {cost} | {r['turns']} | {failed} |")
lines += ['', '| Library | Average score | Full marks | Average minutes | Average cost |', '|---|---|---|---|---|']
for lib in args.libs:
    rs = [r for r in results if r['lib'] == lib]
    costs = [r['cost'] for r in rs if r['cost'] is not None]
    lines.append(f"| {lib} | {sum(r['score'] for r in rs) / len(rs):.1f}/9 | {sum(r['score'] == r['max'] for r in rs)}/{len(rs)} | {sum(r['minutes'] for r in rs) / len(rs):.1f} | {'$%.2f' % (sum(costs) / len(costs)) if costs else '?'} |")
(out / 'report.md').write_text('\n'.join(lines) + '\n')
print('\n'.join(lines))
print(f'\n{out}')
