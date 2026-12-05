import Database from 'better-sqlite3'
import { createHash } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { FEATURES, type FeatureInfo, type Migration } from './features.ts'

/**
 * The server's database: one SQLite file, changed only by the numbered
 * migrations below. `pragma user_version` records the last one that ran, so
 * every database is at a known state and a new feature adds a migration
 * instead of guessing at what's there.
 *
 * Rules that keep this small as features grow:
 * - The vault is where content lives. A table holds only what has to be
 *   online while the owner's devices are off (accounts, published files,
 *   inboxes, subscribers, votes, sync copies).
 * - Every row belongs to a site or a vault, and goes when it does
 *   (`on delete cascade`). Sites and vaults go with their user.
 * - File bytes live in the blob store (see blobs.ts), never in these tables.
 *   Rows keep a content hash and size.
 * - Things visitors send (applications, form responses, and whatever comes
 *   next) share the `inbox` table, told apart by `kind`.
 */

export function openDb(dbPath: string) {
  if (dbPath !== ':memory:') mkdirSync(dirname(resolve(dbPath)), { recursive: true })
  const db = new Database(dbPath)
  db.pragma('journal_mode = WAL')
  // Safe with WAL, and much faster than FULL: a power cut can lose the last commits, never corrupt
  db.pragma('synchronous = NORMAL')
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  db.pragma('cache_size = -32000')
  // Lets the query planner look at tables it has never measured, cheaply. The server also runs a plain
  // optimize every few hours and on exit (index.ts), which is what SQLite advises for a long-lived connection
  db.pragma('optimize = 0x10002')
  return db
}

export const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')

/** Where each kind of file lives in the blob store. Content-addressed where the bytes are, so unchanged files are never sent twice. */
export const blobKey = {
  site: (siteId: string, hash: string) => `site/${siteId}/${hash}`,
  sync: (vaultId: string, hash: string) => `sync/${vaultId}/${hash}`,
  inbox: (siteId: string, id: string) => `inbox/${siteId}/${id}`,
  /** Everything one site or vault owns */
  sitePrefixes: (siteId: string) => [`site/${siteId}/`, `inbox/${siteId}/`],
  vaultPrefix: (vaultId: string) => `sync/${vaultId}/`,
}

/**
 * Walk a table a page at a time (by rowid), so a big table never sits in
 * memory and the connection is free for writes between pages.
 */
function eachRow<T>(db: Database.Database, table: string, columns: string, where: string, fn: (row: T) => void, page = 200) {
  const stmt = db.prepare(`select rowid as _r, ${columns} from ${table} where rowid > ? ${where ? `and ${where}` : ''} order by rowid limit ${page}`)
  let after = 0
  for (;;) {
    const rows = stmt.all(after) as (T & { _r: number })[]
    if (!rows.length) return
    for (const r of rows) fn(r)
    after = rows[rows.length - 1]!._r
  }
}

const has = (db: Database.Database, table: string) => !!db.prepare(`select 1 from sqlite_master where type = 'table' and name = ?`).get(table)
const cols = (db: Database.Database, table: string) => (db.prepare(`pragma table_info(${table})`).all() as { name: string }[]).map((c) => c.name)

/** Migrations that span features. A feature's own migrations live with it in features.ts. */
const CORE_MIGRATIONS: Migration[] = [
  {
    id: 1,
    name: 'baseline',
    // Everything as it was before migrations, so older databases (made table by table) land at the same place
    up(db) {
      db.exec(`
        create table if not exists sync_vault (id text primary key, user_id text not null, name text not null, rev integer not null default 0, created_at integer not null);
        create index if not exists sync_vault_user on sync_vault(user_id);
        create table if not exists sync_file (vault_id text not null references sync_vault(id) on delete cascade, path text not null, hash text not null, size integer not null, rev integer not null, deleted integer not null default 0, data blob, primary key (vault_id, path));
        create index if not exists sync_file_rev on sync_file(vault_id, rev);
        create table if not exists site (id text primary key, user_id text not null, slug text not null unique, title text not null, visibility text not null default 'public', invites text not null default '[]', link_key text not null, updated_at integer);
        create table if not exists site_retired (slug text primary key, user_id text not null, until integer not null);
        create table if not exists site_login (token_hash text primary key, site_id text not null references site(id) on delete cascade, email text not null, expires integer not null);
        create table if not exists site_file (site_id text not null references site(id) on delete cascade, path text not null, data blob not null, primary key (site_id, path));
        create table if not exists subscriber (id text primary key, site_id text not null references site(id) on delete cascade, email text not null, status text not null, confirm_hash text, confirm_expires integer, created_at integer not null, confirmed_at integer, unique (site_id, email));
        create table if not exists issue (id text primary key, site_id text not null references site(id) on delete cascade, subject text not null, path text, url text, sent_at integer not null, recipients integer not null, sent integer not null default 0, failed integer not null default 0, done integer not null default 0);
        create table if not exists application (id text primary key, site_id text not null references site(id) on delete cascade, job_id text not null, job_title text not null, name text not null, email text not null, phone text not null default '', links text not null default '', answers text not null default '[]', resume_name text, resume_type text, resume blob, created_at integer not null);
        create index if not exists application_site on application (site_id, created_at);
        create table if not exists submission (id text primary key, site_id text not null references site(id) on delete cascade, form text not null, data text not null, created_at integer not null);
        create index if not exists submission_site on submission (site_id, created_at);
        create table if not exists vote (site_id text not null references site(id) on delete cascade, item text not null, voter text not null, ip text not null, created_at integer not null, primary key (site_id, item, voter));
      `)
      if (!cols(db, 'site').includes('newsletter')) db.exec(`alter table site add column newsletter integer not null default 0`)
      if (!cols(db, 'sync_vault').includes('encryption')) db.exec(`alter table sync_vault add column encryption text`)
    },
  },
  {
    id: 2,
    name: 'blobs out of tables, one inbox, owners and indexes',
    up(db) {
      // The blob store may have made this already (it's created on start, before migrations run)
      db.exec(`create table if not exists blob (key text primary key, data blob not null, type text)`)
      const putBlob = db.prepare(`insert or ignore into blob (key, data, type) values (?, ?, ?)`)

      // Sites and vaults belong to a user, and go with them
      db.exec(`
        create table site_new (id text primary key, user_id text not null references user(id) on delete cascade, slug text not null unique, title text not null, visibility text not null default 'public', invites text not null default '[]', link_key text not null, updated_at integer, newsletter integer not null default 0);
        insert into site_new (id, user_id, slug, title, visibility, invites, link_key, updated_at, newsletter) select id, user_id, slug, title, visibility, invites, link_key, updated_at, newsletter from site where user_id in (select id from user);
        create table sync_vault_new (id text primary key, user_id text not null references user(id) on delete cascade, name text not null, rev integer not null default 0, created_at integer not null, encryption text);
        insert into sync_vault_new (id, user_id, name, rev, created_at, encryption) select id, user_id, name, rev, created_at, encryption from sync_vault where user_id in (select id from user);
      `)

      // Published files: bytes to the blob store, a hash and size here
      db.exec(`create table site_file_new (site_id text not null references site(id) on delete cascade, path text not null, hash text not null, size integer not null, primary key (site_id, path))`)
      const addFile = db.prepare(`insert into site_file_new (site_id, path, hash, size) values (?, ?, ?, ?)`)
      eachRow<{ site_id: string; path: string; data: Buffer }>(db, 'site_file', 'site_id, path, data', 'site_id in (select id from site_new)', (r) => {
        const hash = sha256(r.data)
        putBlob.run(blobKey.site(r.site_id, hash), r.data, null)
        addFile.run(r.site_id, r.path, hash, r.data.length)
      })

      // Synced files: the blob is named by the hash of the stored bytes (`content`). That's the
      // same as `hash` for plain vaults, but not for encrypted ones: there `hash` is the client's
      // keyed hash of the plain text, and two files with the same text have different ciphertext.
      db.exec(
        `create table sync_file_new (vault_id text not null references sync_vault(id) on delete cascade, path text not null, hash text not null, content text not null default '', size integer not null, rev integer not null, deleted integer not null default 0, primary key (vault_id, path))`,
      )
      const addSynced = db.prepare(`insert into sync_file_new (vault_id, path, hash, content, size, rev, deleted) values (?, ?, ?, ?, ?, ?, ?)`)
      eachRow<{ vault_id: string; path: string; hash: string; size: number; rev: number; deleted: number; data: Buffer | null }>(
        db,
        'sync_file',
        '*',
        'vault_id in (select id from sync_vault_new)',
        (r) => {
          const content = !r.deleted && r.data ? sha256(r.data) : ''
          if (content) putBlob.run(blobKey.sync(r.vault_id, content), r.data, null)
          addSynced.run(r.vault_id, r.path, content ? r.hash : '', content, content ? r.size : 0, r.rev, content ? 0 : 1)
        },
      )

      // One inbox for everything visitors send
      db.exec(`
        create table inbox (
          id text primary key,
          site_id text not null references site(id) on delete cascade,
          kind text not null,
          ref text not null,
          email text not null default '',
          data text not null,
          file_name text,
          file_type text,
          file_size integer not null default 0,
          bytes integer not null,
          created_at integer not null
        );
      `)
      const addInbox = db.prepare(`insert into inbox (id, site_id, kind, ref, email, data, file_name, file_type, file_size, bytes, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      eachRow<Record<string, unknown>>(db, 'application', '*', 'site_id in (select id from site_new)', (r) => {
        const data = JSON.stringify({ jobTitle: r.job_title, name: r.name, phone: r.phone, links: r.links, answers: JSON.parse(String(r.answers)) as unknown })
        const file = r.resume as Buffer | null
        if (file) putBlob.run(blobKey.inbox(String(r.site_id), String(r.id)), file, r.resume_type)
        addInbox.run(
          r.id,
          r.site_id,
          'application',
          r.job_id,
          r.email,
          data,
          file ? r.resume_name : null,
          file ? r.resume_type : null,
          file?.length ?? 0,
          data.length + (file?.length ?? 0),
          r.created_at,
        )
      })
      eachRow<{ id: string; site_id: string; form: string; data: string; created_at: number }>(db, 'submission', '*', 'site_id in (select id from site_new)', (r) => {
        const form = JSON.parse(r.form) as { id?: string }
        const data = JSON.stringify({ form, values: JSON.parse(r.data) as unknown })
        addInbox.run(r.id, r.site_id, 'form', String(form.id ?? ''), '', data, null, null, 0, data.length, r.created_at)
      })

      // Swap the new tables in. Children of site and sync_vault point at them by name, so they follow.
      db.exec(`
        drop table application;
        drop table submission;
        drop table site_file;
        drop table sync_file;
        drop table site;
        drop table sync_vault;
        alter table site_new rename to site;
        alter table sync_vault_new rename to sync_vault;
        alter table site_file_new rename to site_file;
        alter table sync_file_new rename to sync_file;

        -- Rows whose site or vault was already gone (sites of a missing user) go too
        delete from site_login where site_id not in (select id from site);
        delete from subscriber where site_id not in (select id from site);
        delete from issue where site_id not in (select id from site);
        delete from vote where site_id not in (select id from site);

        create index site_user on site (user_id);
        create index site_file_hash on site_file (site_id, hash);
        create index sync_vault_user on sync_vault (user_id);
        create index sync_file_rev on sync_file (vault_id, rev);
        create index sync_file_content on sync_file (vault_id, content);
        create index inbox_site on inbox (site_id, kind, created_at);
        create index inbox_recent on inbox (site_id, kind, ref, email, created_at);
        create index subscriber_status on subscriber (site_id, status);
        create index subscriber_pending on subscriber (status, confirm_expires);
        create index issue_site on issue (site_id, sent_at);
        create index site_login_expires on site_login (expires);
        create index vote_ip on vote (site_id, item, ip, created_at);
      `)
    },
  },
  {
    id: 3,
    name: 'abuse reports and site takedowns',
    up(db) {
      db.exec(`
        alter table site add column takedown_reason text;
        alter table site add column takedown_at integer;
        create table abuse_report (
          id text primary key,
          site_id text not null references site(id) on delete cascade,
          reason text not null,
          details text not null,
          email text not null default '',
          status text not null default 'open',
          created_at integer not null,
          resolved_at integer
        );
        create index abuse_report_status on abuse_report (status, created_at);
        create index abuse_report_site on abuse_report (site_id, status);
      `)
    },
  },
  {
    id: 4,
    name: 'plans and billing',
    // One row per account that has been to checkout. Accounts without one are on the free plan.
    up(db) {
      db.exec(`
        create table account_plan (
          user_id text primary key references user(id) on delete cascade,
          plan text not null default 'free',
          status text not null default 'none',
          provider text not null,
          customer_id text not null,
          subscription_id text,
          period_end integer,
          cancel_at integer,
          updated_at integer not null
        );
        create unique index account_plan_customer on account_plan (provider, customer_id);
        create table billing_event (id text primary key, at integer not null);
        create index billing_event_at on billing_event (at);
      `)
    },
  },
  {
    id: 9,
    name: 'job queue',
    // Work that must survive a restart, like sending an issue (see queue.ts). Failed jobs stay, with their error.
    up(db) {
      db.exec(`
        create table job (
          id text primary key,
          kind text not null,
          payload text not null,
          attempts integer not null default 0,
          run_at integer not null,
          locked_until integer not null default 0,
          failed_at integer,
          error text,
          created_at integer not null
        );
        create index job_due on job (run_at) where failed_at is null;
      `)
    },
  },
  {
    id: 10,
    name: 'audit log',
    // Who changed what on a site or vault (see audit.ts). No foreign keys: events outlive what they're about
    up(db) {
      db.exec(`
        create table audit_event (
          id integer primary key autoincrement,
          at integer not null,
          actor_id text,
          scope text not null,
          target_id text not null,
          -- Whose site or vault it was, and the vault a site worked for at the time
          owner_id text,
          vault_id text,
          action text not null,
          detail text not null default ''
        );
        create index audit_target on audit_event (scope, target_id, id);
        create index audit_vault on audit_event (vault_id, id) where vault_id is not null;
        create index audit_owner on audit_event (owner_id);
        create index audit_actor on audit_event (actor_id, id);
        create index audit_at on audit_event (at);
      `)
    },
  },
  {
    id: 15,
    name: 'rate limits',
    // Counts that survive a restart (see limits.ts). Keys hold a network or a hashed address, never an address.
    up(db) {
      db.exec(`
        create table rate_limit (key text primary key, n integer not null, until integer not null) strict;
        create index rate_limit_until on rate_limit (until);
      `)
    },
  },
  {
    id: 16,
    name: 'workspaces',
    // Vaults a workspace shares, its rules, and the email domains it has proved it owns (see workspaces.ts).
    // Members and invites are Better Auth's organization tables.
    up(db) {
      db.exec(`
        alter table sync_vault add column workspace_id text;
        create index sync_vault_workspace on sync_vault (workspace_id) where workspace_id is not null;
        create table workspace_settings (
          workspace_id text primary key,
          require_two_step integer not null default 0,
          inside_only integer not null default 0,
          activity_days integer not null default 365
        ) strict;
        create table workspace_domain (
          workspace_id text not null,
          domain text not null,
          token text not null,
          verified_at integer,
          created_at integer not null,
          primary key (workspace_id, domain)
        ) strict;
        -- Many workspaces may start claiming a domain; only one can prove it
        create unique index workspace_domain_proved on workspace_domain (domain) where verified_at is not null;
      `)
    },
  },
  {
    id: 17,
    name: 'sso',
    // Single sign-on (see sso.ts). The providers themselves are Better Auth's ssoProvider table.
    // A flow is one sign-in started from an app; its code is handed back once, to the app that holds the verifier.
    up(db) {
      db.exec(`
        alter table workspace_settings add column sso_only integer not null default 0;
        create table sso_flow (
          id text primary key,
          challenge text not null,
          return_to text not null,
          workspace_id text not null,
          provider_id text not null,
          created_at integer not null,
          expires_at integer not null,
          code_hash text,
          token text,
          code_expires_at integer,
          used integer not null default 0
        ) strict;
        create index sso_flow_code on sso_flow (code_hash) where code_hash is not null;
        -- Sessions the provider's own way back made (auth.ts), waiting for /api/sso/done to claim them once
        create table sso_trip (
          session_id text primary key,
          provider_id text not null,
          created_at integer not null
        ) strict;
        -- Sessions that came through a workspace's provider, so "only single sign-on" can end the rest
        create table sso_session (
          session_id text primary key,
          workspace_id text not null,
          created_at integer not null
        ) strict;
      `)
    },
  },
  {
    id: 18,
    name: 'scim',
    // User provisioning (see scim.ts): one bearer token per workspace, kept as its hash. The directory's users and
    // groups themselves are the scim plugin's tables.
    up(db) {
      db.exec(`
        create table scim_token (
          workspace_id text primary key,
          token_hash text not null unique,
          created_at integer not null,
          last_used_at integer
        ) strict;
      `)
    },
  },
  {
    id: 19,
    name: 'activity stream',
    // Where a workspace's activity goes as it happens (activityStream.ts): one signed https address per workspace
    up(db) {
      db.exec(`
        create table activity_stream (
          workspace_id text primary key,
          url text not null,
          secret text not null,
          created_at integer not null,
          last_sent_at integer,
          last_error text,
          failures integer not null default 0
        ) strict;
      `)
    },
  },
  {
    id: 20,
    name: 'scim admins',
    // People in the directory's "Hatch admins" group (scim.ts): made admin by it (owner_set 0), so leaving the group makes
    // them members again, or with a role an owner set by hand since (owner_set 1), which the directory leaves alone
    up(db) {
      db.exec(`
        create table scim_admin (
          workspace_id text not null,
          user_id text not null,
          owner_set integer not null default 0,
          primary key (workspace_id, user_id)
        ) strict;
      `)
    },
  },
  {
    id: 21,
    name: 'ai keys',
    // AI keys a person chose to keep in their account (aiKeys.ts), sealed with AES-256-GCM. Gone with the account
    up(db) {
      db.exec(`
        create table ai_key (
          user_id text not null references user(id) on delete cascade,
          name text not null,
          value text not null,
          updated_at integer not null,
          primary key (user_id, name)
        ) strict;
        create table ai_key_choice (
          user_id text primary key references user(id) on delete cascade,
          keep integer not null
        ) strict;
      `)
    },
  },
]

/** Every migration, core and per feature, in the order they run. Ids are one sequence, so two features can't share one. */
export const MIGRATIONS: Migration[] = [...CORE_MIGRATIONS, ...Object.values(FEATURES).flatMap((f: FeatureInfo) => f.migrations)].sort((a, b) => a.id - b.id)
for (const [i, m] of MIGRATIONS.entries()) if (MIGRATIONS[i - 1]?.id === m.id) throw new Error(`Two migrations have id ${m.id}`)

/**
 * Bring the database up to date. Safe to call often: it does nothing once
 * current. Each migration runs in a write transaction that reads the version
 * again first, so two processes starting at once can't run one twice.
 */
export function migrateApp(db: Database.Database, migrations = MIGRATIONS) {
  const version = () => db.pragma('user_version', { simple: true }) as number
  const pending = migrations.filter((m) => m.id > version()).sort((a, b) => a.id - b.id)
  if (!pending.length) return
  if (!has(db, 'user')) throw new Error('Run the auth migrations first: sites and vaults belong to users')
  // Tables are rebuilt by copy and rename, which needs foreign keys off while it happens
  db.pragma('foreign_keys = OFF')
  try {
    for (const m of pending) {
      db.transaction(() => {
        if (version() >= m.id) return
        m.up(db)
        const bad = db.pragma('foreign_key_check') as unknown[]
        if (bad.length) throw new Error(`Migration ${m.id} (${m.name}) left ${bad.length} rows pointing at nothing`)
        db.pragma(`user_version = ${m.id}`)
      }).immediate()
    }
  } finally {
    db.pragma('foreign_keys = ON')
  }
}

/** The schema version this code expects */
export const SCHEMA_VERSION = Math.max(...MIGRATIONS.map((m) => m.id))
