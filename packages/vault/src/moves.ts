// Moving or renaming a note, a file or a folder with everything that
// refers to it. Needs only a vault, so the app and the MCP server share it.

import { remapCanvasFiles } from '@hatch/canvas'
import { basename, dirname, joinPath, normalizePath, stripExt } from './fs.ts'
import type { Vault } from './vault.ts'

export type Moves = [from: string, to: string][]

/** Where a path is once `from` has become `to`, or null when it is not `from` or inside it */
export const movedPath = (path: string, from: string, to: string): string | null => (path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : null)

/** Is this a folder (and not a file) in the vault? */
export const isFolder = (vault: Vault, path: string) => !!path && !vault.has(path) && vault.hasFolder(path)

/** A note's own attachments folder, `<Note>.assets` next to it */
const assetsOf = (note: string) => joinPath(dirname(note), `${basename(stripExt(note))}.assets`)
/** A note's pages folder, named after it: the pages made inside "Trip.md" live in "Trip/" */
export const pagesOf = (note: string) => joinPath(dirname(note), basename(stripExt(note)))

/** What a file rewriter is told about the move */
export interface MoveContext {
  vault: Vault
  /** Every file that moved: old path to new */
  where: ReadonlyMap<string, string>
  /** The folder that moved, old path and new. Empty when one file moved. */
  folders: readonly (readonly [from: string, to: string])[]
}

/**
 * Something other than links that names what moved: a canvas card, a
 * collection's folder filter. Each package that knows such a format
 * provides one.
 */
export interface FileRewriter {
  /** Should this file be read? `path` is where it is now. Keep it cheap: it runs for every file */
  match(path: string, ctx: MoveContext): boolean
  /** The file's text after the move, or the same text when nothing in it needs to change */
  rewrite(text: string, path: string, ctx: MoveContext): string
}

export interface MoveHooks {
  /** The text of a note that is in an editor right now, or null. Its links are fixed there, never behind its back on disk */
  live?(path: string): string | null
  setLive?(path: string, text: string): void
  /** A file that may be open in another kind of view (a canvas, a collection) was rewritten on disk */
  wrote?(path: string, text: string): void
  /** Besides the canvas cards, which are always followed */
  rewriters?: FileRewriter[]
  /** The files are at their new paths now, before any link is fixed. Point saves of open files there */
  moved?(moves: Moves): void
}

export interface MoveOutcome {
  /** Every file that moved, old path and new */
  moves: Moves
  /** Files whose links were fixed, by their path now */
  updated: string[]
  /** Files whose links could not be fixed (they could not be written) */
  failed: string[]
}

const canvasCards: FileRewriter = {
  match: (path) => path.endsWith('.canvas'),
  rewrite: (text, _path, ctx) => remapCanvasFiles(text, ctx.where) ?? text,
}

/**
 * Move or rename a note, a file, or a folder with everything in it, and fix
 * what would break: links in other notes, in the notes that moved, and on
 * canvases, plus whatever the `rewriters` follow. A note takes its `.assets`
 * folder along. `to` must be free.
 */
export async function moveWithLinks(vault: Vault, from: string, to: string, hooks: MoveHooks = {}): Promise<MoveOutcome> {
  const folderMove = isFolder(vault, from)
  const under = (root: string, dest: string) => vault.folderContents(root).files.map((f): [string, string] => [f, dest + f.slice(root.length)])
  // A note's attachments and its pages live next to it and go where it goes
  const companions: [string, string][] = []
  if (!folderMove && /\.md$/i.test(from) && /\.md$/i.test(to)) {
    for (const of of [assetsOf, pagesOf]) {
      const a = of(from)
      const b = of(to)
      if (a !== b && !b.startsWith(`${a}/`) && isFolder(vault, a) && (!vault.findPath(b) || a.toLowerCase() === b.toLowerCase())) companions.push([a, b])
    }
  }
  const planned: Moves = folderMove ? under(from, to) : [[from, to], ...companions.flatMap(([a, b]) => under(a, b))]
  // Worked out before anything moves, while every link can still be followed
  const fixes = vault.planLinkFixes(new Map(planned))

  const moves: Moves = []
  const done: [string, string][] = []
  try {
    for (const [a, b] of companions) {
      moves.push(...(await vault.move(a, b)))
      done.push([a, b])
    }
    moves.push(...(await vault.move(from, to)))
  } catch (e) {
    for (const [a, b] of done.toReversed()) await vault.move(b, a).catch(() => {})
    throw e
  }
  hooks.moved?.(moves)
  // Remembered, so old links (addresses, deep links, an agent's saved path, published pages) still find them.
  // A folder is one line, not one per file
  void vault.moveLog.record([[normalizePath(from), normalizePath(to)], ...companions])

  const where = new Map(planned)
  const was = new Map(planned.map(([a, b]) => [b, a]))
  const ctx: MoveContext = { vault, where, folders: folderMove ? [[from, to]] : [] }
  const rewriters = [canvasCards, ...(hooks.rewriters ?? [])]
  const updated: string[] = []
  const failed: string[] = []
  // The files are where they are now: one that can't be rewritten never undoes the move
  const attempt = async (path: string, job: () => Promise<void> | void) => {
    try {
      await job()
    } catch {
      failed.push(path)
    }
  }

  // Every file that needs a look, by the path it has now: notes with links to fix, and what a rewriter asks for
  const sources = new Set(fixes.sources)
  const look = new Set<string>(fixes.sources.map((s) => where.get(s) ?? s))
  for (const path of vault.allFiles()) if (!look.has(path) && rewriters.some((r) => r.match(path, ctx))) look.add(path)
  for (const path of [...look].sort()) {
    const source = was.get(path) ?? path
    const mine = rewriters.filter((r) => r.match(path, ctx))
    const change = (text: string) => {
      let next = sources.has(source) ? fixes.fix(text, source) : text
      for (const r of mine) next = r.rewrite(next, path, ctx)
      return next
    }
    await attempt(path, async () => {
      const live = hooks.live?.(path) ?? null
      if (live !== null && hooks.setLive) {
        const next = change(live)
        if (next === live) return
        hooks.setLive(path, next)
        updated.push(path)
        return
      }
      const text = await vault.read(path)
      const next = change(text)
      if (next === text) return
      await vault.write(path, next)
      if (!/\.md$/i.test(path)) hooks.wrote?.(path, next)
      updated.push(path)
    })
  }
  return { moves, updated, failed }
}
