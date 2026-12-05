import { Button, Disclosure, Segmented } from '@hatch/app/ui'
import { type BoardColumn, useBoard, useGrow } from '@hatch/react'
import type { Project, Task } from '@hatch/team-model'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Editor } from './Editor.tsx'
import { go, routeHref, useSession } from './state.ts'

export function ProjectView({ folder, view }: { folder: string; view: 'list' | 'board' }) {
  const { ask } = useSession()
  const { project, columns: cols, moveTask, addTask } = useBoard(folder)
  const [about, setAbout] = useState(false)
  if (!project) return <Missing what="project" />

  const add = async (status?: string) => {
    const title = await ask('New task', 'Title')
    if (!title?.trim()) return
    const t = await addTask({ title, status })
    go({ kind: 'task', path: t.path })
  }

  return (
    <div className="t-page t-page-wide">
      <header className="t-head">
        <h1>{project.name}</h1>
        <div className="t-head-actions">
          <Segmented
            label="View"
            value={view}
            options={[
              { value: 'board', label: 'Board' },
              { value: 'list', label: 'List' },
            ]}
            onChange={(v) => go({ kind: 'project', folder, view: v }, true)}
          />
          <Button variant="primary" icon="plus" onClick={() => void add()}>
            New task
          </Button>
        </div>
      </header>
      <Disclosure className="t-about" open={about} onToggle={() => setAbout((a) => !a)} summary={`About this project${project.lead ? `, led by ${project.lead}` : ''}`}>
        <Editor path={project.path} placeholder="What this project is for" />
      </Disclosure>
      {view === 'board' ? <Board key={folder} project={project} cols={cols} onMove={moveTask} onAdd={(s) => void add(s)} /> : <List key={folder} cols={cols} />}
    </div>
  )
}

function Board({ project, cols, onMove, onAdd }: { project: Project; cols: BoardColumn[]; onMove(path: string, status: string): Promise<void>; onAdd(status: string): void }) {
  const [over, setOver] = useState<string | null>(null)
  const board = useRef<HTMLDivElement>(null)
  // Dropping a card on a column sets its status. One listener for the board: columns name their status
  useEffect(() => {
    const el = board.current
    if (!el) return
    const column = (e: DragEvent) => (e.target as Element | null)?.closest<HTMLElement>('[data-status]')?.dataset.status ?? null
    const onOver = (e: DragEvent) => {
      const status = column(e)
      if (status === null || !e.dataTransfer?.types.includes(DRAG)) return
      e.preventDefault()
      setOver(status)
    }
    const leave = (e: DragEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) setOver(null)
    }
    const drop = (e: DragEvent) => {
      const status = column(e)
      const path = e.dataTransfer?.getData(DRAG)
      setOver(null)
      if (status === null || !path) return
      e.preventDefault()
      void onMove(path, status)
    }
    el.addEventListener('dragover', onOver)
    el.addEventListener('dragleave', leave)
    el.addEventListener('drop', drop)
    return () => {
      el.removeEventListener('dragover', onOver)
      el.removeEventListener('dragleave', leave)
      el.removeEventListener('drop', drop)
    }
  }, [onMove])
  return (
    <div ref={board} className="t-board" aria-label={`${project.name} board`}>
      {cols.map((c) => (
        <Column key={c.status} status={c.status} tasks={c.tasks} over={over === c.status} onAdd={onAdd} />
      ))}
    </div>
  )
}

/** A board column. A long one draws its cards a page at a time as you scroll (useGrow) */
function Column({ status, tasks, over, onAdd }: { status: string; tasks: Task[]; over: boolean; onAdd(status: string): void }) {
  const { shown, edge } = useGrow(tasks.length)
  return (
    <section className="t-column" data-over={over || undefined} data-status={status} aria-label={`${status}, ${tasks.length}`}>
      <header className="t-column-head">
        <h2>{status}</h2>
        <span className="h-badge">{tasks.length}</span>
      </header>
      <ul className="t-cards">
        {tasks.slice(0, shown).map((t, i) => (
          <li key={t.path} aria-setsize={tasks.length} aria-posinset={i + 1}>
            <a className="t-card" href={routeHref({ kind: 'task', path: t.path })} draggable onDragStart={(e) => e.dataTransfer.setData(DRAG, t.path)}>
              <span className="t-card-title">{t.title}</span>
              <TaskMeta task={t} withName={false} />
            </a>
          </li>
        ))}
      </ul>
      {shown < tasks.length ? <div ref={edge} className="t-grow-edge" aria-hidden="true" /> : null}
      <Button variant="ghost" size="sm" icon="plus" className="t-column-add" onClick={() => onAdd(status)}>
        Add
      </Button>
    </section>
  )
}

function List({ cols }: { cols: BoardColumn[] }) {
  return (
    <div className="t-list">
      {cols
        .filter((c) => c.tasks.length)
        .map((c) => (
          <ListSection key={c.status} status={c.status} tasks={c.tasks} />
        ))}
    </div>
  )
}

function ListSection({ status, tasks }: { status: string; tasks: Task[] }) {
  const { shown, edge } = useGrow(tasks.length, 60)
  return (
    <section aria-label={status}>
      <h2 className="t-list-head">
        {status} <span className="t-quiet">{tasks.length}</span>
      </h2>
      <ul>
        {tasks.slice(0, shown).map((t, i) => (
          <li key={t.path} aria-setsize={tasks.length} aria-posinset={i + 1}>
            <a className="t-row" href={routeHref({ kind: 'task', path: t.path })}>
              <span className="t-id">{t.id ?? ''}</span>
              <span className="t-row-title">{t.title}</span>
              <TaskMeta task={t} withId={false} />
            </a>
          </li>
        ))}
      </ul>
      {shown < tasks.length ? <div ref={edge} className="t-grow-edge" aria-hidden="true" /> : null}
    </section>
  )
}

export function TaskMeta({ task, withId = true, withName = true }: { task: Task; withId?: boolean; withName?: boolean }) {
  const overdue = task.due && task.due < today() && !/^(done|canceled)$/i.test(task.status)
  return (
    <span className="t-meta">
      {withId && task.id ? <span className="t-id">{task.id}</span> : null}
      {task.priority !== 'None' ? (
        <span className="t-priority" data-priority={task.priority.toLowerCase()}>
          {task.priority}
        </span>
      ) : null}
      {task.labels.map((l) => (
        <span key={l} className="t-label">
          {l}
        </span>
      ))}
      {task.due ? <span className={overdue ? 't-due t-overdue' : 't-due'}>{formatDue(task.due)}</span> : null}
      {task.assignee ? (
        <span className="t-assignee">
          <Avatar name={task.assignee} />
          {withName ? task.assignee : null}
        </span>
      ) : null}
    </span>
  )
}

const DRAG = 'application/x-team-task'
const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const formatDue = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

export function Missing({ what, path }: { what: string; path?: string }) {
  const { team } = useSession()
  // The copy is kept as the editor leaves, just after this shows: it says so when it lands
  const kept = useSyncExternalStore(
    (fn) => team.onRecovered(fn),
    () => (path ? team.recovered(path) : undefined),
  )
  return (
    <div className="t-page">
      <p className="t-quiet">This {what} isn't here any more. It may have been deleted, or moved by someone without Hatch.</p>
      {kept ? (
        <p className="t-quiet" role="status">
          What you'd typed and not saved yet is kept in {kept}.
        </p>
      ) : null}
    </div>
  )
}

/** A person's first letter in a circle, with their name for screen readers and as a tooltip */
export function Avatar({ name }: { name: string }) {
  return (
    <span className="t-avatar" role="img" aria-label={name} data-tip={name} data-hue={hue(name)}>
      {name.charAt(0).toUpperCase()}
    </span>
  )
}

/** The same color for the same name, everywhere */
const hue = (name: string) => {
  let h = 0
  for (let i = 0; i < name.length; i++) h += name.charCodeAt(i)
  return h % 8
}
