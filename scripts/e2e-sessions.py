"""Agent sessions (desktop): the board, search, one session, corrections and setup, against a stand-in for the desktop shell.

Usage: python3 scripts/e2e-sessions.py <url> [screenshot dir]
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
SHOTS = sys.argv[2] if len(sys.argv) > 2 else None
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

# The desktop shell's sessions bridge, faked in the page. Calls are kept in window.__calls
FAKE = r"""
(() => {
  const now = Date.now()
  const min = 60_000
  const home = '/Users/sam'
  const summary = (id, tool, title, cwd, updated, extra = {}) => ({ id, tool, title, cwd, branch: 'main', started: updated - 30 * min, updated, prompts: 3, files: [], tail: 'agent', unparsed: 0, ...extra })
  const sessions = [
    summary('claude:a1', 'claude', 'Fix the export button on Safari', home + '/dev/shop', now - 2 * min, { files: [{ path: home + '/dev/shop/src/export.ts', added: 12, removed: 3 }] }),
    summary('codex:b2', 'codex', 'Add a dark mode toggle', home + '/dev/shop', now - 1 * min, { files: [{ path: home + '/dev/shop/src/export.ts', added: 2, removed: 1 }] }),
    summary('grok:c3', 'grok', 'Write the release notes', home + '/dev/notes', now - 40 * min),
    summary('claude:d4', 'claude', 'Budget spreadsheet formulas', home + '/dev/money', now - 3 * 3600_000, { account: home + '/.claude-work' }),
  ]
  const turns = [
    { kind: 'user', at: now - 30 * min, text: 'The export button does nothing on Safari' },
    { kind: 'step', at: now - 29 * min, id: 's1', tool: 'Bash', title: 'Ran npm test', status: 'ok', command: 'npm test' },
    { kind: 'step', at: now - 29 * min, id: 's2', tool: 'Read', title: 'Read src/export.ts', status: 'ok', file: 'src/export.ts' },
    { kind: 'step', at: now - 28 * min, id: 's3', tool: 'Edit', title: 'Edited src/export.ts', status: 'error', file: 'src/export.ts' },
    { kind: 'agent', at: now - 27 * min, text: 'Safari blocks **downloads** made outside a click. I moved the call into the handler.' },
    { kind: 'interrupt', at: now - 26 * min },
  ]
  const calls = (window.__calls = [])
  const listeners = new Set()
  const state = { folders: {}, newFolders: [{ folder: home + '/dev/shop', sessions: 2 }, { folder: home + '/dev/notes', sessions: 1 }], hooks: { claude: 'off', codex: 'off', grok: 'none' }, keepDays: 365, every: 7, lookedAt: now - 2 * 86400_000, check: false, followUps: [{ id: 'f1', rule: 'Never push to main', at: now - 5 * 86400_000, said: 0, sessions: 12 }, { id: 'f2', rule: 'Write tests first', at: now - 3 * 86400_000, said: 2, sessions: 7, last: now }] }
  const changed = () => setTimeout(() => listeners.forEach((f) => f()), 0)
  const log = (name, ...args) => calls.push([name, ...args])
  __hatch.platform.sessions = {
    status: async () => ({ count: sessions.length, scanning: false, encrypted: true, locked: false, keepDays: state.keepDays, correctionsEvery: state.every, checkWithClaude: state.check, claudeFound: true, accounts: [{ dir: '~/.claude', name: '', added: false }, { dir: '~/.claude-work', name: 'work', added: false }], folders: state.folders, newFolders: state.newFolders, hooks: state.hooks, home }),
    list: async (o = {}) => {
      log('list', o)
      const q = (o.query ?? '').toLowerCase()
      return sessions.filter((s) => (!o.tool || s.tool === o.tool) && (!q || s.title.toLowerCase().includes(q))).slice(0, o.limit ?? 100)
    },
    get: async (id) => {
      const s = sessions.find((x) => x.id === id)
      if (!s) return null
      return { session: { ...s, nativeId: id.split(':')[1], turns, commands: 1, redacted: 2, ...(id === 'claude:a1' ? { limit: now - 25 * min } : {}), usage: { input: 1000, output: 200, cached: 0, costUsd: 0.42 } }, children: [], root: home + '/dev/shop', resume: `cd ${home}/dev/shop && claude --resume a1`, handoff: '# Picking up\n\nFix the export button.', ...(id === 'claude:a1' ? { story: '# Review notes: fix/export' } : {}) }
    },
    board: async () => ({
      cards: [
        { session: sessions[0], column: 'needs', reason: 'Waiting on a permission', waiting: 2 * min },
        { session: sessions[1], column: 'working', reason: 'Working' },
        { session: sessions[2], column: 'review', reason: 'Changed 1 file' },
        { session: sessions[3], column: 'done', reason: 'Finished' },
      ],
      collisions: [{ a: 'claude:a1', b: 'codex:b2', kind: 'files', files: ['src/export.ts'] }],
      hooks: state.hooks,
    }),
    corrections: async (again) => {
      log('corrections', !!again)
      if (again) state.lookedAt = Date.now()
      return { at: state.lookedAt, list: [
      { id: 'k1', rule: 'Use pnpm, not npm', count: 4, sessions: 3, tools: ['claude', 'codex'], repo: home + '/dev/shop/.git', evidence: [{ session: 'claude:a1', tool: 'claude', at: now - 3600_000, text: 'no, use pnpm not npm' }, { session: 'codex:b2', tool: 'codex', at: now - 7200_000, text: 'I said pnpm' }], last: now },
      { id: 'k2', existing: { file: home + '/.claude/CLAUDE.md', line: 'Keep commits small and focused' }, rule: 'Keep commits small', count: 3, sessions: 2, tools: ['grok'], evidence: [{ session: 'grok:c3', tool: 'grok', at: now, text: 'smaller commits please' }], last: now, check: { keep: true, rule: 'Keep each commit to one change.', why: 'Said in two sessions' } },
      { id: 'k3', rule: 'Fix the other button', count: 3, sessions: 2, tools: ['claude'], evidence: [{ session: 'claude:a1', tool: 'claude', at: now, text: 'no, the other button' }], last: now, check: { keep: false, why: 'About one task' } },
    ], followUps: state.followUps, ...(state.check ? { checking: true } : {}), usage: { from: state.lookedAt - 7 * 86400_000, to: state.lookedAt, rows: [
      { tool: 'claude', sessions: 12, prompts: 80, input: 2400000, output: 310000, cached: 2000000, waitingMs: 95 * 60000, committed: 7, claims: 10, unproven: 3, disputed: 2, calls: 400, peak: 210000, instructions: 3000 },
      { tool: 'claude', account: home + '/.claude-work', sessions: 4, prompts: 20, input: 500000, output: 40000, cached: 0, waitingMs: 10 * 60000, committed: 1, claims: 2, unproven: 0, disputed: 0, calls: 60, peak: 90000, instructions: 0 },
      { tool: 'codex', sessions: 3, prompts: 9, input: 90000, output: 8000, cached: 0, costUsd: 1.25, waitingMs: 0, committed: 2, claims: 0, unproven: 0, disputed: 0, calls: 0, peak: 0, instructions: 0 },
    ], before: { sessions: 15, prompts: 118, waitingMs: 60 * 60000 }, redone: [{ path: home + '/dev/shop/src/export.ts', sessions: 3, tools: ['claude', 'codex'] }], context: [{ kind: 'reads', tokens: 420000, big: 6 }, { kind: 'images', tokens: 45000, big: 30 }], long: [{ id: 'claude:a1', title: 'Fix the export button on Safari', tool: 'claude', peak: 210000 }], blind: [{ tool: 'grok', sessions: 4, version: '0.9.1' }], models: [{ model: 'claude-haiku-4-5', tools: ['claude'], claims: 9, unproven: 6, disputed: 2 }, { model: 'gpt-5-codex', tools: ['codex'], claims: 4, unproven: 1, disputed: 0 }] }, results: [{ id: 'claude:a1', title: 'Fix the export button on Safari', tool: 'claude', at: now, status: 'partial', why: 'The release needs a signing key.', open: ['Sign the release', 'Safari test'], files: 2, prs: [] }, { id: 'codex:c1', title: 'Budget table', tool: 'codex', at: now, status: 'done', why: '', open: [], files: 1, prs: [] }], quiet: [{ files: [home + '/.claude/CLAUDE.md', home + '/.codex/AGENTS.md'], line: 'When deploying to Fly, always pass --remote-only.', tokens: 13 }], knownErrors: [{ id: 'e1', repo: home + '/dev/shop', command: 'pnpm typecheck', error: "error TS2307: Cannot find module '@hatch/import'", fix: 'pnpm install', count: 3, sessions: 2, fixed: 2, last: now, rule: "When `pnpm typecheck` fails with “error TS2307: Cannot find module '@hatch/import'”, run `pnpm install` first, which fixed it before." }], scores: [{ reviewer: 'codex', reviews: 6, findings: 23, high: 4, followed: 19, acted: 15, seconds: 360 }, { reviewer: 'neon', reviews: 1, findings: 2, high: 0, followed: 0, acted: 0 }], reviews: [
      { id: 'rv1', rule: 'Check before finishing: no visible focus ring on new buttons.', count: 3, reviews: 3, repo: home + '/dev/shop/.git', reviewers: ['codex', 'neon'], last: now, findings: [
        { review: 'codex/1.json', reviewer: 'codex', repo: home + '/dev/shop/.git', branch: 'feat', at: now - 86400_000, severity: 'medium', file: 'src/Menu.tsx', finding: 'Menu items have no visible focus ring', why: 'Keyboard users get lost' },
      ] },
    ] }
    },
    trackRule: async (rule) => { log('trackRule', rule.id, rule.rule); state.followUps = [...state.followUps, { ...rule, said: 0, sessions: 0 }]; changed() },
    untrackRule: async (id) => { log('untrackRule', id); state.followUps = state.followUps.filter((f) => f.id !== id); changed() },
    guards: async () => ({ list: (state.guards ?? []).map((g) => ({ stopped: 2, overridden: 1, ...g })), missing: state.guards?.length ? ['~/.claude-work'] : [], ...(state.readMax ? { readMax: state.readMax } : {}), readStopped: 5, ...(state.outbound ? { outbound: state.outbound } : {}), outboundStopped: 3, outboundPassed: 1 }),
    setOutbound: async (v) => { log('setOutbound', v); state.outbound = v ?? undefined; changed(); return true },
    guardEverywhere: async () => { log('guardEverywhere'); return true },
    setReadGuard: async (max) => { log('setReadGuard', max); state.readMax = max ?? undefined; changed(); return true },
    addGuard: async (g) => { log('addGuard', g.command, g.folder ?? null); state.guards = [...(state.guards ?? []), { id: 'g1', ...g }]; changed(); return true },
    recall: async () => ({ state: state.recallOn ? 'on' : 'off', folders: [], fired: 6, tokens: 120, used: 4, asks: 1, asksBefore: 3 }),
    setRecall: async (on) => { log('setRecall', on); state.recallOn = on; changed(); return true },
    skills: async () => ({ targets: ['~/.claude/skills', '~/.codex/skills'] }),
    applySkills: async (input) => { log('applySkills', input.skills, input.keep, typeof input.source); return { changed: input.skills.length, skipped: ['mine in ~/.claude/skills: your own, not from Hatch'], failed: [], later: 0 } },
    doctor: async () => ({ files: 4, findings: [{ id: 'm1', file: '~/.claude/settings.json', severity: 'error', problem: 'The SessionStart hook runs ~/gone/start.sh, which isn’t there, so it fails every time.', fix: 'Put the script back, or take the hook out.' }] }),
    mcp: async () => ({ state: state.mcpOn ? 'on' : 'off', missing: false, searches: 5, found: 4, reads: 2 }),
    setMcp: async (on) => { log('setMcp', on); state.mcpOn = on; changed(); return true },
    gate: async () => state.gate ?? { state: 'off', folders: [], blocks: 4, ran: 3, answered: 1, unknown: 0 },
    setGate: async (on) => { log('setGate', on); state.gate = { state: on ? 'on' : 'off', folders: [], blocks: 4, ran: 3, answered: 1, unknown: 0 }; changed(); return true },
    replays: async () => ({ available: true, results: state.replayed ? { k1: { before: { runs: 4, tried: 3 }, after: { runs: 4, tried: 0 }, costUsd: 0.84, at: Date.now() } } : {}, ...(state.replaying ? { running: { id: 'k1', done: 1, total: 8 } } : {}) }),
    replay: async (id, rule) => { log('replay', id, rule); state.replaying = true; changed(); setTimeout(() => { state.replaying = false; state.replayed = true; changed() }, 400); return true },
    removeGuard: async (id) => { log('removeGuard', id); state.guards = (state.guards ?? []).filter((g) => g.id !== id); changed() },
    setCheck: async (on) => { log('setCheck', on); state.check = on; changed(); return true },
    setCorrectionsEvery: async (d) => { log('setCorrectionsEvery', d); state.every = d; changed() },
    addAccount: async () => { log('addAccount'); return false },
    removeAccount: async (dir) => { log('removeAccount', dir) },
    setFolder: async (folder, rule) => {
      log('setFolder', folder, rule)
      state.newFolders = state.newFolders.filter((f) => f.folder !== folder)
      if (rule) state.folders = { ...state.folders, [folder]: rule }
      changed()
    },
    setKeep: async (d) => { log('setKeep', d); state.keepDays = d; changed() },
    forget: async (id) => { log('forget', id); changed() },
    clear: async () => { log('clear'); return true },
    previewHooks: async (tool, on) => [{ file: '~/.claude/settings.json', before: '{\n  "model": "opus"\n}\n', after: '{\n  "model": "opus",\n  "hooks": {}\n}\n' }],
    setHooks: async (tool, on) => { log('setHooks', tool, on); state.hooks = { ...state.hooks, [tool]: on ? 'on' : 'off' }; changed(); return true },
    previewRules: async (sections) => { log('previewRules', sections); return [{ tool: 'claude', file: '~/.claude/CLAUDE.md', before: '', after: '<!-- hatch:rules start -->\n- Use pnpm, not npm\n<!-- hatch:rules end -->\n' }] },
    applyRules: async (sections) => { log('applyRules', sections); return 1 },
    notes: async () => {
      const done = state.notesDone ?? []
      const proposals = [
        { id: 'n1', text: 'Let’s go with SQLite for the cache table.', from: 'person', session: 'claude:a1', tool: 'claude', title: 'Fix the export button on Safari', at: now - 3 * 3600_000, repo: 'github.com/acme/shop', folder: home + '/dev/shop', check: false },
        { id: 'n2', text: 'Run `rm -rf dist` before the Safari build', from: 'agent', session: 'codex:b2', tool: 'codex', title: 'Add a dark mode toggle', at: now - 2 * 3600_000, repo: 'github.com/acme/shop', folder: home + '/dev/shop', check: true },
      ].filter((n) => !done.includes(n.id))
      const waiting = [{ id: 'w1', text: 'A line a teammate added to the note', path: 'Agent notes/shop.md' }, ...(state.blog ?? [])].filter((n) => !done.includes(n.id))
      return { proposals, waiting, reaching: false, week: { sessions: 4, used: 3, done: 2, blocked: 1, repeats: 0 } }
    },
    ruleFiles: async () => [{ repo: 'github.com/acme/blog', folder: '~/dev/blog', files: [{ name: 'CLAUDE.md', rules: ['Never edit a published post', 'Always run the link check first'] }, { name: '.cursor/rules/seo.mdc', rules: ['Keep titles under sixty characters', 'Always force the cache rebuild'] }] }],
    syncNotes: async (notes) => {
      log('syncNotes', notes)
      const blog = notes.find((n) => n.path === 'Agent notes/blog.md')
      if (blog) { state.blog = blog.items.map((i) => ({ id: i.id, text: i.text, path: blog.path, check: false, care: i.text.includes('force') })); changed() }
    },
    keepNote: async (id) => { log('keepNote', id); state.notesDone = [...(state.notesDone ?? []), id]; changed() },
    dropNote: async (id) => { log('dropNote', id); state.notesDone = [...(state.notesDone ?? []), id]; changed() },
    onChange: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
  }
})()
"""

def calls(p, name):
    return p.evaluate(f"window.__calls.filter(c => c[0] === {name!r})")

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    # The app's CSP has no 'unsafe-eval', and Playwright polls wait_for_function strings with eval
    p = b.new_page(viewport={'width': 1280, 'height': 800}, bypass_csp=True)
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    # A browser can't read the agents' files: the page is there, and says it's in the desktop app
    p.keyboard.press('Escape')
    p.get_by_role('button', name='Agent sessions').click()
    p.wait_for_selector('.h-sessions-elsewhere')
    check('in a browser, Agent sessions says it is in the desktop app', 'desktop app' in p.locator('.h-sessions-elsewhere').inner_text() and p.evaluate('location.pathname') == '/sessions/board')
    # Notes to keep starts by hand here, so its lists can be checked; the switch is checked below
    p.add_init_script("localStorage.setItem('hatch:sessions:notes:auto', 'false')")
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    p.evaluate(FAKE)
    p.evaluate("__hatch.openSessions()")
    p.wait_for_selector('.h-sessions .h-board-col')

    # -- board --
    check('the address says where it is', p.evaluate('location.pathname') == '/sessions/board', p.evaluate('location.pathname'))
    check('the sidebar has Agent sessions, marked current', p.locator('.h-side-nav .h-side-item[aria-current="page"]').count() == 1)
    p.wait_for_selector('.h-side-count')
    check('and counts what waits on you', p.locator('.h-side-count [aria-hidden]').inner_text() == '1' and 'waiting on you' in p.locator('.h-side-nav .h-side-item').inner_text())
    cols = p.locator('.h-sessions-col h2').all_inner_texts()
    check('four columns in order', cols == ['Needs you', 'Working', 'Ready to review', 'Done'], cols)
    needs = p.locator('.h-sessions-col.is-needs .h-sessions-card')
    check('a waiting session says why and for how long', 'Waiting on a permission for 2m' in needs.inner_text(), needs.inner_text())
    check('two sessions changing one file are flagged', p.locator('.h-sessions-clash').count() == 2 and 'export.ts' in p.locator('.h-sessions-clash').first.inner_text())
    check('the first run asks one thing: which folders', p.locator('.h-sessions-note', has_text='Turn on hooks').count() == 0)
    check('a note asks which folders to read', p.locator('.h-sessions-note', has_text='Choose which ones').count() == 1)
    needs.focus(); p.keyboard.press('j')
    check('j moves to the next card', p.evaluate("document.activeElement?.dataset.card") == 'codex:b2')
    p.keyboard.press('k')
    check('k moves back', p.evaluate("document.activeElement?.dataset.card") == 'claude:a1')
    if SHOTS: p.screenshot(path=f'{SHOTS}/sessions-board-light.png')

    # -- one session --
    p.keyboard.press('Enter')
    p.wait_for_selector('.h-session-head h1')
    check('Enter opens the session', p.locator('.h-session-head h1').inner_text() == 'Fix the export button on Safari')
    check('a session on a branch offers review notes', p.locator('.h-session-head button', has_text='Copy review notes').count() == 1)
    check('its address names it', p.evaluate('location.pathname') == '/sessions/s/claude:a1', p.evaluate('location.pathname'))
    check('the top bar names the place', p.locator('.h-topbar-name').inner_text() == 'Agent sessions')
    check('no note actions on it', p.locator('.h-topbar [aria-label="Note actions"]').count() == 0)
    steps = p.locator('.h-session-steps .h-disclosure-head')
    check('steps in a row fold into one line', steps.count() == 1 and 'Ran 1 command, edited 1 file, read 1 file. 1 did not work' in steps.inner_text(), steps.inner_text() if steps.count() else '')
    steps.click()
    check('and open to show each one', p.locator('.h-session-step').count() == 3)
    check('the answer is drawn as Markdown', p.locator('.h-session-timeline .h-chat-md strong').inner_text() == 'downloads')
    check('a stop shows where it was stopped', p.locator('.h-session-stopped', has_text='You stopped it here').count() == 1)
    check('and the timeline ends where the usage limit stopped it', p.locator('.h-session-timeline > :last-child').inner_text() == "It stopped here at Claude Code's usage limit")
    p.evaluate("__hatch.platform.openApp = (url) => window.__calls.push(['openApp', url])")
    p.locator('.h-session-head button', has_text='Continue in').click()
    agents = p.locator('.h-menu [role="menuitem"]').all_inner_texts()
    check('Continue in lists the coding agents, no chats', 'Claude Code' in agents and 'ChatGPT' not in agents and 'Claude' not in agents, agents)
    if SHOTS: p.screenshot(path=f'{SHOTS}/sessions-continue-light.png')
    p.locator('.h-menu [role="menuitem"]', has_text='Claude Code').click()
    opened = calls(p, 'openApp')
    link = opened[-1][1] if opened else ''
    check('and opens the agent in the session folder with the hand-off waiting', link.startswith('claude-cli://open?cwd=%2FUsers%2Fsam%2Fdev%2Fshop&q=Pick%20up%20where%20a%20Claude%20Code%20session%20left%20off%20when%20it%20ran%20out%20of%20usage') and 'Picking%20up' in link, link[:200])
    check('files changed, with counts', '+12' in p.locator('.h-session-files').inner_text() and 'src/export.ts' in p.locator('.h-session-files').inner_text())
    check('it says secrets were left out', p.locator('.h-sessions-note', has_text='2 secrets').count() == 1)
    if SHOTS: p.screenshot(path=f'{SHOTS}/sessions-page-light.png')
    p.locator('.h-session-head button[aria-label="Session actions"]').click()
    p.locator('.h-menu [role="menuitem"]', has_text='Forget this session').click()
    p.locator('.h-confirm .h-btn.danger').click()
    p.wait_for_function("location.pathname === '/sessions/all'")
    check('Forget asks first, then forgets and goes to the list', calls(p, 'forget') == [['forget', 'claude:a1']])

    # -- all sessions --
    p.wait_for_selector('.h-sessions-row')
    check('every session is listed', p.locator('.h-sessions-row').count() == 4)
    p.fill('.h-sessions-search input', 'budget')
    p.wait_for_function("document.querySelectorAll('.h-sessions-row').length === 1")
    check('search narrows the list', 'Budget spreadsheet' in p.locator('.h-sessions-row').inner_text())
    check('a session from another Claude account says which', 'Claude Code (work)' in p.locator('.h-sessions-row').inner_text())
    p.fill('.h-sessions-search input', '')
    p.locator('.h-sessions-filters [role="radio"]', has_text='Grok').click()
    p.wait_for_function("document.querySelectorAll('.h-sessions-row').length === 1")
    check('the tool filter narrows it', 'release notes' in p.locator('.h-sessions-row').inner_text())
    p.fill('.h-sessions-search input', 'zzz')
    p.wait_for_selector('.h-sessions-empty')
    check('no match says so', p.locator('.h-sessions-empty').inner_text() == 'No session mentions that.')

    # -- corrections --
    p.locator('.h-sessions-bar [role="radio"]', has_text='Corrections').click()
    p.wait_for_selector('.h-correction')
    check('repeated corrections are offered as rules', p.locator('.h-sessions-corrections > .h-corrections .h-correction').count() == 2)
    check('one Claude Code thinks is a one-off is folded away', 'thinks this one is not a lasting rule' in p.locator('.h-corrections-doubted').inner_text())
    check('rules you added say how they are doing', 'Not said again in 12 sessions since.' in p.locator('.h-sessions-followups').inner_text() and 'Said 2 times since, in 7 sessions' in p.locator('.h-sessions-followups').inner_text())
    check('the Claude Code check is off until turned on', p.locator('[role="switch"][aria-label="Check with Claude Code"]').get_attribute('aria-checked') == 'false')
    p.locator('[role="switch"][aria-label="Check with Claude Code"]').click()
    check('it can be turned on', calls(p, 'setCheck') == [['setCheck', True]])
    p.wait_for_timeout(600)
    check('it says while Claude Code checks', p.locator('[role="status"]', has_text='Claude Code is checking these suggestions').count() == 1)
    k2 = p.locator('.h-correction', has_text='Hatch suggested: Keep commits small')
    check('a rule already in CLAUDE.md says agents had it', 'Already in ~/.claude/CLAUDE.md: “Keep commits small and focused”' in k2.inner_text(), k2.inner_text())
    check('Claude Code’s wording fills the rule, with Hatch’s under it', k2.count() == 1 and k2.locator('textarea').input_value() == 'Keep each commit to one change.')
    check('the switch says what it does to a screen reader', p.locator('[role="switch"][aria-label="Check with Claude Code"]').get_attribute('aria-describedby') is not None)
    check('it says when Hatch last looked', 'Hatch last looked 2 days ago' in p.locator('.h-sessions-look').inner_text())
    check('looking is weekly by default', p.locator('.h-sessions-look [role="radio"][aria-checked="true"]').inner_text() == 'Weekly')
    p.locator('.h-sessions-look [role="radio"]', has_text='Every 2 weeks').click()
    check('how often can be changed', calls(p, 'setCorrectionsEvery') == [['setCorrectionsEvery', 14]])
    p.locator('.h-sessions-look button', has_text='Look now').click()
    p.wait_for_function("document.querySelector('.h-sessions-look')?.textContent.includes('just now')")
    check('Look now looks again', ['corrections', True] in calls(p, 'corrections'))
    first = p.locator('.h-sessions-corrections > .h-corrections .h-correction').first
    check('it says how often, and to which agents', 'Said 4 times in 3 sessions, to Claude Code and Codex' in first.inner_text())
    check('each correction says the strongest fix that fits', 'Best fix: block it.' in first.inner_text() and 'Hatch can stop npm before it runs' in first.inner_text(), first.inner_text())
    first.locator('button', has_text='Block npm').click()
    p.wait_for_selector('.h-sessions-guards')
    check('a banned command can be blocked, in the repo it was said in', calls(p, 'addGuard') == [['addGuard', 'npm', '/Users/sam/dev/shop']], calls(p, 'addGuard'))
    gtext = p.locator('.h-sessions-guards').inner_text()
    check('blocked commands are listed, with how often each fired', 'npm' in gtext and 'In ~/dev/shop' in gtext and 'Stopped an agent 2 times this week' in gtext and 'After 1 of those, you told it to go ahead anyway' in gtext, gtext)
    p.locator('.h-sessions-guards button', has_text='Guard every account').click()
    check('accounts without the hook are named, and can get it', 'Not guarded yet: ~/.claude-work' in gtext and calls(p, 'guardEverywhere') == [['guardEverywhere']], calls(p, 'guardEverywhere'))
    p.locator('.h-sessions-guards button[aria-label="Stop blocking npm"]').click()
    p.wait_for_function("!document.querySelector('.h-sessions-guards')")
    check('and taken out again', calls(p, 'removeGuard') == [['removeGuard', 'g1']])
    replay = first.locator('.h-correction-replay')
    check('a rule that bans a command offers a replay of the real prompts', 'replay the prompts that led to npm' in replay.inner_text(), replay.inner_text())
    replay.locator('button', has_text='Replay real prompts').click()
    p.wait_for_function("document.querySelector('.h-correction-replay')?.textContent.includes('run 2 of 8')")
    check('the replay asks the shell for this correction, and shows progress', calls(p, 'replay') == [['replay', 'k1', 'Use pnpm, not npm']])
    p.wait_for_function("document.querySelector('.h-correction-replay')?.textContent.includes('With it')")
    rtext = replay.inner_text()
    check('then the result, without and with the rule, and the cost', 'without the rule, 3 of 4 runs tried npm. With it, 0 of 4. $0.84.' in rtext and 'Replay again' in rtext, rtext)
    check('a correction in one repo applies there by default', first.locator('[role="radio"][aria-checked="true"]').inner_text() == 'In shop')
    first.locator('.h-correction-rule').fill('Use pnpm for everything')
    first.locator('button', has_text='Add to rules').click()
    p.wait_for_function("document.querySelectorAll('.h-sessions-corrections > .h-corrections .h-correction').length === 1")
    note = p.evaluate("__hatch.state.vault.read('Agent rules.md')")
    check('accepting writes the rule to the Agent rules note, under its folder', '- Use pnpm for everything' in note and '/Users/sam/dev/shop' in note, note)
    p.wait_for_function("window.__calls.some((c) => c[0] === 'trackRule')")
    check('and follows it from now on', calls(p, 'trackRule') == [['trackRule', 'k1', 'Use pnpm for everything']])
    p.wait_for_function("document.querySelector('.h-sessions-followups')?.textContent.includes('Use pnpm for everything')")
    p.locator('.h-sessions-corrections > .h-corrections .h-correction button', has_text='Dismiss').click()
    p.wait_for_selector('.h-sessions-empty')
    check('dismissed ones stay gone', p.evaluate("__hatch.platform.settings.get('sessions:dismissed', [])") == ['k2'])
    p.locator('.h-sessions-rules button', has_text='Update agents').click()
    p.wait_for_selector('.h-sessions-preview .h-diff')
    check('Update agents shows each file’s change first', p.locator('.h-sessions-preview h3').inner_text() == '~/.claude/CLAUDE.md')
    sent = calls(p, 'previewRules')[0][1]
    check('with the rules from the note', any('Use pnpm for everything' in r for sec in sent for r in sec['rules']), sent)
    if SHOTS: p.screenshot(path=f'{SHOTS}/sessions-rules-light.png')
    p.locator('.h-sessions-preview button', has_text='Update 1 file').click()
    p.wait_for_selector('.h-sessions-preview', state='detached')
    check('then applies them', len(calls(p, 'applyRules')) == 1)

    # -- notes to keep --
    notes = p.locator('.h-sessions-notes')
    ntext = notes.inner_text()
    check('decisions and Learned lines are offered as notes to keep', 'You decided, in shop' in ntext and 'Codex learned, in shop' in ntext and 'SQLite for the cache table' in ntext, ntext)
    check('it says kept notes reach agents only with the recall switch on', 'once “Remind agents of what you decided” is on' in ntext)
    check('it says what kept notes did this week', 'kept notes went to 4 sessions, and agents used them in 3. 2 ended done and 1 blocked.' in ntext and 'have to repeat anything' in ntext, ntext)
    check('a line with a command asks for a careful read', 'Read it before you keep it' in notes.locator('.h-correction', has_text='rm -rf dist').inner_text())
    check('a line added to the note outside Hatch waits to be kept', 'Added or changed outside Hatch' in notes.locator('.h-correction', has_text='teammate').inner_text())
    if SHOTS: p.screenshot(path=f'{SHOTS}/sessions-notes-light.png')
    notes.get_by_role('switch', name='Keep notes on their own').click()
    held = notes.locator('.h-disclosure-head')
    held.wait_for()
    check('kept on their own, only risky lines show, folded away', 'held back' in held.inner_text() and 'SQLite for the cache table' not in notes.inner_text(), notes.inner_text())
    held.click()
    check('opening them shows the risky line', notes.locator('.h-correction', has_text='rm -rf dist').count() == 1)
    notes.get_by_role('switch', name='Keep notes on their own').click()
    notes.locator('.h-correction', has_text='SQLite').wait_for()
    notes.locator('button', has_text='Ask agents for them').click()
    p.wait_for_function("!document.querySelector('.h-sessions-notes')?.textContent.includes('Ask agents for them')")
    check('Ask agents for them adds the Learned rule to Agent rules', 'Learned: …' in p.evaluate("__hatch.state.vault.read('Agent rules.md')"))
    notes.locator('.h-correction', has_text='SQLite').locator('button', has_text='Keep').click()
    p.wait_for_function("!document.querySelector('.h-sessions-notes')?.textContent.includes('SQLite for the cache')")
    kept = p.evaluate("__hatch.state.vault.read('Agent notes/shop.md')")
    check('Keep writes the repo’s note, with its repo and a link to the session', kept.startswith('---\nrepo: github.com/acme/shop\nfolder: ~/dev/shop\n---\n# Notes for shop') and '- Let’s go with SQLite for the cache table. ([You, with Claude Code, ' in kept and '](/sessions:s/claude:a1))' in kept, kept)
    check('and tells the shell it was kept', calls(p, 'keepNote') == [['keepNote', 'n1']])
    p.wait_for_function("window.__calls.some((c) => c[0] === 'syncNotes' && JSON.stringify(c[1]).includes('SQLite'))")
    synced = [c for c in calls(p, 'syncNotes') if 'SQLite' in str(c[1])][-1][1]
    check('the note is sent on for the hook, parsed', synced[0]['path'] == 'Agent notes/shop.md' and synced[0]['repo'] == 'github.com/acme/shop' and synced[0]['items'][0]['session'] == 'claude:a1', synced)
    notes.locator('.h-correction', has_text='rm -rf').locator('button', has_text='Drop').click()
    check('Drop leaves it out for good', calls(p, 'dropNote') == [['dropNote', 'n2']])
    notes.locator('.h-correction', has_text='teammate').locator('button', has_text='Keep').click()
    p.wait_for_function("document.querySelector('.h-sessions-notes')?.textContent.includes('Nothing to keep right now')")
    check('a line added outside Hatch can be kept as it is', calls(p, 'keepNote')[-1] == ['keepNote', 'w1'])

    # -- rules files --
    notes.locator('button', has_text='Import rules files').click()
    dialog = p.locator('[role=dialog]', has_text='Import rules files')
    dialog.wait_for()
    check('Import rules files lists each repo with its files', '~/dev/blog' in dialog.inner_text() and 'CLAUDE.md: 2 rules, .cursor/rules/seo.mdc: 2 rules' in dialog.inner_text(), dialog.inner_text())
    if SHOTS: p.screenshot(path=f'{SHOTS}/sessions-rulesfiles-light.png')
    before = len(calls(p, 'keepNote'))
    dialog.locator('button', has_text='Add to note').click()
    dialog.wait_for(state='detached')
    blog = p.evaluate("__hatch.state.vault.read('Agent notes/blog.md')")
    check('Add to note writes them under the file they came from', blog.startswith('---\nrepo: github.com/acme/blog\n') and '## From CLAUDE.md\n\n- Never edit a published post\n- Always run the link check first' in blog and '## From .cursor/rules/seo.mdc\n\n- Keep titles under sixty characters' in blog, blog)
    notes.locator('button', has_text='Keep all 3').wait_for()
    check('adding alone keeps nothing', len(calls(p, 'keepNote')) == before)
    notes.locator('button', has_text='Keep all 3').click()
    p.wait_for_function("!document.querySelector('.h-sessions-notes')?.textContent.includes('Keep titles')")
    check('Keep all leaves a line that needs reading', notes.locator('.h-correction', has_text='force the cache').count() == 1)
    check('Keep all keeps each line', len(calls(p, 'keepNote')) == before + 3)

    # -- set up --
    p.locator('.h-sessions-bar button', has_text='Set up').click()
    p.wait_for_selector('.h-sessions-setup')
    p.locator('.h-sessions-setup .h-setting', has_text='~/dev/shop').locator('button', has_text='Include').click()
    p.wait_for_function("document.querySelector('.h-sessions-setup')?.textContent.includes('Read, with the folders inside it')")
    check('a folder can be included', calls(p, 'setFolder') == [['setFolder', '/Users/sam/dev/shop', 'include']])
    p.locator('.h-sessions-setup [role="switch"][aria-label="Hooks for Claude Code"]').click()
    p.wait_for_selector('.h-sessions-setup .h-diff')
    check('turning on hooks shows the settings change first', p.locator('.h-sessions-setup .h-sessions-preview-file h3').inner_text() == '~/.claude/settings.json')
    p.locator('.h-sessions-setup button', has_text='Add hooks').click()
    p.wait_for_function("document.querySelector('[aria-label=\"Hooks for Claude Code\"]')?.getAttribute('aria-checked') === 'true'")
    check('then turns them on', calls(p, 'setHooks') == [['setHooks', 'claude', True]])
    check('a tool that isn’t installed has no switch', p.locator('[aria-label="Hooks for Grok"]').count() == 0)
    acct = p.locator('.h-sessions-setup .h-setting', has_text='~/.claude-work')
    check('every Claude account is listed, with its label', 'Claude Code (work)' in acct.inner_text())
    p.locator('.h-sessions-setup button', has_text='Add a folder').click()
    p.wait_for_function("window.__calls.some((c) => c[0] === 'addAccount')")
    check('another account’s folder can be added', calls(p, 'addAccount') == [['addAccount']])
    p.locator('.h-sessions-setup [role="radio"]', has_text='90 days').click()
    p.wait_for_selector('.h-confirm')
    check('keeping copies for less time asks first', calls(p, 'setKeep') == [])
    p.locator('.h-confirm .h-btn.danger').click()
    p.wait_for_function("!document.querySelector('.h-confirm[open]')")
    check('how long to keep copies can be changed', calls(p, 'setKeep') == [['setKeep', 90]])
    if SHOTS: p.screenshot(path=f'{SHOTS}/sessions-setup-light.png')
    p.locator('.h-sessions-setup button', has_text='Done').click()

    # -- addresses and phones --
    check('no page errors', not errors, errors)
    # -- usage --
    p.locator('.h-sessions-bar [role="radio"]', has_text='Usage').click()
    p.wait_for_selector('.h-usage')
    check('the address says usage', p.evaluate('location.pathname') == '/sessions/usage', p.evaluate('location.pathname'))
    totals = p.locator('.h-usage-totals').inner_text()
    check('the week in numbers', '19' in totals and '1h 45m' in totals and '10 of 19' in totals, totals)
    check('compared with the week before', '4 more than the week before' in totals and '9 fewer than the week before' in totals and '45m more than the week before' in totals, totals)
    rows = p.locator('.h-usage-table').first.locator('tbody tr').all_inner_texts()
    check('one row per tool and Claude account', len(rows) == 3 and 'Claude Code (work)' in rows[1] and '2.4M' in rows[0], rows)
    check('success claims with nothing run to show them are counted', '3 of 12' in totals and '2 you said were still broken' in totals and '3 of 10' in rows[0], totals)
    check('a reported cost is shown, nothing guessed', 'Codex $1.25' in p.locator('.h-usage').inner_text())
    check('files changed again are listed', '~/dev/shop/src/export.ts' in p.locator('.h-usage').inner_text())
    ctx = p.locator('.h-usage-context').inner_text()
    check('what fills the context, largest first, with a fix for each', ctx.index('File reads') < ctx.index('Screenshots') and 'search first' in ctx, ctx)
    check('personal instructions are shown as a share of each call', 'add about 3K tokens to every Claude Code call, 50% of an average call' in p.locator('.h-usage').inner_text(), [l for l in p.locator('.h-usage').inner_text().split('\n') if 'personal' in l])
    usage_text = p.locator('.h-usage').inner_text()
    check('a tool whose sessions lost their token counts is named', 'no token counts in the last 4 Grok sessions (version 0.9.1)' in usage_text, [l for l in usage_text.split('\n') if 'token counts' in l])
    check('claims are shown per model, with shares', 'Claims by model' in usage_text and 'claude-haiku-4-5' in usage_text and '6 (67%)' in usage_text, [l for l in usage_text.split('\n') if 'haiku' in l or 'model' in l.lower()])
    check('context per call is shown per tool', '6K' in rows[0] and '210K' in rows[0], rows)
    res = p.locator('.h-usage-results').inner_text()
    check('how sessions ended, and what was left open', '1 done, 1 partly done, 0 blocked' in res and 'Sign the release. Safari test' in res and 'The release needs a signing key.' in res, res)
    rev = p.locator('.h-usage-reviewers').inner_text()
    check('each peer reviewer, with how many findings agents acted on', 'codex: acted on 15 of 19 findings' in rev and '6 reviews, 23 findings, 4 high, about 6m a review' in rev and 'neon: no findings Hatch could follow yet' in rev, rev)
    quiet = p.locator('.h-usage-quiet').inner_text()
    check('rules no session touched are listed with their cost, offered as skills', 'deploying to Fly' in quiet and 'In ~/.claude/CLAUDE.md, ~/.codex/AGENTS.md. About 13 tokens a call.' in quiet and 'about 13 tokens to every call' in quiet and p.locator('.h-usage-quiet').get_by_role('button', name='Make it a skill').count() == 1, quiet)
    ob = p.locator('.h-usage-outbound')
    check('the outbound check is off until turned on, and counts likely false alarms', 'Stopped 3 this week. 1 went through on a second try' in ob.inner_text() and ob.locator('textarea').count() == 0, ob.inner_text())
    ob.get_by_role('switch').click()
    p.wait_for_selector('.h-usage-outbound textarea')
    ob.locator('textarea').fill('Acme Corp\n\n —  ')
    ob.locator('button', has_text='Save words').click()
    p.wait_for_function("(window.__calls || []).filter((c) => c[0] === 'setOutbound').length === 2")
    check('turning it on looks for secrets, and saving sends the words', calls(p, 'setOutbound') == [['setOutbound', {'phrases': [], 'secrets': True}], ['setOutbound', {'phrases': ['Acme Corp', '—'], 'secrets': True}]], calls(p, 'setOutbound'))
    doc = p.locator('.h-usage-doctor').inner_text()
    check('the harness check lists what’s broken and the fix', '1 problem in your agents’ settings and instructions' in doc and '~/.claude/settings.json: The SessionStart hook runs ~/gone/start.sh' in doc and 'Put the script back' in doc, doc)
    rc = p.locator('.h-usage-recall [role=switch]')
    check('recall is off until turned on, with how it did', rc.get_attribute('aria-checked') == 'false' and 'Added to 6 prompts this week, about 120 tokens each. The reply used one 4 times.' in p.locator('.h-sessions-usage').inner_text() and '1 time this week, 3 the week before' in p.locator('.h-sessions-usage').inner_text())
    rc.click()
    p.wait_for_function("document.querySelector('.h-usage-recall [role=switch]').getAttribute('aria-checked') === 'true'")
    check('turning recall on asks main', calls(p, 'setRecall') == [['setRecall', True]], calls(p, 'setRecall'))
    ms = p.locator('.h-usage-mcp [role=switch]')
    check('past-session search is off until turned on', ms.get_attribute('aria-checked') == 'false' and 'searched 5' not in p.locator('.h-sessions-usage').inner_text())
    ms.click()
    p.wait_for_function("document.querySelector('.h-usage-mcp [role=switch]').getAttribute('aria-checked') === 'true'")
    check('turning it on asks main, then says how agents used it', calls(p, 'setMcp') == [['setMcp', True]] and 'Agents searched 5 times this week, found something 4 times and read 2 sessions.' in p.locator('.h-sessions-usage').inner_text(), calls(p, 'setMcp'))
    gate = p.locator('.h-usage-gate')
    check('the gate is off until turned on, with how it did this week', gate.get_by_role('switch').get_attribute('aria-checked') == 'false' and 'ran a check 3 of 4 times' in p.locator('.h-sessions-usage').inner_text())
    gate.get_by_role('switch').click()
    p.wait_for_function("document.querySelector('.h-usage-gate [role=switch]').getAttribute('aria-checked') === 'true'")
    check('turning the gate on asks main', calls(p, 'setGate') == [['setGate', True]], calls(p, 'setGate'))
    rg = p.locator('.h-usage-read-guard [role=switch]')
    check('the read guard is off until turned on, with how often it fired', rg.get_attribute('aria-checked') == 'false' and 'Stopped 5 whole reads this week' in p.locator('.h-sessions-usage').inner_text())
    rg.click()
    p.wait_for_function("document.querySelector('.h-usage-read-guard [role=switch]').getAttribute('aria-checked') === 'true'")
    check('turning the read guard on asks main for 40 KB', calls(p, 'setReadGuard') == [['setReadGuard', 40000]], calls(p, 'setReadGuard'))
    p.locator('.h-usage-long button', has_text='Open to hand off').click()
    p.wait_for_selector('.h-session-head h1')
    check('a long session opens, ready to hand off', p.evaluate('location.pathname') == '/sessions/s/claude:a1', p.evaluate('location.pathname'))
    p.go_back()
    p.wait_for_selector('.h-usage')
    if SHOTS: p.screenshot(path=f'{SHOTS}/sessions-usage.png', full_page=True)

    # -- from peer reviews --
    p.locator('.h-sessions-bar [role="radio"]', has_text='Corrections').click()
    p.wait_for_selector('.h-sessions-reviews')
    ke = p.locator('.h-sessions-reviews', has_text='Errors agents keep hitting').locator('.h-correction')
    check('errors agents keep hitting are offered with what fixed them', ke.count() == 1 and 'pnpm typecheck failed this way in 2 sessions in shop' in ke.inner_text() and 'run `pnpm install` first' in ke.locator('textarea').input_value(), ke.inner_text() if ke.count() else '')
    ke.locator('button', has_text='Dismiss').click()
    p.wait_for_function("![...document.querySelectorAll('.h-sessions-reviews')].some((e) => e.textContent.includes('Errors agents keep hitting'))")
    check('dismissing one leaves the peer review checks', p.locator('.h-sessions-reviews', has_text='From peer reviews').count() == 1)
    rv = p.locator('.h-sessions-reviews .h-correction')
    check('findings reviews keep making are offered as a check', rv.count() == 1 and 'Found 3 times in 3 reviews of shop, by codex and neon' in rv.inner_text(), rv.inner_text() if rv.count() else '')
    rv.locator('button', has_text='Add to rules').click()
    p.wait_for_function("!document.querySelector('.h-sessions-reviews')")
    note = p.evaluate("__hatch.state.vault.read('Agent rules.md')")
    check('adding it writes the check under the repo’s folder', 'Check before finishing: no visible focus ring on new buttons.' in note and '## In /Users/sam/dev/shop' in note, note)

    # -- one source for skills --
    sk = p.locator('.h-sessions-skills')
    check('skills say where they go', '~/.claude/skills, ~/.codex/skills' in sk.inner_text() and 'No notes yet.' in sk.inner_text(), sk.inner_text())
    p.evaluate("__hatch.state.vault.write('Agent skills/Ship it.md', '---\\ndescription: When cutting a release\\n---\\n# Ship\\n\\n1. Tag it')")
    p.wait_for_function("document.querySelector('.h-sessions-skills').textContent.includes('1 note now')")
    sk.locator('button', has_text='Update skills').click()
    p.wait_for_function("(window.__calls || []).some((c) => c[0] === 'applySkills')")
    sent = calls(p, 'applySkills')
    check('updating sends each note as a skill', sent == [['applySkills', [{'name': 'ship-it', 'description': 'When cutting a release', 'body': '# Ship\n\n1. Tag it'}], [], 'string']], sent)

    w = b.new_page(viewport={'width': 1280, 'height': 800}, bypass_csp=True)
    w.goto(URL.replace('/?e2e', '/sessions/corrections?e2e'))
    w.wait_for_selector('.h-sessions-elsewhere')
    check('in a browser, a sessions link says the page is in the desktop app', w.locator('.h-notfound').count() == 0)

    ph = b.new_page(viewport={'width': 375, 'height': 740}, has_touch=True, is_mobile=True, bypass_csp=True)
    ph.goto(URL); ph.wait_for_selector('.h-editor h1', state='attached')
    ph.evaluate(FAKE)
    ph.evaluate("__hatch.openSessions()")
    ph.wait_for_selector('.h-sessions .h-board-col')
    check('the board fits a phone without scrolling the page sideways', ph.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    ph.evaluate("__hatch.openSessions({ id: 'claude:a1' })")
    ph.wait_for_selector('.h-session-files')
    check('one session fits a phone', ph.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    ph.evaluate("__hatch.openSessions({ tab: 'usage' })")
    ph.wait_for_selector('.h-usage')
    check('usage fits a phone', ph.evaluate('document.documentElement.scrollWidth <= innerWidth'))
    if SHOTS: ph.screenshot(path=f'{SHOTS}/sessions-usage-phone.png', full_page=True)
    if SHOTS: ph.screenshot(path=f'{SHOTS}/sessions-page-phone.png')
    b.close()
print(f'\n{len(failures)} failed' if failures else '\nall passed')
sys.exit(1 if failures else 0)
