"""Capture screenshots of the web build at desktop and phone sizes.

Usage: python3 scripts/screenshot.py <url> <out_dir> [note-path]
"""
import sys
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

url, out = sys.argv[1], Path(sys.argv[2])
note = sys.argv[3] if len(sys.argv) > 3 else None
out.mkdir(parents=True, exist_ok=True)

SHOTS = [
    ("web-light", dict(viewport={"width": 1360, "height": 860}, device_scale_factor=2), "hatch-light", False),
    ("web-dark", dict(viewport={"width": 1360, "height": 860}, device_scale_factor=2), "hatch-dark", False),
    ("mobile-light", dict(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True), "hatch-light", False),
    ("mobile-dark-menu", dict(viewport={"width": 390, "height": 844}, device_scale_factor=3, is_mobile=True, has_touch=True), "hatch-dark", True),
]

with sync_playwright() as p:
    browser = launch(p, args=["--no-sandbox"])
    for name, ctx_opts, theme, open_menu in SHOTS:
        ctx = browser.new_context(**ctx_opts)
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        page.add_init_script(f"localStorage.setItem('hatch:theme', JSON.stringify('{theme}'))" + (f";localStorage.setItem('hatch:last:In this browser', JSON.stringify('{note}'))" if note else ""))
        page.goto(url)
        page.wait_for_selector(".h-editor", timeout=10000)
        page.wait_for_timeout(600)
        if open_menu:
            page.click(".h-sidebar-toggle")
            page.wait_for_timeout(400)
        page.screenshot(path=str(out / f"{name}.png"))
        if errors:
            print(name, "ERRORS:", errors)
        ctx.close()
    browser.close()
print("ok")
