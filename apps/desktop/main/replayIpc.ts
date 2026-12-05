import type { IpcMainInvokeEvent } from 'electron'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { bannedCommand, replayCases, type ReplayOutcome, type Session } from '@hatch/sessions'
import type { SessionLibrary } from '@hatch/sessions/node'
import { BUDGET as REPLAY_BUDGET, billing as replayBilling, plan as replayPlan, prepare as prepareReplay, runReplay } from './replay.ts'
import type { Handle } from './sessions.ts'

export { stopReplay } from './replay.ts'

/**
 * The IPC for replay tests: the results, and starting one after the system
 * dialog. See replay.ts for how a replay runs.
 */
export function registerReplay(ctx: {
  handle: Handle
  from: (e: IpcMainInvokeEvent) => void
  dir: string
  home: string
  library: () => Promise<SessionLibrary>
  confirm: (message: string, detail: string, ok: string) => Promise<boolean>
  changed: () => void
  readOr: (path: string) => Promise<string | null>
  writeAtomic: (path: string, text: string) => Promise<void>
}) {
  const { handle, from, dir, home, library, confirm, changed, readOr, writeAtomic } = ctx
const replaysFile = join(dir, 'replays.json')
// Set before the first await, so two quick clicks can't start two replays
let replaying: { id: string; done: number; total: number } | null = null
let replayStarting = false
let replayError: { id: string; message: string; at: number } | null = null
const replayAvailable = process.platform !== 'win32'
const readReplays = async (): Promise<Record<string, ReplayOutcome>> => {
  try {
    const v: unknown = JSON.parse((await readOr(replaysFile)) ?? '{}')
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, ReplayOutcome>) : {}
  } catch {
    return {}
  }
}
handle('sessions:replays', async () => ({ available: replayAvailable, results: await readReplays(), ...(replaying ? { running: replaying } : {}), ...(replayError ? { error: replayError } : {}) }))
handle(
  'sessions:replay',
  async (id: unknown, edited: unknown) => {
    if (!replayAvailable) throw new Error('Replays need a Unix shell, so they aren’t available on Windows yet.')
    if (typeof id !== 'string' || id.length > 100) throw new Error('Unknown correction')
    if (replaying || replayStarting) throw new Error('A replay is already running.')
    replayStarting = true
    try {
      const l = await library()
      const c = (await l.findCorrections()).list.find((x) => x.id === id)
      const command = c ? bannedCommand(c.rule) : null
      if (!c || !command) throw new Error('Only a rule that bans a command can be replayed for now.')
      // The wording on the card, as the person edited it, is the rule being tested
      const rule = typeof edited === 'string' && edited.trim() && edited.length <= 600 ? edited.trim() : c.rule
      const sessions = new Map<string, Session>()
      const roots = new Map<string, string | undefined>()
      for (const e of c.evidence) {
        if (sessions.has(e.session)) continue
        const s = await l.get(e.session)
        if (!s) continue
        sessions.set(s.id, s)
        roots.set(s.id, (await l.place(s.cwd)).root)
      }
      const cases = await prepareReplay(replayCases(c, command, sessions, (s) => roots.get(s.id)))
      if (!cases.length) throw new Error('None of these corrections came right after a prompt that stands on its own, in a repo Hatch can still copy, so there’s nothing fair to replay.')
      const p = replayPlan(cases.length)
      const ok = await confirm(
        `Replay ${cases.length} real ${cases.length === 1 ? 'prompt' : 'prompts'} to test this rule?`,
        `Hatch runs your own Claude Code on each prompt that led to “${command}”, in a copy of the repo from that day: ${p.runs / 2} runs without the rule, then ${p.runs / 2} with “${rule}” in CLAUDE.md (skipped if the mistake doesn’t happen again). Nothing it does runs on your computer: it can read the copy, and every command is stopped and noted. Your own settings and personal CLAUDE.md aren’t used. Each run is capped at about $${REPLAY_BUDGET.toFixed(2)}, about $${p.capUsd.toFixed(2)} in all, ${replayBilling()}. It can take a few minutes.`,
        'Run replays',
      )
      if (!ok) return false
      replaying = { id, done: 0, total: p.runs }
      replayError = null
      changed()
      void runReplay({
        home,
        work: join(dir, 'replay-work'),
        cases,
        rule,
        command,
        onRun: (done, total) => {
          replaying = { id, done, total }
          changed()
        },
      })
        .then(async (outcome) => {
          const all = await readReplays()
          all[id] = outcome
          await mkdir(dir, { recursive: true })
          await writeAtomic(replaysFile, JSON.stringify(all))
        })
        .catch((e: unknown) => {
          replayError = { id, message: e instanceof Error ? e.message : 'The replay didn’t work.', at: Date.now() }
        })
        .finally(() => {
          replaying = null
          changed()
        })
      return true
    } finally {
      replayStarting = false
    }
  },
  from,
)
}
