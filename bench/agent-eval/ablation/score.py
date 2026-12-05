#!/usr/bin/env python3
"""Scorecard for the ablation eval: joins probe scores, blinded judge scores and the leak audit,
then applies the prune rule from PREREG.md.

  python3 score.py --runs <results folder> [...] --judge <judge folder> --out scorecard.json
"""

from __future__ import annotations

import argparse
import json
import statistics
from pathlib import Path

MARGIN = 5
# Larger set against smaller, and what goes if the larger one doesn't earn its place
PAIRS = [('A', 'B', 'the 10 general skills whose areas the tasks touch'), ('B', 'C', 'the full root guide and package guides for the areas tested')]


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument('--runs', nargs='+', type=Path, required=True)
    ap.add_argument('--judge', type=Path, required=True)
    ap.add_argument('--out', type=Path, required=True)
    args = ap.parse_args()
    key = {v: k for k, v in json.loads((args.judge / 'key.json').read_text()).items()}
    judged = {s['id']: s for s in json.loads((args.judge / 'scores.json').read_text())}
    audits = {}
    for f in args.runs:
        if (f / 'audit.json').exists():
            audits.update({a['run']: a for a in json.loads((f / 'audit.json').read_text())})
    rows = []
    for folder in args.runs:
        for run in sorted(p for p in folder.iterdir() if (p / 'result.json').exists()):
            r = json.loads((run / 'result.json').read_text())
            j = judged.get(key.get(str(run), ''), {})
            u = r.get('usage') or {}
            row = {
                'run': run.name, 'task': r['task'], 'variant': r['variant'], 'rep': r['rep'],
                'probe': r['score'], 'judge': j.get('judge'), 'failed_checks': [c['name'] for c in r.get('checks', []) if not c['pass']],
                'judge_scores': j.get('scores'), 'worst_problem': j.get('worst_problem'),
                'cost': u.get('cost'), 'tokens_in': (u.get('input') or 0) + (u.get('cached') or 0), 'tokens_out': u.get('output'), 'turns': u.get('turns'),
                'minutes': round((r.get('seconds') or 0) / 60, 1), 'error': r.get('error'), 'timed_out': r.get('exit') == 124,
                'guides_opened': audits.get(run.name, {}).get('guides_opened', []), 'skills_invoked': audits.get(run.name, {}).get('skills_invoked', []),
                'skills_listed': len(audits.get(run.name, {}).get('skills_listed', [])),
            }
            row['score'] = round(0.6 * row['probe'] + 0.4 * (row['judge'] or 0), 1)
            rows.append(row)
    tasks = sorted({r['task'] for r in rows})
    variants = sorted({r['variant'] for r in rows})
    med = {(v, t): statistics.median([r['score'] for r in rows if r['variant'] == v and r['task'] == t]) for v in variants for t in tasks}
    overall = {v: round(statistics.mean(med[(v, t)] for t in tasks), 1) for v in variants}
    decisions = []
    for big, small, what in PAIRS:
        if big not in overall or small not in overall:
            continue
        gain = round(overall[big] - overall[small], 1)
        loses = [t for t in tasks if med[(small, t)] - med[(big, t)] >= MARGIN]
        keep = gain >= MARGIN and not loses
        decisions.append({'larger': big, 'smaller': small, 'gain': gain, 'loses_on': loses, 'keep': keep, 'text': what})
    card = {
        'rows': rows,
        'medians': {f'{v}/{t}': med[(v, t)] for v in variants for t in tasks},
        'overall': overall,
        'cost': {v: round(sum(r['cost'] or 0 for r in rows if r['variant'] == v), 2) for v in variants},
        'tokens_in': {v: sum(r['tokens_in'] for r in rows if r['variant'] == v) for v in variants},
        'decisions': decisions,
    }
    args.out.write_text(json.dumps(card, indent=2))
    for t in tasks:
        print(t, {v: med[(v, t)] for v in variants})
    print('overall', overall, 'cost', card['cost'])
    for d in decisions:
        print(f"{d['larger']} vs {d['smaller']}: gain {d['gain']}, loses on {d['loses_on'] or 'none'} -> {'keep' if d['keep'] else 'drop'} {d['text']}")


if __name__ == '__main__':
    main()
