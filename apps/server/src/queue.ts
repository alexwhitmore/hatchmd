import type Database from 'better-sqlite3'
import type { Reporter } from '@hatch/errors'
import { randomUUID } from 'node:crypto'
import { NO_TRACING, type Tracer } from './tracing.ts'
import { clock } from './clock.ts'

/**
 * Work that runs after the response and must not be lost: sending a
 * newsletter issue to every subscriber, say. Jobs are rows in the `job`
 * table, so a restart picks up where the last process stopped, and a job
 * that throws runs again later, waiting twice as long each time, until its
 * tries run out. Failed jobs stay in the table with their error.
 *
 * Features register what each kind of job does from their `routes`, then push
 * jobs with a small JSON payload:
 *
 *   ctx.queue.handle('newsletter.send', async (p: SendJob) => { ... }, { tries: 3 })
 *   ctx.queue.push('newsletter.send', { issueId, to })
 *
 * The server starts the queue. Tests don't: they call `await t.queue.work()`
 * to run every job that's due, the way the worker would.
 */

interface JobOptions {
  /** Runs before the job counts as failed. 3 by default. */
  tries?: number
  /** Wait before the first retry, doubling each time. A minute by default. */
  backoff?: number
}

export interface Queue {
  handle<T>(kind: string, run: (payload: T, job: { attempt: number }) => unknown, opts?: JobOptions): void
  /** Adds a job. `delay` holds it back for some milliseconds. */
  push(kind: string, payload: unknown, opts?: { delay?: number }): void
  /** Adds several jobs of one kind at once, all or none */
  pushAll(kind: string, payloads: unknown[]): void
  /** Deletes failed jobs older than `ms` (their payloads can hold email addresses). Returns how many. */
  prune(ms: number): number
  /** Runs every job that's due, until none are left. Returns how many ran. */
  work(): Promise<number>
  /** Jobs that ran out of tries, newest first */
  failed(): { id: string; kind: string; error: string; failedAt: number }[]
  start(): void
  stop(): void
}

/** How long a job may run before another worker may take it. Well past a slow batch, so none is sent twice. */
const LEASE_MS = 60 * 60_000
/** Jobs running at once */
const WORKERS = 4

/** The queue on the server's database. Its table comes from the core migrations in db.ts. */
export function createQueue(db: Database.Database, errors?: Reporter | null, tracer: Tracer = NO_TRACING): Queue {
  const handlers = new Map<string, { run: (payload: unknown, job: { attempt: number }) => unknown; tries: number; backoff: number }>()
  const q = {
    add: db.prepare(`insert into job (id, kind, payload, run_at, created_at) values (?, ?, ?, ?, ?)`),
    claim: db.prepare(
      `update job set attempts = attempts + 1, locked_until = ? where id = (select id from job where failed_at is null and run_at <= ? and locked_until <= ? order by run_at, created_at limit 1) returning id, kind, payload, attempts`,
    ),
    done: db.prepare(`delete from job where id = ?`),
    retry: db.prepare(`update job set run_at = ?, locked_until = 0, error = ? where id = ?`),
    fail: db.prepare(`update job set failed_at = ?, locked_until = 0, error = ? where id = ?`),
    unlock: db.prepare(`update job set locked_until = 0 where failed_at is null`),
    failed: db.prepare(`select id, kind, error, failed_at from job where failed_at is not null order by failed_at desc limit 100`),
    prune: db.prepare(`delete from job where failed_at is not null and failed_at < ?`),
  }
  let started = false
  let running: Promise<number> | null = null
  let again = false

  const runOne = async (): Promise<boolean> => {
    const now = clock.now()
    const job = q.claim.get(now + LEASE_MS, now, now) as { id: string; kind: string; payload: string; attempts: number } | undefined
    if (!job) return false
    const h = handlers.get(job.kind)
    try {
      if (!h) throw new Error(`No handler for jobs of kind "${job.kind}"`)
      const run = h.run
      // The payload stays out of the span: it can hold addresses
      await tracer.span(`job ${job.kind}`, { 'hatch.job': job.kind, 'hatch.attempt': job.attempts }, () => run(JSON.parse(job.payload), { attempt: job.attempts }), { kind: 'consumer', root: true })
      q.done.run(job.id)
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e)
      if (h && job.attempts < h.tries) q.retry.run(clock.now() + h.backoff * 2 ** (job.attempts - 1), error, job.id)
      else {
        q.fail.run(clock.now(), error, job.id)
        console.error(`job ${job.kind} failed for good:`, error)
        errors?.capture(e, { mechanism: 'queue', tags: { job: job.kind } })
      }
    }
    return true
  }

  const drain = async () => {
    let ran = 0
    do {
      again = false
      await Promise.all(
        Array.from({ length: WORKERS }, async () => {
          while (await runOne()) ran++
        }),
      )
    } while (again)
    return ran
  }

  const work = () => {
    if (running) {
      again = true
      return running
    }
    running = drain().finally(() => {
      running = null
    })
    return running
  }

  return {
    handle(kind, run, opts = {}) {
      if (handlers.has(kind)) throw new Error(`Two handlers for jobs of kind "${kind}"`)
      handlers.set(kind, { run: run as (payload: unknown, job: { attempt: number }) => unknown, tries: opts.tries ?? 3, backoff: opts.backoff ?? 60_000 })
    },
    push(kind, payload, opts = {}) {
      const now = clock.now()
      q.add.run(randomUUID(), kind, JSON.stringify(payload), now + (opts.delay ?? 0), now)
      // Draining runs other people's jobs too, so never inside the traced request that pushed this one
      if (started) void tracer.detach(work)
    },
    pushAll(kind, payloads) {
      const now = clock.now()
      db.transaction(() => {
        for (const p of payloads) q.add.run(randomUUID(), kind, JSON.stringify(p), now, now)
      })()
      if (started) void tracer.detach(work)
    },
    prune: (ms) => q.prune.run(clock.now() - ms).changes,
    work,
    failed: () => (q.failed.all() as { id: string; kind: string; error: string; failed_at: number }[]).map((r) => ({ id: r.id, kind: r.kind, error: r.error, failedAt: r.failed_at })),
    start() {
      if (started) return
      started = true
      // One server process: jobs still locked were cut off by the last restart
      q.unlock.run()
      void work()
    },
    stop() {
      started = false
    },
  }
}

/**
 * Runs each job as it's pushed, in this process, with no table: for callers
 * that build an app without a queue. Retries and restarts aren't covered.
 */
export function syncQueue(): Queue {
  const handlers = new Map<string, (payload: unknown, job: { attempt: number }) => unknown>()
  const push = (kind: string, payload: unknown) => {
    const run = handlers.get(kind)
    if (!run) throw new Error(`No handler for jobs of kind "${kind}"`)
    void Promise.resolve()
      .then(() => run(JSON.parse(JSON.stringify(payload)), { attempt: 1 }))
      .catch((e: unknown) => console.error(`job ${kind} failed:`, e instanceof Error ? e.message : e))
  }
  return {
    handle(kind, run) {
      handlers.set(kind, run as (payload: unknown, job: { attempt: number }) => unknown)
    },
    push,
    pushAll(kind, payloads) {
      for (const p of payloads) push(kind, p)
    },
    work: async () => 0,
    failed: () => [],
    prune: () => 0,
    start() {},
    stop() {},
  }
}
