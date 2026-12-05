import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, nativeTheme, screen } from 'electron'
import { join } from 'node:path'
import type { NodeFileSystem } from '@hatch/vault/node'
import { addCapture, addSection, CAPTURE_HOTKEY, CAPTURE_MAX, CAPTURE_NOTE, isLocked, sectionCommand, toAccelerator } from './captureText.ts'

/**
 * Quick capture: a shortcut that works in any app opens a small box over
 * whatever is on screen. What's typed (or just copied) goes to the vault's
 * Inbox note as a task, under the section picked with `# Name`. Escape puts
 * the box away and the app you were in comes back.
 *
 * The box is its own window and page (capture.html) with its own preload:
 * it can save one capture and hide itself, nothing else. Main writes the
 * note, so the box never reaches the vault's files.
 */

export interface CaptureSettings {
  /** Off: the shortcut is let go. On unless the person turns it off */
  on?: boolean
  /** As Hatch writes hotkeys ("Alt-Shift-Space") */
  hotkey?: string
  /** The section new captures go to in each vault (by its folder), chosen with `# Name` */
  sections?: Record<string, string>
}

export interface CaptureState {
  on: boolean
  hotkey: string
  /** The shortcut couldn't be taken: another app holds it */
  taken: boolean
  /** The one it comes with */
  defaultHotkey: string
}

/**
 * Clipboard types password managers and other apps set on what shouldn't be
 * kept (nspasteboard.org, and Windows' clipboard history opt-out). Text marked
 * this way is never offered in the box.
 */
const PRIVATE_CLIPS = ['org.nspasteboard.ConcealedType', 'org.nspasteboard.TransientType', 'ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory']

async function privateClip(): Promise<boolean> {
  const has = (f: string) => clipboard.has(`electron application/osclipboard;format="${f}"`).catch(() => false)
  return (await Promise.all(PRIVATE_CLIPS.map((f) => has(f)))).some(Boolean)
}

export function registerCapture(ctx: {
  handle: <A extends unknown[], R>(name: string, fn: (...a: A) => Promise<R> | R) => void
  appUrl: string
  /** The open vault's folder and files */
  vault: () => { path: string; fs: NodeFileSystem } | undefined
  read: () => CaptureSettings
  write: (s: CaptureSettings) => void
  /** The main window, when it's open */
  mainWindow: () => BrowserWindow | null
}) {
  const page = ctx.appUrl + 'capture.html'
  let win: BrowserWindow | null = null
  let held = ''
  let taken = false
  /** The clipboard when the box last opened: offered again only once something new is copied */
  let lastClip = ''
  void clipboard.readText().then(
    (t) => (lastClip = t),
    () => {},
  )
  /** Whether another app was in front when the box opened, so hiding hands focus back to it */
  let fromElsewhere = false
  let opening: Promise<void> | null = null

  const settings = () => ctx.read()
  const hotkey = () => settings().hotkey || CAPTURE_HOTKEY

  function bind(): boolean {
    if (held) globalShortcut.unregister(held)
    held = ''
    taken = false
    if (settings().on === false) return true
    const acc = toAccelerator(hotkey())
    if (!acc) return false
    try {
      if (globalShortcut.register(acc, toggle)) held = acc
      else taken = true
    } catch {
      taken = true
    }
    return !taken
  }

  function make(): BrowserWindow {
    const w = new BrowserWindow({
      width: 460,
      height: 168,
      show: false,
      frame: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#18181b' : '#ffffff',
      ...(process.platform === 'darwin' ? { type: 'panel', roundedCorners: true } : {}),
      webPreferences: {
        preload: join(__dirname, 'capturePreload.cjs'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        spellcheck: true,
      },
    })
    // Over full-screen apps too, on every desktop. Without skipTransformProcessType a Mac app loses its Dock icon and menu bar
    w.setAlwaysOnTop(true, 'floating')
    w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true })
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    w.webContents.on('will-navigate', (e) => e.preventDefault())
    // Clicking somewhere else puts it away, like Spotlight
    w.on('blur', () => {
      if (w.isVisible()) hide(false)
    })
    w.on('closed', () => {
      win = null
    })
    void w.loadURL(page)
    return w
  }

  async function open() {
    const clip = await clipboard.readText().catch(() => '')
    const offer = clip && clip !== lastClip && clip.length <= CAPTURE_MAX && !(await privateClip()) ? clip : ''
    lastClip = clip
    win ??= make()
    const w = win
    if (w.isDestroyed()) return
    fromElsewhere = !BrowserWindow.getFocusedWindow()
    // The frame's color follows the system, in case it changed since the box was made
    w.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#18181b' : '#ffffff')
    // On the screen the pointer is on, a third of the way down, like Spotlight
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    const [width, height] = w.getSize() as [number, number]
    w.setPosition(Math.round(area.x + (area.width - width) / 2), Math.round(area.y + area.height / 4 - height / 2))
    const v = ctx.vault()
    const send = () => !w.isDestroyed() && w.webContents.send('capture:open', { text: offer, section: (v && settings().sections?.[v.path]) ?? '' })
    if (w.webContents.isLoading()) w.webContents.once('did-finish-load', send)
    else send()
    w.show()
    w.focus()
  }

  /** Open the box. A second press while it's opening waits for the first */
  function show(): Promise<void> {
    opening ??= open().finally(() => (opening = null))
    return opening
  }

  /** Put the box away. From Escape or a save, the app you were in comes back */
  function hide(handBack: boolean) {
    if (!win || win.isDestroyed() || !win.isVisible()) return
    win.hide()
    // macOS keeps Hatch in front after its last visible window goes: hiding the app hands focus back.
    // Only when the app has nothing else on screen, so its own window never vanishes with the box
    const main = ctx.mainWindow()
    if (handBack && fromElsewhere && process.platform === 'darwin' && !(main && !main.isDestroyed() && main.isVisible())) app.hide()
  }

  function toggle() {
    if (win && !win.isDestroyed() && win.isVisible() && win.isFocused()) hide(true)
    else void show()
  }

  /**
   * Ask the main window to save what's being typed in `path` first, so the
   * capture is written on top of it and the window then takes the new text
   * (see onBeforeFileChange in the preload). Gives up after a second.
   */
  let asks = 0
  function settle(path: string): Promise<void> {
    const main = ctx.mainWindow()
    if (!main || main.isDestroyed() || main.webContents.isLoading()) return Promise.resolve()
    const id = ++asks
    return new Promise((done) => {
      const finish = () => {
        clearTimeout(timer)
        ipcMain.removeListener('vault:ready', onReady)
        done()
      }
      const onReady = (e: Electron.IpcMainEvent, got: unknown) => {
        if (e.sender === main.webContents && got === id) finish()
      }
      const timer = setTimeout(finish, 1000)
      ipcMain.on('vault:ready', onReady)
      main.webContents.send('vault:will-change', path, id)
    })
  }
  const changed = (path: string) => {
    const main = ctx.mainWindow()
    if (main && !main.isDestroyed()) main.webContents.send('vault:changed', path)
  }

  const fromBox = (e: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) =>
    !!win && !win.isDestroyed() && e.sender === win.webContents && e.senderFrame === e.sender.mainFrame && e.senderFrame.url.split(/[?#]/)[0] === page

  /** One capture at a time, so two quick saves never read the same note */
  let writing: Promise<unknown> = Promise.resolve()
  ipcMain.handle('capture:save', (e, text: unknown) => {
    if (!fromBox(e)) throw new Error('Untrusted sender')
    if (typeof text !== 'string' || !text.trim()) return { ok: false }
    if (text.length > CAPTURE_MAX) throw new Error('That capture is too long to keep')
    const run = writing.then(() => save(text))
    writing = run.catch(() => {})
    return run
  })
  async function save(text: string) {
    const v = ctx.vault()
    if (!v) throw new Error('Open a vault in Hatch first')
    const s = settings()
    await settle(CAPTURE_NOTE)
    const note = (await v.fs.exists(CAPTURE_NOTE)) ? await v.fs.readText(CAPTURE_NOTE) : null
    if (isLocked(note)) throw new Error('Inbox is locked. Unlock it in Hatch to capture to it')
    const name = sectionCommand(text)
    if (name !== undefined) {
      // `# Name`: captures go there from now on. `#` alone: back to the top part of the note
      const sections = { ...s.sections }
      if (name) sections[v.path] = name
      else delete sections[v.path]
      ctx.write({ ...s, sections })
      const next = name ? addSection(note, name) : null
      if (next !== null) {
        await v.fs.writeText(CAPTURE_NOTE, next)
        changed(CAPTURE_NOTE)
      }
      return { ok: true, section: name ?? '' }
    }
    await v.fs.writeText(CAPTURE_NOTE, addCapture(note, text, s.sections?.[v.path]))
    changed(CAPTURE_NOTE)
    return { ok: true }
  }
  ipcMain.on('capture:hide', (e) => {
    if (fromBox(e)) hide(true)
  })

  // Settings, Hotkeys: the shortcut, from the main window only
  const state = (): CaptureState => ({ on: settings().on !== false, hotkey: hotkey(), taken, defaultHotkey: CAPTURE_HOTKEY })
  ctx.handle('capture:get', () => state())
  // The command in the app's palette
  ctx.handle('capture:open', () => show())
  ctx.handle('capture:set', (patch: unknown) => {
    const p = (patch ?? {}) as Record<string, unknown>
    const s = settings()
    const next: CaptureSettings = { ...s }
    if (typeof p.on === 'boolean') next.on = p.on
    if (p.hotkey === null) delete next.hotkey
    else if (typeof p.hotkey === 'string') {
      if (!toAccelerator(p.hotkey)) throw new Error('Use two of ⌘, Ctrl, ⌥ and Shift with a key, so other apps keep their shortcuts')
      next.hotkey = p.hotkey
    }
    ctx.write(next)
    if (!bind() && 'hotkey' in p) {
      // Another app has the new one: keep the old shortcut, and say so
      const back = { ...next }
      if (s.hotkey) back.hotkey = s.hotkey
      else delete back.hotkey
      ctx.write(back)
      bind()
      return { ...state(), taken: true }
    }
    return state()
  })

  app.on('will-quit', () => globalShortcut.unregisterAll())
  bind()

  return {
    /** The app's window closed for good (Windows and Linux): the box goes too, so the app can quit */
    close() {
      if (win && !win.isDestroyed()) win.destroy()
      win = null
    },
  }
}
