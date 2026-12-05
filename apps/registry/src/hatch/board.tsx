'use client'

import { useBoard, useWebMcpTools } from '@hatch/react'
import { useEffect, useRef, useState } from 'react'

const DRAG = 'application/x-hatch-task'

/**
 * A kanban board over a project's tasks. Every card is a Markdown note in
 * Projects/<project>/, so agents, sync and Obsidian see the same board.
 * Drag cards between columns, or focus a card and press the left and right
 * arrow keys. Add a card at the foot of a column.
 *
 * The AI built into the browser can read the board, add cards and move them
 * (WebMCP tools `board_read`, `board_add_card`, `board_move_card`). With two
 * boards on a page, give each its own `agentName`.
 */
export function Board({ project, className = '', agentName = 'board' }: { project: string; className?: string; agentName?: string }) {
  const { project: p, columns, moveTask, addTask } = useBoard(project)
  const statuses = columns.map((c) => c.status)
  // A card named as the agent likes: its path, its id (WEB-12) or its title
  const card = (name: string) => {
    const all = columns.flatMap((c) => c.tasks)
    const t = all.find((x) => x.path === name || x.id === name) ?? all.find((x) => x.title.toLowerCase() === name.trim().toLowerCase())
    if (!t) throw new Error(`No card "${name}" on this board. Call ${agentName}_read for the cards.`)
    return t
  }
  useWebMcpTools(
    p
      ? [
          {
            name: `${agentName}_read`,
            description: `The ${p.name} board: each column with its cards (path, id, title, priority, assignee, labels).`,
            annotations: { readOnlyHint: true, untrustedContentHint: true },
            execute: () =>
              columns.map((c) => ({
                status: c.status,
                cards: c.tasks.map((t) => ({ path: t.path, id: t.id, title: t.title, priority: t.priority, assignee: t.assignee, labels: t.labels })),
              })),
          },
          {
            name: `${agentName}_add_card`,
            description: `Add a card to the ${p.name} board.`,
            inputSchema: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                status: { type: 'string', enum: statuses, description: `The column. ${statuses[0] ?? ''} unless you say` },
                assignee: { type: 'string' },
                priority: { type: 'string', enum: ['Urgent', 'High', 'Medium', 'Low', 'None'] },
              },
              required: ['title'],
            },
            execute: async (input: { title: string; status?: string; assignee?: string; priority?: string }) => {
              if (input.status !== undefined && !statuses.includes(input.status)) throw new Error(`"${input.status}" is not a column. Use one of ${statuses.join(', ')}`)
              const t = await addTask({
                title: input.title,
                status: input.status ?? statuses[0],
                ...(input.assignee ? { assignee: input.assignee } : {}),
                ...(input.priority ? { priority: input.priority } : {}),
              })
              return { path: t.path, id: t.id, status: t.status }
            },
          },
          {
            name: `${agentName}_move_card`,
            description: `Move a card on the ${p.name} board to another column.`,
            inputSchema: {
              type: 'object',
              properties: { card: { type: 'string', description: 'The card: its path, id or title' }, status: { type: 'string', enum: statuses } },
              required: ['card', 'status'],
            },
            execute: async (input: { card: string; status: string }) => {
              if (!statuses.includes(input.status)) throw new Error(`"${input.status}" is not a column. Use one of ${statuses.join(', ')}`)
              const t = card(input.card)
              await moveTask(t.path, input.status)
              return `Moved "${t.title}" to ${input.status}`
            },
          },
        ]
      : null,
  )
  const [over, setOver] = useState<string | null>(null)
  const board = useRef<HTMLDivElement>(null)
  // Dropping a card on a column moves it there. One set of listeners for the board: each column names its status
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
    const onLeave = (e: DragEvent) => {
      if (!el.contains(e.relatedTarget as Node | null)) setOver(null)
    }
    const onDrop = (e: DragEvent) => {
      const status = column(e)
      const path = e.dataTransfer?.getData(DRAG)
      setOver(null)
      if (status === null || !path) return
      e.preventDefault()
      void moveTask(path, status)
    }
    el.addEventListener('dragover', onOver)
    el.addEventListener('dragleave', onLeave)
    el.addEventListener('drop', onDrop)
    return () => {
      el.removeEventListener('dragover', onOver)
      el.removeEventListener('dragleave', onLeave)
      el.removeEventListener('drop', onDrop)
    }
  }, [moveTask, p])
  if (!p) return <p className="text-sm text-muted-foreground">There's no project called {project}.</p>
  return (
    <div ref={board} role="group" className={`flex gap-3 overflow-x-auto pb-2 ${className}`} aria-label={`${p.name} board`}>
      {columns.map((c, ci) => (
        <section
          key={c.status}
          aria-label={`${c.status}, ${c.tasks.length}`}
          className={`flex w-72 shrink-0 flex-col gap-2 rounded-xl border bg-muted/40 p-2 transition-colors ${over === c.status ? 'border-primary bg-primary/5' : ''}`}
          data-status={c.status}
        >
          <header className="flex items-center justify-between px-1 pt-1">
            <h3 className="text-sm font-medium">{c.status}</h3>
            <span className="rounded-md bg-background px-1.5 text-xs tabular-nums text-muted-foreground">{c.tasks.length}</span>
          </header>
          <ul className="flex flex-col gap-2">
            {c.tasks.map((t) => (
              <li key={t.path}>
                <div
                  draggable
                  // Focusable so the keyboard can move it: the arrow keys step it a column left or right
                  role="button"
                  tabIndex={0}
                  aria-roledescription="card"
                  aria-keyshortcuts="ArrowLeft ArrowRight"
                  aria-label={`${t.title}, in ${c.status}. Left and right arrow keys move it`}
                  data-task={t.path}
                  onDragStart={(e) => e.dataTransfer.setData(DRAG, t.path)}
                  onKeyDown={(e) => {
                    const to = columns[ci + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0)]
                    if (!to || to === c) return
                    e.preventDefault()
                    void moveTask(t.path, to.status).then(() => {
                      // Keep focus on the card in its new column
                      requestAnimationFrame(() => board.current?.querySelector<HTMLElement>(`[data-task="${CSS.escape(t.path)}"]`)?.focus())
                    })
                  }}
                  className="cursor-grab rounded-lg border bg-card p-3 text-card-foreground shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 active:cursor-grabbing"
                >
                  <p className="text-sm leading-snug">{t.title}</p>
                  <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    {t.id ? <span className="tabular-nums">{t.id}</span> : null}
                    {t.priority !== 'None' ? <span className="rounded bg-muted px-1">{t.priority}</span> : null}
                    {t.labels.map((l) => (
                      <span key={l} className="rounded bg-muted px-1">
                        {l}
                      </span>
                    ))}
                    {t.assignee ? <span className="ml-auto">{t.assignee}</span> : null}
                  </p>
                </div>
              </li>
            ))}
          </ul>
          <AddCard onAdd={(title) => addTask({ title, status: c.status })} />
        </section>
      ))}
    </div>
  )
}

function AddCard({ onAdd }: { onAdd(title: string): Promise<unknown> }) {
  const [title, setTitle] = useState('')
  return (
    <input
      value={title}
      onChange={(e) => setTitle(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' || e.nativeEvent.isComposing || !title.trim()) return
        void onAdd(title.trim())
        setTitle('')
      }}
      placeholder="Add a task"
      aria-label="Add a task"
      className="h-8 rounded-md border border-transparent bg-transparent px-2 text-sm outline-none placeholder:text-muted-foreground hover:bg-background focus-visible:border-ring focus-visible:bg-background focus-visible:ring-[3px] focus-visible:ring-ring/50"
    />
  )
}
