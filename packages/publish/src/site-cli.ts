#!/usr/bin/env -S npx tsx
// hatch-site: see a vault's site and start a look from a live one.
//   hatch-site preview <vault folder> [--port 4321]   build the site, serve it on localhost, rebuild on every change
//   hatch-site build <vault folder> [--out site] [--url https://…] [--cloudflare-analytics]   write the site to a folder for any static host
//   hatch-site measure <url> [--json]                  measure a live page and print a starting style for site.json
import { watch } from 'node:fs'
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve } from 'node:path'
import { Vault } from '@hatch/vault'
import { NodeFileSystem } from '@hatch/vault/node'
import { readSiteConfig } from './config.ts'
import { gitTimes } from './gitTimes.ts'
import { createBuildCache } from './renderCache.ts'
import type { CardRaster } from './socialCards.ts'
import { type ImageSizer, IMAGE_WIDTHS } from './fingerprint.ts'
import { buildSite } from './site.ts'
import { checkStyle } from './siteStyle.ts'
import { pageHeaders, staticHeaders } from './staticHost.ts'
import { siteWorker } from './liveSite.ts'
import { viewsRoutes } from './viewCounts.ts'
import { type Measured, styleFromMeasure } from './styleMeasure.ts'

const args = process.argv.slice(2)
const flag = (name: string) => ((i) => (i >= 0 ? args[i + 1] : undefined))(args.indexOf(name))
const [command, target] = args
const USAGE =
  'Usage: hatch-site preview <vault folder> [--port 4321]\n       hatch-site build <vault folder> [--out site] [--url https://…] [--cloudflare-analytics]\n       hatch-site measure <url> [--json]'

const TYPES: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  json: 'application/json',
  xml: 'application/xml',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  svg: 'image/svg+xml',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  woff2: 'font/woff2',
  woff: 'font/woff',
  mp4: 'video/mp4',
}

async function preview(dir: string) {
  const vault = await Vault.open(new NodeFileSystem(dir))
  let files: ReadonlyMap<string, Uint8Array> = new Map()
  // Builds can overlap while files change: only the newest one's files are served
  let latest = 0
  // Rebuilds reuse the pages of notes that didn't change
  const cache = createBuildCache()
  const build = async () => {
    const run = ++latest
    await vault.syncFromDisk()
    const config = await readSiteConfig(vault)
    if (!config) return console.error('This vault has no .hatch/site.json yet. Set up the site in Publish first.')
    try {
      // Last updated: each note's last commit, when the vault is in Git
      const changedAt = config.lastUpdated || config.url ? await gitTimes(dir) : null
      const site = await buildSite(vault, config, { cache, ...(changedAt ? { changedAt } : {}) })
      if (run !== latest) return
      files = site.files
      const problems = [...new Set([...site.warnings, ...(config.style || config.template ? checkStyle(config.template, config.style ?? {}) : [])])]
      console.log(`Built ${site.files.size} files${problems.length ? `, ${problems.length} to look at:\n${problems.map((p) => `  - ${p}`).join('\n')}` : '.'}`)
    } catch (e) {
      console.error(`The site didn't build: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  await build()
  // Every change in the vault rebuilds, a moment after the last one
  let timer: ReturnType<typeof setTimeout> | undefined
  watch(dir, { recursive: true }, (_e, name) => {
    if (name && /(^|[\\/])(\.git|node_modules)([\\/]|$)/.test(String(name))) return
    clearTimeout(timer)
    timer = setTimeout(() => void build(), 200)
  })
  const port = Number(flag('--port') ?? 4321)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return console.error('--port takes a number from 1 to 65535, like 4321.')
  createServer((req, res) => {
    let path: string
    try {
      path = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname).replace(/^\/+/, '')
    } catch {
      res.writeHead(400).end('That address isn’t valid.')
      return
    }
    // Clean addresses: about/ is about/index.html
    if (path && !path.endsWith('/') && files.has(`${path}/index.html`)) {
      res.writeHead(301, { location: `/${path}/` }).end()
      return
    }
    const hit = [path, `${path}index.html`].find((p) => p && files.has(p))
    const body = hit ? files.get(hit)! : files.get('404.html')
    res.writeHead(hit ? 200 : 404, { 'content-type': TYPES[(hit ?? '404.html').split('.').pop()!.toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body ?? 'Not found')
  }).listen(port, '127.0.0.1', () => console.log(`Serving at http://localhost:${port}/ (only this computer). Changes rebuild the site; reload the page to see them.`))
}

/**
 * Write the built site to a folder, with a `_headers` file for Cloudflare
 * Pages and Netlify. --url sets the public address (canonical links, feed,
 * sitemap) for this build without changing site.json.
 */
async function buildTo(dir: string) {
  const vault = await Vault.open(new NodeFileSystem(dir))
  const config = await readSiteConfig(vault)
  if (!config) return fail('This vault has no .hatch/site.json yet. Set up the site in Publish first.')
  const url = flag('--url')
  if (url !== undefined && !/^https?:\/\/[^/\s]+/i.test(url)) return fail('--url needs a full address, like https://notes.example.com/')
  const out = resolve(dir, flag('--out') ?? 'site')
  // The folder is replaced whole, so never let it be the vault or hold it
  const up = relative(out, dir)
  if (!up || !up.startsWith('..')) return fail(`--out ${out} holds the vault. Pick a folder inside it or elsewhere, like ${join(dir, 'site')}`)
  // Replace only an earlier build, never a folder of notes
  const before = await readdir(out).catch((): string[] => [])
  if (before.length && !before.includes('index.html')) return fail(`${out} has files and isn't a built site. Pick an empty folder.`)
  const conf = url ? { ...config, url: url.replace(/\/?$/, '/') } : config
  // Link preview pictures are drawn in a browser: Playwright's, when it's installed
  // and so are the smaller copies of pictures that phones download
  const tools = await browserTools()
  const wantCards = !!conf.url && conf.cards !== false && (conf.kind === 'blog' || conf.kind === 'portfolio')
  const cards = wantCards ? tools : null
  if (!tools)
    console.log(
      `No ${wantCards ? 'link preview pictures or ' : ''}phone-sized copies of pictures: making them needs Playwright (npm i -g playwright) and Chromium (npx playwright install chromium) or Google Chrome.`,
    )
  let site: Awaited<ReturnType<typeof buildSite>>
  try {
    // Keys for live components come from the environment, never the vault (HATCH_DATA_... only)
    const dataToken = (name: string) => (/^HATCH_DATA_[A-Z0-9_]+$/.test(name) ? (process.env[name] ?? null) : null)
    // A host's fresh clone gives every file the clone's time: each note's last commit says when it changed
    const changedAt = conf.lastUpdated || conf.url ? await gitTimes(dir) : null
    site = await buildSite(vault, conf, { dataToken, firstPaint: true, ...(changedAt ? { changedAt } : {}), ...(cards ? { cards: cards.raster } : {}), ...(tools ? { images: tools.images } : {}) })
  } finally {
    await tools?.close()
  }
  await rm(out, { recursive: true, force: true })
  const files = new Map(site.files)
  // Demo frames name the site's origin in their policy, or Safari draws them blank (frameCsp)
  const origin = conf.url && URL.canParse(conf.url) ? new URL(conf.url).origin : undefined
  if (!origin && [...site.files.keys()].some((p) => p.startsWith('frames/'))) console.log('This site has demos but no address: set url in .hatch/site.json (or pass --url) so they load in Safari.')
  const hostOpts = { cloudflareAnalytics: args.includes('--cloudflare-analytics'), connect: site.connect, ...(origin ? { origin } : {}) }
  if (!files.has('_headers')) files.set('_headers', new TextEncoder().encode(staticHeaders(site.files.keys(), hostOpts)))
  // View counts on a static host: a worker Cloudflare Pages runs in front of the pages fills them in (docs/view-counts.md)
  const views = !conf.hosted && [...site.files].some(([p, d]) => p.endsWith('.html') && new TextDecoder().decode(d).includes('data-views="'))
  // Live components on a static host: the same worker draws them again with current values (docs/components.md, Live data)
  if ((views || site.live) && !files.has('_worker.js')) {
    files.set('_worker.js', new TextEncoder().encode(siteWorker({ views, ...(site.live ? { live: site.live } : {}), headers: pageHeaders(hostOpts) })))
    files.set('_routes.json', new TextEncoder().encode(viewsRoutes(site.files.keys())))
  }
  for (const [path, data] of files) {
    const to = join(out, path)
    await mkdir(dirname(to), { recursive: true })
    await writeFile(to, data)
  }
  if (site.live) console.log('Live components: on Cloudflare Pages, the worker keeps their values current. Elsewhere they show the values from this build.')
  if (views) console.log('View counts: on Cloudflare Pages, bind a D1 database to the project as VIEWS (docs/view-counts.md). Elsewhere the counts stay empty.')
  const problems = [...new Set([...site.warnings, ...(config.style || config.template ? checkStyle(config.template, config.style ?? {}) : [])])]
  console.log(`Wrote ${files.size} files to ${out}${problems.length ? `, ${problems.length} to look at:\n${problems.map((p) => `  - ${p}`).join('\n')}` : '.'}`)
}

type Page = { goto(u: string, o: object): Promise<unknown>; evaluate<T>(js: string): Promise<T>; setContent(html: string): Promise<void>; screenshot(o: object): Promise<Uint8Array> }
type Browser = { newPage(o: object): Promise<Page>; close(): Promise<void> }

/** Playwright's Chromium, else the computer's own Chrome (Playwright drives it too), or null when neither is there */
async function launchBrowser(): Promise<Browser | null> {
  let chromium: { launch(o?: object): Promise<Browser> }
  try {
    // Hatch's own, a global install (require reads NODE_PATH), or the site project's (its package.json lists it)
    const load = (from: string) => createRequire(from)('playwright') as { chromium: typeof chromium }
    try {
      ;({ chromium } = load(import.meta.url))
    } catch {
      ;({ chromium } = load(join(process.cwd(), 'package.json')))
    }
  } catch {
    return null
  }
  for (const opts of [{}, { channel: 'chrome' }]) {
    try {
      return await chromium.launch(opts)
    } catch {
      // Not downloaded: try the next
    }
  }
  return null
}

/**
 * A headless browser's drawing for the build: link preview cards (SVG) as PNG,
 * and smaller WebP copies of pictures, made the way the app makes them (images.ts in @hatch/app)
 */
async function browserTools(): Promise<{ raster: CardRaster; images: ImageSizer; close(): Promise<void> } | null> {
  const browser = await launchBrowser()
  if (!browser) return null
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
  const raster: CardRaster = async (svg, width, height) => {
    await page.setContent(`<!doctype html><style>html,body{margin:0}svg{display:block}</style>${svg}`)
    return page.screenshot({ type: 'png', clip: { x: 0, y: 0, width, height } })
  }
  const shrink = await browser.newPage({ viewport: { width: 100, height: 100 } })
  const images: ImageSizer = async (data, type) => {
    const out = await shrink.evaluate<{ width: number; height: number; variants: { width: number; b64: string }[] } | null>(
      `(${SHRINK})(${JSON.stringify(Buffer.from(data).toString('base64'))}, ${JSON.stringify(type)}, ${JSON.stringify(IMAGE_WIDTHS)})`,
    )
    if (!out) return null
    return { width: out.width, height: out.height, variants: out.variants.map((v) => ({ width: v.width, type: 'image/webp', data: new Uint8Array(Buffer.from(v.b64, 'base64')) })) }
  }
  return { raster, images, close: () => browser.close() }
}

/** In the browser: a picture's size and WebP copies at each width below its own. A string, so it runs as is */
const SHRINK = `async (b64, type, widths) => {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  let bitmap
  try { bitmap = await createImageBitmap(new Blob([bytes], { type })) } catch { return null }
  const { width, height } = bitmap
  const variants = []
  for (const w of widths.filter((x) => x < width)) {
    const canvas = new OffscreenCanvas(w, Math.round((height * w) / width))
    const ctx = canvas.getContext('2d')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 })
    if (blob.type !== 'image/webp') return { width, height, variants: [] }
    const buf = new Uint8Array(await blob.arrayBuffer())
    let s = ''
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000))
    variants.push({ width: w, b64: btoa(s) })
  }
  bitmap.close()
  return { width, height, variants }
}`

function fail(message: string) {
  console.error(message)
  process.exitCode = 1
}

/** Read in the page: its colors, text, column, headings and header. A string, so it runs as is in the browser */
const MEASURE = `(() => {
  const cs = (el) => getComputedStyle(el)
  const ps = [...document.querySelectorAll('main p, article p, p')].filter((p) => p.textContent.trim().length > 40 && p.getBoundingClientRect().width > 0)
  // The usual paragraph, not an intro set bigger: the most common size wins
  const sizes = new Map()
  for (const p of ps) sizes.set(cs(p).fontSize, (sizes.get(cs(p).fontSize) || 0) + p.textContent.length)
  const common = [...sizes].sort((a, b) => b[1] - a[1])[0]
  const body = (common && ps.find((p) => cs(p).fontSize === common[0])) || document.body
  // The column is what wrapped paragraphs fill: a one-line intro or a card's line says nothing about it. The middle one, so a wide band can't win
  const lineOf = (p) => (cs(p).lineHeight === 'normal' ? parseFloat(cs(p).fontSize) * 1.2 : parseFloat(cs(p).lineHeight))
  const wrapped = ps.filter((p) => p.getBoundingClientRect().height >= lineOf(p) * 1.8)
  const rects = (wrapped.length ? wrapped : ps).slice(0, 24).map((p) => p.getBoundingClientRect())
  const lefts = rects.map((r) => r.left).sort((a, b) => a - b)
  const widths = rects.map((r) => r.width).sort((a, b) => a - b)
  const head = (sel) => { const h = document.querySelector(sel); return h ? { size: parseFloat(cs(h).fontSize), weight: Number(cs(h).fontWeight) } : null }
  const a = [...document.querySelectorAll('main a, article a, p a')].find((x) => x.textContent.trim())
  let bg = cs(document.body).backgroundColor
  if (/rgba\\(0, 0, 0, 0\\)|transparent/.test(bg)) bg = cs(document.documentElement).backgroundColor
  if (/rgba\\(0, 0, 0, 0\\)|transparent/.test(bg)) bg = 'rgb(255, 255, 255)'
  const top = document.querySelector('header')
  return {
    viewport: innerWidth,
    bg,
    text: cs(document.body).color,
    link: a ? cs(a).color : null,
    linkUnderline: a ? cs(a).textDecorationLine.includes('underline') : false,
    bodyFamily: cs(body).fontFamily,
    bodySize: parseFloat(cs(body).fontSize),
    bodyLine: cs(body).lineHeight === 'normal' ? parseFloat(cs(body).fontSize) * 1.2 : parseFloat(cs(body).lineHeight),
    colLeft: lefts.length ? lefts[Math.floor(lefts.length / 2)] : 0,
    colWidth: widths.length ? widths[Math.floor(widths.length / 2)] : innerWidth,
    colGuess: !wrapped.length,
    h1: head('main h1, article h1, h1'),
    h2: head('main h2, article h2, h2'),
    headerSticky: !!top && /sticky|fixed/.test(cs(top).position),
  }
})()`

async function measure(url: string) {
  if (!/^https?:\/\//i.test(url)) return console.error('Give a full web address, like https://example.com/')
  const browser = await launchBrowser()
  if (!browser) return console.error('Measuring opens the page in a browser, which needs Playwright: npm i -g playwright && npx playwright install chromium')
  try {
    const read = async (colorScheme: 'light' | 'dark') => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme })
      await page.goto(url, { waitUntil: 'networkidle', timeout: 30_000 })
      return page.evaluate<Measured>(MEASURE)
    }
    let light: Measured
    let dark: Measured
    try {
      light = await read('light')
      dark = await read('dark')
    } catch (e) {
      return console.error(`Couldn't open ${url}: ${e instanceof Error ? e.message.split('\n')[0] : String(e)}`)
    }
    const m: Measured = { ...light, ...(dark.bg !== light.bg ? { dark: { bg: dark.bg, text: dark.text, link: dark.link } } : {}) }
    const { style, notes } = styleFromMeasure(m)
    if (args.includes('--json')) return console.log(JSON.stringify({ measured: m, style, notes }, null, 2))
    console.log(`A starting style for ${url}. Put it in .hatch/site.json as "style", then change what's left by eye:\n`)
    console.log(JSON.stringify(style, null, 2))
    if (notes.length) console.log(`\nNot carried over:\n${notes.map((n) => `  - ${n}`).join('\n')}`)
  } finally {
    await browser.close()
  }
}

if (command === 'preview' && target) await preview(resolve(target))
else if (command === 'build' && target) await buildTo(resolve(target))
else if (command === 'measure' && target) await measure(target)
else {
  console.error(USAGE)
  process.exit(1)
}
