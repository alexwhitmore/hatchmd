"""Wiki (apps/wiki) shared with a team through the real server: two people
sign up, the owner puts the wiki on the server and invites the other, who
accepts and syncs; the owner makes a collection view-only for them, edits a
page, and they see it read-only with the owner's name in the page's history.

Needs the server on :8787 with HATCH_MAIL=log and HATCH_MAIL_OUTBOX=<OUTBOX>
(accepting an invite needs a confirmed address), as scripts/check.sh runs it.
Builds the wiki itself and serves it with /api passed to the server, as the
dev server's HATCH_DEV_SERVER does. The server allows the web build's origin
(HATCH_ORIGINS, localhost:4275), so requests go on under that origin.

Usage: python3 scripts/e2e-wiki-team.py [<url, ignored>] [<screenshot dir>]
"""
import functools, http.server, json, os, re, socket, subprocess, sys, tempfile, threading, time, urllib.error, urllib.request
from pathlib import Path
from playwright.sync_api import sync_playwright
from hatch_browser import launch

ROOT = Path(__file__).resolve().parent.parent
OUT = sys.argv[2] if len(sys.argv) > 2 else None
OUTBOX = os.environ.get('OUTBOX', '/tmp/claude-0/outbox.jsonl')
SERVER = os.environ.get('HATCH_SERVER', 'http://localhost:8787')
ORIGIN = os.environ.get('HATCH_ORIGIN', 'http://localhost:4275')

dist = Path(tempfile.mkdtemp(prefix='hatch-wiki-team-'))
subprocess.run(['npx', 'vite', 'build', '--outDir', str(dist), '--emptyOutDir', '--logLevel', 'error'], cwd=ROOT / 'apps/wiki', check=True, env={**os.environ, 'VITE_HATCH_SERVER': '/'})
with socket.socket() as sk:
    sk.bind(('127.0.0.1', 0)); port = sk.getsockname()[1]

class Handler(http.server.SimpleHTTPRequestHandler):
    """The wiki's files (any other address gets its page), and /api passed to the server"""
    def log_message(self, *a): pass
    def send_head(self):
        if not Path(self.translate_path(self.path)).exists(): self.path = '/index.html'
        return super().send_head()
    def proxy(self):
        n = int(self.headers.get('content-length') or 0)
        body = self.rfile.read(n) if n else None
        headers = {k: v for k, v in self.headers.items() if k.lower() not in ('host', 'origin', 'referer', 'content-length', 'connection')}
        headers['Origin'] = ORIGIN
        req = urllib.request.Request(SERVER + self.path, data=body, headers=headers, method=self.command)
        try: res = urllib.request.urlopen(req)
        except urllib.error.HTTPError as e: res = e
        data = res.read()
        self.send_response(res.status)
        for k, v in res.headers.items():
            if k.lower() not in ('transfer-encoding', 'connection', 'content-length', 'access-control-allow-origin'): self.send_header(k, v)
        self.send_header('content-length', str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def tunnel(self):
        """A WebSocket (live editing): the upgrade goes to the server under the allowed origin, then bytes pass both ways"""
        host, _, sport = SERVER.split('//')[1].partition(':')
        up = socket.create_connection((host, int(sport or 80)))
        lines = [f'{self.command} {self.path} HTTP/1.1', f'Host: {host}:{sport}', f'Origin: {ORIGIN}']
        lines += [f'{k}: {v}' for k, v in self.headers.items() if k.lower() not in ('host', 'origin')]
        up.sendall(('\r\n'.join(lines) + '\r\n\r\n').encode())
        down = self.connection
        def pipe(a, b):
            try:
                while (chunk := a.recv(65536)): b.sendall(chunk)
            except OSError: pass
            for x in (a, b):
                try: x.shutdown(socket.SHUT_RDWR)
                except OSError: pass
        t = threading.Thread(target=pipe, args=(up, down), daemon=True); t.start()
        pipe(down, up); t.join()
        self.close_connection = True
    def do_GET(self):
        if self.headers.get('upgrade', '').lower() == 'websocket': return self.tunnel()
        return self.proxy() if self.path.startswith('/api/') else super().do_GET()
    def do_POST(self): self.proxy()
    def do_PUT(self): self.proxy()
    def do_PATCH(self): self.proxy()
    def do_DELETE(self): self.proxy()

srv = http.server.ThreadingHTTPServer(('127.0.0.1', port), functools.partial(Handler, directory=str(dist)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
U = f'http://127.0.0.1:{port}/'
stamp=int(time.time())
A=f'alex{stamp}@example.com'; S=f'sam{stamp}@example.com'
res=[]
def check(n, ok, d=''): res.append(('PASS ' if ok else 'FAIL ')+n+('' if ok else f' [{str(d)[:200]}]'))
def wait(p, fn, t=15):
    end=time.time()+t
    while time.time()<end:
        try:
            if fn(): return True
        except Exception: pass
        p.wait_for_timeout(250)
    return False
def shot(p, name):
    if OUT: p.screenshot(path=f'{OUT}/wiki-team-{name}')
def confirm_link(addr):
    end=time.time()+8
    while time.time()<end:
        mails=[json.loads(l) for l in open(OUTBOX)] if os.path.exists(OUTBOX) else []
        hits=[m for m in mails if m['to']==addr and 'onfirm' in m['subject']]
        if hits: return re.search(r'https?://\S+', hits[-1]['text']).group(0)
        time.sleep(0.3)
with sync_playwright() as pw:
    b=launch(pw)
    errs=[]
    def page():
        c=b.new_context(viewport={'width':1280,'height':820}); p=c.new_page(); p.on('pageerror', lambda e: errs.append(str(e))); p.on('console', lambda m: m.type=='error' and 'Failed to load resource' not in m.text and errs.append(m.text)); return p
    a=page(); s=page()
    for p,name,email in [(a,'Alex',A),(s,'Sam',S)]:
        p.goto(U); p.wait_for_timeout(1200)
        d=p.get_by_role('dialog', name='Who are you?')
        check(f'{name}: who-are-you offers sign in', d.get_by_role('button', name='Sign in instead').count()==1)
        d.get_by_role('button', name='Sign in instead').click(); p.wait_for_selector('text=Team and sync')
        p.get_by_role('button', name='Create an account').click()
        p.get_by_label('Name').fill(name); p.get_by_label('Email').fill(email); p.get_by_label('Password').fill('correct horse battery')
        if name=='Alex': shot(p, '1-sign-up.png')
        p.get_by_role('button', name='Create account').click()
        check(f'{name}: signed in', wait(p, lambda: p.get_by_text(f'Signed in as {name}').count()>0), p.inner_text('main')[:300])
    # Alex puts the wiki on the server
    a.get_by_role('button', name=re.compile('^Put .* on the server')).click()
    check('Alex: wiki synced', wait(a, lambda: 'Synced' in a.inner_text('.w-sync-line'), 20), a.inner_text('main')[:300])
    a.get_by_label('Invite by email').fill(S); a.get_by_role('button', name='Invite', exact=True).click()
    check('Alex: invite sent', wait(a, lambda: a.get_by_text(f'Invited {S}').count()>0), a.inner_text('main')[:400])
    shot(a, '2-shared.png')
    # Alex changes a page before Sam opens the wiki: Sam must get Alex's text, not the starter copy over it
    a.goto(U+'doc/handbook/how-we-work'); a.wait_for_selector('.t-editor .ProseMirror')
    a.locator('.t-editor .ProseMirror').click(); a.keyboard.press('Control+End'); a.keyboard.press('Enter'); a.keyboard.type('Standup is at 10.')
    a.wait_for_timeout(2500)
    a.goto(U+'team'); a.get_by_role('button', name='Sync now').click(); a.wait_for_timeout(2500)
    # Sam confirms the address and accepts
    link=confirm_link(S); check('Sam: confirmation mail', bool(link))
    if link:
        r=s.context.new_page(); r.goto(link); r.wait_for_timeout(800); r.close()
    s.reload(); s.wait_for_timeout(1500)
    check('Sam: invite shows', wait(s, lambda: s.get_by_role('button', name='Accept').count()>0, 10), s.inner_text('main')[:400])
    shot(s, '3-invite.png')
    s.get_by_role('button', name='Accept').click()
    check('Sam: shared wiki listed', wait(s, lambda: s.get_by_role('button', name='Open').count()>0, 10), s.inner_text('main')[:400])
    s.get_by_role('button', name='Open').first.click()
    check('Sam: synced with Alex', wait(s, lambda: s.locator('.w-sync-line').count()>0 and 'Synced' in s.inner_text('.w-sync-line'), 20), s.inner_text('main')[:400])
    # Opened as a wiki of its own: Sam's earlier one is kept, and opening the shared one again goes straight back
    check("Sam: own wiki kept", s.get_by_text("This browser's own wiki").count()==1, s.inner_text('main')[:400])
    s.get_by_role('button', name='Go back to it').click()
    check('Sam: back on own wiki, not shared', wait(s, lambda: s.get_by_role('button', name=re.compile('^Put .* on the server')).count()==1, 10), s.inner_text('main')[:400])
    wait(s, lambda: s.get_by_role('button', name='Open').count()>0, 10); s.get_by_role('button', name='Open').first.click()
    check('Sam: shared wiki opens again as it was', wait(s, lambda: s.locator('.w-sync-line').count()>0 and 'Synced' in s.inner_text('.w-sync-line'), 20), s.inner_text('main')[:400])
    check('Sam: sees both people', wait(s, lambda: 'Alex' in s.inner_text('.w-people') and 'Sam' in s.inner_text('.w-people')), s.inner_text('main')[:400])
    s.goto(U+'doc/handbook/how-we-work'); s.wait_for_selector('.t-editor .ProseMirror'); s.wait_for_timeout(800)
    check("Sam: gets Alex's earlier change on opening", 'Standup is at 10.' in s.inner_text('.t-editor'), s.inner_text('.t-editor')[-200:])
    s.goto(U+'search?q=conflict'); s.wait_for_timeout(800)
    check('Sam: no conflict copies from opening', 'conflict' not in s.inner_text('.t-sidebar').lower(), s.inner_text('.t-sidebar')[:300])
    # Opening writes nothing of Sam's over the team's Wiki.md (its name, collections and guide)
    a.get_by_role('button', name='Sync now').click(); a.wait_for_timeout(1500); a.reload(); a.wait_for_selector('.h-vault-name')
    check("Alex: the wiki's name and collections survive Sam opening it", 'Northwind wiki' in a.inner_text('.h-vault-name') and 'Engineering' in a.inner_text('.t-sidebar') and 'Northwind wiki' in s.inner_text('.h-vault-name'), a.inner_text('.t-sidebar')[:300])
    s.goto(U+'team'); s.wait_for_selector('.w-sync-line')
    shot(s, '4-sam-synced.png')
    # Both on the same page: they edit it together, with each other's cursor and initials, before any sync runs
    page='doc/handbook/time-off'
    for p in (a, s): p.goto(U+page); p.wait_for_selector('.t-editor .ProseMirror')
    check('live: Sam sees Alex on the page', wait(s, lambda: s.locator('.w-live .h-live-peer').count()==1, 15), s.inner_html('.t-head-actions')[:300])
    check('live: Alex sees Sam on the page', wait(a, lambda: a.locator('.w-live .h-live-peer').count()==1, 10))
    a.locator('.t-editor .ProseMirror').click(); a.keyboard.press('Control+End'); a.keyboard.press('Enter'); a.keyboard.type('Typed together live.')
    check("live: Sam sees Alex's typing as it happens", wait(s, lambda: 'Typed together live.' in s.inner_text('.t-editor'), 5), s.inner_text('.t-editor')[-200:])
    check("live: Sam sees Alex's cursor", wait(s, lambda: s.locator('.h-remote-caret').count()>=1, 5))
    s.locator('.t-editor .ProseMirror').click(); s.keyboard.press('Control+End'); s.keyboard.type(' Sam adds this.')
    check("live: Alex sees Sam's typing", wait(a, lambda: 'Sam adds this.' in a.inner_text('.t-editor'), 5), a.inner_text('.t-editor')[-200:])
    shot(s, '4b-live.png')
    # Saved once, with both people's words, and no copies
    a.wait_for_timeout(3000)
    for p in (a, s): p.goto(U+'team'); p.get_by_role('button', name='Sync now').click(); p.wait_for_timeout(1500)
    a.goto(U+page); a.wait_for_selector('.t-editor .ProseMirror'); a.wait_for_timeout(800)
    check('live: the saved page holds both edits once', a.inner_text('.t-editor').count('Typed together live.')==1 and a.inner_text('.t-editor').count('Sam adds this.')==1, a.inner_text('.t-editor')[-300:])
    check('live: no copies from editing together', 'my changes' not in a.inner_text('.t-sidebar').lower() and 'conflict' not in a.inner_text('.t-sidebar').lower(), a.inner_text('.t-sidebar')[:300])
    # Notifications: Alex follows Handbook; Sam mentions Alex in a comment and changes a page in it
    a.goto(U+'c/handbook'); a.get_by_role('button', name='Collection actions').click(); a.get_by_role('menuitemcheckbox', name='Follow').or_(a.get_by_role('menuitem', name='Follow')).first.click()
    a.wait_for_timeout(500)
    s.goto(U+'doc/handbook/welcome'); s.wait_for_selector('.t-editor .ProseMirror')
    s.get_by_role('button', name=re.compile('^Comments')).click()
    box=s.get_by_role('textbox', name='Comment on this page'); box.fill('@Alex can you check the intro?'); box.press('Control+Enter')
    s.wait_for_timeout(500)
    s.locator('.t-editor .ProseMirror').click(); s.keyboard.press('Control+End'); s.keyboard.press('Enter'); s.keyboard.type('Sam was here.')
    s.wait_for_timeout(2500)
    s.goto(U+'team'); s.get_by_role('button', name='Sync now').click(); s.wait_for_timeout(2000)
    a.goto(U+'team'); a.get_by_role('button', name='Sync now').click(); a.wait_for_timeout(2000)
    a.goto(U+'inbox'); a.wait_for_selector('text=Inbox')
    check('inbox: Alex sees the mention', wait(a, lambda: 'Sam mentioned you on Welcome' in a.inner_text('main'), 10), a.inner_text('main')[:500])
    check("inbox: Alex sees Sam's change to a page he follows", wait(a, lambda: 'Sam changed Welcome' in a.inner_text('main'), 10), a.inner_text('main')[:500])
    check('inbox: the sidebar counts what is new', wait(a, lambda: a.get_by_role('link', name=re.compile('^Inbox ?[0-9]')).count()==1, 5), a.inner_text('.t-sidebar')[:200])
    shot(a, '4c-inbox.png')
    a.get_by_role('button', name='Mark all read').click()
    check('inbox: mark all read clears the count', wait(a, lambda: a.get_by_role('link', name='Inbox', exact=True).count()==1, 5), a.inner_text('.t-sidebar')[:200])
    a.get_by_text('Sam mentioned you on Welcome').click()
    check('inbox: an item opens its comment', wait(a, lambda: '@Alex can you check' in a.inner_text('main'), 8), a.inner_text('main')[:300])
    # A public link: Alex puts a page on the web, the server hosts the wiki's site, and it follows his edits
    a.context.grant_permissions(['clipboard-read', 'clipboard-write'], origin=U.rstrip('/'))
    a.goto(U+'doc/handbook/welcome'); a.wait_for_selector('.t-editor .ProseMirror')
    a.get_by_role('button', name='Share').click()
    a.get_by_role('menuitemcheckbox', name='Public on the web').click()
    def public_link(p):
        p.get_by_role('button', name=re.compile('^(Share|Public)$')).click()
        found=p.get_by_role('menuitem', name='Copy public link').count()==1
        p.keyboard.press('Escape'); return found
    check('share: the page gets a public link', wait(a, lambda: public_link(a), 15), a.inner_text('.t-head-actions'))
    a.get_by_role('button', name='Public', exact=True).click(); a.get_by_role('menuitem', name='Copy public link').click()
    check('share: the button says the link was copied', wait(a, lambda: 'Public link copied' in a.inner_text('.t-head-actions'), 5), a.inner_text('.t-head-actions'))
    url=a.evaluate('navigator.clipboard.readText()')
    def fetch_site(u):
        from urllib.parse import urlsplit
        parts=urlsplit(u); port=parts.port or 80
        req=urllib.request.Request(f'http://127.0.0.1:{port}{parts.path}', headers={'Host': parts.netloc})
        try:
            with urllib.request.urlopen(req, timeout=5) as r: return r.read().decode('utf-8', 'replace')
        except Exception as e: return f'error {e}'
    html=fetch_site(url)
    check('share: the public link opens the page on the server', 'Welcome' in html and 'Sam was here.' in html, f'{url} {html[:300]}')
    home=fetch_site(re.sub(r'(https?://[^/]+(/s/[^/]+)?/).*', r'\1', url))
    check('share: only public pages are on the site', 'Release process' not in home and 'Welcome' in home, home[:300])
    a.locator('.t-editor .ProseMirror').click(); a.keyboard.press('Control+End'); a.keyboard.press('Enter'); a.keyboard.type('Read this on the web.')
    check('share: the site follows edits to a public page', wait(a, lambda: 'Read this on the web.' in fetch_site(url), 20), fetch_site(url)[-300:])
    shot(a, '4d-public-link.png')
    a.goto(U+'team'); a.get_by_role('button', name='Sync now').click(); a.wait_for_timeout(1500)
    s.goto(U+'team'); s.get_by_role('button', name='Sync now').click(); s.wait_for_timeout(1500)
    s.goto(U+'doc/handbook/welcome'); s.wait_for_selector('.t-editor .ProseMirror')
    check('share: Sam gets the same public link', wait(s, lambda: public_link(s), 10), s.inner_text('.t-head-actions'))
    s.goto(U+'team'); s.wait_for_selector('.w-sync-line')
    # Alex makes Engineering view-only for Sam
    a.reload(); a.wait_for_timeout(1200)
    a.goto(U+'c/engineering'); a.wait_for_timeout(1000)
    a.get_by_role('button', name='Collection actions').click(); a.get_by_role('menuitem', name='Access').click()
    dlg=a.get_by_role('dialog', name=re.compile('Access to'))
    check('Alex: access dialog lists Sam', wait(a, lambda: 'Sam' in dlg.inner_text()), dlg.inner_text()[:300] if dlg.count() else 'none')
    dlg.get_by_role('combobox', name='Access for Sam').click(); a.get_by_role('option', name='Can view').click()
    a.wait_for_timeout(800)
    shot(a, '5-access.png')
    dlg.get_by_role('button', name='Done').click()
    # Alex edits a page and syncs
    a.goto(U+'doc/engineering/release-process'); a.wait_for_selector('.t-editor .ProseMirror')
    ed=a.locator('.t-editor .ProseMirror'); ed.click(); a.keyboard.press('Control+End'); a.keyboard.press('Enter'); a.keyboard.type('Ship on Tuesdays from now on.')
    a.wait_for_timeout(2500)
    a.goto(U+'team'); a.get_by_role('button', name='Sync now').click(); a.wait_for_timeout(2500)
    # Sam syncs, sees view only and Alex's edit
    s.get_by_role('button', name='Sync now').click(); s.wait_for_timeout(3000)
    s.goto(U+'doc/engineering/release-process'); s.wait_for_selector('.t-editor .ProseMirror'); s.wait_for_timeout(1500)
    check('Sam: page is view only', s.locator('.w-badge', has_text='View only').count()==1, s.inner_text('.w-byline'))
    check('Sam: editor not editable', s.locator('.t-editor .ProseMirror').get_attribute('contenteditable')=='false')
    check('Sam: sees Alex\'s edit', 'Ship on Tuesdays' in s.inner_text('.t-editor'), s.inner_text('.t-editor')[-200:])
    shot(s, '6-view-only.png')
    s.get_by_role('button', name='Page actions').click(); s.get_by_role('menuitem', name='History').click()
    check('Sam: server history names Alex', wait(s, lambda: 'Alex' in s.inner_text('.w-history-server'), 10), s.inner_text('.w-history')[:300])
    shot(s, '7-history.png')
    # Another collection stays editable for Sam
    s.goto(U+'c/product')
    check('Sam: other collection editable', wait(s, lambda: s.get_by_role('button', name='New page', exact=True).count()>=1 and s.locator('.w-badge', has_text='View only').count()==0, 8), s.inner_text('main')[:300])
    # A change to access reaches a wiki that's already open, without a reload
    a.goto(U+'c/product'); a.wait_for_timeout(800)
    a.get_by_role('button', name='Collection actions').click(); a.get_by_role('menuitem', name='Access').click()
    dlg=a.get_by_role('dialog', name=re.compile('Access to'))
    wait(a, lambda: 'Sam' in dlg.inner_text())
    dlg.get_by_role('combobox', name='Access for Sam').click(); a.get_by_role('option', name='Can view').click(); a.wait_for_timeout(800)
    dlg.get_by_role('button', name='Done').click()
    s.evaluate("history.pushState(null, '', '/team'); dispatchEvent(new Event('wiki:route'))")
    s.get_by_role('button', name='Sync now').click(); s.wait_for_timeout(2000)
    s.locator('.t-sidebar a.h-tree-row', has_text='Product').click()
    check('Sam: access change shows without a reload', wait(s, lambda: s.locator('.w-badge', has_text='View only').count()==1 and s.get_by_role('button', name='New page', exact=True).count()==0, 8), s.inner_text('main')[:200])
    check('Sam: no add button on a read-only collection in the sidebar', s.get_by_role('button', name='New page in Product').count()==0)
    # A viewer of the whole wiki: nothing offers a change, comments are read only
    a.goto(U+'team'); a.wait_for_selector('.w-people')
    a.get_by_role('combobox', name='Role for Sam').click(); a.get_by_role('option', name='Can view').click(); a.wait_for_timeout(1000)
    s.evaluate("history.pushState(null, '', '/team'); dispatchEvent(new Event('wiki:route'))")
    s.get_by_role('button', name='Sync now').click(); s.wait_for_timeout(2500)
    s.evaluate("history.pushState(null, '', '/'); dispatchEvent(new Event('wiki:route'))")
    check('viewer: no New page on Home', wait(s, lambda: s.get_by_role('button', name='New page', exact=True).count()==0, 8))
    check('viewer: no New menu in the sidebar', s.get_by_role('button', name='New', exact=True).count()==0)
    s.locator('.t-sidebar a.h-tree-row', has_text='Handbook').click(); s.wait_for_timeout(600)
    s.locator('main a.t-row').first.click(); s.wait_for_selector('.t-editor .ProseMirror'); s.wait_for_timeout(500)
    s.get_by_role('button', name=re.compile('^Comments')).click()
    check('viewer: comments are read only', wait(s, lambda: s.get_by_text('You can read comments here').count()==1 and s.get_by_label('Comment on this page').count()==0, 5))
    check('viewer: page is view only', s.locator('.w-badge', has_text='View only').count()==1)
    shot(s, '9-viewer.png')
    # Phone and dark: Team and sync fits a phone, nothing wider than the screen
    ph=b.new_context(viewport={'width':390,'height':844}, color_scheme='dark', storage_state=a.context.storage_state()).new_page()
    ph.on('pageerror', lambda e: errs.append(str(e)))
    ph.goto(U+'team'); ph.wait_for_timeout(2000)
    check('phone: Team and sync fits', ph.evaluate('document.documentElement.scrollWidth <= innerWidth'), ph.evaluate('document.documentElement.scrollWidth'))
    shot(ph, '8-phone-dark.png')
    # Signed out, a wiki this device synced stays read-only until sign-in or stop syncing
    s.evaluate("history.pushState(null, '', '/team'); dispatchEvent(new Event('wiki:route'))")
    s.get_by_role('button', name='Sign out').click()
    check('signed out: offers to stop syncing here', wait(s, lambda: s.get_by_text('This wiki is shared').count()==1, 8), s.inner_text('main')[:200])
    s.locator('.t-sidebar a.h-tree-row', has_text='Product').click()
    check('signed out: shared wiki is read only', wait(s, lambda: s.locator('.w-badge', has_text='View only').count()==1, 5), s.inner_text('main')[:200])
    # Another account on the same browser can't put this device's copy anywhere while the link is kept
    s.evaluate("history.pushState(null, '', '/team'); dispatchEvent(new Event('wiki:route'))")
    s.get_by_role('button', name='Create an account').click()
    s.get_by_label('Name').fill('Jo'); s.get_by_label('Email').fill(S.replace('sam', 'jo')); s.get_by_label('Password').fill('correct horse battery')
    s.get_by_role('button', name='Create account').click()
    check('other account: told it syncs with another account', wait(s, lambda: s.get_by_text('It syncs with another account').count()==1, 8), s.inner_text('main')[:300])
    check('other account: no Put or Open', s.get_by_role('button', name=re.compile('^Put .* on the server')).count()==0 and s.get_by_role('button', name='Open').count()==0)
    s.get_by_role('button', name='Stop syncing on this device').click()
    s.get_by_role('alertdialog').get_by_role('button', name='Stop syncing').click()
    check('stopped: Put is offered', wait(s, lambda: s.get_by_role('button', name=re.compile('^Put .* on the server')).count()==1, 8), s.inner_text('main')[:300])
    check('stopped: what sync agreed is forgotten', s.evaluate("Object.keys(localStorage).filter(k => k.startsWith('wiki:sync:cloudstate:') || k.startsWith('wiki:linked:')).length")==0, s.evaluate("Object.keys(localStorage)"))
    check('no page errors', not errs, errs[:3])
print('\n'.join(res))
failed = [r for r in res if r.startswith('FAIL')]
print(f'{len(failed)} failed' if failed else 'all passed')
sys.exit(1 if failed else 0)
