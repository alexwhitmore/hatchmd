import type { IpcMainInvokeEvent } from 'electron'
import { randomBytes } from 'node:crypto'
import { lstat, mkdir, readdir, readFile, rename, rmdir, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { planSkills, SKILL_MARK, type SkillAction, type SkillOnDisk, skillFile, skillMark, skillProblem, type SkillSource } from '@hatch/sessions'
import type { Handle } from './sessions.ts'

/**
 * One source for skills: the notes in the vault's "Agent skills" folder,
 * copied as `<name>/SKILL.md` into each Claude Code account's `skills`
 * folder and Codex's. Hatch writes only folders it made (marked with
 * `.hatch-skill`), never through a link, asks first showing what goes out,
 * and checks each folder again right before it changes it.
 */

const WHY = { yours: 'your own, not from Hatch', edited: 'edited by hand since Hatch wrote it', link: 'a link, which Hatch doesn’t write through' } as const
/** Changes per update, so the dialog can show every one */
const PER_RUN = 8
const MAX_ENTRIES = 5000

async function readOr(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

/** Every skill folder in one target, and whether Hatch wrote it. Null when the folder can't be read safely */
async function onDisk(dir: string): Promise<Map<string, SkillOnDisk> | null> {
  const out = new Map<string, SkillOnDisk>()
  let entries: import('node:fs').Dirent[]
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? out : null
  }
  if (entries.length > MAX_ENTRIES) return null
  for (const e of entries) {
    const key = e.name.toLowerCase()
    // Two folders that differ only in case, or one not in lowercase: the person's, never Hatch's
    if (out.has(key) || e.name !== key) {
      out.set(key, { text: null, mark: null, odd: true })
      continue
    }
    if (e.isSymbolicLink()) out.set(key, { text: null, mark: null, link: true })
    else if (e.isDirectory()) {
      const inside = await readdir(join(dir, e.name)).catch(() => [] as string[])
      out.set(key, { text: await readOr(join(dir, e.name, 'SKILL.md')), mark: await readOr(join(dir, e.name, SKILL_MARK)), extra: inside.some((f) => f !== 'SKILL.md' && f !== SKILL_MARK) })
    } else out.set(key, { text: null, mark: null, odd: true })
  }
  return out
}

/** Skills roots that are links are left alone: Hatch would be writing somewhere else */
const rootOk = async (dir: string) => !(await lstat(dir).catch(() => null))?.isSymbolicLink()

/** Written to a fresh name next to the file and swapped in, so a link already there is replaced, never followed */
async function put(path: string, text: string) {
  const tmp = `${path}.hatch-${randomBytes(6).toString('hex')}.tmp`
  await writeFile(tmp, text, { encoding: 'utf8', mode: 0o644, flag: 'wx' })
  try {
    await rename(tmp, path)
  } catch (e) {
    await unlink(tmp).catch(() => {})
    throw e
  }
}

/** The notes as the window sent them, checked again here */
function cleanSkills(input: unknown): { skills: SkillSource[]; keep: string[]; source: string } {
  const v = (input ?? {}) as { skills?: unknown; keep?: unknown; source?: unknown }
  if (!Array.isArray(v.skills) || v.skills.length > 200 || typeof v.source !== 'string' || !/^[\w-]{1,40}$/.test(v.source)) throw new Error('Unknown skills')
  const keep = Array.isArray(v.keep) ? v.keep.filter((k): k is string => typeof k === 'string').slice(0, 200) : []
  const skills: SkillSource[] = []
  for (const x of v.skills as Record<string, unknown>[]) {
    if (!x || typeof x.name !== 'string' || typeof x.description !== 'string' || typeof x.body !== 'string') throw new Error('Unknown skills')
    const s = { name: x.name, description: x.description, body: x.body }
    if (skillProblem(s)) throw new Error(`The skill “${x.name.slice(0, 60)}” can’t be used`)
    skills.push(s)
  }
  return { skills, keep, source: v.source }
}

/** The start of a skill, as the dialog shows it */
function preview(s: SkillSource): string {
  const lines = s.body.split(/\r\n|\r|\n/)
  const head = lines.slice(0, 6).map((l) => `    ${l.length > 110 ? l.slice(0, 110) + '…' : l}`)
  return `${head.join('\n')}${lines.length > 6 || s.body.length > 800 ? `\n    …${lines.length} lines, ${s.body.length.toLocaleString()} characters in all` : ''}`
}

export function registerSkills(ctx: { handle: Handle; from: (e: IpcMainInvokeEvent) => void; home: string; claudeHere: () => Promise<string[]>; confirm: (message: string, detail: string, ok: string) => Promise<boolean> }) {
  const { handle, from, home, claudeHere, confirm } = ctx
  const tilde = (p: string) => (p === home || p.startsWith(home + '/') || p.startsWith(home + '\\') ? '~' + p.slice(home.length) : p)
  const targets = async () => {
    const out = (await claudeHere()).map((d) => join(d, 'skills'))
    const codex = process.env.CODEX_HOME || join(home, '.codex')
    if ((await lstat(codex).catch(() => null))?.isDirectory()) out.push(join(codex, 'skills'))
    return out
  }

  handle('sessions:skills', async () => ({ targets: (await targets()).map(tilde) }))

  handle(
    'sessions:skills:apply',
    async (input: unknown) => {
      const { skills, keep, source } = cleanSkills(input)
      const plans: { dir: string; actions: SkillAction[] }[] = []
      const skipped: string[] = []
      for (const dir of await targets()) {
        const disk = (await rootOk(dir)) ? await onDisk(dir) : null
        if (!disk) {
          skipped.push(`${tilde(dir)}: a link or a folder Hatch can’t read, so nothing goes there`)
          continue
        }
        const actions = planSkills(skills, disk, source, keep)
        for (const a of actions) if (a.do === 'skip') skipped.push(`${a.name} in ${tilde(dir)}: ${WHY[a.why]}`)
        plans.push({ dir, actions: actions.filter((a) => a.do !== 'skip') })
      }
      // A few skills at a time, so the dialog shows every one that changes
      const names = [...new Set(plans.flatMap((p) => p.actions.map((a) => a.name)))]
      const now = new Set(names.slice(0, PER_RUN))
      const later = names.length - now.size
      const todo = plans.map((p) => ({ dir: p.dir, actions: p.actions.filter((a) => now.has(a.name)) })).filter((p) => p.actions.length)
      if (!todo.length) return { changed: 0, skipped, failed: [], later: 0 }
      const kind = (name: string) => [...new Set(todo.flatMap((p) => p.actions.filter((a) => a.name === name).map((a) => a.do)))].join(' and ')
      const lines: string[] = []
      for (const name of now) {
        const s = skills.find((x) => x.name === name)
        if (!s) lines.push(`• ${name}: taken out, since its note is gone`)
        else lines.push(`• ${name} (${kind(name) === 'add' ? 'new' : kind(name) === 'update' ? 'changed' : kind(name)}): ${s.description}\n${preview(s)}`)
      }
      const ok = await confirm(
        'Copy these skills to your agents?',
        `${lines.join('\n\n')}\n\nAgents follow a skill when its description fits the task, so read each in its note first if you didn’t write all of it. Into ${todo.map((p) => tilde(p.dir)).join(', ')}.${later ? ` ${later} more on the next update.` : ''}${skipped.length ? `\n\nLeft alone:\n${skipped.slice(0, 6).join('\n')}${skipped.length > 6 ? `\n…and ${skipped.length - 6} more` : ''}` : ''}`,
        'Copy',
      )
      if (!ok) return { changed: -1, skipped, failed: [], later }
      let changed = 0
      const failed: string[] = []
      for (const p of todo) {
        // Read again after the dialog: anything that changed meanwhile is left as it is now
        const disk = (await rootOk(p.dir)) ? await onDisk(p.dir) : null
        const fresh = disk ? planSkills(skills, disk, source, keep) : []
        for (const a of p.actions) {
          if (!fresh.some((f) => f.name === a.name && f.do === a.do)) {
            failed.push(`${a.name} in ${tilde(p.dir)}: changed while you were deciding`)
            continue
          }
          const folder = join(p.dir, a.name)
          try {
            if (a.do === 'add' || a.do === 'update') {
              const text = skillFile(skills.find((x) => x.name === a.name)!)
              await mkdir(p.dir, { recursive: true })
              // A new folder is made here and nowhere else: if something took the name meanwhile, this fails
              if (a.do === 'add') await mkdir(folder)
              if ((await lstat(folder)).isSymbolicLink()) throw new Error('a link')
              // The mark first: a stop between the two leaves a folder Hatch still knows is its own
              await put(join(folder, SKILL_MARK), skillMark(text, source))
              await put(join(folder, 'SKILL.md'), text)
            } else if (a.do === 'remove') {
              if ((await lstat(folder)).isSymbolicLink()) throw new Error('a link')
              await unlink(join(folder, 'SKILL.md')).catch((e: NodeJS.ErrnoException) => {
                if (e.code !== 'ENOENT') throw e
              })
              await unlink(join(folder, SKILL_MARK))
              await rmdir(folder)
            }
            changed++
          } catch (e) {
            failed.push(`${a.name} in ${tilde(p.dir)}: ${e instanceof Error ? e.message.slice(0, 100) : 'failed'}`)
          }
        }
      }
      return { changed, skipped, failed, later }
    },
    from,
  )
}
