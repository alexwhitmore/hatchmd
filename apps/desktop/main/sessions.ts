import { app, BrowserWindow, dialog, type IpcMainInvokeEvent, safeStorage, type WebContents } from 'electron'
import { chmod, mkdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { accountName, liveEntries, branchStory, cleanSections, type Decision, type RecallStats, hasBriefHook, hasRecallHook, recallCommand, recallScript, recallStats, withRecallHook, gateCommand, gateOutcomes, gateScript, hasGateHook, readGateLog, withGateHook, nodeWrapper, normalFolder, type ClaudeAccount, handoff, hasHooks, HOOK_FILES, hookCommand, hookScript, type HookState, renderBlock, ruleBlock, withBlock, withHooks, type RuleSection, type Tool, type HookTool } from '@hatch/sessions'
import { claudeDirs, resumeCommand, roots, SessionLibrary } from '@hatch/sessions/node'
import { checkWithClaude, findClaude } from './claudeCheck.ts'
import { registerReplay, stopReplay } from './replayIpc.ts'
import { registerSessionsMcp } from './sessionsMcpIpc.ts'
import { registerNotes } from './notesIpc.ts'
import { inside, readWorkFolders, real } from './workNotes.ts'
import { registerWorkNotes } from './workNotesIpc.ts'
import { registerDoctor } from './doctorIpc.ts'
import { registerSkills } from './skillsIpc.ts'
import { registerGuards } from './guardsIpc.ts'

/**
 * Sessions: what coding agents on this computer did (Claude Code, Codex,
 * Grok), read from the files each tool keeps, so the window can list,
 * search and show them, and show a board of the ones running now.
 *
 * What this can change outside Hatch's own data folder, and only through a
 * native dialog the window can't answer for itself:
 *
 * - each tool's hook settings (Hatch's hook entries, nothing else)
 * - the block of agent rules in each tool's personal instructions file
 *
 * A note or plugin that got hold of the window could otherwise put words into
 * every agent's instructions, and agents run commands. So the dialog shows the
 * rules themselves, Cancel is what Enter presses, and the file is read again
 * after the answer: if it changed meanwhile, nothing is written. Previews
 * send the window only Hatch's own part of each file, never the rest (a
 * settings file can hold keys).
 */

export type Handle = <A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R> | R, event?: (e: IpcMainInvokeEvent) => void) => void

/** The tools with hooks */
const TOOLS: HookTool[] = ['claude', 'codex', 'grok']
/** The tools Hatch writes Agent rules to: each keeps them in AGENTS.md in its folder, Claude Code in CLAUDE.md */
const RULE_TOOLS: Tool[] = ['claude', 'codex', 'grok', 'opencode', 'agy']
const isTool = (t: unknown): t is HookTool => t === 'claude' || t === 'codex' || t === 'grok'
const isAnyTool = (t: unknown): t is Tool => isTool(t) || t === 'opencode' || t === 'agy'

async function readOr(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

/** Write through a symlink to the file it points at, keeping the file's permissions */
async function writeAtomic(path: string, text: string) {
  await mkdir(dirname(path), { recursive: true })
  const target = await realpath(path).catch(() => path)
  const mode = await stat(target).then(
    (st) => st.mode & 0o777,
    () => 0o600,
  )
  const tmp = `${target}.hatch-${process.pid}.tmp`
  await writeFile(tmp, text, { encoding: 'utf8', mode })
  await chmod(tmp, mode)
  await rename(tmp, target)
}

/** Write `after` only when the file still says `before`: the person or the tool may have changed it while the dialog was up */
async function writeIfSame(path: string, before: string, after: string) {
  if (((await readOr(path)) ?? '') !== before) throw new Error('The file changed while you were deciding. Try again.')
  await writeAtomic(path, after)
}

async function isDir(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** The window that asked, set as each call comes in (before its handler runs) */
let asking: BrowserWindow | null = null

/**
 * The most a confirm dialog shows in full, in lines as they wrap (about 90
 * characters each). System dialogs don't scroll, so past this a line could fall
 * off the bottom unseen.
 */
const MAX_SHOWN_LINES = 40
const shownLines = (lines: string[]) => lines.reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 90)), 0)

/** Cancel is the default, so Enter pressed while typing never says yes */
async function confirm(message: string, detail: string, ok: string): Promise<boolean> {
  const win = asking && !asking.isDestroyed() ? asking : BrowserWindow.getFocusedWindow()
  const opts = { type: 'question' as const, message, detail, buttons: [ok, 'Cancel'], defaultId: 1, cancelId: 1, noLink: true }
  const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
  return r.response === 0
}

export function registerSessions(handle: Handle, vaults: () => string[] = () => []): { stop(): void; shown(folder: string): boolean } {
  const home = app.getPath('home')
  const dir = join(app.getPath('userData'), 'sessions')
  const script = join(dir, 'hatch-hook.sh')
  // Hooks already on run the script from an older Hatch: bring it up to date. Never created here
  void readOr(script).then(async (old) => {
    const now = hookScript(join(dir, 'events.jsonl'))
    if (old !== null && old !== now) await writeFile(script, now, { mode: 0o755 }).catch(() => {})
  })
  const watchers = new Set<WebContents>()
  /** Worktrees of sessions the window opened, the only folders "Continue in" may open an agent in */
  const shownRoots = new Set<string>()
  let changedTimer: ReturnType<typeof setTimeout> | null = null
  const changed = () => {
    if (changedTimer) return
    changedTimer = setTimeout(() => {
      changedTimer = null
      for (const w of watchers) if (!w.isDestroyed()) w.send('sessions:changed')
    }, 400)
  }

  /** Linux without a keychain can't seal the data key: then nothing is written */
  const weak = () => process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text'
  let starting: Promise<SessionLibrary> | null = null
  let hot: ReturnType<typeof setInterval> | null = null
  let full: ReturnType<typeof setInterval> | null = null

  const makeSealer = async () =>
    !weak() && (await safeStorage.isAsyncEncryptionAvailable())
      ? {
          seal: async (b: Buffer) => Buffer.from(await safeStorage.encryptStringAsync(b.toString('base64'))),
          open: async (b: Buffer) => Buffer.from((await safeStorage.decryptStringAsync(b)).result, 'base64'),
        }
      : null
  /** The personal rules for the work folder: excluded, with no rule inside it that could include part of it back */
  const excludeWork = async (l: SessionLibrary, folders: string[]) => {
    const rules = Object.fromEntries(Object.entries(l.settings.folders).filter(([f]) => !folders.some((w) => inside(f, w))))
    for (const w of folders) rules[w] = 'exclude'
    if (JSON.stringify(rules) !== JSON.stringify(l.settings.folders)) await l.saveSettings({ folders: rules })
  }
  /** The work folder, as on disk and as picked: the personal library never reads inside it (see workNotes.ts) */
  let workFolders: string[] = []
  const library = () =>
    (starting ??= (async () => {
      const sealer = await makeSealer()
      workFolders = await readWorkFolders(dir, readOr)
      const l: SessionLibrary = new SessionLibrary({
        roots: async () => ({ ...roots(home, process.env), claude: await claudeDirs(home, process.env, l.settings.claudeDirs) }),
        dir,
        sealer,
        checker: (list) => checkWithClaude(home, list),
        onChange: changed,
        never: () => workFolders,
      })
      await l.start()
      // Its exclude rule is what the MCP tools read: put back if it went missing
      if (workFolders.length) await excludeWork(l, workFolders)
      // Recent files often, for the board; everything now and then, for new folders and expiry
      // Only while a window shows sessions
      hot = setInterval(() => {
        if (watchers.size) void l.scan(true)
      }, 3000)
      full = setInterval(() => void l.scan(), 5 * 60_000)
      return l
    })())

  /** Claude Code's config folders that exist: one per account */
  const claudeHere = async () => {
    const l = await library()
    const out: string[] = []
    for (const d of await claudeDirs(home, process.env, l.settings.claudeDirs)) if (await isDir(d)) out.push(d)
    return out
  }
  /** Each tool's folders on this computer: Claude Code's accounts, or the one folder Codex and Grok keep */
  // OpenCode keeps its settings and AGENTS.md in ~/.config/opencode, Antigravity reads ~/.gemini/AGENTS.md
  const toolHome = (tool: Exclude<Tool, 'claude'>) =>
    tool === 'opencode' ? join(process.env.XDG_CONFIG_HOME || join(home, '.config'), 'opencode') : tool === 'agy' ? join(home, '.gemini') : (tool === 'codex' && process.env.CODEX_HOME) || join(home, `.${tool}`)
  // ~/.gemini is Gemini CLI's too: Antigravity counts only once its own folder is there
  const toolDirs = async (tool: Tool) =>
    tool === 'claude' ? await claudeHere() : (await isDir(tool === 'agy' ? join(toolHome(tool), 'antigravity-cli') : toolHome(tool))) ? [toolHome(tool)] : []
  // Codex reads its hooks from CODEX_HOME when that's set
  const hookPaths = async (tool: HookTool) => (tool === 'claude' ? (await claudeHere()).map((d) => join(d, 'settings.json')) : (await toolDirs(tool)).map((d) => (tool === 'codex' ? join(d, 'hooks.json') : join(home, HOOK_FILES[tool]))))
  /** Per tool: Hatch's hooks are in (in every account), out, or the tool isn't on this computer */
  const hooksOn = async () => {
    const out = {} as Record<HookTool, HookState>
    for (const t of TOOLS) {
      const files = await hookPaths(t)
      const on = files.length > 0 && (await Promise.all(files.map(async (f) => hasHooks((await readOr(f)) ?? '')))).every(Boolean)
      // The hook script needs a Unix shell
      out[t] = on ? 'on' : !files.length ? 'none' : process.platform === 'win32' ? 'unsupported' : 'off'
    }
    return out
  }
  const accounts = async (): Promise<ClaudeAccount[]> => {
    const added = new Set((await library()).settings.claudeDirs)
    return (await claudeHere()).map((d) => ({ dir: tilde(d), name: accountName(d), added: added.has(d) }))
  }
  const hooked = async () => new Set(Object.entries(await hooksOn()).filter(([, v]) => v === 'on').map(([k]) => k as HookTool))

  const tilde = (p: string) => (p === home || p.startsWith(home + '/') || p.startsWith(home + '\\') ? '~' + p.slice(home.length) : p)

  /** Who asked: the dialog goes on that window */
  const from = (e: IpcMainInvokeEvent) => {
    asking = BrowserWindow.fromWebContents(e.sender)
  }

  // The window that shows sessions is told when they change
  handle(
    'sessions:watch',
    () => undefined,
    (e) => {
      if (watchers.has(e.sender)) return
      watchers.add(e.sender)
      e.sender.once('destroyed', () => watchers.delete(e.sender))
    },
  )
  handle('sessions:status', async () => {
    const l = await library()
    return { count: l.count, scanning: l.scanning, encrypted: l.encrypted, locked: l.locked, keepDays: l.settings.keepDays, correctionsEvery: l.settings.correctionsEvery, checkWithClaude: l.settings.checkWithClaude, claudeFound: !!(await findClaude(home)), accounts: await accounts(), folders: l.settings.folders, newFolders: l.newFolders(), hooks: await hooksOn(), home }
  })
  handle('sessions:list', async (opts: unknown) => {
    const o = (opts ?? {}) as Record<string, unknown>
    return (await library()).list({
      query: typeof o.query === 'string' ? o.query.slice(0, 200) : undefined,
      tool: isAnyTool(o.tool) ? o.tool : undefined,
      folder: typeof o.folder === 'string' ? o.folder : undefined,
      limit: typeof o.limit === 'number' ? Math.min(Math.max(1, o.limit), 1000) : undefined,
      before: typeof o.before === 'number' ? o.before : undefined,
    })
  })
  handle('sessions:get', async (id: unknown) => {
    const l = await library()
    const s = typeof id === 'string' ? await l.get(id) : null
    if (!s) return null
    const place = await l.place(s.cwd)
    // Review notes across every session on the same branch of the same worktree
    let story: string | undefined
    if (s.branch && place.root) {
      const same = []
      for (const sum of l.list({ limit: 1000 })) {
        if (sum.parent || sum.branch !== s.branch || !sum.cwd || !(sum.cwd === place.root || sum.cwd.startsWith(place.root + '/'))) continue
        const other = sum.id === s.id ? s : await l.get(sum.id)
        if (other) same.push(other)
        if (same.length >= 30) break
      }
      story = branchStory(s.branch, same, place.root) || undefined
    }
    // Outside a git repo the session's own folder, which the person included
    const folder = place.root ?? s.cwd
    if (folder) shownRoots.add(folder)
    return { session: s, children: l.children(s.id), root: place.root ?? null, folder: folder ?? null, resume: resumeCommand(s), handoff: handoff(s, place.root), ...(story ? { story } : {}) }
  })
  handle('sessions:board', async () => {
    const l = await library()
    return { ...(await l.board(await hooked())), hooks: await hooksOn() }
  })
  handle('sessions:corrections', async (now: unknown) => (await library()).findCorrections(now === true))
  handle('sessions:corrections:every', async (days: unknown) => {
    if (days !== 1 && days !== 7 && days !== 14) throw new Error('That isn’t a choice.')
    await (await library()).saveSettings({ correctionsEvery: days })
    changed()
  })
  handle('sessions:rules:track', async (rule: unknown) => {
    const r = (rule ?? {}) as Record<string, unknown>
    if (typeof r.id !== 'string' || typeof r.rule !== 'string' || !r.rule.trim()) throw new Error('That isn’t a rule.')
    const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() && v.length <= max ? v.trim() : undefined)
    if (r.repo !== undefined && r.repo !== '' && !text(r.repo, 1000)) throw new Error('That isn’t a repo.')
    const repo = text(r.repo, 1000)
    const from = text(r.from, 500)
    await (await library()).track({ id: r.id.slice(0, 40), rule: r.rule.trim().slice(0, 500), at: Date.now(), ...(repo ? { repo } : {}), ...(from && from !== r.rule.trim() ? { from } : {}) })
  })
  handle('sessions:rules:untrack', async (id: unknown) => {
    if (typeof id === 'string') await (await library()).untrack(id)
  })
  // Sending quotes off the computer: the system asks, so the window can't turn it on by itself
  handle(
    'sessions:check',
    async (on: unknown) => {
      const l = await library()
      if (on !== true) {
        await l.saveSettings({ checkWithClaude: false })
        changed()
        return true
      }
      const ok = await confirm(
        'Check suggestions with Claude Code?',
        'At each look, Hatch runs your own Claude Code with the suggested rules and up to 5 quotes of what you said for each. Claude Code sends them to Anthropic with your Claude Code sign-in, like a prompt you typed, and answers which are lasting rules and how to word them. Secrets are taken out of the quotes first. Nothing else from your sessions is sent. You can turn it off in Corrections at any time.',
        'Turn on',
      )
      if (ok) await l.saveSettings({ checkWithClaude: true })
      changed()
      return ok
    },
    from,
  )
  // Another account's folder: chosen in the system's picker, so the window can't name a folder itself
  handle(
    'sessions:accounts:add',
    async () => {
      const win = asking && !asking.isDestroyed() ? asking : BrowserWindow.getFocusedWindow()
      const opts = { title: 'Choose a Claude Code folder', message: 'The folder an account’s CLAUDE_CONFIG_DIR points at, with a projects folder inside', properties: ['openDirectory' as const, 'showHiddenFiles' as const] }
      const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
      const picked = r.filePaths[0]
      if (r.canceled || !picked) return false
      if (!(await isDir(join(picked, 'projects')))) throw new Error('That folder has no Claude Code sessions. Choose the folder with a projects folder inside.')
      const l = await library()
      if (!l.settings.claudeDirs.includes(picked)) await l.saveSettings({ claudeDirs: [...l.settings.claudeDirs, picked] })
      return true
    },
    from,
  )
  handle('sessions:accounts:remove', async (shown: unknown) => {
    const l = await library()
    // The window knows folders as ~/…, the way they are shown
    const path = typeof shown === 'string' && shown.startsWith('~') ? home + shown.slice(1) : shown
    if (typeof path !== 'string' || !l.settings.claudeDirs.includes(path)) return
    await l.saveSettings({ claudeDirs: l.settings.claudeDirs.filter((d) => d !== path) })
  })
  handle('sessions:folder', async (folder: unknown, rule: unknown) => {
    if (typeof folder !== 'string' || !folder.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(folder)) throw new Error('That folder can’t be set.')
    const l = await library()
    if (workFolders.some((w) => inside(folder, w)) || (await real(folder).then((r) => workFolders.some((w) => inside(r, w))))) throw new Error('That’s your work folder: its sessions are read apart, for work notes. Turn work notes off to change it.')
    const folders = { ...l.settings.folders }
    if (rule === 'include' || rule === 'exclude') folders[folder] = rule
    else delete folders[folder]
    await l.saveSettings({ folders })
  })
  handle('sessions:keep', async (days: unknown) => {
    if (typeof days !== 'number' || ![0, 30, 90, 365].includes(days)) throw new Error('That isn’t a choice.')
    await (await library()).saveSettings({ keepDays: days })
  })
  handle('sessions:forget', async (id: unknown) => {
    if (typeof id !== 'string') return
    await (await library()).forget(id)
    // A forgotten session's decisions leave the recall file at once
    if (await recallInUse()) await writeRecall()
  })

  // ---- hooks ----

  /** Only the hooks part of a settings file: the rest can hold keys, and the window has no need of it */
  const hooksOnly = (text: string) => {
    try {
      const v = JSON.parse(text || '{}') as Record<string, unknown>
      return v.hooks === undefined ? '' : JSON.stringify({ hooks: v.hooks }, null, 2) + '\n'
    } catch {
      return ''
    }
  }
  /** The change to each of a tool's hook files (one per account for Claude Code), leaving out files that are already right */
  const hookChanges = async (tool: HookTool, on: boolean) => {
    if (on && process.platform === 'win32') throw new Error('Hooks need a Unix shell, so they aren’t available on Windows yet.')
    const out: { file: string; before: string; after: string }[] = []
    for (const file of await hookPaths(tool)) {
      const before = (await readOr(file)) ?? ''
      const after = withHooks(before, tool, on ? hookCommand(script, tool) : null)
      if (after !== before) out.push({ file, before, after })
    }
    return out
  }
  handle('sessions:hooks:preview', async (tool: unknown, on: unknown) => {
    if (!isTool(tool)) throw new Error('Unknown tool')
    return (await hookChanges(tool, on !== false)).map((c) => ({ file: tilde(c.file), before: hooksOnly(c.before), after: hooksOnly(c.after) }))
  })
  handle(
    'sessions:hooks:set',
    async (tool: unknown, on: unknown) => {
      if (!isTool(tool)) throw new Error('Unknown tool')
      const turnOn = on !== false
      const changes = await hookChanges(tool, turnOn)
      if (!changes.length) return true
      const files = changes.map((c) => tilde(c.file)).join(', ')
      const name = { claude: 'Claude Code', codex: 'Codex', grok: 'Grok' }[tool]
      const ok = await confirm(
        turnOn ? `Add Hatch’s hooks to ${name}?` : `Take Hatch’s hooks out of ${name}?`,
        turnOn
          ? `Hatch adds a few lines to ${files}. When a turn starts or ends, or ${name} waits on a permission, it runs a small script that notes it for the Sessions board: the event, the session and its folder, never what you typed. Your other settings stay as they are.${tool === 'codex' ? ' Codex asks you to trust new hooks in /hooks before they run.' : ''}`
          : `Hatch takes its own lines out of ${files} and leaves the rest.`,
        turnOn ? 'Add hooks' : 'Take out',
      )
      if (!ok) return false
      if (turnOn) {
        await mkdir(dir, { recursive: true })
        await writeFile(script, hookScript(join(dir, 'events.jsonl')), { mode: 0o755 })
        await chmod(script, 0o755)
      }
      for (const c of changes) await writeIfSame(c.file, c.before, c.after)
      changed()
      return true
    },
    from,
  )

  // ---- guards: commands agents are stopped from running, and the outbound check ----

  const { readGuards } = registerGuards({ handle, from, dir, claudeHere, codexHooks: () => hookPaths('codex'), tilde, confirm, changed, readOr, writeAtomic, writeIfSame, library })

  // ---- replay tests: does a rule stop the mistake it came from? ----

  registerReplay({ handle, from, dir, home, library, confirm, changed, readOr, writeAtomic })
  registerSessionsMcp({ handle, from, dir, home, claudeHere, confirm, changed, readOr, writeAtomic })
  registerDoctor({ handle, home, claudeHere, readOr })
  registerSkills({ handle, from, home, claudeHere, confirm })
  // ---- work notes: one folder's sessions, read apart, their notes kept in a vault of their own (workNotesIpc.ts) ----

  let redeliver: () => Promise<void> = async () => {}
  const workReg = registerWorkNotes({ handle, from, dir, home, readOr, writeAtomic, changed: () => void redeliver().then(changed, () => {}), vaults, library, sealer: makeSealer, window: () => (asking && !asking.isDestroyed() ? asking : null), confirm, folders: { get: () => workFolders, set: (f) => (workFolders = f) }, exclude: excludeWork, recall: async () => {
      if ((await recallHooked()).any) await writeRecall()
    } })
  const work = workReg.work
  const notesReg = registerNotes({ handle, dir, home, library, recallOn: async () => (await recallHooked()).any, readOr, writeAtomic, changed, extra: () => work.delivered() })
  const { notesFile, notesLog } = notesReg
  redeliver = notesReg.redeliver
  void work.start().catch(() => {})

  // ---- recall at prompt time: past decisions from this repo, added to matching prompts ----

  const recallPath = join(dir, 'hatch-recall.sh')
  const recallJs = join(dir, 'hatch-recall.js')
  const recallIndex = join(dir, 'recall.json')
  const recallLog = join(dir, 'recall.jsonl')
  const briefFile = join(dir, 'brief.json')
  const briefLog = join(dir, 'brief.jsonl')
  const liveFile = join(dir, 'live.json')
  /** Each Claude Code account's settings, and Codex's hooks file when Codex is here: Codex takes the same hooks */
  const recallFiles = async () => [...(await gateFiles()), ...(await hookPaths('codex'))]
  /** Agents whose settings run the recall hook */
  const recallHooked = async () => {
    const files = await recallFiles()
    const on = await Promise.all(files.map(async (f) => hasRecallHook((await readOr(f)) ?? '')))
    const brief = await Promise.all(files.map(async (f) => hasBriefHook((await readOr(f)) ?? '')))
    return { files, any: on.some(Boolean), all: files.length > 0 && on.every(Boolean) && brief.every(Boolean) }
  }
  /** One write at a time, so turning off can't be undone by a refresh already under way */
  let recallQueue: Promise<unknown> = Promise.resolve()
  let recallGen = 0
  const queue = <T,>(fn: () => Promise<T>): Promise<T> => {
    const next = recallQueue.then(fn, fn)
    recallQueue = next.catch(() => {})
    return next
  }
  /** The decisions file and the scripts, written whole and swapped in. Skipped if recall was turned off meanwhile */
  const writeRecall = (gen = recallGen) =>
    queue(async () => {
      const l = await library()
      const decisions = await l.decisions()
      // The brief can't hold up the decisions: without it, the last one stays
      const brief = await l.brief(await readGuards()).catch(() => null)
      if (gen !== recallGen || !(await recallHooked()).any) return
      await mkdir(dir, { recursive: true })
      await writeAtomic(recallIndex, JSON.stringify(decisions))
      await chmod(recallIndex, 0o600)
      if (brief) {
        await writeAtomic(briefFile, JSON.stringify(brief))
        await chmod(briefFile, 0o600)
      }
      for (const [path, text, mode] of [[recallJs, recallScript({ index: recallIndex, log: recallLog, brief: briefFile, briefLog, live: liveFile, notes: notesFile, notesLog, folders: [], work: workFolders }), 0o644], [recallPath, nodeWrapper(process.execPath, recallJs), 0o755]] as const) {
        if ((await readOr(path)) !== text) await writeAtomic(path, text)
        await chmod(path, mode)
      }
    })
  /** Cheap: whether there's a decisions file worth keeping fresh, without starting the library */
  const recallInUse = async () => {
    for (const file of [recallIndex, briefFile]) {
      const text = await readOr(file)
      if (text && text !== '[]') return true
    }
    return false
  }
  // New, forgotten and expired decisions reach the hook every half hour while it's on
  setInterval(() => {
    void (async () => {
      if (await recallInUse()) await writeRecall()
    })().catch(() => {})
  }, 30 * 60_000).unref()
  // At launch, while the hook is on: a script written by an older Hatch is replaced now, not at the first refresh (it may not know work notes)
  void (async () => {
    if ((await recallHooked()).any) await writeRecall()
  })().catch(() => {})
  // The sessions working now, for the same hook: recent files read again every half minute while it's on.
  // The cheap check first, so the library never starts for this with the switch off
  let liveBusy = false
  setInterval(() => {
    if (liveBusy) return
    liveBusy = true
    const gen = recallGen
    void (async () => {
      if (!(await recallInUse())) return
      const l = await library()
      await l.scan(true)
      const live = await liveEntries(l.list({ limit: 200 }), (f) => l.place(f), Date.now())
      const text = JSON.stringify(live)
      // In the same line as turning off, so a look under way can't refill the file after it was emptied
      await queue(async () => {
        if (gen !== recallGen || !(await recallHooked()).any || (await readOr(liveFile)) === text) return
        await writeAtomic(liveFile, text)
        await chmod(liveFile, 0o600)
      })
    })()
      .catch(() => {})
      .finally(() => (liveBusy = false))
  }, 30_000).unref()
  let recallStatsCache: { at: number; value: RecallStats } | null = null
  handle('sessions:recall', async () => {
    const hooked = await recallHooked()
    const state: HookState = hooked.any ? 'on' : !hooked.files.length ? 'none' : process.platform === 'win32' ? 'unsupported' : 'off'
    // A newer Hatch, or Hatch moved: keep the scripts current while the hook is in
    if (hooked.any) void writeRecall().catch(() => {})
    // Reading two weeks of sessions is slow: once every few minutes is enough
    if (!recallStatsCache || Date.now() - recallStatsCache.at > 5 * 60_000) {
      const l = await library()
      const since = Date.now() - 14 * 86_400_000
      const sessions = []
      for (const sum of l.list({ limit: 1000 })) {
        if (sum.updated < since || sum.parent) continue
        const s = await l.get(sum.id)
        if (s) sessions.push(s)
      }
      let decisions: Decision[] = []
      try {
        const v: unknown = JSON.parse((await readOr(recallIndex)) ?? '[]')
        if (Array.isArray(v)) decisions = v as Decision[]
      } catch {
        // An unreadable file: nothing to match against
      }
      recallStatsCache = { at: Date.now(), value: recallStats((await readOr(recallLog)) ?? '', sessions, Date.now(), decisions) }
    }
    return { state, folders: [], missing: hooked.any && !hooked.all, ...recallStatsCache.value }
  })
  handle(
    'sessions:recall:set',
    async (on: unknown) => {
      if (process.platform === 'win32') throw new Error('Recall needs a Unix shell, so it isn’t available on Windows yet.')
      const turnOn = on === true
      const changes: { file: string; before: string; after: string }[] = []
      const files = await recallFiles()
      if (turnOn && !files.length) throw new Error('Hatch found no Claude Code or Codex settings to add the hook to.')
      for (const file of files) {
        const before = (await readOr(file)) ?? ''
        let after = before
        try {
          after = withRecallHook(before, turnOn ? recallCommand(recallPath) : null)
        } catch (e) {
          // A Codex hooks file that isn't JSON is left alone, so Claude Code still gets it
          if (!file.endsWith('hooks.json')) throw e
        }
        if (after !== before) changes.push({ file, before, after })
      }
      recallGen++
      recallStatsCache = null
      if (turnOn) {
        const ok = await confirm(
          'Remind your agents of your past decisions?',
          `When a prompt matches something you decided before in the same repo (“let’s go with…”, “always…”, a correction), Hatch adds up to three of those sentences to it, with the session they came from, marked as notes rather than orders. Only short prompts you typed count, never pastes or an agent’s words. A new session in a repo also starts with a short brief: what you asked in the last three sessions there and whether each was done, commands blocked there, and corrections you keep making. Each prompt also hears which other agent sessions are working in the same repo now and the files they changed, refreshed every half minute while Hatch is open. To work while Hatch is closed, Hatch keeps 90 days of those sentences, and the brief, in unencrypted files in its data folder that only your user can read, and refreshes them every half hour. Nothing is sent anywhere by Hatch.${changes.length ? ` Hatch adds two hooks (when a prompt is sent, and when a session starts) to ${changes.map((c) => tilde(c.file)).join(', ')}. Your other settings stay as they are.${changes.some((c) => c.file.endsWith('hooks.json')) ? ' Codex asks you to trust new hooks in /hooks before they run.' : ''}` : ''}`,
          'Turn on',
        )
        if (!ok) return false
        for (const c of changes) await writeIfSame(c.file, c.before, c.after)
        await writeRecall()
      } else {
        // Off: the decisions and the log are emptied first, then the hook comes out
        await queue(async () => {
          await writeAtomic(recallIndex, '[]')
          await writeAtomic(recallLog, '')
          await writeAtomic(briefFile, '[]')
          await writeAtomic(briefLog, '')
          await writeAtomic(liveFile, '[]')
        })
        for (const c of changes) await writeIfSame(c.file, c.before, c.after)
      }
      changed()
      return true
    },
    from,
  )

  // ---- the Stop gate: agents that say it works with nothing run go back once ----

  const gatePath = join(dir, 'hatch-gate.sh')
  const gateJs = join(dir, 'hatch-gate.js')
  const gateLog = join(dir, 'gate.jsonl')
  const gateFile = join(dir, 'gate.json')
  const gateFolders = async (): Promise<string[]> => {
    try {
      const v = (JSON.parse((await readOr(gateFile)) ?? '{}') as { folders?: unknown }).folders
      return Array.isArray(v) ? v.filter((f): f is string => typeof f === 'string' && f.startsWith('/') && f.length <= 1000).map(normalFolder).slice(0, 50) : []
    } catch {
      return []
    }
  }
  const writeGate = async (folders: string[]) => {
    await mkdir(dir, { recursive: true })
    for (const [path, text, mode] of [[gateJs, gateScript({ folders, log: gateLog }), 0o644], [gatePath, nodeWrapper(process.execPath, gateJs), 0o755]] as const) {
      if ((await readOr(path)) !== text) await writeAtomic(path, text)
      await chmod(path, mode)
    }
  }
  const gateFiles = async () => (await claudeHere()).map((d) => join(d, 'settings.json'))
  handle('sessions:gate', async () => {
    const files = await gateFiles()
    const on = files.length > 0 && (await Promise.all(files.map(async (f) => hasGateHook((await readOr(f)) ?? '')))).every(Boolean)
    const state: HookState = on ? 'on' : !files.length ? 'none' : process.platform === 'win32' ? 'unsupported' : 'off'
    // A newer Hatch may write the script differently, or live somewhere else now: keep it current while the hook is in
    if (on) await writeGate(await gateFolders())
    const since = Date.now() - 7 * 86_400_000
    const blocks = readGateLog((await readOr(gateLog)) ?? '').filter((b) => b.at >= since).slice(-50)
    const l = await library()
    const sessions = []
    for (const id of new Set(blocks.map((b) => b.session))) {
      const s = await l.get(`claude:${id}`)
      if (s) sessions.push(s)
    }
    return { state, folders: await gateFolders(), blocks: blocks.length, ...gateOutcomes(blocks, sessions) }
  })
  handle(
    'sessions:gate:set',
    async (on: unknown, folders: unknown) => {
      if (process.platform === 'win32') throw new Error('The check needs a Unix shell, so it isn’t available on Windows yet.')
      const turnOn = on === true
      const list = Array.isArray(folders) ? folders.filter((f): f is string => typeof f === 'string' && f.startsWith('/') && f.length <= 1000).map(normalFolder).slice(0, 50) : await gateFolders()
      const command = turnOn ? gateCommand(gatePath) : null
      const changes: { file: string; before: string; after: string }[] = []
      for (const file of await gateFiles()) {
        const before = (await readOr(file)) ?? ''
        const after = withGateHook(before, command)
        if (after !== before) changes.push({ file, before, after })
      }
      if (turnOn) {
        const where = list.length ? `in ${list.map(tilde).join(', ')}` : 'in every folder'
        const ok = await confirm(
          'Send agents back when they say it works without checking?',
          `When Claude Code ends a turn ${where} saying something works or tests pass, and it ran no command after its last change, Hatch sends it back once to run the check and say what it printed. Hatch notes each time on this computer, so Usage can show how often it was right.${changes.length ? ` Hatch adds one hook to ${changes.map((c) => tilde(c.file)).join(', ')}. Your other settings stay as they are.` : ''}`,
          'Turn on',
        )
        if (!ok) return false
        await writeGate(list)
        await writeAtomic(gateFile, JSON.stringify({ folders: list }))
      }
      // Turning it off only lets more through, so it needs no dialog
      for (const c of changes) await writeIfSame(c.file, c.before, c.after)
      changed()
      return true
    },
    from,
  )

  // ---- agent rules ----

  const ruleChanges = async (sections: RuleSection[]) => {
    const any = sections.some((s) => s.rules.length)
    const block = any ? renderBlock(sections, home) : null
    const out: { tool: Tool; file: string; before: string; after: string }[] = []
    for (const t of RULE_TOOLS) {
      // Only tools on this computer, and every Claude Code account
      for (const d of await toolDirs(t)) {
        const file = join(d, t === 'claude' ? 'CLAUDE.md' : 'AGENTS.md')
        const before = (await readOr(file)) ?? ''
        const after = withBlock(before, block)
        if (after !== before) out.push({ tool: t, file, before, after })
      }
    }
    return out
  }
  // Only Hatch's block of each file goes to the window, before and after
  handle('sessions:rules:preview', async (sections: unknown) => (await ruleChanges(cleanSections(sections))).map((c) => ({ tool: c.tool, file: tilde(c.file), before: ruleBlock(c.before), after: ruleBlock(c.after) })))
  handle(
    'sessions:rules:apply',
    async (sections: unknown) => {
      const clean = cleanSections(sections)
      const changes = await ruleChanges(clean)
      if (!changes.length) return 0
      // The dialog says what the agents will be told, word for word, so nothing can slip in unseen
      const lines = clean.flatMap((s) => [...(s.folder ? [`When working in ${tilde(s.folder)}:`] : clean.length > 1 ? ['Everywhere:'] : []), ...s.rules.map((r) => `• ${r}`)])
      // Every line is shown, so a long list can't hide one past the end. Past what
      // a dialog can show, nothing is written: the window says to trim the note.
      if (shownLines(lines) > MAX_SHOWN_LINES) return -2
      const ok = await confirm(
        `Give your agents these rules?`,
        `${lines.join('\n')}\n\nThey go into ${changes.map((c) => tilde(c.file)).join(', ')}, between Hatch’s markers. The rest of each file stays as it is.`,
        'Update',
      )
      if (!ok) return -1
      for (const c of changes) await writeIfSame(c.file, c.before, c.after)
      return changes.length
    },
    from,
  )
  handle(
    'sessions:clear',
    async () => {
      if (!(await confirm('Delete Hatch’s copy of every session?', 'Hatch also forgets which folders you included, so it reads nothing until you choose again. Each tool’s own files are left as they are. Sessions they have already deleted can’t be brought back.', 'Delete copies'))) return false
      const l = await library()
      await l.clear()
      // The work folder stays out of the personal library, and its own copies go too
      if (workFolders.length) await excludeWork(l, workFolders)
      await workReg.dropLibrary()
      void work.look().catch(() => {})
      if (await recallInUse()) await writeRecall()
      return true
    },
    from,
  )

  return {
    shown: (folder) => shownRoots.has(folder),
    stop() {
      stopReplay()
      if (hot) clearInterval(hot)
      if (full) clearInterval(full)
      void starting?.then((l) => l.stop()).catch(() => {})
      workReg.stop()
    },
  }
}
