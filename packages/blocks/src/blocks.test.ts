import { describe, expect, it } from 'vitest'
import { BLOCKS, claims, componentGuide, frameCsp, webEmbed, webEmbedHtml, complete, completeBlockName, parseBlock, renderBlock, type RenderContext } from './index.ts'

const ctx: RenderContext = {
  link: (t) => (t === 'Gone' ? null : `/${t.toLowerCase()}`),
  markdown: (t) => `<p>${t}</p>`,
  headings: [
    { level: 1, text: 'Title', id: 'title' },
    { level: 2, text: 'Part <one>', id: 'part-one' },
    { level: 4, text: 'Deep', id: 'deep' },
  ],
  id: 'b1',
}
const at = (src: string) => [src.replace('|', ''), src.indexOf('|')] as const
const labels = (name: string, s: string, explicit = false) => {
  const [src, off] = at(s)
  return complete(name, src, off, explicit)?.items.map((i) => i.label) ?? []
}

describe('blocks', () => {
  it('every example is valid', () => {
    for (const b of BLOCKS) expect(parseBlock(b.name, b.example).diagnostics, b.name).toEqual([])
  })

  it('points at the line with the problem', () => {
    const d = parseBlock('chart', 'type: bars\nlabels: [a, b]\nseries:\n  - title: x\n    data: [1, two]\n  - dta: [1]\ncolour: red\n').diagnostics
    expect(d).toEqual([
      { line: 0, message: '"type" should be "bar", "line" or "pie"', severity: 'error' },
      { line: 6, message: 'A chart has no "colour". Did you mean "colors"?', severity: 'warning' },
      { line: 5, message: 'A "series" item has no "dta". Did you mean "data"?', severity: 'warning' },
      { line: 5, message: 'A "series" item needs "data"', severity: 'error' },
      { line: 4, message: '"data" should be numbers only', severity: 'error' },
    ])
    expect(parseBlock('progress', 'vaule: 3').diagnostics.map((x) => x.message)).toEqual(['A progress bar has no "vaule". Did you mean "value"?', 'A progress bar needs "value"'])
    expect(parseBlock('progress', 'value: [3').diagnostics[0]!.line).toBe(0)
    expect(parseBlock('tabs', 'intro\ntab: A\nx').diagnostics).toEqual([{ line: 0, message: 'Start each tab with a "tab: Name" line', severity: 'error' }])
  })

  it('suggests keys, values, item keys and form field types', () => {
    expect(labels('chart', 'ty|')).toEqual(['type'])
    expect(labels('chart', 'type: bar\n|', true)).toEqual([
      'labels',
      'series',
      'title',
      'beginAtZero',
      'values',
      'format',
      'currency',
      'colors',
      'collection',
      'view',
      'x',
      'y',
      'aggregate',
      'url',
      'source',
      'every',
      'last',
    ])
    expect(labels('chart', 'type: |', true)).toEqual(['bar', 'line', 'pie'])
    expect(labels('chart', 'type: l|')).toEqual(['line'])
    expect(labels('chart', 'series:\n  - title: x\n    d|')).toEqual(['data'])
    expect(labels('chart', 'series:\n  - |', true)).toEqual(['title', 'data', 'y'])
    expect(labels('form', 'fields:\n  - Email (|')).toEqual(['long', 'email', 'checkbox', 'A | B | C'])
    expect(labels('form', 'fields:\n  - Email (em|')).toEqual(['email'])
    expect(labels('form', 'fields:\n- Email (em|')).toEqual(['email'])
    expect(labels('form', 'fields:\n  - |', true)).toHaveLength(5)
    expect(labels('progress', 'value: 3\n|')).toEqual([])
    expect(labels('tabs', 'ta|')).toEqual(['tab:'])
    expect(labels('tabs', 't|')).toEqual(['tab:'])
    expect(labels('chart', 't|')).toEqual(['type', 'title'])
    expect(labels('chart', '|')).toEqual([])
    expect(completeBlockName('')).toHaveLength(BLOCKS.length)
    expect(completeBlockName('c').map((s) => s.label)).toEqual(BLOCKS.filter((b) => b.name.startsWith('c')).map((b) => b.name))
    expect(completeBlockName('pr').map((s) => s.label)).toEqual(['progress', 'preview', 'prompt'])
    const [src, off] = at('series:\n  - |')
    expect(complete('chart', src, off, true)!.items[1]!.insert).toBe('data: ')
    expect(complete('chart', 'ser', 3)!.items[0]!.insert).toBe('series:\n  - ')
  })

  it('labels a chart axis in short round numbers', () => {
    const ticks = (src: string) => [...renderBlock('chart', src, ctx).matchAll(/class="hb-tick">([^<]*)</g)].map((m) => m[1])
    // Not from zero: grid lines on round numbers around the data, written short
    expect(ticks('type: line\nbeginAtZero: false\nlabels: [a, b, c]\nseries:\n  - data: [191931, 203400, 212630]').slice(0, 4)).toEqual(['190k', '200k', '210k', '220k'])
    // From zero: round steps (2, 4, 6), never quarters like 2.5 or 12.5
    expect(ticks('type: bar\nlabels: [a]\nseries:\n  - data: [1500000]').slice(0, 4)).toEqual(['0', '0.5M', '1M', '1.5M'])
    expect(ticks('type: bar\nlabels: [a]\nseries:\n  - data: [8]').slice(0, 5)).toEqual(['0', '2', '4', '6', '8'])
    expect(ticks('type: bar\nlabels: [a]\nseries:\n  - data: [9000]').slice(0, 3)).toEqual(['0', '5k', '10k'])
    expect(ticks('type: bar\nlabels: [a]\nseries:\n  - data: [30]').slice(0, 4)).toEqual(['0', '10', '20', '30'])
  })

  it('renders escaped HTML', () => {
    expect(renderBlock('progress', 'label: <b>\nvalue: 3\nmax: 4', ctx)).toContain('aria-valuenow="3"')
    expect(renderBlock('progress', 'label: <b>\nvalue: 3\nmax: 4', ctx)).toContain('&lt;b&gt;')
    expect(renderBlock('button', 'text: Go\nlink: "[[Docs]]"', ctx)).toContain('href="/docs"')
    expect(renderBlock('button', 'text: Go\nlink: "javascript:alert(1)"', ctx)).toContain('hb-error')
    expect(renderBlock('button', 'text: Go\nlink: "[[Gone]]"', ctx)).toContain('aria-disabled')
    const toc = renderBlock('toc', 'depth: 2', ctx)
    expect(toc).toContain('Part &lt;one&gt;')
    expect(toc).not.toContain('Deep')
    const tabs = renderBlock('tabs', 'tab: A\nfirst\ntab: B\nsecond', ctx)
    // Every panel is visible until a script picks one, so text survives without JavaScript
    expect(tabs).toContain('id="b1-p1" aria-labelledby="b1-t1" tabindex="0"><p>second</p>')
    expect(tabs).toContain('<p>first</p>')
    expect(renderBlock('chart', 'type: bar\nlabels: [a, b]\nseries:\n  - title: x\n    data: [1, 3]', ctx)).toContain('<td>3</td>')
    expect(renderBlock('chart', 'type: pie\nlabels: [a]\nseries:\n  - data: [5]', ctx)).toContain('<circle')
    expect(renderBlock('form', 'folder: X\nfields: [Name*, Kind (a | b)]', ctx)).toContain('<option>b</option>')
    expect(renderBlock('chart', 'type: bar', ctx)).toContain('needs &quot;labels&quot;')
  })

  it("leaves other plugins' blocks alone and never hangs or throws", () => {
    expect(claims('chart', 'type: doughnut\nlabels: [a]')).toBe(false)
    expect(claims('chart', 'type: bar')).toBe(true)
    expect(claims('CHART', 'type: line')).toBe(true)
    expect(claims('button', 'name: Go\ntype: command\naction: Toggle')).toBe(false)
    expect(claims('button', 'text: Go')).toBe(true)
    const t = Date.now()
    expect(renderBlock('form', `folder: X\nfields:\n  - "a${' '.repeat(5000)}b (long)*"`, ctx)).toContain('<textarea')
    expect(Date.now() - t).toBeLessThan(200)
    const big = Array.from({ length: 200_000 }, (_, i) => i).join(', ')
    expect(renderBlock('chart', `type: bar\nlabels: [a]\nseries:\n  - data: [${big}]`, ctx)).toContain('hb-chart')
    expect(
      renderBlock('button', 'text: Go\nlink: "[[x]]"', {
        ...ctx,
        link: () => {
          throw new URIError('URI malformed')
        },
      }),
    ).toContain('hb-error')
    expect(renderBlock('progress', 'value: 1.004\nmax: 3', ctx)).toContain('1 of 3')
  })

  it('charts a collection through the host', () => {
    const src = 'type: bar\ncollection: "[[Books.base]]"\nx: status\ny: pages\naggregate: average'
    expect(parseBlock('chart', src).diagnostics).toEqual([])
    const seen: unknown[] = []
    const html = renderBlock('chart', src, { ...ctx, collection: (t, o) => (seen.push([t, o]), { labels: ['done', 'reading'], series: [{ title: 'pages', data: [300, 412] }] }) })
    expect(seen).toEqual([['Books.base', { view: null, x: 'status', y: 'pages', aggregate: 'average' }]])
    expect(html).toContain('<td>412</td>')
    expect(renderBlock('chart', src, ctx)).toContain('show inside Hatch')
    expect(renderBlock('chart', src, { ...ctx, collection: () => 'No collection called Books.base' })).toContain('No collection called')
    expect(parseBlock('chart', 'type: bar').diagnostics[0]!.message).toContain('a "collection", a "url" or a "source"')
    expect(parseBlock('chart', 'type: bar\ncollection: B.base\nlabels: [a]').diagnostics[0]!.severity).toBe('warning')
  })

  it('turns known web addresses into embeds and leaves the rest alone', () => {
    const src = (u: string) => webEmbed(u)?.src ?? null
    expect(src('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90')
    expect(src('https://youtu.be/dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')
    expect(webEmbed('https://youtube.com/shorts/abcdefghijk')!.aspect).toBeLessThan(1)
    expect(src('https://vimeo.com/76979871')).toBe('https://player.vimeo.com/video/76979871')
    expect(src('https://www.loom.com/share/0123456789abcdef0123456789abcdef')).toBe('https://www.loom.com/embed/0123456789abcdef0123456789abcdef')
    expect(src('https://www.figma.com/design/AbCdEf123456/Thing?node-id=1')).toContain('figma.com/embed?embed_host=hatch&url=https%3A%2F%2Fwww.figma.com')
    expect(src('https://www.google.com/maps/place/Bentonville,+AR')).toBe('https://maps.google.com/maps?q=Bentonville%2C%20AR&output=embed')
    expect(src('https://codepen.io/someone/pen/abcDEF')).toBe('https://codepen.io/someone/embed/abcDEF?default-tab=result')
    expect(webEmbed('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC')!.height).toBe(152)
    expect(src('https://vimeo.com/76979871/abc123def0')).toBe('https://player.vimeo.com/video/76979871?h=abc123def0')
    for (const no of [
      'https://www.google.com/maps/place/%E0%A4%A/',
      'https://example.com/x.png',
      'javascript:alert(1)',
      'https://youtube.com/watch?v=<script>',
      'https://evil.com/youtube.com/watch?v=dQw4w9WgXcQ',
      'not a url',
    ])
      expect(webEmbed(no), no).toBeNull()
    const html = webEmbedHtml(webEmbed('https://youtu.be/dQw4w9WgXcQ')!, 'A "talk"')
    expect(html).toContain('sandbox="allow-scripts allow-same-origin allow-popups')
    expect(html).toContain('title="A &quot;talk&quot;"')
  })
})

describe('embed origins', () => {
  it('every app page lets the embed frames load', async () => {
    const { readFileSync } = await import('node:fs')
    const { join } = await import('node:path')
    const { EMBED_ORIGINS } = await import('./web.ts')
    for (const app of ['web', 'desktop', 'mobile']) {
      const html = readFileSync(join(import.meta.dirname, `../../../apps/${app}/index.html`), 'utf8')
      const frame = /frame-src ([^;"]*)/.exec(html)![1]!.split(/\s+/)
      for (const o of EMBED_ORIGINS) expect(frame, `${app} ${o}`).toContain(o)
    }
  })

  it('charts carry their numbers for the hover tooltip', () => {
    const html = renderBlock('chart', 'type: bar\nlabels: [A, B]\nseries:\n  - title: Visits\n    data: [1, 2]\n', ctx)
    const m = /data-hb-chart="([^"]*)"/.exec(html)!
    const data = JSON.parse(
      m[1]!
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&'),
    )
    expect(data).toEqual({ type: 'bar', labels: ['A', 'B'], series: [{ title: 'Visits', data: [1, 2] }] })
    // One hover area per label in each drawing: the usual one and the wide one
    expect(html.match(/data-hb-i=/g)).toHaveLength(4)
    expect(html.match(/class="hb-svg hb-svg-wide"/g)).toHaveLength(1)
  })

  it('form previews can be filled in, progress bars take a title', () => {
    const form = renderBlock('form', 'folder: Ideas\nfields:\n  - Name*\n  - Area (Editor | Sync)\n', ctx)
    expect(form).not.toContain('disabled')
    expect(form).toContain('<option>Editor</option>')
    expect(form).toContain('data-hb-preview-send')
  })

  it('the agent guide and the docs cover every component and key', async () => {
    const { readFileSync } = await import('node:fs')
    const docs = readFileSync(new URL('../../../docs/components.md', import.meta.url), 'utf8')
    const guide = componentGuide()
    for (const b of BLOCKS) {
      expect(guide, b.name).toContain(`## ${b.name}:`)
      expect(docs, b.name).toMatch(new RegExp(`^### (${b.name}\\b|.*\\n\\n.*\`${b.name}\`)`, 'im'))
      for (const k of b.keys) {
        expect(guide, `${b.name}.${k.name}`).toContain(`- ${k.name} (`)
        expect(docs, `docs: ${b.name}.${k.name}`).toContain(`\`${k.name}\``)
      }
    }
  })
})

describe('the script for published sites', () => {
  // A stand-in for an element: just what the scripts call
  const fakeEl = (tag: string) => {
    const el: Record<string, any> = { tag, style: {}, attrs: {} as Record<string, string>, children: [] as unknown[], handlers: {} as Record<string, () => void> }
    el.setAttribute = (k: string, v: string) => (el.attrs[k] = v)
    el.addEventListener = (type: string, fn: () => void) => (el.handlers[type] = fn)
    el.appendChild = (c: unknown) => el.children.push(c)
    el.removeChild = (c: unknown) => el.children.splice(el.children.indexOf(c), 1)
    el.querySelector = () => null
    el.select = () => {}
    return el
  }
  const run = async (globals: Record<string, unknown>) => {
    const { BLOCKS_JS } = await import('./index.ts')
    const vm = await import('node:vm')
    // A fresh global with nothing but what a page has: no helpers from this build
    vm.runInNewContext(BLOCKS_JS, globals)
  }

  it('is plain text that runs with only document, navigator and setTimeout', async () => {
    const { BLOCKS_JS, CHARTS_JS, COPY_JS } = await import('./index.ts')
    expect(BLOCKS_JS).not.toContain('__name')
    expect(BLOCKS_JS).not.toMatch(/\?\.|\?\?|__[a-zA-Z]+\(/)
    expect(BLOCKS_JS).toContain(CHARTS_JS)
    expect(BLOCKS_JS).toContain(COPY_JS)
    const listening: string[] = []
    const document = { querySelectorAll: () => [], addEventListener: (type: string) => listening.push(type) }
    await run({ document, navigator: {}, setTimeout: () => 0 })
    expect(listening).toEqual(expect.arrayContaining(['click', 'keydown', 'pointermove', 'pointerleave']))
  })

  const copySetup = (navigator: Record<string, unknown>, execCommand: () => boolean) => {
    // A bare block: the script puts it in a frame that holds Copy, so Copy doesn't scroll with the code
    const article = fakeEl('article')
    article.insertBefore = (c: unknown) => article.children.push(c)
    const pre = fakeEl('pre')
    pre.parentNode = article
    const code = { ...fakeEl('code'), parentNode: pre, textContent: 'ls -la' }
    const body = fakeEl('body')
    const copied: string[] = []
    const timers: (() => void)[] = []
    const document = {
      body,
      querySelectorAll: (sel: string) => (sel === 'pre > code' ? [code] : []),
      addEventListener: () => {},
      createElement: fakeEl,
      execCommand: () => {
        const ok = execCommand()
        if (ok) copied.push(body.children[0].value)
        return ok
      },
    }
    const btn = () => {
      const frame = article.children[0]
      expect(frame.className).toBe('hb-pre')
      expect(frame.children[0]).toBe(pre)
      return frame.children[1]
    }
    return { btn, body, copied, timers, globals: { document, navigator, setTimeout: (fn: () => void) => timers.push(fn) } }
  }
  const settle = () =>
    new Promise((r) => {
      setTimeout(r, 0)
    })

  it('copies code on plain http, where there is no navigator.clipboard', async () => {
    const s = copySetup({}, () => true)
    await run(s.globals)
    const button = s.btn()
    expect(button.textContent).toBe('Copy')
    button.handlers.click()
    await settle()
    expect(s.copied).toEqual(['ls -la'])
    expect(button.textContent).toBe('Copied')
    // The hidden field is gone again, and the label goes back
    expect(s.body.children).toEqual([])
    s.timers.forEach((fn) => fn())
    expect(button.textContent).toBe('Copy')
  })

  it('uses navigator.clipboard when it is there, and falls back when it refuses', async () => {
    const written: string[] = []
    const ok = copySetup({ clipboard: { writeText: (t: string) => (written.push(t), Promise.resolve()) } }, () => false)
    await run(ok.globals)
    ok.btn().handlers.click()
    await settle()
    expect(written).toEqual(['ls -la'])
    expect(ok.btn().textContent).toBe('Copied')

    const refused = copySetup({ clipboard: { writeText: () => Promise.reject(new Error('no')) } }, () => true)
    await run(refused.globals)
    refused.btn().handlers.click()
    await settle()
    expect(refused.copied).toEqual(['ls -la'])
    expect(refused.btn().textContent).toBe('Copied')
  })

  it('says so when nothing can copy', async () => {
    const s = copySetup({}, () => false)
    await run(s.globals)
    s.btn().handlers.click()
    await settle()
    expect(s.btn().textContent).toBe('Could not copy')
  })
})

describe('block styles', () => {
  it('use tokens, with raw colors only in the chart palette and the video player', async () => {
    const { BLOCKS_CSS } = await import('./index.ts')
    // A video's picture sits on black whatever the theme, like any player
    const chrome = BLOCKS_CSS.replace(/--hb-(c\d|video-[\w-]+): [^;]+;/g, '')
    expect(chrome).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/i)
  })
})

describe('docs blocks', () => {
  it('reads settings above the first tab or step: sync, open and start', () => {
    const two = 'tab: Mac\nbrew\ntab: Linux\napt'
    // By default, blocks with the same tab names switch together
    expect(renderBlock('tabs', two, ctx)).toContain('data-hb-sync="Mac|Linux"')
    expect(renderBlock('tabs', `sync: off\n${two}`, ctx)).not.toContain('data-hb-sync')
    expect(renderBlock('tabs', `sync: pm\n${two}`, ctx)).toContain('data-hb-sync="pm"')
    const opened = renderBlock('tabs', `open: linux\n\n${two}`, ctx)
    expect(opened).toContain('aria-selected="false" tabindex="-1">Mac<')
    expect(opened).toContain('aria-selected="true" tabindex="0">Linux<')
    expect(parseBlock('tabs', `sync: off\n${two}`).diagnostics).toEqual([])
    expect(parseBlock('tabs', `open: BSD\n${two}`).diagnostics[0]?.message).toBe('No tab is called "BSD". Tabs here: Mac, Linux')
    expect(parseBlock('tabs', `colour: red\n${two}`).diagnostics[0]?.severity).toBe('warning')
    // Text above the first tab is still a mistake, not a setting
    expect(parseBlock('tabs', `Some words\n${two}`).diagnostics[0]?.message).toBe('Start each tab with a "tab: Name" line')
    const steps = renderBlock('steps', 'start: 4\nstep: Deploy\nPush it.', ctx)
    expect(steps).toContain('<ol class="hb-steps" start="4">')
    expect(steps).toContain('<span class="hb-step-n" aria-hidden="true">4</span>')
    expect(componentGuide(['tabs'])).toContain('- sync (text): Which tabs switch together')
  })

  it('shows `code` in a step title as code, and lists the title without the marks', () => {
    const seen: string[] = []
    const html = renderBlock('steps', 'step: Option A: `tsconfig.json` <paths>', { ...ctx, heading: (text: string) => (seen.push(text), { id: 'a', level: 3 }) })
    expect(html).toContain('<h3 class="hb-step-title" id="a">Option A: <code>tsconfig.json</code> &lt;paths&gt;</h3>')
    expect(seen).toEqual(['Option A: tsconfig.json <paths>'])
  })

  it("warns about a column word that isn't a width, and about a fifth column", () => {
    expect(parseBlock('columns', 'column: Left\na').diagnostics[0]!.message).toContain('takes a width')
    const five = parseBlock('columns', Array.from({ length: 5 }, (_, i) => `column:\n${i}`).join('\n'))
    expect(five.diagnostics.map((d) => d.line)).toEqual([8])
    expect(renderBlock('columns', Array.from({ length: 5 }, (_, i) => `column:\n${i}`).join('\n'), ctx).match(/class="hb-column"/g)).toHaveLength(4)
  })

  it('keeps a "step:" line inside a code block as code', () => {
    const p = parseBlock('steps', 'step: Configure\n```yaml\nstep: not a step\n```\nstep: Done\n')
    expect(p.tabs.map((t) => t.title)).toEqual(['Configure', 'Done'])
    expect(p.tabs[0]!.body).toContain('step: not a step')
  })

  it('suggests step: in a steps block', () => {
    expect(labels('steps', 'st|')).toEqual(['step:', 'start'])
  })

  it('draws linked cards and checks cols', () => {
    const html = renderBlock('cards', 'cols: 3\nitems:\n  - title: Start\n    text: The basics\n    link: "[[Start]]"\n  - title: Site\n    link: https://example.com\n  - title: Plain\n', ctx)
    expect(html).toContain('style="--hb-cols:3"')
    expect(html).toContain('<a class="hb-card" href="/start">')
    expect(html).toContain('href="https://example.com" rel="noopener noreferrer"')
    expect(html).toContain('<div class="hb-card"><span class="hb-card-title">Plain</span></div>')
    expect(parseBlock('cards', 'cols: 9\nitems:\n  - title: A\n').diagnostics[0]!.message).toBe('"cols" should be 1 to 4')
    expect(parseBlock('cards', 'cols: 2\n').diagnostics[0]!.message).toBe('A cards needs "items"')
  })

  it('shows tabs of code only as one code group', () => {
    const md = (t: string) => (t.startsWith('```') ? '<pre><code>x</code></pre>' : `<p>${t}</p>`)
    const group = renderBlock('tabs', 'tab: npm\n```sh\nnpm i\n```\ntab: pnpm\n```sh\npnpm add\n```\n', { ...ctx, markdown: md })
    expect(group).toContain('class="hb-tabs hb-codegroup"')
    const mixed = renderBlock('tabs', 'tab: npm\n```sh\nnpm i\n```\ntab: Notes\nSome text\n', { ...ctx, markdown: md })
    expect(mixed).not.toContain('hb-codegroup')
    // Steps are a block, not code
    const steps = renderBlock('tabs', 'tab: Command\n```sh\nnpm i\n```\ntab: Manual\n````steps\nstep: One\n````\n', { ...ctx, markdown: md })
    expect(steps).not.toContain('hb-codegroup')
  })

  it('keeps a file name in a code group when it says more than the tab', () => {
    const md = (t: string) => `<figure class="code"><figcaption class="code-title">${/```\w+ (\S+)/.exec(t)![1]}</figcaption><pre><code>x</code></pre></figure>`
    const html = renderBlock('tabs', 'tab: TypeScript\n```tsx app/page.tsx\na\n```\ntab: b.js\n```js b.js\nb\n```\n', { ...ctx, markdown: md })
    expect(html).toContain('<figcaption class="code-title">app/page.tsx</figcaption>')
    expect(html).not.toContain('<figcaption class="code-title">b.js</figcaption>')
  })

  it('draws a file tree from a list, with folders, marks and notes', () => {
    const html = renderBlock('files', '- src/\n  - components/\n    - **button.tsx** # the one you add\n  - app.tsx\n- package.json\n', ctx)
    expect(html).toContain('<li><details open><summary>')
    expect(html).toContain('<span class="hb-files-name hb-files-mark">button.tsx</span><span class="hb-files-note">the one you add</span>')
    expect(html.indexOf('>app.tsx<')).toBeGreaterThan(html.indexOf('>button.tsx<'))
    expect(html.indexOf('>package.json<')).toBeGreaterThan(html.lastIndexOf('</details>'))
    expect(renderBlock('files', '<b>x</b>', ctx)).toContain('hb-error')
    expect(renderBlock('files', '- <img src=x onerror=alert(1)>', ctx)).toContain('&lt;img')
  })
})

describe('demo', () => {
  const framed: RenderContext = { ...ctx, frame: (src) => `/frames/${src}` }
  it('marks a frame that takes its page height with data-fit', () => {
    expect(renderBlock('demo', 'src: "[[d/index.html]]"\nfit: true\nheight: 500\n', framed)).toContain('<iframe data-hb-demo data-fit src="/frames/d/index.html"')
    expect(renderBlock('demo', 'src: "[[d/index.html]]"\n', framed)).not.toContain('data-fit')
  })
})

describe('agent prompt', () => {
  const src = 'title: Set up with your agent\ncommand: npm i ridge\nprompt: |\n  Set up Ridge. Read https://ridge.dev/llms.txt first.\n'
  it('draws the command, the prompt and links that open it in each app', () => {
    const html = renderBlock('prompt', src, { ...ctx, markdown: (t) => `<pre>${t}</pre>` })
    expect(html).toContain('<p class="hb-prompt-title">Set up with your agent</p>')
    expect(html).toContain('```sh\nnpm i ridge\n```')
    expect(html).toContain('```text wrap\nSet up Ridge. Read https://ridge.dev/llms.txt first.\n```')
    expect(html).toContain('href="claude-cli://open?q=Set%20up%20Ridge.')
    expect(html).toContain('>Codex</a>')
    expect(html).toContain('href="cursor://anysphere.cursor-deeplink/prompt?text=')
    expect(html).not.toContain('chatgpt')
  })
  it('opens only the apps it names, and marks web ones as not hidden on phones', () => {
    const html = renderBlock('prompt', 'prompt: hi\napps: [chatgpt, claude-code]', ctx)
    expect(html.indexOf('ChatGPT')).toBeLessThan(html.indexOf('Claude Code'))
    expect(html).toContain('class="hb-prompt-link" href="https://chatgpt.com/?prompt=hi" rel="noopener noreferrer"')
    expect(html).toContain('class="hb-prompt-link hb-prompt-app" href="claude-cli://open?q=hi"')
  })
  it('uses a fence longer than any backticks in the prompt', () => {
    expect(renderBlock('prompt', 'prompt: |\n  run ```npm test```\n', { ...ctx, markdown: (t) => t })).toContain('````text wrap\nrun ```npm test```\n````')
  })
  it('warns about unknown apps and leaves out links too long for their app', () => {
    expect(parseBlock('prompt', 'prompt: hi\napps: [claude-code, gemini]').diagnostics).toEqual([
      { line: 1, message: '"gemini" isn\'t an app the prompt can open. Use claude-code, codex, cursor, claude, chatgpt', severity: 'warning' },
    ])
    const long = `prompt: ${'word '.repeat(1400)}\napps: [cursor, claude-code]`
    expect(parseBlock('prompt', long).diagnostics.map((d) => d.message)).toEqual([expect.stringContaining('too long for a link to Cursor,')])
    const html = renderBlock('prompt', long, ctx)
    expect(html).not.toContain('cursor://')
    expect(html).toContain('claude-cli://')
  })
  it('needs a prompt', () => {
    expect(parseBlock('prompt', 'title: x').diagnostics[0]?.message).toBe('A prompt for agents needs "prompt"')
  })
})

describe('frameCsp', () => {
  const site = "default-src 'none'; script-src 'self' 'inline-speculation-rules'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'self'"
  it('lets the site frame its demo, sandboxes it and names the origin for every fetch directive', () => {
    expect(frameCsp(site, 'https://a.example')).toBe(
      "default-src 'none'; script-src 'self' https://a.example 'inline-speculation-rules'; style-src 'self' https://a.example 'unsafe-inline'; frame-ancestors 'self'; base-uri 'self'; sandbox allow-scripts allow-forms",
    )
  })
  it('keeps a sandbox the policy already has, and works without an origin', () => {
    expect(frameCsp(`${site}; sandbox allow-scripts`, 'https://a.example').match(/sandbox/g)).toHaveLength(1)
    expect(frameCsp(site)).not.toContain('https://')
  })
})
