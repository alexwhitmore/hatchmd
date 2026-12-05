"""Capture feature screenshots of the web build (desktop and phone).

Usage: python3 scripts/shots.py <url> <out_dir>
"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

url, out = sys.argv[1].rstrip('/') + '/?e2e', Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)
DESK = dict(viewport={'width': 1440, 'height': 900}, device_scale_factor=2)
PHONE = dict(viewport={'width': 390, 'height': 844}, device_scale_factor=3, is_mobile=True, has_touch=True)


def page_for(b, opts, theme, panel=None):
    ctx = b.new_context(**opts)
    p = ctx.new_page()
    errs = []
    p.on('pageerror', lambda e: errs.append(str(e)))
    init = f"localStorage.setItem('hatch:theme', JSON.stringify('{theme}'));"
    if panel:
        init += f"localStorage.setItem('hatch:panel', JSON.stringify('{panel}'));"
    p.add_init_script(init)
    p.goto(url)
    p.wait_for_selector('.h-editor h1')
    p.wait_for_timeout(400)
    return ctx, p, errs


def decorate(p):
    """Give the demo notes icons and a cover so the shots show those features."""
    p.evaluate("""async () => {
      const s = __hatch
      await s.setNoteIcon('Projects/Cabin.md', '🏔️')
      await s.setNoteProperty('Projects/Cabin.md', 'cover', 'gradient:dusk')
      await s.setNoteIcon('Welcome.md', '🐣')
      await s.setNoteIcon('Journal/2026-11-28.md', '📓')
      await s.setNoteIcon('Reading/Red Rising.md', '📚')
      await s.setFolderIcon('Projects', '🛠️')
    }""")
    p.wait_for_timeout(300)


def shot(p, name):
    p.wait_for_timeout(350)
    p.screenshot(path=str(out / f'{name}.png'))


with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])

    # 1. Desktop light: note with icon, cover, outline panel
    ctx, p, errs = page_for(b, DESK, 'hatch-light', panel='outline:outline')
    decorate(p)
    p.evaluate("__hatch.open('Projects/Cabin.md')")
    p.wait_for_timeout(600)
    shot(p, '01-desktop-cover-outline')

    # 2. Slash menu
    p.click('.h-editor h1')
    p.keyboard.press('Control+End')
    p.keyboard.press('Enter')
    p.keyboard.press('Enter')
    p.keyboard.type('/')
    p.wait_for_timeout(200)
    shot(p, '02-slash-menu')
    p.keyboard.type('tab')
    p.keyboard.press('Enter')
    p.keyboard.type('Item')
    p.keyboard.press('Tab')
    p.keyboard.type('Cost')
    p.wait_for_timeout(300)
    p.evaluate("document.querySelector('.h-editor .h-table-wrap:last-of-type')?.scrollIntoView({block:'center'})")
    shot(p, '03-table-editing')
    ctx.close()

    # 4. Dark: palette with commands
    ctx, p, errs2 = page_for(b, DESK, 'hatch-dark')
    errs += errs2
    decorate(p)
    p.keyboard.press('Control+k')
    p.keyboard.type('>the')
    shot(p, '04-dark-palette-commands')
    p.keyboard.press('Escape')

    # 5. Settings: appearance
    p.evaluate("__hatch.openSettings('appearance')")
    shot(p, '05-settings-themes')
    p.evaluate("__hatch.set({ settingsTab: 'plugins' })")
    shot(p, '06-settings-plugins')
    p.evaluate("__hatch.closeSettings()")

    # 7. Theme: Paper (serif)
    p.evaluate("__hatch.setTheme('paper'); __hatch.open('Reading/Red Rising.md')")
    p.wait_for_timeout(500)
    shot(p, '07-theme-paper')
    p.evaluate("__hatch.setTheme('catppuccin-mocha'); __hatch.open('Projects/Cabin.md')")
    p.wait_for_timeout(500)
    shot(p, '08-theme-catppuccin')
    ctx.close()

    # 9. Phone
    ctx, p, errs3 = page_for(b, PHONE, 'hatch-light')
    errs += errs3
    decorate(p)
    p.evaluate("__hatch.open('Projects/Cabin.md')")
    p.wait_for_timeout(500)
    shot(p, '09-phone-cover')
    p.click('.h-sidebar-toggle')
    shot(p, '10-phone-drawer')
    ctx.close()

    ctx, p, errs4 = page_for(b, PHONE, 'hatch-dark')
    errs += errs4
    p.evaluate("__hatch.openSettings('appearance')")
    p.wait_for_timeout(300)
    shot(p, '11-phone-settings')
    ctx.close()

    b.close()
    print('errors:', errs if errs else 'none')
