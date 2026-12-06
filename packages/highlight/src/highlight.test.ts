import { describe, expect, it } from 'vitest'
import { highlightHtml, MAX_HIGHLIGHT, resolveLang, tokenize, type TokenKind } from './index.ts'

/** The text of each token of one kind */
const of = (code: string, lang: string, kind: TokenKind) =>
  tokenize(code, lang)
    .filter((t) => t.kind === kind)
    .map((t) => t.text)

describe('highlight', () => {
  it('knows languages by their usual fence names', () => {
    expect(resolveLang('TypeScript')).toBe('js')
    expect(resolveLang('tsx')).toBe('js')
    expect(resolveLang('bash')).toBe('sh')
    expect(resolveLang('yml')).toBe('yaml')
    expect(resolveLang('chart')).toBeNull()
    expect(resolveLang('')).toBeNull()
  })

  it('always gives back the code it was given', () => {
    const samples: [string, string][] = [
      ['const a = `x $' + '{y}` // done\n', 'ts'],
      ['def f(x):\n    """doc"""\n    return x  # ok\n', 'python'],
      ['echo "$HOME" | grep -v foo --color=auto\n', 'bash'],
      ['<div class="a" id=\'b\'>Hi &amp; bye</div>', 'html'],
      ['a:\n  - b: "c"\n  d: 1 # n\n', 'yaml'],
      ['SELECT id FROM "users" WHERE x > 1; -- c', 'sql'],
      ['unterminated "string\nnext', 'js'],
      ['💡 emoji and ünïcödé', 'rust'],
      ['# T\n- a `b` [c](d) <X y="1" />\n', 'mdx'],
      ['GET /a HTTP/1.1\nHost: x\n', 'http'],
      ['query Q($id: ID!) { a(id: $id) }', 'graphql'],
      ['FROM node AS b\nRUN x # y\n', 'dockerfile'],
      ['server { listen 80; } # c', 'nginx'],
      ['def a; puts "x" if :ok; end', 'ruby'],
      ["@description('x')\nparam a string = '$" + "{b}' // c\n", 'bicep'],
    ]
    for (const [code, lang] of samples)
      expect(
        tokenize(code, lang)
          .map((t) => t.text)
          .join(''),
      ).toBe(code)
  })

  it('colors TypeScript', () => {
    const code = "import { open } from 'larkspur'\nconst q: Queue = open('app.db', { retries: 3 })\nq.work() // go\n"
    expect(of(code, 'ts', 'keyword')).toEqual(['import', 'from', 'const'])
    expect(of(code, 'ts', 'string')).toEqual(["'larkspur'", "'app.db'"])
    expect(of(code, 'ts', 'type')).toEqual(['Queue'])
    expect(of(code, 'ts', 'function')).toEqual(['open', 'work'])
    expect(of(code, 'ts', 'property')).toEqual(['retries'])
    expect(of(code, 'ts', 'number')).toEqual(['3'])
    expect(of(code, 'ts', 'comment')).toEqual(['// go'])
  })

  it('does not color words inside other words', () => {
    expect(of('const important = classify(x)', 'ts', 'keyword')).toEqual(['const'])
  })

  it('colors shell commands, flags and variables', () => {
    const code = 'npm install larkspur --save\nexport PATH="$HOME/bin" # note'
    expect(of(code, 'bash', 'function')).toEqual(['npm'])
    expect(of(code, 'bash', 'type')).toEqual(['--save'])
    expect(of(code, 'bash', 'keyword')).toEqual(['export'])
    expect(of(code, 'bash', 'property')).toEqual(['PATH'])
    expect(of(code, 'bash', 'comment')).toEqual(['# note'])
  })

  it('colors JSON keys apart from values', () => {
    const code = '{ "name": "hatch", "private": true, "n": 2 }'
    expect(of(code, 'json', 'property')).toEqual(['"name"', '"private"', '"n"'])
    expect(of(code, 'json', 'string')).toEqual(['"hatch"'])
    expect(of(code, 'json', 'number')).toEqual(['true', '2'])
  })

  it('colors YAML and HTML', () => {
    expect(of('title: Hello\nitems:\n  - name: x # c\n', 'yaml', 'property')).toEqual(['title', 'items', 'name'])
    const html = '<a href="/x" target=_blank>go</a>'
    expect(of(html, 'html', 'keyword')).toEqual(['<a', '>', '</a', '>'])
    expect(of(html, 'html', 'property')).toEqual(['href', 'target'])
    expect(of('<input\n  type="text"\n  required>', 'html', 'property')).toEqual(['type', 'required'])
    expect(of(html, 'html', 'string')).toEqual(['"/x"'])
  })

  it('handles the cases a review found', () => {
    // A member named like a keyword
    expect(of('m = re.match(p, s)', 'python', 'keyword')).toEqual([])
    expect(of('m = re.match(p, s)', 'python', 'function')).toEqual(['match'])
    // A regex literal with a quote in it
    expect(of('x.replace(/"/g, "&quot;")', 'ts', 'string')).toEqual(['/"/g', '"&quot;"'])
    expect(of('const half = a / b / c', 'ts', 'string')).toEqual([])
    // CSS: a digit in a selector, a value right after its colon, a real pseudo-class
    expect(of('h1 { color:red }', 'css', 'number')).toEqual([])
    expect(of('h1 { color:red }', 'css', 'type')).toEqual([])
    expect(of('a:hover { color: red }', 'css', 'type')).toEqual([':hover'])
    // YAML values that look like numbers but aren't whole numbers
    expect(of('date: 2024-01-15\nimage: nginx:1.25\nport: 8080\nlist: [1, 2]\n', 'yaml', 'number')).toEqual(['8080', '1', '2'])
    expect(of("title: Don't panic\nq: 'yes'\n", 'yaml', 'string')).toEqual(["'yes'"])
    // Shell strings across lines
    expect(of('python3 -c "\nprint(1)\n" && echo ok', 'bash', 'string')).toEqual(['"\nprint(1)\n"'])
  })

  it('escapes HTML and leaves unknown languages plain', () => {
    expect(highlightHtml('a < b && "<x>"', 'js')).toBe('a &lt; b &amp;&amp; <span class="tok-string">"&lt;x&gt;"</span>')
    expect(highlightHtml('<b>', 'chart')).toBe('&lt;b&gt;')
  })

  it('stays fast on large and hostile input', () => {
    const big = 'const x = "a" + 1 // c\n'.repeat(4000)
    let t = performance.now()
    expect(tokenize(big, 'ts').length).toBeGreaterThan(1000)
    expect(performance.now() - t).toBeLessThan(500)
    // Long runs that some rules almost match
    for (const lang of ['ts', 'python', 'bash', 'html', 'yaml', 'css', 'sql', 'json', 'rust', 'toml', 'md', 'http', 'graphql', 'dockerfile', 'nginx', 'ruby']) {
      for (const s of [
        '"'.repeat(20_000),
        '/*'.repeat(10_000),
        '<a '.repeat(8000),
        'a: '.repeat(8000),
        '-'.repeat(20_000),
        ' '.repeat(90_000) + 'x',
        'abcdefgh'.repeat(10_000),
        '中文'.repeat(20_000),
        '/'.repeat(20_000),
        '( /'.repeat(8000),
      ]) {
        t = performance.now()
        expect(
          tokenize(s, lang)
            .map((x) => x.text)
            .join(''),
        ).toBe(s)
        expect(performance.now() - t, `${lang} ${s.slice(0, 4)}`).toBeLessThan(800)
      }
    }
    expect(tokenize('x'.repeat(MAX_HIGHLIGHT + 1), 'ts')).toHaveLength(1)
  })
})

describe('bicep', () => {
  it('colors decorators, keywords, strings, types and comments', () => {
    const code =
      "@description('Location')\nparam location string = resourceGroup().location\nresource sa 'Microsoft.Storage/storageAccounts@2023-01-01' = {\n  name: 'st$" +
      "{uniqueString(x)}'\n}\nvar multi = '''\nline\n''' // done\n"
    expect(of(code, 'bicep', 'function')).toContain('@description')
    expect(of(code, 'bicep', 'keyword')).toEqual(expect.arrayContaining(['param', 'resource', 'var']))
    expect(of(code, 'bicep', 'type')).toContain('string')
    expect(of(code, 'bicep', 'string')).toEqual(expect.arrayContaining(["'Microsoft.Storage/storageAccounts@2023-01-01'", "'''\nline\n'''"]))
    expect(of(code, 'bicep', 'comment')).toEqual(['// done'])
    expect(of(code, 'bicep', 'property')).toEqual(expect.arrayContaining(['name']))
  })
})

describe('hostile code', () => {
  const langs = 'js py rust go java c sh sql css html json yaml toml diff md http graphql dockerfile nginx ruby bicep'.split(' ')
  const units = ['[', '[[', '1e', '/[', 'a', 'a:', '"', '`', '<a', '{%', '#', '$(', 'a.', '0x', '/*', '<!--', '**', '\\', 'r#', '${']
  // Before these were bounded, 50 KB of "[" took 6 seconds in Markdown and 40 KB of "1e" 3 seconds in JavaScript
  it('stays fast in every language on runs of one opener', () => {
    const slow: string[] = []
    for (const lang of langs)
      for (const u of units) {
        const code = u.repeat(Math.ceil(20_000 / u.length))
        const start = performance.now()
        tokenize(code, lang)
        const ms = performance.now() - start
        if (ms > 400) slow.push(`${lang} ${JSON.stringify(u)} ${Math.round(ms)} ms`)
      }
    expect(slow).toEqual([])
  })
})
