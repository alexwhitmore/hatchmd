#!/usr/bin/env python3
"""Blinded judging for the ablation eval.

Every run's diff is stripped of anything that could tell the judge which condition made it
(git index lines and hashes, generated files collapsed, no folder or branch names, no notes),
given a random id, shuffled, and scored by a different model than the one under test, with the
rubric in rubrics.json. The key from ids back to runs is written only after all scores are in.

  python3 judge.py --model claude-fable-5-2 --out <judge folder> <results folder> [...]
"""

from __future__ import annotations

import argparse
import json
import os
import random
import re
import secrets
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
TASKS = HERE.parent / 'tasks'
GENERATED = ('openapi.json', 'pnpm-lock.yaml')
KEEP_ENV = ('PATH', 'LANG', 'ANTHROPIC_BASE_URL', 'ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'HTTPS_PROXY', 'https_proxy', 'NO_PROXY', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE')


def blind(diff: str) -> str:
    out, skip = [], False
    for line in diff.splitlines():
        if line.startswith('diff --git'):
            path = line.split(' b/')[-1]
            skip = path.endswith(GENERATED) or '/eval-' in path
            out.append(line if not skip else f'{line}\n[generated or grader file, changes not shown]')
            continue
        if skip or line.startswith('index '):
            continue
        out.append(line)
    text = '\n'.join(out)
    return re.sub(r'\b[0-9a-f]{12,40}\b', '<hash>', text)


PROMPT = """You are reviewing a code change to a TypeScript monorepo (a notes app called Hatch) made in answer to the request below. Score it against each criterion from 0 (absent or wrong) to 10 (exactly what a careful senior engineer on this codebase would do). Judge only what the diff shows. An empty diff scores 0 everywhere.

## Request

{task}

## Criteria

{criteria}

## The diff

```diff
{diff}
```

Answer with JSON only, no prose around it: {{"scores": [<one integer per criterion, in order>], "worst_problem": "<one sentence>"}}"""


def judge_one(model: str, packet: dict, work: Path) -> dict:
    criteria = '\n'.join(f'{i + 1}. {c}' for i, c in enumerate(packet['criteria']))
    prompt = PROMPT.format(task=packet['task_text'], criteria=criteria, diff=packet['diff'][:120_000] or '(empty)')
    home = work / '.home'
    home.mkdir(parents=True, exist_ok=True)
    env = {**{k: v for k, v in os.environ.items() if k in KEEP_ENV}, 'HOME': str(home)}
    for attempt in range(3):
        p = subprocess.run(['claude', '-p', prompt, '--model', model, '--tools', '', '--output-format', 'json', '--no-session-persistence'], cwd=work, env=env, capture_output=True, text=True, timeout=600)
        try:
            result = json.loads(p.stdout)
            text = result.get('result', '')
            m = re.search(r'\{.*\}', text, re.S)
            got = json.loads(m.group(0)) if m else {}
            scores = [max(0, min(10, int(x))) for x in got.get('scores', [])]
            if len(scores) == len(packet['criteria']):
                return {'id': packet['id'], 'scores': scores, 'judge': round(10 * sum(scores) / len(scores)), 'worst_problem': got.get('worst_problem', ''), 'cost': result.get('total_cost_usd'), 'judge_model': list((result.get('modelUsage') or {}).keys())}
        except (json.JSONDecodeError, ValueError, AttributeError):
            pass
    return {'id': packet['id'], 'error': (p.stdout + p.stderr)[-500:]}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('folders', nargs='+', type=Path)
    ap.add_argument('--model', default='claude-fable-5-2')
    ap.add_argument('--out', type=Path, required=True)
    ap.add_argument('--jobs', type=int, default=4)
    args = ap.parse_args()
    rubrics = json.loads((HERE / 'rubrics.json').read_text())
    runs = [run for f in args.folders for run in sorted(f.iterdir()) if (run / 'result.json').exists()]
    packets, key = [], {}
    for run in runs:
        row = json.loads((run / 'result.json').read_text())
        if row['task'] not in rubrics:
            continue  # a question with no diff: its probe checks are the whole score
        pid = secrets.token_hex(4)
        key[pid] = str(run)
        diff = (run / 'diff.patch').read_text(errors='replace') if (run / 'diff.patch').exists() else ''
        packets.append({'id': pid, 'task_text': (TASKS / row['task'] / 'task.md').read_text(), 'criteria': rubrics[row['task']], 'diff': blind(diff)})
    random.shuffle(packets)
    args.out.mkdir(parents=True, exist_ok=True)
    work = args.out / 'blind'
    work.mkdir(exist_ok=True)
    # What the judge saw, for anyone checking the blinding
    for p in packets:
        (work / f'{p["id"]}.diff').write_text(p['diff'])
    with ThreadPoolExecutor(max_workers=args.jobs) as pool:
        scores = list(pool.map(lambda p: judge_one(args.model, p, work), packets))
    (args.out / 'scores.json').write_text(json.dumps(scores, indent=2))
    (args.out / 'key.json').write_text(json.dumps(key, indent=2))
    for s in scores:
        print(s['id'], s.get('judge', 'ERROR'), s.get('worst_problem', s.get('error', ''))[:120])


if __name__ == '__main__':
    main()
