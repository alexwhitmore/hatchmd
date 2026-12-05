import { relative, type Place } from './collide.ts'
import { clip, type SessionSummary, type Tool } from './types.ts'

/**
 * Sessions working right now, for the recall hook to tell an agent about
 * the others in its repo. Hatch writes them to `live.json` as it scans; the
 * hook ignores any older than `LIVE_MINUTES`, so when Hatch is closed the
 * file just goes quiet instead of going wrong.
 */

const LIVE_MINUTES = 30
/** The prompt note counts only sessions that did something this recently: a session just finished isn't working */
export const NOW_MINUTES = 5

export interface LiveEntry {
  /** The tool's own session id, what its hooks pass as `session_id` */
  native: string
  tool: Tool
  /** git's common directory, the same for every worktree of a repo */
  repo: string
  /** The worktree's top folder */
  root?: string
  branch?: string
  /** Claude Code's account folder, so an agent hears only about its own account's sessions */
  account?: string
  updated: number
  title: string
  /** Repo-relative paths it changed, the latest last */
  files: string[]
}

export async function liveEntries(list: SessionSummary[], place: (folder?: string) => Promise<Place>, now: number): Promise<LiveEntry[]> {
  const out: LiveEntry[] = []
  for (const s of list) {
    if (s.parent || now - s.updated > LIVE_MINUTES * 60_000) continue
    const p = await place(s.cwd)
    if (!p.repo) continue
    out.push({
      native: s.id.slice(s.id.indexOf(':') + 1),
      tool: s.tool,
      repo: p.repo,
      ...(p.root ? { root: p.root } : {}),
      ...(s.branch ? { branch: s.branch } : {}),
      ...(s.account ? { account: s.account } : {}),
      updated: s.updated,
      title: clip(s.title, 80),
      files: [...new Set(s.files.map((f) => relative(f.path, p.root)))].slice(-8).map((f) => clip(f, 120)),
    })
  }
  return out.sort((a, b) => b.updated - a.updated).slice(0, 40)
}
