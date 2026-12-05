import type { NoteMeta } from '@hatch/vault'
import { linkTarget, list, str } from './note.ts'

/**
 * Projects and tasks are plain notes:
 *
 *   Projects/Website/Website.md        the project (key, statuses, lead)
 *   Projects/Website/Fix the footer.md a task (id, status, priority, ...)
 *
 * The file name is the task's title, so [[Fix the footer]] links to it from
 * any doc or chat message, and renaming it fixes those links.
 */
export const PROJECTS = 'Projects'

export const DEFAULT_STATUSES = ['Backlog', 'Todo', 'In progress', 'In review', 'Done', 'Canceled'] as const
export const PRIORITIES = ['Urgent', 'High', 'Medium', 'Low', 'None'] as const
type Priority = (typeof PRIORITIES)[number]

export interface Project {
  /** The folder, like Projects/Website */
  folder: string
  /** The project note, Projects/Website/Website.md */
  path: string
  name: string
  /** Prefix of task ids: WEB in WEB-12 */
  key: string
  statuses: string[]
  lead: string | null
}

export interface Task {
  path: string
  /** WEB-12, or null for a task note written without one (an agent's, say) */
  id: string | null
  title: string
  project: string
  status: string
  priority: Priority
  assignee: string | null
  labels: string[]
  /** YYYY-MM-DD */
  due: string | null
  /** The parent task's link target, as written */
  parent: string | null
  mtime: number
}

/** The project a note is, when it's a project's own note (Projects/X/X.md) */
export function projectOf(meta: NoteMeta): Project | null {
  const m = /^Projects\/([^/]+)\/([^/]+)\.md$/.exec(meta.path)
  if (!m || m[1] !== m[2]) return null
  const fm = meta.frontmatter
  const statuses = list(fm.statuses)
  return {
    folder: `${PROJECTS}/${m[1]}`,
    path: meta.path,
    name: m[1]!,
    key: (str(fm.key) ?? keyFor(m[1]!)).toUpperCase(),
    statuses: statuses.length ? statuses : [...DEFAULT_STATUSES],
    lead: str(fm.lead),
  }
}

/** A short key from a name: "Website redesign" is WR, "Mobile" is MOB */
export function keyFor(name: string): string {
  const words = name.match(/[A-Za-z0-9]+/g) ?? ['T']
  return (
    words.length > 1
      ? words
          .map((w) => w[0])
          .join('')
          .slice(0, 4)
      : words[0].slice(0, 3)
  ).toUpperCase()
}

export function taskOf(meta: NoteMeta, project: Project): Task {
  const fm = meta.frontmatter
  const status = str(fm.status)
  const priority = str(fm.priority)
  return {
    path: meta.path,
    id: str(fm.id),
    title: meta.name,
    project: project.folder,
    // A status the project doesn't list still shows, in its own column at the end
    status: status ?? project.statuses[0]!,
    priority: PRIORITIES.find((p) => p.toLowerCase() === priority?.toLowerCase()) ?? 'None',
    assignee: str(fm.assignee),
    labels: list(fm.labels),
    due: str(fm.due)?.slice(0, 10) ?? null,
    parent: str(fm.parent) ? linkTarget(str(fm.parent)!) : null,
    mtime: meta.mtime,
  }
}

/** The next free id in a project: one past the highest number used, so two people never need a shared counter file */
export function nextId(project: Project, tasks: readonly Task[]): string {
  let max = 0
  const re = new RegExp(`^${project.key}-(\\d+)$`, 'i')
  for (const t of tasks) {
    const n = Number(re.exec(t.id ?? '')?.[1] ?? 0)
    if (n > max) max = n
  }
  return `${project.key}-${max + 1}`
}

const RANK: Record<Priority, number> = { Urgent: 0, High: 1, Medium: 2, Low: 3, None: 4 }
const idNum = (t: Task) => Number(/-(\d+)$/.exec(t.id ?? '')?.[1] ?? Infinity)

/** Board and list order: priority, then the oldest id first */
const byPriority = (a: Task, b: Task) => RANK[a.priority] - RANK[b.priority] || idNum(a) - idNum(b) || a.title.localeCompare(b.title)

/** Columns for a board: the project's statuses, then any others tasks use */
export function columns(project: Project, tasks: readonly Task[]): { status: string; tasks: Task[] }[] {
  const order = [...project.statuses]
  for (const t of tasks) if (!order.includes(t.status)) order.push(t.status)
  return order.map((status) => ({ status, tasks: tasks.filter((t) => t.status === status).toSorted(byPriority) }))
}
