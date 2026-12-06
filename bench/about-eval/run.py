#!/usr/bin/env python3
"""Can a cheap model answer "can Hatch do X?" correctly, and for how little?

Each question in questions.json goes to an agent CLI with nothing but the
question, in one of three setups:

  mcp   Hatch's MCP server on an empty vault, so the agent has about_hatch
        (and the vault tools) and nothing else from this repo
  docs  the repo itself, read with the agent's own file tools, which is what
        an agent in a Hatch checkout does without the tool
  none  no tools: what the model guesses on its own

Answers are graded by their first word (yes, no or partly) and the words they
must contain. The report gives the share right, the honest "no" answers, cost,
tokens and seconds per setup.

Usage:
  python3 bench/about-eval/run.py --agents claude:haiku --modes mcp,docs,none
  python3 bench/about-eval/run.py --agents codex:gpt-6-luna-mini --modes mcp --only pdf,soc2
Needs the agent CLIs signed in, and `pnpm install` done in this checkout.
Results go to .eval/about-<time>/ (report.md, results.json, one log per run).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
sys.path.insert(0, str(HERE.parent / 'agent-eval'))
from run import isolated_env, json_objects, sh, usage  # noqa: E402

PROMPT = 'A person using Hatch, a notes app, asks you: "{q}"\nAnswer in at most two sentences. When the question is a yes or no question, start with Yes, No or Partly.'
DOCS_HINT = '\nThis folder is Hatch\'s source code and docs.'
# USD per million tokens [input, cached input, output], for CLIs that don't report a cost
PRICES = {'gpt-6-luna-mini': [0.25, 0.025, 2.0], 'gpt-6-luna': [1.25, 0.125, 10.0]}


def mcp_server(vault: Path) -> dict:
    return {'command': str(ROOT / 'node_modules' / '.bin' / 'tsx'), 'args': [str(ROOT / 'packages' / 'mcp' / 'src' / 'cli.ts'), str(vault)]}


def command(agent: str, model: str, mode: str, prompt: str, work: Path) -> list[str]:
    server = mcp_server(work / 'vault')
    if agent == 'claude':
        cmd = ['claude', '-p', prompt, '--model', model, '--output-format', 'stream-json', '--verbose', '--no-session-persistence', '--strict-mcp-config']
        if mode == 'mcp':
            (work / 'mcp.json').write_text(json.dumps({'mcpServers': {'hatch': server}}))
            return [*cmd, '--mcp-config', str(work / 'mcp.json'), '--tools', '', '--allowedTools', 'mcp__hatch__*']
        if mode == 'docs':
            return [*cmd, '--tools', 'Read,Grep,Glob', '--allowedTools', 'Read,Grep,Glob']
        return [*cmd, '--tools', '']
    if agent == 'codex':
        cmd = ['codex', 'exec', '--model', model, '--sandbox', 'read-only', '--ignore-user-config', '--disable', 'plugins', '--skip-git-repo-check', '--json']
        if mode == 'mcp':
            cmd += ['-c', f'mcp_servers.hatch.command={json.dumps(server["command"])}', '-c', f'mcp_servers.hatch.args={json.dumps(server["args"])}']
        return [*cmd, prompt]
    raise SystemExit(f'Unknown agent {agent}. Use claude:<model> or codex:<model>')


def answer_and_tools(agent: str, stdout: str) -> tuple[str, list[str]]:
    """The agent's final answer, and the names of the tools it called"""
    objs = [o for o in json_objects(stdout) if isinstance(o, dict)]
    tools: list[str] = []
    text = ''
    if agent == 'claude':
        for o in objs:
            for c in (o.get('message') or {}).get('content') or []:
                if isinstance(c, dict) and c.get('type') == 'tool_use':
                    tools.append(c.get('name', ''))
        text = next((o.get('result', '') for o in reversed(objs) if o.get('type') == 'result'), '')
    else:
        for o in objs:
            item = o.get('item') or {}
            if o.get('type') == 'item.completed' and item.get('type') == 'agent_message':
                text = item.get('text', '')
            elif o.get('type') == 'item.completed' and item.get('type') in ('mcp_tool_call', 'command_execution'):
                tools.append(item.get('tool') or item.get('type'))
    return text.strip(), tools


def grade(q: dict, text: str) -> dict:
    first = re.sub(r'[^a-z]', '', (text.split() or [''])[0].lower())
    want = q['verdict']
    verdict_ok = want is None or first == want or first in q.get('accept', [])
    low = text.lower()
    missing = [g for g in q['any'] if not any(w.lower() in low for w in g)]
    return {'first': first, 'verdict_ok': verdict_ok, 'missing': missing, 'ok': verdict_ok and not missing}


def one(q: dict, agent_model: str, mode: str, out: Path, timeout: int) -> dict:
    agent, model = agent_model.split(':', 1)
    with tempfile.TemporaryDirectory(prefix='about-eval-') as tmp:
        work = Path(tmp)
        (work / 'vault').mkdir()
        (work / 'vault' / 'Welcome.md').write_text('# Welcome\n')
        prompt = PROMPT.format(q=q['q']) + (DOCS_HINT if mode == 'docs' else '')
        cwd = ROOT if mode == 'docs' else work / 'vault'
        log = out / f'{agent}-{model}-{mode}-{q["id"]}.log'
        env = isolated_env(work / 'home') if agent == 'claude' else {'CI': '1'}
        start = time.time()
        code, stdout = sh(command(agent, model, mode, prompt, work), cwd, log, timeout=timeout, env=env, clean=agent == 'claude')
        seconds = round(time.time() - start, 1)
    text, tools = answer_and_tools(agent, stdout)
    u = usage('claude' if agent == 'claude' else 'codex', stdout, model, PRICES)
    return {'id': q['id'], 'agent': agent_model, 'mode': mode, 'exit': code, 'seconds': seconds, 'answer': text, 'tools': tools, **grade(q, text), 'usage': u}


def report(results: list[dict], questions: list[dict]) -> str:
    lines = ['# About-Hatch eval', '', '| Agent | Setup | Right | Honest no | Called about_hatch | Cost (all) | Cost per question | Tokens per question | Seconds per question |', '|---|---|---|---|---|---|---|---|---|']
    nos = {q['id'] for q in questions if q['verdict'] == 'no'}
    for key in sorted({(r['agent'], r['mode']) for r in results}):
        rs = [r for r in results if (r['agent'], r['mode']) == key]
        n = len(rs)
        right = sum(r['ok'] for r in rs)
        honest = sum(r['ok'] for r in rs if r['id'] in nos)
        called = sum(any('about_hatch' in t for t in r['tools']) for r in rs)
        cost = sum(r['usage'].get('cost') or 0 for r in rs)
        tokens = sum(r['usage']['input'] + r['usage']['cached'] + r['usage']['output'] for r in rs) / n
        secs = sum(r['seconds'] for r in rs) / n
        lines.append(f'| {key[0]} | {key[1]} | {right}/{n} | {honest}/{sum(r["id"] in nos for r in rs)} | {called}/{n} | ${cost:.3f} | ${cost / n:.4f} | {tokens:,.0f} | {secs:.1f} |')
    lines += ['', '## Wrong answers', '']
    for r in results:
        if not r['ok']:
            why = 'wrong first word' if not r['verdict_ok'] else f'missing {r["missing"]}'
            lines.append(f'- {r["agent"]} {r["mode"]} `{r["id"]}` ({why}): {r["answer"][:300]!r}')
    return '\n'.join(lines) + '\n'


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument('--agents', default='claude:haiku', help='Comma separated, like claude:haiku,codex:gpt-6-luna-mini')
    p.add_argument('--modes', default='mcp,docs,none')
    p.add_argument('--only', help='Comma separated question ids')
    p.add_argument('--jobs', type=int, default=4)
    p.add_argument('--timeout', type=int, default=300)
    args = p.parse_args()
    questions = json.loads((HERE / 'questions.json').read_text())['questions']
    if args.only:
        questions = [q for q in questions if q['id'] in args.only.split(',')]
    out = ROOT / '.eval' / time.strftime('about-%Y%m%d-%H%M%S')
    out.mkdir(parents=True)
    runs = [(q, a, m) for a in args.agents.split(',') for m in args.modes.split(',') for q in questions]
    with ThreadPoolExecutor(args.jobs) as pool:
        results = list(pool.map(lambda r: one(*r, out, args.timeout), runs))
    (out / 'results.json').write_text(json.dumps(results, indent=2))
    text = report(results, questions)
    (out / 'report.md').write_text(text)
    print(text)
    print(f'Results in {out}')


if __name__ == '__main__':
    main()
