import { columns as columnsOf, type Project, type Task, type TaskInput } from '@hatch/team-model'
import type { FrontmatterValue } from '@hatch/markdown'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useHatch, useLive } from './provider.tsx'
import { useVaultValue } from './useVaultVersion.ts'

export interface BoardColumn {
  status: string
  tasks: Task[]
}

export interface Board {
  /** The project, or null when there's no project by that name (yet, or any more) */
  project: Project | null
  /** Every task on the board, as the notes say now (moves in flight included) */
  tasks: Task[]
  /** The project's statuses in order, then any others its tasks use, each with its tasks by priority */
  columns: BoardColumn[]
  /** Set a task's status. Shows at once, here and on the others' boards, while the note is written */
  moveTask(path: string, status: string): Promise<void>
  /** A new task, assigned to you unless you say otherwise */
  addTask(input: TaskInput): Promise<Task>
  /** Change a task's properties. Fields you don't name stay as written */
  updateTask(path: string, patch: Record<string, FrontmatterValue | undefined>): Promise<void>
}

const NONE: Task[] = []

/**
 * A board over a project's tasks. Each task is a note in Projects/<name>/,
 * so anything that writes the files (an agent, sync, Obsidian) shows up here.
 *
 *   const { columns, moveTask } = useBoard('Website')
 *
 * @param name The project's name (Website) or folder (Projects/Website)
 */
export function useBoard(name: string): Board {
  const { team, me } = useHatch()
  // Both are cached by the workspace until a note under Projects/ changes, so a chat post never redraws a board
  const projects = useVaultValue((_, t) => t.projects())
  const all = useVaultValue((_, t) => t.tasks())
  const project = useMemo(() => projects.find((p) => p.folder === name) ?? projects.find((p) => p.name === name) ?? null, [projects, name])
  // Moves in flight: shown before the note is written (here) or before the disk catches up (on other boards)
  const [moving, setMoving] = useState<ReadonlyMap<string, string>>(new Map())
  // The same, for moveTask: a quick drag back compares with where the card shows, not where the note is yet
  const movingNow = useRef(moving)
  useEffect(() => {
    movingNow.current = moving
  })
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>())
  useEffect(() => {
    const all = timers.current
    return () => {
      for (const t of all) clearTimeout(t)
    }
  }, [])
  const settle = useCallback((path: string, status: string) => {
    setMoving((m) => {
      if (m.get(path) !== status) return m
      const next = new Map(m)
      next.delete(path)
      return next
    })
  }, [])
  const send = useLive(`board:${project?.folder ?? name}`, (h) => {
    if (h.t === 'move') {
      setMoving((m) => new Map(m).set(h.path, h.status))
      // Shown for a few seconds at most: if the disk never says so, the move didn't happen
      const t = setTimeout(() => {
        timers.current.delete(t)
        settle(h.path, h.status)
      }, 5000)
      timers.current.add(t)
    }
  })
  const tasks = useMemo(() => {
    if (!project) return NONE
    const mine = all.filter((t) => t.project === project.folder)
    return moving.size ? mine.map((t) => (moving.has(t.path) && moving.get(t.path) !== t.status ? { ...t, status: moving.get(t.path)! } : t)) : mine
  }, [all, project, moving])
  const columns = useMemo(() => (project ? columnsOf(project, tasks) : []), [project, tasks])

  const moveTask = useCallback(
    async (path: string, status: string) => {
      const now = team.task(path)
      if (!now || (movingNow.current.get(path) ?? now.status) === status) return
      setMoving((m) => {
        const next = new Map(m).set(path, status)
        movingNow.current = next
        return next
      })
      send({ t: 'move', by: me, path, status })
      try {
        await team.updateTask(path, { status })
      } finally {
        settle(path, status)
      }
    },
    [team, me, send, settle],
  )
  const addTask = useCallback(
    async (input: TaskInput) => {
      if (!project) throw new Error(`There's no project called "${name}"`)
      return team.createTask(project, { assignee: me || null, ...input })
    },
    [team, project, name, me],
  )
  const updateTask = useCallback((path: string, patch: Record<string, FrontmatterValue | undefined>) => team.updateTask(path, patch), [team])
  return { project, tasks, columns, moveTask, addTask, updateTask }
}
