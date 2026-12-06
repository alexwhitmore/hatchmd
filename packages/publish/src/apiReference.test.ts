import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { buildSite, type SiteConfig } from './site.ts'
import { staticHeaders } from './staticHost.ts'

const dec = new TextDecoder()
const SPEC = {
  openapi: '3.1.0',
  info: { title: 'Acme API' },
  servers: [{ url: 'https://api.acme.dev' }],
  tags: [{ name: 'Users' }],
  paths: {
    '/users/{id}': {
      get: {
        tags: ['Users'],
        operationId: 'users.get',
        summary: 'Get a user',
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'The user' } },
      },
      delete: { tags: ['Users'], operationId: 'users.delete', summary: 'Delete a user', responses: { 204: { description: 'Gone' } } },
    },
    '/internal': { post: { summary: 'Rotate the signing key', 'x-internal': true } },
  },
}
const build = async (files: Record<string, string>, extra: Partial<SiteConfig> = {}) =>
  buildSite(await Vault.open(new MemoryFileSystem({ 'Docs/index.md': '# Home\n', 'Docs/api.json': JSON.stringify(SPEC), ...files })), {
    title: 'Acme',
    kind: 'docs',
    folders: ['Docs'],
    home: 'Docs/index.md',
    openapi: { spec: 'api.json' },
    ...extra,
  })

describe('API reference from a spec in the vault', () => {
  it('makes an overview and a page per operation that search, llms.txt and the sidebar all see', async () => {
    const site = await build({})
    expect(site.warnings).toEqual([])
    const page = dec.decode(site.files.get('api-reference/users/get/index.html'))
    expect(page).toContain('class="api-split"')
    expect(page).toContain('Get a user')
    expect(page).toContain('m-delete') // the other operation, with its method, in the sidebar
    expect(dec.decode(site.files.get('api-reference/users/get.md'))).toContain('GET /users/{id}')
    expect(dec.decode(site.files.get('search.json'))).toContain('Delete a user')
    expect(dec.decode(site.files.get('llms.txt'))).toContain('- [Acme API OpenAPI spec](./api-reference/openapi.json)')
  })

  it('keeps operations marked internal off the site and out of the spec it shares', async () => {
    const site = await build({})
    const all = [...site.files.values()].map((f) => dec.decode(f)).join('\n')
    expect(all).not.toContain('Rotate the signing key')
    expect(JSON.parse(dec.decode(site.files.get('api-reference/openapi.json'))).paths['/internal']).toBeUndefined()
    const off = await build({}, { openapi: { spec: 'api.json', publishSpec: false } })
    expect(off.files.has('api-reference/openapi.json')).toBe(false)
  })

  it('fills a note of the site’s own that names an operation, and a real note wins its path', async () => {
    const site = await build({
      'Docs/Guides/Users.md': '---\nopenapi: GET /users/{id}\n---\n# Fetching users\n\nOur own words first.\n',
      'Docs/API reference/1 Users/delete.md': '# Deleting\n\nHand written.\n',
    })
    const own = dec.decode(site.files.get('guides/users.md'))
    expect(own).toContain('Our own words first.')
    expect(own.indexOf('Our own words first.')).toBeLessThan(own.indexOf('GET /users/{id}'))
    expect(site.files.has('api-reference/users/get/index.html')).toBe(false)
    expect(dec.decode(site.files.get('api-reference/users/delete.md'))).toContain('Hand written.')
    expect(dec.decode(site.files.get('api-reference/users/delete.md'))).not.toContain('DELETE /users/{id}')
  })

  it('says what is wrong with a missing or broken spec and still builds', async () => {
    const missing = await build({}, { openapi: { spec: 'nope.yaml' } })
    expect(missing.warnings).toContain('The API spec "nope.yaml" isn\'t in the vault.')
    const broken = await build({ 'Docs/api.json': '{"openapi": "3.1.0"' })
    expect(broken.warnings.join(' ')).toMatch(/isn't valid JSON/)
    expect(broken.files.has('index.html')).toBe(true)
    // Wrong types where the spec should have text or lists, a folder outside the site and a server with a {variable}
    // in its host: each is a warning or left out, never a failed build
    const odd = {
      openapi: '3.1.0',
      info: { description: 5 },
      tags: [5],
      servers: [{ url: 'https://{tenant}.acme.dev' }],
      paths: { '/a': { get: { summary: 404, tags: 'x', parameters: {}, security: 'x', operationId: 7 } }, '@evil.example/x': { get: {} } },
    }
    const weird = await build({ 'Docs/api.json': JSON.stringify(odd) })
    expect(weird.files.has('api-reference/404/index.html')).toBe(true)
    expect(weird.connect).toBeUndefined()
    const outside = await build({}, { openapi: { spec: 'api.json', folder: '../../out' } })
    expect(outside.warnings.join(' ')).toMatch(/isn't a folder inside the site/)
  })

  it('adds a Try it panel that may call only the spec’s servers, and none without one', async () => {
    const site = await build({})
    const page = dec.decode(site.files.get('api-reference/users/get/index.html'))
    expect(page).toContain('<details class="api-try" data-api-try>')
    expect(page).toMatch(/<script src="\.\.\/\.\.\/\.\.\/api-try\.[0-9a-f]{8}\.js" defer>/)
    expect(site.connect).toEqual(['https://api.acme.dev'])
    expect(staticHeaders(site.files.keys(), { connect: site.connect })).toContain("connect-src 'self' https://api.acme.dev;")
    // A spec with only a relative server, or a site that turns it off, gets no panel and no wider policy
    const off = await build({}, { openapi: { spec: 'api.json', tryIt: false } })
    expect(dec.decode(off.files.get('api-reference/users/get/index.html'))).not.toContain('data-api-try')
    expect(off.connect).toBeUndefined()
  })

  it('puts a base URL row above the samples, offering the servers the samples name', async () => {
    const site = await build({}, { openapi: { spec: 'api.json', servers: ['https://api.acme.dev', 'https://eu.acme.dev'], tryIt: false } })
    const page = dec.decode(site.files.get('api-reference/users/get/index.html'))
    expect(page).toContain('<input type="url"')
    expect(page).toContain('value="https://api.acme.dev"')
    expect(page).toContain('data-server="https://eu.acme.dev"')
    expect(page).toMatch(/<script src="\.\.\/\.\.\/\.\.\/api-base\.[0-9a-f]{8}\.js" defer>/)
    expect([...site.files.keys()].some((f) => /^api-base\.[0-9a-f]{8}\.js$/.test(f))).toBe(true)
    // No http(s) server, no row
    const none = await build({ 'Docs/api.json': JSON.stringify({ ...SPEC, servers: [{ url: '/v1' }] }) })
    expect(dec.decode(none.files.get('api-reference/users/get/index.html'))).not.toContain('data-api-base')
  })

  it('aims Try it at the reader’s own server when asked, with a policy that allows it', async () => {
    const site = await build({ 'Docs/api.json': JSON.stringify({ ...SPEC, servers: [] }) }, { openapi: { spec: 'api.json', tryAnyServer: true } })
    const page = dec.decode(site.files.get('api-reference/users/get/index.html'))
    expect(page).toContain('data-api-base')
    expect(page).toContain('placeholder="https://your-server.example"')
    expect(page).toContain('"any":true')
    expect(site.connect).toEqual(['https:', 'http://localhost:*', 'http://127.0.0.1:*'])
    expect(staticHeaders(site.files.keys(), { connect: site.connect })).toContain("connect-src 'self' https: http://localhost:* http://127.0.0.1:*;")
    // Anything else a site writes stays out of the policy
    expect(staticHeaders(site.files.keys(), { connect: ['https: data:', "'unsafe-eval'", 'http:'] })).toContain("connect-src 'self';")
  })

  it('tells a reader how to get a token beside the Token field, from the scheme’s description', async () => {
    const secured = {
      ...SPEC,
      security: [{ key: [] }],
      components: { securitySchemes: { key: { type: 'http', scheme: 'bearer', description: 'Make one under Settings, `API tokens`' } } },
    }
    const site = await build({ 'Docs/api.json': JSON.stringify(secured) })
    const page = dec.decode(site.files.get('api-reference/users/get/index.html'))
    expect(page).toContain('"help":"Make one under Settings, API tokens."')
  })
})
