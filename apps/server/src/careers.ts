import { NOT_A_PERSON, TURNSTILE_FIELD, type HumanCheck } from './turnstile.ts'
import type Database from 'better-sqlite3'
import type { BlobStore } from './blobs.ts'
import { createInboxStore } from './inbox.ts'
import { text } from './input.ts'
import { routes as contract, type SiteId, type UserId, type VaultId } from '@hatch/api'
import { api } from './api.ts'
import type { Context } from 'hono'
import { readZip } from '@hatch/import/zip'
import { clientIp, PLAIN_EMAIL, rateLimit } from './mail.ts'
import { FEATURES, limit, type SiteHost, type SiteModule } from './features.ts'
import type { SyncStore } from './sync.ts'
import { clock } from './clock.ts'

/**
 * Job applications for careers sites. The site's form posts here, the
 * application waits on the server, and the owner's app pulls it into their
 * vault as a candidate note and then deletes it here. The server is a
 * mailbox, not where hiring data lives.
 */

const MAX_RESUME = FEATURES.careers.limits.resume.value
/** Waiting applications per site; past this, new ones are refused until the owner pulls them in */
const MAX_WAITING = limit(FEATURES.careers.limits.waiting)
/** Applications nobody brought in are deleted after this many days, resume and all */
export const APPLICATION_DAYS = 90

export interface Application {
  id: string
  jobId: string
  jobTitle: string
  name: string
  email: string
  phone: string
  links: string
  answers: { question: string; answer: string }[]
  resume: { name: string; type: string; size: number } | null
  createdAt: number
}

type ApplicationData = Pick<Application, 'jobTitle' | 'name' | 'phone' | 'links' | 'answers'>

/** Job applications, kept in the shared inbox as kind "application" */
export function createCareersStore(db: Database.Database, blobs: BlobStore) {
  const inbox = createInboxStore(db, blobs)
  const KIND = 'application'
  const q = {
    link: db.prepare(`update site set vault_id = ? where id = ?`),
    // One site per vault: linking another site to it unlinks the first
    unlinkOthers: db.prepare(`update site set vault_id = null where vault_id = ? and id != ?`),
    vaultOf: db.prepare(`select vault_id from site where id = ?`),
    forVault: db.prepare(`select id, slug, title, user_id from site where vault_id = ?`),
  }
  return {
    /** The synced vault whose people are this site's hiring team. A vault has one careers site. */
    linkVault(siteId: string, vaultId: string | null) {
      db.transaction(() => {
        if (vaultId) q.unlinkOthers.run(vaultId, siteId)
        q.link.run(vaultId, siteId)
      })()
    },
    vaultOf: (siteId: string) => ((q.vaultOf.get(siteId) as { vault_id: string | null } | undefined)?.vault_id as VaultId | null | undefined) ?? null,
    /** The careers site a vault's team works on */
    siteForVault: (vaultId: string) => (q.forVault.get(vaultId) as { id: string; slug: string; title: string; user_id: string } | undefined) ?? null,
    /** Delete applications nobody brought in within APPLICATION_DAYS, with their resumes */
    sweep: (now = clock.now()) => inbox.expire(KIND, now - APPLICATION_DAYS * 86_400_000),
    add(siteId: string, a: Omit<Application, 'id' | 'createdAt' | 'resume'>, resume: { name: string; type: string; data: Uint8Array } | null) {
      const data: ApplicationData = { jobTitle: a.jobTitle, name: a.name, phone: a.phone, links: a.links, answers: a.answers }
      return inbox.add(siteId, KIND, { ref: a.jobId, email: a.email, data, file: resume })
    },
    waiting: (siteId: string) => inbox.count(siteId, KIND),
    /** How many times this address applied to this role in the last day */
    recentFor: (siteId: string, email: string, jobId: string) => inbox.recent(siteId, KIND, jobId, email, 86_400_000),
    /** Bytes waiting for a site, which count toward its owner's storage */
    bytes: (siteId: string) => inbox.bytes(siteId, KIND),
    list: (siteId: string): Application[] => inbox.list<ApplicationData>(siteId, KIND).map((r) => ({ id: r.id, jobId: r.ref, email: r.email, ...r.data, resume: r.file, createdAt: r.createdAt })),
    resume: (siteId: string, id: string) => inbox.file(siteId, KIND, id),
    remove: (siteId: string, id: string) => inbox.remove(siteId, KIND, id),
  }
}

export type CareersStore = ReturnType<typeof createCareersStore>

// ---------------------------------------------------------------------------

/** Accept only real resume formats, checked by their contents, not by what the browser claims */
function resumeKind(data: Uint8Array): { ext: string; type: string } | null {
  const head = (n: number) => String.fromCharCode(...data.subarray(0, n))
  if (head(5) === '%PDF-') {
    // A real PDF ends with %%EOF, and isn't an HTML page wearing a PDF header
    const tail = String.fromCharCode(...data.subarray(Math.max(0, data.length - 1024)))
    if (!tail.includes('%%EOF') || /<\s*(html|script|body|svg)/i.test(String.fromCharCode(...data.subarray(0, 4096)))) return null
    return { ext: 'pdf', type: 'application/pdf' }
  }
  if (head(4) === 'PK\x03\x04') {
    // A Word file is a zip with these parts, not just any zip
    try {
      const names = new Set(readZip(data).map((e) => e.name))
      if (names.has('[Content_Types].xml') && names.has('word/document.xml')) return { ext: 'docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }
    } catch {}
    return null
  }
  if (data[0] === 0xd0 && data[1] === 0xcf && data[2] === 0x11 && data[3] === 0xe0) return { ext: 'doc', type: 'application/msword' }
  return null
}

const limits = { ip: rateLimit('careers:ip', 20, 60 * 60_000) }
/** A path inside the folder candidate notes go to (CANDIDATES in packages/app/src/candidate.ts), to check folder rules on */
const CANDIDATES_PROBE = 'Candidates/application.md'
const clean = (v: unknown, max: number) =>
  text(v)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .trim()
    .slice(0, max)
/** Names, emails and phone numbers are one line */
const line = (v: unknown, max: number) => clean(text(v).replace(/[\r\n\t]+/g, ' '), max)

interface CareersContext {
  store: CareersStore
  page(title: string, body: string): string
  escHtml(s: string): string
  /** The site's jobs.json, as published */
  jobs(siteId: string): Promise<{ id: string; title: string; open: boolean; questions: string[] }[] | null>
  /** Bytes the site's owner can still use */
  budget(siteId: SiteId): number
  sandboxed: boolean
}

/** POST <site>/__apply */
async function handleApply(c: Context, n: CareersContext, site: { id: SiteId; title: string }, base: string, check: HumanCheck | null): Promise<Response | null> {
  const jobs = await n.jobs(site.id)
  if (!jobs) return null
  const headers = { 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'", 'cache-control': 'no-store' }
  const msg = (h: string, text: string, status: 200 | 400 | 409 | 413 | 429 | 503 = 200) =>
    c.html(n.page(n.escHtml(h), `<h1>${n.escHtml(h)}</h1><p>${n.escHtml(text)}</p><p><a href="${base}">Back to ${n.escHtml(site.title)}</a></p>`), status, headers)
  if (c.req.method !== 'POST') return c.redirect(base)

  const fetchSite = c.req.header('sec-fetch-site')
  const origin = c.req.header('origin')
  const originHost = (() => {
    try {
      return origin && origin !== 'null' ? new URL(origin).host : null
    } catch {
      return 'bad'
    }
  })()
  const sameSite = fetchSite ? fetchSite === 'same-origin' || (n.sandboxed && origin === 'null') : originHost === null || originHost === c.req.header('host')
  if (!sameSite) return msg('That didn’t work', 'Apply from the form on the job’s page.', 400)
  if (!limits.ip(clientIp(c))) return msg('Too many applications', 'Wait a while and try again.', 429)

  const body = await c.req.parseBody().catch(() => null)
  if (!body) return msg('That didn’t work', 'The form didn’t come through. Try again.', 400)
  if (body.website) return msg('Application sent', 'Thanks. The team will be in touch.')
  const job = jobs.find((j) => j.id === clean(body.job, 300))
  if (!job || !job.open) return msg('This role is closed', 'It isn’t taking applications any more.', 400)
  const name = line(body.name, 200)
  const email = line(body.email, 254).toLowerCase()
  if (!name || !PLAIN_EMAIL.test(email)) return msg('Some details are missing', 'Go back and add your name and a valid email address.', 400)
  if (body.consent !== 'yes') return msg('One more thing', 'Go back and tick the box agreeing that your application can be kept.', 400)

  let resume: { name: string; type: string; data: Uint8Array } | null = null
  const file = body.resume
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_RESUME) return msg('That file is too big', 'Resumes can be up to 5 MB.', 413)
    const data = new Uint8Array(await file.arrayBuffer())
    const kind = resumeKind(data)
    if (!kind) return msg('That file type isn’t supported', 'Send your resume as a PDF or Word file.', 400)
    resume = { name: `${name.replace(/[^\p{L}\p{N} .'-]/gu, '').trim() || 'Applicant'} resume.${kind.ext}`, type: kind.type, data }
  }
  if (!resume) return msg('Add your resume', 'Go back and attach a PDF or Word file.', 400)
  const sent = () => msg('Application sent', `Thanks, ${name}. The team hiring for ${job.title} will be in touch.`)
  // The same answer either way, so nobody can learn who applied. A few repeats a day are kept
  // (people fix mistakes), more are dropped quietly.
  if (n.store.recentFor(site.id, email, job.id) >= 3) return sent()
  const answers = job.questions.map((question, i) => ({ question, answer: clean(body[`q${i}`], 5000) }))
  const size = resume.data.length + JSON.stringify(answers).length
  if (n.store.waiting(site.id) >= MAX_WAITING || n.budget(site.id) < size) return msg('Applications are paused', 'This site isn’t taking applications right now. Try again later.', 503)
  // Last, just before keeping it: the token works once, so a mistake above can be fixed and sent again
  if (check && !(await check.verify(body[TURNSTILE_FIELD], c.req.header('host') ?? ''))) return msg(NOT_A_PERSON.title, NOT_A_PERSON.text, 400)

  await n.store.add(
    site.id,
    {
      jobId: job.id,
      jobTitle: job.title,
      name,
      email,
      phone: line(body.phone, 40),
      links: clean(body.links, 1000),
      answers,
    },
    resume,
  )
  return sent()
}

/** The published roles, checked: anything odd in the file means no applications */
async function readJobs(host: SiteHost, siteId: string) {
  const f = (await host.sites.file(siteId, 'jobs.json'))?.data
  if (!f) return null
  try {
    const raw = (JSON.parse(f.toString()) as { jobs?: unknown }).jobs
    if (!Array.isArray(raw)) return null
    return (raw as unknown[])
      .filter((j): j is Record<string, unknown> => !!j && typeof j === 'object' && typeof (j as Record<string, unknown>).id === 'string' && typeof (j as Record<string, unknown>).title === 'string')
      .slice(0, 500)
      .map((j) => ({
        id: String(j.id).slice(0, 300),
        title: String(j.title)
          .replace(/[\r\n]+/g, ' ')
          .slice(0, 200),
        open: j.open === true,
        questions: (Array.isArray(j.questions) ? j.questions : [])
          .filter((x): x is string => typeof x === 'string')
          .slice(0, 10)
          .map((x) => x.replace(/[\r\n]+/g, ' ').slice(0, 300)),
      }))
  } catch {
    return null
  }
}

/** One line for a mail header: no breaks or control characters */

/**
 * Job applications on public careers sites (POST <site>/__apply), and the
 * hiring team's routes: waiting applications, emailing a candidate, and
 * forgetting one. The team is the site's owner plus the people its linked
 * vault is shared with.
 */
export function careersModule(store: CareersStore, sync?: SyncStore): SiteModule {
  return {
    feature: 'careers',
    bytes: (siteId) => store.bytes(siteId),
    // Resumes download one by one from the hiring board. The export lists them.
    exportData: (siteId) => ({ applications: store.list(siteId) }),
    routes(app, host, ctx) {
      ctx.schedule.every(clock.hours(1), 'careers sweep', () => store.sweep())
      /**
       * The site, when this account owns it or is on its hiring team (a person in the vault it's linked to),
       * with the vault's rules applied: viewers read and change nothing, and a workspace may ask for two-step sign-in.
       */
      const team = (uid: UserId, siteId: SiteId, write = false) => {
        const owner = host.sites.ownerId(siteId)
        if (!owner) return null
        if (owner === uid) return host.sites.get(uid, siteId)
        const vault = sync ? store.vaultOf(siteId) : null
        if (!vault || !sync) return null
        // Folder rules on Candidates (where the app brings applications in) apply to the waiting ones too
        const role = sync.reach(uid, vault, write, true)
        return role && sync.can(uid, vault, role, CANDIDATES_PROBE, write ? 'write' : 'read') ? host.sites.get(owner, siteId) : null
      }

      api(app, contract.applications, (c, { user, params }) => {
        const s = team(user, params.id)
        return s ? { applications: store.list(s.id) } : c.json({ message: 'No such site' }, 404)
      })
      api(app, contract.resume, async (c, { user, params }) => {
        const s = team(user, params.id)
        const r = s ? await store.resume(s.id, params.aid) : null
        if (!r) return c.json({ message: 'Not found' }, 404)
        return c.body(new Uint8Array(r.data), 200, { 'content-type': r.type, 'content-disposition': 'attachment', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' })
      })
      // Brought into the vault: the application and resume go from the server
      api(app, contract.removeApplication, async (c, { user, params }) => {
        const s = team(user, params.id, true)
        return s && (await store.remove(s.id, params.aid)) ? { ok: true as const } : c.json({ message: 'Not found' }, 404)
      })

      // The careers site a vault's team works on, for teammates who don't own it
      if (sync)
        api(app, contract.vaultCareers, (_c, { vault }) => {
          const site = store.siteForVault(vault.id)
          return { site: site ? { id: site.id, slug: site.slug, title: site.title } : null }
        })
      // The owner links a careers site to a vault they own (null unlinks). PATCH: PUT under /api/sites takes whole site uploads.
      api(app, contract.siteVault, (c, { user: uid, site: s, body: b }) => {
        const vault = b.vault || null
        if (vault && sync?.access(uid, vault as VaultId) !== 'owner') return c.json({ message: 'Link a vault you own' }, 403)
        const was = store.vaultOf(s.id)
        store.linkVault(s.id, vault)
        // Unlinking shows in the vault it leaves
        if (vault !== was) ctx.audit.record(uid, { site: s.id }, 'site.vault', vault ? 'linked' : 'unlinked', { vault: vault ?? was })
        return { ok: true as const }
      })
    },
    // Applications only for public careers sites
    visit: async (c, host, site, _rest, base) =>
      site.visibility === 'public'
        ? handleApply(
            c,
            { store, page: host.page, escHtml: host.escHtml, sandboxed: host.sandboxed, jobs: (siteId) => readJobs(host, siteId), budget: (siteId) => host.budget(siteId) },
            site,
            base,
            host.humanCheck(c),
          )
        : null,
  }
}
