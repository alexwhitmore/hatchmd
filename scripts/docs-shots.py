"""Screenshots for the docs, in light and dark, taken from the real app.

Every picture in docs/images/app/ comes from here, so when a screen changes,
run this again and commit the pictures that changed. Each shot is a recipe
below: the notes it adds to the demo vault, what it opens, and the part of the
window it keeps. Pictures are WebP at twice the size they show, so they stay
sharp on high-density screens and small in the repo.

In a guide, show a shot as a light and dark pair (GitHub and Hatch's docs
sites both show only the one that matches the reader's theme):

    ![The slash menu](images/app/slash-menu-light.webp#gh-light-mode-only)
    ![The slash menu](images/app/slash-menu-dark.webp#gh-dark-mode-only)

Usage: python3 scripts/docs-shots.py [url] [--only name,name] [--list]
The url is a running web app (default http://localhost:5173, from pnpm dev).
"""
import io
import json
import os
import sys
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright
from hatch_browser import launch

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'docs/images/app'
ONLY = sys.argv[sys.argv.index('--only') + 1] if '--only' in sys.argv else None
ARGS = [a for a in sys.argv[1:] if not a.startswith('--') and a != ONLY]
URL = (ARGS[0] if ARGS else 'http://localhost:5173').rstrip('/') + '/?e2e'
W, H = 1120, 720

# Notes the shots need on top of the demo vault (fixtures/demo-vault)
SEED = {
    'Projects/Wood shop.md': '---\nstatus: building\ndue: 2027-03-01\nbudget: 18000\ntags: [build]\n---\n# Wood shop\n\nA 20 by 24 foot shop with a loft for lumber.\n',
    'Projects/Well.md': '---\nstatus: planning\ndue: 2027-05-15\nbudget: 12000\ntags: [build, water]\n---\n# Well\n\nDrill in spring, once the road is open.\n',
    'Projects/Solar array.md': '---\nstatus: done\ndue: 2026-10-01\nbudget: 9500\ntags: [build, off-grid]\n---\n# Solar array\n\n1.9 kW on the south roof. See [[Solar sizing]].\n',
    'Projects/Road grading.md': '---\nstatus: building\ndue: 2026-12-20\nbudget: 4000\ntags: [build]\n---\n# Road grading\n',
    'Projects/Septic.md': '---\nstatus: planning\ndue: 2027-06-01\nbudget: 15000\ntags: [build, water]\n---\n# Septic\n',
    'Projects/Projects.base': '''filters:
  and:
    - file.inFolder("Projects")
    - status != null
views:
  - type: table
    name: All projects
    order: [file.name, status, due, budget]
    sort:
      - property: due
        direction: ASC
  - type: board
    name: Board
    order: [file.name, due, budget]
    groupBy:
      property: status
      direction: ASC
''',
    'Projects/Cabin budget.md': '''---
tags: [build, money]
---
# Cabin budget

Where the money goes, and how far along each part is.

```chart
type: bar
labels: [Land, Shell, Solar, Well, Shop]
series:
  - title: Estimate ($k)
    data: [60, 45, 9.5, 12, 18]
```

```progress
title: Spent so far
value: 74
max: 144.5
```

````tabs
tab: Summary
The shell is the biggest open cost. Solar is paid for.
tab: Next payments
- Road grading, December
- Well drilling, spring
````
''',
}


def seed(p):
    for path, text in SEED.items():
        if path.endswith('.md'):
            p.evaluate(f"__hatch.state.vault.write({json.dumps(path)}, {json.dumps(text)})")
        else:
            p.evaluate(f"__hatch.state.vault.fs.writeText({json.dumps(path)}, {json.dumps(text)}).then(() => __hatch.state.vault.syncFromDisk())")


def open_note(p, path, sel='.h-editor h1'):
    p.evaluate(f"__hatch.open({json.dumps(path)})")
    p.wait_for_selector(sel)
    p.wait_for_timeout(400)


def note(p):
    open_note(p, 'Projects/Cabin.md')


def slash_menu(p):
    open_note(p, 'Projects/Cabin budget.md')
    p.click('.h-editor p')
    p.keyboard.press('End')
    p.keyboard.press('Enter')
    p.keyboard.type('/')
    p.wait_for_selector('.h-slash:not(.hb-suggest) [role=option]')
    p.wait_for_timeout(300)


def components(p):
    open_note(p, 'Projects/Cabin budget.md')
    p.wait_for_selector('.h-editor svg')


def collection_table(p):
    open_note(p, 'Projects/Projects.base', '.h-base-table')


def collection_board(p):
    open_note(p, 'Projects/Projects.base', '.h-base-table')
    p.get_by_role('tab', name='Board').click()
    p.wait_for_selector('.h-base-board, .h-board')
    p.wait_for_timeout(300)


def canvas(p):
    open_note(p, 'Projects/Cabin board.canvas', '.h-canvas-zoom')
    p.click('.h-canvas-zoom')
    p.wait_for_timeout(600)


def graph(p):
    open_note(p, 'Projects/Cabin.md')
    p.evaluate("__hatch.openPalette('>graph')")
    p.wait_for_timeout(300)
    p.keyboard.press('Enter')
    p.wait_for_timeout(1200)
    # The toolbar button keeps focus and its tooltip: put focus back in the note
    p.evaluate("document.activeElement && document.activeElement.blur()")
    p.wait_for_timeout(300)


def palette(p):
    open_note(p, 'Projects/Cabin.md')
    p.evaluate("__hatch.openPalette('cab')")
    p.wait_for_timeout(500)


def settings(tab):
    def run(p):
        open_note(p, 'Projects/Cabin.md')
        p.evaluate(f"__hatch.openSettings({json.dumps(tab)})")
        p.wait_for_timeout(700)
    return run


# name: (what it shows, recipe, CSS selector of the part to keep, or a box (x, y, width, height) in CSS pixels, or None for the window)
# A box keeps the part a guide is about at a size that still reads on a phone
SHOTS = {
    'note': ('A note with a picture, tasks and a table', note, None),
    'slash-menu': ('The slash menu in a note', slash_menu, None),
    'components': ('A chart, a progress bar and tabs in a note', components, None),
    'collection-table': ('A collection as a table', collection_table, None),
    'collection-board': ('A collection as a board grouped by status', collection_board, None),
    'canvas': ('A canvas of cards and notes', canvas, None),
    'graph': ('The graph of notes around the open one', graph, None),
    'palette': ('Search and commands (Ctrl K)', palette, None),
    'publish': ('Settings, Publish', settings('publish'), None),
    'slash-menu-close': ('The slash menu, close up', slash_menu, (330, 200, 430, 490)),
    'publish-close': ('Settings, Publish: what are you making', settings('publish'), (365, 170, 575, 290)),
    'features': ('Settings, Features', settings('features'), None),
    'themes': ('Settings, Appearance', settings('appearance'), None),
}


def save(png: bytes, path: Path):
    img = Image.open(io.BytesIO(png))
    img.save(path, 'WEBP', quality=80, method=6)


def main():
    if '--list' in sys.argv:
        for name, (about, _, _) in SHOTS.items():
            print(f'{name:20} {about}')
        return
    names = ONLY.split(',') if ONLY else list(SHOTS)
    unknown = [n for n in names if n not in SHOTS]
    if unknown:
        sys.exit(f"No shot called {', '.join(unknown)}. --list shows them.")
    OUT.mkdir(parents=True, exist_ok=True)
    failed = []
    with sync_playwright() as pw:
        b = launch(pw, args=['--no-sandbox'])
        for mode in ('light', 'dark'):
            for name in names:
                about, recipe, part = SHOTS[name]
                # A fresh page for each shot, so one shot's menus and panels never show in the next
                ctx = b.new_context(viewport={'width': W, 'height': H}, device_scale_factor=2, color_scheme=mode, reduced_motion='reduce')
                p = ctx.new_page()
                try:
                    p.goto(URL)
                    p.wait_for_selector('.h-editor h1')
                    p.evaluate(f"__hatch.setTheme('hatch-{mode}')")
                    seed(p)
                    recipe(p)
                    # The caret blinks, and a hovered row would differ between runs
                    p.add_style_tag(content='*{caret-color:transparent !important}')
                    p.mouse.move(W - 2, H - 2)
                    if isinstance(part, tuple):
                        png = p.screenshot(clip=dict(zip(('x', 'y', 'width', 'height'), part)))
                    else:
                        png = p.locator(part).screenshot() if part else p.screenshot()
                    save(png, OUT / f'{name}-{mode}.webp')
                    print(f'{name}-{mode}.webp  {about}')
                except Exception as e:  # noqa: BLE001 - report every shot that failed, then exit non-zero
                    failed.append(f'{name}-{mode}: {str(e).splitlines()[0]}')
                finally:
                    ctx.close()
        b.close()
    if failed:
        sys.exit('These shots failed:\n' + '\n'.join(f'  - {f}' for f in failed))


if __name__ == '__main__':
    main()
