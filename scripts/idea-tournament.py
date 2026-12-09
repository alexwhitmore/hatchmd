"""Blind idea tournament: several models pitch business ideas alone, then all of them score every idea without names.

Usage:
  python3 scripts/idea-tournament.py [--brief file.md] [--models claude,grok,neon] [--per 3] [--out dir]
  python3 scripts/idea-tournament.py --rescore dir        score and rank the ideas already saved in dir again
  python3 scripts/idea-tournament.py --self-test          check the script with fake models, no real calls

Rounds:
  1. Pitch. Every model gets the same brief, alone, and returns its top ideas. No model sees another's ideas.
  2. Score. The ideas are shuffled and labelled A, B, C... with no author. Every model scores every idea 1 to 10
     on the criteria below. A model's scores for its own ideas are left out, so nobody votes for themselves.
  3. Final. The top 3 by weighted score go to every model again, and each picks one. Most picks wins, the score
     breaks a tie.

Criteria and weights (10 is always good, so low effort and low risk score high):
  money 0.35   real money within 30 to 60 days
  ads   0.20   how well it sells through paid social ads (Meta)
  effort 0.15  how little work one engineer needs to launch
  risk  0.15   how little legal, refund, platform or reputation risk
  moat  0.15   how hard it is to copy once it works

Models: claude (`claude -p`, model in TOURNEY_CLAUDE_MODEL, default opus), grok (`grok`, TOURNEY_GROK_MODEL,
default grok-4.7), neon (`agy`, TOURNEY_NEON_MODEL, default gemini-4-neon-high). Each runs with no tools in an empty
temp folder, so it can't read this repo and only knows the brief.
Writes <out>/ideas.json, scores.json, final.json and results.md (default out: .tournament/<date-time>/, gitignored).
Exit: 0 done, 2 usage, 4 a model failed or gave no usable answer.
"""
from __future__ import annotations

import json, os, random, re, shutil, string, subprocess, sys, tempfile, time
from datetime import date, datetime
from pathlib import Path

WEIGHTS = {'money': 0.35, 'ads': 0.20, 'effort': 0.15, 'risk': 0.15, 'moat': 0.15}
MEANING = {
    'money': 'real money within 30 to 60 days of starting',
    'ads': 'how well it sells through paid social ads (Meta: Facebook, Instagram)',
    'effort': 'how little work one engineer needs to launch it (10 = a weekend)',
    'risk': 'how little legal, refund, platform-ban or reputation risk (10 = almost none)',
    'moat': 'how hard it is for others to copy once it works',
}
TOOLS = {'claude': 'claude', 'grok': 'grok', 'neon': 'agy'}

DEFAULT_BRIEF = """The founder is a solo software engineer (devops and cloud) with a full-time day job, so the business
has to run on evenings and weekends. They are very good at orchestrating AI coding agents, so building software is
fast and cheap for them. They are happy to spend on Meta ads (Facebook and Instagram). They want something that can
make real money soon, not a long-term startup bet. They have seen people make six figures within weeks from simple
consumer products sold with paid social ads at high margins, and want that kind of outcome."""

FRAME = """Today is {today}. You are advising a founder on what business to start. Work only from this brief and what
you already know. Do not ask questions. Answer in JSON only, with no text before or after it.

----- BRIEF -----
{brief}
----- END BRIEF -----

"""

PITCH = FRAME + """Give your top {per} business ideas for this founder, best first. Be specific: a real product,
a real buyer and a real price, not a category. Answer with a JSON array of {per} objects with these keys:
"name" (a short working name), "pitch" (one or two sentences: what it is and who buys it), "price" (what a buyer pays),
"channel" (how the first buyers are found), "first_30_days" (what launching and the first month look like),
"why_now" (why it can make money in the next 30 to 60 days)."""

SCORE = FRAME + """Below are business ideas from several advisors, with no names. Score every one of them, honestly
and independently, from 1 to 10 on each criterion. 10 is always the best for the founder.
{criteria}

Answer with a JSON object keyed by idea letter, each value an object with the keys {keys} (integers 1 to 10) and
"note" (one short sentence: the biggest reason for or against).

----- IDEAS -----
{ideas}"""

FINAL = FRAME + """These are the finalists from a scored round of business ideas. Pick the one this founder should start
this week. Answer with a JSON object: {{"pick": "<letter>", "why": "<two sentences>"}}.

----- FINALISTS -----
{ideas}"""


class Stop(Exception):
    def __init__(self, code: int, msg: str):
        super().__init__(msg)
        self.code = code


def run_model(model: str, prompt: str, timeout: float) -> tuple[str, float | None]:
    """Ask one model with no tools, from an empty temp folder. Returns (text, cost in USD when known)."""
    tool = TOOLS[model]
    if not shutil.which(tool):
        raise Stop(4, f'{tool} is missing for {model}: install it and sign in once')
    with tempfile.TemporaryDirectory(prefix='tourney.') as d:
        tmp = Path(d)
        (tmp / 'prompt').write_text(prompt)
        if model == 'claude':
            cmd = [tool, '-p', prompt, '--output-format', 'json', '--model', os.environ.get('TOURNEY_CLAUDE_MODEL') or 'opus',
                   '--tools', '', '--max-turns', '2']
        elif model == 'grok':
            cmd = [tool, '--prompt-file', str(tmp / 'prompt'), '--cwd', str(tmp), '--output-format', 'json',
                   '--tools', 'read_file', '--permission-mode', 'dontAsk', '--sandbox', 'read-only', '--no-subagents',
                   '--no-auto-update', '--max-turns', '4', '--disable-web-search',
                   '-m', os.environ.get('TOURNEY_GROK_MODEL') or 'grok-4.7']
        else:
            cmd = [tool, '-p', prompt, '--model', os.environ.get('TOURNEY_NEON_MODEL') or 'gemini-4-neon-high',
                   '--output-format', 'json', '--sandbox', '--disable-slash-commands', '--print-timeout', f'{int(timeout)}s']
        env = {**os.environ, 'GROK_MEMORY': '0', 'GROK_DISABLE_AUTOUPDATER': '1'}
        try:
            r = subprocess.run(cmd, cwd=tmp, stdin=subprocess.DEVNULL, capture_output=True, text=True, env=env, timeout=timeout)
        except subprocess.TimeoutExpired:
            raise Stop(4, f'{model} took over {int(timeout // 60)} minutes and was stopped')
    if r.returncode:
        raise Stop(4, f'{model} failed (rc={r.returncode}): {(r.stderr or r.stdout)[-500:]}')
    try:
        env = json.loads(r.stdout)
    except ValueError:
        raise Stop(4, f'{model} gave no JSON envelope: {r.stdout[:300]}')
    if not isinstance(env, dict):
        raise Stop(4, f'{model} gave no answer object: {r.stdout[:300]}')
    if model == 'neon' and (env.get('error') or env.get('status') not in (None, 'SUCCESS')):
        raise Stop(4, f'agy reported an error: {str(env.get("error") or env.get("status"))[:300]}')
    text = env.get({'claude': 'result', 'grok': 'text', 'neon': 'response'}[model])
    cost = env.get('total_cost_usd')
    if not isinstance(text, str) or not text.strip():
        raise Stop(4, f'{model} returned an empty answer: {r.stdout[:300]}')
    return text.strip(), cost if isinstance(cost, (int, float)) else None


def json_in(text: str):
    """The first JSON value in a model's answer, allowing code fences and a little chatter around it."""
    text = re.sub(r'^```\w*\s*|\s*```$', '', text.strip())
    for i, ch in enumerate(text):
        if ch in '[{':
            try:
                return json.JSONDecoder().raw_decode(text[i:])[0]
            except ValueError:
                continue
    raise ValueError('no JSON in the answer')


def ask_json(model: str, prompt: str, check, timeout: float, log: list) -> object:
    """Ask, parse and check the answer, with one retry that says what was wrong."""
    why = ''
    for attempt in (1, 2):
        start = time.time()
        text, cost = run_model(model, prompt + (f'\n\nYour last answer was not usable ({why}). Answer with the JSON only.' if why else ''), timeout)
        log.append({'model': model, 'seconds': round(time.time() - start, 1), **({'cost_usd': cost} if cost is not None else {})})
        try:
            value = json_in(text)
            check(value)
            return value
        except (ValueError, KeyError, TypeError) as e:
            why = str(e)[:200]
    raise Stop(4, f'{model} gave no usable answer twice: {why}')


def idea_text(idea: dict) -> str:
    return '\n'.join(f'  {k}: {idea[k]}' for k in ('name', 'pitch', 'price', 'channel', 'first_30_days', 'why_now') if idea.get(k))


def pitch_round(models: list[str], brief: str, per: int, timeout: float, log: list) -> list[dict]:
    prompt = PITCH.format(today=date.today().isoformat(), brief=brief.strip(), per=per)

    def check(v):
        if not isinstance(v, list) or not v or not all(isinstance(i, dict) and i.get('name') and i.get('pitch') for i in v):
            raise ValueError(f'expected a list of ideas with name and pitch')

    ideas = []
    for m in models:
        print(f'pitch: asking {m}', file=sys.stderr)
        got = ask_json(m, prompt, check, timeout, log)
        ideas += [{**{k: str(v) for k, v in i.items()}, 'by': m} for i in got[:per]]
    letters = list(string.ascii_uppercase)
    if len(ideas) > len(letters):
        raise Stop(2, 'more than 26 ideas: lower --per')
    random.shuffle(ideas)
    for letter, idea in zip(letters, ideas):
        idea['id'] = letter
    return ideas


def score_round(models: list[str], ideas: list[dict], brief: str, timeout: float, log: list) -> dict:
    criteria = '\n'.join(f'- {k}: {v}' for k, v in MEANING.items())
    listing = '\n\n'.join(f'{i["id"]}.\n{idea_text(i)}' for i in ideas)
    prompt = SCORE.format(today=date.today().isoformat(), brief=brief.strip(), criteria=criteria,
                          keys=', '.join(f'"{k}"' for k in WEIGHTS), ideas=listing)
    ids = {i['id'] for i in ideas}

    def check(v):
        if not isinstance(v, dict) or not ids <= set(v):
            raise ValueError(f'missing scores for {sorted(ids - set(v if isinstance(v, dict) else []))}')
        for k in ids:
            for c in WEIGHTS:
                n = v[k][c]
                if not isinstance(n, (int, float)) or not 1 <= n <= 10:
                    raise ValueError(f'{k}.{c} is not a number from 1 to 10')

    scores = {}
    for m in models:
        print(f'score: asking {m}', file=sys.stderr)
        got = ask_json(m, prompt, check, timeout, log)
        scores[m] = {k: {**{c: float(got[k][c]) for c in WEIGHTS}, 'note': str(got[k].get('note', ''))} for k in sorted(ids)}
    return scores


def combine(ideas: list[dict], scores: dict) -> list[dict]:
    """Average each criterion over the judges who didn't pitch the idea, then weight. Highest first."""
    rows = []
    for idea in ideas:
        judges = [m for m in scores if m != idea['by']] or list(scores)
        avg = {c: sum(scores[m][idea['id']][c] for m in judges) / len(judges) for c in WEIGHTS}
        total = sum(avg[c] * w for c, w in WEIGHTS.items())
        rows.append({'id': idea['id'], 'name': idea['name'], 'by': idea['by'], 'score': round(total, 2),
                     **{c: round(v, 1) for c, v in avg.items()}, 'judges': judges})
    return sorted(rows, key=lambda r: (-r['score'], -r['money'], r['id']))


def final_round(models: list[str], ideas: list[dict], ranked: list[dict], brief: str, timeout: float, log: list) -> dict:
    top = [next(i for i in ideas if i['id'] == r['id']) for r in ranked[:3]]
    prompt = FINAL.format(today=date.today().isoformat(), brief=brief.strip(),
                          ideas='\n\n'.join(f'{i["id"]}.\n{idea_text(i)}' for i in top))
    ids = {i['id'] for i in top}

    def check(v):
        if not isinstance(v, dict) or str(v.get('pick', '')).strip().upper()[:1] not in ids:
            raise ValueError(f'pick must be one of {sorted(ids)}')

    picks = {}
    for m in models:
        print(f'final: asking {m}', file=sys.stderr)
        got = ask_json(m, prompt, check, timeout, log)
        picks[m] = {'pick': str(got['pick']).strip().upper()[:1], 'why': str(got.get('why', ''))}
    votes = {i: sum(p['pick'] == i for p in picks.values()) for i in ids}
    order = {r['id']: n for n, r in enumerate(ranked)}
    winner = sorted(ids, key=lambda i: (-votes[i], order[i]))[0]
    return {'finalists': [i['id'] for i in top], 'picks': picks, 'votes': votes, 'winner': winner}


def report(ideas: list[dict], scores: dict, ranked: list[dict], final: dict, brief: str) -> str:
    by_id = {i['id']: i for i in ideas}
    w = by_id[final['winner']]
    lines = [f'# Idea tournament, {date.today().isoformat()}', '',
             f'**Winner: {w["name"]}** (idea {w["id"]}, pitched by {w["by"]}, {final["votes"][w["id"]]} of {len(final["picks"])} final picks)', '',
             w['pitch'], '', '## Ranking', '',
             '| # | Idea | By | Score | Money | Ads | Effort | Risk | Moat |', '|---|---|---|---|---|---|---|---|---|']
    for n, r in enumerate(ranked, 1):
        lines.append(f'| {n} | {r["id"]}. {r["name"]} | {r["by"]} | {r["score"]} | {r["money"]} | {r["ads"]} | {r["effort"]} | {r["risk"]} | {r["moat"]} |')
    lines += ['', 'Score = ' + ' + '.join(f'{w_} x {c}' for c, w_ in WEIGHTS.items()) + ', averaged over the judges who did not pitch the idea.',
              '', '## Final picks', '']
    lines += [f'- {m} picked {p["pick"]}: {p["why"]}' for m, p in final['picks'].items()]
    lines += ['', '## Ideas', '']
    for r in ranked:
        i = by_id[r['id']]
        lines += [f'### {i["id"]}. {i["name"]} ({i["by"]})', '', idea_text(i).replace('  ', '- ', 1).replace('\n  ', '\n- '), '']
        lines += [f'- {m} says: {scores[m][i["id"]]["note"]}' for m in scores if scores[m][i['id']]['note']] + ['']
    lines += ['## Brief', '', brief.strip(), '']
    return '\n'.join(lines)


def main(argv: list[str]) -> int:
    opts = {'--brief': None, '--models': 'claude,grok,neon', '--per': '3', '--out': None, '--rescore': None}
    i = 0
    while i < len(argv):
        if argv[i] not in opts or i + 1 >= len(argv):
            raise Stop(2, __doc__.split('\n\n')[1])
        opts[argv[i]] = argv[i + 1]
        i += 2
    models = [m.strip() for m in opts['--models'].split(',') if m.strip()]
    if not models or any(m not in TOOLS for m in models):
        raise Stop(2, f'models must be from {", ".join(TOOLS)}')
    try:
        per = int(opts['--per'])
        timeout = float(os.environ.get('TOURNEY_TIMEOUT') or 15) * 60
    except ValueError:
        raise Stop(2, '--per and TOURNEY_TIMEOUT must be numbers')
    if per < 1 or timeout <= 0:
        raise Stop(2, '--per and TOURNEY_TIMEOUT must be above 0')

    log: list = []
    if opts['--rescore']:
        out = Path(opts['--rescore'])
        saved = json.loads((out / 'ideas.json').read_text())
        ideas, brief = saved['ideas'], saved['brief']
    else:
        brief = Path(opts['--brief']).read_text() if opts['--brief'] else DEFAULT_BRIEF
        out = Path(opts['--out'] or Path('.tournament') / datetime.now().strftime('%Y-%m-%d-%H%M%S'))
        out.mkdir(parents=True, exist_ok=True)
        ideas = pitch_round(models, brief, per, timeout, log)
        (out / 'ideas.json').write_text(json.dumps({'brief': brief, 'ideas': ideas}, indent=2))
    scores = score_round(models, ideas, brief, timeout, log)
    (out / 'scores.json').write_text(json.dumps(scores, indent=2))
    ranked = combine(ideas, scores)
    final = final_round(models, ideas, ranked, brief, timeout, log)
    (out / 'final.json').write_text(json.dumps({'ranked': ranked, **final, 'calls': log}, indent=2))
    (out / 'results.md').write_text(report(ideas, scores, ranked, final, brief))
    cost = sum(c.get('cost_usd', 0) for c in log)
    w = next(r for r in ranked if r['id'] == final['winner'])
    print(f'winner: {w["name"]} ({w["by"]}), score {w["score"]}')
    for n, r in enumerate(ranked[:5], 1):
        print(f'  {n}. {r["name"]} ({r["by"]}) {r["score"]}')
    print(f'{len(log)} model calls' + (f', ${cost:.2f} where known' if cost else '') + f', full results in {out / "results.md"}', file=sys.stderr)
    return 0


STUB = r'''#!/usr/bin/env python3
import json, os, re, sys
args = sys.argv[1:]
name = os.path.basename(sys.argv[0])
prompt = open(args[args.index('--prompt-file') + 1]).read() if '--prompt-file' in args else args[args.index('-p') + 1]
if os.listdir('.') not in ([], ['prompt']) or ('Score every one' in prompt and re.search(r'^  by:', prompt, re.M)):
    print('not an empty folder', file=sys.stderr); sys.exit(1)
mode = os.environ.get('STUB_MODE', 'good')
if 'top 3 business ideas' in prompt or 'top 2 business ideas' in prompt:
    n = 2 if 'top 2' in prompt else 3
    out = json.dumps([{'name': f'{name} idea {k}', 'pitch': f'{name} pitch {k}', 'price': '$10'} for k in range(n)])
    if mode == 'chatty':
        out = 'Sure, here you go:\n```json\n' + out + '\n```'
elif 'Score every one' in prompt:
    ids = re.findall(r'^([A-Z])\.$', prompt, re.M)
    if mode == 'badscore' and 'last answer was not usable' not in prompt:
        out = '{"A": {"money": 99}}'
    else:
        # each stub loves its own first idea, so self-votes must be dropped for the right winner
        out = json.dumps({i: {'money': 10 if re.search(rf'^{i}\.\n  name: {name} idea 0', prompt, re.M) else
                              (9 if re.search(rf'^{i}\.\n  name: \w+ idea 1', prompt, re.M) else 3),
                              'ads': 5, 'effort': 5, 'risk': 5, 'moat': 5, 'note': f'{name} on {i}'} for i in ids})
else:
    ids = re.findall(r'^([A-Z])\.$', prompt, re.M)
    out = json.dumps({'pick': ids[0], 'why': 'best'})
if mode == 'fail':
    sys.exit(3)
key = {'claude': 'result', 'grok': 'text', 'agy': 'response'}[name]
print(json.dumps({key: out, **({'total_cost_usd': 0.01} if name != 'agy' else {'status': 'SUCCESS'})}))
'''


def self_test() -> None:
    script = Path(__file__).resolve()
    bad = 0

    def check(name: str, ok: bool, detail: str = '') -> None:
        nonlocal bad
        if not ok:
            bad += 1
            print(f'FAIL {name} {detail[-800:]}')

    with tempfile.TemporaryDirectory(prefix='tourney-test.') as d:
        root = Path(d)
        bins = root / 'bin'
        bins.mkdir()
        for name in TOOLS.values():
            (bins / name).write_text(STUB)
            (bins / name).chmod(0o755)
        clean = {k: v for k, v in os.environ.items() if not k.startswith(('TOURNEY_', 'STUB_'))}

        def run(*args: str, **env: str) -> subprocess.CompletedProcess:
            e = {**clean, 'PATH': f"{bins}{os.pathsep}{os.environ['PATH']}", **env}
            return subprocess.run([sys.executable, str(script), *args], cwd=root, env=e, capture_output=True, text=True)

        r = run('--out', 'r1')
        check('a full run works', r.returncode == 0 and (root / 'r1' / 'results.md').exists(), r.stdout + r.stderr)
        if r.returncode == 0:
            saved = json.loads((root / 'r1' / 'ideas.json').read_text())
            ideas = saved['ideas']
            check('nine ideas, three per model', len(ideas) == 9 and all(sum(i['by'] == m for i in ideas) == 3 for m in TOOLS), str(ideas))
            check('ideas are lettered A to I', sorted(i['id'] for i in ideas) == list('ABCDEFGHI'))
            final = json.loads((root / 'r1' / 'final.json').read_text())
            top = final['ranked'][0]
            check('self-scores are left out', all(r_['by'] not in r_['judges'] for r_ in final['ranked']), str(final['ranked']))
            check('an idea others rate wins the scores', top['name'].endswith('idea 1') and top['money'] == 9, str(top))
            check('the winner is a finalist', final['winner'] in final['finalists'])
            check('the report names the winner', 'Winner:' in (root / 'r1' / 'results.md').read_text())
        r = run('--out', 'r2', '--models', 'grok,neon', '--per', '2', STUB_MODE='chatty')
        check('fenced JSON with chatter is read', r.returncode == 0, r.stderr)
        r = run('--out', 'r3', STUB_MODE='badscore')
        check('a bad score answer is retried once', r.returncode == 0, r.stderr)
        r = run('--rescore', 'r1')
        check('--rescore reuses saved ideas', r.returncode == 0 and json.loads((root / 'r1' / 'ideas.json').read_text())['ideas'] == ideas, r.stderr)
        check('a model failure exits 4', run('--out', 'r4', STUB_MODE='fail').returncode == 4)
        check('an unknown model exits 2', run('--models', 'gpt').returncode == 2)
        check('a missing tool exits 4', run('--out', 'r5', PATH='/usr/bin:/bin').returncode == 4)
        check('a bad flag exits 2', run('--nope', 'x').returncode == 2)
    print('self-test: ' + ('ok' if not bad else f'{bad} failed'))
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    if sys.argv[1:] == ['--self-test']:
        self_test()
    try:
        sys.exit(main(sys.argv[1:]))
    except Stop as e:
        print(e, file=sys.stderr)
        sys.exit(e.code)
