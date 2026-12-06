/**
 * Runs one routine against a vault. Every outside effect comes through
 * `RoutinePorts`, so the runner, tests and later the app share this code and
 * decide for themselves how to fetch, which keys exist and where state lives.
 *
 * A run is all or nothing for what it has seen: items count as seen only
 * after every write succeeded, so a failed run tries them again next time.
 */
import { content } from '@hatch/content'
import { addToSection } from '@hatch/markdown'
import { dirname, fillTemplate, formatDate, hiddenFromAgents, isHiddenPath, joinPath, sanitizeName, stripExt, type Vault } from '@hatch/vault'
import { looksLikeFeed, parseFeed } from './feed.ts'
import { hiddenPath, MAX_ITEMS, type QuerySpec, type Routine, type WriteSpec } from './format.ts'
import { at, fill, Markup } from './template.ts'
import { localDate } from './time.ts'

/** What one fetch answered */
export interface Fetched {
  status: number
  /** The body as text, already capped by the port */
  text: string
}

export interface RoutineState {
  /** Ids of items each pick step has handed on, newest last, by the step's `as` name */
  seen: Record<string, string[]>
}

export interface RoutinePorts {
  vault: Vault
  now: () => Date
  /** GET over HTTPS. `key` is a key's name: the port decides which hosts it may go to, or refuses */
  fetch: (url: string, o: { key?: string }) => Promise<Fetched>
  load: (id: string) => Promise<RoutineState | null>
  save: (id: string, state: RoutineState) => Promise<void>
}

export interface RunResult {
  ok: boolean
  /** Notes written, by path */
  wrote: string[]
  /** Items left out because a link in them wasn't a web address */
  skipped: number
  /** What went wrong, in plain words, when ok is false */
  problem?: string
}

/** Seen ids kept per pick step, so the state file stays small */
const SEEN_KEPT = 1000

export class RoutineError extends Error {}

export async function runRoutine(routine: Routine, ports: RoutinePorts): Promise<RunResult> {
  const { vault } = ports
  const now = localDate(ports.now(), routine.timezone)
  const scope: Record<string, unknown> = {}
  const seenNext: Record<string, string[]> = {}
  const wrote = new Set<string>()
  let skipped = 0
  try {
    const state: RoutineState = (await ports.load(routine.id)) ?? { seen: {} }
    for (const [i, step] of routine.steps.entries()) {
      const n = `Step ${i + 1}`
      if ('fetch' in step) {
        const r = await ports.fetch(step.fetch, step.key ? { key: step.key } : {})
        if (r.status < 200 || r.status > 299) throw new RoutineError(`${n} got ${r.status} from ${new URL(step.fetch).host}.`)
        const host = new URL(step.fetch).host
        if (looksLikeFeed(r.text)) {
          try {
            scope[step.as] = parseFeed(r.text, step.fetch)
          } catch (e) {
            throw new RoutineError(`${n} got a feed from ${host} it couldn't read: ${e instanceof Error ? e.message : String(e)}`)
          }
        } else
          try {
            scope[step.as] = JSON.parse(r.text)
          } catch {
            throw new RoutineError(`${n} got an answer from ${host} that isn't JSON or an RSS or Atom feed.`)
          }
      } else if ('pick' in step) {
        const list = at(scope, step.pick)
        if (!Array.isArray(list)) throw new RoutineError(`${n} expected a list at ${step.pick}, and found ${list === undefined ? 'nothing' : typeof list}.`)
        let items = list.slice(0, 1000)
        if (step.new) {
          const key = step.as
          const seen = new Set(state.seen[key] ?? [])
          const field = step.new
          // Seen grows as it goes, so an id twice in one answer goes on once
          items = items.filter((it) => {
            const id = at(it, field)
            if ((typeof id !== 'string' && typeof id !== 'number') || seen.has(String(id))) return false
            seen.add(String(id))
            return true
          })
          items = items.slice(0, step.max)
          if (items.length) seenNext[key] = [...(state.seen[key] ?? []), ...items.map((it) => String(at(it, field)))].slice(-SEEN_KEPT)
        } else items = items.slice(0, step.max)
        scope[step.as] = items
      } else if ('query' in step) {
        scope[step.as] = query(vault, step.query)
      } else {
        const r = await write(vault, step.write, scope, now, routine)
        for (const p of r.wrote) wrote.add(p)
        skipped += r.skipped
      }
    }
    // Only a run that handed on something new changes what's been seen
    if (Object.keys(seenNext).length) await ports.save(routine.id, { seen: { ...state.seen, ...seenNext } })
  } catch (e) {
    const problem = e instanceof RoutineError ? e.message : `It stopped: ${e instanceof Error ? e.message : String(e)}`
    return { ok: false, wrote: [...wrote], skipped, problem }
  }
  return { ok: true, wrote: [...wrote], skipped }
}

const shown = (v: Vault, p: string) => !isHiddenPath(p) && !hiddenFromAgents(v.get(p)?.frontmatter)

function query(v: Vault, q: QuerySpec) {
  const c = content(v)
  let r = (q.folder ? c.collection(q.folder) : c.notes()).filter((e) => shown(v, e.path))
  if (q.tag) r = r.tagged(q.tag)
  try {
    for (const w of q.where ?? []) r = r.where(w.property, w.op as '=', w.value)
  } catch (e) {
    throw new RoutineError(e instanceof Error ? e.message : String(e))
  }
  for (const s of q.sort ?? []) r = r.sort(s.property, s.direction)
  return r
    .paginate(1, Math.min(q.limit, MAX_ITEMS))
    .items.map((e) => ({ ...e.data, path: e.path, title: e.title, link: new Markup(`[[${stripExt(e.path)}|${e.title.replace(/[[\]|]/g, '')}]]`), tags: e.tags, date: e.date }))
}

/** Where the vault keeps daily notes: Obsidian's Daily notes settings, else where dated notes already are */
async function dailyNote(v: Vault, now: Date): Promise<{ path: string; template: string | null }> {
  let folder: string | null = null
  let format = 'YYYY-MM-DD'
  let template: string | null = null
  try {
    const cfg = JSON.parse(await v.fs.readText('.obsidian/daily-notes.json')) as { folder?: unknown; format?: unknown; template?: unknown }
    if (typeof cfg.folder === 'string') folder = cfg.folder.replace(/^\/+|\/+$/g, '')
    if (typeof cfg.format === 'string' && cfg.format.trim()) format = cfg.format.trim()
    if (typeof cfg.template === 'string' && cfg.template.trim()) template = cfg.template.trim()
  } catch {
    // No settings: guess from the notes
  }
  if (folder === null) {
    const counts = new Map<string, number>()
    for (const n of v.allNotes()) if (/^\d{4}-\d{2}-\d{2}$/.test(n.name)) counts.set(dirname(n.path), (counts.get(dirname(n.path)) ?? 0) + 1)
    folder = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'Journal'
  }
  return { path: joinPath(folder, `${formatDate(now, format)}.md`), template }
}

async function write(v: Vault, w: WriteSpec, scope: Record<string, unknown>, now: Date, routine: Routine): Promise<{ wrote: string[]; skipped: number }> {
  const list = w.each ? scope[w.each] : [undefined]
  if (!Array.isArray(list)) throw new RoutineError(`${routine.name} writes each of ${w.each}, which isn't a list.`)
  const items: unknown[] = list
  if (w.each && !items.length) return { wrote: [], skipped: 0 }
  let skipped = 0
  const wrote: string[] = []

  const append = async (path: string, add: string, make: () => Promise<string>) => {
    if (hiddenPath(path) || isHiddenPath(path)) throw new RoutineError(`${routine.name} can't write to hidden paths like ${path}.`)
    const found = v.findPath(path)
    if (found && !shown(v, found)) throw new RoutineError(`${found} is kept from agents (agents: false), so routines don't write to it.`)
    const current = found ? await v.read(found) : await make()
    const target = found ?? path
    const next = w.section ? addToSection(current, w.section, add).text : current.replace(/\n*$/, current.trim() ? '\n\n' : '') + add.replace(/\n*$/, '\n')
    if (found) {
      await v.write(found, next)
      wrote.push(found)
    } else wrote.push((await v.create(dirname(target) === '.' ? '' : dirname(target), stripExt(target.split('/').pop()!), next)).path)
  }

  if (w.create) {
    const create = w.create
    if (hiddenPath(create.folder)) throw new RoutineError(`${routine.name} can't create notes in hidden folders like ${create.folder}.`)
    for (const item of items) {
      const title = fill(create.title, item, scope, now)
      const body = fill(w.line ?? w.text ?? '', item, scope, now)
      if (title === null || body === null) {
        skipped++
        continue
      }
      // Titles are plain words: no escapes, no slashes
      const name =
        sanitizeName(title.replace(/\\(.)/g, '$1'))
          .replace(/^[.\s]+/, '')
          .slice(0, 120) || formatDate(now, 'YYYY-MM-DD HHmm')
      let start = `# ${name}\n`
      if (create.template) {
        const tpath = v.findPath(create.template.endsWith('.md') ? create.template : `${create.template}.md`)
        if (!tpath || !shown(v, tpath)) throw new RoutineError(`There's no template note "${create.template}".`)
        start = fillTemplate(await v.read(tpath), { title: name, date: now })
      }
      const text = w.section ? addToSection(start, w.section, body).text : `${start.replace(/\n*$/, '\n\n')}${body.replace(/\n*$/, '\n')}`
      const meta = await v.create(create.folder, name, text)
      wrote.push(meta.path)
    }
    return { wrote, skipped }
  }

  const lines: string[] = []
  for (const item of items) {
    const t = fill(w.line ?? w.text ?? '', item, scope, now)
    if (t === null) skipped++
    else lines.push(t)
  }
  if (!lines.length) return { wrote, skipped }
  const add = lines.join('\n')
  if (w.daily) {
    const d = await dailyNote(v, now)
    await append(d.path, add, async () => {
      const t = d.template ? v.findPath(d.template.endsWith('.md') ? d.template : `${d.template}.md`) : null
      return t && shown(v, t) ? fillTemplate(await v.read(t), { title: stripExt(d.path.split('/').pop()!), date: now }) : `# ${formatDate(now, 'dddd, MMM D')}\n`
    })
  } else {
    const path = w.note!.endsWith('.md') ? w.note! : `${w.note!}.md`
    await append(path, add, () => Promise.resolve(`# ${stripExt(path.split('/').pop()!)}\n`))
  }
  return { wrote, skipped }
}
