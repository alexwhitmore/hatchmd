"""Export and paste: a note as Word and as a page to print, and pasting from Word, Google Docs and a spreadsheet.

Usage: python3 scripts/e2e-export.py <url> [screenshot-dir]
"""
import io, json, sys, time, zipfile
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{str(detail)[:400]}]'))
    if not ok: failures.append(name)
def wait_true(page, js, seconds=10):
    end = time.time() + seconds
    while time.time() < end:
        if page.evaluate(js): return True
        page.wait_for_timeout(150)
    return False

NOTE = """---
status: draft
---
A note with **bold** text and a picture.

![[site-sketch.png]]

- one
  - inner
- two

> [!tip] Remember
> Callout body

| Item | Cost |
| --- | ---: |
| Land | 60 |

```chart
type: bar
title: Reading
labels: [Mon, Tue]
series:
  - title: Pages
    data: [12, 30]
```

```tabs
tab: First
In the first tab.

tab: Second
In the second tab.
```
"""

# The print dialog can't be driven, so the frame's print() is swapped for one that records what would print
SPY = """() => {
  const d = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')
  Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', { get() {
    const w = d.get.call(this)
    if (this.srcdoc && w && !w.__spied) {
      w.__spied = true
      w.print = () => { window.__printed = { html: this.srcdoc, title: document.title, images: [...w.document.images].map((i) => i.complete && i.naturalWidth > 0), sandbox: this.getAttribute('sandbox') } }
    }
    return w
  } })
}"""

PASTE = """([html, text]) => {
  const dt = new DataTransfer()
  dt.setData('text/html', html)
  dt.setData('text/plain', text)
  document.querySelector('.h-editor').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
}"""
GDOCS = '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:400">From docs with </span><span style="font-weight:700">one bold</span><span style="font-weight:400"> word</span></p><ul><li dir="ltr"><p dir="ltr" role="presentation"><span>Tent</span></p></li><ul><li dir="ltr"><p dir="ltr" role="presentation"><span>Poles</span></p></li></ul></ul></b>'
WORD = "<html><head><style>p.MsoNormal{margin:0}</style></head><body><!--StartFragment--><h2>Word heading<o:p></o:p></h2><p class=MsoListParagraphCxSpFirst style='mso-list:l0 level1 lfo1'><![if !supportLists]><span style='font-family:Symbol'><span style='mso-list:Ignore'>·<span style='font:7.0pt \"Times New Roman\"'>&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>Alpha<o:p></o:p></p><p class=MsoListParagraphCxSpLast style='mso-list:l0 level2 lfo1'><![if !supportLists]><span style='font-family:\"Courier New\"'><span style='mso-list:Ignore'>o<span style='font:7.0pt \"Times New Roman\"'>&nbsp;&nbsp; </span></span></span><![endif]>Beta<o:p></o:p></p><p class=MsoNormal><o:p>&nbsp;</o:p></p><!--EndFragment--></body></html>"
SHEET = '<google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #ccc;}--></style><table data-sheets-root="1"><colgroup><col width="100"/><col width="100"/></colgroup><tbody><tr><td style="font-weight:bold">Name</td><td style="font-weight:bold">Days</td></tr><tr><td colspan="2">Ada</td></tr></tbody></table></google-sheets-html-origin>'

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 820}, device_scale_factor=2 if SHOTS else 1, accept_downloads=True)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate(f"__hatch.state.vault.write('Projects/Export me.md', {json.dumps(NOTE)}).then(() => __hatch.open('Projects/Export me.md'))")
    p.wait_for_function("document.querySelector('.h-editor')?.innerText.includes('A note with')")

    # -- Word ------------------------------------------------------------------------
    p.get_by_role('button', name='Note actions').click()
    p.wait_for_selector('[role=menuitem]:has-text("Export as Word")')
    items = p.eval_on_selector_all('[role=menuitem]', 'els => els.map(e => e.innerText.trim())')
    check('the note menu offers both exports', 'Export as Word' in items and 'Export as PDF' in items, items)
    if SHOTS: p.screenshot(path=f'{SHOTS}/export-menu.png')
    with p.expect_download() as dl:
        p.get_by_role('menuitem', name='Export as Word').click()
    check('the Word file is named after the note', dl.value.suggested_filename == 'Export me.docx', dl.value.suggested_filename)
    data = open(dl.value.path(), 'rb').read()
    z = zipfile.ZipFile(io.BytesIO(data))
    xml = z.read('word/document.xml').decode()
    check('the document has the title, text and no frontmatter', 'Export me' in xml and 'A note with' in xml and 'draft' not in xml, xml[:300])
    check('the picture from the vault is inside the file', any(n.startswith('word/media/') for n in z.namelist()), z.namelist())
    check('the chart came out as a table', all(t in xml for t in ['Reading', 'Pages', 'Mon', '30']) and 'type: bar' not in xml)
    check('both tabs are there', 'In the first tab.' in xml and 'In the second tab.' in xml)
    check('a toast says it was saved', wait_true(p, "[...document.querySelectorAll('.h-toast')].some(t => t.innerText.includes('Saved Export me.docx'))"))
    if SHOTS: open(f'{SHOTS}/export-note.docx', 'wb').write(data)

    # -- PDF -------------------------------------------------------------------------
    p.evaluate(SPY)
    p.evaluate("__hatch.openPalette('>Export note as PDF')")
    p.wait_for_selector('[role=option]')
    p.keyboard.press('Enter')
    check('the print dialog is asked for', wait_true(p, "!!window.__printed"))
    printed = p.evaluate("window.__printed") or {}
    html = printed.get('html', '')
    check('pictures are loaded before printing', printed.get('images') == [True], printed.get('images'))
    check('the picture travels inside the page', 'src="data:image/png;base64,' in html)
    check('the page is the note, without the app around it', '<h1 class="print-title">Export me</h1>' in html and 'Callout body' in html and 'h-topbar' not in html)
    check('the frame runs no scripts', 'allow-scripts' not in (printed.get('sandbox') or 'x') and '<script' not in html, printed.get('sandbox'))
    check('the suggested file name is the note', printed.get('title') == 'Export me', printed.get('title'))
    check('print styles keep it light and unbroken', 'color-scheme: light' in html and 'break-inside: avoid' in html and '@page' in html)
    if html:
        q = b.new_page(viewport={'width': 800, 'height': 1000})
        q.set_content(html); q.wait_for_timeout(300)
        q.emulate_media(media='print')
        check('every tab shows on paper', q.evaluate("[...document.querySelectorAll('[role=tabpanel]')].every(e => getComputedStyle(e).display !== 'none' && e.offsetHeight > 0)"))
        check('the chart is drawn', q.evaluate("!!document.querySelector('.hb-chart svg') && document.querySelector('.hb-chart svg').getBoundingClientRect().height > 50"))
        check('the page is light even when the system is dark', q.evaluate("getComputedStyle(document.body).backgroundColor") == 'rgb(255, 255, 255)')
        if SHOTS:
            q.pdf(path=f'{SHOTS}/export-note.pdf', format='A4', print_background=True, prefer_css_page_size=True)
            q.emulate_media(media='screen'); q.screenshot(path=f'{SHOTS}/export-print.png', full_page=True)
        q.close()

    # -- Paste -----------------------------------------------------------------------
    md = lambda: p.evaluate("__hatch.editor.getMarkdown()")
    def fresh(name):
        p.evaluate(f"__hatch.state.vault.write({json.dumps(name)}, 'Start\\n').then(() => __hatch.open({json.dumps(name)}))")
        p.wait_for_function("document.querySelector('.h-editor')?.innerText.trim() === 'Start'")
        p.click('.h-editor p'); p.keyboard.press('End'); p.keyboard.press('Enter')
    fresh('Paste docs.md')
    p.evaluate(PASTE, [GDOCS, 'x'])
    got = md()
    check('a Google Doc keeps one bold word, not all of it', 'From docs with **one bold** word' in got, got)
    check('a Google Docs list nests', '- Tent\n  - Poles' in got, got)
    fresh('Paste word.md')
    p.evaluate(PASTE, [WORD, 'x'])
    got = md()
    check('a Word heading keeps its level', '## Word heading' in got, got)
    check('Word list paragraphs become a nested list', '- Alpha\n  - Beta' in got and '·' not in got, got)
    check('Word filler is gone', 'o:p' not in got and ' ' not in got and got.rstrip().endswith('Beta'), got)
    fresh('Paste sheet.md')
    p.evaluate(PASTE, [SHEET, 'Name\tDays\nAda'])
    got = md()
    check('spreadsheet cells become a table with a header row', '| Name' in got and '| Ada' in got and '---' in got and '**' not in got, got)
    check('the pasted table is a real table in the editor', p.evaluate("document.querySelectorAll('.h-editor table tr').length") == 2 and p.evaluate("document.querySelectorAll('.h-editor table tr:nth-child(2) td').length") == 2)
    if SHOTS: p.screenshot(path=f'{SHOTS}/paste-sheet.png')

    check('no page errors', not errors, errors)
    b.close()

print('\n%d failed' % len(failures) if failures else '\nall passed')
sys.exit(1 if failures else 0)
