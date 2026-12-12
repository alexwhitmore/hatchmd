import { highlightHtml } from '@hatch/highlight'
import type { YamlMap, YamlValue } from '@hatch/yaml'
import { columnShare, MAX_COLUMNS, parseBlock, sameTab, type Tab } from './check.ts'
import { customPart, drawCustom } from './custom.ts'
import { type BlockDef, blockDef, formAlign } from './defs.ts'
import { axisTexts, CHART_BUCKETS, dateLabels, labelWidth } from './axisLabels.ts'
import { chartData, type DataValues, LIVE_CLOSE, liveOpen } from './liveData.ts'
import type { PageNode } from './pageTree.ts'
import { DEFAULT_PROMPT_APPS, promptApp } from './promptLinks.ts'
import { esc } from './shared.ts'
import { sketchMarkup } from './sketchParse.ts'

/** What `renderBlock` needs from the host, so the same code draws in the editor and on published sites. */
export interface RenderContext {
  /** A [[note]] or relative link: its URL, or null when it can't be linked */
  link(target: string): string | null
  /** Markdown to HTML, for tab bodies. With `outline`, its headings join the page's contents */
  markdown(text: string, outline?: boolean): string
  /** The note's headings, for a table of contents */
  headings: { level: number; text: string; id: string }[]
  /** A unique prefix for ids in this block */
  id: string
  /** Adds a title to the page's contents (a step's title) and gives back its id and heading level. Without it, nothing joins */
  heading?(text: string): { id: string; level: number }
  /** The real form, on a published site. Without it, forms show as a preview */
  form?(src: string): string | null
  /**
   * A picture named in a custom component (a vault path or [[name]], without the brackets): its URL, or null.
   * Without it, only web addresses show
   */
  asset?(src: string): string | null
  /** A page a demo frames: its URL on the site, with the files beside it published too. Without it, demos say where they show */
  frame?(src: string): string | null
  /** Today, for the parts of a date in a custom component. Defaults to now */
  now?: Date
  /** The notes a page tree lists: `folder` as written in the block (empty for the note's own folder). A string is a problem to show. Without it, the tree says where it shows */
  pages?(folder: string, depth: number): PageNode[] | string
  /** Values for a custom component's live data, by address (see liveData.ts). Without it, components show what they show before values arrive */
  data?(url: string, spec: import('./liveData.ts').DataSpec): import('./liveData.ts').DataValues | import('./liveData.ts').DataProblem | null | undefined
  /** Mark live blocks for a site's worker, which draws them again with newer values */
  live?: boolean
  /** Component buttons with data-hb-action run a plugin's action (the app). Without it they're drawn turned off */
  actions?: boolean
  /** Numbers from a collection, for a chart. A string is a problem to show instead */
  collection?(target: string, o: { view: string | null; x: string | null; y: string | null; aggregate: string | null }): { labels: string[]; series: { title: string; data: number[] }[] } | string
}

const str = (v: YamlValue | undefined) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim())
const num = (v: YamlValue | undefined) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN)

/** A block's HTML. Errors come back as a short message for the reader instead */
export function renderBlock(name: string, src: string, ctx: RenderContext): string {
  const def = blockDef(name)
  if (!def) return ''
  try {
    if (customPart(def)) return custom(def, src, ctx)
    return draw(def.name, def.title, src, ctx)
  } catch (e) {
    return `<div class="hb-error" role="note">${esc(def.title)}: ${esc(e instanceof Error ? e.message : String(e))}</div>`
  }
}

function draw(name: string, title: string, src: string, ctx: RenderContext): string {
  const def = { name, title }
  const p = parseBlock(name, src)
  const errors = p.diagnostics.filter((d) => d.severity === 'error')
  if (errors.length) return `<div class="hb-error" role="note">${esc(def.title)}: ${esc(errors[0]!.message)} (line ${errors[0]!.line + 1})</div>`
  const d = p.data
  switch (def.name) {
    case 'chart': {
      if ((d.url !== undefined && d.url !== null) || (d.source !== undefined && d.source !== null)) {
        const c = chartData(d)
        if (typeof c === 'string') return `<div class="hb-error" role="note">Chart: ${esc(c)}</div>`
        const answer = ctx.data?.(c.url, c.spec)
        const got = answer && 'values' in answer ? answer : answer === null ? null : undefined
        const html = liveChart(d, ctx.id, got) + (answer && 'problem' in answer ? `<p class="hb-live-problem" role="note">${esc(answer.problem)}</p>` : '')
        // A plugin's source is read only in the app: no mark for a site's worker
        return ctx.live && !c.spec.source ? liveOpen({ c: '@chart', v: d, id: ctx.id, l: {}, t: got?.at ?? 0 }) + html + LIVE_CLOSE : html
      }
      if (d.collection === undefined || d.collection === null) return chart(d, ctx.id)
      const target = str(d.collection).replace(/^\[\[|\]\]$/g, '')
      const got = ctx.collection?.(target, { view: str(d.view) || null, x: str(d.x) || null, y: str(d.y) || null, aggregate: str(d.aggregate) || null }) ?? 'Charts from collections show inside Hatch'
      if (typeof got === 'string') return `<div class="hb-error" role="note">Chart: ${esc(got)}</div>`
      return chart({ ...d, labels: got.labels, series: got.series.map((x) => ({ title: x.title, data: x.data })) }, ctx.id)
    }
    case 'progress':
      return progress(d)
    case 'button':
      return button(d, ctx)
    case 'toc':
      return toc(d, ctx)
    case 'posts':
      return postsSlot(d)
    case 'pages':
      return pagesTree(d, ctx)
    case 'tabs':
      return tabs(p.tabs, d, ctx)
    case 'steps':
      return steps(p.tabs, d, ctx)
    case 'columns':
      return columns(p.tabs, ctx)
    case 'demo':
      return demo(d, ctx)
    case 'files':
      return fileTree(p.tabs[0]?.body ?? '')
    case 'sketch':
      return sketchMarkup(p.tabs[0]?.body ?? '', ctx.id)
    case 'preview':
      return preview(p.tabs[0]?.body ?? '', ctx)
    case 'cards':
      return cardGrid(d, ctx)
    case 'prompt':
      return agentPrompt(d, ctx)
    case 'form':
      return ctx.form?.(src) ?? formPreview(d)
  }
  return ''
}

// -- the vault's own components ---------------------------------------------------------

function custom(def: BlockDef, src: string, ctx: RenderContext): string {
  const part = customPart(def)!
  if (part.error) return `<div class="hb-error" role="note">${esc(def.title)}: ${esc(part.error)} (in ${esc(part.file)})</div>`
  const p = parseBlock(def.name, src)
  const errors = p.diagnostics.filter((d) => d.severity === 'error')
  if (errors.length) return `<div class="hb-error" role="note">${esc(def.title)}: ${esc(errors[0]!.message)} (line ${errors[0]!.line + 1})</div>`
  return drawCustom(def, p.data, {
    id: ctx.id,
    link: (raw) => linkUrl(raw, ctx),
    asset: (raw) => {
      const t = raw
        .trim()
        .replace(/^!?\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/, '$1')
        .trim()
      if (/^(https?:|data:)/i.test(t)) return t
      if (/^[a-z][\w+.-]*:/i.test(t) || !t) return null
      return ctx.asset?.(t) ?? null
    },
    ...(ctx.now ? { now: ctx.now } : {}),
    ...(ctx.data ? { data: ctx.data } : {}),
    ...(ctx.live ? { live: true } : {}),
    ...(ctx.actions ? { actions: true } : {}),
  })
}

// -- chart ------------------------------------------------------------------------

const COLORS = 8
const color = (i: number) => `var(--hb-c${(i % COLORS) + 1})`
/** The chart palette by name, for `colors: [gray, green]`: --hb-c1 to --hb-c8 in order */
export const CHART_COLORS = ['default', 'blue', 'green', 'yellow', 'purple', 'pink', 'teal', 'gray'] as const

/** How a chart writes its numbers: plain, as money (`format: currency`, `currency: EUR`) or as percents */
type NumberFormat = { kind: 'number' | 'currency' | 'percent'; symbol: string }
function numberFormat(d: YamlMap): NumberFormat {
  const kind = str(d.format) === 'currency' ? 'currency' : str(d.format) === 'percent' ? 'percent' : 'number'
  if (kind !== 'currency') return { kind, symbol: '' }
  const code = /^[a-z]{3}$/i.test(str(d.currency)) ? str(d.currency).toUpperCase() : 'USD'
  try {
    return { kind, symbol: new Intl.NumberFormat('en-US', { style: 'currency', currency: code }).formatToParts(0).find((p) => p.type === 'currency')?.value ?? '$' }
  } catch {
    return { kind, symbol: `${code} ` }
  }
}
/** A number written out in full, for tooltips, values over bars and the table screen readers get: $1,234.50, 40% */
function full(n: number, f: NumberFormat): string {
  if (f.kind === 'number') return fmt(n)
  const abs = Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: f.kind === 'currency' && !Number.isInteger(n) ? 2 : 0 })
  return f.kind === 'percent' ? `${n < 0 ? '−' : ''}${abs}%` : `${n < 0 ? '−' : ''}${f.symbol}${abs}`
}
/** Which palette color each series (or pie slice) takes: its name in `colors`, else the next one */
function seriesColors(d: YamlMap, count: number): number[] {
  const asked = Array.isArray(d.colors) ? d.colors.map((c) => (CHART_COLORS as readonly string[]).indexOf(str(c).toLowerCase())) : []
  return Array.from({ length: count }, (_, i) => ((asked[i] ?? -1) >= 0 ? (asked[i] ?? 0) : i % COLORS))
}

/**
 * A chart whose numbers come from a web address (`url`, see chartData), drawn
 * with the values read for it. Before they arrive it keeps a chart's shape,
 * empty, saying so, so nothing moves when they do. Sites' workers draw it again
 * with newer values
 */
export function liveChart(d: YamlMap, id: string, got: DataValues | null | undefined): string {
  const c = chartData(d)
  if (typeof c === 'string') return `<div class="hb-error" role="note">Chart: ${esc(c)}</div>`
  const v = got?.values ?? {}
  const labels = Array.isArray(v.labels) ? v.labels : []
  const html = chart({ ...d, labels, series: c.titles.map((title, i) => ({ title, data: Array.isArray(v[`s${i}`]) ? v[`s${i}`]! : [] })) }, id)
  return got && labels.length ? html : html.replace(/<\/figure>$/, `<p class="hb-chart-wait">${got === null ? 'The numbers couldn’t be read' : 'Numbers show once loaded'}</p></figure>`)
}

function chart(d: YamlMap, id: string): string {
  // Dates read Dec 1 on the axis and Dec 1, 2026 in the tooltip and table (axisLabels.ts)
  const { axis: short, full: labels } = dateLabels((Array.isArray(d.labels) ? d.labels : []).map(str))
  const series = (Array.isArray(d.series) ? d.series : []).map((s, i) => {
    const m = s && typeof s === 'object' && !Array.isArray(s) ? s : {}
    return { title: str(m.title) || `Series ${i + 1}`, data: labels.map((_, j) => num(Array.isArray(m.data) ? m.data[j] : undefined)).map((n) => (Number.isFinite(n) ? n : 0)) }
  })
  const type = str(d.type)
  const title = str(d.title)
  const f = numberFormat(d)
  const c = seriesColors(d, type === 'pie' ? labels.length : series.length)
  const table = `<div class="hb-sr"><table><caption>${esc(title || 'Chart data')}</caption><thead><tr><th scope="col">Label</th>${series.map((s) => `<th scope="col">${esc(s.title)}</th>`).join('')}</tr></thead><tbody>${labels.map((l, j) => `<tr><th scope="row">${esc(l)}</th>${series.map((s) => `<td>${full(s.data[j]!, f)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
  const legend =
    series.length > 1 || type === 'pie'
      ? `<ul class="hb-legend" aria-hidden="true">${(type === 'pie' ? labels : series.map((s) => s.title)).map((t, i) => `<li><span style="background:${color(c[i]!)}"></span>${esc(t)}</li>`).join('')}</ul>`
      : ''
  const head = title ? `<figcaption class="hb-chart-title">${esc(title)}</figcaption>` : ''
  const kind = type === 'line' ? 'line' : 'bar'
  // Two drawings: the usual one, and a wider one a wide note (width: full) shows instead, so its bars and words keep their size
  const svg =
    type === 'pie'
      ? pie(series[0]?.data ?? [], c)
      : axes(kind, short, series, d.beginAtZero !== false, d.values === true, false, f, c) + axes(kind, short, series, d.beginAtZero !== false, d.values === true, true, f, c)
  const tipData = esc(
    JSON.stringify({
      type: type === 'pie' ? 'pie' : type === 'line' ? 'line' : 'bar',
      labels,
      series,
      ...(Array.isArray(d.colors) ? { c } : {}),
      ...(f.kind === 'number' ? {} : { f: f.kind, sym: f.symbol }),
    }),
  )
  return `<figure class="hb-chart" id="${esc(id)}" data-hb-chart="${tipData}">${head}<div aria-hidden="true">${svg}</div>${legend}${table}</figure>`
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(2))))

/** An axis number short enough for its gutter: 250000 as 250k, 1500000 as 1.5M. On an axis that reaches 10k, all of them in k (2.5k, 5k, 7.5k, 10k) */
const short = (n: number, top: number) => (Math.abs(top) >= 1e6 ? `${Number((n / 1e6).toFixed(2))}M` : Math.abs(top) >= 1e4 ? `${Number((n / 1e3).toFixed(1))}k` : fmt(n))
/** With a format: $250k, −$5k, 40% */
const tick = (n: number, top: number, f: NumberFormat = { kind: 'number', symbol: '' }) =>
  n === 0
    ? f.kind === 'currency'
      ? `${f.symbol}0`
      : f.kind === 'percent'
        ? '0%'
        : '0'
    : f.kind === 'number'
      ? short(n, top)
      : `${n < 0 ? '−' : ''}${f.kind === 'currency' ? f.symbol : ''}${short(Math.abs(n), top)}${f.kind === 'percent' ? '%' : ''}`

/** A grid step of 1, 2 or 5 times a power of ten, at least n */
function niceStep(n: number): number {
  if (!(n > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(n))
  return [1, 2, 5, 10].map((m) => m * p).find((x) => x >= n * (1 - 1e-9))!
}

function niceMax(n: number): number {
  if (n <= 0) return 1
  const p = 10 ** Math.floor(Math.log10(n))
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((x) => x >= n)!
}

function axes(
  kind: 'bar' | 'line',
  labels: string[],
  series: { data: number[] }[],
  zero: boolean,
  values = false,
  wide = false,
  f: NumberFormat = { kind: 'number', symbol: '' },
  c: number[] = [],
): string {
  const W = wide ? 1100 : 600
  const H = wide ? 240 : 260
  // The buckets (ranges of widths, axisLabels.ts) this drawing shows in, and the biggest its words get there
  const mine = (k: number) => CHART_BUCKETS[k]!.box === W
  const big = Math.max(...CHART_BUCKETS.filter((b) => b.box === W).map((b) => b.size))
  // Each label is cut to 12 characters, the last so it ends inside the drawing
  const shown = labels.map((l) => (l.length > 12 ? `${l.slice(0, 11)}…` : l))
  const B = 14 + big
  const T = 10
  const all = series.flatMap((s) => s.data)
  // From the data itself, so a chart of only negative numbers (not from zero) doesn't stretch up to 0
  const max = all.reduce((a, b) => (b > a ? b : a), zero || !all.length ? 0 : all[0]!)
  const min = all.reduce((a, b) => (b < a ? b : a), all.length ? all[0]! : 0)
  // Not from zero: grid lines on round numbers around the data (180k to 260k), not at its exact ends
  // From zero: grid lines a round step apart (2, 4, 6 or 0, 5k, 10k), never quarters like 1.25 or 12.5
  const step = zero ? niceStep(Math.max(Math.abs(max), Math.abs(min)) / 4) : niceMax((max - min) / 4 || Math.abs(max) / 4 || 1)
  const hi = zero ? Math.max(step, Math.ceil(max / step) * step) : Math.ceil(max / step) * step
  const lo = zero ? Math.min(0, Math.floor(min / step) * step) : Math.min(Math.floor(min / step) * step, hi - step)
  const span = hi - lo || 1
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / span)
  const lines = step ? Array.from({ length: Math.round(span / step) + 1 }, (_, i) => lo + step * i) : [0, 0.25, 0.5, 0.75, 1].map((f) => lo + span * f)
  const top = Math.max(Math.abs(hi), Math.abs(lo))
  const tickText = (v: number) => tick(Math.round(v * 100) / 100, top, f)
  // The gutter fits the widest axis number at its biggest, so none runs off the left edge
  const L = Math.ceil(Math.max(44, 6 + 4 + Math.max(...lines.map((v) => labelWidth(tickText(v), big)))))
  // Room on the right for the last label's second half, so it ends inside the drawing
  const last = shown.at(-1) ?? ''
  const halfBand = (W - L) / Math.max(1, labels.length) / 2
  const R = Math.ceil(Math.max(0, Math.min(W / 6, labelWidth(last, big) / 2 - halfBand + 6)))
  const band = (W - L - R) / Math.max(1, labels.length)
  const grid = lines
    .map((v) => `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="hb-grid"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="hb-tick">${tickText(v)}</text>`)
    .join('')
  // Dates that wouldn't fit side by side step aside at that width, counted from the newest so it keeps its label. Names are cut to fit (axisLabels.ts)
  const xl = axisTexts(shown, CHART_BUCKETS, () => band, mine)
    .flatMap((versions, i) => versions.map((v) => `<text x="${L + band * (i + 0.5)}" y="${H - 8}" text-anchor="middle" class="hb-tick hb-xl${v.cls}" data-hb-x="${i}">${esc(v.text)}</text>`))
    .join('')
  // One hover area per label, under the marks: it lights the band and shows the tooltip
  const hits = labels.map((_, i) => `<rect class="hb-hit" data-hb-i="${i}" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}" rx="4"/>`).join('')
  let marks = ''
  if (kind === 'bar') {
    const inner = band * 0.7
    const w = inner / Math.max(1, series.length)
    series.forEach((s, si) =>
      s.data.forEach((v, i) => {
        const x = L + band * i + (band - inner) / 2 + w * si
        const top = Math.min(y(v), y(Math.max(lo, 0)))
        marks += `<rect x="${x + 1}" y="${top}" width="${Math.max(1, w - 2)}" height="${Math.abs(y(v) - y(Math.max(lo, 0)))}" rx="3" fill="${color(c[si] ?? si)}"/>`
        // values: the number over its bar, so a bar of 0 still says so
        if (values) marks += `<text x="${x + w / 2}" y="${top - 6}" text-anchor="middle" class="hb-val">${full(v, f)}</text>`
      }),
    )
  } else {
    series.forEach((s, si) => {
      const pts = s.data.map((v, i) => `${L + band * (i + 0.5)},${y(v)}`)
      marks += `<polyline points="${pts.join(' ')}" fill="none" stroke="${color(c[si] ?? si)}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>`
      marks += s.data.map((v, i) => `<circle cx="${L + band * (i + 0.5)}" cy="${y(v)}" r="3.5" fill="${color(c[si] ?? si)}"/>`).join('')
    })
  }
  return `<svg viewBox="0 0 ${W} ${H}" class="hb-svg${wide ? ' hb-svg-wide' : ''}">${grid}${hits}<g class="hb-marks">${marks}</g>${xl}</svg>`
}

function pie(data: number[], c: number[] = []): string {
  const total = data.reduce((a, b) => a + Math.max(0, b), 0)
  if (!total) return '<svg viewBox="0 0 200 200" class="hb-svg hb-pie"><circle cx="100" cy="100" r="80" class="hb-grid" fill="none"/></svg>'
  let a = -Math.PI / 2
  const parts = data.map((v, i) => {
    const frac = Math.max(0, v) / total
    if (frac >= 0.9999) return `<circle cx="100" cy="100" r="80" fill="${color(c[i] ?? i)}" class="hb-slice" data-hb-i="${i}"/>`
    const b = a + frac * Math.PI * 2
    const p = (t: number) => `${100 + 80 * Math.cos(t)},${100 + 80 * Math.sin(t)}`
    const path = frac ? `<path d="M100,100 L${p(a)} A80,80 0 ${frac > 0.5 ? 1 : 0} 1 ${p(b)} Z" fill="${color(c[i] ?? i)}" class="hb-slice" data-hb-i="${i}"/>` : ''
    a = b
    return path
  })
  return `<svg viewBox="0 0 200 200" class="hb-svg hb-pie">${parts.join('')}</svg>`
}

// -- the rest -----------------------------------------------------------------------

function progress(d: YamlMap): string {
  const max = Number.isFinite(num(d.max)) && num(d.max) > 0 ? num(d.max) : 100
  const value = Math.max(0, Math.min(max, num(d.value) || 0))
  const pct = Math.round((value / max) * 100)
  const label = str(d.title) || str(d.label)
  const amount = max === 100 ? `${pct}%` : `${fmt(value)} of ${fmt(max)}`
  return `<div class="hb-progress"><div class="hb-progress-head"><span>${esc(label)}</span><span>${amount}</span></div><div class="hb-progress-bar" role="progressbar" aria-label="${esc(label || 'Progress')}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${value}" aria-valuetext="${amount}"><span style="width:${pct}%"></span></div></div>`
}

/** Turn a link written in a block (a wikilink, a path or a web address) into a safe URL, or null. */
export function linkUrl(raw: string, ctx: Pick<RenderContext, 'link'>): string | null {
  const t = raw.trim()
  const wiki = /^\[\[([^\]|]+)(?:\|[^\]]*)?\]\]$/.exec(t)
  if (wiki) return ctx.link(wiki[1]!.trim())
  if (/^(https?:|mailto:)/i.test(t)) return t
  if (/^[a-z][\w+.-]*:/i.test(t)) return null
  return t ? ctx.link(t) : null
}

function button(d: YamlMap, ctx: RenderContext): string {
  const text = str(d.text) || 'Open'
  const url = linkUrl(str(d.link), ctx)
  const cls = `hb-button ${str(d.style) === 'secondary' ? 'secondary' : 'primary'}`
  const ext = url && /^https?:/i.test(url) ? ' rel="noopener noreferrer"' : ''
  return url ? `<p class="hb-button-row"><a class="${cls}" href="${esc(url)}"${ext}>${esc(text)}</a></p>` : `<p class="hb-button-row"><span class="${cls}" aria-disabled="true">${esc(text)}</span></p>`
}

/** Text as a fenced code block, with a fence longer than any run of backticks inside */
function fenced(text: string, lang: string): string {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length))
  const fence = '`'.repeat(longest + 1)
  return `${fence}${lang}\n${text}\n${fence}`
}

/**
 * A prompt for the reader's agent: the install command, the prompt in a
 * scrolling code block (both get the site's copy button), and links that open
 * it in each app with the prompt waiting. A link too long for its app is left out.
 */
function agentPrompt(d: YamlMap, ctx: RenderContext): string {
  const text = str(d.prompt)
  if (!text) return '<div class="hb-error" role="note">Prompt for agents: write what the agent should do under "prompt: |"</div>'
  const title = str(d.title)
  const command = str(d.command)
  const ids = Array.isArray(d.apps) ? d.apps.map((a) => str(a)) : DEFAULT_PROMPT_APPS
  const links = ids
    .map((id) => promptApp(id))
    .filter((a, i, all) => !!a && all.indexOf(a) === i)
    .map((a) => ({ a: a!, href: a!.link(text) }))
    .filter((x) => x.href.length <= x.a.maxLink)
    .map(({ a, href }) => `<a class="hb-prompt-link${a.app ? ' hb-prompt-app' : ''}" href="${esc(href)}"${a.app ? '' : ' rel="noopener noreferrer"'}>${esc(a.label)}</a>`)
  return `<div class="hb-prompt">${title ? `<p class="hb-prompt-title">${esc(title)}</p>` : ''}${command ? `<div class="hb-prompt-command">${ctx.markdown(fenced(command, 'sh'))}</div>` : ''}<div class="hb-prompt-text">${ctx.markdown(fenced(text, 'text wrap'))}</div>${
    links.length ? `<p class="hb-prompt-open"><span>Open in</span>${links.join('')}</p>` : ''
  }</div>`
}

function toc(d: YamlMap, ctx: RenderContext): string {
  const depth = Number.isInteger(num(d.depth)) ? num(d.depth) : 3
  const hs = ctx.headings.filter((h) => h.level <= depth)
  const title = str(d.title) || 'Contents'
  if (!hs.length) return `<nav class="hb-toc" aria-label="${esc(title)}"><p class="hb-toc-title">${esc(title)}</p><p class="hb-empty">No headings yet</p></nav>`
  const top = Math.min(...hs.map((h) => h.level))
  return `<nav class="hb-toc" aria-label="${esc(title)}"><p class="hb-toc-title">${esc(title)}</p><ul>${hs.map((h) => `<li style="--hb-indent:${h.level - top}"><a href="#${esc(h.id)}">${esc(h.text)}</a></li>`).join('')}</ul></nav>`
}

function pagesTree(d: YamlMap, ctx: RenderContext): string {
  const depth = Math.min(6, Math.max(1, Number.isInteger(num(d.depth)) ? num(d.depth) : 2))
  const title = str(d.title)
  const head = title ? `<p class="hb-toc-title">${esc(title)}</p>` : ''
  const nav = (inner: string) => `<nav class="hb-pages" aria-label="${esc(title || 'Pages')}">${head}${inner}</nav>`
  const got = ctx.pages?.(str(d.folder), depth) ?? 'The page tree shows here once the note is in a vault'
  if (typeof got === 'string') return nav(`<p class="hb-empty">${esc(got)}</p>`)
  if (!got.length) return nav('<p class="hb-empty">No pages in this folder yet</p>')
  const about = d.descriptions !== false
  // Cards: the top level only, as the cards block draws them
  if (str(d.look) === 'cards')
    return `<ul class="hb-cards" style="--hb-cols:2">${got
      .map((n) => {
        const inner = `<span class="hb-card-title">${esc(n.title)}</span>${about && n.description ? `<span class="hb-card-text">${esc(n.description)}</span>` : ''}`
        return n.link ? `<li><a class="hb-card" href="${esc(n.link)}">${inner}</a></li>` : `<li><div class="hb-card">${inner}</div></li>`
      })
      .join('')}</ul>`
  const item = (n: PageNode): string => {
    const name = n.link ? `<a href="${esc(n.link)}">${esc(n.title)}</a>` : `<span class="hb-pages-folder">${esc(n.title)}</span>`
    const text = about && n.description ? `<span class="hb-pages-desc">${esc(n.description)}</span>` : ''
    return `<li>${name}${text}${n.children.length ? `<ul class="hb-pages-list">${n.children.map(item).join('')}</ul>` : ''}</li>`
  }
  // A class on each list, so a site's own list styles (bullets, indents) leave the tree alone
  return nav(`<ul class="hb-pages-list">${got.map(item).join('')}</ul>`)
}

/** Where a site's post list goes. A published blog or portfolio puts its list here (see POSTS_SLOT); the editor shows where it will be */
function postsSlot(d: YamlMap): string {
  const title = str(d.title)
  const limit = Math.floor(num(d.limit))
  return `<div class="hb-posts" data-limit="${Number.isFinite(limit) && limit > 0 ? limit : ''}" data-title="${esc(title)}">${title ? `<p class="hb-toc-title">${esc(title)}</p>` : ''}<p class="hb-empty">Your posts are listed here on the published site</p></div>`
}

/** Finds a post list block's place in rendered HTML: $1 is the limit (or empty), $2 the title, already escaped */
export const POSTS_SLOT = /<div class="hb-posts" data-limit="(\d*)" data-title="([^"]*)">[\s\S]*?<\/p><\/div>/g

/** Markdown that is one fenced code block and nothing else. A block like steps isn't code */
const onlyCode = (md: string) => {
  const m = /^(`{3,}|~{3,})([^\n]*)\n[\s\S]*\n\1\s*$/.exec(md.trim())
  return !!m && !blockDef(m[2]!.trim().split(/\s/)[0] ?? '') && !md.trim().slice(m[1]!.length).includes(`\n${m[1]}\n`)
}

/** A tabs block's `sync` setting that keeps it to itself */
const SYNC_OFF = new Set(['off', 'false', 'no', 'none'])

function tabs(list: Tab[], d: YamlMap, ctx: RenderContext): string {
  // The same code in several languages: one code box, with the tab names along its top
  const group = list.length > 1 && list.every((t) => onlyCode(t.body))
  const named = str(d.sync).trim()
  // By default tabs with the same names switch together, like Composition API and Options API all down a page.
  // "sync: name" picks the blocks that switch together, "sync: off" leaves this one on its own
  const sync = SYNC_OFF.has(named.toLowerCase()) ? undefined : named || (list.length > 1 ? list.map((t) => t.title).join('|') : undefined)
  const open = str(d.open).trim()
  return tabsHtml(
    // Every tab's headings are in the page's contents, and only the open tab's show there (TABS_JS). Going to one opens its tab
    list.map((t) => ({ title: t.title, html: ctx.markdown(t.body, true) })),
    ctx.id,
    {
      group,
      sync,
      open: open
        ? Math.max(
            0,
            list.findIndex((t) => sameTab(t.title, open)),
          )
        : 0,
    },
  )
}

/**
 * Tabs from ready HTML. `group` draws them as one code box. Tabs with the same `sync` name switch
 * together across the page, and the reader's choice is remembered (pnpm or npm, say). Tabs in a preview are an example, so they switch alone
 */
export function tabsHtml(list: { title: string; html: string }[], idPrefix: string, o: { group?: boolean; sync?: string; open?: number } = {}): string {
  const id = esc(idPrefix)
  // The tab shown first, unless the reader picked another one in a synced set before
  const first = o.open && o.open < list.length ? o.open : 0
  const heads = list
    .map((t, i) => `<button type="button" role="tab" id="${id}-t${i}" aria-controls="${id}-p${i}" aria-selected="${i === first}" tabindex="${i === first ? 0 : -1}">${esc(t.title)}</button>`)
    .join('')
  // In a code box the tab names the file, so a title that only repeats it goes. One that says more (app/layout.tsx under TypeScript) stays
  const html = (t: { title: string; html: string }) => (o.group ? t.html.replace(`<figcaption class="code-title">${esc(t.title)}</figcaption>`, '') : t.html)
  const panels = list.map((t, i) => `<div role="tabpanel" id="${id}-p${i}" aria-labelledby="${id}-t${i}" tabindex="0">${html(t)}</div>`).join('')
  const sync = o.sync ? ` data-hb-sync="${esc(o.sync)}"` : ''
  return `<div class="hb-tabs${o.group ? ' hb-codegroup' : ''}" data-hb-tabs${sync}><div role="tablist" aria-label="${o.group ? 'Code' : 'Tabs'}" class="hb-tablist">${heads}</div>${panels}</div>`
}

function steps(list: Tab[], d: YamlMap, ctx: RenderContext): string {
  const first = Math.max(0, Math.floor(num(d.start))) || 1
  const items = list.map((t, i) => {
    // On a published page each step's title is a heading, so it shows under "On this page"
    // A title can hold `code`, as in Option A: `tsconfig.json` paths. The contents list it without the marks
    const h = ctx.heading?.(t.title.replace(/`([^`]+)`/g, '$1'))
    const text = esc(t.title).replace(/`([^`]+)`/g, '<code>$1</code>')
    const title = h ? `<h${h.level} class="hb-step-title" id="${esc(h.id)}">${text}</h${h.level}>` : `<p class="hb-step-title">${text}</p>`
    return `<li class="hb-step"><span class="hb-step-n" aria-hidden="true">${first + i}</span><div class="hb-step-body">${title}${t.body ? ctx.markdown(t.body) : ''}</div></li>`
  })
  return `<ol class="hb-steps"${first === 1 ? '' : ` start="${first}"`}>${items.join('')}</ol>`
}

/** Content side by side. Each column's share of the width comes from its "column: 2" line */
function columns(list: Tab[], ctx: RenderContext): string {
  const shown = list.slice(0, MAX_COLUMNS)
  const widths = shown.map((t) => `minmax(0, ${columnShare(t.title)}fr)`).join(' ')
  return `<div class="hb-columns" style="--hb-columns:${widths}">${shown.map((t) => `<div class="hb-column">${t.body ? ctx.markdown(t.body) : ''}</div>`).join('')}</div>`
}

/** Markdown shown as it looks, with its source folded underneath */
const FOLDER_SVG =
  '<svg class="hb-files-i" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.25c0-.41.34-.75.75-.75h3.5l1.5 1.5h5.5c.41 0 .75.34.75.75v6.5c0 .41-.34.75-.75.75H2.75a.75.75 0 0 1-.75-.75z"/></svg>'
const FILE_SVG =
  '<svg class="hb-files-i" viewBox="0 0 16 16" aria-hidden="true"><path d="M9 2.5H4.75a.75.75 0 0 0-.75.75v9.5c0 .41.34.75.75.75h6.5a.75.75 0 0 0 .75-.75V5.5z"/><path d="M9 2.5v3h3"/></svg>'

/** A file tree from a list: "- name/" is a folder, the items under it are inside, "**name**" stands out, "# note" sits beside */
function fileTree(body: string): string {
  type Node = { name: string; folder: boolean; mark: boolean; note: string; kids: Node[] }
  const root: Node[] = []
  const stack: { indent: number; kids: Node[] }[] = [{ indent: -1, kids: root }]
  for (const line of body.split('\n')) {
    const m = /^(\s*)[-*+]\s+(.+)$/.exec(line)
    if (!m) continue
    const indent = m[1]!.replace(/\t/g, '  ').length
    const [label = '', ...rest] = m[2]!.split(/\s+#\s+/)
    let name = label.trim()
    const mark = /^\*\*.+\*\*$/.test(name)
    if (mark) name = name.slice(2, -2)
    const folder = name.endsWith('/')
    const node: Node = { name: folder ? name.slice(0, -1) : name, folder, mark, note: rest.join(' # ').trim(), kids: [] }
    while (stack.length > 1 && stack.at(-1)!.indent >= indent) stack.pop()
    const parent = stack.at(-1)!
    parent.kids.push(node)
    stack.push({ indent, kids: node.kids })
  }
  if (!root.length) return '<div class="hb-error" role="note">File tree: list the files, one per line, like "- src/"</div>'
  const item = (n: Node): string => {
    const folder = n.folder || n.kids.length > 0
    const label = `${folder ? FOLDER_SVG : FILE_SVG}<span class="hb-files-name${n.mark ? ' hb-files-mark' : ''}">${esc(n.name)}</span>${
      n.note
        ? `<span class="hb-files-note">${esc(n.note)
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
            .replace(/`([^`]+)`/g, '<code>$1</code>')}</span>`
        : ''
    }`
    return folder && n.kids.length ? `<li><details open><summary>${label}</summary><ul>${n.kids.map(item).join('')}</ul></details></li>` : `<li><span class="hb-files-row">${label}</span></li>`
  }
  return `<div class="hb-files"><ul>${root.map(item).join('')}</ul></div>`
}

function demo(d: YamlMap, ctx: RenderContext): string {
  const src = str(d.src)
    .replace(/^\[\[|\]\]$/g, '')
    .split('|')[0]!
  const url = src && ctx.frame ? ctx.frame(src) : null
  const title = str(d.title) || 'Demo'
  const h = num(d.height)
  const height = Number.isFinite(h) ? Math.min(1200, Math.max(80, Math.round(h))) : 280
  if (!url) return `<figure class="hb-demo hb-demo-off" style="height:${height}px"><figcaption>${esc(title)} shows on the published site</figcaption></figure>`
  // An opaque origin: its scripts can't reach the page, the site's cookies or its storage.
  // fit: the frame takes its page's height once loaded, so nothing in it scrolls and the page's scroll is never caught
  return `<figure class="hb-demo"><iframe data-hb-demo${d.fit === true ? ' data-fit' : ''} src="${esc(url)}" sandbox="allow-scripts allow-forms" loading="lazy" title="${esc(title)}" style="height:${height}px"></iframe></figure>`
}

function preview(body: string, ctx: RenderContext): string {
  if (!body) return '<div class="hb-error" role="note">Preview: write the Markdown or HTML to show inside the block</div>'
  const lang = /^\s*</.test(body) ? 'html' : 'markdown'
  return `<figure class="hb-preview"><div class="hb-preview-stage">${ctx.markdown(body)}</div><details class="hb-preview-code"><summary><span class="hb-preview-show">View code</span><span class="hb-preview-hide">Hide code</span></summary><pre data-lang="${lang}"><code class="language-${lang}">${highlightHtml(body, lang)}</code></pre></details></figure>`
}

function cardGrid(d: YamlMap, ctx: RenderContext): string {
  const cols = Math.max(1, Math.min(4, Math.round(num(d.cols)) || 2))
  const items = (Array.isArray(d.items) ? d.items : []).map((raw) => {
    const m: YamlMap = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
    const title = str(m.title)
    const text = str(m.text)
    const url = str(m.link) ? linkUrl(str(m.link), ctx) : null
    const inner = `<span class="hb-card-title">${esc(title)}</span>${text ? `<span class="hb-card-text">${esc(text)}</span>` : ''}`
    if (!url) return `<li><div class="hb-card">${inner}</div></li>`
    const ext = /^https?:/i.test(url)
    return `<li><a class="hb-card" href="${esc(url)}"${ext ? ' rel="noopener noreferrer"' : ''}>${inner}${ext ? '<svg class="hb-card-go" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4h6v6M12 4l-8 8"/></svg>' : ''}</a></li>`
  })
  // A list is one column of quiet rows: no boxes, no arrows
  if (str(d.look) === 'list') return `<ul class="hb-cards list">${items.join('').replace(/<svg class="hb-card-go"[\s\S]*?<\/svg>/g, '')}</ul>`
  return `<ul class="hb-cards" style="--hb-cols:${cols}">${items.join('')}</ul>`
}

function formPreview(d: YamlMap): string {
  const fields = (Array.isArray(d.fields) ? d.fields : []).map(str).filter(Boolean)
  const rows = fields
    .map((f) => {
      // Plain string work: a regex with optional spaces around groups can take seconds on long runs of spaces
      let rest = f.trim()
      let required = false
      if (rest.endsWith('*')) [rest, required] = [rest.slice(0, -1).trimEnd(), true]
      let kind = ''
      const open = rest.endsWith(')') ? rest.lastIndexOf('(') : -1
      if (open >= 0) [kind, rest] = [rest.slice(open + 1, -1).trim(), rest.slice(0, open).trimEnd()]
      if (rest.endsWith('*')) [rest, required] = [rest.slice(0, -1).trimEnd(), true]
      // One element for the text, so the label's grid keeps the star on the same line
      const label = `<span>${esc(rest)}${required ? ' <span class="hb-req" aria-hidden="true">*</span>' : ''}</span>`
      // Options keep their case. Single words (long, checkbox) match in any case
      if (!kind.includes('|')) kind = kind.toLowerCase()
      // A working preview: you can type and pick, nothing is sent
      if (kind === 'checkbox') return `<label class="hb-check"><input type="checkbox" class="h-checkbox"> ${label}</label>`
      if (kind.includes('|'))
        return `<label>${label}<select>${kind
          .split('|')
          .map((o) => `<option>${esc(o.trim())}</option>`)
          .join('')}</select></label>`
      return `<label>${label}${kind === 'long' ? '<textarea rows="3"></textarea>' : `<input${kind === 'email' ? ' type="email"' : ''}>`}</label>`
    })
    .join('')
  const title = str(d.title)
  const align = formAlign(d.align)
  return `<div class="hb-form${align === 'left' ? '' : ` hb-align-${align}`}">${title ? `<p class="hb-form-title">${esc(title)}</p>` : ''}${rows}<button type="button" class="hb-button primary" data-hb-preview-send>${esc(str(d.button) || 'Send')}</button><p class="hb-form-note" aria-live="polite">Preview. Visitors can send this on your published site. Responses go to ${esc(str(d.folder) || 'a folder')}.</p></div>`
}

/** Show one tab of every tabs block in `root` (the rest get hidden) */
export function showTab(root: HTMLElement, index: number) {
  root.querySelectorAll<HTMLElement>('[data-hb-tabs]').forEach((box) => {
    const tabs = box.querySelectorAll<HTMLElement>(':scope > .hb-tablist > [role=tab]')
    const pick = tabs[Math.min(index, tabs.length - 1)]
    tabs.forEach((t) => {
      const on = t === pick
      t.setAttribute('aria-selected', String(on))
      t.tabIndex = on ? 0 : -1
      const panel = box.querySelector<HTMLElement>(`#${CSS.escape(t.getAttribute('aria-controls') ?? '')}`)
      if (panel) panel.hidden = !on
    })
  })
}

/** Makes [data-hb-tabs] blocks work: click and arrow keys. Returns a cleanup */
export function wireTabs(root: HTMLElement | Document): () => void {
  const pick = (tab: HTMLElement) => {
    const box = tab.closest('[data-hb-tabs]')
    if (!box) return
    box.querySelectorAll<HTMLElement>(':scope > .hb-tablist > [role=tab]').forEach((t) => {
      const on = t === tab
      t.setAttribute('aria-selected', String(on))
      t.tabIndex = on ? 0 : -1
      const panel = box.querySelector<HTMLElement>(`#${CSS.escape(t.getAttribute('aria-controls') ?? '')}`)
      if (panel) panel.hidden = !on
    })
  }
  const click = (e: Event) => {
    const tab = (e.target as HTMLElement).closest?.<HTMLElement>('[data-hb-tabs] [role=tab]')
    if (tab) pick(tab)
  }
  const key = (e: Event) => {
    const k = (e as KeyboardEvent).key
    const tab = (e.target as HTMLElement).closest?.<HTMLElement>('[data-hb-tabs] [role=tab]')
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(k)) return
    const all = [...tab.parentElement!.querySelectorAll<HTMLElement>('[role=tab]')]
    const i = all.indexOf(tab)
    const next = all[k === 'Home' ? 0 : k === 'End' ? all.length - 1 : (i + (k === 'ArrowRight' ? 1 : -1) + all.length) % all.length]!
    e.preventDefault()
    pick(next)
    next.focus()
  }
  root.addEventListener('click', click)
  root.addEventListener('keydown', key)
  return () => {
    root.removeEventListener('click', click)
    root.removeEventListener('keydown', key)
  }
}

/** wireTabs for published sites, as a script file (sites allow only same-origin scripts) */
export const TABS_JS = `(()=>{const tabsOf=b=>[...b.querySelectorAll(':scope>.hb-tablist>[role=tab]')];const pick=t=>{const b=t.closest('[data-hb-tabs]');tabsOf(b).forEach(x=>{const on=x===t;x.setAttribute('aria-selected',on);x.tabIndex=on?0:-1;const p=document.getElementById(x.getAttribute('aria-controls'));if(p)p.hidden=!on});toc()};const toc=()=>{if(typeof CSS==='undefined')return;document.querySelectorAll('[role=tabpanel] :is(h2,h3,h4)[id]').forEach(h=>{const off=!!h.closest('[role=tabpanel][hidden]');document.querySelectorAll('a[href="#'+CSS.escape(h.id)+'"]').forEach(a=>{if(!a.closest('[role=tabpanel]')){const li=a.closest('li');if(li)li.hidden=off}})})};const saved=s=>{try{return localStorage.getItem('hb-tab:'+s)}catch(e){return null}};const demo=b=>!!b.closest('.hb-preview-stage');const choose=t=>{pick(t);const b=t.closest('[data-hb-tabs]'),s=b.getAttribute('data-hb-sync');if(!s||demo(b))return;const name=t.textContent;document.querySelectorAll('[data-hb-tabs][data-hb-sync]').forEach(o=>{if(o.getAttribute('data-hb-sync')!==s||demo(o))return;const m=tabsOf(o).find(x=>x.textContent===name);if(m)pick(m)});try{localStorage.setItem('hb-tab:'+s,name)}catch(e){}};document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('[data-hb-tabs] [role=tab]');if(t)choose(t)});document.addEventListener('keydown',e=>{const t=e.target.closest&&e.target.closest('[data-hb-tabs] [role=tab]');if(!t||!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;const a=[...t.parentElement.querySelectorAll('[role=tab]')],i=a.indexOf(t),k=e.key;const n=a[k==='Home'?0:k==='End'?a.length-1:(i+(k==='ArrowRight'?1:-1)+a.length)%a.length];e.preventDefault();choose(n);n.focus()});document.querySelectorAll('[data-hb-tabs]').forEach(b=>{const a=tabsOf(b),s=b.getAttribute('data-hb-sync'),w=s&&!demo(b)&&saved(s);const t=a.find(x=>w&&x.textContent===w)||a.find(x=>x.getAttribute('aria-selected')==='true')||a[0];if(t)pick(t)});const reveal=()=>{let id='';try{id=decodeURIComponent(location.hash.slice(1))}catch(e){}const el=id&&document.getElementById(id);if(!el)return;let moved=false;for(let p=el.closest('[role=tabpanel]');p;p=p.parentElement&&p.parentElement.closest('[role=tabpanel]')){if(p.hidden){const t=document.querySelector('[role=tab][aria-controls="'+p.id+'"]');if(t){choose(t);moved=true}}}if(moved)el.scrollIntoView()};if(typeof location!=='undefined'&&typeof addEventListener==='function'){addEventListener('hashchange',reveal);reveal()}})();`
