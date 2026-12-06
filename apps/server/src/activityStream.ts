import { randomBytes } from 'node:crypto'
import { routes } from '@hatch/api'
import type Database from 'better-sqlite3'
import type { Context, Hono } from 'hono'
import { api } from './api.ts'
import type { AuditEvent, WorkspaceEventKind, WorkspaceFilter } from './audit.ts'
import { EXPORT_MAX } from './audit.ts'
import type { WorkspaceEvent } from './auth.ts'
import { clock } from './clock.ts'
import { fail } from './failure.ts'
import type { AppEnv, ModuleContext } from './features.ts'
import { rateLimit } from './mail.ts'
import { openOrNull, SEALED_FOR, type Sealer, sealerFor, UNREADABLE_SECRET } from './sealed.ts'
import { ownerGate } from './signinRules.ts'
import { type Deliver, DeliveryError, deliver as realDeliver, signature, webhookProblem } from './webhooks.ts'
import type { WorkspacesStore } from './workspaces.ts'

/**
 * A workspace's activity for its admins (the events themselves are audit.ts):
 *
 * - Filtered by kind, by who did it and by time, and downloaded as CSV or JSON.
 * - Streamed to the company's SIEM as it happens: each new event is POSTed to
 *   one https address an owner sets, signed the way form webhooks are
 *   (X-Hatch-Timestamp, X-Hatch-Signature over "<timestamp>.<body>"). The same
 *   network rules apply: only the public internet, no redirects. A delivery
 *   is tried a few times over about a quarter of an hour, then dropped, and
 *   the failure shows in Settings. After PAUSE_AFTER dropped events in a row
 *   the stream pauses, so a dead address can't hold the job queue, until a
 *   test goes through or the address changes. Events can arrive out of order:
 *   each carries its id and time. The events stay in Hatch either way.
 * - Changing or removing the address first tells the old one, so a SIEM that's
 *   cut off sees why.
 *
 * Setting or removing the address takes an owner who entered their password in
 * the last 10 minutes, and emails every owner: it decides where the members'
 * addresses and sign-ins go.
 */

export interface ActivityStream {
  url: string
  /** Null when it won't open (sealed with another auth secret): nothing goes out until the address is set again */
  secret: string | null
  createdAt: number
  lastSentAt: number | null
  lastError: string | null
  failures: number
}

const TRIES = 4
/** Events dropped in a row before the stream pauses */
const PAUSE_AFTER = 10
/** Downloads per workspace per hour */
const exportLimit = rateLimit('activity-export', 30, 60 * 60_000)
/** Test events per workspace per hour */
const testLimit = rateLimit('activity-test', 10, 60 * 60_000)

function createStreamStore(db: Database.Database) {
  const q = {
    get: db.prepare(`select url, secret, created_at as createdAt, last_sent_at as lastSentAt, last_error as lastError, failures from activity_stream where workspace_id = ?`),
    set: db.prepare(
      `insert into activity_stream (workspace_id, url, secret, created_at) values (?, ?, ?, ?) on conflict (workspace_id) do update set url = excluded.url, last_error = null, failures = 0`,
    ),
    remove: db.prepare(`delete from activity_stream where workspace_id = ?`),
    renew: db.prepare(`update activity_stream set secret = ? where workspace_id = ?`),
    sent: db.prepare(`update activity_stream set last_sent_at = ?, last_error = null, failures = 0 where workspace_id = ?`),
    failed: db.prepare(`update activity_stream set last_error = ?, failures = failures + ? where workspace_id = ?`),
  }
  // The secret is sealed at rest, bound to its workspace (sealed.ts)
  let sealed: Sealer | undefined
  const seal = () => (sealed ??= sealerFor(db, SEALED_FOR.stream))
  return {
    get(workspaceId: string): ActivityStream | null {
      const r = q.get.get(workspaceId) as (ActivityStream & { secret: string }) | undefined
      return r ? { ...r, secret: openOrNull(seal(), r.secret, workspaceId) } : null
    },
    /** A workspace keeps its secret when its address changes, so the receiver needn't change too. True when the secret is new. */
    set(workspaceId: string, url: string): boolean {
      const had = this.get(workspaceId)
      const fresh = () => seal().seal(`whsec_${randomBytes(24).toString('base64url')}`, workspaceId)
      q.set.run(workspaceId, url, fresh(), clock.now())
      // A secret that won't open is lost for good: setting the address again makes a new one
      if (had?.secret === null) q.renew.run(fresh(), workspaceId)
      return !had || had.secret === null
    },
    remove: (workspaceId: string) => q.remove.run(workspaceId).changes > 0,
    sent: (workspaceId: string) => void q.sent.run(clock.now(), workspaceId),
    /** A try failed. `dropped` when the event is given up on, which counts toward pausing. */
    failed: (workspaceId: string, why: string, dropped: boolean) => void q.failed.run(why.slice(0, 300), dropped ? 1 : 0, workspaceId),
  }
}

/** What the SIEM gets for one event */
function streamBody(e: AuditEvent, workspace: { id: string; name: string }, test = false) {
  return JSON.stringify({
    type: 'workspace.activity',
    ...(test ? { test: true } : {}),
    id: e.id,
    at: new Date(e.at).toISOString(),
    workspace,
    actor: e.actor,
    action: e.action,
    detail: e.detail,
  })
}

/** A spreadsheet can run a cell that starts like a formula: those get a leading quote */
const cell = (v: string) => {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export function activityCsv(events: AuditEvent[]): string {
  const rows = [['id', 'time', 'action', 'actor_email', 'actor_name', 'detail']]
  for (const e of events) rows.push([String(e.id), new Date(e.at).toISOString(), e.action, e.actor?.email ?? '', e.actor?.name ?? '', e.detail])
  return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`
}

const filterOf = (query: { kind?: WorkspaceEventKind; actor?: string; since?: number; until?: number }): WorkspaceFilter => ({
  kind: query.kind,
  actor: query.actor || undefined,
  since: query.since,
  until: query.until,
})

export function mountActivity(app: Hono<AppEnv>, ctx: ModuleContext, o: { store: WorkspacesStore; deliver?: Deliver }) {
  const { auth, audit, queue } = ctx
  const db = auth.options.database
  const streams = createStreamStore(db)
  const gate = ownerGate(auth, db, o.store, ctx.mailer)
  const deliver = o.deliver ?? realDeliver
  const send = async (workspaceId: string, body: string) => {
    const s = streams.get(workspaceId)
    if (!s) return
    if (s.secret === null) throw new DeliveryError(UNREADABLE_SECRET, true)
    await deliver(s.url, body, signature(s.secret, body))
  }

  // Each new workspace event goes out, if its workspace streams. The body is made when it's sent, so a trimmed or
  // forgotten event never leaves, and no address sits in the job table.
  audit.listen((workspaceId, eventId) => {
    const s = streams.get(workspaceId)
    if (s && s.failures < PAUSE_AFTER) queue.push('activity.stream', { eventId })
  })
  queue.handle<{ eventId: number }>(
    'activity.stream',
    async ({ eventId }, { attempt }) => {
      const e = audit.workspaceEvent(eventId)
      if (!e) return
      const name = o.store.name(e.workspaceId)
      if (name === null) return
      try {
        await send(e.workspaceId, streamBody(e, { id: e.workspaceId, name }))
        streams.sent(e.workspaceId)
      } catch (err) {
        const why = err instanceof DeliveryError ? err.message : 'the address couldn’t be reached'
        const dropped = (err instanceof DeliveryError && err.permanent) || attempt >= TRIES
        // Shown at once, so Settings doesn't look healthy while retries run
        streams.failed(e.workspaceId, why, dropped)
        if (dropped) return
        throw err
      }
    },
    { tries: TRIES, backoff: 60_000 },
  )
  auth.workspaceEvents.add((e: WorkspaceEvent) => {
    if (e.kind === 'delete') streams.remove(e.workspaceId)
  })

  // Collectors often put their key in the path or query, so admins who aren't owners see only where it goes
  const out = (s: ActivityStream, owner: boolean) => ({
    url: owner ? s.url : `${new URL(s.url).origin}/…`,
    createdAt: s.createdAt,
    lastSentAt: s.lastSentAt,
    lastError: s.lastError,
    paused: s.failures >= PAUSE_AFTER,
  })
  const isOwner = (workspaceId: string, userId: string) => o.store.role(workspaceId, userId) === 'owner'
  /** Tell the address being left that the stream changed, so a SIEM that's cut off sees why. Best effort. */
  const tellOld = async (workspaceId: string, eventId: number) => {
    const e = audit.workspaceEvent(eventId)
    if (!e) return
    await send(workspaceId, streamBody(e, { id: workspaceId, name: o.store.name(workspaceId) ?? '' })).catch(() => undefined)
  }
  const lastEvent = (workspaceId: string) => audit.workspace(workspaceId, {}, 1)[0]?.id

  api(app, routes.exportWorkspaceActivity, async (c: Context, { params, query }) => {
    const s = await gate.manager(c, params.workspace)
    if (!exportLimit(params.workspace)) throw fail.rateLimited('You’ve downloaded the activity a lot this hour. Try again later.')
    const events = audit.workspace(params.workspace, filterOf(query), EXPORT_MAX)
    audit.record(s.user.id, { workspace: params.workspace }, 'workspace.activity.export', `${events.length} events as ${query.format.toUpperCase()}`)
    const day = new Date(clock.now()).toISOString().slice(0, 10)
    const headers = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
    if (query.format === 'json')
      return c.body(
        JSON.stringify({ workspace: { id: params.workspace, name: o.store.name(params.workspace) }, events: events.map((e) => ({ ...e, at: new Date(e.at).toISOString() })) }, null, 2),
        200,
        {
          ...headers,
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': `attachment; filename="hatch-activity-${day}.json"`,
        },
      )
    return c.body(activityCsv(events), 200, { ...headers, 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="hatch-activity-${day}.csv"` })
  })

  api(app, routes.activityStream, async (c, { params }) => {
    const me = await gate.manager(c, params.workspace)
    const s = streams.get(params.workspace)
    c.header('cache-control', 'no-store')
    return { stream: s ? out(s, isOwner(params.workspace, me.user.id)) : null }
  })

  api(app, routes.setActivityStream, async (c, { params, body }) => {
    // The secret can be in the answer: never kept in the replay cache for an Idempotency-Key
    if (c.req.header('idempotency-key') !== undefined) throw fail.input('Send this without an Idempotency-Key.')
    const url = (body.url ?? '').trim()
    const problem = webhookProblem(url)
    if (problem) throw fail.input(problem)
    const s = await gate.owner(c, params.workspace)
    const host = new URL(url).hostname
    const was = streams.get(params.workspace)
    const record = () => audit.record(s.user.id, { workspace: params.workspace }, 'workspace.stream.set', host)
    // Moving: the old address hears it first. Starting: the new one gets the event like any other.
    if (was && was.url !== url) {
      record()
      await tellOld(params.workspace, lastEvent(params.workspace)!)
    }
    const fresh = streams.set(params.workspace, url)
    if (!was || was.url === url) record()
    gate.tellOwners(params.workspace, s.user.email, `started sending its activity to ${host}`, {
      subject: `Activity is now sent to ${host}`,
      note: 'Every new event, with members’ email addresses and where they sign in from, now goes to that address.',
    })
    const now = streams.get(params.workspace)!
    c.header('cache-control', 'no-store')
    return { stream: out(now, true), ...(fresh && now.secret ? { secret: now.secret } : {}) }
  })

  api(app, routes.removeActivityStream, async (c, { params }) => {
    const s = await gate.owner(c, params.workspace)
    if (streams.get(params.workspace)) {
      audit.record(s.user.id, { workspace: params.workspace }, 'workspace.stream.remove')
      await tellOld(params.workspace, lastEvent(params.workspace)!)
      streams.remove(params.workspace)
      gate.tellOwners(params.workspace, s.user.email, 'stopped sending its activity elsewhere', {
        subject: 'Activity is no longer sent elsewhere',
        note: 'Your SIEM stops getting new events from now on.',
      })
    }
    return { ok: true as const }
  })

  // A made-up event now, so the admin sees it arrive (or why it didn't)
  api(app, routes.testActivityStream, async (c, { params }) => {
    const s = await gate.manager(c, params.workspace)
    if (!streams.get(params.workspace)) throw fail.input('Add an address first')
    if (!testLimit(params.workspace)) throw fail.rateLimited('You’ve sent a few tests this hour. Try again later.')
    const e: AuditEvent = { id: 0, at: clock.now(), actor: { id: s.user.id, email: s.user.email, name: s.user.name }, action: 'workspace.stream.set', detail: 'test' }
    try {
      await send(params.workspace, streamBody(e, { id: params.workspace, name: o.store.name(params.workspace) ?? '' }, true))
      streams.sent(params.workspace)
      return { ok: true as const }
    } catch (err) {
      // Only what deliver says (never a raw network error), so the test can't probe the server's network
      throw fail.input(`It didn’t go through: ${err instanceof DeliveryError ? err.message : 'the address couldn’t be reached'}.`, 'delivery-failed')
    }
  })
}
