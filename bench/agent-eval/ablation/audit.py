#!/usr/bin/env python3
"""Leak audit: what agent-facing text each run actually opened, versus what only sat in its system prompt.

Reads each run's agent.log (Claude Code stream-json) and lists the guides, skills and docs the agent
read with a tool, the skills it invoked, and the skills its session listed at start.

  python3 audit.py <results folder> [...]      writes audit.json beside results and prints a summary
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

GUIDE = re.compile(r'(^|/)(AGENTS\.md|CLAUDE\.md)$|(^|/)\.claude/skills/|(^|/)docs/[^ ]*\.md$')


def events(log: Path) -> list[dict]:
    out = []
    for line in log.read_text(errors='replace').splitlines():
        line = line.strip()
        if line.startswith('{'):
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                pass
    return out


def rel(path: str) -> str:
    # Worktrees live in ../.hatch-eval/<run>/, so keep what follows the worktree's own folder
    m = re.search(r'\.hatch-eval/[^/]+/(.*)$', path)
    return m.group(1) if m else path.lstrip('./')


def audit(run: Path) -> dict:
    evs = events(run / 'agent.log') if (run / 'agent.log').exists() else []
    init = next((e for e in evs if e.get('type') == 'system' and e.get('subtype') == 'init'), {})
    opened: list[str] = []
    skills_used: list[str] = []
    searched: list[str] = []
    tools = 0
    for e in evs:
        if e.get('type') != 'assistant':
            continue
        for block in (e.get('message') or {}).get('content') or []:
            if block.get('type') != 'tool_use':
                continue
            tools += 1
            name, inp = block.get('name'), block.get('input') or {}
            if name == 'Read' and inp.get('file_path'):
                opened.append(rel(inp['file_path']))
            elif name == 'Skill':
                skills_used.append(str(inp.get('skill') or inp.get('command') or inp))
            elif name == 'Bash':
                cmd = str(inp.get('command', ''))
                for m in re.finditer(r'(?:cat|head|tail|sed -n [^ ]+|less)\s+([^\s|;&]+\.md)', cmd):
                    opened.append(rel(m.group(1)))
            elif name in ('Grep', 'Glob'):
                searched.append(f'{name}:{inp.get("pattern", "")} in {rel(str(inp.get("path", ".")))}')
    guides = sorted({p for p in opened if GUIDE.search(p)})
    return {
        'run': run.name,
        'tool_calls': tools,
        'guides_opened': guides,
        'skills_invoked': sorted(set(skills_used)),
        'skills_listed': sorted(init.get('skills') or []),
        'model': init.get('model'),
        'claude_md_in_prompt': init.get('memory_paths') or None,
        'searches': len(searched),
    }


def main() -> None:
    rows = []
    for folder in map(Path, sys.argv[1:]):
        for run in sorted(p for p in folder.iterdir() if (p / 'result.json').exists()):
            row = audit(run)
            row['variant'] = json.loads((run / 'result.json').read_text()).get('variant')
            rows.append(row)
        (folder / 'audit.json').write_text(json.dumps([r for r in rows if (folder / r['run']).exists()], indent=2))
    for r in rows:
        print(f"{r['run']:48} tools {r['tool_calls']:3}  guides {', '.join(r['guides_opened']) or '-'}  skills {', '.join(r['skills_invoked']) or '-'}")


if __name__ == '__main__':
    main()
