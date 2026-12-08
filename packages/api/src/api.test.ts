import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, expectTypeOf, it } from 'vitest'
import { ApiFailure, createApi, routeUrl } from './client.ts'
import { toOpenApi } from './openapi.ts'
import type { IdsOf, SiteId, UserId, VaultId } from './ids.ts'
import { routes } from './routes.ts'
import { InputError, NAMED, parseBody, s } from './schema.ts'
import { wireSource } from './wireSource.ts'

describe('schemas', () => {
  it('read a body the way the server always has', () => {
    const b = parseBody({ title: '  Cabin\nnotes  ', tags: ['a'], extra: 1 }, { title: s.line(5), tags: s.strings(), on: s.bool() })
    // A line is trimmed, has no breaks and is cut to its length. Missing is undefined, unknown fields are dropped
    expect(b).toEqual({ title: 'Cabin', tags: ['a'], on: undefined })
    expect(() => parseBody({ on: 'yes' }, { on: s.bool() })).toThrow(new InputError('"on" should be true or false'))
    expect(parseBody('not an object', { on: s.bool() })).toEqual({ on: undefined })
  })

  it('write themselves as JSON Schema', () => {
    expect(s.object({ a: s.line(10), b: s.optional(s.nullable(s.integer())) }).json()).toEqual({
      type: 'object',
      properties: { a: { type: 'string', maxLength: 10 }, b: { anyOf: [{ type: 'integer' }, { type: 'null' }] } },
      required: ['a'],
      additionalProperties: false,
    })
  })

  it('names each shared shape once', () => {
    const source = readFileSync(join(import.meta.dirname, 'routes.ts'), 'utf8')
    expect(NAMED.size).toBe([...source.matchAll(/s\.named\(\s*'/g)].length)
  })
})

describe('the client', () => {
  it('calls through a route table that matches the server’s (npx tsx scripts/build-api-wire.ts)', () => {
    expect(readFileSync(join(import.meta.dirname, 'wire.ts'), 'utf8')).toBe(wireSource(routes))
  })
  it('fills in a route’s address', () => {
    expect(routeUrl(routes.changes, { params: { vault: 'a/b' }, query: { since: 4 } })).toBe('/api/sync/vaults/a%2Fb/changes?since=4')
    expect(routeUrl(routes.stats, { params: { id: 's1' }, query: { days: undefined } })).toBe('/api/sites/s1/stats')
    expect(() => routeUrl(routes.stats, {})).toThrow('sites.stats needs id')
  })

  it('sends JSON or bytes, answers JSON, and throws the server’s message', async () => {
    const sent: { path: string; init?: RequestInit }[] = []
    let reply = new Response(JSON.stringify({ site: { id: 's1' } }), { status: 201 })
    const api = createApi((path, init) => (sent.push({ path, init }), Promise.resolve(reply)))
    expect(await api.createSite({ body: { slug: 'cabin', title: 'Cabin' } })).toEqual({ site: { id: 's1' } })
    expect(sent[0]).toMatchObject({ path: '/api/sites', init: { method: 'POST', body: '{"slug":"cabin","title":"Cabin"}', headers: { 'content-type': 'application/json' } } })

    reply = new Response('{"ok":true,"rev":2,"hash":"h"}')
    const bytes = new Uint8Array([1, 2])
    await api.writeFile({ params: { vault: 'v' }, query: { path: 'a.md', base: 'h0' }, bytes })
    expect(sent[1]).toMatchObject({ path: '/api/sync/vaults/v/file?path=a.md&base=h0', init: { method: 'PUT', body: bytes } })

    reply = new Response(JSON.stringify({ message: 'This site was taken down', code: 'taken-down' }), { status: 403 })
    const failed = await api.deleteSite({ params: { id: 's1' } }).catch((e: unknown) => e)
    expect(failed).toBeInstanceOf(ApiFailure)
    expect(failed).toMatchObject({ status: 403, message: 'This site was taken down', code: 'taken-down' })
  })

  it('hands back the response itself for downloads', async () => {
    const res = new Response(new Uint8Array([7]))
    const api = createApi(() => Promise.resolve(res))
    expect(await api.readFile({ params: { vault: 'v' }, query: { path: 'a.png' } })).toBe(res)
  })
})

describe('OpenAPI', () => {
  it('lists every route by its id, with its parameters and shapes', () => {
    const doc = toOpenApi() as { paths: Record<string, Record<string, { operationId: string; parameters?: { name: string; in: string }[] }>>; components: { schemas: Record<string, unknown> } }
    const op = doc.paths['/api/sync/vaults/{vault}/changes']!.get!
    expect(op.operationId).toBe('vaults.changes')
    expect(op.parameters?.map((p) => `${p.in}:${p.name}`)).toEqual(['path:vault', 'query:since', 'query:client'])
    expect(Object.keys(doc.components.schemas)).toContain('Site')
    expect(Object.values(doc.paths).flatMap((m) => Object.values(m)).length).toBe(Object.keys(routes).length)
  })
})

describe('guards', () => {
  it('follow from the path, so a new route under a site or a vault gets its check', () => {
    const expected = (r: (typeof routes)[keyof typeof routes]) => {
      if (r.auth !== 'session' || r.id === 'account.me') return false
      if (r.path.startsWith('/api/sites/:id/applications')) return 'user'
      // Leaving a vault is always allowed, so it checks the vault's rules itself
      if (r.id === 'sharing.remove') return 'user'
      if (r.path.startsWith('/api/sites/:id')) return 'site'
      if (r.path.startsWith('/api/sync/vaults/:vault')) return 'vault'
      return 'user'
    }
    const all = Object.values(routes)
    expect(all.map((r) => [r.id, r.guard])).toEqual(all.map((r) => [r.id, expected(r)]))
  })
  it('show in the types the server hands its handlers', () => {
    expectTypeOf(routes.updateSite.guard).toEqualTypeOf<'site'>()
    expectTypeOf(routes.people.guard).toEqualTypeOf<'vault'>()
    expectTypeOf(routes.sites.guard).toEqualTypeOf<'user'>()
    expectTypeOf(routes.me.guard).toEqualTypeOf<false>()
  })
})

describe('ids', () => {
  it('of different kinds don’t mix, and path ids come with their kind', () => {
    expectTypeOf<SiteId>().not.toExtend<VaultId>()
    expectTypeOf<UserId>().not.toExtend<SiteId>()
    expectTypeOf<string>().not.toExtend<UserId>()
    expectTypeOf<IdsOf<typeof routes.updateSite>>().toEqualTypeOf<{ id: SiteId }>()
    expectTypeOf<IdsOf<typeof routes.cancelInvite>>().toEqualTypeOf<{ vault: VaultId; invite: string }>()
    expectTypeOf<IdsOf<typeof routes.removePerson>>().toEqualTypeOf<{ vault: VaultId; user: UserId }>()
  })
})
