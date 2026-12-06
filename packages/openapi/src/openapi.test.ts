import { describe, expect, it } from 'vitest'
import { parseSpec, referencePages, sampleCode } from './index.ts'

describe('@hatch/openapi', () => {
  it('reads YAML and Swagger 2 into one shape', () => {
    const yaml = parseSpec('openapi: 3.0.0\ninfo:\n  title: Pets\npaths:\n  /pets:\n    get:\n      summary: List pets\n', 'pets.yaml')
    expect(yaml.paths?.['/pets']?.get?.summary).toBe('List pets')
    const old = parseSpec(
      JSON.stringify({
        swagger: '2.0',
        host: 'api.pets.dev',
        basePath: '/v1',
        schemes: ['https'],
        paths: {
          '/pets': { post: { parameters: [{ in: 'body', name: 'body', schema: { $ref: '#/definitions/Pet' } }], responses: { 200: { description: 'ok', schema: { $ref: '#/definitions/Pet' } } } } },
        },
        definitions: { Pet: { type: 'object', properties: { name: { type: 'string' } } } },
      }),
    )
    expect(old.servers).toEqual([{ url: 'https://api.pets.dev/v1' }])
    expect(old.paths?.['/pets']?.post?.requestBody?.content?.['application/json']?.schema).toEqual({ $ref: '#/definitions/Pet' })
    expect(() => parseSpec('{"paths": {}}', 'x.json')).toThrow(/isn't an OpenAPI spec/)
  })

  it('writes samples that survive quotes in the body', () => {
    const r = { method: 'post', url: 'https://api.dev/a', headers: [['Authorization', 'Bearer <token>']] as [string, string][], json: { note: "it's \\ fine `ok`" } }
    expect(sampleCode('curl', r)).toContain(`-d '{\n  "note": "it'\\''s \\\\ fine \`ok\`"\n}'`)
    expect(sampleCode('php', r)).toContain(`"note": "it\\'s \\\\\\\\ fine`)
    // Go can't hold a backtick in a raw string, so the body is quoted
    expect(sampleCode('go', r)).toContain('strings.NewReader("{\\n  \\"note\\"')
    // Single quotes in Ruby, so #{} in an example runs nothing, and nil for null
    expect(sampleCode('ruby', { ...r, json: { a: null, b: '#{`id`}' } })).toContain(`JSON.generate({\n  'a' => nil,\n  'b' => '#{\`id\`}'\n})`)
    expect(sampleCode('python', r)).toContain('json={\n    "note": "it\'s \\\\ fine `ok`",\n}')
  })

  it('files operations by tag in the spec order and leaves hidden ones out', () => {
    const spec = parseSpec(
      JSON.stringify({
        openapi: '3.1.0',
        tags: [{ name: 'Users' }, { name: 'Admin' }],
        paths: {
          '/admin': { get: { tags: ['Admin'], summary: 'Admin stats', operationId: 'admin.stats' } },
          '/users': { get: { tags: ['Users'], summary: 'List users', operationId: 'users.list' }, post: { tags: ['Users'], summary: 'Secret', 'x-internal': true } },
        },
      }),
    )
    const pages = referencePages(spec, { folder: 'Docs/API' })
    expect(pages.map((p) => p.path)).toEqual(['Docs/API/index.md', 'Docs/API/2 Admin/stats.md', 'Docs/API/1 Users/list.md'])
    expect(pages.some((p) => p.text.includes('Secret'))).toBe(false)
  })

  it('stops at a schema that refers to itself', () => {
    const props = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`p${i}`, { $ref: '#/components/schemas/A' }]))
    const spec = parseSpec(
      JSON.stringify({
        openapi: '3.1.0',
        paths: {
          '/a': {
            post: { requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/A' } } } } },
            get: { responses: { 200: { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/B' } } } } } },
          },
        },
        components: { schemas: { A: { type: 'object', properties: props }, B: { oneOf: [{ $ref: '#/components/schemas/B' }] } } },
      }),
    )
    const started = performance.now()
    expect(referencePages(spec, { folder: 'API' })).toHaveLength(3)
    expect(performance.now() - started).toBeLessThan(1000)
  })
})

describe('nullable objects', () => {
  it('lists the fields of a field that is an object or null, without a one-of row', () => {
    const spec = parseSpec(
      JSON.stringify({
        openapi: '3.1.0',
        info: { title: 'T', version: '1' },
        paths: {
          '/e': {
            get: {
              operationId: 'get',
              responses: {
                200: {
                  description: 'ok',
                  content: { 'application/json': { schema: { type: 'object', properties: { actor: { anyOf: [{ type: 'object', properties: { id: { type: 'string' } } }, { type: 'null' }] } } } } },
                },
              },
            },
          },
        },
      }),
      't.json',
    )
    const page = referencePages(spec, { folder: 'API' }).find((p) => p.operation)!
    expect(page.text).toContain('  - **id** `string`')
    expect(page.text).not.toContain('One of')
  })
})

describe('response headers', () => {
  it('lists the headers an answer carries and shows them in its example', () => {
    const spec = parseSpec(
      JSON.stringify({
        openapi: '3.1.0',
        info: { title: 'T', version: '1' },
        components: { headers: { Id: { description: 'Names the request', schema: { type: 'string' }, example: 'r-1' } } },
        paths: {
          '/e': {
            get: {
              operationId: 'get',
              responses: {
                200: { description: 'ok', headers: { 'X-Request-Id': { $ref: '#/components/headers/Id' }, 'Content-Type': { schema: { type: 'string' } } } },
                429: { description: 'Slow down', headers: { 'Retry-After': { schema: { type: 'integer' } } } },
              },
            },
          },
        },
      }),
      't.json',
    )
    const text = referencePages(spec, { folder: 'API' }).find((p) => p.operation)!.text
    expect(text).toContain('- **X-Request-Id** `string`: Names the request')
    expect(text).toContain('**429**: Slow down. Headers: Retry-After')
    expect(text).toContain('```http\nX-Request-Id: r-1\n```')
    expect(text).toContain('```http\nRetry-After: 0\n```')
    expect(text).not.toContain('Content-Type: ')
  })
})

describe('rules on values', () => {
  it('shows a length rule on what a caller sends, not on every field of the answer', () => {
    const name = { type: 'string', maxLength: 300 }
    const spec = parseSpec(
      JSON.stringify({
        openapi: '3.1.0',
        info: { title: 'T', version: '1' },
        paths: {
          '/e': {
            post: {
              operationId: 'make',
              requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { name } } } } },
              responses: { 200: { description: 'ok', content: { 'application/json': { schema: { type: 'object', properties: { title: name } } } } } },
            },
          },
        },
      }),
      't.json',
    )
    const text = referencePages(spec, { folder: 'API' }).find((p) => p.operation)!.text
    expect(text).toContain('- **name** `string`: At most 300 characters')
    expect(text).toContain('- **title** `string`\n')
  })
})
