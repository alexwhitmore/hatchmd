#!/usr/bin/env python3
"""Text conditions for the ablation eval. Each one changes only agent-facing text in a worktree.

  A  full: the guides and skills as they are on the base commit
  B  domain only: Hatch's own guides and skills, without the general skills that came from elsewhere
  C  minimal: a short root AGENTS.md (minimal-AGENTS.md here), no package guides, no skills

  python3 variants.py <A|B|C> <worktree>     prints every path it removed or replaced
"""

from __future__ import annotations

import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
# Skills written for Hatch. Everything else in .claude/skills started as a general skill
OWN_SKILLS = {'hatch-design-system', 'hatch-peer-review', 'hatch-plugin'}
# Guides that describe a vault's notes for agents using the product, not the repo
PRODUCT_GUIDES = ('examples/', 'fixtures/')


def package_guides(wt: Path) -> list[Path]:
    return sorted(p for p in wt.glob('*/*/AGENTS.md') if not str(p.relative_to(wt)).startswith(PRODUCT_GUIDES) and 'node_modules' not in p.parts)


def apply(variant: str, wt: Path) -> list[str]:
    changed: list[str] = []
    skills = wt / '.claude' / 'skills'

    def drop(p: Path) -> None:
        changed.append(str(p.relative_to(wt)))
        shutil.rmtree(p) if p.is_dir() else p.unlink()

    if variant == 'A':
        return changed
    if variant == 'B':
        for p in sorted(skills.iterdir()):
            if p.name not in OWN_SKILLS:
                drop(p)
        return changed
    if variant == 'C':
        for p in sorted(skills.iterdir()):
            drop(p)
        for p in package_guides(wt):
            drop(p)
        (wt / 'AGENTS.md').write_text((HERE / 'minimal-AGENTS.md').read_text())
        changed.append('AGENTS.md (replaced)')
        return changed
    raise SystemExit(f'No such variant: {variant}')


if __name__ == '__main__':
    print('\n'.join(apply(sys.argv[1], Path(sys.argv[2]))))
