/**
 * Places in the main area that aren't files: a folder shown as a board
 * (`/board:Projects`), and Sessions (`/sessions:board`, `/sessions:all`,
 * `/sessions:corrections`, `/sessions:usage`, or one session as `/sessions:s/<id>`). They sit in
 * `activePath` like a note, so Back, Forward and the address work the same.
 *
 * They start with a slash, which no vault path does, so a note called
 * "board:x" or "sessions:y" is still a note.
 */

import { parseViewPath, VIEW_PREFIX } from '@hatch/plugin-api'

export const BOARD = '/board:'
/** A plugin's own screen (`ctx.ui.addView`): `/view:<plugin>:<id>`, plus `/<arg>` */
export const isPluginView = (path: string | null | undefined): boolean => !!parseViewPath(path)
export const SESSIONS = '/sessions:'

/** A folder shown as a board */
export const isBoard = (path: string | null | undefined): boolean => !!path && path.startsWith(BOARD)
export const boardPath = (folder: string) => `${BOARD}${folder}`
/** The folder a board shows. Only call it on a board path */
export const boardFolder = (path: string | null | undefined) => (path ?? '').slice(BOARD.length)
export type SessionsTab = 'board' | 'all' | 'corrections' | 'usage'
const SESSIONS_TABS: SessionsTab[] = ['board', 'all', 'corrections', 'usage']

/** A board or Sessions, not a file in the vault */
export const isView = (path: string | null | undefined): boolean => !!path && (isBoard(path) || path.startsWith(SESSIONS) || path.startsWith(VIEW_PREFIX))
/** Agent sessions has a page here: desktop reads the sessions, a browser says it's on desktop */
export const sessionsHere = (p: { sessions?: unknown; kind: string }): boolean => !!p.sessions || p.kind === 'web'
export const isSessions = (path: string | null | undefined): boolean => !!path && path.startsWith(SESSIONS)

export type SessionsPlace = { tab: SessionsTab; id?: undefined } | { tab?: undefined; id: string }

export function sessionsPath(p: SessionsPlace): string {
  return p.id !== undefined ? `${SESSIONS}s/${p.id}` : `${SESSIONS}${p.tab}`
}

/** What a `sessions:` path shows. Anything unknown is the board */
export function sessionsPlace(path: string): SessionsPlace {
  const rest = path.slice(SESSIONS.length)
  if (rest.startsWith('s/') && rest.length > 2) return { id: rest.slice(2) }
  return { tab: (SESSIONS_TABS as string[]).includes(rest) ? (rest as SessionsTab) : 'board' }
}

/** "Cabin – Hatch", "Settings – Hatch", or "Hatch" with nothing open. `viewTitle` names a plugin view */
export function pageTitle(settingsOpen: boolean, activePath: string | null, viewTitle?: string): string {
  if (settingsOpen) return 'Settings – Hatch'
  if (!activePath) return 'Hatch'
  if (activePath.startsWith(VIEW_PREFIX)) {
    const arg = parseViewPath(activePath)?.arg.split('/').pop()
    const name = [viewTitle, arg].filter(Boolean).join(' · ')
    return name ? `${name} – Hatch` : 'Hatch'
  }
  const name = (activePath.startsWith(BOARD) ? activePath.slice(BOARD.length) : activePath)
    .split('/')
    .pop()!
    .replace(/\.(md|canvas|base)$/, '')
  return name ? `${name} – Hatch` : 'Hatch'
}
