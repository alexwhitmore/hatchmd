import { serve } from '@hono/node-server'
import { WebSocketServer } from 'ws'
import { createApp } from './app.ts'
import { createLimits } from './limits.ts'
import { createAuditStore } from './audit.ts'
import { type Config, ConfigError, config } from './config.ts'
import { createTracer } from './tracing.ts'
import { createSchedule } from './schedule.ts'
import { createAuth, migrate, openDb } from './auth.ts'
import { blobsFromEnv } from './blobs.ts'
import { createSyncStore } from './sync.ts'
import { createSitesStore } from './sites.ts'
import { createNewsletterStore } from './newsletter.ts'
import { createMailer } from './mail.ts'
import { createCareersStore } from './careers.ts'
import { createNotifyStore } from './notify.ts'
import { createFormsStore } from './forms.ts'
import { createVotesStore } from './votes.ts'
import { createAbuseStore } from './abuse.ts'
import { createDomainsStore, fileResolver } from './domains.ts'
import { createAnalyticsStore } from './analytics.ts'
import { type BillingStore, createBillingStore } from './billing.ts'
import { stripeFromEnv } from './stripe.ts'
import { watchProcess } from '@hatch/errors/node'
import { createQueue } from './queue.ts'
import { clock } from './clock.ts'

// Every setting is checked before anything starts. A bad one stops here with a list of what to fix.
let cfg: Config
try {
  cfg = config()
} catch (e) {
  if (!(e instanceof ConfigError)) throw e
  console.error(e.message)
  process.exit(1)
}
const { port, url: baseURL, origins, dbPath } = cfg

// Crash reports, when HATCH_ERROR_DSN is set (see docs/errors.md)
const errors = watchProcess({ dsn: cfg.errorDsn, runtime: 'server', release: cfg.release, environment: cfg.environment, exit: true })

const db = openDb(dbPath)
const mailer = createMailer()
const { blobs, background } = blobsFromEnv(db)
// Billing is on when a provider is configured (STRIPE_SECRET_KEY). Without it every account gets every feature.
const provider = stripeFromEnv()
let billing: BillingStore | undefined
const auth = createAuth({ dbPath, db, baseURL, trustedOrigins: origins, mailer, blobs, signups: cfg.signups, beforeDelete: async (userId) => billing?.beforeDelete(userId) })
await migrate(auth)
if (provider) billing = createBillingStore(db, provider)
const plans = billing?.entitlements
// After switching to R2, files still in the database move over in the background
if (background)
  void background()
    .then((n) => n && console.log(`moved ${n} files to R2`))
    .catch((e) => console.error('moving files to R2 stopped, it will resume on the next start:', (e as Error).message))

// Visit counts are written every few seconds. The last ones go to disk when the process ends, crash included (writes are synchronous).
const analytics = createAnalyticsStore(db)
process.once('exit', () => {
  analytics.flush()
  // Keeps the planner's statistics fresh for the next start (see openDb)
  db.pragma('optimize')
})
// The last spans get two seconds to reach the collector, then the server exits (a second signal exits at once)
let stopping = false
for (const sig of ['SIGTERM', 'SIGINT'] as const)
  process.on(sig, () => {
    if (stopping) process.exit(0)
    stopping = true
    void Promise.race([
      tracer.flush(),
      new Promise((r) => {
        setTimeout(r, 2000).unref()
      }),
    ]).finally(() => process.exit(0))
  })
// Live editing messages are capped well below this, and the server closes anyone who sends more
// Sweeps and checks the features scheduled while mounting, started once the app is built
// Opt-in tracing, only to the operator's collector, only for people who turned it on (tracing.ts)
const tracer = createTracer({ endpoint: cfg.otelEndpoint, headers: cfg.otelHeaders, version: cfg.release })
const schedule = createSchedule(errors, tracer)
// Jobs that outlive a request, like sending an issue. Due retries are picked up every half minute.
const queue = createQueue(db, errors, tracer)
// Not traced itself: every half minute, and its jobs each get their own trace
schedule.every(30_000, 'queue', () => queue.work(), { trace: false })
if (tracer.on) schedule.every(5000, 'tracing', () => tracer.flush(), { trace: false })
schedule.every(clock.days(1), 'failed jobs sweep', () => queue.prune(clock.days(30)))
schedule.every(clock.hours(6), 'database optimize', () => db.pragma('optimize'))
const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 })
// Sign-in limits that survive restarts. Off while developing and in the browser suites, which make many accounts from one address.
const limits = cfg.production ? createLimits(db) : undefined
serve(
  {
    fetch: createApp(auth, origins, createSyncStore(db, blobs, undefined, plans), createSitesStore(db, blobs), {
      newsletter: createNewsletterStore(db),
      careers: createCareersStore(db, blobs),
      forms: createFormsStore(db, blobs),
      votes: createVotesStore(db),
      audit: createAuditStore(db),
      abuse: createAbuseStore(db),
      domains: createDomainsStore(db),
      notify: { store: createNotifyStore(db), db },
      analytics,
      resolver: cfg.dnsFile ? fileResolver(cfg.dnsFile) : undefined,
      mailer,
      billing,
      errors,
      schedule,
      queue,
      limits,
      tracer,
      log: cfg.accessLog ? (line) => process.stdout.write(`${JSON.stringify(line)}\n`) : undefined,
    }).fetch,
    port,
    websocket: { server: wss },
  },
  () => {
    schedule.start()
    queue.start()
    console.log(`hatch server on ${baseURL}`)
  },
)
