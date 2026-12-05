import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import { checkHarness, type DoctorFile, HOOK_FILES } from '@hatch/sessions'
import type { Handle } from './sessions.ts'

const exists = async (p: string) => {
  try {
    await stat(p)
    return true
  } catch {
    return false
  }
}

/**
 * The harness check: reads each Claude Code account's settings.json and
 * CLAUDE.md, and the hooks files Hatch writes for Codex and Grok, for what's
 * quietly broken. Read only, and never `~/.claude.json`, which holds sign-in.
 */
export function registerDoctor(ctx: { handle: Handle; home: string; claudeHere: () => Promise<string[]>; readOr: (path: string) => Promise<string | null> }) {
  const { handle, home, claudeHere, readOr } = ctx
  const tilde = (p: string) => (p === home || p.startsWith(home + '/') ? '~' + p.slice(home.length) : p)
  handle('sessions:doctor', async () => {
    const paths: [DoctorFile['kind'], string][] = []
    for (const d of await claudeHere()) paths.push(['settings', join(d, 'settings.json')], ['instructions', join(d, 'CLAUDE.md')])
    paths.push(['settings', join(home, HOOK_FILES.codex)], ['settings', join(home, HOOK_FILES.grok)])
    const files: DoctorFile[] = []
    for (const [kind, path] of paths) files.push({ kind, path, shown: tilde(path), text: await readOr(path) })
    const findings = await checkHarness(files, { home, exists })
    return { files: files.filter((f) => f.text !== null).length, findings }
  })
}
