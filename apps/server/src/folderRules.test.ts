import { describe, expect, it } from 'vitest'
import { createAccountClient } from '@hatch/account'
import { routes, type UserId, type VaultId } from '@hatch/api'
import { httpSyncAccount, httpSyncApi, memoryStateStore, SyncEngine, vaultTeam } from '../../../packages/sync/src/index.ts'
import { MemoryFileSystem } from '../../../packages/vault/src/index.ts'
import { ALL_ENTITLED } from './features.ts'
import { createLive, liveAccess, plainRoomId } from './live.ts'
import { createSyncStore } from './sync.ts'
import { testApp } from './testing.ts'

const API = 'http://localhost:8787'

async function setup() {
  const t = await testApp(({ db, blobs }) => ({ sync: createSyncStore(db, blobs), mailer: { configured: false, from: '', send: async () => {} } }), { origin: 'http://localhost:5173' })
  const { db, fetch: fetchImpl } = t
  const sync = t.stores.sync
  const user = async (email: string, name: string) => {
    let token: string | null = null
    const client = createAccountClient({ baseUrl: API, fetch: fetchImpl, tokens: { get: () => token, set: (v) => void (token = v) } })
    await client.signUpEmail(name, email, 'password-1234')
    t.verify(email)
    const id = (db.prepare(`select id from user where email = ?`).get(email) as { id: string }).id as UserId
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await fetchImpl(`${API}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': body instanceof Uint8Array ? 'application/octet-stream' : 'application/json' },
        body: body === undefined ? undefined : body instanceof Uint8Array ? (body as Uint8Array<ArrayBuffer>) : JSON.stringify(body),
      })
      return { status: res.status, json: (await res.json().catch(() => null)) as Record<string, unknown> }
    }
    return { client, id, call, email, account: httpSyncAccount(client.request) }
  }
  const alex = await user('alex@example.com', 'Alex')
  const vault = await alex.account.create('Studio')
  const v = vault.id
  /** Invite someone with a role and have them accept */
  const add = async (email: string, name: string, role: string) => {
    const who = await user(email, name)
    expect((await alex.call('POST', `/api/sync/vaults/${v}/invites`, { email, role })).status).toBe(201)
    const [inv] = (await who.call('GET', '/api/sync/invites')).json.invites as { id: string }[]
    expect((await who.call('POST', `/api/sync/invites/${inv!.id}/accept`)).status).toBe(200)
    return who
  }
  const rule = (by: Awaited<ReturnType<typeof user>>, folder: string, who: string, role: string | null) => by.call('PUT', `/api/sync/vaults/${v}/rules`, { folder, who, role })
  // The owner's files
  const owner = new MemoryFileSystem({
    'Projects/Plan.md': 'plan\n',
    'Projects/Deep/Notes.md': 'deep\n',
    'Finance/Budget.md': 'money\n',
    'Readme.md': 'hello\n',
    '.hatch/settings.json': '{}\n',
    '.hatch/moves.jsonl': '{"from":"Finance/Old.md","to":"Finance/Budget.md"}\n',
  })
  await new SyncEngine({ fs: owner, api: httpSyncApi(alex.client.request, v), state: memoryStateStore() }).run()
  const engineFor = (who: Awaited<ReturnType<typeof user>>, seed: Record<string, string> = {}) => {
    const fs = new MemoryFileSystem(seed)
    const state = memoryStateStore()
    return { fs, state, engine: new SyncEngine({ fs, api: httpSyncApi(who.client.request, v), state }) }
  }
  const list = async (who: Awaited<ReturnType<typeof user>>) =>
    ((await who.call('GET', `/api/sync/vaults/${v}/changes?since=0&client=2`)).json.changes as { path: string }[]).map((c) => c.path).toSorted()
  return { db, sync, user, alex, v, add, rule, engineFor, list }
}

describe('folder rules', () => {
  it('shows a guest only the folders a rule opens, and refuses everything else before saying anything about it', async () => {
    const { alex, v, add, rule, list, engineFor } = await setup()
    const ana = await add('ana@example.com', 'Ana', 'guest')
    // A guest with no rules sees nothing
    expect(await list(ana)).toEqual([])
    expect((await rule(alex, 'Projects', ana.id, 'editor')).status).toBe(200)
    expect(await list(ana)).toEqual(['Projects/Deep/Notes.md', 'Projects/Plan.md'])

    // Reads and writes inside, refusals outside: a 403 before any 404 or 409 could hint at what's there
    expect((await ana.call('GET', `/api/sync/vaults/${v}/file?path=Projects/Plan.md`)).status).toBe(200)
    expect((await ana.call('GET', `/api/sync/vaults/${v}/file?path=Finance/Budget.md`)).status).toBe(403)
    expect((await ana.call('GET', `/api/sync/vaults/${v}/file?path=Finance/Nothing.md`)).status).toBe(403)
    expect((await ana.call('PUT', `/api/sync/vaults/${v}/file?path=Finance/Budget.md&base=${'0'.repeat(64)}`, new TextEncoder().encode('x'))).status).toBe(403)
    expect((await ana.call('DELETE', `/api/sync/vaults/${v}/file?path=Finance/Budget.md`)).status).toBe(403)
    expect((await ana.call('GET', `/api/sync/vaults/${v}/versions?path=Finance/Budget.md`)).status).toBe(403)
    expect((await ana.call('GET', `/api/sync/vaults/${v}/version?path=Finance/Budget.md&id=1`)).status).toBe(403)
    // Settings and plugins take a vault-wide role
    expect((await ana.call('GET', `/api/sync/vaults/${v}/file?path=.hatch/settings.json`)).status).toBe(403)

    // Everything that isn't about one file needs a vault-wide role: a guest gets the same 404 as a stranger
    for (const r of Object.values(routes)) {
      if (r.guard !== 'vault' || r.perPath) continue
      const path = r.path.replace(':vault', v).replace(/:(\w+)/g, 'x')
      const method = r.method.toUpperCase()
      const status = (await ana.call(method, path, method === 'GET' || method === 'DELETE' ? undefined : {})).status
      expect([r.id, status]).toEqual([r.id, 404])
    }
    // People: only the owner and themselves
    const people = (await ana.call('GET', `/api/sync/vaults/${v}/people`)).json as { members: { email: string }[]; invites: unknown[]; you: { role: string } }
    expect(people.members.map((m) => m.email)).toEqual(['alex@example.com', 'ana@example.com'])
    expect(people.you.role).toBe('guest')

    // A client from before rules is told to update rather than given a partial list
    expect((await ana.call('GET', `/api/sync/vaults/${v}/changes?since=0`)).status).toBe(426)

    // Their device syncs the opened folder both ways
    const d = engineFor(ana)
    await d.engine.run()
    expect(
      (await d.fs.list())
        .filter((e) => e.kind === 'file')
        .map((e) => e.path)
        .toSorted(),
    ).toEqual(['Projects/Deep/Notes.md', 'Projects/Plan.md'])
    await d.fs.writeText('Projects/Plan.md', 'plan, with Ana’s part\n')
    const r = await d.engine.run()
    expect(r.pushed).toEqual(['Projects/Plan.md'])

    // Encrypted vaults can't have guests or rules
    const sealed = await alex.account.create('Sealed', { v: 1, kdf: 'x' } as never)
    expect((await alex.call('POST', `/api/sync/vaults/${sealed.id}/invites`, { email: 'ana@example.com', role: 'guest' })).status).toBe(400)
    expect((await alex.call('PUT', `/api/sync/vaults/${sealed.id}/rules`, { folder: 'Projects', who: '*', role: 'none' })).status).toBe(400)
  })

  it('applies the deepest rule naming someone, then the deepest for everyone, then their vault role', async () => {
    const { alex, sync, v, add, rule, list } = await setup()
    const sam = await add('sam@example.com', 'Sam', 'editor')
    const kim = await add('kim@example.com', 'Kim', 'viewer')
    const epoch = sync.rules.epoch(v)
    expect((await rule(alex, 'finance', '*', 'none')).status).toBe(200)
    expect(sync.rules.epoch(v)).toBe(epoch + 1)
    // Case and Unicode form don't matter: "finance" is "Finance"
    expect(await list(sam)).toEqual(['.hatch/settings.json', 'Projects/Deep/Notes.md', 'Projects/Plan.md', 'Readme.md'])
    // A hidden folder means the move log (which names moved files) is withheld too
    expect((await sam.call('GET', `/api/sync/vaults/${v}/file?path=.hatch/moves.jsonl`)).status).toBe(403)

    // A rule naming Sam beats the one for everyone
    await rule(alex, 'Finance', sam.id, 'viewer')
    expect(await list(sam)).toContain('Finance/Budget.md')
    expect((await sam.call('PUT', `/api/sync/vaults/${v}/file?path=Finance/Budget.md`, new TextEncoder().encode('x'))).status).toBe(403)

    // The deepest rule wins, even one for everyone under a personal hide: a hide covers only what no deeper rule opens
    await rule(alex, 'Projects', sam.id, 'none')
    await rule(alex, 'Projects/Deep', '*', 'viewer')
    expect(await list(sam)).toContain('Projects/Deep/Notes.md')
    expect(await list(sam)).not.toContain('Projects/Plan.md')
    await rule(alex, 'Projects', sam.id, null)
    await rule(alex, 'Projects/Deep', '*', null)

    // A viewer given a folder to edit writes there and nowhere else, and never in settings
    await rule(alex, 'Projects/Deep', kim.id, 'editor')
    const write = (path: string) => kim.call('PUT', `/api/sync/vaults/${v}/file?path=${encodeURIComponent(path)}`, new TextEncoder().encode('new\n'))
    expect((await write('Projects/Deep/New.md')).status).toBe(200)
    expect((await write('Projects/Other.md')).status).toBe(403)
    expect((await write('.hatch/plugins/x/main.js')).status).toBe(403)

    // What the people in it see in their apps matches
    const team = vaultTeam({ request: kim.client.request, vault: v })
    await team.refresh()
    expect([team.roleFor('Projects/Deep/a.md'), team.roleFor('Projects/a.md'), team.roleFor('.hatch/x')]).toEqual(['editor', 'viewer', 'viewer'])
    // Kim sees the rules that open things for her, never the one hiding Finance
    expect((await team.rules()).map((r) => `${r.folder}:${r.role}`)).toEqual(['Projects/Deep:editor'])
  })

  it('lets managers set rules for editors, viewers and guests only, and drops someone’s rules when they leave', async () => {
    const { alex, v, add, rule, db, sync } = await setup()
    const lee = await add('lee@example.com', 'Lee', 'manager')
    const sam = await add('sam@example.com', 'Sam', 'editor')
    const pat = await add('pat@example.com', 'Pat', 'manager')
    expect((await rule(lee, 'Finance', sam.id, 'none')).status).toBe(200)
    expect((await rule(lee, 'Finance', pat.id, 'none')).status).toBe(403)
    expect((await rule(lee, 'Finance', lee.id, 'editor')).status).toBe(403)
    expect((await rule(lee, 'Finance', alex.id, 'none')).status).toBe(400)
    expect((await rule(sam, 'Finance', '*', 'none')).status).toBe(403)
    expect((await rule(alex, '../x', '*', 'none')).status).toBe(400)
    expect((await rule(alex, 'Finance', 'nobody', 'none')).status).toBe(404)
    // The audit says who changed folder access, to those who manage the folder only: it names who can't see what
    const ruleEvents = async (who: typeof alex) =>
      ((await who.call('GET', `/api/sync/vaults/${v}/activity`)).json.events as { action: string; detail: string }[]).filter((e) => e.action === 'rule.set').map((e) => e.detail)
    expect(await ruleEvents(alex)).toEqual(['Finance: sam@example.com none'])
    expect(await ruleEvents(sam)).toEqual([])

    // Rules for everyone are for people below manager. One naming a manager binds them: they can't lift it,
    // set rules under it, see it in the rules or the activity, or get around it from a folder above
    expect((await rule(alex, 'Finance', '*', 'none')).status).toBe(200)
    expect((await lee.call('GET', `/api/sync/vaults/${v}/file?path=Finance/Budget.md`)).status).toBe(200)
    expect((await rule(alex, 'Finance', lee.id, 'none')).status).toBe(200)
    expect((await lee.call('GET', `/api/sync/vaults/${v}/file?path=Finance/Budget.md`)).status).toBe(403)
    expect((await rule(lee, 'Finance', lee.id, null)).status).toBe(403)
    expect((await rule(lee, 'Finance', '*', null)).status).toBe(403)
    expect((await rule(lee, 'Finance/Deep', sam.id, 'editor')).status).toBe(403)
    expect(((await lee.call('GET', `/api/sync/vaults/${v}/rules`)).json.rules as { folder: string }[]).filter((r) => r.folder.startsWith('Finance'))).toEqual([])
    expect((await ruleEvents(lee)).filter((d) => d.startsWith('Finance'))).toEqual([])
    // The deepest rule wins, so a grant on a parent never opens a hidden folder inside it
    expect((await rule(lee, '', sam.id, 'editor')).status).toBe(400)
    await alex.call('PUT', `/api/sync/vaults/${v}/file?path=Team/Finance/Pay.md`, new TextEncoder().encode('pay\n'))
    await rule(alex, 'Team/Finance', '*', 'none')
    expect((await rule(lee, 'Team', sam.id, 'editor')).status).toBe(200)
    expect((await sam.call('GET', `/api/sync/vaults/${v}/file?path=Team/Finance/Pay.md`)).status).toBe(403)
    for (const f of ['Finance', 'Team', 'Team/Finance']) for (const w of ['*', lee.id, sam.id]) await rule(alex, f, w, null)

    // Leaving takes their rules, at once (no stale copy), and a guest invited again starts from nothing
    const gil = await add('gil@example.com', 'Gil', 'guest')
    await rule(alex, 'Finance', gil.id, 'viewer')
    expect((await gil.call('GET', `/api/sync/vaults/${v}/file?path=Finance/Budget.md`)).status).toBe(200)
    expect((await alex.call('DELETE', `/api/sync/vaults/${v}/people/${gil.id}`)).status).toBe(200)
    expect((await alex.call('POST', `/api/sync/vaults/${v}/invites`, { email: 'gil@example.com', role: 'guest' })).status).toBe(201)
    const [inv] = (await gil.call('GET', '/api/sync/invites')).json.invites as { id: string }[]
    await gil.call('POST', `/api/sync/invites/${inv!.id}/accept`)
    expect((await gil.call('GET', `/api/sync/vaults/${v}/file?path=Finance/Budget.md`)).status).toBe(403)

    expect((await alex.call('DELETE', `/api/sync/vaults/${v}/people/${sam.id}`)).status).toBe(200)
    expect(db.prepare(`select count(*) as n from vault_rule where who = ?`).get(sam.id)).toEqual({ n: 0 })
    expect(sync.rules.rules(v)).toEqual([])

    // A new role changes what someone may read: their devices list again
    const epoch = sync.rules.epoch(v)
    expect((await alex.call('PUT', `/api/sync/vaults/${v}/people/${gil.id}/role`, { role: 'editor' })).status).toBe(200)
    expect(sync.rules.epoch(v)).toBe(epoch + 1)
  })

  it('copies a folder’s rules when it’s renamed, and never lets that open anything', async () => {
    const { alex, sync, v, add, rule } = await setup()
    const ana = await add('ana@example.com', 'Ana', 'guest')
    const bob = await add('bob@example.com', 'Bob', 'editor')
    await rule(alex, 'Projects', ana.id, 'editor')
    await rule(alex, 'Projects/Deep', '*', 'none')
    const shown = () => sync.rules.rules(v).map((r) => `${r.folder}:${r.who === '*' ? '*' : r.who === ana.id ? 'ana' : 'bob'}:${r.role}`)
    // A guest can't carry rules around
    expect((await ana.call('POST', `/api/sync/vaults/${v}/rules/move`, { from: 'Projects', to: 'Elsewhere' })).status).toBe(404)
    // An editor's rename copies only what takes access away: the hide goes along, Ana's grant doesn't, and the old rules stay
    expect(await bob.account.moveRules(v, 'Projects', 'Work/Projects')).toBe(1)
    expect(shown()).toEqual(['Projects:ana:editor', 'Projects/Deep:*:none', 'Work/Projects/Deep:*:none'])
    // Into a folder that already has files, an editor copies nothing: no hiding folders from everyone that way
    expect(await bob.account.moveRules(v, 'Projects', 'Finance')).toBe(0)
    // Matched the way rules match: a folder with capitals beyond ASCII, or a name in another Unicode form, isn't empty
    await alex.call('PUT', `/api/sync/vaults/${v}/file?path=${encodeURIComponent('École/Notes.md')}`, new TextEncoder().encode('n\n'))
    await alex.call('PUT', `/api/sync/vaults/${v}/file?path=${encodeURIComponent('Cafe\u0301s/Menu.md')}`, new TextEncoder().encode('m\n'))
    expect(await bob.account.moveRules(v, 'Projects', 'école')).toBe(0)
    expect(await bob.account.moveRules(v, 'Projects', 'CAFÉS')).toBe(0)
    // And a copy never gives anyone more where it lands than they have there now
    await rule(alex, 'Old/Sub', ana.id, 'viewer')
    expect(await bob.account.moveRules(v, 'Old', 'Team/New')).toBe(0)
    expect(await alex.account.moveRules(v, 'Old', 'Spare')).toBe(1)
    // So moving rules away never opens the old folder, or its history
    expect((await bob.call('GET', `/api/sync/vaults/${v}/file?path=Projects/Deep/Notes.md`)).status).toBe(403)
    expect((await bob.call('GET', `/api/sync/vaults/${v}/versions?path=Projects/Deep/Notes.md`)).status).toBe(403)
    // The owner's rename carries grants too; a rule already at the new place stays as it is
    expect(await alex.account.moveRules(v, 'Projects', 'Other')).toBe(2)
    expect(shown()).toContain('Other:ana:editor')
    // Folder names in another Unicode form land in the right place
    await rule(alex, 'Café', '*', 'none')
    expect(await alex.account.moveRules(v, 'Cafe\u0301', 'Bar')).toBe(1)
    expect(shown()).toContain('Bar:*:none')
  })

  it('holds a refused change on the device, and lists again when access grows', async () => {
    const { alex, v, add, rule, engineFor } = await setup()
    const kim = await add('kim@example.com', 'Kim', 'editor')
    await rule(alex, 'Finance', kim.id, 'viewer')
    const d = engineFor(kim)
    await d.engine.run()
    // An edit in a view-only folder stays here, and the rest of the run goes on
    await d.fs.writeText('Finance/Budget.md', 'more money\n')
    await d.fs.writeText('Readme.md', 'hello, Kim\n')
    const r = await d.engine.run()
    expect(r.refused).toEqual(['Finance/Budget.md'])
    expect(r.pushed).toEqual(['Readme.md'])
    expect(await d.fs.readText('Finance/Budget.md')).toBe('more money\n')
    // A delete there comes back from the server
    await d.fs.writeText('Finance/Budget.md', 'money\n')
    await d.engine.run()
    await d.fs.remove('Finance/Budget.md')
    const r2 = await d.engine.run()
    expect(r2.refused).toEqual(['Finance/Budget.md'])
    expect(await d.fs.readText('Finance/Budget.md')).toBe('money\n')

    // Moving a file out of reach: the old one isn't deleted while the new one can't go up
    await rule(alex, 'Locked', kim.id, 'viewer')
    await d.engine.run()
    await d.fs.rename('Readme.md', 'Locked/Readme.md')
    const r3 = await d.engine.run()
    expect(r3.refused).toEqual(['Locked/Readme.md'])
    expect((await kim.call('GET', `/api/sync/vaults/${v}/file?path=Readme.md`)).status).toBe(200)

    // Hidden, then opened again: the next run lists everything again and the folder arrives
    await rule(alex, 'Projects', kim.id, 'none')
    const fresh = engineFor(kim)
    await fresh.engine.run()
    expect(await fresh.fs.exists('Projects/Plan.md')).toBe(false)
    await rule(alex, 'Projects', kim.id, null)
    await fresh.engine.run()
    expect(await fresh.fs.readText('Projects/Plan.md')).toBe('plan\n')
  })

  it('lets people into a live note only as its folder rules allow', async () => {
    const { alex, sync, v, add, rule } = await setup()
    const ana = await add('ana@example.com', 'Ana', 'guest')
    const sam = await add('sam@example.com', 'Sam', 'editor')
    await rule(alex, 'Projects', ana.id, 'editor')
    const can = liveAccess(sync, ALL_ENTITLED)
    const vault = v as VaultId
    const note = (path: string | null) => ({ path, channel: false })
    expect(can(ana.id, vault, note('Projects/Plan.md'))).toBe(true)
    expect(can(ana.id, vault, note('Finance/Budget.md'))).toBe(false)
    // A room that doesn't say which note it is, or a plugin channel: a vault-wide role
    expect(can(ana.id, vault, note(null))).toBe(false)
    expect(can(ana.id, vault, { path: null, channel: true })).toBe(false)
    expect(can(sam.id, vault, note(null))).toBe(true)
    await rule(alex, 'Finance', '*', 'none')
    expect(can(sam.id, vault, note(null))).toBe(false)
    expect(can(sam.id, vault, { path: null, channel: true })).toBe(true)
    expect(can(sam.id, vault, note('Finance/Budget.md'))).toBe(false)

    // The room must be the note it names, and losing access sends them out
    const live = createLive({ canUse: can })
    const inbox: unknown[] = []
    const conn = live.connect(ana.id, 'Ana', (m) => inbox.push(m))!
    live.handle(conn, JSON.stringify({ t: 'join', room: plainRoomId(v, 'Finance/Budget.md'), vault: v, path: 'Projects/Plan.md' }))
    expect(conn.rooms.size).toBe(0)
    live.handle(conn, JSON.stringify({ t: 'join', room: plainRoomId(v, 'Projects/Plan.md'), vault: v, path: 'Projects/Plan.md' }))
    expect(conn.rooms.size).toBe(1)
    // The wiki's room for a note checks the same path; a shape that doesn't match the room is refused
    live.handle(conn, JSON.stringify({ t: 'join', room: plainRoomId(v, 'Projects/Plan.md#wiki'), vault: v, path: 'Projects/Plan.md', shape: 'wiki' }))
    expect(conn.rooms.size).toBe(2)
    live.handle(conn, JSON.stringify({ t: 'join', room: plainRoomId(v, 'Finance/Budget.md#wiki'), vault: v, path: 'Projects/Plan.md', shape: 'wiki' }))
    live.handle(conn, JSON.stringify({ t: 'join', room: plainRoomId(v, 'Projects/Plan.md#Wiki!'), vault: v, path: 'Projects/Plan.md', shape: 'Wiki!' }))
    expect(conn.rooms.size).toBe(2)
    await rule(alex, 'Projects', ana.id, 'viewer')
    live.recheck(v)
    expect(conn.rooms.size).toBe(0)
  })
})
