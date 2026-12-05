import type Database from 'better-sqlite3'
import { clock } from './clock.ts'
import { migrateApp } from './db.ts'
import type { SiteModule } from './features.ts'
import { onInboxAdd } from './inbox.ts'
import { routes as contract } from '@hatch/api'
import { api } from './api.ts'
import type { Mailer } from './mail.ts'

/**
 * Notifications: telling a site's owner by email that something arrived (a
 * form response, a job application) while the app is closed. On by default,
 * set per site. One message per kind of thing after a few quiet minutes
 * ("3 new responses"), never per item, and never with what people wrote: the
 * app brings that into the vault. (Webhooks for form responses are their own
 * feature, in webhooks.ts.)
 *
 * Every send is a queued job. A count is taken off only after its email is
 * out, so a restart or a provider that's down for a while loses nothing.
 */

/** Quiet time before an email goes out, so a burst becomes one message */
export const DIGEST_DELAY = 5 * 60_000

/** How the email names what arrived. Item kinds in the inbox map to these. */
const EVENTS: Record<string, { one: string; many: string }> = {
  form: { one: 'a new form response', many: 'new form responses' },
  application: { one: 'a new job application', many: 'new job applications' },
}

export interface NotifySettings {
  email: boolean
}

export function createNotifyStore(db: Database.Database) {
  migrateApp(db)
  const q = {
    get: db.prepare(`select email from site_notify where site_id = ?`),
    put: db.prepare(`insert into site_notify (site_id, email, updated_at) values (?, ?, ?) on conflict (site_id) do update set email = excluded.email, updated_at = excluded.updated_at`),
    bump: db.prepare(`update notify_digest set count = count + 1 where site_id = ? and kind = ?`),
    start: db.prepare(`insert into notify_digest (site_id, kind, count, started_at) values (?, ?, 1, ?)`),
    peek: db.prepare(`select count from notify_digest where site_id = ? and kind = ?`),
    settle: db.prepare(`update notify_digest set count = count - ? where site_id = ? and kind = ? returning count`),
    clear: db.prepare(`delete from notify_digest where site_id = ? and kind = ? and count <= 0`),
    site: db.prepare(`select s.id, s.slug, s.title, u.email, u.emailVerified as verified from site s join user u on u.id = s.user_id where s.id = ?`),
  }
  const settings = (siteId: string): NotifySettings => {
    const r = q.get.get(siteId) as { email: number } | undefined
    return { email: r ? !!r.email : true }
  }
  return {
    settings,
    save(siteId: string, s: Partial<NotifySettings>): NotifySettings {
      const next = { email: s.email ?? settings(siteId).email }
      q.put.run(siteId, next.email ? 1 : 0, clock.now())
      return next
    },
    /** Counts one item toward the site's next email. True when it's the first, so the caller schedules the send. */
    count: (siteId: string, kind: string) => db.transaction(() => q.bump.run(siteId, kind).changes === 0 && q.start.run(siteId, kind, clock.now()).changes === 1).immediate(),
    /** How many items the next email is about. The count stays until `settle`, so an email that doesn't go is retried with it. */
    pending: (siteId: string, kind: string) => (q.peek.get(siteId, kind) as { count: number } | undefined)?.count ?? 0,
    /** Takes off the n items an email covered. Returns how many arrived meanwhile, which need an email of their own. */
    settle: (siteId: string, kind: string, n: number) =>
      db
        .transaction(() => {
          const left = (q.settle.get(n, siteId, kind) as { count: number } | undefined)?.count ?? 0
          q.clear.run(siteId, kind)
          return Math.max(0, left)
        })
        .immediate(),
    site: (siteId: string) => (q.site.get(siteId) as { id: string; slug: string; title: string; email: string; verified: number } | undefined) ?? null,
  }
}

export type NotifyStore = ReturnType<typeof createNotifyStore>

interface MailJob {
  siteId: string
  kind: string
}

/** Settings at /api/sites/:id/notifications, and the job that sends */
export function notifyModule(store: NotifyStore, o: { db: Database.Database }): SiteModule {
  return {
    feature: 'notify',
    routes(app, _host, { queue, mailer, origins }) {
      // The web app's address, for the link in emails
      const schedule = (job: MailJob) => queue.push('notify.mail', job, { delay: DIGEST_DELAY })
      queue.handle<MailJob>('notify.mail', (job) => sendDigest(store, mailer, job, origins[0], schedule), { tries: 3 })
      onInboxAdd(o.db, (e) => {
        if (!EVENTS[e.kind] || !store.settings(e.siteId).email) return
        // The count and its job commit together (the queue is in the same database), so a crash between them can't strand a count with no email coming
        o.db.transaction(() => {
          if (store.count(e.siteId, e.kind)) schedule({ siteId: e.siteId, kind: e.kind })
        })()
      })

      api(app, contract.notifications, (_c, { site }) => store.settings(site.id))
      api(app, contract.setNotifications, (_c, { site, body }) => store.save(site.id, { email: body.email }))
    },
    visit: async () => null,
  }
}

async function sendDigest(store: NotifyStore, mailer: Mailer | undefined, job: MailJob, appUrl: string | undefined, schedule: (job: MailJob) => void) {
  const n = store.pending(job.siteId, job.kind)
  const what = EVENTS[job.kind]
  const site = store.site(job.siteId)
  // Mail goes only to a confirmed address, and only while the owner wants it
  if (!n || !what || !site || !site.verified || !mailer?.configured || !store.settings(site.id).email) {
    if (n) store.settle(job.siteId, job.kind, n)
    return
  }
  const subject = n === 1 ? `${site.title} has ${what.one}` : `${site.title} has ${n} ${what.many}`
  const text = [
    `${subject}.`,
    '',
    `Open Hatch to bring ${n === 1 ? 'it' : 'them'} into your vault.${appUrl ? `\n${appUrl}` : ''}`,
    '',
    `To stop these emails, turn off email notifications in ${site.title}’s publish settings.`,
  ].join('\n')
  // A send that fails leaves the count for the queue's retry. The count comes off only once the email is out,
  // so a crash in between sends it twice rather than never.
  await mailer.send({ to: site.email, subject, text, stream: 'transactional' })
  if (store.settle(site.id, job.kind, n)) schedule(job)
}
