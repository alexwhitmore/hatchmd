import { NO_TRACING, type Tracer } from './tracing.ts'
import type { Reporter } from '@hatch/errors'

/**
 * Work that runs on a timer: sweeping expired invites, deleting old
 * applications, rechecking custom domains. Features add tasks from their
 * `routes` with `ctx.schedule.every(...)`, never their own `setInterval`
 * (lint fails on that). The server starts the timers. Tests don't, and call
 * `schedule.run(name)` to run a task when they want it.
 *
 * A failing task is logged and reported, and runs again next time.
 */

export interface Schedule {
  /** Runs `task` every `ms` once the schedule starts. Names are unique and show in logs. */
  /** `trace: false` keeps a frequent task that does nothing itself out of traces */
  every(ms: number, name: string, task: () => unknown, o?: { trace?: boolean }): void
  /** Runs one task now, the way the timer would */
  run(name: string): Promise<void>
  /** Task names, in the order they were added */
  names(): string[]
  /** Starts the timers (the server does this once). Tasks added later start right away. */
  start(): void
  stop(): void
}

export function createSchedule(errors?: Reporter | null, tracer: Tracer = NO_TRACING): Schedule {
  const tasks = new Map<string, { ms: number; task: () => unknown; trace: boolean }>()
  const timers = new Map<string, ReturnType<typeof setInterval>>()
  let started = false

  const run = async (name: string) => {
    const t = tasks.get(name)
    if (!t) throw new Error(`No scheduled task named "${name}"`)
    try {
      await (t.trace ? tracer.span(`task ${name}`, { 'hatch.task': name }, () => t.task(), { root: true }) : t.task())
    } catch (e) {
      console.error(`${name} failed:`, e instanceof Error ? e.message : e)
      errors?.capture(e, { mechanism: 'schedule', tags: { task: name } })
    }
  }
  const startOne = (name: string, ms: number) => {
    const timer = setInterval(() => void run(name), ms)
    timer.unref()
    timers.set(name, timer)
  }

  return {
    every(ms, name, task, o = {}) {
      if (tasks.has(name)) throw new Error(`Two scheduled tasks are named "${name}"`)
      tasks.set(name, { ms, task, trace: o.trace !== false })
      if (started) startOne(name, ms)
    },
    run,
    names: () => [...tasks.keys()],
    start() {
      if (started) return
      started = true
      for (const [name, t] of tasks) startOne(name, t.ms)
    },
    stop() {
      started = false
      for (const timer of timers.values()) clearInterval(timer)
      timers.clear()
    },
  }
}
