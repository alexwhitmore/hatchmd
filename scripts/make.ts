/**
 * Scaffolds new pieces the house way, like Laravel's `artisan make:`, so a
 * new feature starts with every convention in place and no step forgotten.
 *
 *   pnpm make feature <id> "<Title>"     a server feature: module, store, test, catalog entry, wiring
 *   pnpm make suite <name> [--server] [--covers <path prefix>...]
 *                                        a browser suite, listed for check.sh and affected.py
 *
 * It only adds files and lines; read what it prints, then fill in the TODOs.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const at = (p: string) => join(root, p)
const read = (p: string) => readFileSync(at(p), 'utf8')

/** Replaces `anchor` once in a file, or stops with a message naming the file */
function edit(file: string, anchor: string | RegExp, replace: (found: string) => string) {
  const text = read(file)
  const m = typeof anchor === 'string' ? (text.includes(anchor) ? anchor : null) : (anchor.exec(text)?.[0] ?? null)
  if (m === null) fail(`Couldn't find where to add to ${file}. Has it changed shape? Add it by hand.`)
  writeFileSync(
    at(file),
    text.replace(m, () => replace(m)),
  )
}

function create(file: string, text: string) {
  if (existsSync(at(file))) fail(`${file} already exists`)
  writeFileSync(at(file), text)
  console.log(`  made    ${file}`)
}

function fail(message: string): never {
  console.error(message)
  process.exit(1)
}

const camel = (id: string) => id.replace(/-(\w)/g, (_, c: string) => c.toUpperCase())
const pascal = (id: string) => camel(id).replace(/^\w/, (c) => c.toUpperCase())

// -- make feature ------------------------------------------------------------------

function makeFeature(id: string, title: string) {
  if (!/^[a-z][a-z0-9]*$/.test(id)) fail('A feature id is one lowercase word, like "polls"')
  if (!/^[\p{L}\p{N} ,.&-]+$/u.test(title)) fail('Keep the title to letters, numbers, spaces and , . & -')
  const file = `apps/server/src/${id}.ts`
  const name = camel(id)
  const Name = pascal(id)
  const features = read('apps/server/src/features.ts')
  if (new RegExp(`\\b${id}: \\{`).test(features)) fail(`There's already a feature called ${id}`)

  create(
    file,
    `import type Database from 'better-sqlite3'
import { clock } from './clock.ts'
import { routes as contract } from '@hatch/api'
import { api } from './api.ts'
import { planRequired, type ServerModule } from './features.ts'

/**
 * ${title}. TODO: one paragraph on what it does and who may use it.
 */

export function create${Name}Store(db: Database.Database) {
  // TODO: tables come from this feature's migrations in features.ts
  const q = {
    ping: db.prepare(\`select 1 as ok\`),
  }
  return {
    ping: () => ({ ok: !!(q.ping.get() as { ok: number }).ok, at: clock.now() }),
  }
}

export type ${Name}Store = ReturnType<typeof create${Name}Store>

export function ${name}Module(store: ${Name}Store): ServerModule {
  return {
    feature: '${id}',
    routes(app, { auth, plans }) {
      // Timed work: ctx.schedule.every(clock.hours(1), '${id} sweep', () => ...)
      // Work after the response: ctx.queue.handle('${id}.job', ...), then ctx.queue.push(...)
      // The route, its body and its answer are in packages/api/src/routes.ts, so the app's client is typed too
      api(app, contract.${name}, async (c, { body: { note } }) => {
        const session = await auth.api.getSession({ headers: c.req.raw.headers })
        if (!session) return c.json({ message: 'Sign in first' }, 401)
        if (!plans.has(session.user.id, '${id}')) return planRequired(c, '${id}')
        return { ...store.ping(), note: note ?? null }
      })
    },
  }
}
`,
  )

  create(
    `apps/server/src/${id}.test.ts`,
    `import { describe, expect, it } from 'vitest'
import { create${Name}Store } from './${id}.ts'
import { testApp } from './testing.ts'

describe('${title.toLowerCase()}', () => {
  it('answers a signed-in account', async () => {
    const t = await testApp(({ db }) => ({ ${name}: create${Name}Store(db) }))
    const alex = await t.user('alex@example.com', { verified: true })
    const res = await alex.request('/api/${id}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: 'hi' }) })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, note: 'hi' })
  })

  it('refuses someone signed out', async () => {
    const t = await testApp(({ db }) => ({ ${name}: create${Name}Store(db) }))
    expect((await t.fetch('http://localhost:8787/api/${id}', { method: 'POST' })).status).toBe(401)
  })
})
`,
  )

  edit('apps/server/src/features.ts', /export type FeatureId = ([^\n]+)/, (line) => `${line} | '${id}'`)
  edit(
    'apps/server/src/features.ts',
    '\n} satisfies Record<FeatureId, FeatureInfo>',
    (end) =>
      `
  ${id}: {
    id: '${id}',
    title: '${title}',
    entitlement: '${id}',
    needs: [],
    limits: {},
    // Ids are one sequence with db.ts: take the next free one
    migrations: [],
    sitePaths: [],
  },${end}`,
  )
  console.log('  added   the catalog entry in apps/server/src/features.ts')

  edit('apps/server/src/app.ts', '  /** Timed work from the features.', (m) => `  ${name}?: ${Name}Store\n${m}`)
  edit('apps/server/src/app.ts', /const modules: ServerModule\[\] = \[[^\n]*\]/, (line) => `${line.slice(0, -1)}, ...(opts.${name} ? [${name}Module(opts.${name})] : [])]`)
  edit('apps/server/src/app.ts', "import { liveModule } from './live.ts'\n", (m) => `${m}import { ${name}Module, type ${Name}Store } from './${id}.ts'\n`)
  console.log('  wired   it into apps/server/src/app.ts')

  edit(
    'packages/api/src/routes.ts',
    '\n}\n\nexport type Routes = typeof routes',
    (end) =>
      `
  ${name}: route('${id}.ping', 'post', '/api/${id}', {
    tag: '${title}',
    summary: 'TODO: one line on what it does',
    body: { note: s.line(200) },
    out: s.object({ ok: s.bool(), at: s.number(), note: s.nullable(s.line(200)) }),
  }),${end}`,
  )
  console.log('  added   its route to packages/api/src/routes.ts (then: pnpm api:openapi)')

  console.log(`
Next:
  1. Fill in the TODOs in ${file}, and add its tables as a migration in features.ts.
  2. Give it to plans in apps/server/src/plans.ts (entitlement '${id}'), and set its limits.
  3. Create the store in apps/server/src/index.ts: ${name}: create${Name}Store(db)
  4. Run: pnpm exec vitest run ${file.replace('.ts', '.test.ts')} && pnpm typecheck && pnpm lint`)
}

// -- make suite --------------------------------------------------------------------

function makeSuite(name: string, server: boolean, covers: string[]) {
  if (!/^e2e-[a-z0-9-]+$/.test(name)) fail('A suite name starts with e2e-, like e2e-polls')
  create(
    `scripts/${name}.py`,
    `"""TODO: one line on what this suite proves.

Usage: python3 scripts/${name}.py <url>${server ? ' <server url>' : ''}
"""
import sys
from playwright.sync_api import sync_playwright
from hatch_browser import launch

URL = sys.argv[1].rstrip('/') + '/?e2e'
failures = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else f'  [{detail}]'))
    if not ok: failures.append(name)

with sync_playwright() as pw:
    b = launch(pw, args=['--no-sandbox'])
    p = b.new_page(viewport={'width': 1280, 'height': 800})
    errors = []
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.goto(URL); p.wait_for_selector('.h-editor h1')
    # TODO: drive the feature the way a person would, then check what they'd see
    check('no page errors', not errors, errors)
    b.close()
print(f'\\n{len(failures)} failed' if failures else '\\nall passed')
sys.exit(1 if failures else 0)
`,
  )
  const list = server ? 'SERVER' : 'LOCAL'
  edit('scripts/affected.py', new RegExp(`^${list} = \\[([^\\n]*)\\]`, 'm'), (line) => `${line.slice(0, -1)}, '${name}']`)
  // Last in RULES, so the rules that run everything (shared files, the server) still win: first match counts
  for (const prefix of covers) edit('scripts/affected.py', /^RULES = \[\n[\s\S]*?\n\]\n/m, (rules) => `${rules.slice(0, -2)}    (${JSON.stringify(prefix)}, ['${name}']),\n]\n`)
  console.log(`  listed  ${name} in scripts/affected.py (${list.toLowerCase()} suites${covers.length ? `, run for changes under ${covers.join(', ')}` : ''})`)
  console.log(`
Next:
  1. Fill in the TODOs in scripts/${name}.py.
  2. Add a row for it to "Find it fast" in AGENTS.md. Its affected rule is last in RULES; move it up if a broader rule above should not win.
  3. Run: python3 scripts/affected.py --self-test && scripts/check.sh ${name}`)
}

// -- command line ------------------------------------------------------------------

const [what, ...args] = process.argv.slice(2)
if (what === 'feature' && args[0]) makeFeature(args[0], args[1] ?? pascal(args[0]))
else if (what === 'suite' && args[0]) {
  const covers: string[] = []
  const i = args.indexOf('--covers')
  if (i !== -1) covers.push(...args.slice(i + 1).filter((a) => !a.startsWith('--')))
  makeSuite(args[0], args.includes('--server'), covers)
} else fail('Usage: pnpm make feature <id> "<Title>" | pnpm make suite <name> [--server] [--covers <path prefix>...]')
