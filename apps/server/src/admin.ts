import { createAbuseStore, mailOwnerTakedown, oneLine, REASONS } from './abuse.ts'
import { config } from './config.ts'
import { openDb } from './db.ts'
import { createMailer } from './mail.ts'
import { createQueue } from './queue.ts'
import { siteUrl } from './sites.ts'

/**
 * Abuse handling from the server's shell, for when a review link has
 * expired or no mail is set up. Uses the same database and env as the server:
 *
 *   pnpm --filter @hatch/server admin reports
 *   pnpm --filter @hatch/server admin takedown <site> "<reason the owner sees>"
 *   pnpm --filter @hatch/server admin restore <site>
 *   pnpm --filter @hatch/server admin jobs         queued jobs that ran out of tries
 */

const [cmd, slug = '', ...rest] = process.argv.slice(2)
const cfg = config()
const db = openDb(cfg.dbPath)
const store = createAbuseStore(db)
const opts = { baseURL: cfg.url, sitesHost: cfg.sitesHost }
const url = (s: string) => siteUrl(opts, s)

if (cmd === 'reports') {
  const open = store.list('open')
  if (!open.length) console.log('No open reports.')
  for (const r of open)
    console.log(
      `${new Date(r.createdAt).toISOString()}  ${r.slug}  ${REASONS[r.reason]}${r.takenDown ? '  (down)' : ''}\n  ${url(r.slug)}\n  ${oneLine(r.details).slice(0, 300)}${r.email ? `\n  from ${oneLine(r.email)}` : ''}\n`,
    )
} else if (cmd === 'takedown' && slug) {
  const s = store.takedown(slug, rest.join(' '))
  if (!s?.takenDown) {
    console.error(`No site called ${slug}.`)
    process.exitCode = 1
  } else {
    const told = await mailOwnerTakedown(createMailer(), s, s.takenDown.reason, url(s.slug))
    console.log(`${s.slug} is down. ${told ? `Emailed ${s.ownerEmail}.` : 'The owner wasn’t emailed (no mail set up, or their address isn’t confirmed).'}`)
  }
} else if (cmd === 'restore' && slug) {
  const s = store.restore(slug)
  if (!s) {
    console.error(`No site called ${slug}.`)
    process.exitCode = 1
  } else console.log(`${s.slug} is back up.`)
} else if (cmd === 'jobs') {
  const failed = createQueue(db).failed()
  if (!failed.length) console.log('No failed jobs.')
  for (const j of failed) console.log(`${new Date(j.failedAt).toISOString()}  ${j.kind}  ${oneLine(j.error).slice(0, 300)}`)
} else {
  console.error('Usage: admin reports | admin takedown <site> "<reason>" | admin restore <site> | admin jobs')
  process.exitCode = 1
}
db.close()
