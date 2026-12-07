#!/usr/bin/env python3
"""Agent eval: can a coding agent (cheap or not) do realistic Hatch tasks the house way?

Each task in tasks/<id>/ has:
  task.md          what the agent is asked, word for word. Nothing else is said to it.
  grade.json       hidden test files to drop in after the run, and the checks that score it
  setup.patch      optional: applied before the run (a planted bug, say)
  reference.patch  a known good answer, for --self-test
  hidden/          the hidden test files

For every task and agent, the runner makes a git worktree of the base commit
without bench/agent-eval in it (so the agent can't read the graders), installs
packages, runs the agent headless in it, then copies the hidden tests in and
runs the checks. Every run also gets two checks of its own: typecheck and lint
on the files it changed.

  python3 bench/agent-eval/run.py --agents claude:haiku codex:gpt-5-mini
  python3 bench/agent-eval/run.py --agents claude:haiku --tasks chart-median --repeat 2
  python3 bench/agent-eval/run.py --self-test        reference answers score 100, no change scores low
  python3 bench/agent-eval/run.py --report .eval/<run>   rewrite report.md from saved results

Results go to .eval/<time>/: results.json, report.md, and per run the agent's
output, its diff and each check's log. Worktrees (in ../.hatch-eval/) are removed unless --keep.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
TASKS = HERE / 'tasks'
COMMON = [
    {'name': 'typecheck', 'weight': 1, 'cmd': 'pnpm -s typecheck'},
    {'name': 'lint (changed files)', 'weight': 1, 'cmd': 'files=$(git diff --cached --name-only --diff-filter=AM $EVAL_BASE | grep -E "\\.(ts|tsx|mjs|css)$" | grep -v "/eval-" || true); [ -z "$files" ] || node scripts/lint.mjs --files $files'},
]


def sh(cmd: str | list[str], cwd: Path, log: Path | None = None, timeout: int = 900, env: dict[str, str] | None = None, clean: bool = False) -> tuple[int, str]:
    # Its own process group, so a timeout stops the agent and everything it started,
    # not just the wrapper (an orphaned agent would keep spending and editing while graded)
    p = subprocess.Popen(cmd, cwd=cwd, shell=isinstance(cmd, str), stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, errors='replace', env={**({} if clean else os.environ), **(env or {})}, start_new_session=True)
    try:
        stdout, stderr = p.communicate(timeout=timeout)
        out, code = (stdout or '') + (stderr or ''), p.returncode
    except subprocess.TimeoutExpired:
        for sig, grace in ((signal.SIGTERM, 10), (signal.SIGKILL, None)):
            try:
                os.killpg(p.pid, sig)
            except ProcessLookupError:
                break
            try:
                p.wait(timeout=grace)
                break
            except subprocess.TimeoutExpired:
                continue
        stdout, stderr = p.communicate()
        out, code = f'{stdout or ""}{stderr or ""}\n[timed out after {timeout}s]', 124
    if log:
        log.write_text(out)
    return code, out


def tasks(names: list[str] | None) -> list[str]:
    found = sorted(p.name for p in TASKS.iterdir() if (p / 'task.md').exists())
    if not names:
        return found
    missing = [n for n in names if n not in found]
    if missing:
        sys.exit(f'No such task: {", ".join(missing)}. Tasks: {", ".join(found)}')
    return names


# -- reading tokens and cost from each CLI's output ----------------------------

def json_objects(text: str) -> list[dict]:
    out = []
    try:
        whole = json.loads(text)
        return whole if isinstance(whole, list) else [whole]
    except json.JSONDecodeError:
        pass
    for line in text.splitlines():
        line = line.strip()
        if line.startswith('{'):
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                pass
    return out


def usage(parse: str, stdout: str, model: str, prices: dict) -> dict:
    objs = [o for o in json_objects(stdout) if isinstance(o, dict)]
    u = {'input': 0, 'cached': 0, 'output': 0, 'cost': None, 'turns': None}
    if parse == 'claude':
        r = next((o for o in reversed(objs) if o.get('type') == 'result'), objs[-1] if objs else {})
        x = r.get('usage', {})
        u.update(input=x.get('input_tokens', 0) + x.get('cache_creation_input_tokens', 0), cached=x.get('cache_read_input_tokens', 0), output=x.get('output_tokens', 0), cost=r.get('total_cost_usd'), turns=r.get('num_turns'))
    elif parse == 'codex':
        for o in objs:
            x = o.get('usage') if o.get('type') == 'turn.completed' else None
            if x:
                u['input'] += x.get('input_tokens', 0) - x.get('cached_input_tokens', 0)
                u['cached'] += x.get('cached_input_tokens', 0)
                u['output'] += x.get('output_tokens', 0)
    else:
        last = objs[-1] if objs else {}
        x = last.get('usage') or {}
        u.update(input=x.get('input_tokens', x.get('inputTokens', 0)), cached=x.get('cache_read_input_tokens', x.get('cacheReadTokens', 0)), output=x.get('output_tokens', x.get('outputTokens', 0)), cost=last.get('total_cost_usd'))
    if u['cost'] is None and model in prices:
        pi, pc, po = prices[model]
        u['cost'] = round((u['input'] * pi + u['cached'] * pc + u['output'] * po) / 1e6, 4)
    return u


# -- one run ---------------------------------------------------------------------

# What an isolated agent keeps from this machine: the path, the network and the API, nothing that loads skills, memory or settings
KEEP_ENV = ('PATH', 'LANG', 'TERM', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'PNPM_HOME')


def isolated_env(home: Path) -> dict[str, str]:
    """A fresh HOME, so no user-level skills, CLAUDE.md, memory, plugins or hooks reach the agent"""
    home.mkdir(parents=True, exist_ok=True)
    return {**{k: v for k, v in os.environ.items() if k in KEEP_ENV}, 'HOME': str(home), 'CI': '1'}


def prepare(task: str, wt: Path, base: str, log: Path, variant: str | None = None) -> str:
    """A worktree of base, without the graders, with the task's setup applied and committed. Returns that commit."""
    if wt.exists():
        sh(['git', 'worktree', 'remove', '--force', str(wt)], ROOT)
    sh(['git', 'worktree', 'add', '--detach', str(wt), base], ROOT, log.with_name('worktree.log'))
    shutil.rmtree(wt / 'bench' / 'agent-eval', ignore_errors=True)
    if variant:
        # Only agent-facing text changes between variants (ablation/variants.py)
        code, out = sh([sys.executable, '-I', str(HERE / 'ablation' / 'variants.py'), variant, str(wt)], wt)
        if code:
            raise RuntimeError(f'variant {variant} failed: {out}')
        log.with_name('variant.txt').write_text(out)
    setup = TASKS / task / 'setup.patch'
    if setup.exists():
        code, out = sh(['git', 'apply', str(setup)], wt)
        if code:
            raise RuntimeError(f'setup.patch did not apply: {out}')
    # A setup script survives main moving on, where a patch of a file that keeps changing wouldn't
    script = TASKS / task / 'setup.py'
    if script.exists():
        code, out = sh([sys.executable, '-I', str(script)], wt)
        if code:
            raise RuntimeError(f'setup.py failed: {out}')
    sh('git add -A && git -c user.name=eval -c user.email=eval@localhost commit -qm "eval base" --no-verify', wt)
    code, out = sh('pnpm install --frozen-lockfile --prefer-offline', wt, log, timeout=600)
    if code:
        raise RuntimeError(f'pnpm install failed, see {log}')
    return sh(['git', 'rev-parse', 'HEAD'], wt)[1].strip()


def run_agent(agent: str, cfg: dict, task: str, wt: Path, out: Path, timeout: int) -> dict:
    prompt = (TASKS / task / 'task.md').read_text()
    if agent == 'reference' and (TASKS / task / 'reference.txt').exists():
        # A question, not a change: the reference answer is what the agent would say
        (out / 'agent.log').write_text((TASKS / task / 'reference.txt').read_text())
        (out / 'answer.txt').write_text((TASKS / task / 'reference.txt').read_text())
        return {'exit': 0, 'seconds': 0, 'usage': {}}
    if agent == 'reference':
        code, out = sh(['git', 'apply', str(TASKS / task / 'reference.patch')], wt)
        if code:
            raise RuntimeError(f'reference.patch did not apply: {out.strip()}')
        return {'exit': 0, 'seconds': 0, 'usage': {}}
    if agent == 'none':
        (out / 'answer.txt').write_text('')
        return {'exit': 0, 'seconds': 0, 'usage': {}}
    name, _, model = agent.partition(':')
    spec = cfg['agents'][name]
    cmd = [part.replace('{prompt}', prompt).replace('{model}', model).replace('{here}', str(HERE)) for part in spec['cmd']]
    start = time.time()
    if spec.get('isolate'):
        code, stdout = sh(cmd, wt, out / 'agent.log', timeout=timeout, env=isolated_env(out.parent / '.homes' / out.name), clean=True)
    else:
        code, stdout = sh(cmd, wt, out / 'agent.log', timeout=timeout, env={'CI': '1'})
    seconds = round(time.time() - start)
    # The agent's last message alone, so a grader can check the answer and not the files it happened to read
    final = next((o for o in reversed(json_objects(stdout)) if isinstance(o, dict) and o.get('type') == 'result'), {})
    (out / 'answer.txt').write_text(str(final.get('result', '')) if final else stdout[-20_000:])
    return {'exit': code, 'seconds': seconds, 'usage': usage(spec.get('parse', 'generic'), stdout, model, cfg.get('prices', {}))}


def grade(task: str, wt: Path, base: str, out: Path) -> list[dict]:
    spec = json.loads((TASKS / task / 'grade.json').read_text())
    # What the agent changed, new files included, before the graders land
    sh('git add -A', wt)
    sh(['git', 'diff', '--cached', base], wt, out / 'diff.patch')
    results = []

    def check(i: int, c: dict) -> None:
        code, _ = sh(c['cmd'], wt, out / f'check-{i:02d}.log', env={'EVAL_BASE': base, 'EVAL_OUT': str(out)})
        results.append({'name': c['name'], 'weight': c['weight'], 'pass': code == 0})

    # Typecheck and lint see only the agent's work, then the hidden tests land
    for i, c in enumerate(COMMON):
        check(90 + i, c)
    for name, dest in spec.get('hidden', {}).items():
        shutil.copy(TASKS / task / 'hidden' / name, wt / dest / name)
    for i, c in enumerate(spec['checks']):
        check(i, c)
    return results


def one(task: str, agent: str, rep: int, args: argparse.Namespace, cfg: dict, run_dir: Path) -> dict:
    slug = f'{task}__{agent.replace(":", "-").replace("/", "-")}__{args.variant + "__" if args.variant else ""}{rep}'
    out = run_dir / slug
    out.mkdir(parents=True, exist_ok=True)
    # Outside the repo, so an agent can't wander up into the graders
    wt = ROOT.parent / f'.{ROOT.name}-eval' / f'{run_dir.name}-{slug}'
    row = {'task': task, 'agent': agent, 'rep': rep, 'variant': args.variant or args.label}
    try:
        base = prepare(task, wt, args.base, out / 'install.log', args.variant)
        row['tree'] = sh(['git', 'rev-parse', 'HEAD^{tree}'], wt)[1].strip()
        row.update(run_agent(agent, cfg, task, wt, out, args.timeout))
        checks = grade(task, wt, base, out)
        if row.get('exit') == 124:
            checks.append({'name': 'finished in time', 'weight': 1, 'pass': False})
        total = sum(c['weight'] for c in checks)
        row.update(checks=checks, score=round(100 * sum(c['weight'] for c in checks if c['pass']) / total), done=all(c['pass'] for c in checks))
    except Exception as e:  # noqa: BLE001 - a broken run is a result, not a crash
        row.update(error=str(e), score=0, done=False, checks=[])
    finally:
        if not args.keep:
            sh(['git', 'worktree', 'remove', '--force', str(wt)], ROOT)
    (out / 'result.json').write_text(json.dumps(row, indent=2))
    mark = 'done' if row['done'] else f'{row["score"]}%'
    print(f'{task:22} {agent:28} {mark:>5}  {row.get("seconds", 0)}s  {row.get("error", "")}', flush=True)
    return row


# -- report ------------------------------------------------------------------------

def report(run_dir: Path) -> str:
    rows = [json.loads(p.read_text()) for p in sorted(run_dir.glob('*/result.json'))]
    (run_dir / 'results.json').write_text(json.dumps(rows, indent=2))
    agents = sorted({r['agent'] for r in rows}, key=lambda a: [r['agent'] for r in rows].index(a))
    names = sorted({r['task'] for r in rows})
    lines = [f'# Agent eval {run_dir.name}', '', 'Score is the weighted share of checks passed. Done means every check passed (it could merge as is).', '']
    lines += ['| Task | ' + ' | '.join(agents) + ' |', '|---|' + '---|' * len(agents)]
    for t in names:
        cells = []
        for a in agents:
            rs = [r for r in rows if r['task'] == t and r['agent'] == a]
            cells.append(' / '.join(('✅ ' if r['done'] else '') + f'{r["score"]}' for r in rs) or '-')
        lines.append(f'| {t} | ' + ' | '.join(cells) + ' |')
    def total(a: str, key: str) -> float:
        return sum((r.get('usage') or {}).get(key) or 0 for r in rows if r['agent'] == a)
    lines.append('| **Average score** | ' + ' | '.join(f'**{round(sum(r["score"] for r in rows if r["agent"] == a) / max(1, len([r for r in rows if r["agent"] == a])))}**' for a in agents) + ' |')
    lines.append('| Done | ' + ' | '.join(f'{sum(r["done"] for r in rows if r["agent"] == a)} of {len([r for r in rows if r["agent"] == a])}' for a in agents) + ' |')
    lines.append('| Cost (USD) | ' + ' | '.join((f'${total(a, "cost"):.2f}' if total(a, 'cost') else '-') for a in agents) + ' |')
    lines.append('| Tokens in / cached / out (k) | ' + ' | '.join(f'{total(a, "input") / 1000:.0f} / {total(a, "cached") / 1000:.0f} / {total(a, "output") / 1000:.0f}' for a in agents) + ' |')
    lines.append('| Minutes | ' + ' | '.join(f'{sum(r.get("seconds", 0) for r in rows if r["agent"] == a) / 60:.1f}' for a in agents) + ' |')
    lines += ['', '## Failed checks', '']
    for r in rows:
        bad = [c['name'] for c in r.get('checks', []) if not c['pass']]
        if bad or r.get('error'):
            lines.append(f'- **{r["task"]}**, {r["agent"]}: ' + (r.get('error') or ', '.join(bad)))
    text = '\n'.join(lines) + '\n'
    (run_dir / 'report.md').write_text(text)
    return text


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--agents', nargs='+', default=[], help='name:model pairs from agents.json, like claude:haiku codex:gpt-5-mini. Also: reference, none')
    ap.add_argument('--tasks', nargs='+', help='Task ids (default: all)')
    ap.add_argument('--repeat', type=int, default=1, help='Runs per task and agent (models vary run to run)')
    ap.add_argument('--jobs', type=int, default=2, help='Runs at once')
    ap.add_argument('--timeout', type=int, default=1500, help='Seconds an agent gets per task')
    ap.add_argument('--base', default='HEAD', help='Commit to start each task from')
    ap.add_argument('--keep', action='store_true', help='Keep the worktrees to look at')
    ap.add_argument('--variant', choices=['A', 'B', 'C'], help='Run with only this set of guides and skills (ablation/variants.py)')
    ap.add_argument('--label', help='Name this condition in the results when it is a commit (--base) rather than a --variant, like before or after')
    ap.add_argument('--out', type=Path, help='Results folder (default .eval/<time>)')
    ap.add_argument('--self-test', action='store_true', help='Check the graders: reference answers must score 100, no change must not be done')
    ap.add_argument('--report', type=Path, help='Only rewrite the report for a saved run')
    args = ap.parse_args()
    if args.report:
        print(report(args.report))
        return
    cfg = json.loads((HERE / 'agents.json').read_text())
    agents = ['reference', 'none'] if args.self_test else args.agents
    if not agents:
        sys.exit('Say which agents to run, like --agents claude:haiku, or --self-test')
    # Absolute: checks run inside each worktree, and they read $EVAL_OUT from there
    run_dir = (args.out or ROOT / '.eval' / time.strftime('%Y%m%d-%H%M%S')).resolve()
    run_dir.mkdir(parents=True, exist_ok=True)
    jobs = [(t, a, r) for t in tasks(args.tasks) for a in agents for r in range(args.repeat)]
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        rows = list(pool.map(lambda j: one(*j, args, cfg, run_dir), jobs))
    sh(['git', 'worktree', 'prune'], ROOT)
    print()
    print(report(run_dir))
    if args.self_test:
        bad = [r for r in rows if (r['agent'] == 'reference' and not r['done']) or (r['agent'] == 'none' and r['done'])]
        if bad:
            sys.exit('Self-test failed: ' + ', '.join(f'{r["task"]} ({r["agent"]})' for r in bad))


if __name__ == '__main__':
    main()
