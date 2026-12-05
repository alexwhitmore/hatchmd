import { Button, TitleField } from '@hatch/app/ui'
import { useState } from 'react'
import { Editor } from './Editor.tsx'
import { Missing, TaskMeta } from './ProjectView.tsx'
import { MentionedIn } from './MentionedIn.tsx'
import { TaskProps } from './TaskProps.tsx'
import { go, routeHref, useSession, useVaultVersion } from './state.ts'

export function TaskView({ path }: { path: string }) {
  const { team, ask, me } = useSession()
  useVaultVersion()
  const task = team.task(path)
  const project = task && team.project(task.project)
  const name = task?.title ?? ''
  const [title, setTitle] = useState(name)
  // Renamed here or elsewhere: show the new name
  const [shown, setShown] = useState(name)
  if (shown !== name) {
    setShown(name)
    setTitle(name)
  }
  if (!task || !project) return <Missing what="task" path={path} />

  const rename = async () => {
    if (title.trim() === task.title || !title.trim()) return setTitle(task.title)
    try {
      go({ kind: 'task', path: await team.rename(path, title) }, true)
    } catch {
      // Not renamed (the note couldn't be saved or moved): the title goes back, the editor says why
      setTitle(task.title)
    }
  }
  const parentPath = task.parent ? team.vault.resolveLink(task.parent, path) : null
  const parent = parentPath ? team.task(parentPath) : null
  const subtasks = team.subtasks(task)

  const addSubtask = async () => {
    const t = await ask('New sub-task', 'Title')
    if (t?.trim()) await team.createTask(project, { title: t, parent: task.title, assignee: me })
  }

  return (
    <article className="t-page">
      <nav className="t-crumbs" aria-label="Breadcrumbs">
        <a href={routeHref({ kind: 'project', folder: project.folder, view: 'board' })}>{project.name}</a>
        {parent ? (
          <>
            <span aria-hidden="true">/</span>
            <a href={routeHref({ kind: 'task', path: parent.path })}>{parent.title}</a>
          </>
        ) : null}
        <span aria-hidden="true">/</span>
        <span>{task.id ?? 'Task'}</span>
      </nav>
      <TitleField value={title} onChange={setTitle} onCommit={() => void rename()} onCancel={() => setTitle(task.title)} />
      <TaskProps
        task={task}
        project={project}
        onChange={(patch) => void team.updateTask(path, Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v ?? undefined])))}
        onLabels={(change) => void team.editLabels(path, change)}
      />

      <Editor path={path} placeholder="Add a description, or type / for blocks" />

      <section className="t-related" aria-labelledby="t-subtasks">
        <div className="t-related-head">
          <h2 id="t-subtasks">Sub-tasks</h2>
          <Button size="sm" variant="ghost" icon="plus" onClick={() => void addSubtask()}>
            Add sub-task
          </Button>
        </div>
        {subtasks.length ? (
          <ul>
            {subtasks.map((s) => (
              <li key={s.path}>
                <a className="t-row" href={routeHref({ kind: 'task', path: s.path })}>
                  <span className="t-row-title">{s.title}</span>
                  <span className="t-status">{s.status}</span>
                  <TaskMeta task={s} withId />
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
      <MentionedIn path={path} />
    </article>
  )
}
