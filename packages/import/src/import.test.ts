import { describe, expect, it } from 'vitest'
import { MemoryFileSystem, Vault } from '../../vault/src/index.ts'
import { mdxToMarkdown } from './docs.ts'
import { siteName } from './docsConfig.ts'
import { bringAsset, heroOf, landingNote, sourceSlug, startPage } from './docsMore.ts'
import { cssHex } from './docsJsNav.ts'
import { admonitions, eitherOr, frontmatter, goodToKnow, htmlBlockPictures } from './mdxText.ts'
import { htmlToMarkdown } from './html.ts'
import { importFiles, writeImport } from './index.ts'
import { md5 } from './md5.ts'
import { readZip, writeZip } from './zip.ts'

const enc = (s: string) => new TextEncoder().encode(s)
const text = (r: { files: Map<string, Uint8Array> }, p: string) => new TextDecoder().decode(r.files.get(p))

describe('html to markdown', () => {
  it('converts the blocks note apps export', () => {
    const html = `<html><head><title>T</title><style>p{}</style></head><body>
      <h1>Trip</h1><p>Go <b>early</b>, take <i>water</i> &amp; <code>maps</code>.<br>New line</p>
      <ul><li>One<ul><li>Nested</li></ul></li><li><input type="checkbox" checked> Done</li><li><input type="checkbox"> Todo</li></ul>
      <ol start="3"><li>Three<li>Four</ol>
      <blockquote><p>Quote</p></blockquote>
      <pre><code class="language-js">let a = 1 < 2</code></pre>
      <table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>x|y</td></tr></table>
      <p>See <a href="https://example.com">site</a> <img src="pic.png" alt="Pic"></p>
      <div>Loose <span style="font-weight:bold">bold</span> text<p>unclosed para<p>second</div>
    </body></html>`
    expect(htmlToMarkdown(html)).toBe(
      [
        '# Trip',
        'Go **early**, take *water* & `maps`.\nNew line',
        '- One\n  - Nested\n- [x] Done\n- [ ] Todo',
        '3. Three\n4. Four',
        '> Quote',
        '```js\nlet a = 1 < 2\n```',
        '| A | B |\n| --- | --- |\n| 1 | x\\|y |',
        'See [site](https://example.com) ![Pic](pic.png)',
        'Loose **bold** text\n\nunclosed para\n\nsecond',
      ].join('\n\n') + '\n',
    )
  })
  it('escapes text that would turn into Markdown', () => {
    expect(htmlToMarkdown('<p>1. not a list, *stars* and [brackets]</p>')).toBe('1\\. not a list, \\*stars\\* and \\[brackets\\]\n')
  })
})

describe('zip', () => {
  it('reads stored and deflated entries', async () => {
    const z = writeZip({ 'a/b.md': '# B', 'c.txt': 'hello' })
    const entries = readZip(z)
    expect(entries.map((e) => e.name)).toEqual(['a/b.md', 'c.txt'])
    expect(new TextDecoder().decode(await entries[0]!.read())).toBe('# B')
  })
})

describe('notion', () => {
  const id = (n: number) => n.toString(16).padStart(32, 'a')
  const exportZip = writeZip({
    [`Export/Home ${id(1)}.md`]: `# Home\n\nSee [Trip](Home%20${id(1)}/Trip%20${id(2)}.md) and [Reading](Reading%20${id(3)}.csv).\n\n![](Home%20${id(1)}/photo.png)\n\n\`[Trip](Home%20${id(1)}/Trip%20${id(2)}.md)\` stays\n`,
    [`Export/Home ${id(1)}/Trip ${id(2)}.md`]: `# Trip\n\nBack to [Home](../Home%20${id(1)}.md)\n`,
    [`Export/Home ${id(1)}/photo.png`]: new Uint8Array([1, 2, 3]),
    [`Export/Reading ${id(3)}.csv`]: '﻿Name,Status\nRed Rising,Done\n"Dune, again",Reading\n',
    [`Export/Reading ${id(3)}/Red Rising ${id(4)}.md`]: '# Red Rising\n',
  })

  it('strips ids, links with wikilinks, moves files to .assets and turns databases into tables', async () => {
    const r = await importFiles([{ path: 'export.zip', data: exportZip }])
    expect(r.source).toBe('notion')
    expect([...r.files.keys()].sort()).toEqual(['Home.assets/photo.png', 'Home.md', 'Home/Trip.md', 'Reading.md', 'Reading/Red Rising.md'])
    expect(text(r, 'Home.md')).toBe(`# Home\n\nSee [[Trip]] and [[Reading]].\n\n![](Home.assets/photo.png)\n\n\`[Trip](Home%20${id(1)}/Trip%20${id(2)}.md)\` stays\n`)
    expect(text(r, 'Home/Trip.md')).toBe('# Trip\n\nBack to [[Home]]\n')
    expect(text(r, 'Reading.md')).toBe('# Reading\n\n| Name | Status |\n| --- | --- |\n| [[Red Rising\\|Red Rising]] | Done |\n| Dune, again | Reading |\n')
  })

  it('writes into a new folder and the links resolve', async () => {
    const v = await Vault.open(new MemoryFileSystem({ 'Welcome.md': '# Hi' }))
    const r = await importFiles([{ path: 'export.zip', data: exportZip }])
    const folder = await writeImport(v, 'Notion', r)
    expect(folder).toBe('Notion')
    expect(v.resolveLink('Trip', 'Notion/Home.md')).toBe('Notion/Home/Trip.md')
    expect(v.resolveLink('Home.assets/photo.png', 'Notion/Home.md')).toBe('Notion/Home.assets/photo.png')
    expect(await writeImport(v, 'Notion', r)).toBe('Notion 1')
  })
})

describe('evernote', () => {
  it('imports notes, tags, dates, checklists and attachments', async () => {
    const png = new Uint8Array([137, 80, 78, 71, 9, 9])
    const b64 = btoa(String.fromCharCode(...png))
    const enex = `<?xml version="1.0" encoding="UTF-8"?>
<en-export><note><title>Groceries &amp; more</title>
<content><![CDATA[<?xml version="1.0"?><!DOCTYPE en-note SYSTEM "x"><en-note><div><en-todo checked="true"/>Milk</div><div><en-todo/>Eggs</div><div>Photo: <en-media type="image/png" hash="${md5(png)}"/></div></en-note>]]></content>
<created>20240102T030405Z</created><tag>home</tag><tag>weekly list</tag>
<resource><data encoding="base64">${b64}</data><mime>image/png</mime><resource-attributes><file-name>receipt.png</file-name></resource-attributes></resource>
</note></en-export>`
    const r = await importFiles([{ path: 'My Notebook.enex', data: enc(enex) }])
    expect(r.source).toBe('evernote')
    expect(r.notes).toBe(1)
    expect(r.files.get('Groceries & more.assets/receipt.png')).toEqual(png)
    expect(text(r, 'Groceries & more.md')).toBe(
      '---\ncreated: 2024-01-02\ntags: [home, weekly-list]\n---\n\n# Groceries & more\n\n- [x] Milk\n\n- [ ] Eggs\n\nPhoto: ![](Groceries%20&%20more.assets/receipt.png)\n',
    )
  })
  it('md5 matches known values', () => {
    expect(md5(enc(''))).toBe('d41d8cd98f00b204e9800998ecf8427e')
    expect(md5(enc('The quick brown fox jumps over the lazy dog'))).toBe('9e107d9d372bb6826bd81d3542a419d6')
  })
})

describe('html exports (Apple Notes, OneNote)', () => {
  it('turns inline images into files', async () => {
    const r = await importFiles([{ path: 'Notes/Recipe.html', data: enc('<html><head><title>Recipe</title></head><body><p>Mix</p><img src="data:image/png;base64,iVBORw0KGgo="></body></html>') }])
    expect(r.source).toBe('html')
    expect(text(r, 'Recipe.md')).toBe('# Recipe\n\nMix\n\n![](Recipe.assets/image-1.png)\n')
    expect(r.files.has('Recipe.assets/image-1.png')).toBe(true)
  })
})

describe('docs sites', () => {
  const files = (o: Record<string, string>) => Object.entries(o).map(([path, s]) => ({ path, data: enc(s) }))

  it('brings in a Mintlify site: pages, components, navigation and settings', async () => {
    const r = await importFiles(
      files({
        'acme-docs/docs.json': JSON.stringify({
          name: 'Acme',
          colors: { primary: '#16A34A' },
          logo: { light: '/logo/light.svg', dark: '/logo/dark.svg' },
          navbar: { links: [{ label: 'GitHub', href: 'https://github.com/acme' }], primary: { type: 'button', label: 'Sign up', href: 'https://acme.dev/signup' } },
          redirects: [
            { source: '/start', destination: '/quickstart' },
            { source: '/blog/:slug*', destination: '/changelog/:slug*' },
          ],
          favicon: '/logo/light.svg',
          footer: { socials: { x: 'https://x.com/acme' }, links: [{ header: 'Company', items: [{ label: 'Blog', href: 'https://acme.dev/blog' }] }] },
          navigation: {
            tabs: [
              {
                tab: 'Guides',
                groups: [
                  { group: 'Get started', pages: ['introduction', 'quickstart'] },
                  { group: 'Write', pages: ['writing/pages', { group: 'Deep', pages: ['writing/deep'] }] },
                ],
              },
              { tab: 'API', groups: [{ group: 'Endpoints', pages: ['api/users'] }] },
            ],
          },
        }),
        'acme-docs/logo/light.svg': '<svg/>',
        'acme-docs/logo/dark.svg': '<svg/>',
        'acme-docs/introduction.mdx':
          '---\ntitle: Introduction\ndescription: "What Acme is."\n---\n\nimport { Thing } from "/snippets/thing.mdx"\nexport const meta = {\n  a: 1,\n}\n\nStart with the [quickstart](/quickstart).\n\n<CardGroup cols={2}>\n  <Card title="Quickstart" href="/quickstart">\n    Up in five minutes.\n  </Card>\n  <Card title="GitHub" href="https://github.com/acme" />\n</CardGroup>\n',
        'acme-docs/quickstart.mdx':
          '---\ntitle: Quickstart\n---\n\n<Steps>\n  <Step title="Install">\n    Run this:\n\n    ```bash npm\n    npm i acme\n    ```\n  </Step>\n  <Step title="Use it">\n    <Warning>Not in production.</Warning>\n  </Step>\n</Steps>\n\n<CodeGroup>\n```js index.js {2}\nconst a = 1\n```\n```py main.py\na = 1\n```\n</CodeGroup>\n\n{/* hidden */}\n<Accordion title="Why?">\nBecause.\n</Accordion>\n\n<Marquee>Moving</Marquee>\n\n```jsx\n<Steps>not a component</Steps>\n```\n',
        'acme-docs/writing/pages.mdx':
          '---\ntitle: Pages\n---\n\nBack to [the start](../introduction) and [deep](./deep#part).\n\n<Tabs>\n<Tab title="One">First</Tab>\n<Tab title="Two">Second</Tab>\n</Tabs>\n',
        'acme-docs/writing/deep.mdx': '# Deep\n\n<img src="/logo/light.svg" alt="Logo" />\n',
        'acme-docs/api/users.mdx': '---\ntitle: Users\n---\n\n<ParamField path="id" type="string" required>The user.</ParamField>\n',
        'acme-docs/stray.mdx': '# Stray\n',
        'acme-docs/node_modules/x/readme.md': '# no',
      }),
    )
    expect(r.source).toBe('docs')
    expect(r.site).toEqual({
      title: 'Acme',
      accent: '#16A34A',
      logo: 'logo/light.svg',
      logoDark: 'logo/dark.svg',
      links: [
        { label: 'GitHub', url: 'https://github.com/acme' },
        { label: 'Sign up', url: 'https://acme.dev/signup', primary: true },
      ],
      redirects: [{ from: '/start', to: '/quickstart' }],
      favicon: 'logo/light.svg',
      footer: {
        links: [
          { label: 'Blog', url: 'https://acme.dev/blog' },
          { label: 'X', url: 'https://x.com/acme' },
        ],
      },
      tabs: true,
    })
    expect([...r.files.keys()].filter((p) => p.endsWith('.md')).toSorted()).toEqual([
      '1 Guides/1 Get started/Introduction.md',
      '1 Guides/1 Get started/Quickstart.md',
      '1 Guides/2 Write/2 Deep/Deep.md',
      '1 Guides/2 Write/Pages.md',
      '2 API/1 Endpoints/Users.md',
      'Not in the navigation/Stray.md',
      'index.md',
    ])
    expect(r.notes).toBe(6)
    expect(r.attachments).toBe(2)
    // A landing page leads to the old home, which stays a page
    expect(text(r, 'index.md')).toBe('---\nlayout: home\ndescription: What Acme is.\nactions:\n  - "[[Introduction|Get started]]"\n---\n')
    const home = text(r, '1 Guides/1 Get started/Introduction.md')
    expect(home).toBe(
      '---\ndescription: What Acme is.\norder: 0\nslug: /introduction\n---\n# Introduction\n\nStart with the [[Quickstart|quickstart]].\n\n```cards\ncols: 2\nitems:\n  - title: Quickstart\n    text: Up in five minutes.\n    link: "[[Quickstart]]"\n  - title: GitHub\n    link: "https://github.com/acme"\n```\n',
    )
    const qs = text(r, '1 Guides/1 Get started/Quickstart.md')
    expect(qs).toContain('---\norder: 2\nslug: /quickstart\n---\n# Quickstart\n')
    expect(qs).toContain('```steps\nstep: Install\nRun this:\n\n```bash npm\nnpm i acme\n```\n\nstep: Use it\n> [!warning]\n> Not in production.\n```')
    expect(qs).toContain('````tabs\ntab: index.js\n```js\nconst a = 1\n```\ntab: main.py\n```py\na = 1\n```\n````')
    expect(qs).toContain('> [!faq]- Why?\n> Because.')
    expect(qs).not.toContain('hidden')
    expect(qs).toContain('```jsx\n<Steps>not a component</Steps>\n```')
    expect(text(r, '1 Guides/2 Write/Pages.md')).toContain('Back to [[Introduction|the start]] and [[Deep#part|deep]].')
    expect(text(r, '1 Guides/2 Write/Pages.md')).toContain('```tabs\ntab: One\nFirst\n\ntab: Two\nSecond\n```')
    expect(text(r, '1 Guides/2 Write/2 Deep/Deep.md')).toBe('---\norder: 1\nslug: /writing/deep\n---\n# Deep\n\n![Logo](../../../logo/light.svg)\n')
    expect(text(r, '2 API/1 Endpoints/Users.md')).toContain('- **id** `string` (required): The user.')
    expect(r.warnings).toEqual([
      '1 page isn’t in the navigation. It is in the "Not in the navigation" folder, published but left out of the sidebar (unlisted: true).',
      'Some components have no Hatch match, so only their text came in: Marquee (once on Quickstart).',
    ])
  })

  it('brings in Prisma-style Fumadocs: ```npm blocks, no-copy code, and the logo, name and color set in the layout', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>'
    const r = await importFiles(
      files({
        'apps/docs/content/docs/meta.json': JSON.stringify({ pages: ['index'] }),
        'apps/docs/content/docs/index.mdx': '---\ntitle: Get started\n---\n\n```npm\nnpx prisma init\n```\n\n```text no-copy\noutput\n```\n',
        'apps/docs/src/lib/layout.shared.tsx':
          'import logoLight from "../../public/logo/full-color.svg";\nimport logoDark from "../../public/logo/full-color-white.svg";\nimport logoMark from "../../public/logo/mark.svg";\nexport const logo = <><Image alt="Acme" src={logoLight} /><Image alt="Acme" src={logoDark} /></>;\n',
        'apps/docs/public/logo/full-color.svg': svg,
        'apps/docs/public/logo/full-color-white.svg': svg,
        'apps/docs/public/logo/mark.svg': svg,
        'apps/docs/src/app/global.css': ':root {\n  --primary: var(--color-brand-600); /* #009aaa */\n  --primary-foreground: #ffffff;\n}\n',
        'apps/docs/src/app/page.tsx': 'export default 1',
      }),
    )
    const page = text(r, 'Get started.md')
    expect(page).toContain('```bash\nnpx prisma init\n```')
    expect(page).toContain('```text\noutput\n```')
    expect(r.site).toMatchObject({ title: 'Acme', logo: 'assets/full-color.svg', logoDark: 'assets/full-color-white.svg', accent: '#009aaa' })
  })

  it('writes a Fumadocs API page and a Mintlify one from the spec', async () => {
    const spec = {
      openapi: '3.1.0',
      servers: [{ url: 'https://api.acme.dev/' }],
      security: [{ bearer: ['admin'] }],
      paths: {
        '/v1/buckets/{bucketId}': {
          parameters: [{ $ref: '#/components/parameters/BucketId' }],
          post: {
            description: 'Renames a bucket.',
            parameters: [{ name: 'dryRun', in: 'query', schema: { type: 'boolean' } }],
            requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Rename' } } } },
            responses: { '200': { description: 'The bucket', content: { 'application/json': { schema: { $ref: '#/components/schemas/Bucket' } } } }, '404': { description: 'Not found' } },
          },
        },
      },
      components: {
        securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } },
        parameters: { BucketId: { name: 'bucketId', in: 'path', required: true, description: 'The bucket.', schema: { type: 'string', pattern: '^[a-z]+$' } } },
        schemas: {
          Rename: {
            type: 'object',
            required: ['name'],
            properties: {
              name: { type: 'string', description: 'New name.' },
              region: { enum: ['eu', 'us'] },
              source: {
                oneOf: [
                  { type: 'object', properties: { type: { const: 'empty' } } },
                  { title: 'Backup', type: 'object', properties: { backupId: { type: 'string' } } },
                ],
              },
              legacy: { type: 'string', deprecated: true },
            },
          },
          Bucket: {
            allOf: [
              { type: 'object', properties: { id: { type: 'string', format: 'uuid' } } },
              { properties: { name: { type: 'string', example: 'photos' }, tags: { type: 'array', items: { type: 'string' } } } },
            ],
          },
        },
      },
    }
    const r = await importFiles(
      files({
        'content/docs/meta.json': JSON.stringify({ pages: ['rename', 'mint'] }),
        'content/docs/rename.mdx':
          '---\ntitle: Rename bucket\n_openapi:\n  method: POST\n---\n\n{/* generated */}\n\nexport default function Layout(props) {\n  const Comp = props.components.APIPage;\n  return <Comp document="rest-api" operations={[{"path":"/v1/buckets/{bucketId}","method":"post"}]} showDescription />\n}\n',
        'content/docs/mint.mdx': '---\ntitle: Rename it\nopenapi: "POST /v1/buckets/{bucketId}"\n---\n\nOur own words.\n',
        'cache/openapi.json': JSON.stringify(spec),
        'app/page.tsx': 'export default 1',
      }),
    )
    const page = text(r, 'Rename bucket.md')
    expect(page).toContain('Renames a bucket.\n\n```http\nPOST /v1/buckets/{bucketId}\n```')
    expect(page).toContain('## Path parameters\n\n- **bucketId** `string` (required): The bucket. Matches `^[a-z]+$`')
    expect(page).toContain('## Query parameters\n\n- **dryRun** `boolean`')
    expect(page).toContain('## Authorization\n\n- **bearer**: `Authorization: Bearer <token>`. Scopes: `admin`')
    expect(page).toContain(
      '## Request body\n\n- **name** `string` (required): New name.\n- **region** `"eu" | "us"`\n- **source** `object`\n  - One of: **type: "empty"**\n    - **type** `"empty"`\n  - One of: **Backup**\n    - **backupId** `string`\n- **legacy** `string` (deprecated)',
    )
    // Code samples as tabs, signed in
    expect(page).toContain(
      'tab: cURL\n```bash\ncurl -X POST \'https://api.acme.dev/v1/buckets/{bucketId}\' \\\n  -H \'Authorization: Bearer <token>\' \\\n  -H \'Content-Type: application/json\' \\\n  -d \'{\n  "name": "string",\n  "region": "eu",\n  "source": {\n    "type": "empty"\n  }\n}\'',
    )
    expect(page).toContain('tab: JavaScript\n```js\nconst res = await fetch(')
    expect(page).toContain('tab: Python\n```python\nimport requests')
    // Responses as tabs, one per status
    expect(page).toContain('## Response\n\n**200**: The bucket\n\n- **id** `string (uuid)`\n- **name** `string`\n- **tags** `array<string>`\n\nOther answers:\n\n- **404**: Not found')
    expect(page).toContain('tab: Go\n```go\npackage main')
    expect(page).toContain(
      '## Example response\n\n````tabs\ntab: 200\n```json\n{\n  "id": "3fa85f64-5717-4562-b3fc-2c963f66afa6",\n  "name": "photos",\n  "tags": [\n    "string"\n  ]\n}\n```\n\ntab: 404\nNot found\n````',
    )
    expect(page).not.toContain('Layout')
    expect(page).toMatch(/^---\nmethod: POST\n/)
    expect(text(r, 'Rename it.md')).toContain('Our own words.\n\nRenames a bucket.')
    // Written out, so a site that builds its reference from the spec doesn't add it again
    expect(text(r, 'Rename it.md')).not.toMatch(/^openapi:/m)
  })

  it('orders the rest of a Fumadocs folder by file name, folders after pages', async () => {
    const r = await importFiles(
      files({
        'content/docs/meta.json': JSON.stringify({ root: true, pages: ['getting-started', '...', '!hidden'] }),
        'content/docs/getting-started.mdx': '---\ntitle: Getting Started\n---\n',
        'content/docs/zeta.mdx': '---\ntitle: A Last One\n---\n',
        'content/docs/data.mdx': '---\ntitle: Data\n---\n',
        'content/docs/advanced/cache.mdx': '---\ntitle: Cache\n---\n',
        'app/page.tsx': 'export default 1',
      }),
    )
    const order = (k: string) => /order: (\d+)/.exec(text(r, k))?.[1]
    expect([order('Getting Started.md'), order('Data.md'), order('A Last One.md')]).toEqual(['1', '2', '3'])
    expect([...r.files.keys()].some((k) => k.startsWith('4 Advanced/'))).toBe(true)
  })

  it('brings in a Fumadocs site with meta.json order and folder pages', async () => {
    const r = await importFiles(
      files({
        'site/content/docs/index.mdx': '---\ntitle: Home\n---\n\n<Callout type="warn" title="Heads up">Careful.</Callout>\n',
        'site/content/docs/meta.json': JSON.stringify({ pages: ['index', 'guides', 'setup'] }),
        'site/content/docs/setup.mdx':
          '---\ntitle: Setup\n---\n\nRead [the guides](./guides).\n\n<Steps>\n<Step>\n### Install\nRun it.\n</Step>\n</Steps>\n\n<Tabs items={["npm", "pnpm"]}>\n<Tab value="npm">a</Tab>\n<Tab>b</Tab>\n</Tabs>\n',
        'site/content/docs/guides/meta.json': JSON.stringify({ title: 'The guides', pages: ['b', 'a'] }),
        'site/content/docs/guides/index.mdx': '---\ntitle: Guides\n---\nAll of them.\n',
        'site/content/docs/guides/a.mdx': '---\ntitle: A\n---\nSee [b](/docs/guides/b) or [setup](../setup).\n',
        'site/content/docs/guides/b.mdx': '---\ntitle: B\n---\n',
        'site/app/page.tsx': 'export default 1',
      }),
    )
    expect(r.source).toBe('docs')
    expect([...r.files.keys()].toSorted()).toEqual(['2 The guides/A.md', '2 The guides/B.md', '2 The guides/index.md', 'Home.md', 'Setup.md', 'index.md'])
    expect(text(r, 'Home.md')).toContain('> [!warning] Heads up\n> Careful.')
    const setup = text(r, 'Setup.md')
    expect(setup).toContain('order: 3')
    expect(setup).toContain('```steps\nstep: Install\nRun it.\n```')
    expect(setup).toContain('tab: npm\na\n\ntab: pnpm\nb')
    expect(text(r, '2 The guides/B.md')).toContain('order: 1')
    expect(text(r, '2 The guides/A.md')).toContain('order: 2')
    expect(text(r, '2 The guides/A.md')).toContain('See [[B|b]] or [[Setup|setup]].')
    // Two notes are called index, so a link to one uses its path
    expect(text(r, 'Setup.md')).toContain('Read [[2 The guides/index|the guides]].')
  })

  it('brings in shadcn-style Fumadocs pages: route groups, step titles, Radix tabs, accordions, cards and component source', async () => {
    const r = await importFiles(
      files({
        'apps/web/content/docs/meta.json': JSON.stringify({ root: true, pages: ['(root)', 'components'] }),
        'apps/web/content/docs/(root)/meta.json': JSON.stringify({ title: 'Get Started', pages: ['index', '[CLI](/docs/cli)', 'theming', '!hidden'] }),
        'apps/web/content/docs/(root)/index.mdx':
          '---\ntitle: Introduction\n---\n\nSee `<Button>` and [theming](/docs/theming).\n\n<Accordion type="single" collapsible>\n  <AccordionItem value="a">\n    <AccordionTrigger>Why copy code?</AccordionTrigger>\n    <AccordionContent>So you own it.</AccordionContent>\n  </AccordionItem>\n</Accordion>\n\n<div className="grid sm:grid-cols-3">\n  <LinkedCard href="/docs/theming"><svg><path d="M0"/></svg><p>Theming</p></LinkedCard>\n  <LinkedCard href="/docs/components/button"><p>Button</p></LinkedCard>\n</div>\n',
        'apps/web/content/docs/(root)/theming.mdx':
          '---\ntitle: Theming\n---\n\nRead [**the guide**](/docs/theming). See [**a** and **b**](/docs/theming).\n\n```tsx /bg-background/ app/page.tsx\n<div />\n```\n\n<Button asChild size="sm">\n  <Link href="/docs/theming" target="_blank">\n    Open theming\n  </Link>\n</Button>\n\n<LinkedCard href="#a">\n  <div className="font-medium">Use the CLI</div>\n  <div>Scaffold a project.</div>\n</LinkedCard>\n\n<Steps>\n\n### Build\n\nRun it.\n\n### Ship\n\nDone.\n\n</Steps>\n',
        'apps/web/content/docs/components/meta.json': JSON.stringify({ title: 'Components', pages: ['index', 'button'] }),
        'apps/web/content/docs/components/index.mdx':
          '---\ntitle: All components\n---\n\n<Callout icon={<InfoIcon />} title="Note">\nBody stays inside.\n</Callout>\n\n## New Components\n\n<ComponentsList variant="new" />\n\n## All Components\n\n<ComponentsList />\n',
        'apps/web/content/docs/components/button.mdx':
          '---\ntitle: Button\nbase: radix\n---\n\n<ComponentPreview name="button-demo" />\n\n<CodeTabs>\n<TabsList>\n  <TabsTrigger value="cli">Command</TabsTrigger>\n  <TabsTrigger value="manual">Manual</TabsTrigger>\n</TabsList>\n<TabsContent value="cli">\n\n```bash\nnpx shadcn add button\n```\n\n</TabsContent>\n<TabsContent value="manual">\n\n<Steps>\n\n<Step>Install the dependencies:</Step>\n\n```bash\nnpm i radix-ui\n```\n\n<Step>Copy the code.</Step>\n\n<ComponentSource name="button" title="components/ui/button.tsx" />\n\n</Steps>\n\n</TabsContent>\n</CodeTabs>\n',
        'apps/web/examples/radix/button-demo.tsx': 'export default () => <Button />\n',
        'apps/web/previews/radix-nova/button-demo/index.html': '<script src="index.js"></script>',
        'apps/web/previews/radix-nova/button-demo/index.js': 'go()',
        'apps/web/previews/base-nova/button-demo/index.html': 'the base one',
        'apps/web/examples/base/button-demo.tsx': 'wrong one\n',
        'apps/web/registry/radix/ui/button.tsx': 'export function Button() {}\n',
      }),
    )
    expect(r.source).toBe('docs')
    expect(r.site?.tabs).toBeUndefined()
    expect(r.site?.variants).toBeUndefined()
    expect([...r.files.keys()].toSorted()).toEqual([
      '1 Get Started/Introduction.md',
      '1 Get Started/Theming.md',
      '2 Components/Button.md',
      '2 Components/index.md',
      'index.md',
      'previews/radix-nova/button-demo/index.html',
      'previews/radix-nova/button-demo/index.js',
    ])
    // An {expression} holding a tag doesn't end the tag. A listing becomes a page tree drawn as cards, and a heading left empty goes
    const all = text(r, '2 Components/index.md')
    expect(all).toContain('> [!note] Note\n> Body stays inside.')
    expect(all).not.toContain('}>')
    expect(all).not.toContain('New Components')
    expect(all).toContain('## All Components\n\n```pages\nlook: cards\ndepth: 1\n```')
    expect(all).not.toContain('```cards')
    const home = text(r, '1 Get Started/Introduction.md')
    expect(home).toContain('See `<Button>` and [[Theming|theming]].')
    expect(home).toContain('> [!faq]- Why copy code?\n> So you own it.')
    expect(home).toContain('```cards\ncols: 3\nitems:\n  - title: Theming\n    link: "[[Theming]]"\n  - title: Button\n    link: "[[Button]]"\n```')
    expect(home).not.toContain('<div')
    const theming = text(r, '1 Get Started/Theming.md')
    expect(theming).toContain('```tsx app/page.tsx\n<div />\n```')
    expect(theming).toContain('Read **[[Theming|the guide]]**.')
    expect(theming).toContain('See [[Theming|**a** and **b**]].')
    expect(theming).toContain('  - title: Use the CLI\n    text: Scaffold a project.\n    link: "#a"')
    expect(theming).toContain('```steps\nstep: Build\nRun it.\n\nstep: Ship\nDone.\n```')
    expect(theming).toContain('```button\ntext: Open theming\nlink: "[[Theming]]"\nstyle: secondary\n```')
    const button = text(r, '2 Components/Button.md')
    // A built preview runs in a demo, with its code folded under it
    expect(button).toContain(
      '```demo\nsrc: "[[../previews/radix-nova/button-demo/index.html]]"\nheight: 320\ntitle: button-demo\n```\n\n```tsx collapse button-demo.tsx\nexport default () => <Button />\n```',
    )
    expect(text(r, 'previews/radix-nova/button-demo/index.js')).toBe('go()')
    expect(button).toContain('tab: Command\n```bash\nnpx shadcn add button\n```')
    expect(button).toContain('tab: Manual\n')
    expect(button).toContain('step: Install the dependencies\n```bash\nnpm i radix-ui\n```')
    expect(button).toContain('step: Copy the code\n```tsx collapse components/ui/button.tsx\nexport function Button() {}\n```')
    expect(r.warnings).toEqual([])
  })

  it('brings in Docusaurus admonitions and sidebar order', async () => {
    const r = await importFiles(
      files({
        'web/docusaurus.config.ts': 'export default {}',
        'web/docs/intro.md': '---\nsidebar_position: 1\n---\n# Intro\n\n:::tip My tip\nDo this.\n:::\n',
        'web/docs/tutorial/_category_.json': JSON.stringify({ label: 'Tutorial', position: 2 }),
        'web/docs/tutorial/first.md': '---\nsidebar_position: 2\nsidebar_label: First steps\n---\nText.\n',
        'web/blog/post.md': '# Post\n',
      }),
    )
    expect(r.source).toBe('docs')
    expect([...r.files.keys()].toSorted()).toEqual(['1 Tutorial/First steps.md', 'Intro.md', 'index.md'])
    expect(text(r, 'index.md')).toContain('layout: home\nactions:\n  - "[[Intro|Get started]]"')
    expect(text(r, 'Intro.md')).toBe('---\norder: 1\nslug: /docs/intro\n---\n# Intro\n\n> [!tip] My tip\n> Do this.\n')
    expect(text(r, '1 Tutorial/First steps.md')).toBe('---\norder: 2\nslug: /docs/tutorial/first\n---\n# First steps\n\nText.\n')
  })

  it('reads Starlight, Supabase and Mintlify components and shared text', async () => {
    const page = [
      '# Page',
      '',
      'import Shared from "/snippets/shared.mdx"',
      '',
      '<Aside type="caution" title="Careful">Mind the gap.</Aside>',
      '',
      '<Admonition type="note">A note.</Admonition>',
      '',
      '<CardGrid>\n<LinkCard title="Guides" href="https://example.com/g" description="Read them" />\n<Tile title="More" href="https://example.com/m" />\n</CardGrid>',
      '',
      '<LinkButton href="https://example.com/start">Start</LinkButton>',
      '',
      '<FileTree>\n- src/\n  - **index.ts**\n- package.json\n</FileTree>',
      '',
      '<Tree>\n<Tree.Folder name="app" defaultOpen>\n<Tree.File name="page.tsx" />\n</Tree.Folder>\n</Tree>',
      '',
      '<StepHikeCompact>\n\t<StepHikeCompact.Step step={1}>\n\t<StepHikeCompact.Details title="Install">\n\n\tRun it.\n\n\t</StepHikeCompact.Details>\n\t</StepHikeCompact.Step>\n</StepHikeCompact>',
      '',
      '<Tabs>\n<TabPanel id="js" label="JavaScript">\n\n```js\nx()\n````\n\n</TabPanel>\n<$Show if="sdk:dart">\n<TabPanel id="dart" label="Dart">\n\n```dart\ny()\n```\n\n</TabPanel>\n</$Show>\n</Tabs>',
      '',
      '<$Partial path="setup.mdx" />',
      '',
      '<Shared />',
      '',
      '<PagesOnly>Pages Router only.</PagesOnly><AppOnly>App Router.</AppOnly>',
    ].join('\n')
    const r = await importFiles(
      files({
        'd/docs.json': JSON.stringify({ name: 'D', navigation: { pages: ['page'] } }),
        'd/page.mdx': page,
        'd/_partials/setup.mdx': '---\ntitle: x\n---\nSet up first.\n',
        'd/snippets/shared.mdx': 'Shared words.\n',
      }),
    )
    const md = text(r, 'Page.md')
    expect(md).toContain('> [!warning] Careful\n> Mind the gap.')
    expect(md).toContain('> [!note]\n> A note.')
    expect(md).toContain('```cards\ncols: 2\nitems:\n  - title: Guides\n    text: Read them\n    link: "https://example.com/g"\n  - title: More\n    link: "https://example.com/m"\n```')
    expect(md).toContain('```button\ntext: Start\nlink: "https://example.com/start"\nstyle: primary\n```')
    expect(md).toContain('```files\n- src/\n  - **index.ts**\n- package.json\n```')
    expect(md).toContain('```files\n- app/\n  - page.tsx\n```')
    expect(md).toContain('```steps\nstep: Install\nRun it.\n```')
    expect(md).toMatch(/tab: JavaScript\n```js\nx\(\)\n````\n\ntab: Dart\n```dart\ny\(\)\n```/)
    expect(md).toContain('Set up first.')
    expect(md).toContain('Shared words.')
    expect(md).toContain('App Router.')
    expect(md).not.toContain('Pages Router only.')
    expect(md).not.toMatch(/Show|Partial|TabPanel/)
    expect(r.warnings.join(' ')).not.toContain('no Hatch match')
  })

  it('reads a VitePress sidebar from its JavaScript settings', async () => {
    const config = `import { defineConfig } from 'vitepress'
// the sidebar, by section
const sidebar = {
  '/guide/': [
    { text: 'Getting Started', items: [{ text: 'Intro', link: '/guide/introduction' }, { text: 'Quick', link: '/guide/quick-start.html' }] },
    { text: 'Deep', collapsed: true, items: [{ text: 'X', link: \`/guide/x\` }, { text: 'Computed', link: compute() }] },
  ],
  '/api/': [{ text: 'API', items: [{ text: 'App', link: '/api/application' }] }],
}
export default defineConfig({ title: 'Vue.js', srcDir: 'src', themeConfig: { sidebar } })
`
    const r = await importFiles(
      files({
        'docs/.vitepress/config.ts': config,
        'docs/src/index.md': '---\nlayout: home\n---\n# Vue\n',
        'docs/src/guide/introduction.md': '# Introduction\n',
        'docs/src/guide/quick-start.md': '# Quick Start\n',
        'docs/src/guide/x.md':
          '# X\n\n<script setup>\nimport A from "./A.vue"\nconst n = 1\n</script>\n\n<style scoped>\n.a { color: red }\n</style>\n\nText.\n\n```vue\n<script setup>\nkept\n</script>\n```\n',
        'docs/src/api/application.md': '# Application API\n',
        'docs/src/about/team.md': '# Team\n',
      }),
    )
    expect(r.source).toBe('docs')
    expect([...r.files.keys()].filter((k) => k.endsWith('.md')).toSorted()).toEqual([
      '1 Guide/1 Getting Started/Introduction.md',
      '1 Guide/1 Getting Started/Quick Start.md',
      '1 Guide/2 Deep/X.md',
      '2 API/1 API/Application API.md',
      'Not in the navigation/Team.md',
      'Vue.md',
      'index.md',
    ])
    expect(r.site).toMatchObject({ title: 'Vue.js', tabs: true })
    const x = text(r, '1 Guide/2 Deep/X.md')
    expect(x).not.toContain('color: red')
    expect(x).not.toContain('const n')
    expect(x).toContain('Text.')
    expect(x).toContain('<script setup>\nkept')
  })

  it('reads a Starlight sidebar, lists its folders by sidebar order, and leaves translations out', async () => {
    const config = `import starlight from '@astrojs/starlight'
export default defineConfig({ integrations: [starlight({ title: 'Stars', sidebar: [
  { label: 'Start Here', items: ['getting-started', { label: 'Setup', slug: 'manual-setup' }, { label: 'Home', link: 'https://example.com' }] },
  { label: 'Guides', autogenerate: { directory: 'guides' } },
] })] })`
    const r = await importFiles(
      files({
        'docs/astro.config.mjs': config,
        'docs/src/content/docs/index.mdx': '---\ntitle: Stars\n---\nHi.\n',
        'docs/src/content/docs/getting-started.mdx': '---\ntitle: Getting Started\n---\nGo.\n',
        'docs/src/content/docs/manual-setup.mdx': '---\ntitle: Manual Setup\n---\nSet.\n',
        'docs/src/content/docs/guides/b.mdx': '---\ntitle: Bravo\nsidebar:\n  order: 1\n---\nB.\n',
        'docs/src/content/docs/guides/a.mdx': '---\ntitle: Alpha\nsidebar:\n  order: 2\n---\nA.\n',
        'docs/src/content/docs/guides/more/c.mdx': '---\ntitle: Charlie\n---\nC.\n',
        'docs/src/content/docs/fr/getting-started.mdx': '---\ntitle: Commencer\n---\nAllez.\n',
        'docs/src/content/docs/fr/manual-setup.mdx': '---\ntitle: Installation\n---\nOui.\n',
      }),
    )
    const keys = [...r.files.keys()].filter((k) => k.endsWith('.md'))
    expect(keys.toSorted()).toEqual(['1 Start Here/Getting Started.md', '1 Start Here/Manual Setup.md', '2 Guides/3 More/Charlie.md', '2 Guides/Alpha.md', '2 Guides/Bravo.md', 'Stars.md', 'index.md'])
    expect(text(r, '2 Guides/Bravo.md')).toContain('order: 1')
    expect(text(r, '2 Guides/Alpha.md')).toContain('order: 2')
    expect(r.warnings).toContain('2 pages for other languages or versions were left out.')
    expect(r.site?.title).toBe('Stars')
  })

  it('reads Docusaurus sidebars.js, page ids, numbered folders, meta.ts and translated file names', async () => {
    const sidebars = `/** the sidebars */
const sidebars = {
  docs: ['intro', { type: 'category', label: 'Guides', link: { type: 'doc', id: 'guides/overview' }, items: ['guides/start', { type: 'autogenerated', dirName: 'guides/more' }] }],
}
export default sidebars`
    const r = await importFiles(
      files({
        'web/docusaurus.config.ts': "export default { title: 'Dino', url: 'https://dino.dev' }",
        'web/sidebars.ts': sidebars,
        'web/docs/intro.md': '# Intro\n\n## Install {#install}\n\n```js\n// highlight-next-line\nrun()\n```\n',
        'web/docs/guides/overview.md': '# Overview\n',
        'web/docs/guides/first.md': '---\nid: start\n---\n# Start here\n',
        'web/docs/guides/more/b.md': '---\nsidebar_position: 1\n---\n# Bee\n',
        'web/docs/guides/more/a.md': '---\nsidebar_position: 2\n---\n# Ay\n',
        'web/docs/guides/more/a.ja.md': '# エー\n',
        'web/docs/orphan.md': '# Orphan\n',
      }),
    )
    const keys = [...r.files.keys()].filter((k) => k.endsWith('.md')).toSorted()
    expect(keys).toEqual(['2 Guides/Ay.md', '2 Guides/Bee.md', '2 Guides/Overview.md', '2 Guides/Start here.md', 'Intro.md', 'Not in the navigation/Orphan.md', 'index.md'])
    expect(text(r, '2 Guides/Bee.md')).toContain('order: 3')
    expect(r.site?.title).toBe('Dino')
    expect(text(r, 'Intro.md')).toContain('## Install\n')
    expect(text(r, 'Intro.md')).toContain('```js\nrun()\n```')
    expect(text(r, 'Not in the navigation/Orphan.md')).toContain('unlisted: true')
    expect(r.warnings).toContain('1 page for another language or version was left out.')

    const numbered = await importFiles(
      files({
        'docs/01-app/01-getting-started/02-project.mdx': '---\ntitle: Project\n---\nP.\n',
        'docs/01-app/01-getting-started/01-install.mdx': '---\ntitle: Install\n---\nI.\n',
        'docs/02-pages/index.mdx': '---\ntitle: Pages\n---\nX.\n',
      }),
    )
    expect([...numbered.files.keys()].toSorted()).toContain('1 App/1 Getting started/Install.md')
    expect(text(numbered, '1 App/1 Getting started/Install.md')).toContain('order: 1')

    // Fumadocs meta.ts orders and names a folder like meta.json
    const fuma = await importFiles(
      files({
        'content/docs/ui/meta.ts': "import { X } from 'x'\nexport default { title: 'Fuma UI', icon: X, pages: ['b', 'a'] }",
        'content/docs/ui/a.mdx': '---\ntitle: A\n---\nA.\n',
        'content/docs/ui/b.mdx': '---\ntitle: B\n---\nB.\n',
      }),
    )
    expect(text(fuma, '1 Fuma UI/B.md')).toContain('order: 1')
    expect(text(fuma, '1 Fuma UI/A.md')).toContain('order: 2')
  })

  it('finds the docs beside a blog, names folders with their acronyms, and takes the title from the home page', async () => {
    const r = await importFiles(
      files({
        'site/README.md': '# Repo\n',
        'site/src/content/blog/post.mdx': '# A post\n',
        'site/src/content/pages/index.mdx': '---\ntitle: Ark Docs\n---\nHi.\n',
        'site/src/content/pages/api-reference/hooks.mdx': '---\ntitle: Hooks\n---\n## Cache [#cache]\n\n```js\n```sh [npm]\nnot a close\n```\n\n## After {#after-it}\n\nText.\n',
        'site/src/content/pages/api-reference/other.mdx': '---\ntitle: Other\n---\nO.\n',
      }),
    )
    const keys = [...r.files.keys()].toSorted()
    expect(keys).toContain('1 API reference/Hooks.md')
    expect(keys.some((k) => k.includes('post') || k.includes('Src'))).toBe(false)
    expect(r.site?.title).toBe('Ark Docs')
    // A home page called Introduction doesn't name the site: the README does
    const named = await importFiles(
      files({
        'x/README.md': '<p><img src="logo.svg" alt="Ark UI"></p>\n\n# React\n',
        'x/docs/docusaurus.config.js': '',
        'x/docs/docs/intro.mdx': '---\ntitle: Introduction\n---\nHi.\n',
        'x/docs/docs/a.mdx': '# A\n',
      }),
    )
    expect(named.site?.title).toBe('Ark UI')
    const md = text(r, '1 API reference/Hooks.md')
    expect(md).toContain('## Cache\n')
    expect(md).toContain('## After\n')
  })

  it("makes a page beside a folder of the same name that folder's own page, named by its title", async () => {
    const r = await importFiles(
      files({
        'content/guides/index.mdx': '---\ntitle: Guides\n---\nHi.\n',
        'content/guides/cron.mdx': '---\ntitle: Supabase Cron\n---\nAbout cron.\n',
        'content/guides/cron/install.mdx': '---\ntitle: Install\n---\nI.\n',
        'content/guides/auth.mdx': '---\ntitle: Auth\n---\nA.\n',
        'content/guides/auth/index.mdx': '---\ntitle: Auth home\n---\nB.\n',
        'content/guides/auth/users.mdx': '---\ntitle: Users\n---\nU.\n',
      }),
    )
    const keys = [...r.files.keys()].toSorted()
    const cron = keys.find((k) => k.endsWith('Supabase Cron/index.md'))
    expect(cron).toBeTruthy()
    expect(text(r, cron!)).toContain('About cron.')
    expect(keys.some((k) => k.endsWith('Supabase Cron/Install.md'))).toBe(true)
    expect(keys.some((k) => k.endsWith('Supabase Cron.md'))).toBe(false)
    // A folder with its own index keeps it, and the page beside it stays a page
    expect(
      text(
        r,
        keys.find((k) => k.endsWith('Auth home/index.md') || k.endsWith('Auth/index.md'))!,
      ),
    ).toContain('B.')
  })

  it('lists what a section holds on its index page when it links none of it, folders and pages in their order', async () => {
    const r = await importFiles(
      files({
        'docs/index.mdx': '---\ntitle: Docs\n---\nHome.\n',
        'docs/02-api/index.mdx': '---\ntitle: API Reference\ndescription: All of it.\n---\n',
        'docs/02-api/01-components/index.mdx': '---\ntitle: Components\n---\nC. See [Image](./image).\n',
        'docs/02-api/01-components/image.mdx': '---\ntitle: Image\n---\nI.\n',
        'docs/02-api/02-functions/fetch.mdx': '---\ntitle: fetch\n---\nF.\n',
        'docs/02-api/03-edge.mdx': '---\ntitle: Edge Runtime\n---\nE.\n',
        'docs/02-api/written.mdx': '---\ntitle: Written\n---\nHas text.\n',
      }),
    )
    const key = [...r.files.keys()].find((k) => k.endsWith('API Reference/index.md'))!
    const md = text(r, key)
    expect([...md.matchAll(/title: (.+)/g)].map((m) => m[1])).toEqual(['Components', 'Functions', 'Edge Runtime', 'Written'])
    expect(md).toContain('```cards\n')
    expect(md).not.toContain('Image')
    // A page that links its own pages gets no cards
    expect(
      text(
        r,
        [...r.files.keys()].find((k) => k.endsWith('Components/index.md'))!,
      ),
    ).not.toContain('```cards')
  })

  it('reads a hand-made hero: wrappers out of their indent, the people’s version, link cards, one install command', async () => {
    const page = [
      '---',
      'title: Intro',
      '---',
      '<div className="relative">',
      '  <Visibility for="humans">',
      '    <img src="/bg.svg" alt="Decorative background image." />',
      '    <img src="/pages.png" alt="Decorative graphic of pages." />',
      '    For people.',
      '  </Visibility>',
      '  <Visibility for="agents">',
      '    Plain words.',
      '  </Visibility>',
      '  <div className="px-4">',
      '    <h1 className="text-4xl">',
      '      Documentation',
      '    </h1>',
      '    <div className="grid sm:grid-cols-2">',
      '      <HeroCard filename="rocket" title="Quickstart" description="Start here" href="/quickstart" />',
      '      <HeroCard title="Guide" href="/guide" />',
      '    </div>',
      '  </div>',
      '</div>',
      '',
      '<Tabs>',
      '<TabPanel id="npm" label="npm">',
      '',
      '```bash',
      'npm install x',
      '```',
      '',
      '</TabPanel>',
      '<TabPanel id="yarn" label="yarn">',
      '',
      '```bash',
      'yarn add x',
      '```',
      '',
      '</TabPanel>',
      '</Tabs>',
      '',
    ].join('\n')
    const r = await importFiles(
      files({
        'd/docs.json': JSON.stringify({ name: 'X', description: 'Docs for X', navigation: { pages: ['intro', 'quickstart', 'guide'] } }),
        'd/intro.mdx': page,
        'd/quickstart.mdx': '# Quickstart\n\nSave steps by <a href={`/new?q=$' + '{x}`}>prefilling it</a> first.\n\n<docs.WithControl />\n',
        'd/guide.mdx': '# Guide\n',
      }),
    )
    expect(text(r, 'Quickstart.md')).toContain('Save steps by prefilling it first.')
    expect(text(r, 'Quickstart.md')).not.toContain('WithControl')
    expect(text(r, 'index.md')).toContain('description: Docs for X')
    const md = text(r, 'Intro.md')
    expect(md).not.toContain('Decorative')
    expect(md).not.toContain('bg.svg')
    expect(md).toMatch(/!\[\]\([^)]*pages\.png\)/) // a graphic that illustrates the page stays, with no words to read out
    expect(md).toContain('\nFor people.\n')
    expect(md).not.toContain('Plain words')
    expect(md).toContain('\nDocumentation\n')
    expect(md).not.toMatch(/^ +(For|Documentation)/m)
    expect(md).toContain('```cards\ncols: 2\nitems:\n  - title: Quickstart\n    text: Start here\n    link: "[[Quickstart]]"\n  - title: Guide\n')
    expect(md).toContain('```bash\nnpm install x\n```')
    expect(md).not.toContain('yarn add')
    expect(md).not.toContain('tab: npm')
  })

  it('keeps each page’s original address as its slug when the note’s place would change it', () => {
    expect(sourceSlug('01-app/02-guides/03-caching', 'App Router/Guides/Caching data.md')).toBe('/app/guides/caching')
    expect(sourceSlug('guides/caching', '1 Guides/Caching.md')).toBeUndefined()
    expect(sourceSlug('guides', 'Guides/index.md')).toBeUndefined()
    expect(sourceSlug('docs/intro', 'Intro.md', false, '/start')).toBe('/start')
    expect(sourceSlug('guides/intro', 'Intro.md', false, 'guides/custom')).toBe('/guides/custom')
    expect(sourceSlug('docs/intro', 'Intro.md', false, './begin')).toBe('/docs/begin')
    expect(sourceSlug('guides', 'Guides/index.md', true, './overview')).toBe('/guides/overview')
    expect(sourceSlug('changelog/2024-01', 'Changelog/2024-01.md')).toBeUndefined()
    expect(sourceSlug('[framework]/setup', 'React/Setup.md')).toBeUndefined()
    expect(sourceSlug('', 'index.md')).toBeUndefined()
  })

  it('either/or content becomes tabs, and a sentence keeps the first style’s words', () => {
    const src =
      'Call <span class="options-api">`this.$emit()`</span><span class="composition-api">`emit()`</span> now.\n\n<div class="options-api">\n\n```js\n// <div ref="el">\nexport default {}\n```\n\n</div>\n<div class="composition-api">\n\nUse `setup`.\n\n</div>\n\n<div class="options-api">\n\nOnly options.\n\n</div>\n'
    expect(eitherOr(src)).toBe(
      'Call `emit()` now.\n\n````tabs\ntab: Composition API\nUse `setup`.\n\ntab: Options API\n```js\n// <div ref="el">\nexport default {}\n```\n````\n\n````tabs\ntab: Composition API\nThis part is only for the Options API.\n\ntab: Options API\nOnly options.\n````\n',
    )
  })

  it('drops Vue’s one-style marks from headings, outside code', () => {
    expect(eitherOr('<div class="composition-api">\n\n[Try it in the Playground](https://p/a)\n\n</div>\n<div class="options-api">\n\n[Try it in the Playground](https://p/b)\n\n</div>\n')).toBe(
      'Try it in the Playground: [Composition API](https://p/a), [Options API](https://p/b)\n',
    )
    expect(eitherOr('## State \\*\\*\n\n### `ref()` \\*\n\n```md\n## keep \\*\n```\n')).toBe('## State\n\n### `ref()`\n\n```md\n## keep \\*\n```\n')
  })

  it('pictures inside a paragraph of HTML stay HTML, so they show', () => {
    expect(htmlBlockPictures('<a href="https://x.y">\n  ![](../assets/x.svg)\n  ![[Logo.png|The "logo"]]\n</a>\n\n![Out](y.png)')).toBe(
      '<a href="https://x.y">\n  <img src="../assets/x.svg" alt="">\n  <img src="Logo.png" alt="The &quot;logo&quot;">\n</a>\n\n![Out](y.png)',
    )
  })

  it('a preview of the page’s own component doesn’t show the component’s code, and a file that only passes another on isn’t a source', async () => {
    const r = await importFiles(
      files({
        'src/content/pages/components/accordion.mdx': '---\ntitle: Accordion\n---\n<ComponentPreview id="Accordion" />\n\n<ComponentPreview name="tabs-demo" />\n',
        'src/content/pages/components/tabs.mdx': '---\ntitle: Tabs\n---\nT.\n',
        'src/components/ui/accordion.tsx': 'export const Root = 1\n',
        'src/components/examples/tabs-demo.tsx': "export * from './real-tabs'\n",
      }),
    )
    const md = text(
      r,
      [...r.files.keys()].find((k) => k.endsWith('Accordion.md'))!,
    )
    expect(md).not.toContain('Root = 1')
    expect(md).not.toContain('export *')
  })

  it('shows an example’s code from the folder of the component it names', async () => {
    const r = await importFiles(
      files({
        'website/src/content/pages/overview/getting-started.mdx': '---\ntitle: Getting started\n---\n<ExampleCode component="slider" id="basic" />\n',
        'website/src/content/pages/overview/about.mdx': '---\ntitle: About\n---\nA.\n',
        'packages/react/src/components/slider/examples/basic.tsx': 'export const Slider = 1\n',
        'packages/react/src/components/avatar/examples/basic.tsx': 'export const Avatar = 1\n',
      }),
    )
    const md = text(
      r,
      [...r.files.keys()].find((k) => k.endsWith('Getting started.md'))!,
    )
    expect(md).toContain('Slider = 1')
    expect(md).not.toContain('Avatar')
  })

  it('reads a home page’s hero, and picks where reading starts', () => {
    const h = heroOf(
      '---\ntitle: Star\ntemplate: splash\nhero:\n  title: Shine\n  tagline: Docs that shine.\n  image:\n    file: ~/assets/hero-star.webp\n  actions:\n    - text: Get started\n      icon: right-arrow\n      link: /getting-started/\n    - text: GitHub\n      link: https://github.com/x\n---\n\nimport { Card } from "x"\n\n<Card title="A" />\n',
    )
    expect(h).toEqual({
      splash: true,
      title: 'Shine',
      tagline: 'Docs that shine.',
      actions: [
        { text: 'Get started', link: '/getting-started/' },
        { text: 'GitHub', link: 'https://github.com/x' },
      ],
      image: '~/assets/hero-star.webp',
    })
    expect(heroOf('---\nlayout: home\nhero:\n  name: Vite\n  image: { src: /logo.svg, alt: Vite }\n---\n').image).toBe('/logo.svg')
    const out = new Map<string, Uint8Array>()
    expect(bringAsset('~/assets/hero-star.webp', [{ path: 'docs/src/assets/hero-star.webp', data: new Uint8Array([1]) }], out)).toBe('assets/hero-star.webp')
    expect(out.has('assets/hero-star.webp')).toBe(true)
    expect(bringAsset('/gone.png', [], out)).toBe('')
    expect(landingNote(h, undefined, () => 'Start', null, '', 'assets/hero-star.webp')).toContain('cover: assets/hero-star.webp\nactions:')
    expect(heroOf('---\ntitle: Vue\n---\n\n<script setup>\nimport Home from "./Home.vue"\n</script>\n\n<Home />\n').splash).toBe(true)
    expect(heroOf('---\ntitle: Intro\n---\n\nWelcome.\n').splash).toBe(false)
    const pages = [
      { to: 'License.md', title: 'License', order: 1 },
      { to: '1 Overview/Getting Started.md', title: 'Getting Started', order: 2 },
      { to: '1 Overview/About.md', title: 'About', order: 1 },
    ]
    expect(startPage(pages)?.title).toBe('Getting Started')
    expect(startPage(pages.filter((p) => p.title !== 'Getting Started'))?.title).toBe('License')
  })

  it('reads a brand color written as hex, rgb() or hsl()', () => {
    expect(cssHex('#25C2A0')).toBe('#25c2a0')
    expect(cssHex('#0af')).toBe('#00aaff')
    expect(cssHex('rgb(37, 194, 160)')).toBe('#25c2a0')
    expect(cssHex('hsl(167 68% 45%)')).toBe('#25c19f')
    expect(cssHex('hsl(0, 100%, 50%)')).toBe('#ff0000')
    expect(cssHex('var(--x)')).toBeNull()
  })

  it('names a site from its home page, its page title template, or its README', () => {
    expect(siteName('Next.js Docs', null)).toBe('Next.js Docs')
    expect(siteName('Introduction', null, ["export const metadata = { title: { template: '%s | Ark UI' } }"])).toBe('Ark UI')
    expect(siteName('Introduction', '# shadcn/ui\n', ['title: { template: `%s - $' + '{siteConfig.name}` }'])).toBe('shadcn/ui')
    expect(siteName('Introduction', '# SWR\n')).toBe('SWR')
    expect(siteName('Introduction', '![banner](./banner.png)\n\nLearn More: [Documentation](https://fumadocs.dev).\n')).toBe('Fumadocs')
    expect(siteName('Introduction', 'Nothing here.')).toBe('')
  })

  it('reads Fumadocs file trees and folder listings', async () => {
    const r = await importFiles(
      files({
        'content/docs/meta.json': JSON.stringify({ pages: ['index', 'setup', 'guides'] }),
        'content/docs/index.mdx': '---\ntitle: Home\n---\nHi.\n',
        'content/docs/setup.mdx': '---\ntitle: Setup\n---\n<Files>\n  <Folder name="app" defaultOpen>\n    <File name="page.tsx" />\n  </Folder>\n  <File name="package.json" />\n</Files>\n',
        'content/docs/guides/index.mdx': '---\ntitle: Guides\n---\n<DocsCategory />\n',
        'content/docs/guides/one.mdx': '---\ntitle: One\n---\nA.\n',
      }),
    )
    expect(
      text(
        r,
        [...r.files.keys()].find((k) => k.endsWith('Setup.md'))!,
      ),
    ).toContain('```files\n- app/\n  - page.tsx\n- package.json\n```')
    expect(
      text(
        r,
        [...r.files.keys()].find((k) => k.endsWith('Guides/index.md'))!,
      ),
    ).toContain('```pages\nlook: cards\ndepth: 1\n```')
    expect(r.warnings.join(' ')).not.toMatch(/File|Folder|DocsCategory/)
  })

  it('reads Fumadocs include tags: code from the file, tabs for side by side ones, and leaves examples in code alone', async () => {
    const page =
      '---\ntitle: Search\n---\n<include>./example.tsx</include>\n\n<include cwd meta=\'tab="Next.js" title="route.ts"\'>\n  ../../examples/next/route.ts\n</include>\n\n<include cwd meta=\'tab="Waku" title="api.ts"\'>\n  ../../examples/waku/api.ts\n</include>\n\n<include>./shared.mdx</include>\n\n```mdx\n<include>./another.mdx</include>\n```\n'
    const r = await importFiles(
      files({
        'apps/docs/content/docs/meta.json': JSON.stringify({ pages: ['index', 'search'] }),
        'apps/docs/content/docs/index.mdx': '---\ntitle: Home\n---\nHi.\n',
        'apps/docs/content/docs/search.mdx': page,
        'apps/docs/content/docs/example.tsx': 'export const a = 1\n',
        'apps/docs/content/docs/shared.mdx': 'Shared words.\n',
        'examples/next/route.ts': 'export const next = 1\n',
        'examples/waku/api.ts': 'export const waku = 1\n',
      }),
    )
    const md = text(
      r,
      [...r.files.keys()].find((k) => k.endsWith('Search.md'))!,
    )
    expect(md).toContain('```tsx example.tsx\nexport const a = 1\n```')
    expect(md).toContain('tab: Next.js\n```ts\nexport const next = 1\n```\ntab: Waku\n```ts\nexport const waku = 1\n```')
    expect(md).toContain('Shared words.')
    expect(md).toContain('```mdx\n<include>./another.mdx</include>\n```')
  })

  it('brings a Starlight logo named in its config, and the brand color its CSS sets', async () => {
    const r = await importFiles(
      files({
        'astro.config.mjs':
          "import starlight from '@astrojs/starlight'\nexport default { integrations: [starlight({ title: 'Kit', logo: { light: '/src/assets/logo-light.svg', dark: '/src/assets/logo-dark.svg' } })] }\n",
        'src/assets/logo-light.svg': '<svg/>',
        'src/styles/custom.css': ':root { --sl-color-accent: #7C3AED; }\n',
        'src/assets/logo-dark.svg': '<svg/>',
        'src/content/docs/index.mdx': '---\ntitle: Home\n---\nHi.\n',
        'src/content/docs/guide.mdx': '---\ntitle: Guide\n---\nG.\n',
      }),
    )
    expect(r.site).toMatchObject({ title: 'Kit', logo: 'assets/logo-light.svg', logoDark: 'assets/logo-dark.svg', accent: '#7c3aed' })
    expect(r.files.has('assets/logo-dark.svg')).toBe(true)
  })

  it('pages under src/content/pages are served from the top, not under /pages', async () => {
    const r = await importFiles(
      files({
        'src/content/pages/overview/about.mdx': '---\ntitle: About\n---\nHi.\n',
        'src/content/pages/components/accordion.mdx': '---\ntitle: Accordion\n---\nOpen and close.\n',
      }),
    )
    const all = [...r.files.keys()]
      .filter((k) => k.endsWith('.md'))
      .map((k) => text(r, k))
      .join('\n')
    expect(all).not.toContain('slug: /pages')
  })

  it('fills a Next.js shared page from its source, with what is only for its router, and hides empty pages', async () => {
    const app = '---\ntitle: Link\n---\nShared.\n\n<AppOnly>\n\nApp words.\n\n</AppOnly>\n\n<PagesOnly>\n\nPages words.\n\n</PagesOnly>\n'
    const r = await importFiles(
      files({
        'docs/01-app/link.mdx': app,
        'docs/02-pages/link.mdx': '---\ntitle: Link (Pages)\nsource: app/link\n---\n\n{/* DO NOT EDIT */}\n',
        'docs/02-pages/empty.mdx': '---\ntitle: Empty\n---\n',
        'docs/02-pages/full.mdx': '---\ntitle: Full page title\nnav_title: Full\n---\nYes.\n',
      }),
    )
    const pages = text(
      r,
      [...r.files.keys()].find((k) => k.endsWith('Link (Pages).md'))!,
    )
    expect(pages).toContain('Pages words.')
    expect(pages).not.toContain('App words.')
    const own = text(
      r,
      [...r.files.keys()].find((k) => k.endsWith('/Link.md'))!,
    )
    expect(own).toContain('App words.')
    expect(own).not.toContain('Pages words.')
    expect(
      text(
        r,
        [...r.files.keys()].find((k) => k.endsWith('Empty.md'))!,
      ),
    ).toContain('unlisted: true')
    expect(
      text(
        r,
        [...r.files.keys()].find((k) => k.endsWith('Full page title.md'))!,
      ),
    ).toContain('sidebar_title: Full\n')
    expect(r.warnings.join(' ')).toContain('One page has nothing under the title, so it stays out of the sidebar: Empty.')
  })

  it('fills Supabase partial variables and code samples from the example files', async () => {
    const r = await importFiles(
      files({
        'apps/docs/content/_partials/setup.mdx': 'Click on {{ .provider }}.\n\nThen save.\n',
        'apps/docs/content/guides/auth/apple.mdx':
          '---\ntitle: Apple\n---\n<$Partial path="setup.mdx" variables={{ "provider": "Apple" }} />\n\n<$CodeTabs>\n<$CodeSample\n  path="/auth/client.ts"\n  meta="name=lib/client.ts"\n  language="typescript"\n/>\n</$CodeTabs>\n\n<$CodeSample path="/gone.ts" />\n\n<div className="mt-12">\n  <$CodeTabs>\n    <$CodeSample\n      path="/a.ts"\n      language="typescript"\n    />\n    <$CodeSample\n      path="/b.ts"\n      language="typescript"\n    />\n  </$CodeTabs>\n</div>\n\n<StepHikeCompact>\n  <StepHikeCompact.Step step={1}>\n    <StepHikeCompact.Details title="Env">\n\n    Set it.\n\n    </StepHikeCompact.Details>\n    <StepHikeCompact.Code>\n\n      ```sh\n      npm run dev\n      ```\n\n      <$Partial path="setup.mdx" variables={{ "provider": "Google" }} />\n\n    </StepHikeCompact.Code>\n  </StepHikeCompact.Step>\n</StepHikeCompact>\n',
        'apps/docs/content/guides/auth/other.mdx': '---\ntitle: Other\n---\nO.\n',
        'examples/auth/client.ts': 'export const client = 1\n',
      }),
    )
    const md = text(
      r,
      [...r.files.keys()].find((k) => k.endsWith('Apple.md'))!,
    )
    expect(md).toContain('Click on Apple.')
    expect(md).toContain('```typescript lib/client.ts\nexport const client = 1\n```')
    expect(md).toContain('Not imported: `/gone.ts`')
    expect(md).not.toContain('$Code')
    // Indented samples don't turn into code blocks of their own text
    expect(md).not.toMatch(/^ +> \[!note\]/m)
    // A partial inside an indented block keeps the block's indent, so its code fence closes
    expect(md).toContain('```sh\nnpm run dev\n```\n\nClick on Google.\n\nThen save.')
  })

  it('splits steps written as headings on the top level only, keeping a #### option and a # comment in code inside its step', () => {
    const md = mdxToMarkdown('<Steps>\n\n### Configure aliases\n\nPick one.\n\n#### Option A: `tsconfig.json`\n\n```bash\n# not a step\n```\n\n#### Option B\n\nB.\n\n### Done\n\nOk.\n\n</Steps>\n', {
      link: (href) => ({ href }),
      unknown: () => undefined,
    })
    expect(md.match(/^step: /gm)).toHaveLength(2)
    expect(md).toContain('step: Configure aliases\nPick one.\n\n#### Option A: `tsconfig.json`\n\n```bash\n# not a step\n```\n\n#### Option B')
  })

  it('drops a quoted text marker from a code block’s line, so it never reads as the title', () => {
    const md = mdxToMarkdown('```mdx \'icon="star"\' title="a.mdx"\nx\n```\n\n```js "y"\ny\n```\n', { link: (href) => ({ href }), unknown: () => undefined })
    expect(md).toContain('```mdx a.mdx\nx')
    expect(md).toContain('```js\ny')
    expect(mdxToMarkdown('```js \'title="Watch out!"\'\nz\n```\n', { link: (href) => ({ href }), unknown: () => undefined })).toContain('```js\nz')
  })

  it('shows Starlight’s MDX and Markdoc versions as tabs, then what they make, and a testimonial as a quote with who said it', () => {
    const md = mdxToMarkdown(
      '<Preview>\n\n```mdx\n<Card title="A">B</Card>\n```\n\n<Fragment slot="markdoc">\n\n```markdoc\n{% card title="A" %}\n```\n\n</Fragment>\n\n<Card slot="preview" title="A">\n\tB\n</Card>\n\n</Preview>\n\n<TestimonialGrid title="What people say">\n<Testimonial name="Rae" handle="rae" cite="https://x.y/1">\nGreat docs.\n</Testimonial>\n</TestimonialGrid>\n',
      { link: (href) => ({ href }), unknown: () => undefined },
    )
    expect(md).toContain('````tabs\ntab: MDX\n```mdx\n<Card title="A">B</Card>\n```\n\ntab: Markdoc\n```markdoc\n{% card title="A" %}\n```\n````\n\n```cards')
    expect(md).toContain('## What people say\n\n> Great docs.\n>\n> Rae, [@rae](https://x.y/1)')
  })

  it('fences Starlight’s example tabs longer than an example that holds its own fences', () => {
    const md = mdxToMarkdown('<Preview>\n\n````mdx\n<Aside>\n\n```js\nx\n```\n\n</Aside>\n````\n\n<Fragment slot="markdoc">\n\n```markdoc\n{% aside %}\n```\n\n</Fragment>\n\n</Preview>\n', {
      link: (href) => ({ href }),
      unknown: () => undefined,
    })
    expect(md).toContain('`````tabs\ntab: MDX\n````mdx\n<Aside>\n\n```js\nx\n```\n\n</Aside>\n````\n\ntab: Markdoc\n```markdoc\n{% aside %}\n```\n`````')
  })

  it('makes two TypeScript/JavaScript pairs in a row two switchers, not one with four tabs', () => {
    const md = mdxToMarkdown(
      '```tsx filename="a.tsx" switcher\na\n```\n\n```jsx filename="a.js" switcher\nb\n```\n\n```tsx filename="p.tsx" switcher\nc\n```\n\n```jsx filename="p.js" switcher\nd\n```\n',
      { link: (href) => ({ href }), unknown: () => undefined },
    )
    expect(md.match(/^````tabs$/gm)).toHaveLength(2)
    expect(md).toContain('tab: JavaScript\n```jsx a.js\nb\n```\n````')
    const mixed = mdxToMarkdown(
      '```ts filename="a.ts" switcher\na\n```\n\n```js filename="a.js" switcher\nb\n```\n\n```tsx filename="p.tsx" switcher\nc\n```\n\n```jsx filename="p.jsx" switcher\nd\n```\n',
      { link: (href) => ({ href }), unknown: () => undefined },
    )
    expect(mixed.match(/^````tabs$/gm)).toHaveLength(2)
  })

  it('puts Fumadocs code blocks marked tab="…" in tabs, blocks named alike in the same tab', () => {
    const md = mdxToMarkdown('```tsx tab="Before" title="a.tsx"\na\n```\n\n```tsx tab="Before" title="b.tsx"\nb\n```\n\n```tsx tab="After"\nc\n```\n', {
      link: (href) => ({ href }),
      unknown: () => undefined,
    })
    expect(md).toContain('````tabs\ntab: Before\n```tsx a.tsx\na\n```\n\n```tsx b.tsx\nb\n```\n\ntab: After\n```tsx\nc\n```\n````')
  })

  it('drops Vue’s live demos that need bindings to run, and keeps a demo that is plain HTML', () => {
    const md = mdxToMarkdown(
      'A.\n\n<div class="demo">\n  <div>Picked: {{ picked }}</div>\n  <input type="radio" v-model="picked" />\n</div>\n\nB.\n\n<div class="demo">\n  <div><b>Still</b> here</div>\n</div>\n\n```vue-html\n<div class="demo">{{ x }}</div>\n```\n',
      { link: (href) => ({ href }), unknown: () => undefined },
    )
    expect(md).not.toContain('Picked')
    expect(md).toContain('Still')
    expect(md).toContain('<div class="demo">{{ x }}</div>')
  })

  it('drops JSX comments from the page but keeps ones shown as code', () => {
    const md = mdxToMarkdown('A{/* hidden */} and add `{/* truncate */}` here.\n\n```jsx\n{/* kept */}\n```\n', { link: (href) => ({ href }), unknown: () => undefined })
    expect(md).toContain('A and add `{/* truncate */}` here.')
    expect(md).toContain('{/* kept */}')
  })

  it('reads a JSX space at a line’s end as a space, and a Starlight file tree’s words after a name as its comment', () => {
    const c = { link: (href: string) => ({ href }), unknown: () => undefined }
    expect(mdxToMarkdown("<Callout>\n  if it's{' '}\n  provided.\n</Callout>\n", c)).toContain("> if it's \n> provided.")
    expect(mdxToMarkdown('<FileTree>\n- astro.config.mjs an **important** file\n- b.ts # note\n</FileTree>\n', c)).toContain('```files\n- astro.config.mjs # an **important** file\n- b.ts # note\n```')
  })

  it('lays Mintlify’s columns of cards side by side, and plays a Supabase YouTube video in place', () => {
    const c = { link: (href: string) => ({ href }), unknown: () => undefined }
    expect(mdxToMarkdown('<Columns cols={2}>\n  <Card title="A">a</Card>\n  <Card title="B">b</Card>\n</Columns>\n', c)).toContain('```cards\ncols: 2\n')
    expect(mdxToMarkdown('<Columns cols={2}>\n  <Card title="A">a</Card>\n\nText too.\n</Columns>\n', c)).toContain('Text too.')
    expect(mdxToMarkdown('<YouTube id="abc" title="Vectors" />\n', c)).toContain('![Vectors](https://www.youtube.com/watch?v=abc)')
  })

  it('shows Ark’s component props as a table per part, Root first, from the site’s types file', () => {
    const json = JSON.stringify({
      Item: { props: { value: { type: "'a' | 'b'", isRequired: true } }, tag: 'div' },
      Root: { props: { lazyMount: { type: 'boolean', defaultValue: 'false', description: 'Mount on open.' } }, tag: 'div' },
    })
    const md = mdxToMarkdown('### Props\n\n<ComponentTypes id="tabs" />\n', {
      link: (href) => ({ href }),
      unknown: () => undefined,
      sample: (p) => (p === 'content/types/react/tabs.types.json' ? json : null),
    })
    expect(md).toContain('#### Root\n\nRenders a `<div>` element.\n\n| Prop | Default | Type |\n| --- | --- | --- |\n| `lazyMount` | `false` | `boolean`<br>Mount on open. |\n\n#### Item')
    expect(md).toContain("| `value` (required) |  | `'a' \\| 'b'` |")
  })

  it('reads every admonition style: spaced, indented, nested, details, code groups, and Next.js notes', () => {
    const md = admonitions(
      ':::tip My tip\nDo this.\n:::\n:::note\nSecond\n:::\nNext.\n\n::: details Click me\nHidden\n:::\n\n::: code-group\n```sh [npm]\nnpm i x\n```\n```sh [pnpm]\npnpm add x\n```\n:::\n\n::::info Outer\nA\n:::tip\nInner\n:::\n::::\n',
    )
    expect(md).toContain('> [!tip] My tip\n> Do this.\n\n')
    expect(md).toContain('> [!note]\n> Second\n\nNext.')
    expect(md).toContain('> [!note]- Click me\n> Hidden')
    expect(md).toContain('tab: npm\n```sh\nnpm i x\n```\n\ntab: pnpm')
    expect(md).toContain('> [!info] Outer\n> A\n>\n> > [!tip]\n> > Inner')
    expect(md).not.toContain(':::')
    const dz = mdxToMarkdown('````mdx-code-block\n<Tip>Run it.</Tip>\n````\n', { link: (href) => ({ href }), unknown: () => undefined })
    expect(dz).toContain('> [!tip]')
    expect(dz).not.toContain('mdx-code-block')
    const fences = mdxToMarkdown('```tsx filename="app/page.tsx" highlight={1,3-4} showLineNumbers\na\n```\n\n```js {2} title="x.js" wrap\nb\n```\n', {
      link: (href) => ({ href }),
      unknown: () => undefined,
    })
    expect(fences).toContain('```tsx lines app/page.tsx {1,3-4}\na\n```')
    expect(fences).toContain('```js wrap x.js {2}\nb\n```')
    expect(goodToKnow('> **Good to know**: short.')).toBe('> [!note] Good to know\n> short.')
    expect(goodToKnow('Text.\n\n> **Good to know:** After a blank line.')).toBe('Text.\n\n> [!note] Good to know\n> After a blank line.')
  })

  it('keeps light and dark picture pairs, videos and video frames', async () => {
    const page =
      '---\ntitle: Media\n---\n<img src="/a-light.png" alt="A" className="block dark:hidden" />\n<img src="/a-dark.png" alt="A" className="hidden dark:block" />\n\n<Image srcLight="/b-light.png" srcDark="/b-dark.png" alt="B" />\n\n<video autoPlay src="/clip.mp4" />\n\n<iframe src="https://www.youtube.com/embed/abc123" title="Intro"></iframe>\n'
    const r = await importFiles(
      files({
        'd/docs.json': JSON.stringify({ name: 'X', navigation: { pages: ['media'] } }),
        'd/media.mdx': page,
        'd/a-light.png': 'p',
        'd/a-dark.png': 'p',
        'd/b-light.png': 'p',
        'd/b-dark.png': 'p',
        'd/clip.mp4': 'v',
      }),
    )
    const md = text(r, 'Media.md')
    expect(md).toMatch(/!\[A\]\([^)]*a-light\.png#gh-light-mode-only\)/)
    expect(md).toMatch(/!\[A\]\([^)]*a-dark\.png#gh-dark-mode-only\)/)
    expect(md).toMatch(/!\[B\]\([^)]*b-light\.png#gh-light-mode-only\)!\[B\]\([^)]*b-dark\.png#gh-dark-mode-only\)/)
    expect(md).toMatch(/!\[\]\([^)]*clip\.mp4\)/)
    expect(md).toContain('![Intro](https://www.youtube.com/embed/abc123)')
  })

  it('reads empty icons and prices as text, and a check with words as a callout', async () => {
    const page = '---\ntitle: Plans\n---\n| Plan | Logs |\n|---|---|\n| Free | <Check /> |\n| Pro | <IconX /> |\n\nPro costs <Price price="25" /> a month.\n\n<Check>All set.</Check>\n'
    const r = await importFiles(files({ 'd/docs.json': JSON.stringify({ name: 'X', navigation: { pages: ['plans'] } }), 'd/plans.mdx': page }))
    const md = text(r, 'Plans.md')
    expect(md).toContain('| Free | ✓ |')
    expect(md).toContain('| Pro | ✗ |')
    expect(md).toContain('Pro costs $25 a month.')
    expect(md).toMatch(/> \[!\w+\][^\n]*\n> All set\./)
  })

  it('reads Supabase-style content: partial folders aside, Getting started first, links in tabs, template exports', async () => {
    const r = await importFiles(
      files({
        'content/_partials/setup.mdx': 'export const sql = `create table x (\n  id int\n);`\n\nSee [roles](/docs/guides/database/roles).\n',
        'content/guides/database/roles.mdx': '---\ntitle: Roles\n---\nR.\n',
        'content/guides/auth/users.mdx':
          '---\ntitle: Users\n---\n<$Partial path="setup.mdx" />\n\n<Tabs>\n<TabPanel id="a" label="Web">\n\nOpen [roles](/docs/guides/database/roles).\n\n</TabPanel>\n<TabPanel id="b" label="App">\n\nB.\n\n</TabPanel>\n</Tabs>\n',
        'content/guides/getting-started/intro.mdx': '---\ntitle: Intro\n---\nI.\n',
        'content/guides/getting-started/_template.mdx': '---\ntitle: A DESCRIPTIVE TITLE\n---\nT.\n',
      }),
    )
    const keys = [...r.files.keys()].toSorted()
    expect(keys.find((k) => k.startsWith('1 '))).toMatch(/^1 Getting started\//)
    expect(keys.some((k) => k.includes('Guides'))).toBe(false)
    expect(keys.some((k) => k.includes('DESCRIPTIVE'))).toBe(false)
    // Served under /guides/ on the original site, so the addresses keep it
    expect(
      text(
        r,
        keys.find((k) => k.endsWith('Roles.md'))!,
      ),
    ).toContain('slug: /guides/database/roles\n')
    const md = text(
      r,
      keys.find((k) => k.endsWith('Users.md'))!,
    )
    expect(md).not.toContain('create table')
    expect(md).not.toContain('/docs/guides')
    expect(md.match(/\[\[Roles\|roles\]\]|\[roles\]\(/g)?.length).toBeGreaterThan(0)
    expect(md).toContain('Open [[')
  })

  it('reads Next.js pages: numbered addresses, links labeled with code, related pages as cards', async () => {
    const r = await importFiles(
      files({
        'docs/index.mdx': '---\ntitle: Docs\n---\nHi.\n',
        'docs/01-app/index.mdx':
          '---\ntitle: App Router\nrelated:\n  title: Next Steps\n  links:\n    - app/getting-started/installation\n    - app/missing\n---\nUse [`use cache`](/docs/app/api-reference/use-cache) here.\n',
        'docs/01-app/01-getting-started/01-installation.mdx': '---\ntitle: Installation\n---\nI.\n',
        'docs/01-app/03-api-reference/use-cache.mdx': '---\ntitle: use cache\n---\nU.\n',
      }),
    )
    const md = text(
      r,
      [...r.files.keys()].find((k) => k.endsWith('App Router/index.md'))!,
    )
    expect(md).toContain('Use [[use cache|`use cache`]] here.')
    expect(md).toContain('## Next Steps\n\n```cards\ncols: 2\nitems:\n  - title: Installation\n    link: "[[Installation]]"\n```')
  })

  it("shows an Ark UI example's code, from the component's own examples", async () => {
    const r = await importFiles(
      files({
        'website/astro.config.mjs': 'export default {}',
        'website/src/content/pages/index.mdx': '---\ntitle: Ark UI\n---\nHi.\n',
        'website/src/content/pages/components/accordion.mdx': '---\ntitle: Accordion\n---\n## Basic\n\n<Example id="basic" />\n',
        'website/src/content/pages/components/dialog.mdx': '---\ntitle: Dialog\n---\n<Example id="basic" />\n',
        'packages/react/src/components/accordion/examples/basic.tsx': 'export const Basic = () => <Accordion.Root />\n',
        'packages/vue/src/components/accordion/examples/basic.vue': '<template><Accordion.Root /></template>\n',
        'packages/react/src/components/dialog/examples/basic.tsx': 'export const Basic = () => <Dialog.Root />\n',
      }),
    )
    const page = (n: string) =>
      text(
        r,
        [...r.files.keys()].find((k) => k.endsWith(`${n}.md`))!,
      )
    expect(page('Accordion')).toContain('```tsx collapse basic.tsx\nexport const Basic = () => <Accordion.Root />')
    expect(page('Dialog')).toContain('<Dialog.Root />')
  })

  it('reads code block names and groups: file names, flags, TypeScript and JavaScript pairs, package managers', async () => {
    const page = [
      '# Code',
      '',
      '```tsx filename="app/page.tsx" switcher',
      'const a: number = 1',
      '```',
      '',
      '```jsx filename="app/page.js" switcher',
      'const a = 1',
      '```',
      '',
      '```bash package="pnpm"',
      'pnpm add next',
      '```',
      '',
      '```bash package="npm"',
      'npm install next',
      '```',
      '',
      '```bash package="yarn"',
      'yarn add next',
      '```',
      '',
      '```sql SQL_EDITOR',
      'select 1;',
      '```',
      '',
      '```sh [pnpm]',
      'pnpm dev',
      '```',
      '',
      '```js copy',
      'x()',
      '```',
      '',
    ].join('\n')
    const r = await importFiles(files({ 'web/docusaurus.config.js': '', 'web/docs/code.mdx': page }))
    const md = text(r, 'Code.md')
    expect(md).toContain('````tabs\ntab: TypeScript\n```tsx app/page.tsx\nconst a: number = 1\n```\n\ntab: JavaScript\n```jsx app/page.js\nconst a = 1\n```\n````')
    expect(md).toContain('```bash\nnpm install next\n```')
    expect(md).not.toContain('pnpm add next')
    expect(md).toContain('```sql\nselect 1;')
    expect(md).toContain('```sh pnpm\npnpm dev')
    expect(md).toContain('```js\nx()')
  })

  it('reads the default Docusaurus sidebar, which lists the whole docs folder', async () => {
    const r = await importFiles(
      files({
        'site/docusaurus.config.js': "export default { title: 'My Site' }",
        'site/sidebars.js': "const sidebars = { tutorialSidebar: [{ type: 'autogenerated', dirName: '.' }] }\nexport default sidebars\n",
        'site/docs/intro.md': '---\nsidebar_position: 1\n---\n# Tutorial Intro\n',
        'site/docs/tutorial-basics/create-a-page.md': '---\nsidebar_position: 1\n---\n# Create a Page\n',
      }),
    )
    const keys = [...r.files.keys()]
    expect(keys.some((k) => k.startsWith('Not in the navigation/'))).toBe(false)
    expect(keys.some((k) => k.endsWith('Create a Page.md'))).toBe(true)
  })

  it("keeps tags in code in headings, and links to a heading's own id still land", async () => {
    const r = await importFiles(
      files({
        'web/docusaurus.config.js': '',
        'web/docs/a.mdx': '# A\n\n## The `<slot>` element {#slots}\n\nSee [below](#slots) and [B](./b#setup-step).\n',
        'web/docs/b.mdx': '# B\n\n## Set it up [#setup-step]\n\nText.\n',
      }),
    )
    const md = text(r, 'A.md')
    expect(md).toContain('## The `<slot>` element\n')
    expect(md).toContain('[below](#the-slot-element)')
    expect(md).toContain('[[B#set-it-up|B]]')
  })

  it('leaves a notes folder with a stray .mdx file to the Markdown importer', async () => {
    expect((await importFiles(files({ 'notes/a.md': '# A\n' }))).source).toBe('markdown')
    const r = await importFiles(files({ 'vault/a.md': '---\ntags: [x]\n---\n# A\n', 'vault/b.md': '# B\n', 'vault/Widget.mdx': '# W\n' }))
    expect(r.source).toBe('markdown')
    expect(text(r, 'a.md')).toContain('tags: [x]')
  })

  it('reads Docusaurus TabItem tabs', async () => {
    const r = await importFiles(
      files({
        'web/docusaurus.config.js': '',
        'web/docs/a.mdx': '# A\n\n<Tabs>\n<TabItem value="mac" label="macOS">\n\n```bash\nbrew i\n```\n\n</TabItem>\n<TabItem value="linux">apt add</TabItem>\n</Tabs>\n',
      }),
    )
    expect(text(r, 'A.md')).toContain('tab: macOS\n```bash\nbrew i\n```\n\ntab: linux\napt add')
    expect(r.warnings).toEqual([])
  })

  it('lists a Mintlify tab menu as groups and keeps a hidden tab out of the sidebar', async () => {
    const nav = {
      tabs: [
        { tab: 'Docs', groups: [{ group: 'Start', pages: ['index'] }] },
        { tab: 'Help', hidden: true, groups: [{ group: 'Help', pages: ['help'] }] },
        {
          tab: 'Learn',
          menu: [
            { item: 'Site', href: 'https://example.com' },
            { item: 'Guides', groups: [{ group: 'Agents', pages: ['guides/a'] }] },
          ],
        },
      ],
    }
    const r = await importFiles(
      files({
        'd/docs.json': JSON.stringify({ name: 'X', navigation: nav }),
        'd/index.mdx': '---\ntitle: Home\n---\nHi.\n',
        'd/help.mdx': '---\ntitle: Help\n---\nH.\n',
        'd/guides/a.mdx': '---\ntitle: Agent guide\n---\nA.\n',
      }),
    )
    const keys = [...r.files.keys()]
    expect(keys).toContain('2 Learn/1 Agents/Agent guide.md')
    expect(keys.some((k) => k.startsWith('Not in the navigation/') && k.endsWith('Help.md'))).toBe(true)
    expect(keys.some((k) => /^\d+ Help\//.test(k))).toBe(false)
  })

  it('survives broken MDX: tags that never close, deep nesting and paths out of the folder', async () => {
    const t0 = Date.now()
    const r = await importFiles(
      files({
        'd/docs.json': JSON.stringify({ navigation: { pages: ['a', 'b', 'index'] } }),
        'd/a.mdx': `# A\n\n<Note${' '.repeat(20000)}`,
        'd/b.mdx': `# B\n\n${'<Note>\n'.repeat(3000)}text`,
        'd/index.mdx': '---\ntitle: Index\n---\nHome.\n',
        'd/../x.mdx': '# Out\n',
      }),
    )
    expect(Date.now() - t0).toBeLessThan(3000)
    expect([...r.files.keys()].toSorted()).toEqual(['A.md', 'B.md', 'Index 2.md', 'index.md'])
    expect(text(r, 'B.md')).toContain('text')
  })

  it('takes one language from a Mintlify site, reading $ref parts, and leaves translations out', async () => {
    const r = await importFiles(
      files({
        'd/docs.json': JSON.stringify({ name: 'D', navigation: { languages: [{ language: 'en', groups: [{ group: 'Start', pages: ['index', 'a'] }] }, { $ref: './fr.json' }] } }),
        'd/fr.json': JSON.stringify({ language: 'fr', groups: [{ group: 'Début', pages: ['fr/index', 'fr/a'] }] }),
        'd/index.mdx': '---\ntitle: Home\n---\nHi.\n',
        'd/a.mdx': '# A\n\nText.\n',
        'd/fr/index.mdx': '# Accueil\n',
        'd/fr/a.mdx': '# A fr\n',
        'd/fr/hidden.mdx': '# Caché\n',
      }),
    )
    const keys = [...r.files.keys()]
    expect(keys.toSorted()).toEqual(['1 Start/A.md', '1 Start/Home.md', 'index.md'])
    expect(r.warnings).toEqual(['3 pages for other languages or versions were left out.'])
  })

  it('finds sibling folders that hold the same pages, biggest first', async () => {
    const pages = ['accordion', 'button', 'card', 'dialog']
    const r = await importFiles(
      files({
        'content/docs/meta.json': JSON.stringify({ pages: ['components'] }),
        'content/docs/components/meta.json': JSON.stringify({ title: 'Components', pages: ['radix', 'base'] }),
        'content/docs/components/radix/meta.json': JSON.stringify({ title: 'Radix UI' }),
        'content/docs/components/base/meta.json': JSON.stringify({ title: 'Base UI' }),
        ...Object.fromEntries(pages.map((n) => [`content/docs/components/radix/${n}.mdx`, `---\ntitle: ${n}\n---\n`])),
        ...Object.fromEntries(pages.slice(0, 3).map((n) => [`content/docs/components/base/${n}.mdx`, `---\ntitle: ${n}\n---\n`])),
      }),
    )
    expect(r.site?.variants).toEqual(['Radix UI', 'Base UI'])
  })

  it('reads a frontmatter value that wraps onto the next lines, or a block after > or |', () => {
    const f = frontmatter(
      '---\ntitle: Tabs\ndescription: Built with Base UI, with features such as\n  persistent and shared value.\nsidebar:\n  label: T\nnote: >-\n  One\n  two\nlist:\n  - a\n---\nBody',
    ).fields
    expect(f.description).toBe('Built with Base UI, with features such as persistent and shared value.')
    expect(f.note).toBe('One two')
    expect(f.sidebar).toBe('')
    expect(f.list).toBe('')
  })
})
