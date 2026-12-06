import { FONT_STACKS, type SiteStyle, TYPE_ROLES, type TypeRole, type TypeStyle } from './siteStyle.ts'

/*
 * The CSS a site's resolved style writes (siteStyle.ts has the settings and their
 * rules). It only uses Hatch's theme tokens and the --s-* variables it sets.
 */

type FontStack = keyof typeof FONT_STACKS

// -- CSS ------------------------------------------------------------------------

const r2 = (n: number) => Math.round(n * 100) / 100

const fontCss = (name: string, s: SiteStyle) =>
  Object.hasOwn(FONT_STACKS, name) ? FONT_STACKS[name as FontStack] : `"${name}",${FONT_STACKS[Object.hasOwn(FONT_STACKS, s.font.body) ? (s.font.body as FontStack) : 'sans']}`

const SELECTORS: Record<TypeRole, string> = {
  title: '.note-head h1,.hero h1',
  h2: '.prose h2',
  h3: '.prose h3',
  body: '.prose',
  homeBody: '.hero p,.prose :is(p,blockquote)',
  brand: '.brand',
  tagline: '.tagline',
  nav: '.top nav a,.top-slot',
  label: '.section-title',
  meta: '.meta,.posts time,.posts .year,.posts-table td:not(:first-child)',
  postTitle: '.post-title,.hb-cards.list .hb-card-title',
  postDesc: '.post-desc,.hb-cards.list .hb-card-text',
  code: '.prose code,.prose pre',
}

function typeCss(role: TypeRole, t: TypeStyle, s: SiteStyle): string {
  const d: string[] = []
  if (t.font) d.push(`font-family:${fontCss(t.font, s)}`)
  // Display sizes shrink with narrow screens, so a big name or title never runs past a phone's edge
  if (t.size !== undefined) d.push(t.size >= 40 ? `font-size:min(${t.size}px,${r2(t.size >= 64 ? 12 : 11)}vw)` : `font-size:${t.size}px`)
  if (t.weight !== undefined) d.push(`font-weight:${t.weight}`)
  if (t.tracking !== undefined) d.push(`letter-spacing:${t.tracking}em`)
  if (t.leading !== undefined) d.push(`line-height:${t.leading}`)
  if (t.color) d.push(`color:var(--h-${t.color === 'text' ? 'text' : t.color === 'accent' ? 'link' : `text-${t.color}`})`)
  if (t.case) d.push(`text-transform:${t.case === 'upper' ? 'uppercase' : t.case === 'lower' ? 'lowercase' : 'none'}`)
  if (t.italic !== undefined) d.push(`font-style:${t.italic ? 'italic' : 'normal'}`)
  return d.length ? `${SELECTORS[role]}{${d.join(';')}}` : ''
}

/** @font-face rules for the style's font files, given each file's site address */
export function fontFaceCss(s: SiteStyle, url: (file: string) => string | null): string {
  return (s.fonts ?? [])
    .map((f) => {
      const u = url(f.file)
      if (!u) return ''
      const fmt = /\.woff2$/i.test(u) ? 'woff2' : /\.woff$/i.test(u) ? 'woff' : /\.otf$/i.test(u) ? 'opentype' : 'truetype'
      return `@font-face{font-family:"${f.name}";src:url("${u}") format("${fmt}");font-weight:${f.weight ?? 400};font-style:${f.style ?? 'normal'};font-display:swap}`
    })
    .join('\n')
}

/**
 * The stylesheet a style adds after the site's own. Only for blogs and portfolios,
 * the one-column sites: it sets the column, the type scale, the rhythm and the
 * header, list and footer variants on Hatch's tokens.
 */
export function styleCss(s: SiteStyle): string {
  const h2 = r2(s.size * s.scale)
  const h3 = r2(s.size * Math.sqrt(s.scale))
  const title = r2(s.size * s.scale * s.scale)
  const body = fontCss(s.font.body, s)
  const heads = fontCss(s.font.headings, s)
  const gutter = s.align === 'left' ? 'clamp(24px,9vw,96px)' : `max(24px,calc((100% - ${s.width}px) / 2))`
  const right = s.align === 'left' ? '24px' : gutter
  const K = ':is(.kind-blog,.kind-portfolio)'
  const out: string[] = [
    `:root{--s-size:${s.size}px;--s-lead:${s.leading};--s-space:${s.space};--s-width:${s.width}px;--h-radius-lg:${s.radius}px;--h-radius-xl:${r2(s.radius * 1.4)}px}`,
    // The column, and the header and footer lined up with it
    `${K}{font-family:${body};font-size:${s.size}px;line-height:${s.leading}}`,
    `${K} .frame{max-width:none;padding-inline:${gutter} ${right}}`,
    `${K} main{max-width:${s.width}px;margin-inline:0;padding-top:calc(${s.header === 'stacked' ? 64 : 40}px * var(--s-space));padding-bottom:calc(64px * var(--s-space))}`,
    `@media (min-width:0px){${K} .top{padding-inline:${gutter} ${right}}${K} .top nav:last-child{margin-right:-10px}${K} :is(.foot,.foot-slot){width:100%;max-width:none;padding-inline:${gutter} ${right}}}`,
    // Type
    `${K} .prose{font-family:${body};font-size:${s.size}px;line-height:${s.leading}}`,
    `${K} :is(.prose :is(h2,h3,h4),.note-head h1,.hero h1){font-family:${heads};font-weight:${s.headingWeight}}`,
    `${K} .note-head h1{font-size:${title > s.size * 1.3 ? `clamp(${r2(Math.max(s.size * 1.25, title * 0.75))}px,5vw,${title}px)` : `${title}px`};line-height:${title > s.size * 1.3 ? 1.15 : s.leading};letter-spacing:${title > s.size * 1.6 ? '-.02em' : 'normal'};margin:0 0 calc(${title > s.size * 1.3 ? 10 : 6}px * var(--s-space))}${K} .note-head h1:only-child{margin-bottom:calc(24px * var(--s-space))}`,
    `${K} .hero h1{font-size:${title > s.size * 1.3 ? `clamp(${r2(Math.max(s.size * 1.25, title * 0.75))}px,5vw,${r2(title * 1.1)}px)` : `${title}px`};line-height:1.15;letter-spacing:${title > s.size * 1.6 ? '-.025em' : 'normal'}}`,
    `${K} .prose h2{font-size:${h2}px;line-height:${s.scale > 1.15 ? 1.3 : s.leading};letter-spacing:${s.scale > 1.3 ? '-.012em' : 'normal'};margin:calc(${s.scale > 1.15 ? 1.6 : 1.7}em * var(--s-space)) 0 calc(.6em * var(--s-space))}`,
    `${K} .prose h3{font-size:${h3}px;line-height:${s.leading};margin:calc(1.4em * var(--s-space)) 0 calc(.4em * var(--s-space))}`,
    `${K} .prose h4{font-size:${s.size}px}`,
    `${K} .prose :is(p,ul,ol){margin:0 0 calc(var(--s-size) * (.9 + .3 * var(--s-space)))}`,
    // A quote's bar is as tall as its words: no paragraph margin left inside it
    `${K} .prose blockquote{margin:calc(var(--s-size) * (1 + .3 * var(--s-space))) 0;padding:0 0 0 1em}${K} .prose blockquote>:first-child{margin-top:0}${K} .prose blockquote>:last-child{margin-bottom:0}`,
    `${K} .meta{font-size:${r2(Math.max(13, s.size * 0.875))}px;margin-bottom:calc(32px * var(--s-space))}`,
    `${K} .prose code{font-size:.86em}${K} .prose pre{font-size:${r2(Math.max(12.5, s.size * 0.82))}px}`,
    `${K} .hero{margin:0 0 calc(40px * var(--s-space))}${K} .hero p{font-size:${r2(s.size * 1.06)}px}`,
  ]
  // A Markdown table whose header cells are all empty has no header row: the rows stand alone, like a list with columns
  out.push(`${K} .prose thead:not(:has(th:not(:empty))){display:none}`)
  // Bold on the home page stands out in the text color when the home text is set quieter
  out.push(`${K}.is-home :is(.hero,.prose) :is(strong,b){color:var(--h-text)}`)
  // Hidden, the intro heading stays for screen readers and the header carries the name
  // Only the heading goes; an intro under it stays
  if (s.hero === 'hide')
    out.push(`${K}.is-home .hero h1{position:absolute;width:1px;height:1px;margin:0;overflow:hidden;clip-path:inset(50%);white-space:nowrap}${K}.is-home .hero:not(:has(p)){margin:0}`)
  // The home page's own headings are its sections: they look like the section titles, with the same room around them
  out.push(
    `${K}.is-home .prose h2{margin:calc(64px * var(--s-space)) 0 calc(12px * var(--s-space))}${K}.is-home .prose>h2:first-child{margin-top:0}${K}.is-home .prose h2+:is(ul.hb-cards.list,ul.posts,.posts-table){margin-top:calc(-6px * var(--s-space))}${K}.is-home .prose :is(ul.hb-cards.list,ul.posts,.posts-table)+h2{margin-top:calc(58px * var(--s-space))}`,
  )
  if (s.labels !== 'heading')
    out.push(
      `${K}.is-home .prose h2{font-size:${s.size}px;font-weight:${s.labels === 'strong' ? 500 : 'var(--h-weight-medium)'};letter-spacing:normal;line-height:${s.leading}${s.labels === 'quiet' ? ';color:var(--h-text-faint);font-size:var(--h-text-ui)' : ''}}`,
    )

  // Header
  if (s.header !== 'bar') {
    out.push(
      `${K} .top{position:static;height:auto;min-height:0;align-items:${s.header === 'stacked' ? 'flex-start' : 'center'};padding-top:calc(${s.header === 'stacked' ? 56 : 24}px * var(--s-space));padding-bottom:0;background:none;backdrop-filter:none;border-bottom:0}`,
    )
    out.push(`${K} .top nav{margin-left:auto}${K} .top .top-slot+nav{margin-left:16px}`)
    // On phones the links wrap onto their own row: their text lines up with the page's, as the base header does
    out.push(`@media (max-width:520px){${K} .top nav{margin-left:-10px}}`)
  }
  out.push(`${K} .brand-block{display:flex;flex-direction:column;min-width:0}${K} .tagline{color:var(--h-text-muted);font-size:${s.size}px;line-height:${s.leading}}`)
  if (s.header === 'stacked') out.push(`${K} .brand{line-height:${s.leading}}`)
  out.push(`${K} .brand-logo{width:${s.logoSize}px;height:${s.logoSize}px${s.logoShape === 'round' ? ';border-radius:50%' : ''}}`)
  // Centered: the name, tagline and links over the middle of the column, and the footer under it the same way
  if (s.headerAlign === 'center') {
    out.push(
      s.header === 'bar'
        ? `${K} .top{justify-content:center;gap:24px}${K} .top :is(nav,.top-slot,.top-slot+nav){margin:0}`
        : `${K} .top{flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:calc(12px * var(--s-space))}${K} .brand-block{align-items:center}${K} .top :is(nav,.top-slot,.top-slot+nav,nav:last-child){margin:0}`,
      `${K} .foot{flex-direction:column;align-items:center;justify-content:center;gap:4px;text-align:center}${K} .foot>span:empty{display:none}${K} .foot-links{justify-content:center}`,
      // With the column centered too, the footer and its line are as wide as the column
      ...(s.align === 'center' ? [`@media (min-width:0px){${K} .foot{max-width:${s.width}px;margin-inline:auto;padding-inline:0}}`] : []),
    )
  }
  // On the left, the name takes the room it doesn't use, so the switch and links stay on the right even with the page links hidden
  else out.push(`${K} .top>:is(.brand,.brand-block){margin-right:auto}`)
  // No header: it stays in the page, out of sight, so / still opens search
  if (s.header === 'none') out.push(`${K} .top{display:none}`)

  out.push(`${K} .search-open[hidden]{display:none}`)

  // Section labels
  if (s.labels === 'strong') out.push(`${K} .section-title{font-size:${s.size}px;font-weight:500;color:var(--h-text)}`)
  if (s.labels === 'heading')
    out.push(`${K} .section-title{font-family:${heads};font-size:${h2}px;font-weight:${s.headingWeight};letter-spacing:${s.scale > 1.3 ? '-.012em' : 'normal'};color:var(--h-text)}`)
  out.push(`${K} .section-title{margin:calc(48px * var(--s-space)) 0 calc(12px * var(--s-space))}`)

  // Post lists
  if (s.posts === 'stacked')
    out.push(
      `${K} :is(ul.posts,ul.hb-cards.list) a{line-height:1.5}${K} :is(ul.posts,ul.hb-cards.list) li+li{margin-top:4px}${K} ul.posts{margin-inline:-16px}${K} .posts a{padding:12px 16px}${K} .posts time{display:none}${K} .post-desc{margin:0;font-size:inherit;line-height:inherit}`,
    )
  if (s.posts === 'rows')
    out.push(
      `${K} .posts{margin:0}${K} .posts li+li{border-top:1px solid var(--h-border)}${K} .posts a{padding:10px 0;border-radius:0}${K} .post-desc{display:none}${K} .posts time{font-size:${r2(Math.max(13, s.size * 0.82))}px}`,
      `@media (hover:hover) and (pointer:fine){${K} .posts a:hover{background:none}${K} .posts a:hover .post-title{text-decoration:underline;text-decoration-color:var(--h-border-strong);text-underline-offset:3px}}`,
    )
  if (s.posts === 'years')
    out.push(
      // Only the years list itself: related posts and "Linked from" are plain rows, with no year column
      `${K} .posts.years{margin:0 -8px}${K} .posts.years li{display:grid;grid-template-columns:56px minmax(0,1fr);align-items:baseline}${K} .posts.years .year{padding-left:8px;color:var(--h-text-faint);font-size:12px;font-variant-numeric:tabular-nums}${K} .posts.years a{padding:6px 8px;border-radius:var(--h-radius-sm)}${K} .posts.years :is(time,.post-desc){display:none}`,
    )
  // Columns: the date in a narrow column on the left, the title and description beside it
  if (s.posts === 'columns')
    out.push(
      `${K} .posts.columns a{display:grid;grid-template-columns:7.5em minmax(0,1fr);column-gap:24px;align-items:baseline}${K} .posts.columns .post-head{display:contents}${K} .posts.columns :is(time,.post-side){grid-column:1;grid-row:1}${K} .posts.columns time{font-size:${r2(Math.max(13, s.size * 0.82))}px}${K} .posts.columns .post-title{grid-column:2;grid-row:1}${K} .posts.columns .post-desc{grid-column:2;margin-top:2px}`,
      `${K} .posts.columns li:not(:has(time)) a{grid-template-columns:minmax(0,1fr)}${K} .posts.columns li:not(:has(time)) :is(.post-title,.post-desc){grid-column:1}`,
      `@media (max-width:480px){${K} .posts.columns a{grid-template-columns:minmax(0,1fr)}${K} .posts.columns :is(time,.post-side,.post-title,.post-desc){grid-column:1;grid-row:auto}}`,
    )
  // Grid: cards in two columns, the cover on top when a post has one
  if (s.posts === 'grid')
    out.push(
      `${K} .posts.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:0}${K} .posts.grid a{display:flex;flex-direction:column;gap:4px;height:100%;padding:12px;border:1px solid var(--h-border);border-radius:var(--h-radius-lg)}${K} .posts.grid .post-head{display:flex;flex-direction:column-reverse;gap:2px}${K} .posts.grid time{font-size:${r2(Math.max(12, s.size * 0.76))}px}${K} .posts.grid .post-desc{margin:0}`,
      `${K} .post-cover{display:block;width:calc(100% + 24px);max-width:none;aspect-ratio:16/9;margin:-12px -12px 8px;object-fit:cover;border-radius:var(--h-radius-lg) var(--h-radius-lg) 0 0;background:var(--h-bg-subtle)}`,
      `@media (hover:hover) and (pointer:fine){${K} .posts.grid a:hover{border-color:var(--h-border-strong)}}`,
      `@media (max-width:560px){${K} .posts.grid{grid-template-columns:minmax(0,1fr)}}`,
    )

  // Table: the columns line up, the date on the right in even digits, a line under each row
  if (s.posts === 'table')
    out.push(
      `${K} .posts-table{display:table;width:100%;border:0;border-collapse:collapse;font-size:inherit;margin:0}${K} .posts-table :is(th,td){border:0;background:none}${K} .posts-table th{text-align:left;font-weight:var(--h-weight-medium);color:var(--h-text-faint);font-size:var(--h-text-ui);padding:0 12px 8px 0;border-bottom:1px solid var(--h-border)}${K} .posts-table td{padding:10px 12px 10px 0;border-bottom:1px solid var(--h-border);vertical-align:baseline}${K} .posts-table :is(th,td):last-child{text-align:right;padding-right:0;white-space:nowrap}${K} .posts-table td:not(:first-child){color:var(--h-text-faint);font-size:${r2(Math.max(13, s.size * 0.82))}px;font-variant-numeric:tabular-nums}${K} .posts-table a{color:var(--h-text);text-decoration:none}`,
      `@media (hover:hover) and (pointer:fine){${K} .posts-table a:hover{text-decoration:underline;text-decoration-color:var(--h-border-strong);text-underline-offset:3px}}`,
    )
  // The date on its own line under the title, in the lists that put it beside the title
  if (s.postDate === 'under') out.push(`${K} .posts:not(.columns,.years,.grid) .post-head{flex-direction:column;align-items:flex-start;justify-content:flex-start;gap:0}`)
  if (s.rowLines === 'hide')
    out.push(
      `${K} .posts li+li{border-top:0}${K} .posts-table :is(th,td){border-bottom:0}`,
      // Rows without lines sit closer, the way a list of facts does
      ...(s.posts === 'rows' ? [`${K} .posts a{padding:calc(3px * var(--s-space)) 0}`] : []),
      // Tables in the text lose their lines, fills and edge shadows, and line up with the text on both sides
      `${K} .prose .table{background:none}${K} .prose .table :is(table,th,td,tr){border:0;background:none;box-shadow:none}${K} .prose .table table{font-size:inherit}${K} .prose .table tr>:first-child{position:static}${K} .prose .table :is(th,td){padding:calc(3px * var(--s-space)) 16px calc(3px * var(--s-space)) 0}${K} .prose .table :is(th,td):last-child{padding-right:0}`,
    )
  // Side labels: the home page's section titles in a narrow column, each section beside its title; phones stack them
  if (s.labels === 'side')
    out.push(
      `@media (min-width:561px){${K}.is-home .prose{display:grid;grid-template-columns:7em minmax(0,1fr);column-gap:0;align-items:start}${K}.is-home .prose>*{grid-column:2;min-width:0}${K}.is-home .prose>:is(.table,ul.posts,.posts-table,ul.hb-cards.list){margin-bottom:0}${K}.is-home .prose>:is(*,ul.posts,.posts-table,ul.hb-cards.list,.table)+h2,${K}.is-home .prose>h2{grid-column:1;margin:calc(40px * var(--s-space)) 0 0;padding:${s.rowLines === 'hide' ? 'calc(3px * var(--s-space))' : '0'} 16px 0 0;font-size:inherit;line-height:inherit;color:var(--h-text-muted);font-weight:inherit}${K}.is-home .prose>h2+*{margin-top:calc(40px * var(--s-space))}${K}.is-home .prose>h2:first-child,${K}.is-home .prose>h2:first-child+*{margin-top:0}${K}.is-home .prose>h2+:is(ul.hb-cards.list,ul.posts,.posts-table){margin-top:calc(40px * var(--s-space))}${K}.is-home .prose>h2:first-child+:is(ul.hb-cards.list,ul.posts,.posts-table){margin-top:0}}`,
      `${K}.is-home .prose>h2{color:var(--h-text-muted)}`,
    )
  if (s.dates === 'hide')
    out.push(
      `${K} :is(.posts time,.meta>time,.meta .updated){display:none}${K} .posts-table :is(th,td):last-child{display:none}${K} .meta:not(:has(.tag,.stage,.reading-time,.views:not(:empty))){display:none}${K} .note-head h1{margin-bottom:calc(16px * var(--s-space))}`,
    )
  if (s.dropCap === 'show')
    out.push(
      `${K} .note.post>.prose>p:first-child::first-letter{float:left;font-family:${heads};font-size:3.4em;line-height:.85;font-weight:${s.headingWeight};margin:.06em .1em 0 0;color:var(--h-text)}`,
    )
  if (s.pager === 'hide') out.push(`${K} .pager{display:none}`)
  if (s.pager === 'plain')
    out.push(
      `${K} .pager{margin-top:calc(48px * var(--s-space));padding-top:16px;border-top:1px solid var(--h-border)}${K} .pager a{padding:0;border:0;border-radius:0;font-size:inherit;font-weight:var(--h-weight-regular)}${K} .pager small{color:var(--h-text-faint)}`,
      `@media (hover:hover) and (pointer:fine){${K} .pager a:hover{background:none;text-decoration:underline;text-decoration-color:var(--h-border-strong);text-underline-offset:3px}}`,
    )
  // The list of projects (cards with look: list) lines up with post lists
  // A post list placed in the home note keeps the row inset that lines its text up with the page's, which .prose ul would reset
  const inset = s.posts === 'stacked' ? 16 : s.posts === 'rows' ? 0 : s.posts === 'list' ? 12 : null
  out.push(
    `${K} .prose ul.hb-cards.list{padding:0;margin:0 -16px}${K} .prose ul.posts{padding:0;margin-bottom:0${inset === null ? '' : `;margin-inline:${-inset}px`}}${K} .prose ul.posts li{margin:0}`,
  )

  // Pointing at a row in a list of posts or projects
  const rows = `:is(.posts a,.hb-cards.list a.hb-card,.posts-table tr)`
  const rowTitle = `:is(.post-title,.hb-card-title,a)`
  if (s.hover !== 'list') out.push(`@media (hover:hover) and (pointer:fine){${K} ${rows}:hover{background:none}${K} .posts-table tr:hover a{text-decoration:none}}`)
  if (s.hover === 'underline')
    out.push(
      `@media (hover:hover) and (pointer:fine){${K} ${rows}:hover ${rowTitle},${K} .posts-table a:hover{text-decoration:underline;text-decoration-color:var(--h-border-strong);text-underline-offset:3px}}`,
    )
  if (s.hover === 'dim')
    out.push(
      `@media (prefers-reduced-motion:no-preference){${K} ${rows}{transition:opacity var(--h-dur-1) ease}}@media (hover:hover) and (pointer:fine){${K} :is(ul.posts,ul.hb-cards.list,.posts-table tbody):has(${rows}:hover) ${rows}:not(:hover){opacity:.45}}`,
    )
  if (s.hover === 'none') out.push(`@media (hover:hover) and (pointer:fine){${K} ${rows}:hover ${rowTitle},${K} .posts-table a:hover{text-decoration:none}}`)

  // Footer
  if (s.footer === 'plain') out.push(`${K} .foot{border-top:0;padding-top:calc(24px * var(--s-space))}`)

  // Links in text
  if (s.links === 'subtle') out.push(`${K} .prose a,${K} .hero a{color:inherit;text-decoration-color:color-mix(in srgb,currentColor 35%,transparent)}`)
  if (s.links === 'plain')
    out.push(
      `${K} .prose a,${K} .hero a,${K} .top-slot a{text-decoration:none}@media (hover:hover) and (pointer:fine){${K} .prose a:hover,${K} .hero a:hover,${K} .top-slot a:hover{text-decoration:underline}}`,
    )
  if (s.links === 'underline' && s.colors) out.push(`${K} .prose a,${K} .hero a{text-decoration-color:color-mix(in srgb,currentColor 45%,transparent)}`)
  if (s.italic === 'serif') out.push(`${K} .prose em{font-family:${FONT_STACKS.book};font-size:1em;line-height:1}`)
  if (s.code === 'outline')
    out.push(
      `${K} .prose :not(pre)>code{padding:.12em .26em;border:1px solid var(--h-border);border-radius:calc(var(--h-radius-lg) * .6);background:var(--h-bg-subtle);color:var(--h-text)}${K} .prose :is(pre,figure.code,div.hb-pre){--pre-bg:var(--h-bg);background:var(--h-bg)}${K} .prose pre{background:linear-gradient(to right,var(--pre-bg) 40%,transparent) left/24px 100% no-repeat local,linear-gradient(to left,var(--pre-bg) 40%,transparent) right/24px 100% no-repeat local,linear-gradient(to right,color-mix(in srgb,var(--h-text) 14%,transparent),transparent) left/12px 100% no-repeat scroll,linear-gradient(to left,color-mix(in srgb,var(--h-text) 14%,transparent),transparent) right/12px 100% no-repeat scroll,var(--pre-bg)}${K} .prose pre{border-color:var(--h-border)}`,
    )

  for (const role of TYPE_ROLES) {
    const t = s.type?.[role]
    if (t) {
      const css = typeCss(role, t, s)
      const scope = role === 'homeBody' ? `${K}.is-home` : K
      if (css)
        out.push(
          css
            .split('}')
            .filter(Boolean)
            .map(
              (rule) =>
                `${rule
                  .split('{')[0]!
                  .split(',')
                  .map((sel) => `${scope} ${sel}`)
                  .join(',')}{${rule.split('{')[1]}}`,
            )
            .join(''),
        )
    }
  }
  // Phones: the column takes the screen, with the usual 16px edges
  out.push(
    `@media (max-width:760px){:root{--s-space:${r2(Math.min(s.space, 1 + (s.space - 1) / 3))}}${K} .prose ul.hb-cards.list,${K} :is(ul.posts,.prose ul.posts){margin-inline:-12px}${K} :is(ul.posts,ul.hb-cards.list) a{padding-inline:12px}${K} .frame,${K} .top,${K} :is(.foot,.foot-slot){padding-inline:16px}${K} main{padding-top:calc(28px * var(--s-space))}${K} .top{padding-top:calc(${s.header === 'stacked' ? 32 : 16}px * var(--s-space))}}`,
  )
  return out.join('\n') + '\n'
}
