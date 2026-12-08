import { started } from './started.ts'
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, screen, session, shell } from 'electron'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, extname, isAbsolute, join, normalize, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { NodeFileSystem } from '@hatch/vault/node'
import { safeAppLink } from '@hatch/ai/sendTo'
import { watchProcess } from '@hatch/errors/node'
import { registerAi } from './ai.ts'
import { registerLocal } from './localIpc.ts'
import { registerSessions } from './sessions.ts'
import { type CaptureSettings, registerCapture } from './capture.ts'
import { cleanVaults, forgotten, renamed, type SavedVault, withVault } from './vaults.ts'
import { type Bounds, MIN_HEIGHT, MIN_WIDTH, openingBounds } from './windowState.ts'
import { hiddenByClose, sendPendingLink, setLinkWindow, show as showWindow, takeLinks } from './links.ts'

const isMac = process.platform === 'darwin'
/** Quitting (Cmd+Q, Quit in the Dock, logging out), not just closing a window */
let quitting = false
app.on('before-quit', () => {
  quitting = true
})

/**
 * HATCH_PERF=<folder>: a timing run for scripts/desktop-budget.py. The app
 * uses a throwaway profile in that folder, prints when its parts were ready
 * and how much memory it holds once settled, then quits.
 */
const perf = process.env.HATCH_PERF && isAbsolute(process.env.HATCH_PERF) ? process.env.HATCH_PERF : ''
const mainLoaded = performance.now()
if (perf) app.setPath('userData', perf)

/**
 * The app is served from hatch://app/ instead of file://. A real origin lets
 * community plugins run in sandboxed frames (file:// can't load their
 * runtime), and keeps the app off the local file system's origin.
 * codeCache lets Chromium keep the compiled scripts between launches, as it
 * does for websites, so the window doesn't compile the app from scratch each time.
 */
const APP = 'hatch://app/'
protocol.registerSchemesAsPrivileged([{ scheme: 'hatch', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }])
function serveApp() {
  const root = normalize(join(__dirname, '../dist'))
  protocol.handle('hatch', (req) => {
    const url = new URL(req.url)
    const file = normalize(join(root, decodeURIComponent(url.pathname)))
    if (url.host !== 'app' || !(file === root || file.startsWith(root + sep))) return new Response('Not found', { status: 404 })
    return net.fetch(pathToFileURL(file).href).then((res) => {
      if (!/(plugin-frame(-net)?|site-preview)\.html$/.test(file)) return res
      // Plugin pages and the site preview only ever load sandboxed, inside the app
      const headers = new Headers(res.headers)
      headers.set('content-security-policy', "sandbox allow-scripts; frame-ancestors 'self'")
      return new Response(res.body, { status: res.status, headers })
    })
  })
}
/**
 * Web permissions are off unless Hatch uses them: copying text, and full
 * screen for presenting and video embeds. Everything else (camera,
 * microphone, location, notifications, reading the clipboard) is denied, so
 * a note, an embed or a plugin can't ask for it. Copying is allowed only from
 * the app's own pages, never from a plugin frame or an embed.
 */
function allowedPermission(permission: string, origin: string): boolean {
  if (permission === 'fullscreen') return true
  if (permission === 'clipboard-sanitized-write') return origin === APP || origin === APP.slice(0, -1) || origin.startsWith(APP)
  return false
}
app.on('session-created', (s) => {
  s.setPermissionRequestHandler((_wc, permission, done, details) => done(allowedPermission(permission, details.requestingUrl ?? '')))
  s.setPermissionCheckHandler((_wc, permission, origin) => allowedPermission(permission, origin))
})

const settingsPath = () => join(app.getPath('userData'), 'hatch.json')

interface Settings {
  vault?: string
  /** Vaults to switch between, each with the name the person gave it (vaults.ts) */
  vaults?: SavedVault[]
  /** Set to false (Settings, Privacy) to stop checking for new versions */
  autoUpdate?: boolean
  /** Crash reports from this process. Off until the person turns them on in Settings, Privacy */
  crashReports?: boolean
  bounds?: Bounds
  /** The app build whose compiled scripts are in the code cache */
  build?: string
  /** Quick capture from any app (capture.ts) */
  capture?: CaptureSettings
}
function readSettings(): Settings {
  try {
    return JSON.parse(readFileSync(settingsPath(), 'utf8')) as Settings
  } catch {
    return {}
  }
}
function writeSettings(patch: Settings) {
  writeFileSync(settingsPath(), JSON.stringify({ ...readSettings(), ...patch }, null, 2))
}

// Crash reports from this process, when the build sets VITE_HATCH_ERROR_DSN (build-main.ts bakes it in, see docs/errors.md)
// and the person turned them on in Settings, Privacy. Turning them off there stops them at once
let crashReports = readSettings().crashReports === true
watchProcess({
  dsn: process.env.HATCH_ERROR_DSN,
  enabled: () => crashReports,
  runtime: 'desktop-main',
  release: process.env.HATCH_RELEASE || app.getVersion(),
  environment: app.isPackaged ? 'production' : 'development',
  exit: false,
})

const WELCOME = `# Welcome to Hatch

This is your vault: a plain folder of Markdown files. Open an existing Obsidian vault from the sidebar, or start writing here.
`

/** The vault made on this launch, the first time the app opened. The window offers kits to start from */
let madeVault = ''

function defaultVault(): string {
  const dir = join(app.getPath('documents'), 'Hatch')
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'Welcome.md'), WELCOME)
    madeVault = dir
  }
  return dir
}

let vaultPath = process.env.HATCH_VAULT || readSettings().vault || ''
/** Every vault opened this session. File calls name theirs; unknown ones are refused. */
const opened = new Map<string, NodeFileSystem>()
const fsFor = (vault: unknown) => {
  const fs = typeof vault === 'string' ? opened.get(vault) : undefined
  if (!fs) throw new Error('Vault is not open')
  return fs
}

function setVault(path: string) {
  vaultPath = path
  if (!opened.has(path)) opened.set(path, new NodeFileSystem(path))
  if (!process.env.HATCH_VAULT) writeSettings({ vault: path, vaults: withVault(savedVaults(), path) })
}

/** The vaults in the list, the open one always among them */
const savedVaults = () => withVault(cleanVaults(readSettings().vaults), vaultPath)
const isFolder = (path: string) => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function registerIpc() {
  // Only our own bundled page may call the file API
  const appUrl = APP + 'index.html'
  // Only the app's own top frame: never a plugin frame, even one that navigated to index.html
  const trusted = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => !!e.senderFrame && e.senderFrame === e.sender.mainFrame && e.senderFrame.url.split('#')[0]!.split('?')[0] === appUrl
  const handle = <A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R> | R, event?: (e: Electron.IpcMainInvokeEvent) => void) =>
    ipcMain.handle(name, (e, ...args) => {
      if (!trusted(e)) throw new Error('Untrusted sender')
      event?.(e)
      return fn(...(args as A))
    })

  handle('fs:list', (v: string, under?: string) => fsFor(v).list(typeof under === 'string' ? under : undefined))
  handle('fs:readText', (v: string, p: string) => fsFor(v).readText(p))
  handle('fs:writeText', (v: string, p: string, t: string) => fsFor(v).writeText(p, t))
  handle('fs:readBinary', (v: string, p: string) => fsFor(v).readBinary(p))
  handle('fs:writeBinary', (v: string, p: string, d: Uint8Array) => fsFor(v).writeBinary(p, d))
  handle('fs:exists', (v: string, p: string) => fsFor(v).exists(p))
  handle('fs:mkdir', (v: string, p: string) => fsFor(v).mkdir(p))
  handle('fs:remove', (v: string, p: string) => fsFor(v).remove(p))
  handle('fs:removeDir', (v: string, p: string) => fsFor(v).removeDir(p))
  handle('fs:rename', (v: string, a: string, b: string) => fsFor(v).rename(a, b))
  // A vault's name is its folder's: notes keep device state under it. The name the person gives it (vault:list) is only shown
  handle('vault:current', () => ({ name: basename(vaultPath), path: vaultPath, fresh: !!madeVault && vaultPath === madeVault }))
  // The list of vaults to switch between. The window only ever opens a folder already in it:
  // folders get in through the system's own folder dialog (vault:pick), never by a path the window names
  handle('vault:list', () => savedVaults().map((v) => ({ ...v, open: v.path === vaultPath, missing: !isFolder(v.path) })))
  handle('vault:open', (path: unknown) => {
    const v = savedVaults().find((s) => s.path === path)
    if (!v) throw new Error('That vault is not in the list')
    if (!isFolder(v.path)) throw new Error(`"${v.name}" is not there anymore. It may have been moved or renamed`)
    setVault(v.path)
    return { name: basename(v.path), path: v.path }
  })
  handle('vault:rename', (path: unknown, name: unknown) => {
    if (typeof path !== 'string') throw new Error('That vault is not in the list')
    writeSettings({ vaults: renamed(savedVaults(), path, name) })
  })
  handle('vault:forget', (path: unknown) => {
    if (typeof path !== 'string') throw new Error('That vault is not in the list')
    writeSettings({ vaults: forgotten(savedVaults(), path, vaultPath) })
  })
  handle('vault:pick', async () => {
    const win = BrowserWindow.getFocusedWindow()
    // Start in Documents. Without a defaultPath, Electron 43+ opens in Downloads
    const r = await dialog.showOpenDialog(win!, { title: 'Open vault', defaultPath: app.getPath('documents'), properties: ['openDirectory', 'createDirectory'] })
    if (r.canceled || !r.filePaths[0]) return null
    setVault(r.filePaths[0])
    return { name: basename(vaultPath), path: vaultPath }
  })
  handle('export:save', async (name: string, data: Uint8Array) => {
    const file = await askWhereToSave(name)
    if (!file) return false
    writeFileSync(file, data)
    return true
  })
  handle('export:pdf', async (name: string, html: string) => {
    if (typeof html !== 'string' || html.length > 200_000_000) throw new Error('Nothing to print')
    const file = await askWhereToSave(name)
    if (!file) return false
    writeFileSync(file, await htmlToPdf(html))
    return true
  })
  // Chat: local agents and API keys. Agents only start in a vault this session opened
  const ai = registerAi(handle, (vault) => opened.has(vault))
  // Plugins' commands and keys on this computer: checked against the manifest in the open vault, approved in main's own dialog
  registerLocal(handle, () => {
    const fs = vaultPath ? opened.get(vaultPath) : undefined
    return fs ? { path: vaultPath, fs } : null
  })
  // Settings, Privacy: what the app sends on its own. Crash reports change at once, update checks at the next start
  ipcMain.on('privacy:start', (e) => {
    e.returnValue = trusted(e) && crashReports
  })
  handle('privacy:get', () => {
    const s = readSettings()
    return { crashReports: s.crashReports === true, updates: s.autoUpdate !== false }
  })
  handle('privacy:set', (patch: unknown) => {
    const p = (patch ?? {}) as Record<string, unknown>
    writeSettings({ ...(typeof p.crashReports === 'boolean' ? { crashReports: p.crashReports } : {}), ...(typeof p.updates === 'boolean' ? { autoUpdate: p.updates } : {}) })
    if (typeof p.crashReports === 'boolean') crashReports = p.crashReports
  })
  // Quick capture: a shortcut in any app, saved to the open vault's Inbox note
  quickCapture = registerCapture({
    handle,
    appUrl: APP,
    vault: () => {
      const fs = opened.get(vaultPath)
      return fs ? { path: vaultPath, fs } : undefined
    },
    read: () => readSettings().capture ?? {},
    write: (c) => writeSettings({ capture: c }),
    mainWindow: () => mainWindow,
  })
  // Sessions: what coding agents on this computer did, for the Sessions view
  const sessions = registerSessions(handle, () => [...opened.keys()])
  app.on('before-quit', () => {
    ai.stop()
    sessions.stop()
  })
  ipcMain.on('open-external', (e, url: string) => {
    if (trusted(e) && typeof url === 'string' && /^(https?:\/\/|mailto:)/.test(url)) void shell.openExternal(url)
  })
  // Send to AI and Continue in: an assistant's app with a prompt waiting in it. Only the links Hatch knows, and a folder only when it is a vault this app opened or the worktree of a session the Sessions view showed
  ipcMain.on('open-app', (e, url: unknown) => {
    if (!trusted(e)) return
    const link = safeAppLink(url, (folder) => opened.has(folder) || sessions.shown(folder))
    // Rebuilt from its parts: only the known parameters, encoded, reach the system
    if (link) void shell.openExternal(link)
    else console.error('[hatch] refused an assistant link')
  })
}

/** A save dialog for an export, starting in Documents. Null when cancelled */
async function askWhereToSave(name: unknown): Promise<string | null> {
  const safe =
    basename(typeof name === 'string' ? name : '')
      .replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ')
      .trim() || 'Note'
  const ext = extname(safe).slice(1).toLowerCase()
  const options = { defaultPath: join(app.getPath('documents'), safe), filters: ext ? [{ name: ext === 'pdf' ? 'PDF' : ext === 'docx' ? 'Word document' : ext.toUpperCase(), extensions: [ext] }] : [] }
  const win = BrowserWindow.getFocusedWindow()
  const r = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  return r.canceled || !r.filePath ? null : r.filePath
}

/**
 * Print a finished page to PDF in a hidden window. The page comes from the
 * app with everything inside it. It runs no scripts and gets no preload.
 * A page that never finishes loading (a picture on a server that doesn't
 * answer) is given up on, so the app can say so and offer the print dialog.
 */
const PDF_TIMEOUT_MS = 30_000

async function htmlToPdf(html: string): Promise<Buffer> {
  const dir = mkdtempSync(join(tmpdir(), 'hatch-export-'))
  const page = join(dir, 'note.html')
  writeFileSync(page, html)
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 1200,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'hatch-export' },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Stop whatever is still loading. Destroying the window in `finally` ends the rest
      if (!win.isDestroyed()) win.webContents.stop()
      reject(new Error('The PDF took too long to make. A picture in the note may not be loading.'))
    }, PDF_TIMEOUT_MS)
  })
  const print = async () => {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    // The app never navigates away. A mailto: link (emailing a candidate) goes to the mail app.
    win.webContents.on('will-navigate', (e, url) => {
      e.preventDefault()
      if (/^mailto:/i.test(url)) void shell.openExternal(url)
    })
    // Resolves once the page and its pictures have loaded
    await win.loadFile(page)
    // Letter where it's the usual paper, A4 everywhere else
    const letter = ['US', 'CA', 'MX', 'PH', 'CL', 'CO'].includes(app.getLocaleCountryCode())
    return await win.webContents.printToPDF({ pageSize: letter ? 'Letter' : 'A4', printBackground: true, preferCSSPageSize: true })
  }
  const work = print()
  // After a timeout the stopped load rejects too, with nobody waiting for it
  work.catch(() => {})
  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
    if (!win.isDestroyed()) win.destroy()
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Quick capture (capture.ts), once the app is ready */
let quickCapture: ReturnType<typeof registerCapture> | null = null

/** The app's window. On a Mac closing it only hides it, so it comes back at once */
let mainWindow: BrowserWindow | null = null

function createWindow() {
  const bounds = openingBounds(
    readSettings().bounds,
    screen.getAllDisplays().map((d) => d.workArea),
    screen.getPrimaryDisplay().workArea,
  )
  const shot = process.env.HATCH_SCREENSHOT
  const win = new BrowserWindow({
    ...(shot ? { width: 1360, height: 860 } : bounds),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#111113' : '#ffffff',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    // Centered in the 52px top bar (see .is-desktop.os-mac in packages/app/src/styles/37-desktop.css)
    trafficLightPosition: { x: 19, y: 19 },
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: true,
      // Chromium's own PDF viewer, so attached PDFs (resumes) open inside the app. No other plugins exist.
      plugins: true,
    },
  })

  // Links open in the system browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // The app never navigates away. A mailto: link (emailing a candidate) goes to the mail app.
  win.webContents.on('will-navigate', (e, url) => {
    e.preventDefault()
    if (/^mailto:/i.test(url)) void shell.openExternal(url)
  })
  // Notes don't need peer-to-peer networking; keep WebRTC off the local network
  win.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
  // Plugin frames may load their own page once; any later navigation is cancelled
  win.webContents.on('will-frame-navigate', (e) => {
    if (!e.isMainFrame && e.frame && e.frame.url && e.frame.url !== 'about:blank') e.preventDefault()
  })

  // Show the window once the app has painted with its vault open, so it never shows a blank or half-built frame.
  // A renderer that never says so (it failed to start) still shows, a moment later.
  let fallback: ReturnType<typeof setTimeout> | undefined
  const show = () => {
    clearTimeout(fallback)
    ipcMain.removeListener('hatch:shown', onShown)
    if (!win.isDestroyed() && !win.isVisible()) win.show()
    if (perf) reportPerf()
  }
  const onShown = (e: Electron.IpcMainEvent) => e.sender === win.webContents && show()
  ipcMain.on('hatch:shown', onShown)
  setLinkWindow(win)
  mainWindow = win
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null
    // The capture box is hidden, not closed: on Windows and Linux it would keep the app running with no window
    if (!isMac) quickCapture?.close()
  })
  win.webContents.on('did-finish-load', () => sendPendingLink(win))
  win.once('ready-to-show', () => {
    fallback = setTimeout(show, 2000)
  })
  win.on('closed', () => {
    clearTimeout(fallback)
    ipcMain.removeListener('hatch:shown', onShown)
  })
  // Full screen hides the Mac's window buttons: the page gives their room back
  const fullScreen = () => win.webContents.send('hatch:fullscreen', win.isFullScreen())
  win.on('enter-full-screen', fullScreen)
  win.on('leave-full-screen', fullScreen)
  win.webContents.on('did-finish-load', fullScreen)
  // Let the renderer finish saving before the window goes away (max 3s)
  let closing = false
  win.on('close', (e) => {
    if (!shot && !perf) writeSettings({ bounds: win.getNormalBounds() })
    if (shot || perf) return
    e.preventDefault()
    // Already saving to close (a second Cmd+Q or click): that close finishes it
    if (closing) return
    // A Mac app stays open when its window closes. Hide the window with the vault still loaded,
    // so opening Hatch again (the Dock icon, a hatch:// link) shows it at once. Edits save as usual while hidden
    if (isMac && !quitting) {
      hiddenByClose.add(win)
      if (win.isFullScreen()) {
        // Shown again while leaving full screen (show() took it out of the set): it stays shown
        win.once('leave-full-screen', () => !win.isDestroyed() && hiddenByClose.has(win) && win.hide())
        win.setFullScreen(false)
      } else win.hide()
      return
    }
    closing = true
    const done = () => {
      clearTimeout(timer)
      ipcMain.removeListener('hatch:close-ready', onReady)
      if (!win.isDestroyed()) win.destroy()
      // Holding the close back to save cancelled the quit: quit again now the note is on disk.
      // Without this, Cmd+Q on a Mac saved and closed the window but left Hatch running
      if (quitting) app.quit()
    }
    const onReady = (ev: Electron.IpcMainEvent) => ev.sender === win.webContents && done()
    const timer = setTimeout(done, 3000)
    ipcMain.on('hatch:close-ready', onReady)
    win.webContents.send('hatch:before-close')
  })

  // Screenshot runs expose the store for scripted checks
  void win.loadURL(APP + 'index.html' + (shot ? '?e2e' : ''))

  if (shot) {
    win.webContents.on('console-message', (e) => {
      const { level, message } = e as unknown as { level: string; message: string }
      if (level === 'error' || level === 'warning') console.error(`[renderer] ${message}`)
    })
    const capture = async () => {
      await new Promise((r) => {
        setTimeout(r, Number(process.env.HATCH_SCREENSHOT_DELAY ?? 1500))
      })
      if (process.env.HATCH_EVAL) console.log('[eval]', await win.webContents.executeJavaScript(process.env.HATCH_EVAL))
      const img = await win.webContents.capturePage()
      writeFileSync(shot, img.toPNG())
      app.quit()
    }
    // A failed capture ends the run with an error instead of leaving the window open forever
    win.webContents.once('did-finish-load', () => {
      capture().catch((error: unknown) => {
        console.error('[hatch] screenshot failed:', error)
        app.exit(1)
      })
    })
  }
}

let readyAt = 0
/** The timing run's report: milliseconds since the process started, and memory in MB across every Hatch process */
function reportPerf() {
  const shown = performance.now()
  setTimeout(() => {
    const metrics = app.getAppMetrics()
    const mb = (kb: number) => Math.round(kb / 1024)
    const byType: Record<string, number> = {}
    for (const m of metrics) byType[m.type] = (byType[m.type] ?? 0) + mb(m.memory.workingSetSize)
    const memory = mb(metrics.reduce((sum, m) => sum + m.memory.workingSetSize, 0))
    console.log('[perf] ' + JSON.stringify({ code: Math.round(started), main: Math.round(mainLoaded), ready: Math.round(readyAt), shown: Math.round(shown), memory, byType }))
    app.quit()
  }, 3000)
}

/**
 * Installed builds look for a new version at start and every few hours. It
 * downloads in the background and installs when the app quits, so nothing
 * interrupts writing. Development builds and HATCH_NO_UPDATES skip it.
 */
async function checkForUpdates() {
  if (!app.isPackaged || perf || process.env.HATCH_NO_UPDATES || readSettings().autoUpdate === false) return
  // Loaded only when it's used, once the window is up: loading it at start took about 40 ms of every launch
  const { autoUpdater } = await import('electron-updater')
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.on('error', (e) => console.warn('[hatch] update check failed:', e?.message ?? e))
  const check = () => void autoUpdater.checkForUpdatesAndNotify().catch(() => {})
  check()
  setInterval(check, 6 * 60 * 60 * 1000).unref()
}

async function start() {
  // Another Hatch is running: it opens the link this launch carried, and this one goes.
  // Screenshot and timing runs never take hatch:// links from the installed app
  if (!process.env.HATCH_SCREENSHOT && !perf && !takeLinks(createWindow)) {
    app.quit()
    return
  }
  await app.whenReady()
  readyAt = performance.now()
  // The code cache is kept by address, and boot.js and the plugin frame keep theirs from build to build
  // (other scripts have the content's hash in their names, which index.html lists), so a new build
  // starts with an empty cache instead of trusting compiled code from the old one
  const hash = createHash('sha1')
  for (const file of ['index.html', 'boot.js', 'plugin-frame.js']) hash.update(readFileSync(join(__dirname, '../dist', file)))
  const build = `${app.getVersion()}:${hash.digest('hex')}`
  if (readSettings().build !== build) {
    await session.defaultSession.clearCodeCaches({})
    writeSettings({ build })
  }
  serveApp()
  // The last vault may have moved: open the first one in the list that's still there before making a new one
  setVault((vaultPath && isFolder(vaultPath) ? vaultPath : savedVaults().find((v) => isFolder(v.path))?.path) || defaultVault())
  registerIpc()
  createWindow()
  // A few seconds in, so the update check never competes with opening the window
  setTimeout(() => void checkForUpdates().catch((e: unknown) => console.warn('[hatch] update check failed:', e)), 5000).unref()
  app.on('activate', () => {
    // A window still opening shows itself once it has painted
    if (mainWindow && !mainWindow.isDestroyed()) showWindow(mainWindow)
    else createWindow()
  })
}

// Without this a failed start leaves Hatch running with no window and no message
start().catch((error: unknown) => {
  dialog.showErrorBox('Hatch could not start', error instanceof Error ? error.message : String(error))
  app.exit(1)
})

app.on('window-all-closed', () => {
  if (!isMac) app.quit()
})
