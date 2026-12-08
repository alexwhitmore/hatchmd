import { BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron'
import { mkdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { claudeDirs, roots, type Sealer, SessionLibrary } from '@hatch/sessions/node'
import type { Handle } from './sessions.ts'
import { inside, overlap, real, workNotes } from './workNotes.ts'

/**
 * Work notes in the desktop app (see workNotes.ts): the work library over
 * `sessions/work/`, and the pickers that set the work folder and vault. The
 * pickers and the turn off dialog run here, so the window never names a
 * folder or turns the feature off on its own.
 */
export function registerWorkNotes(ctx: {
  handle: Handle
  from: (e: IpcMainInvokeEvent) => void
  dir: string
  home: string
  readOr: (path: string) => Promise<string | null>
  writeAtomic: (path: string, text: string) => Promise<void>
  /** The work notes changed */
  changed: () => void
  /** The vaults open in Hatch: work notes stay out of them */
  vaults: () => string[]
  library: () => Promise<SessionLibrary>
  sealer: () => Promise<Sealer | null>
  window: () => BrowserWindow | null
  confirm: (message: string, detail: string, ok: string) => Promise<boolean>
  /** The work folder's spellings the personal library never reads */
  folders: { get(): string[]; set(f: string[]): void }
  /** The personal rules for these folders: excluded, nothing inside them included */
  exclude: (l: SessionLibrary, folders: string[]) => Promise<void>
  /** Write the recall files again, if recall is on */
  recall: () => Promise<void>
}) {
  const { handle, from, dir, home, vaults } = ctx
  let workLib: { folder: string; l: Promise<SessionLibrary> } | null = null
  const workDir = join(dir, 'work')
  /** The old work library stopped and its copies deleted: none from another folder may stay */
  const dropWorkLibrary = async () => {
    const had = workLib
    workLib = null
    if (had)
      await had.l.then(
        (l) => l.stop(),
        () => {},
      )
    await rm(workDir, { recursive: true, force: true })
  }
  const workLibrary = (folder: string) => {
    if (workLib?.folder !== folder) {
      const before = workLib ? dropWorkLibrary() : Promise.resolve()
      workLib = {
        folder,
        l: (async () => {
          await before
          await mkdir(workDir, { recursive: true })
          // Settings first, so the first scan already reads only this folder
          await ctx.writeAtomic(join(workDir, 'settings.json'), JSON.stringify({ folders: { [folder]: 'include' }, keepDays: 90 }))
          const l: SessionLibrary = new SessionLibrary({
            roots: async () => ({ ...roots(home, process.env), claude: await claudeDirs(home, process.env, (await ctx.library()).settings.claudeDirs) }),
            dir: workDir,
            sealer: await ctx.sealer(),
          })
          await l.start()
          await l.saveSettings({ folders: { [folder]: 'include' }, keepDays: 90 })
          return l
        })(),
      }
    }
    return workLib.l
  }
  const work = workNotes({ dir, library: workLibrary, readOr: ctx.readOr, writeAtomic: ctx.writeAtomic, changed: ctx.changed, apart: vaults })
  handle('sessions:work', () => work.state())
  /** Chosen in the system's picker, so the window never names a folder itself */
  const pickFolder = async (title: string, message: string) => {
    const win = ctx.window() ?? BrowserWindow.getFocusedWindow()
    const opts = { title, message, properties: ['openDirectory' as const, 'createDirectory' as const] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    return r.canceled ? null : (r.filePaths[0] ?? null)
  }
  handle(
    'sessions:work:folder',
    async () => {
      const picked = await pickFolder('Choose your work folder', 'Sessions in this folder are read apart, and their notes go only to your work vault')
      if (!picked) return false
      const folder = await real(picked)
      const s = await work.settings()
      if (s.vault && (await overlap(s.vault, folder))) throw new Error('Choose a work folder apart from the work vault.')
      for (const v of vaults()) if (await overlap(v, folder)) throw new Error('Choose a work folder apart from the vaults open in Hatch.')
      // Out of the personal library for good: its sessions must not show up in personal search, recall or the board
      const l = await ctx.library()
      const before = ctx.folders.get()
      const workFolders = [...new Set([folder, picked])]
      ctx.folders.set(workFolders)
      // The old work folder is no longer held apart: its rules go too, and the person chooses again
      if (before.length && !before.some((b) => workFolders.includes(b)))
        await l.saveSettings({ folders: Object.fromEntries(Object.entries(l.settings.folders).filter(([f]) => !before.some((b) => inside(f, b)))) })
      await ctx.exclude(l, workFolders)
      // Copies already made go now, even those whose tool deleted the file
      for (const f of workFolders) await l.dropWithin(f)
      await work.set({ folder }, workFolders.slice(1))
      await ctx.recall()
      return true
    },
    from,
  )
  handle(
    'sessions:work:vault',
    async () => {
      const picked = await pickFolder('Choose your work vault', 'Notes from work sessions are kept here, in Agent notes')
      if (!picked) return false
      const vault = await real(picked)
      const s = await work.settings()
      if (s.folder && (await overlap(vault, s.folder))) throw new Error('Choose a vault outside the work folder: Hatch never writes there.')
      for (const v of vaults()) if (await overlap(v, vault)) throw new Error('Choose a vault apart from the vaults open in Hatch: work notes stay out of them.')
      await work.set({ vault })
      return true
    },
    from,
  )
  handle(
    'sessions:work:off',
    async () => {
      // Asked here, not in the window: turning off lets the work folder back into the personal library's choices
      if (
        !(await ctx.confirm(
          'Turn off work notes?',
          'Hatch stops reading the work folder and deletes its copy of those sessions. Notes already in the work vault stay. The work folder stays excluded from your other sessions until you change that.',
          'Turn off',
        ))
      )
        return false
      await work.off()
      ctx.folders.set([])
      await dropWorkLibrary()
      await ctx.recall()
      return true
    },
    from,
  )

  return {
    work,
    /** Its copies deleted: the next look starts a new one */
    dropLibrary: dropWorkLibrary,
    stop() {
      work.stop()
      void workLib?.l.then((l) => l.stop()).catch(() => {})
    },
  }
}
