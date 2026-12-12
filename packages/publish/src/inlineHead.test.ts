import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { firstPictureFirst, INLINE_SCRIPT_HASHES, inlineHead, THEME_JS } from './inlineHead.ts'
import { SITE_CSP } from './staticHost.ts'
import { speculationRules } from './templates.ts'

const hashOf = (js: string) => `'sha256-${createHash('sha256').update(js).digest('base64')}'`
const enc = new TextEncoder()
const dec = new TextDecoder()

describe('inlineHead', () => {
  it('lets the inline scripts run under every site policy', () => {
    const rules = /<script type="speculationrules">([\s\S]*)<\/script>/.exec(speculationRules())![1]!
    expect(INLINE_SCRIPT_HASHES).toBe(`${hashOf(THEME_JS)} ${hashOf(rules)}`)
    expect(SITE_CSP).toContain(INLINE_SCRIPT_HASHES)
    // Hatch's own server sends its own copy of the policy
    expect(readFileSync(new URL('../../../apps/server/src/sites.ts', import.meta.url), 'utf8')).toContain(INLINE_SCRIPT_HASHES)
  })

  it('puts the style sheet and the light or dark pick in the page, so the first paint waits on nothing', () => {
    const page = (up: string) => `<html><head><script src="${up}mode.98ac7a4ac8.js"></script>\n<link rel="stylesheet" href="${up}site.1f8359b99f.css"></head><body><main></main></body></html>`
    const files = new Map([
      ['site.1f8359b99f.css', enc.encode('@font-face{src:url("assets/f.0123456789.woff2")}a{color:red}/* </style> */')],
      ['index.html', enc.encode(page(''))],
      ['posts/a/index.html', enc.encode(page('../../'))],
      ['frames/demo/index.html', enc.encode(page('../../'))],
    ])
    inlineHead(files, { deferMode: true })
    const deep = dec.decode(files.get('posts/a/index.html'))
    expect(deep).toContain(`<script>${THEME_JS}</script>\n<script src="../../mode.98ac7a4ac8.js" defer></script>`)
    // Fonts the sheet names are found from the page's own folder
    expect(deep).toContain('url("../../assets/f.0123456789.woff2")')
    expect(deep).toContain('<\\/style>')
    expect(deep).not.toContain('<link rel="stylesheet"')
    expect(dec.decode(files.get('index.html'))).toContain('url("assets/f.0123456789.woff2")')
    // Demo frames are their own pages, and the sheet stays for anything that links it
    expect(dec.decode(files.get('frames/demo/index.html'))).toBe(page('../../'))
    expect(files.has('site.1f8359b99f.css')).toBe(true)
  })

  it('leaves mode.js blocking where it does more before the page draws', () => {
    const files = new Map([['index.html', enc.encode('<head><script src="mode.98ac7a4ac8.js"></script></head>')]])
    inlineHead(files, { deferMode: false })
    expect(dec.decode(files.get('index.html'))).toBe('<head><script src="mode.98ac7a4ac8.js"></script></head>')
  })
})

describe('firstPictureFirst', () => {
  const img = '<img alt="" loading="lazy" src="a.webp">'
  it('loads a picture near the top right away, and only the first', () => {
    const out = firstPictureFirst(`<header><img loading="lazy" src="logo.png"></header><main><h1>About</h1><p>Short.</p>${img}${img}</main>`)
    expect(out).toContain('<header><img loading="lazy" src="logo.png">')
    expect(out).toContain('<img alt="" fetchpriority="high" src="a.webp"><img alt="" loading="lazy"')
  })
  it('leaves a picture far down the page to load when it is reached', () => {
    const html = `<main><p>${'word '.repeat(200)}</p>${img}</main>`
    expect(firstPictureFirst(html)).toBe(html)
  })
})
