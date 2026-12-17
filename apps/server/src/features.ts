import type { Tracer } from './tracing.ts'
import type { SiteId, UserId } from '@hatch/api'
import type Database from 'better-sqlite3'
import type { Context, Hono } from 'hono'
import type { HumanCheck } from './turnstile.ts'
import type { Auth } from './auth.ts'
import type { Mailer } from './mail.ts'
import type { Site, SitesStore } from './sites.ts'
import { type Env, serverEnv } from './config.ts'
import type { Schedule } from './schedule.ts'
import type { Queue } from './queue.ts'
import type { Audit } from './audit.ts'

/**
 * Every server feature, described the same way: what it is, which plan
 * entitlement turns it on, the limits it enforces and the schema changes it
 * owns. This file is the catalog a plan or a pricing page reads, so it holds
 * data only. The code that serves a feature is a module (below) in the
 * feature's own file.
 *
 * Adding a feature (`pnpm make feature <id> "<Title>"` does steps 1 and 3, with a test):
 * 1. Add it here with its limits and entitlement.
 * 2. Put its migrations in `migrations` (ids are global, shared with db.ts).
 * 3. Export a module from its file and add it in app.ts.
 *
 * Which plan has which entitlements, and its limits, is in plans.ts. Modules
 * ask `ctx.plans` (an `Entitlements`) before serving a paid feature.
 */

export type FeatureId = 'sync' | 'live' | 'sharing' | 'sites' | 'domains' | 'analytics' | 'newsletter' | 'forms' | 'careers' | 'votes' | 'notify'

export interface Limit {
  /** The value when no env var sets it */
  value: number
  /** Env var that changes it for a whole server */
  env?: string
  /** What it caps, for people */
  what: string
}

/** A request went past a limit or broke a rule. The API answers 400, or 507 when storage is full. */
export class LimitError extends Error {}

/** A limit's value now: from its env var when set, else the default */
export const limit = (l: Limit, env: Env = serverEnv()) => (l.env ? Number(env[l.env] ?? l.value) : l.value)

export interface Migration {
  id: number
  name: string
  up(db: Database.Database): void
}

/** A path on a published site that a feature answers, like `__form` */
export interface SitePath {
  match: RegExp
  /** Largest request body, in bytes. Smaller is safer: 16 KB unless the form carries a file. */
  maxBody?: number
}

export interface FeatureInfo {
  id: FeatureId
  title: string
  /** The plan entitlement that turns it on */
  entitlement: string
  /** Features it can't work without */
  needs: FeatureId[]
  limits: Record<string, Limit>
  migrations: Migration[]
  /** Paths it answers on a published site. They're never served as files, even with the feature off. */
  sitePaths: SitePath[]
}

const KB = 1024
const MB = 1024 * KB

export const FEATURES = {
  sync: {
    id: 'sync',
    title: 'Sync',
    entitlement: 'sync',
    needs: [],
    limits: {
      vaults: { value: 20, env: 'HATCH_MAX_VAULTS', what: 'Vaults per account' },
      bytes: { value: 5 * 1024 * MB, env: 'HATCH_MAX_BYTES', what: 'Bytes stored per account, across vaults' },
      files: { value: 200_000, env: 'HATCH_MAX_FILES', what: 'Live files per vault' },
      file: { value: 25 * MB, what: 'Largest file' },
      historyDays: { value: 365, env: 'HATCH_HISTORY_DAYS', what: 'Days a file’s older versions are kept on the server' },
      versions: { value: 100, what: 'Older versions kept per file' },
    },
    migrations: [
      {
        id: 22,
        name: 'page history',
        // Every accepted write, with who made it (sync.ts). A burst of saves by one person is one row, updated in place.
        // Blobs stay while a version or a live file points at them.
        up(db) {
          db.exec(`
            create table sync_version (
              id integer primary key,
              vault_id text not null references sync_vault(id) on delete cascade,
              path text not null,
              hash text not null,
              content text not null,
              size integer not null,
              rev integer not null,
              user_id text,
              since integer not null,
              at integer not null,
              deleted integer not null default 0,
              -- A newer version of the same path exists, so this one may go when its time is up
              superseded integer not null default 0
            ) strict;
            create index sync_version_path on sync_version (vault_id, path, id);
            create index sync_version_content on sync_version (vault_id, content);
            -- Only rows retention and the size cap may drop, so neither walks every file's current version
            create index sync_version_old on sync_version (vault_id, at) where superseded = 1 or deleted = 1;
            create index sync_version_oldest on sync_version (vault_id, id) where superseded = 1;
            alter table sync_vault add column history_bytes integer not null default 0;
            -- What each file holds now is where its history starts, so the first change after this keeps it
            insert into sync_version (vault_id, path, hash, content, size, rev, user_id, since, at, deleted)
              select vault_id, path, hash, content, size, rev, null, unixepoch() * 1000, unixepoch() * 1000, 0 from sync_file where deleted = 0;
            update sync_vault set history_bytes = (select coalesce(sum(size), 0) from sync_version v where v.vault_id = sync_vault.id);
          `)
        },
      },
      {
        id: 23,
        name: 'share roles',
        // The role an invite gives (sharing.ts). Members already have a role column, which was always 'editor'.
        up(db) {
          db.exec(`alter table vault_invite add column role text not null default 'editor'`)
        },
      },
      {
        id: 24,
        name: 'folder rules',
        // A role in one folder for one person or everyone (rules.ts). Rules naming someone go when they lose the vault (sharing.ts).
        up(db) {
          db.exec(`
            create table vault_rule (
              vault_id text not null references sync_vault(id) on delete cascade,
              folder text not null,
              folder_key text not null,
              who text not null,
              role text not null,
              set_at integer not null,
              set_by text,
              primary key (vault_id, folder_key, who)
            ) strict;
            alter table sync_vault add column rules_epoch integer not null default 0;
          `)
        },
      },
      {
        id: 26,
        name: 'invite links',
        // The hash of an invite's link code (sharing.ts): opening the link proves the inviter sent it, where mail can't confirm the address
        up(db) {
          db.exec(`alter table vault_invite add column code_hash text`)
        },
      },
      {
        id: 27,
        name: 'sealed deletes',
        // An encrypted vault's delete carries a proof sealed by a device with the key (sync.ts), so other devices can tell it from one the server made up
        up(db) {
          db.exec(`alter table sync_file add column proof text`)
        },
      },
      {
        id: 28,
        name: 'agent versions',
        // Which agent saved a version for the person (sync.ts), as the agent names itself. Null for the person's own saves
        up(db) {
          db.exec(`alter table sync_version add column agent text`)
        },
      },
    ],
    sitePaths: [],
  },
  live: {
    id: 'live',
    title: 'Live editing',
    entitlement: 'live',
    needs: ['sync'],
    limits: {
      tickets: { value: 30, what: 'Live tickets per account and per IP, per minute' },
    },
    migrations: [],
    sitePaths: [],
  },
  sharing: {
    id: 'sharing',
    title: 'Shared vaults',
    entitlement: 'share',
    needs: ['sync'],
    limits: {
      seats: { value: 50, env: 'HATCH_MAX_SEATS', what: 'People an account shares its vaults with, counted once across them' },
      invites: { value: 20, what: 'Invites an account may send per day' },
    },
    migrations: [
      {
        id: 7,
        name: 'shared vaults',
        up(db) {
          db.exec(`
            create table vault_member (
              vault_id text not null references sync_vault(id) on delete cascade,
              user_id text not null references user(id) on delete cascade,
              role text not null,
              added_at integer not null,
              primary key (vault_id, user_id)
            );
            create index vault_member_user on vault_member (user_id);
            -- Invites are by email, so the person may not have an account yet
            create table vault_invite (
              id text primary key,
              vault_id text not null references sync_vault(id) on delete cascade,
              email text not null,
              invited_by text not null references user(id) on delete cascade,
              created_at integer not null,
              expires_at integer not null
            );
            create unique index vault_invite_email on vault_invite (vault_id, email);
            create index vault_invite_for on vault_invite (email);
          `)
        },
      },
    ],
    sitePaths: [],
  },
  sites: {
    id: 'sites',
    title: 'Published sites',
    entitlement: 'publish',
    needs: [],
    limits: {
      sites: { value: 10, env: 'HATCH_MAX_SITES', what: 'Sites per account' },
      bytes: { value: 500 * MB, env: 'HATCH_MAX_SITE_BYTES', what: 'Bytes per account across sites, inboxes included' },
      upload: { value: 100 * MB, what: 'Largest site upload' },
    },
    migrations: [],
    sitePaths: [],
  },
  domains: {
    id: 'domains',
    title: 'Custom domains',
    entitlement: 'publish.domains',
    needs: ['sites'],
    limits: {
      perSite: { value: 1, what: 'Domains per site' },
      checks: { value: 30, what: 'DNS checks per account per 10 minutes' },
      changes: { value: 10, what: 'New domains per account per day' },
    },
    migrations: [
      {
        id: 5,
        name: 'custom domains for sites',
        up(db) {
          db.exec(`
            create table site_domain (
              site_id text primary key references site(id) on delete cascade,
              domain text not null,
              token text not null,
              created_at integer not null,
              verified_at integer,
              checked_at integer
            );
            -- Many sites may claim a domain, only one can prove it
            create index site_domain_name on site_domain (domain);
            create unique index site_domain_proven on site_domain (domain) where verified_at is not null;
            create index site_domain_checked on site_domain (checked_at) where verified_at is not null;
          `)
        },
      },
    ],
    sitePaths: [],
  },
  analytics: {
    id: 'analytics',
    title: 'Site analytics',
    entitlement: 'publish.analytics',
    needs: ['sites'],
    limits: {
      days: { value: 400, what: 'Days of visit counts kept' },
      rows: { value: 500, what: 'Pages and referrers counted per site per day' },
      pages: { value: 5000, what: 'Pages with a view count per site' },
    },
    migrations: [
      {
        id: 6,
        name: 'site analytics',
        up(db) {
          db.exec(`
            create table site_visitor (site_id text not null references site(id) on delete cascade, day text not null, visitor text not null, primary key (site_id, day, visitor));
            create index site_visitor_day on site_visitor (day);
            create table site_day (site_id text not null references site(id) on delete cascade, day text not null, views integer not null, visitors integer not null, primary key (site_id, day));
            create index site_day_day on site_day (day);
            create table site_page_day (site_id text not null references site(id) on delete cascade, day text not null, path text not null, views integer not null, primary key (site_id, day, path));
            create index site_page_day_day on site_page_day (day);
            create table site_referrer_day (site_id text not null references site(id) on delete cascade, day text not null, host text not null, views integer not null, primary key (site_id, day, host));
            create index site_referrer_day_day on site_referrer_day (day);
          `)
        },
      },
      {
        id: 13,
        name: 'form responses per day',
        up(db) {
          db.exec(`
            -- Responses per form per day, so the owner can see how many visitors fill each form in
            create table site_form_day (site_id text not null references site(id) on delete cascade, day text not null, form_id text not null, responses integer not null, primary key (site_id, day, form_id));
            create index site_form_day_day on site_form_day (day);
          `)
        },
      },
      {
        id: 25,
        name: 'page views ever',
        up(db) {
          db.exec(`
            -- Views of each page since counting began, for the counts a site can show (viewCounts.ts). Daily rows go after a while, these stay
            create table site_page_total (site_id text not null references site(id) on delete cascade, path text not null, views integer not null, primary key (site_id, path)) strict;
            insert into site_page_total (site_id, path, views) select site_id, path, sum(views) from site_page_day where path != '(other)' group by site_id, path;
          `)
        },
      },
    ],
    sitePaths: [],
  },
  newsletter: {
    id: 'newsletter',
    title: 'Email updates',
    entitlement: 'publish.newsletter',
    needs: ['sites'],
    limits: {
      subscribers: { value: 5000, env: 'HATCH_MAX_SUBSCRIBERS', what: 'Subscribers per site' },
      sends: { value: 10, what: 'Issues and tests an account may send per hour' },
      issue: { value: 2 * MB, what: 'Largest issue' },
    },
    migrations: [],
    sitePaths: [{ match: /^__(un)?subscribe/ }],
  },
  forms: {
    id: 'forms',
    title: 'Forms',
    entitlement: 'publish.forms',
    needs: ['sites'],
    limits: {
      waiting: { value: 1000, env: 'HATCH_MAX_SUBMISSIONS', what: 'Responses waiting per site' },
      perDay: { value: 300, env: 'HATCH_MAX_SUBMISSIONS_PER_DAY', what: 'Responses per site per day' },
    },
    migrations: [
      {
        id: 12,
        name: 'form webhooks',
        up(db) {
          db.exec(`
            -- Where a site's new form responses are POSTed, and the secret that signs them
            create table site_webhook (site_id text primary key references site(id) on delete cascade, url text not null, secret text not null, created_at integer not null);
          `)
        },
      },
    ],
    sitePaths: [{ match: /^__form$/, maxBody: 256 * KB }],
  },
  careers: {
    id: 'careers',
    title: 'Careers',
    entitlement: 'publish.careers',
    needs: ['sites'],
    limits: {
      waiting: { value: 300, env: 'HATCH_MAX_APPLICATIONS', what: 'Applications waiting per site' },
      resume: { value: 5 * MB, what: 'Largest resume' },
    },
    migrations: [
      {
        id: 8,
        name: 'hiring teams',
        up(db) {
          db.exec(`
            -- A careers site's hiring team is the people its synced vault is shared with
            alter table site add column vault_id text references sync_vault(id) on delete set null;
            create index site_vault on site (vault_id);
          `)
        },
      },
    ],
    sitePaths: [{ match: /^__apply$/, maxBody: 5 * MB + 64 * KB }],
  },
  votes: {
    id: 'votes',
    title: 'Roadmap votes',
    entitlement: 'publish.votes',
    needs: ['sites'],
    limits: {
      rows: { value: 100_000, env: 'HATCH_MAX_VOTES', what: 'Votes kept per site' },
      perIpPerDay: { value: 5, what: 'Votes per network per item per day' },
      followers: { value: 20_000, env: 'HATCH_MAX_FOLLOWERS', what: 'People following ideas per site' },
    },
    migrations: [
      {
        id: 11,
        name: 'roadmap followers',
        up(db) {
          db.exec(`
            -- People who asked for an email when an idea's status changes. Pending until they confirm.
            create table roadmap_follower (id text primary key, site_id text not null references site(id) on delete cascade, item text not null, email text not null, status text not null, confirm_hash text, confirm_expires integer, created_at integer not null, unique (site_id, item, email));
            create index roadmap_follower_item on roadmap_follower (site_id, item, status);
            create index roadmap_follower_confirm on roadmap_follower (confirm_hash);
            create index roadmap_follower_pending on roadmap_follower (status, confirm_expires);
            -- Each idea's status as of the last publish, so a status email goes out once per real change
            create table roadmap_status (site_id text not null references site(id) on delete cascade, item text not null, status text not null, primary key (site_id, item));
          `)
        },
      },
    ],
    sitePaths: [{ match: /^__votes?$/ }, { match: /^__(follow|follow\/confirm|unfollow)$/ }],
  },
  notify: {
    id: 'notify',
    title: 'Notifications',
    // On every plan (plans.ts): telling owners what arrived isn't a paid extra
    entitlement: 'publish.notify',
    needs: ['sites'],
    limits: {},
    migrations: [
      {
        id: 14,
        name: 'notifications',
        up(db) {
          db.exec(`
            create table site_notify (
              site_id text primary key references site(id) on delete cascade,
              email integer not null default 1,
              updated_at integer not null
            );
            create table notify_digest (
              site_id text not null references site(id) on delete cascade,
              kind text not null,
              count integer not null,
              started_at integer not null,
              primary key (site_id, kind)
            );
          `)
        },
      },
    ],
    sitePaths: [],
  },
} satisfies Record<FeatureId, FeatureInfo>

/** The site paths every feature answers, in one list */
export const SITE_PATHS: (SitePath & { feature: FeatureId })[] = Object.values(FEATURES).flatMap((f: FeatureInfo) => f.sitePaths.map((p) => ({ ...p, feature: f.id })))

// ---------------------------------------------------------------------------
// Modules: the code that serves a feature

export type AppEnv = { Variables: { userId: UserId; liveName: string; liveSession: string | null; requestId: string } }

/**
 * What an account may use: the features its plan turns on and its limits.
 * Without billing every account gets everything, up to the server's limits.
 */
export interface Entitlements {
  /** Billing is on, so plans decide */
  enforced: boolean
  has(userId: string, feature: FeatureId): boolean
  /** A limit for this account: its plan's value, never above the server's */
  limit(userId: string, feature: FeatureId, key: string): number
}

/** Every feature for every account, at the server's limits. Servers without billing use this. */
export const ALL_ENTITLED: Entitlements = {
  enforced: false,
  has: () => true,
  limit: (_userId, feature, key) => {
    const l = (FEATURES[feature].limits as Record<string, Limit | undefined>)[key]
    return l ? limit(l) : Infinity
  },
}

/** The answer when an account's plan doesn't include a feature. Clients show the message and offer the plans. */
export const planRequired = (c: Context, feature: FeatureId) => c.json({ message: `${FEATURES[feature].title} isn’t on your plan`, code: 'plan', feature }, 403)

/** What every module gets when it mounts */
export interface ModuleContext {
  auth: Auth
  /** Origins the web, desktop and mobile apps load from */
  origins: string[]
  plans: Entitlements
  /** Sends mail. When it's configured, accounts confirm their address. */
  mailer?: Mailer
  /** Timed work, like sweeping expired rows: `schedule.every(clock.hours(1), 'invites sweep', ...)` */
  schedule: Schedule
  /** Work after the response that must survive a restart: `queue.handle(kind, ...)`, then `queue.push(kind, payload)` */
  queue: Queue
  /** Who changed what: `audit.record(userId, { site: id }, 'site.publish', '12 files')` (see audit.ts) */
  audit: Audit
  /** Opt-in tracing (tracing.ts): `tracer.span('sync.write', { bytes }, () => ...)`. Never names, paths or bodies. */
  tracer: Tracer
}

/** A feature on a running server. Only modules whose store was set up are mounted. */
export interface ServerModule {
  feature: FeatureId
  /** API routes. Run once at startup, after auth, CORS and the error handler. */
  routes?(app: Hono<AppEnv>, ctx: ModuleContext): void
}

/** What a feature on published sites can ask of the hosting it runs on */
export interface SiteHost {
  sites: SitesStore
  secret: string
  mailer?: Mailer
  /** Sites share the API host, in a CSP sandbox with an opaque origin (no HATCH_SITES_HOST) */
  sandboxed: boolean
  /** The server is on https */
  secure: boolean
  siteUrl(slug: string): string
  /** Bytes the site's owner can still store */
  budget(siteId: SiteId): number
  /** Turnstile for this visitor's form, or null when it's off here (see turnstile.ts) */
  humanCheck(c: Context): HumanCheck | null
  /** A form on the site got a response: counted in the site's analytics, when its owner's plan has them */
  countResponse(siteId: SiteId, formId: string): void
  /** A small page for form answers and errors on a site */
  page(title: string, body: string): string
  escHtml(s: string): string
}

/** A feature that lives on published sites: forms, careers, email updates, votes */
export interface SiteModule {
  feature: FeatureId
  /** Owner API routes, under /api/sites/:id/ */
  routes?(app: Hono<AppEnv>, host: SiteHost, ctx: ModuleContext): void
  /** Answer a visitor at one of this feature's site paths. Null answers 404. */
  visit(c: Context, host: SiteHost, site: Site, rest: string, base: string): Promise<Response | null>
  /** Bytes waiting for a site, which count toward its owner's storage */
  bytes?(siteId: string): number
  /** Everything this feature keeps for a site, for its owner's data export. Plain JSON. */
  exportData?(siteId: string): unknown
  /** What this feature adds to a site in its owner's site list, so the app shows it at once */
  siteInfo?(siteId: string): Record<string, unknown>
  /** Called once a publish is live, to act on the new files */
  deployed?(host: SiteHost, site: Site): Promise<void>
}
