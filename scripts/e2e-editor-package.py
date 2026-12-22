"""The editor as an installed package: built on its own, it works in a bare page with its style.css import (and <hatch-editor> with none), as plain JavaScript, as <hatch-editor> in a form and as a React component, round-trips Markdown byte for byte and stays inside its size budget.

Usage: python3 scripts/e2e-editor-package.py [<url>]   (the url is ignored: the suite serves its own pages)
"""
import functools
import gzip
import http.server
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / 'packages/editor/dist'
# gzip bytes for what a page loads first. About 3% over 2026-12-06; lower them when the package gets smaller.
# Both grew 1.8 KB on 2026-12-10 for bold, italic and links that write the way every Markdown reader reads
# them, and the phone format bar's growth the same day
# On 2026-12-22 core shrank 9.7 KB and full 4.9 KB: constants made by a call are marked @__PURE__, so a bundler
# drops the ones a page doesn't use. full still went up 1.5 KB for the sketch block of 2026-12-12 (reading one,
# and its stand-in), which size.test.ts had counted and this had not
BUDGET = {'core': 183_500, 'full': 227_000}

failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

subprocess.run(['node_modules/.bin/tsx', 'scripts/build-editor-package.ts'], cwd=ROOT, check=True)

# What went into the bundle: Hatch's own packages, never the app or the vault
report = json.loads((DIST / 'build-report.json').read_text())
inputs = {i for o in report for i in o['inputs']}
leaks = sorted(i for i in inputs if any(p in i for p in ('packages/app/', 'packages/vault/', 'packages/sync/', 'apps/')))
check('the bundle holds no app, vault or sync code', not leaks, leaks[:5])

MD = '# Hello\n\nSome **bold**, a [link](https://example.com) and ==marked== text.\n\n> [!note] A callout\n> Inside it.\n\n- one\n  - [ ] task\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n$$\nE=mc^2\n$$\n\n```js\nconst x = 1\n```\n'

tmp = Path(tempfile.mkdtemp(prefix='hatch-editor-package-'))
mods = tmp / 'node_modules'
(mods / '@hatch').mkdir(parents=True)
os.symlink(DIST, mods / '@hatch/editor')
for name in ('react', 'react-dom'):
    os.symlink((ROOT / 'packages/app/node_modules' / name).resolve(), mods / name)
# Types: a strict consumer (skipLibCheck off) compiles against the three entry points
os.symlink((ROOT / 'node_modules/@types/react').resolve(), mods / '@types-react')
(mods / '@types').mkdir()
os.rename(mods / '@types-react', mods / '@types/react')
(tmp / 'consumer.tsx').write_text("""import { createEditor, hatchKit, defineExtension } from '@hatch/editor'
import { HatchEditorElement } from '@hatch/editor/element'
import { HatchEditor, useEditorStatus } from '@hatch/editor/react'
const ed = createEditor({ mount: document.body, content: '# x', extensions: hatchKit() })
ed.commands.toggleBold()
const el: HatchEditorElement = document.createElement('hatch-editor')
el.value = 'y'
export const C = () => <HatchEditor value="x" onChange={(m) => m.trim()} styles={false} placeholder="p" />
export const W = () => <span>{useEditorStatus(ed)?.words ?? 0}</span>
const stop: () => void = ed.subscribe(() => ed.hasUnsavedChanges())
stop()
void defineExtension
""")
(tmp / 'tsconfig.json').write_text(json.dumps({'compilerOptions': {'target': 'es2022', 'module': 'esnext', 'moduleResolution': 'bundler', 'jsx': 'react-jsx', 'strict': True, 'skipLibCheck': False, 'noEmit': True, 'lib': ['es2023', 'dom', 'dom.iterable'], 'types': []}, 'files': ['consumer.tsx']}))
tsc = subprocess.run([str(ROOT / 'node_modules/.bin/tsc'), '-p', '.'], cwd=tmp, capture_output=True, text=True)
check('types: a strict TypeScript app compiles against the package', tsc.returncode == 0, tsc.stdout[-500:])

pages = {
    'core.js': f"import '@hatch/editor/style.css'\nimport {{ createEditor }} from '@hatch/editor'\nwindow.ed = createEditor({{ mount: document.getElementById('ed'), content: {json.dumps(MD)}, onChange: (e) => (window.out = e.getMarkdown()) }})\n",
    'full.js': f"import '@hatch/editor/style.css'\nimport {{ createEditor, hatchKit }} from '@hatch/editor'\nwindow.ed = createEditor({{ mount: document.getElementById('ed'), content: {json.dumps(MD)}, extensions: hatchKit() }})\n",
    'element.js': "import '@hatch/editor/element'\n",
    'late.js': "const el = document.querySelector('hatch-editor')\nel.value = '# Set early\\n'\nawait import('@hatch/editor/element')\n",
    'react.jsx': f"import '@hatch/editor/style.css'\nimport {{ useState, createElement as h }} from 'react'\nimport {{ createRoot }} from 'react-dom/client'\nimport {{ hatchKit }} from '@hatch/editor'\nimport {{ HatchEditor, useEditorStatus, useEditorState }} from '@hatch/editor/react'\nfunction Bar({{ editor }}) {{ const s = useEditorStatus(editor); const bold = useEditorState(editor, (e) => e.isActive('strong')); window.barRenders = (window.barRenders ?? 0) + 1; return h('pre', {{ id: 'status' }}, JSON.stringify({{ ...s, bold }})) }}\nfunction App() {{ const [md, setMd] = useState({json.dumps(MD)}); const [on, setOn] = useState(true); const [ed, setEd] = useState(null); window.setMd = setMd; window.setOn = setOn; window.ed = ed; return h('div', null, h(HatchEditor, {{ value: md, onChange: setMd, editable: on, extensions: [...hatchKit()], editorRef: setEd }}), h(Bar, {{ editor: ed }}), h('pre', {{ id: 'out' }}, md)) }}\ncreateRoot(document.getElementById('ed')).render(h(App))\n",
}
for name, src in pages.items():
    (tmp / name).write_text(src)
html = '<!doctype html><html><head><meta charset="utf-8"><title>{0}</title><link rel="stylesheet" href="./{0}.out.css"></head><body>{1}<script type="module" src="./{0}.out.js"></script></body></html>'
for name in ('core', 'full', 'react'):
    (tmp / f'{name}.html').write_text(html.format(name, '<div id="ed"></div>'))
# A page with its own reset (in a layer, like Tailwind's, and plain) and its own buttons
(tmp / 'host.html').write_text(html.format('core', '<style>@layer base { h1 { font-size: inherit; font-weight: inherit } ul { list-style: none } } button { border: 2px solid red; padding: 4px }</style><button class="search-btn" id="mine">Mine</button><div id="ed"></div>'))
(tmp / 'late.html').write_text(html.format('late', '<hatch-editor></hatch-editor>'))
(tmp / 'element.html').write_text(html.format('element', '<form id="f"><hatch-editor name="body" placeholder="Write"><script type="text/markdown">\n    # From the tag\n\n    Some <b>raw</b> and **bold**.\n  </script></hatch-editor><button type="button" id="other">A page button</button></form>'))
for name in pages:
    stem = name.split('.')[0]
    subprocess.run([str(ROOT / 'node_modules/.bin/esbuild'), name, '--bundle', '--format=esm', '--splitting', '--minify', f'--outdir=out-{stem}', '--entry-names=[name].out', '--jsx=automatic', '--loader:.woff2=file', '--loader:.woff=file', '--loader:.ttf=file', '--log-level=error'], cwd=tmp, check=True)
    for f in (tmp / f'out-{stem}').iterdir():
        f.rename(tmp / f.name)

def first_load(stem):
    """gzip bytes of the entry and the chunks it imports statically (lazy chunks like Mermaid don't count)"""
    seen, todo, total = set(), [f'{stem}.out.js'], 0
    while todo:
        f = todo.pop()
        if f in seen: continue
        seen.add(f)
        text = (tmp / f).read_text()
        total += len(gzip.compress(text.encode(), 9))
        todo += re.findall(r'from"\./([^"]+\.js)"', text) + re.findall(r'import"\./([^"]+\.js)"', text)
    # The stylesheet the page links counts too
    css = tmp / f'{stem}.out.css'
    if css.exists(): total += len(gzip.compress(css.read_bytes(), 9))
    return total

for stem, limit in BUDGET.items():
    size = first_load(stem)
    print(f'  {stem}: {size / 1000:.0f} kB gzip (budget {limit / 1000:.0f})')
    check(f'{stem} page loads under its budget', size <= limit, f'{size} > {limit}')

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def log_request(self, *a): missing.append(self.path) if a and str(a[0]) == '404' and self.path != '/favicon.ico' else None
missing = []
server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(tmp)))
threading.Thread(target=server.serve_forever, daemon=True).start()
BASE = f'http://127.0.0.1:{server.server_address[1]}'

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])

    def page(name):
        p = b.new_page(viewport={'width': 1000, 'height': 800})
        errors = []
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.goto(f'{BASE}/{name}.html')
        p.wait_for_selector('.h-editor')
        return p, errors

    # Plain JavaScript, core set
    p, errors = page('core')
    check('core: Markdown comes back byte for byte', p.evaluate('window.ed.getMarkdown()') == MD)
    check('core: createEditor puts no styles in the page (they come from style.css)', p.evaluate("document.querySelectorAll('style[data-hatch-editor]').length") == 0)
    # Every rule the stylesheet holds reaches the browser: a parse error part way through would drop the rest
    rules = p.evaluate("[...document.styleSheets].find((s) => (s.href || '').endsWith('core.out.css'))?.cssRules.length ?? 0")
    check('core: the browser reads the whole stylesheet', rules > 300, rules)
    check('core: text uses the theme font', 'Inter' in p.evaluate("getComputedStyle(document.querySelector('.h-editor')).fontFamily") or 'system-ui' in p.evaluate("getComputedStyle(document.querySelector('.h-editor')).fontFamily"))
    p.click('.h-editor p')
    p.keyboard.press('End')
    p.keyboard.type(' typed')
    p.keyboard.press('Shift+ArrowLeft')
    p.keyboard.press('Shift+ArrowLeft')
    p.wait_for_selector('.h-bubble button', state='visible')
    border = p.evaluate("getComputedStyle(document.querySelector('.h-bubble button')).borderTopWidth")
    check("core: the selection toolbar draws its own buttons, not the browser's", border == '0px', border)
    check('core: typing changes only the edited line', (p.evaluate('window.out') or '') == MD.replace('text.\n', 'text. typed\n', 1), p.evaluate('window.out'))
    check('core: code stays plain without codeHighlight', p.query_selector('.h-editor [class*="tok-"]') is None)
    check('core: no page errors', not errors, errors)
    p.close()

    # A host page with a reset and buttons of its own, on a dark system
    p2 = b.new_page(viewport={'width': 1000, 'height': 800}, color_scheme='dark')
    p2.goto(f'{BASE}/host.html')
    p2.wait_for_selector('.h-editor h1')
    h1 = p2.evaluate("parseFloat(getComputedStyle(document.querySelector('.h-editor h1')).fontSize)")
    check("host: the page's reset doesn't flatten the note's headings", h1 > 20, h1)
    check("host: the page's reset doesn't take list bullets", p2.evaluate("getComputedStyle(document.querySelector('.h-editor li')).listStyleType") != 'none')
    mine = p2.evaluate("(() => { const s = getComputedStyle(document.getElementById('mine')); return [s.borderTopWidth, s.paddingTop, s.userSelect].join(' ') })()")
    check("host: a page button whose class contains 'h-' keeps its look", mine.startswith('2px 4px') and 'none' not in mine, mine)
    p2.click('.h-editor p')
    p2.keyboard.press('End')
    p2.keyboard.press('Shift+Home')
    p2.wait_for_selector('.h-bubble button', state='visible')
    tbb = p2.evaluate("getComputedStyle(document.querySelector('.h-bubble button')).borderTopWidth")
    check("host: the page's own button rule doesn't reach the editor's toolbar", tbb == '0px', tbb)
    check('host: the page keeps its own color scheme', p2.evaluate("getComputedStyle(document.documentElement).colorScheme") in ('normal', ''), p2.evaluate("getComputedStyle(document.documentElement).colorScheme"))
    p2.close()

    # Full kit: math drawn, / menu opens
    p, errors = page('full')
    p.wait_for_selector('.h-editor .katex', timeout=10000)
    check('full: math is drawn', p.query_selector('.h-editor .katex') is not None)
    check('full: code is colored', p.query_selector('.h-editor .tok-keyword') is not None)
    p.click('.h-editor h1')
    p.keyboard.press('End')
    p.keyboard.press('Enter')
    p.keyboard.type('/')
    check('full: the / menu opens', p.wait_for_selector('.h-slash:not([hidden])', state='visible') is not None)
    check('full: no page errors', not errors, errors)
    check('full: every file the page asks for is there (math fonts included)', not missing, missing)
    p.close()

    # <hatch-editor> in a form
    p, errors = page('element')
    check('element: the tag puts its styles in once, with no CSS import', p.evaluate("document.querySelectorAll('style[data-hatch-editor]').length") == 1)
    erules = p.evaluate("document.querySelector('style[data-hatch-editor]').sheet.cssRules.length")
    check('element: the browser reads the whole stylesheet', erules > 300, erules)
    data = p.evaluate("JSON.stringify([...new FormData(document.getElementById('f'))])")
    check('element: posts its Markdown as a form field', json.loads(data) == [['body', '# From the tag\n\nSome <b>raw</b> and **bold**.\n']], data)
    check("element: the page's own buttons keep their look", p.evaluate("getComputedStyle(document.getElementById('other')).borderTopStyle") != 'none')
    events = p.evaluate("""() => { const el = document.querySelector('hatch-editor'); window.ev = []; el.addEventListener('input', () => ev.push('input')); el.addEventListener('change', () => ev.push('change')); return el.value }""")
    p.click('hatch-editor p')
    p.keyboard.type('x')
    p.click('#other', no_wait_after=True)
    check('element: input on typing, change on leaving', p.evaluate('window.ev') == ['input', 'change'], p.evaluate('window.ev'))
    p.evaluate("document.querySelector('hatch-editor').value = '# Set\\n'")
    check('element: setting value replaces the note', p.inner_text('hatch-editor h1') == 'Set')
    ed_before = p.evaluate("document.querySelector('hatch-editor').editor === document.querySelector('hatch-editor').editor")
    p.evaluate("window.keep = document.querySelector('hatch-editor').editor; document.querySelector('hatch-editor').setAttribute('placeholder', 'Other')")
    check('element: changing placeholder keeps the same editor (caret, undo)', p.evaluate("document.querySelector('hatch-editor').editor === window.keep") and ed_before)
    p.evaluate("document.querySelector('hatch-editor').setAttribute('readonly', '')")
    check('element: readonly turns editing off in place', p.evaluate("document.querySelector('hatch-editor [contenteditable]').getAttribute('contenteditable')") == 'false')
    p.evaluate("document.getElementById('f').reset()")
    check('element: a form reset puts back the starting text', p.inner_text('hatch-editor h1') == 'From the tag')
    check('element: no page errors', not errors, errors)
    p.close()

    # <hatch-editor> whose value is set before the tag is defined (a framework, a lazy import)
    p, errors = b.new_page(), []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(f'{BASE}/late.html')
    p.wait_for_selector('hatch-editor .h-editor h1')
    check('element: a value set before the tag was defined is kept', p.inner_text('hatch-editor h1') == 'Set early')
    check('element (late): no page errors', not errors, errors)
    p.close()

    # React: value + onChange
    p, errors = page('react')
    status = lambda: json.loads(p.inner_text('#status'))
    p.wait_for_function("document.querySelector('#status')?.textContent.includes('words')")
    s0 = status()
    check('react: useEditorStatus reads the note', s0['words'] > 10 and not s0['unsaved'] and not s0['canUndo'] and not s0['empty'], s0)
    p.click('.h-editor p')
    p.keyboard.press('End')
    p.keyboard.type(' typed')
    check('react: onChange sends the Markdown up, and new props each render (an inline extensions list) don\'t restart it', 'text. typed' in p.inner_text('#out'), p.inner_text('#out')[:120])
    s1 = status()
    check('react: the status follows typing (words, unsaved, undo, focus, block)', s1['words'] == s0['words'] + 1 and s1['unsaved'] and s1['canUndo'] and s1['focused'] and s1['block'] == 'paragraph', s1)
    renders = p.evaluate('window.barRenders')
    p.keyboard.press('ArrowLeft')
    p.wait_for_timeout(100)
    check('react: moving the caret inside plain text doesn\'t re-render the status', p.evaluate('window.barRenders') == renders, (renders, p.evaluate('window.barRenders')))
    p.keyboard.press('ControlOrMeta+b')
    p.wait_for_function("JSON.parse(document.querySelector('#status').textContent).bold === true")
    check('react: useEditorState sees a mark turned on at the caret', 'strong' in status()['marks'])
    # Past the undo history's 500 ms grouping, so the undo below takes back only the x
    p.wait_for_timeout(600)
    p.evaluate('window.ed.markSaved()')
    p.keyboard.type('x')
    p.keyboard.press('ControlOrMeta+z')
    p.wait_for_timeout(100)
    check('react: markSaved, then an edit undone, counts as saved', not status()['unsaved'], status())
    p.evaluate("window.setOn(false)")
    p.wait_for_timeout(200)
    check('react: editable={false} keeps what was typed', 'text. typed' in p.inner_text('.h-editor') and p.evaluate("document.querySelector('.h-editor').getAttribute('contenteditable')") == 'false')
    p.evaluate("window.setOn(true)")
    p.evaluate("window.setMd('# From state\\n')")
    p.wait_for_function("document.querySelector('.h-editor h1')?.textContent === 'From state'")
    check('react: a new value from state shows in the editor', True)
    check('react: no page errors', not errors, errors)
    p.close()
    b.close()

server.shutdown()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
