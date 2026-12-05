#!/usr/bin/env python3
"""Split browser suites into slices that take about the same time.

A run is only as fast as its slowest slice. Dealing suites out in turn puts two
slow ones in one slice by chance, so this fills slices longest first, each
suite going to the slice with the least work so far.

How long a suite takes comes from scripts/suite-timings.json, which
`TIMINGS=record scripts/check.sh` updates from a real run (each new time is
averaged with the old one, to smooth out noise). A suite with no time yet
counts as the median of the known ones, or by the size of its script when
none are known.

  python3 scripts/shards.py pick 2/4 e2e e2e-tree ...   the suites in slice 2 of 4
  python3 scripts/shards.py record <dir>                 fold <dir>/<suite>.secs into the timings
  python3 scripts/shards.py --self-test
"""
from __future__ import annotations

import json
import statistics
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TIMINGS = ROOT / 'scripts' / 'suite-timings.json'


def load() -> dict[str, float]:
    try:
        return {k: float(v) for k, v in json.loads(TIMINGS.read_text()).items()}
    except (OSError, ValueError):
        return {}


def weights(suites: list[str], timings: dict[str, float]) -> dict[str, float]:
    known = [timings[s] for s in suites if s in timings]
    if known:
        guess = statistics.median(known)
        return {s: timings.get(s, guess) for s in suites}
    # No times at all: a longer script is usually a longer suite
    def size(s: str) -> float:
        try:
            return float((ROOT / 'scripts' / f'{s}.py').stat().st_size)
        except OSError:
            return 0.0
    return {s: size(s) for s in suites}


def pick(n: int, of: int, suites: list[str], timings: dict[str, float]) -> list[str]:
    """The suites for slice n (from 1) of `of`, in the order they were given"""
    w = weights(suites, timings)
    loads = [0.0] * of
    mine: set[str] = set()
    for s in sorted(suites, key=lambda s: (-w[s], s)):
        lightest = loads.index(min(loads))
        loads[lightest] += w[s]
        if lightest == n - 1:
            mine.add(s)
    return [s for s in suites if s in mine]


def record(folder: Path) -> None:
    timings = load()
    for f in sorted(folder.glob('*.secs')):
        try:
            secs = float(f.read_text().strip())
        except ValueError:
            continue
        old = timings.get(f.stem)
        timings[f.stem] = round((old + secs) / 2 if old else secs, 1)
    TIMINGS.write_text(json.dumps(dict(sorted(timings.items())), indent=2) + '\n')
    print(f'shards.py: timings for {len(timings)} suites in {TIMINGS.relative_to(ROOT)}')


def self_test() -> None:
    t = {'a': 100, 'b': 90, 'c': 50, 'd': 40, 'e': 10}
    slices = [pick(i, 2, list(t), t) for i in (1, 2)]
    assert slices == [['a', 'd', 'e'], ['b', 'c']], slices
    # Every suite lands in exactly one slice, whatever the count
    for of in (1, 3, 4, 7):
        got = [s for i in range(1, of + 1) for s in pick(i, of, list(t), t)]
        assert sorted(got) == sorted(t), (of, got)
    # Unknown suites count as the median of the known ones
    assert weights(['a', 'c', 'x'], t)['x'] == 75
    # The slowest slice beats dealing in turn, which gives a, c and e one slice (160)
    loads = [sum(t[s] for s in pick(i, 2, list(t), t)) for i in (1, 2)]
    assert max(loads) == 150 and min(loads) == 140, loads
    print('shards.py self-test passed')


def main() -> None:
    args = sys.argv[1:]
    if args == ['--self-test']:
        return self_test()
    if len(args) >= 2 and args[0] == 'pick':
        n, of = (int(x) for x in args[1].split('/'))
        print(' '.join(pick(n, of, args[2:], load())))
        return
    if len(args) == 2 and args[0] == 'record':
        return record(Path(args[1]))
    print(__doc__)
    sys.exit(2)


if __name__ == '__main__':
    main()
