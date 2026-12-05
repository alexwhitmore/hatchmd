"""Canvas boards: open, render, edit, connect, keyboard and save in JSON Canvas.

Usage: python3 scripts/e2e-canvas.py <url> [screenshot-dir]
"""
import json
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
BOARD = 'Projects/Cabin board.canvas'
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

def disk(p, path=BOARD):
    return json.loads(p.evaluate(f"__hatch.state.vault.read({json.dumps(path)})"))

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    for scheme in ['light', 'dark']:
        p = b.new_page(viewport={'width': 1360, 'height': 860}, device_scale_factor=2, color_scheme=scheme)
        errors = []
        p.on('pageerror', lambda e: errors.append(str(e)))
        p.goto(URL); p.wait_for_selector('.h-editor h1')
        if scheme == 'dark':
            p.evaluate(f"__hatch.open({json.dumps(BOARD)})"); p.wait_for_selector('.h-canvas-node')
            p.wait_for_selector('.h-canvas-img'); p.wait_for_timeout(500)
            if SHOTS: p.screenshot(path=f'{SHOTS}/30-canvas-dark.png')
            check('no page errors (dark)', not errors, errors)
            p.close(); continue
        p.evaluate("__hatch.toggleFolder('Projects', true)"); p.wait_for_timeout(200)
        check('canvas shows in the sidebar', p.locator('.h-tree-row', has_text='Cabin board').count() == 1)
        p.locator('.h-tree-row', has_text='Cabin board').click()
        p.wait_for_selector('.h-canvas-node')
        check('all nodes render', p.locator('.h-canvas-node').count() == 6, p.locator('.h-canvas-node').count())
        check('edges render', p.locator('.h-canvas-edge').count() == 3)
        check('markdown renders in cards', p.locator('.h-canvas-node.is-text h1', has_text='Plan').count() == 1)
        check('note node shows its note', 'Solar' in p.inner_text('.h-canvas-node[data-node="f1"]'))
        p.wait_for_selector('.h-canvas-img')
        check('image node shows the image', p.locator('.h-canvas-img').count() == 1)
        check('group label shows', p.locator('.h-canvas-group-label', has_text='Cabin build').count() == 1)
        check('edge label shows', p.locator('.h-canvas-edge-label', has_text='then').count() == 1)
        if SHOTS: p.wait_for_timeout(300); p.screenshot(path=f'{SHOTS}/29-canvas.png')

        # drag a card
        t2 = p.locator('.h-canvas-node[data-node="t2"]')
        bb = t2.bounding_box()
        before = disk(p)
        p.mouse.move(bb['x'] + 40, bb['y'] + 40); p.mouse.down(); p.mouse.move(bb['x'] + 140, bb['y'] + 100, steps=6); p.mouse.up()
        p.wait_for_timeout(800)
        after = disk(p)
        n0 = next(n for n in before['nodes'] if n['id'] == 't2'); n1 = next(n for n in after['nodes'] if n['id'] == 't2')
        check('dragging moves the card and saves', n1['x'] > n0['x'] and n1['y'] > n0['y'], (n0, n1))
        check('file stays JSON Canvas (tab indented, extra fields kept)', p.evaluate(f"__hatch.state.vault.read({json.dumps(BOARD)})").startswith('{\n\t"nodes"') and next(n for n in after['nodes'] if n['id'] == 'g1')['label'] == 'Cabin build')

        # double-click empty space makes a card and edits it
        stage = p.locator('.h-canvas-stage').bounding_box()
        p.mouse.dblclick(stage['x'] + 200, stage['y'] + stage['height'] - 150)
        p.wait_for_selector('.h-canvas-textarea')
        p.keyboard.type('Hello **canvas**')
        p.keyboard.press('Escape'); p.wait_for_timeout(700)
        nodes = disk(p)['nodes']
        check('double-click adds a card and typing saves it', any(n.get('text') == 'Hello **canvas**' for n in nodes), [n.get('text') for n in nodes])
        check('focus returns to the board after editing', p.evaluate("document.activeElement.classList.contains('h-canvas-stage')"))
        new_id = next(n['id'] for n in nodes if n.get('text') == 'Hello **canvas**')

        # connect it to a card by dragging from a handle
        node = p.locator(f'.h-canvas-node[data-node="{new_id}"]')
        node.hover(); p.wait_for_timeout(150)
        h = node.locator('.h-canvas-handle.is-top').bounding_box()
        tgt = p.locator('.h-canvas-node[data-node="t2"]').bounding_box()
        p.mouse.move(h['x'] + 6, h['y'] + 6); p.mouse.down(); p.mouse.move(tgt['x'] + 50, tgt['y'] + tgt['height'] - 10, steps=10); p.mouse.up()
        p.wait_for_timeout(700)
        edges = disk(p)['edges']
        check('dragging a handle onto a card connects them', any(e['fromNode'] == new_id and e['toNode'] == 't2' for e in edges), edges)

        # keyboard: tab to a node, move with arrows, delete
        node.focus(); p.wait_for_timeout(100)
        x0 = next(n for n in disk(p)['nodes'] if n['id'] == new_id)['x']
        p.keyboard.press('ArrowRight'); p.keyboard.press('ArrowRight'); p.wait_for_timeout(700)
        x1 = next(n for n in disk(p)['nodes'] if n['id'] == new_id)['x']
        check('arrow keys move the focused card', x1 == x0 + 20, (x0, x1))
        check('selection bar appears', p.locator('.h-canvas-selbar').is_visible())
        p.get_by_role('button', name='Color green').click(); p.wait_for_timeout(700)
        check('color picks a preset', next(n for n in disk(p)['nodes'] if n['id'] == new_id).get('color') == '4')
        node.focus(); p.keyboard.press('Delete'); p.wait_for_timeout(700)
        d = disk(p)
        check('Delete removes the card and its edges', not any(n['id'] == new_id for n in d['nodes']) and not any(e['fromNode'] == new_id for e in d['edges']))
        check('removal is announced', 'Removed' in p.inner_text('.h-canvas [role=status]'))

        # zoom
        z0 = p.inner_text('.h-canvas-zoom')
        p.get_by_role('button', name='Zoom in').click(); p.wait_for_timeout(100)
        check('zoom in changes the zoom', p.inner_text('.h-canvas-zoom') != z0)

        # add a note via the picker
        p.get_by_role('button', name='Note or image').click()
        p.keyboard.type('Welcome'); p.keyboard.press('Enter'); p.wait_for_timeout(700)
        check('picker adds a note node', any(n.get('file') == 'Welcome.md' for n in disk(p)['nodes']))

        # outside change reloads
        doc = disk(p); doc['nodes'].append({'id': 'ext', 'type': 'text', 'x': 0, 'y': -300, 'width': 200, 'height': 60, 'text': 'From outside'})
        p.evaluate(f"__hatch.state.vault.fs.writeText({json.dumps(BOARD)}, {json.dumps(json.dumps(doc, indent=chr(9)))})")
        p.wait_for_selector('.h-canvas-node[data-node="ext"]', timeout=5000)
        check('outside edits show up', True)

        # double-click note node opens it
        count = p.locator('.h-canvas-node').count()
        p.locator('.h-canvas-zoom').click(); p.wait_for_timeout(200)
        p.locator('.h-canvas-node[data-node="f1"] .h-canvas-file-title').dblclick()
        p.wait_for_selector('.h-editor', timeout=5000); p.wait_for_timeout(300)
        check('double-clicking a node adds no card', disk(p)['nodes'].__len__() == count, count)
        check('double-clicking a note node opens the note', p.evaluate("__hatch.state.activePath") == 'Projects/Solar sizing.md')

        # connect from the keyboard: the selection bar's Connections menu
        p.evaluate(f"__hatch.open({json.dumps(BOARD)})"); p.wait_for_selector('.h-canvas-node[data-node="t2"]')
        p.locator('.h-canvas-node[data-node="t2"]').focus()
        p.get_by_role('button', name='Connections').click()
        p.get_by_role('menuitem', name='Connect to Solar sizing').click(); p.wait_for_timeout(700)
        check('the Connections menu connects without a mouse', any(e['fromNode'] == 't2' and e['toNode'] == 'f1' for e in disk(p)['edges']))
        p.locator('.h-canvas-node[data-node="t2"]').focus()
        p.get_by_role('button', name='Connections').click()
        p.get_by_role('menuitem', name='Remove connection to Solar sizing').click(); p.wait_for_timeout(700)
        check('and removes one', not any(e['fromNode'] == 't2' and e['toNode'] == 'f1' for e in disk(p)['edges']))

        # undo and redo
        node_of = lambda d, i: next((n for n in d['nodes'] if n['id'] == i), None)
        undo_btn = p.get_by_role('button', name='Undo', exact=True); redo_btn = p.get_by_role('button', name='Redo', exact=True)
        p.evaluate(f"__hatch.open('Welcome.md')"); p.wait_for_selector('.h-editor h1')
        p.evaluate(f"__hatch.open({json.dumps(BOARD)})"); p.wait_for_selector('.h-canvas-node[data-node="t2"]'); p.wait_for_timeout(300)
        check('undo and redo start disabled, with their shortcuts', undo_btn.is_disabled() and redo_btn.is_disabled() and undo_btn.get_attribute('aria-keyshortcuts') == 'Control+Z' and redo_btn.get_attribute('aria-keyshortcuts') == 'Control+Shift+Z Control+Y')
        base = disk(p)
        bb = p.locator('.h-canvas-node[data-node="t2"]').bounding_box()
        p.mouse.move(bb['x'] + 40, bb['y'] + 40); p.mouse.down(); p.mouse.move(bb['x'] + 90, bb['y'] + 70, steps=8); p.mouse.move(bb['x'] + 160, bb['y'] + 120, steps=8); p.mouse.up()
        p.wait_for_timeout(700)
        moved = disk(p)
        check('a drag enables undo', undo_btn.is_enabled() and node_of(moved, 't2')['x'] != node_of(base, 't2')['x'])
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)
        check('Ctrl+Z undoes a whole drag in one step', disk(p) == base and undo_btn.is_disabled() and redo_btn.is_enabled(), node_of(disk(p), 't2'))
        check('undo is announced', 'Undone' in p.inner_text('.h-canvas [role=status]'), p.inner_text('.h-canvas [role=status]'))
        p.keyboard.press('Control+Shift+z'); p.wait_for_timeout(700)
        check('Ctrl+Shift+Z redoes it', disk(p) == moved and redo_btn.is_disabled())
        undo_btn.click(); p.wait_for_timeout(700)
        check('the Undo button works, and hands focus to the board when it runs out', disk(p) == base and p.evaluate("document.activeElement.classList.contains('h-canvas-stage')"))
        p.keyboard.press('Control+y'); p.wait_for_timeout(700)
        check('Ctrl+Y redoes too', disk(p) == moved)
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)

        # resize with the corner grip: one step
        t2 = p.locator('.h-canvas-node[data-node="t2"]'); t2.hover(); p.wait_for_timeout(200)
        grip = t2.locator('.h-canvas-resize')
        gs = grip.evaluate("e => { const c = getComputedStyle(e); return { op: c.opacity, radius: parseFloat(c.borderRadius), border: parseFloat(c.borderWidth), glyph: !!e.querySelector('svg path'), hit: getComputedStyle(e, '::after').inset } }")
        check('the resize grip shows on hover as a rounded handle with a grip glyph', gs['op'] == '1' and gs['radius'] >= 3 and gs['border'] >= 1 and gs['glyph'], gs)
        if SHOTS: p.screenshot(path=f'{SHOTS}/29b-canvas-grip.png')
        gb = grip.bounding_box()
        p.mouse.move(gb['x'] + gb['width'] / 2, gb['y'] + gb['height'] / 2); p.mouse.down(); p.mouse.move(gb['x'] + 60, gb['y'] + 40, steps=5); p.mouse.move(gb['x'] + 120, gb['y'] + 80, steps=5)
        check('the grip marks its card while resizing', 'is-resizing' in t2.get_attribute('class'))
        p.mouse.up(); p.wait_for_timeout(700)
        big = node_of(disk(p), 't2')
        check('dragging the grip resizes', big['width'] > node_of(base, 't2')['width'] and big['height'] > node_of(base, 't2')['height'], big)
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)
        check('one undo puts the size back', disk(p) == base, node_of(disk(p), 't2'))
        p.locator('.h-canvas-node[data-node="t2"]').focus(); p.keyboard.press('Alt+ArrowRight'); p.wait_for_timeout(700)
        check('Alt+Arrow still resizes from the keyboard', node_of(disk(p), 't2')['width'] == node_of(base, 't2')['width'] + 10)
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)

        # a stray double-click, then undo straight away
        p.mouse.dblclick(stage['x'] + 220, stage['y'] + stage['height'] - 140)
        p.wait_for_selector('.h-canvas-textarea')
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)
        check('undo right after a stray double-click removes the new card', disk(p) == base and p.locator('.h-canvas-textarea').count() == 0, len(disk(p)['nodes']))

        # typing: the field's own undo while editing, then one step for the edit
        p.mouse.dblclick(stage['x'] + 220, stage['y'] + stage['height'] - 140)
        p.wait_for_selector('.h-canvas-textarea')
        p.keyboard.type('one'); p.wait_for_timeout(1200); p.keyboard.type(' two'); p.wait_for_timeout(100)
        p.keyboard.press('Control+z'); p.wait_for_timeout(200)
        val = p.input_value('.h-canvas-textarea')
        check('while typing, undo belongs to the text field', p.locator('.h-canvas-textarea').count() == 1 and val != 'one two' and len(disk(p)['nodes']) == len(base['nodes']) + 1, val)
        p.locator('.h-canvas-textarea').fill('Undo me'); p.keyboard.press('Escape'); p.wait_for_timeout(700)
        typed = disk(p)
        tid = next(n['id'] for n in typed['nodes'] if n.get('text') == 'Undo me')
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)
        check('a finished card edit is one undo step', node_of(disk(p), tid) is not None and node_of(disk(p), tid)['text'] == '', node_of(disk(p), tid))
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)
        check('the next undo removes the card', disk(p) == base)
        p.keyboard.press('Control+Shift+z'); p.keyboard.press('Control+Shift+z'); p.wait_for_timeout(700)
        check('redo brings the card and its text back', disk(p) == typed)

        # color, connect, delete
        p.locator(f'.h-canvas-node[data-node="{tid}"]').focus()
        p.get_by_role('button', name='Color red').click(); p.wait_for_timeout(200)
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)
        check('undo works from the selection bar and takes a color back', disk(p) == typed)
        p.keyboard.press('Control+Shift+z'); p.wait_for_timeout(700)
        check('redo colors it again', node_of(disk(p), tid).get('color') == '1')
        p.locator(f'.h-canvas-node[data-node="{tid}"]').focus()
        p.get_by_role('button', name='Connections').click()
        p.get_by_role('menuitem', name='Connect to Solar sizing').click(); p.wait_for_timeout(700)
        full = disk(p)
        check('connected', any(e['fromNode'] == tid for e in full['edges']))
        p.locator(f'.h-canvas-node[data-node="{tid}"]').focus(); p.keyboard.press('Delete'); p.wait_for_timeout(700)
        check('card and edge deleted', node_of(disk(p), tid) is None and not any(e['fromNode'] == tid for e in disk(p)['edges']))
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)
        check('undo restores a deleted card with its connections', disk(p) == full)
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)
        check('undo removes a connection', not any(e['fromNode'] == tid for e in disk(p)['edges']) and node_of(disk(p), tid) is not None)
        p.keyboard.press('Control+Shift+z'); p.wait_for_timeout(300)

        # dragging a handle onto empty board makes a card and a connection: one step
        n_el = p.locator(f'.h-canvas-node[data-node="{tid}"]'); n_el.hover(); p.wait_for_timeout(150)
        hb = n_el.locator('.h-canvas-handle.is-bottom').bounding_box()
        p.mouse.move(hb['x'] + 6, hb['y'] + 6); p.mouse.down(); p.mouse.move(hb['x'] + 40, hb['y'] + 70, steps=8); p.mouse.up()
        p.wait_for_selector('.h-canvas-textarea'); p.keyboard.press('Escape'); p.wait_for_timeout(700)
        check('handle drag to empty space adds a connected card', len(disk(p)['nodes']) == len(full['nodes']) + 1 and len(disk(p)['edges']) == len(full['edges']) + 1)
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)
        check('and one undo removes both', disk(p) == full, (len(disk(p)['nodes']), len(disk(p)['edges'])))

        # a group
        p.get_by_role('button', name='Group').click(); p.wait_for_timeout(700)
        check('group added', sum(n['type'] == 'group' for n in disk(p)['nodes']) == 2)
        p.keyboard.press('Control+z'); p.wait_for_timeout(700)
        check('undo removes a new group', disk(p) == full)

        # a change from outside clears the steps instead of undoing over it
        check('there are steps to undo before the outside change', undo_btn.is_enabled())
        ext = json.loads(json.dumps(base)); ext['nodes'].append({'id': 'ext2', 'type': 'text', 'x': 0, 'y': -420, 'width': 200, 'height': 60, 'text': 'Synced in'})
        ext_text = json.dumps(ext, indent=chr(9))
        p.evaluate(f"__hatch.state.vault.fs.writeText({json.dumps(BOARD)}, {json.dumps(ext_text)})")
        p.wait_for_selector('.h-canvas-node[data-node="ext2"]', timeout=5000)
        p.locator('.h-canvas-stage').focus(); p.keyboard.press('Control+z'); p.keyboard.press('Control+Shift+z'); p.wait_for_timeout(700)
        check('an outside change resets undo and the file is left as it came', undo_btn.is_disabled() and redo_btn.is_disabled() and p.evaluate(f"__hatch.state.vault.read({json.dumps(BOARD)})") == ext_text)
        if SHOTS: p.screenshot(path=f'{SHOTS}/29c-canvas-undo.png')

        # renaming a note updates cards that show it
        p.evaluate("__hatch.renameNote('Projects/Solar sizing.md', 'Solar plan')"); p.wait_for_timeout(1500)
        check('renaming a note updates canvas cards', any(n.get('file') == 'Projects/Solar plan.md' for n in disk(p)['nodes']))

        # a file that isn't valid JSON is shown read-only and never saved over
        p.evaluate(f"__hatch.state.vault.fs.writeText({json.dumps(BOARD)}, '<<<<<<< conflict')")
        p.wait_for_selector('.h-canvas-broken', timeout=6000)
        p.keyboard.press('n'); p.wait_for_timeout(900)
        check('an unreadable canvas is left alone', p.evaluate(f"__hatch.state.vault.read({json.dumps(BOARD)})") == '<<<<<<< conflict')

        # new canvas command and rename keeps .canvas
        p.keyboard.press('Control+k'); p.keyboard.type('>new canvas'); p.keyboard.press('Enter')
        p.wait_for_selector('.h-canvas-empty')
        ap = p.evaluate("__hatch.state.activePath")
        check('New canvas makes an empty board', ap.endswith('.canvas'), ap)
        p.evaluate(f"__hatch.renameNote({json.dumps(ap)}, 'Ideas')"); p.wait_for_timeout(500)
        check('renaming keeps the .canvas extension', p.evaluate("__hatch.state.vault.has('Projects/Ideas.canvas')"))
        check('canvas files are not indexed as notes', not p.evaluate("__hatch.state.vault.allNotes().some(n => n.path.endsWith('.canvas'))"))
        if SHOTS: p.screenshot(path=f'{SHOTS}/31-canvas-empty.png')
        check('no page errors', not errors, errors)
        p.close()
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
