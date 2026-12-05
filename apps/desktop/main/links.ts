import { resolve } from 'node:path'
import { app, BrowserWindow } from 'electron'

/**
 * Deep links: `hatch://open/Reading/Red-Rising` opens that note in Hatch,
 * from a browser, another app or the terminal. The OS hands the link to the
 * running app (macOS: `open-url`, Windows and Linux: a second launch whose
 * arguments hold it), and the window opens it like a link inside the app.
 *
 * Only `hatch://open/...` is taken, and only as an address to show: the
 * window reads it the same way it reads its own address, so a link can open
 * a note or a settings page, never write anything. `hatch://app/` stays the
 * app's own origin and is never a link.
 */
const PREFIX = 'hatch://open/'
const MAX = 4096

/** The link, if it's one of ours */
function linkFrom(value: unknown): string | null {
  return typeof value === 'string' && value.length <= MAX && value.startsWith(PREFIX) ? value : null
}

let pending: string | null = null
let main: BrowserWindow | null = null
let makeWindow: (() => void) | null = null

/** The app's window, so links never go to a hidden helper window (the PDF export) */
export function setLinkWindow(win: BrowserWindow) {
  main = win
  win.on('closed', () => {
    if (main === win) main = null
  })
}

/** Windows closed on a Mac, which are only hidden (see main.ts). A window that hasn't shown yet is not in here, so a link never shows it half-built */
export const hiddenByClose = new WeakSet<BrowserWindow>()

/** Bring the app's window forward, showing it again if it was closed on a Mac */
export function show(win: BrowserWindow) {
  if (hiddenByClose.delete(win)) win.show()
  if (win.isMinimized()) win.restore()
  win.focus()
}

function deliver(url: string) {
  const win = main && !main.isDestroyed() ? main : null
  if (!win || win.webContents.isLoading()) {
    // Opened before the window is up (or with every window closed on macOS): it goes once the page has loaded
    pending = url
    if (!win && app.isReady()) makeWindow?.()
    return
  }
  show(win)
  win.webContents.send('hatch:open-link', url)
}

/**
 * Call before `app.whenReady()`, with the function that opens the app's
 * window. Returns false when another Hatch is already running: it got the
 * link (if any), and this one should quit.
 */
export function takeLinks(open: () => void): boolean {
  makeWindow = open
  // A Hatch started for another vault (HATCH_VAULT) runs on its own, as before
  if (!process.env.HATCH_VAULT && !app.requestSingleInstanceLock()) return false
  // Only an installed Hatch takes hatch:// links. A development run would take them from it (HATCH_DEV_LINKS=1 to try them)
  if (app.isPackaged) app.setAsDefaultProtocolClient('hatch')
  else if (process.env.HATCH_DEV_LINKS === '1' && process.argv[1]) app.setAsDefaultProtocolClient('hatch', process.execPath, [resolve(process.argv[1])])
  app.on('open-url', (e, url) => {
    e.preventDefault()
    const link = linkFrom(url)
    if (link) deliver(link)
  })
  app.on('second-instance', (_e, argv) => {
    const link = argv.map(linkFrom).find((l) => l !== null) ?? null
    if (link) deliver(link)
    else if (main && !main.isDestroyed()) show(main)
    // No window left (Windows and Linux keep running while the quick capture box is hidden): open one
    else makeWindow?.()
  })
  // Windows and Linux: the first launch can carry a link too
  pending = process.argv.map(linkFrom).find((l) => l !== null) ?? null
  return true
}

/** A window finished loading: hand it a link that came in before */
export function sendPendingLink(win: BrowserWindow) {
  if (!pending || win.isDestroyed()) return
  win.webContents.send('hatch:open-link', pending)
  pending = null
}
