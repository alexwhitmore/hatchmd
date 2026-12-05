/**
 * A careers site to try by hand: a vault folder with job posts, a published
 * site on a local Hatch server, and applications waiting on it, sent through
 * the site's real form.
 *
 *   npx tsx scripts/careers-demo.ts <vault folder> [server url] [app url]
 *
 * The server must run with HATCH_SITES_HOST=sites.localhost:<port> and the app
 * url in HATCH_ORIGINS. Then open
 * the folder in an app build pointed at the server, sign in with the account
 * this prints, and the applications come in as candidate notes. Run it again
 * to send a few more applications. It never writes over a note that's there.
 */
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { createAccountClient } from '../packages/account/src/index.ts'
import { writeZip } from '../packages/import/src/zip.ts'
import { buildSite, httpSites, type SiteConfig } from '../packages/publish/src/index.ts'
import { NodeFileSystem } from '../packages/vault/src/node-fs.ts'
import { Vault } from '../packages/vault/src/index.ts'

const [folderArg, server = 'http://localhost:8790', app = 'http://localhost:5176'] = process.argv.slice(2)
if (!folderArg) {
  console.error('Usage: npx tsx scripts/careers-demo.ts <vault folder> [server url] [app url]')
  process.exit(2)
}
const folder: string = folderArg
const base = new URL(server)
const SLUG = 'fieldnote-careers'
const ACCOUNT = { name: 'Alex', email: 'alex@fieldnote.test', password: 'fieldnote demo 2026' }

const day = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10)

const job = (o: { team: string; location: string; employment: string; salary?: string; questions?: string[]; body: string }) =>
  [
    '---',
    `team: ${o.team}`,
    `location: ${o.location}`,
    `employment: ${o.employment}`,
    ...(o.salary ? [`salary: ${o.salary}`] : []),
    ...(o.questions?.length ? ['questions:', ...o.questions.map((q) => `  - ${q}`)] : []),
    '---',
    o.body.trim(),
    '',
  ].join('\n')

const NOTES: Record<string, string> = {
  'Careers/index.md': `# Work at Fieldnote

Fieldnote makes field research software for ecologists, park services and the people who count birds at dawn. We are 24 people, mostly remote, with a small office in Chicago.

We hire slowly and on purpose. Every application is read by someone on the team, and you will hear back either way.
`,
  'Careers/Jobs/Product designer.md': job({
    team: 'Design',
    location: 'Remote (US)',
    employment: 'Full-time',
    salary: '$125k to $150k',
    questions: ['Tell us about a design you shipped that changed how people work.', 'What tools do you sketch in?'],
    body: `# Product designer

You will design the app researchers carry into the field: offline first, used in rain, gloves and bad light.

## What you'll do

- Own the survey builder from first sketch to release
- Visit field teams twice a year and watch them work
- Keep our design system small and consistent

## You might be a fit if

- You have shipped a data-heavy product to real users
- You write clearly and explain your trade-offs
`,
  }),
  'Careers/Jobs/Senior frontend engineer.md': job({
    team: 'Engineering',
    location: 'Remote (US, Canada)',
    employment: 'Full-time',
    salary: '$150k to $180k',
    questions: ['Link to code you are proud of, and say why.'],
    body: `# Senior frontend engineer

Make a large React app feel instant on a cheap Android tablet with no signal.

## What you'll do

- Own offline sync on the client
- Profile and fix slow screens
- Review code and mentor two engineers
`,
  }),
  'Careers/Jobs/Platform engineer.md': job({
    team: 'Engineering',
    location: 'Chicago, IL (hybrid)',
    employment: 'Full-time',
    salary: '$140k to $170k',
    body: `# Platform engineer

Keep our sync service fast, cheap and boring. Postgres, Go and a lot of careful migrations.
`,
  }),
  'Careers/Jobs/Customer support lead.md': job({
    team: 'Support',
    location: 'Remote (US)',
    employment: 'Part-time',
    questions: ['Describe a hard support conversation and how it ended.'],
    body: `# Customer support lead

Answer researchers when something goes wrong in the field, and turn what you hear into fixes.
`,
  }),
  'Careers/Jobs/Content marketer.md': job({
    team: 'Marketing',
    location: 'Chicago, IL (hybrid)',
    employment: 'Contract',
    body: `# Content marketer

Write case studies with our customers and keep the blog honest and useful.
`,
  }),
  'Hiring/Scorecard.md': `- Craft (1 to 5):
- Communication (1 to 5):
- Field empathy (1 to 5):
- Overall: hire / no hire
`,
  // Candidates from earlier rounds, so the board and the retention rule have something to show
  'Candidates/Product designer/Morgan Ellis.md': `---
stage: Rejected
publish: false
application: "demo-morgan"
role: "[[Product designer]]"
email: "morgan.ellis@example.com"
applied: ${day(520)}
closed: ${day(470)}
source: Careers site
---
# Morgan Ellis

Applied for Product designer on ${day(520)}.

## Notes

Strong visual work, little research experience. Not this time.
`,
  'Candidates/Platform engineer/Priya Raman.md': `---
stage: Hired
publish: false
application: "demo-priya"
role: "[[Platform engineer]]"
email: "priya.raman@example.com"
applied: ${day(600)}
closed: ${day(540)}
source: Careers site
---
# Priya Raman

Applied for Platform engineer on ${day(600)}.

## Notes

Hired. Started in the spring.
`,
  'Candidates/Senior frontend engineer/Jonah Weiss.md': `---
stage: Interview
publish: false
application: "demo-jonah"
role: "[[Senior frontend engineer]]"
email: "jonah.weiss@example.com"
applied: ${day(12)}
source: Careers site
---
# Jonah Weiss

Applied for Senior frontend engineer on ${day(12)}.

## Scorecard

- Craft (1 to 5): 4
- Communication (1 to 5): 5
- Field empathy (1 to 5):
- Overall:

## Notes

Great take-home. Second interview Thursday.
`,
}

const SITE: SiteConfig = { title: 'Fieldnote careers', kind: 'careers', folders: ['Careers'], home: 'Careers/index.md', hosted: SLUG, retention: 12 }

const APPLICANTS: { name: string; email: string; job: string; links?: string; phone?: string; answers?: string[] }[] = [
  {
    name: 'Sam Lee',
    email: 'sam.lee@example.com',
    job: 'Product designer',
    links: 'https://samlee.design',
    answers: ['I redesigned a warehouse picking app. Pick errors dropped by a third.', 'Paper first, then Figma.'],
  },
  {
    name: 'Ana Ruiz',
    email: 'ana.ruiz@example.com',
    job: 'Product designer',
    links: 'https://dribbble.com/anaruiz https://anaruiz.co',
    answers: ['A form builder for a county health office, used by 300 nurses.', 'Figma and a pencil.'],
  },
  {
    name: 'Kai Moore',
    email: 'kai.moore@example.com',
    job: 'Senior frontend engineer',
    links: 'https://github.com/kaimoore',
    answers: ['github.com/kaimoore/tiny-sync: a CRDT in 400 lines, with tests.'],
  },
  {
    name: 'Lena Fischer',
    email: 'lena.fischer@example.com',
    job: 'Senior frontend engineer',
    phone: '+1 312 555 0142',
    links: 'https://lena.dev',
    answers: ['The offline editor at my last job. I cut first load from 6s to 1.4s.'],
  },
  { name: 'Diego Alvarez', email: 'diego.alvarez@example.com', job: 'Platform engineer', links: 'https://github.com/dalvarez' },
  {
    name: 'Grace Okafor',
    email: 'grace.okafor@example.com',
    job: 'Customer support lead',
    answers: ['A researcher lost a week of counts. We recovered most from a backup, and I wrote the guide that stopped it happening again.'],
  },
  { name: 'Tom Becker', email: 'tom.becker@example.com', job: 'Content marketer', links: 'https://tombecker.substack.com' },
  { name: 'Mei Chen', email: 'mei.chen@example.com', job: 'Product designer', links: 'https://meichen.studio', answers: ['A trail-count app for a state park service.', 'Sketchbook, then Figma.'] },
]

/** A tiny real PDF, so resumes open in any viewer */
function resume(name: string): Uint8Array {
  const text = `${name} - Resume`
  const stream = `BT /F1 18 Tf 72 720 Td (${text}) Tj ET`
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let out = '%PDF-1.4\n'
  const offsets: number[] = []
  objs.forEach((o, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${o}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}`
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}

/**
 * POST a form the way a browser on the site would. Node can't look up
 * *.localhost names, so this connects to the server directly and names the
 * site in the Host header.
 */
async function post(url: string, form: FormData): Promise<{ status: number; text: string }> {
  const to = new URL(url)
  const encoded = new Request(url, { method: 'POST', body: form })
  const body = Buffer.from(await encoded.arrayBuffer())
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: base.hostname,
        port: base.port || 80,
        method: 'POST',
        path: to.pathname,
        headers: { host: to.host, origin: to.origin, 'sec-fetch-site': 'same-origin', 'content-type': encoded.headers.get('content-type') ?? '', 'content-length': body.length },
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString() }))
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

async function main() {
  // 1. The vault: job posts, a scorecard, a few earlier candidates, and the site settings
  await mkdir(folder, { recursive: true })
  const vault = await Vault.open(new NodeFileSystem(folder))
  let wrote = 0
  for (const [path, text] of Object.entries(NOTES)) {
    if (vault.get(path)) continue
    await vault.write(path, text)
    wrote++
  }
  if (!existsSync(`${folder}/.hatch/site.json`)) {
    await vault.fs.mkdir('.hatch')
    await vault.fs.writeText('.hatch/site.json', JSON.stringify(SITE, null, 2) + '\n')
  }
  console.log(`Vault: ${folder} (${wrote} new notes)`)

  // 2. The account
  let token: string | null = null
  // Signed in the way the app is, so the server's origin check passes
  const fromApp: typeof fetch = (input, init = {}) => {
    const headers = new Headers(init.headers)
    headers.set('origin', app)
    return fetch(input, { ...init, headers })
  }
  const client = createAccountClient({ baseUrl: server, fetch: fromApp, tokens: { get: () => token, set: (v) => void (token = v) } })
  await client.signInEmail(ACCOUNT.email, ACCOUNT.password).catch(() => client.signUpEmail(ACCOUNT.name, ACCOUNT.email, ACCOUNT.password))
  const request = client.request.bind(client)

  // 3. The site, built from the vault and published
  const sites = httpSites(request, server)
  const site = (await sites.list()).find((s) => s.slug === SLUG) ?? (await sites.create(SLUG, SITE.title))
  const built = await buildSite(vault, SITE)
  await sites.deploy(site.id, writeZip(Object.fromEntries(built.files)))
  const siteUrl = `${base.protocol}//${SLUG}.sites.localhost:${base.port || 80}/`
  console.log(`Site: ${siteUrl}`)

  // 4. Applications, through the site's own form
  const jobs = (JSON.parse(new TextDecoder().decode(built.files.get('jobs.json'))) as { jobs: { id: string; title: string; questions?: string[] }[] }).jobs
  const round = Math.floor(Date.now() / 1000) % 100000
  let sent = 0
  for (const a of APPLICANTS) {
    const j = jobs.find((x) => x.title === a.job)
    if (!j) continue
    const fd = new FormData()
    // A second run sends new people, not the same ones again
    const email = a.email.replace('@', `+${round}@`)
    for (const [k, v] of Object.entries({ job: j.id, name: a.name, email, phone: a.phone ?? '', links: a.links ?? '', consent: 'yes' })) fd.set(k, v)
    ;(j.questions ?? []).forEach((_, i) => fd.set(`q${i}`, a.answers?.[i] ?? ''))
    fd.set('resume', new File([resume(a.name) as Uint8Array<ArrayBuffer>], `${a.name} resume.pdf`, { type: 'application/pdf' }))
    const origin = `${base.protocol}//${SLUG}.sites.localhost:${base.port || 80}`
    const res = await post(`${origin}/__apply`, fd)
    if (res.status < 400) sent++
    else
      console.warn(
        `  ${a.name}: ${res.status} ${res.text
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .slice(0, 120)}`,
      )
  }
  console.log(`Applications waiting: ${sent}`)
  console.log(`\nSign in as ${ACCOUNT.email} / ${ACCOUNT.password}`)
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e)
  process.exit(1)
})
