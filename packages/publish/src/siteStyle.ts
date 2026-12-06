import { deriveTheme, type Theme } from '@hatch/theme'

/*
 * Site templates and typed style.
 *
 * A blog or portfolio picks a template (`"template": "quiet"` in .hatch/site.json)
 * and changes any part of it in `"style"`. Every setting is a named choice or a
 * number with a range, so a person, the Publish panel and a coding agent all edit
 * the same small, checked object instead of raw CSS. `checkStyle` says what is
 * wrong in plain words; `resolveStyle` drops anything it can't use, so a bad value
 * never breaks a site. The CSS it writes only uses Hatch's theme tokens.
 */

/** Typefaces a site can use. Nothing downloads: each is a stack of fonts people already have, or a font file from the vault (`style.fonts`) */
export const FONT_STACKS = {
  sans: '"Inter Variable",Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif',
  system: '-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,system-ui,sans-serif',
  serif: 'Charter,"Bitstream Charter","Sitka Text",Cambria,Georgia,serif',
  book: '"Iowan Old Style","Palatino Linotype",Palatino,"URW Palladio L","Book Antiqua",Georgia,serif',
  mono: 'ui-monospace,"SF Mono",SFMono-Regular,Menlo,Consolas,monospace',
} as const

export const TEMPLATE_IDS = ['hatch', 'quiet', 'index', 'essay', 'compact'] as const
export type TemplateId = (typeof TEMPLATE_IDS)[number]

/** The text roles `style.type` can tune one by one */
export const TYPE_ROLES = ['title', 'h2', 'h3', 'body', 'homeBody', 'brand', 'tagline', 'nav', 'label', 'meta', 'postTitle', 'postDesc', 'code'] as const
export type TypeRole = (typeof TYPE_ROLES)[number]

export interface TypeStyle {
  /** Font: a stack name or the name of a font in `style.fonts` */
  font?: string
  /** Size in px, 10 to 96 */
  size?: number
  /** 100 to 900 */
  weight?: number
  /** Letter spacing in em, -0.1 to 0.2 */
  tracking?: number
  /** Line height, 0.9 to 2.4 */
  leading?: number
  color?: 'text' | 'muted' | 'faint' | 'accent'
  case?: 'none' | 'upper' | 'lower'
  italic?: boolean
}

/** Three colors per appearance. Hatch works out the rest and keeps text readable (the same as a theme) */
interface Palette {
  bg: string
  text: string
  accent: string
}

interface FontFile {
  /** The name to use in `font` settings, like "Brand Sans" */
  name: string
  /** A .woff2, .woff, .ttf or .otf file in the vault */
  file: string
  /** A weight like 400, or a range like "100 900" for a variable font */
  weight?: number | string
  style?: 'normal' | 'italic'
}

export interface SiteStyle {
  /** Font for text and for headings */
  font: { body: string; headings: string }
  /** Body text size in px, 13 to 22 */
  size: number
  /** Body line height, 1.2 to 2 */
  leading: number
  /** The column's width in px, 360 to 960 */
  width: number
  /** How much bigger each heading level is: 1 is flat (headings differ by weight only), up to 1.6 */
  scale: number
  /** Heading weight, 300 to 800 */
  headingWeight: number
  /** Vertical breathing room: 0.75 is tight, 1 normal, 2 airy, up to 2.5 */
  space: number
  /** Corner radius for cards, code and pictures, 0 to 20 px */
  radius: number
  /** The column in the middle of the page, or on the left */
  align: 'center' | 'left'
  /** bar: sticky with a line under it. plain: in the page, no line. stacked: the name with a tagline under it. none: no header; pages start with their own title */
  header: 'bar' | 'plain' | 'stacked' | 'none'
  /** The header's name, tagline and links, and the footer: on the left, or centered over the column */
  headerAlign: 'left' | 'center'
  /** A line under the site name (stacked header) or beside it */
  tagline: string
  /** The logo beside the site name (the site's logo setting), 16 to 96 px */
  logoSize: number
  /** square: the picture as it is, with soft corners. round: cut to a circle, for a photo of you */
  logoShape: 'square' | 'round'
  /** Home page: the intro heading shown, or left to the header */
  hero: 'show' | 'hide'
  /** Post lists. list: title, date and description. stacked: title over description. rows: title and date on one line. years: grouped by year. table: columns for title, tags and date. columns: the date in a column on the left. grid: cards in two columns, with covers */
  posts: 'list' | 'stacked' | 'rows' | 'years' | 'table' | 'columns' | 'grid'
  /** Where a post's date sits in a list: on the right of its title, or on a line under it */
  postDate: 'side' | 'under'
  /** Lines between rows in post lists and tables. hide: rows sit on the page with nothing between them */
  rowLines: 'show' | 'hide'
  /** The heading over a list on the home page, like "Writing" */
  postsLabel: string
  /** Section titles on the home page. quiet: small and faint. strong: text size, medium weight. heading: like a heading. side: small and faint in a column on the left, the section beside it */
  labels: 'quiet' | 'strong' | 'heading' | 'side'
  /** bar: a line above. plain: no line */
  footer: 'bar' | 'plain'
  /** The header's page links (Posts, Tags, About) */
  nav: 'show' | 'hide'
  /** The header's Search button. Pressing / still opens search */
  search: 'show' | 'hide'
  /** The header's light and dark switch. Hidden, the site follows the reader's system */
  themeToggle: 'show' | 'hide'
  /** Dates on posts and in post lists */
  dates: 'show' | 'hide'
  /** Minutes to read beside a post's date */
  readingTime: 'show' | 'hide'
  /** How many times each post was read, in post lists and beside a post's date. Counted by Hatch's server, or by the site's own worker on Cloudflare Pages */
  views: 'show' | 'hide'
  /** Up to three posts that share tags, under a post */
  related: 'show' | 'hide'
  /** Published pages that link to a post, under it */
  backlinks: 'show' | 'hide'
  /** The first letter of a post, large and dropped into the text */
  dropCap: 'show' | 'hide'
  /** Older and Newer under a post. cards: two boxes. plain: two rows under a line */
  pager: 'cards' | 'plain' | 'hide'
  /** A page's headings as "On this page". hide: none. side: beside the text on wide screens. inline: a box above the text. float: a button at the bottom that names the heading you're reading. rail: short marks at the right edge that open into the list */
  toc: 'hide' | 'side' | 'inline' | 'float' | 'rail'
  /** Pointing at a post or project in a list. list: the list's own (a tint, an underline on rows). underline: the title underlines. dim: the others fade. none: nothing */
  hover: 'list' | 'underline' | 'dim' | 'none'
  /** underline: accent underline. subtle: text color with a soft line. plain: no line until hovered */
  links: 'underline' | 'subtle' | 'plain'
  /** Italic text in posts: the body font, or a serif italic */
  italic: 'normal' | 'serif'
  /** Code in posts. fill: a tinted box. outline: the page's color with a thin border */
  code: 'fill' | 'outline'
  /** Colors for light and dark. Set here, they take the place of the site's themes */
  colors?: { light?: Palette; dark?: Palette }
  /** Font files from the vault, named for `font` settings */
  fonts?: FontFile[]
  /** One text role at a time: size, weight, spacing, color, case */
  type?: Partial<Record<TypeRole, TypeStyle>>
}

type Base = Omit<SiteStyle, 'colors' | 'fonts' | 'type'>

const BASE: Base = {
  font: { body: 'sans', headings: 'sans' },
  size: 17,
  leading: 1.65,
  width: 720,
  scale: 1.41,
  headingWeight: 600,
  space: 1,
  radius: 10,
  align: 'center',
  header: 'bar',
  headerAlign: 'left',
  tagline: '',
  logoSize: 28,
  logoShape: 'square',
  hero: 'show',
  posts: 'list',
  postDate: 'side',
  rowLines: 'show',
  postsLabel: '',
  labels: 'quiet',
  footer: 'bar',
  nav: 'show',
  search: 'show',
  themeToggle: 'show',
  dates: 'show',
  readingTime: 'hide',
  views: 'hide',
  related: 'hide',
  backlinks: 'hide',
  dropCap: 'hide',
  pager: 'cards',
  toc: 'hide',
  hover: 'list',
  links: 'underline',
  italic: 'normal',
  code: 'fill',
}

export interface Template {
  id: TemplateId
  name: string
  /** One line for the picker */
  help: string
  style: Partial<SiteStyle>
}

/**
 * A template someone saved in their vault, in .hatch/site-templates/<id>.json:
 * a built-in to start from and the settings on top. Sites pick it by its id like a built-in
 */
export interface OwnTemplate {
  id: string
  name: string
  help: string
  base?: TemplateId
  style: Partial<SiteStyle>
}

/** Built-in templates. Each is only a starting point: any setting can be changed in `style` */
export const TEMPLATES: Template[] = [
  { id: 'hatch', name: 'Hatch', help: 'The default: a sticky header, headings in a clear scale.', style: {} },
  {
    id: 'quiet',
    name: 'Quiet',
    help: 'One text size, headings by weight, lots of room. A name and a line about you on top.',
    style: {
      size: 16,
      leading: 1.65,
      width: 640,
      scale: 1,
      headingWeight: 600,
      space: 2,
      header: 'stacked',
      hero: 'hide',
      posts: 'stacked',
      postsLabel: 'Writing',
      labels: 'strong',
      footer: 'plain',
      nav: 'hide',
      search: 'hide',
      themeToggle: 'hide',
      dates: 'hide',
      pager: 'plain',
      links: 'subtle',
      italic: 'serif',
      code: 'outline',
      colors: { light: { bg: '#fdfdfc', text: '#21201c', accent: '#21201c' }, dark: { bg: '#111110', text: '#eeeeec', accent: '#eeeeec' } },
      type: {
        h2: { weight: 550 },
        h3: { weight: 550 },
        brand: { size: 16, weight: 500, leading: 1.25 },
        tagline: { leading: 1.25 },
        homeBody: { color: 'muted' },
        postTitle: { weight: 400 },
        label: { weight: 500 },
      },
    },
  },
  {
    id: 'index',
    name: 'Index',
    help: 'Small type and every post on one page, grouped by year.',
    style: {
      font: { body: 'system', headings: 'system' },
      size: 16,
      leading: 1.5,
      width: 624,
      scale: 1.22,
      headingWeight: 700,
      space: 1,
      header: 'plain',
      hero: 'hide',
      posts: 'years',
      footer: 'plain',
      links: 'plain',
      colors: { light: { bg: '#ffffff', text: '#171717', accent: '#171717' }, dark: { bg: '#1c1c1c', text: '#f3f4f6', accent: '#f3f4f6' } },
      type: { brand: { size: 18, weight: 700 }, nav: { size: 12 }, postTitle: { size: 14, weight: 400 }, meta: { font: 'mono', size: 12 } },
    },
  },
  {
    id: 'essay',
    name: 'Essay',
    help: 'A book serif at reading size, warm paper colors, headings with presence.',
    style: {
      font: { body: 'book', headings: 'book' },
      size: 17,
      leading: 1.6,
      width: 600,
      scale: 1.36,
      headingWeight: 600,
      space: 1.25,
      header: 'plain',
      posts: 'rows',
      postsLabel: 'Writing',
      labels: 'heading',
      footer: 'plain',
      links: 'subtle',
      colors: { light: { bg: '#fbfaf7', text: '#24211d', accent: '#6b655c' }, dark: { bg: '#1b1a19', text: '#e8e5df', accent: '#aaa59e' } },
      type: { title: { tracking: -0.02 }, h2: { tracking: -0.02 }, brand: { size: 20, weight: 600 }, postTitle: { weight: 400 }, meta: { font: 'system', size: 14 } },
    },
  },
  {
    id: 'compact',
    name: 'Compact',
    help: 'Small sans type on the left, underlined links, nothing extra.',
    style: {
      font: { body: 'system', headings: 'system' },
      size: 14,
      leading: 1.5,
      width: 520,
      scale: 1.15,
      headingWeight: 500,
      space: 1.5,
      radius: 6,
      align: 'left',
      header: 'plain',
      hero: 'hide',
      posts: 'rows',
      labels: 'strong',
      footer: 'plain',
      links: 'underline',
      colors: { light: { bg: '#ffffff', text: '#09090b', accent: '#27272a' }, dark: { bg: '#09090b', text: '#fafafa', accent: '#e4e4e7' } },
      type: { brand: { size: 14, weight: 400 }, postTitle: { weight: 400 } },
    },
  },
]

// -- checking -------------------------------------------------------------------

export type Rule = { kind: 'number'; min: number; max: number } | { kind: 'enum'; values: readonly string[] } | { kind: 'text'; max: number }
const num = (min: number, max: number): Rule => ({ kind: 'number', min, max })
const one = (...values: string[]): Rule => ({ kind: 'enum', values })

/** What each plain setting takes. Typed by SiteStyle's keys, so a new setting can't go unchecked */
export const STYLE_RULES: Record<Exclude<keyof Base, 'font'>, Rule> = {
  size: num(13, 22),
  leading: num(1.2, 2),
  width: num(360, 960),
  scale: num(1, 1.6),
  headingWeight: num(300, 800),
  space: num(0.75, 2.5),
  radius: num(0, 20),
  align: one('center', 'left'),
  header: one('bar', 'plain', 'stacked', 'none'),
  headerAlign: one('left', 'center'),
  tagline: { kind: 'text', max: 120 },
  logoSize: num(16, 96),
  logoShape: one('square', 'round'),
  hero: one('show', 'hide'),
  posts: one('list', 'stacked', 'rows', 'years', 'table', 'columns', 'grid'),
  postDate: one('side', 'under'),
  rowLines: one('show', 'hide'),
  postsLabel: { kind: 'text', max: 40 },
  labels: one('quiet', 'strong', 'heading', 'side'),
  footer: one('bar', 'plain'),
  nav: one('show', 'hide'),
  search: one('show', 'hide'),
  themeToggle: one('show', 'hide'),
  dates: one('show', 'hide'),
  readingTime: one('show', 'hide'),
  views: one('show', 'hide'),
  related: one('show', 'hide'),
  backlinks: one('show', 'hide'),
  dropCap: one('show', 'hide'),
  pager: one('cards', 'plain', 'hide'),
  toc: one('hide', 'side', 'inline', 'float', 'rail'),
  hover: one('list', 'underline', 'dim', 'none'),
  links: one('underline', 'subtle', 'plain'),
  italic: one('normal', 'serif'),
  code: one('fill', 'outline'),
}

const TYPE_RULES: Record<keyof TypeStyle, Rule> = {
  font: { kind: 'text', max: 60 },
  size: num(10, 96),
  weight: num(100, 900),
  tracking: num(-0.1, 0.2),
  leading: num(0.9, 2.4),
  color: one('text', 'muted', 'faint', 'accent'),
  case: one('none', 'upper', 'lower'),
  italic: { kind: 'enum', values: [] },
}

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i
const FONT_NAME = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/
const FONT_FILE = /\.(woff2?|ttf|otf)$/i

function checkValue(rule: Rule, v: unknown, where: string): string | null {
  if (rule.kind === 'number') {
    if (typeof v !== 'number' || !Number.isFinite(v)) return `${where} should be a number from ${rule.min} to ${rule.max}.`
    if (v < rule.min || v > rule.max) return `${where} is ${v}; it takes ${rule.min} to ${rule.max}.`
    return null
  }
  if (rule.kind === 'text') return typeof v === 'string' && v.length <= rule.max ? null : `${where} should be text of at most ${rule.max} characters.`
  return typeof v === 'string' && rule.values.includes(v) ? null : `${where} should be one of ${rule.values.map((x) => `"${x}"`).join(', ')}.`
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/**
 * Everything wrong with a site's template and style, in plain words, with where
 * it is (`style.width`). Empty when it's all fine. The site still builds with
 * problems: what can't be used is left out.
 */
export function checkStyle(template: unknown, style: unknown, own: readonly OwnTemplate[] = []): string[] {
  const out: string[] = []
  const ids = [...TEMPLATE_IDS, ...own.map((t) => t.id)]
  if (template !== undefined && !(typeof template === 'string' && ids.includes(template)))
    out.push(`template should be one of ${ids.map((x) => `"${x}"`).join(', ')}, or a template saved in .hatch/site-templates.`)
  if (style === undefined) return out
  if (!isObj(style)) return [...out, 'style should be an object of settings.']
  const fontNames = new Set<string>(Object.keys(FONT_STACKS))
  // A saved template's font files count as the site's own
  const savedFonts: unknown = own.find((t) => t.id === template)?.style.fonts
  if (Array.isArray(savedFonts)) for (const f of savedFonts as unknown[]) if (isObj(f) && typeof f.name === 'string') fontNames.add(f.name)
  if (style.fonts !== undefined) {
    if (!Array.isArray(style.fonts)) out.push('style.fonts should be a list of { name, file }.')
    else
      style.fonts.forEach((f, i) => {
        const at = `style.fonts[${i}]`
        if (!isObj(f)) return void out.push(`${at} should be { name, file }.`)
        if (typeof f.name !== 'string' || !FONT_NAME.test(f.name)) out.push(`${at}.name should be a short name of letters, numbers, spaces, - or _.`)
        else fontNames.add(f.name)
        if (typeof f.file !== 'string' || !FONT_FILE.test(f.file)) out.push(`${at}.file should be a .woff2, .woff, .ttf or .otf file in the vault.`)
        if (f.weight !== undefined && !(typeof f.weight === 'number' ? f.weight >= 1 && f.weight <= 1000 : typeof f.weight === 'string' && /^\d{1,4}( \d{1,4})?$/.test(f.weight)))
          out.push(`${at}.weight should be a number like 400 or a range like "100 900".`)
        if (f.style !== undefined && f.style !== 'normal' && f.style !== 'italic') out.push(`${at}.style should be "normal" or "italic".`)
        for (const k of Object.keys(f)) if (!['name', 'file', 'weight', 'style'].includes(k)) out.push(`${at}.${k} isn't a font setting.`)
      })
  }
  const fontOk = (v: unknown, where: string) => {
    if (typeof v !== 'string' || !fontNames.has(v)) out.push(`${where} should be ${[...fontNames].map((x) => `"${x}"`).join(', ')}.`)
  }
  for (const [k, v] of Object.entries(style)) {
    if (k === 'fonts') continue
    if (k === 'font') {
      if (!isObj(v)) out.push('style.font should be { body, headings }.')
      else
        for (const [fk, fv] of Object.entries(v)) {
          if (fk === 'body' || fk === 'headings') fontOk(fv, `style.font.${fk}`)
          else out.push(`style.font.${fk} isn't a font setting (body, headings).`)
        }
    } else if (k === 'colors') {
      if (!isObj(v)) out.push('style.colors should be { light, dark }.')
      else
        for (const [mode, p] of Object.entries(v)) {
          if (mode !== 'light' && mode !== 'dark') out.push(`style.colors.${mode} isn't light or dark.`)
          else if (!isObj(p)) out.push(`style.colors.${mode} should be { bg, text, accent }.`)
          else for (const c of ['bg', 'text', 'accent']) if (typeof p[c] !== 'string' || !HEX.test(p[c])) out.push(`style.colors.${mode}.${c} should be a hex color like #1a1a1a.`)
        }
    } else if (k === 'type') {
      if (!isObj(v)) out.push('style.type should be an object of text roles.')
      else
        for (const [role, t] of Object.entries(v)) {
          if (!(TYPE_ROLES as readonly string[]).includes(role)) out.push(`style.type.${role} isn't a text role (${TYPE_ROLES.join(', ')}).`)
          else if (!isObj(t)) out.push(`style.type.${role} should be an object like { "size": 16, "weight": 500 }.`)
          else
            for (const [tk, tv] of Object.entries(t)) {
              const where = `style.type.${role}.${tk}`
              if (!Object.hasOwn(TYPE_RULES, tk)) out.push(`${where} isn't a text setting (${Object.keys(TYPE_RULES).join(', ')}).`)
              else if (tk === 'font') fontOk(tv, where)
              else if (tk === 'italic') {
                if (typeof tv !== 'boolean') out.push(`${where} should be true or false.`)
              } else {
                const p = checkValue(TYPE_RULES[tk as keyof TypeStyle], tv, where)
                if (p) out.push(p)
              }
            }
        }
    } else if (Object.hasOwn(STYLE_RULES, k)) {
      const p = checkValue(STYLE_RULES[k as keyof typeof STYLE_RULES], v, `style.${k}`)
      if (p) out.push(p)
    } else out.push(`style.${k} isn't a style setting.`)
  }
  return out
}

/**
 * The style a site is built with: the template, then the site's own `style` on top,
 * keeping only values that pass `checkStyle`'s rules. Null when the site sets
 * neither, so it keeps Hatch's look exactly.
 */
export function resolveStyle(template: unknown, style: unknown, own: readonly OwnTemplate[] = []): SiteStyle | null {
  const t = TEMPLATES.find((x) => x.id === template)
  // A saved template is its base with its own settings on top, then the site's on top of that
  const mine = t ? undefined : own.find((x) => x.id === template)
  if (mine) return layer(resolveStyle(mine.base ?? 'hatch', mine.style) ?? layer({}, {}), isObj(style) ? style : {})
  if (!t && !isObj(style)) return null
  if (t?.id === 'hatch' && !isObj(style)) return null
  return layer(t?.style ?? {}, isObj(style) ? style : {})
}

/** A preset with a site's raw settings on top, keeping only values that pass the rules */
function layer(preset: Partial<SiteStyle>, raw: Record<string, unknown>): SiteStyle {
  const out: SiteStyle = { ...BASE, ...structuredClone(preset), font: { ...BASE.font, ...preset.font } }
  const fonts = (Array.isArray(raw.fonts) ? raw.fonts : [])
    .filter((f): f is FontFile => isObj(f) && typeof f.name === 'string' && FONT_NAME.test(f.name) && typeof f.file === 'string' && FONT_FILE.test(f.file))
    .slice(0, 8)
  // The site's font files join a saved template's; one with the same name takes its place
  if (fonts.length)
    out.fonts = [
      ...(out.fonts ?? []).filter((x) => !fonts.some((f) => f.name === x.name)),
      ...fonts.map((f) => ({
        name: f.name,
        file: f.file,
        ...(typeof f.weight === 'number' || (typeof f.weight === 'string' && /^\d{1,4}( \d{1,4})?$/.test(f.weight)) ? { weight: f.weight } : {}),
        ...(f.style === 'italic' ? { style: 'italic' as const } : {}),
      })),
    ].slice(0, 8)
  const fontNames = new Set<string>([...Object.keys(FONT_STACKS), ...(out.fonts ?? []).map((f) => f.name)])
  const okFont = (v: unknown): v is string => typeof v === 'string' && fontNames.has(v)
  for (const [k, rule] of Object.entries(STYLE_RULES)) if (k in raw && !checkValue(rule, raw[k], k)) (out as unknown as Record<string, unknown>)[k] = raw[k]
  if (isObj(raw.font)) {
    if (okFont(raw.font.body)) out.font.body = raw.font.body
    if (okFont(raw.font.headings)) out.font.headings = raw.font.headings
  }
  if (isObj(raw.colors)) {
    const colors = { ...out.colors }
    for (const mode of ['light', 'dark'] as const) {
      const p = raw.colors[mode]
      if (isObj(p) && ['bg', 'text', 'accent'].every((c) => typeof p[c] === 'string' && HEX.test(p[c]))) colors[mode] = { bg: p.bg as string, text: p.text as string, accent: p.accent as string }
    }
    out.colors = colors
  }
  if (isObj(raw.type)) {
    const type = { ...out.type }
    for (const role of TYPE_ROLES) {
      const t = raw.type[role]
      if (!isObj(t)) continue
      const merged: TypeStyle = { ...type[role] }
      for (const [k, rule] of Object.entries(TYPE_RULES) as [keyof TypeStyle, Rule][]) {
        if (!(k in t)) continue
        if (k === 'font' ? okFont(t.font) : k === 'italic' ? typeof t.italic === 'boolean' : !checkValue(rule, t[k], k)) (merged as Record<string, unknown>)[k] = t[k]
      }
      type[role] = merged
    }
    out.type = type
  }
  // A preset's font roles that name a font the site doesn't have fall back to the body font
  for (const role of TYPE_ROLES) if (out.type?.[role]?.font && !okFont(out.type[role].font)) delete out.type[role].font
  return out
}

/** The themes a style's colors make, or null to keep the site's own themes */
export function styleThemes(s: SiteStyle | null): { light?: Theme; dark?: Theme } {
  const make = (p: Palette | undefined, appearance: 'light' | 'dark') =>
    p ? deriveTheme({ id: `site-${appearance}`, name: 'Site', appearance, tokens: { bg: p.bg, text: p.text, accent: p.accent } }) : undefined
  return { light: make(s?.colors?.light, 'light'), dark: make(s?.colors?.dark, 'dark') }
}

// -- schema -----------------------------------------------------------------------

const ruleSchema = (r: Rule, description: string): Record<string, unknown> =>
  r.kind === 'number' ? { type: 'number', minimum: r.min, maximum: r.max, description } : r.kind === 'text' ? { type: 'string', maxLength: r.max, description } : { enum: r.values, description }

const STYLE_HELP: Record<keyof typeof STYLE_RULES, string> = {
  size: 'Body text size in px',
  leading: 'Body line height',
  width: 'The column’s width in px',
  scale: 'How much bigger each heading level is. 1 is flat: headings differ by weight only',
  headingWeight: 'Heading weight',
  space: 'Vertical breathing room: 0.75 tight, 1 normal, 2 airy',
  radius: 'Corner radius in px for cards, code and pictures',
  align: 'The column in the middle of the page, or on the left',
  header: 'bar: sticky with a line under it. plain: in the page, no line. stacked: the name with the tagline under it. none: no header at all (/ still opens search)',
  headerAlign: 'left: the name on the left and the links on the right. center: the name, tagline and links centered over the column, and the footer centered too',
  tagline: 'A line under the site name, like "Design Engineer"',
  logoSize: 'The logo beside the site name in px (the logo itself is site.json’s logo, a picture in the vault)',
  logoShape: 'square: the picture with soft corners. round: cut to a circle, for a photo of you',
  hero: 'Home page: show the intro heading, or hide it and let the header carry the name',
  posts:
    'Post lists. list: title, date and description. stacked: title over description. rows: title and date on one line. years: grouped by year. table: a table with columns for title, tags and date. columns: the date in a narrow column on the left, title and description on the right. grid: cards in two columns, with the cover picture when a post has one',
  postDate: 'Where a post’s date sits in a list. side: on the right of the title. under: on its own line under the title',
  rowLines: 'Lines between rows in post lists (rows) and tables. hide: no lines, the rows sit on the page',
  postsLabel: 'The heading over the home page’s post list, like "Writing"',
  labels:
    'Home page section titles. quiet: small and faint. strong: text size, medium weight. heading: like a heading. side: small and faint in a narrow column on the left, the section beside it (stacks on phones)',
  footer: 'bar: a line above. plain: no line',
  nav: 'The header’s page links (Posts, Tags, About)',
  search: 'The header’s Search button. Pressing / still opens search',
  themeToggle: 'The header’s light and dark switch. Hidden, the site follows the reader’s system',
  dates: 'Dates on posts and in post lists',
  readingTime: 'Minutes to read beside a post’s date, like "4 min read"',
  views:
    'How many times each post was read, like "1,204 views", in post lists and beside a post’s date. Counted without cookies by Hatch’s server, or on Cloudflare Pages by the worker hatch-site build adds (see docs/view-counts.md)',
  backlinks: 'Published pages that link to a post, listed under it as "Linked from"',
  dropCap: 'The first letter of a post, large and dropped into the first lines, in the heading font',
  related: 'Up to three posts that share tags, under a post. Posts in a series (series: Name in their properties) always link their parts',
  pager: 'Older and Newer under a post. cards: two boxes. plain: two rows under a line',
  toc: 'A page’s headings as "On this page", on posts and pages with two or more. hide: none. side: beside the text on wide screens, above it on narrow ones. inline: a box above the text. float: a button at the bottom of the screen that names the heading being read and opens the list. rail: short marks at the right edge that open into the list when pointed at',
  hover: 'Pointing at a post or project in a list. list: the list’s own look (a tint, an underline on rows). underline: the title underlines. dim: the other rows fade. none: nothing changes',
  links: 'Links in text. underline: accent underline. subtle: text color with a soft line. plain: no line until hovered',
  italic: 'Italic text in posts: the body font, or a serif italic',
  code: 'Code in posts. fill: a tinted box. outline: the page’s color with a thin border',
}

const TYPE_HELP: Record<keyof TypeStyle, string> = {
  font: 'A font stack (sans, system, serif, book, mono) or a name from style.fonts',
  size: 'Size in px',
  weight: 'Weight',
  tracking: 'Letter spacing in em',
  leading: 'Line height',
  color: 'Which theme color',
  case: 'Letter case',
  italic: 'Italic or not',
}

/** The JSON Schema for `style`, so editors and agents see every setting, its range and what it does */
export function styleSchema(): Record<string, unknown> {
  const font = { type: 'string', description: 'A font stack (sans, system, serif, book, mono) or a name from style.fonts' }
  const hex = { type: 'string', pattern: '^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$' }
  const palette = { type: 'object', properties: { bg: hex, text: hex, accent: hex }, required: ['bg', 'text', 'accent'], additionalProperties: false }
  const typeProps = Object.fromEntries(
    Object.entries(TYPE_RULES).map(([k, r]) => [k, k === 'italic' ? { type: 'boolean', description: TYPE_HELP.italic } : k === 'font' ? font : ruleSchema(r, TYPE_HELP[k as keyof TypeStyle])]),
  )
  return {
    type: 'object',
    description: 'Blogs and portfolios: typed changes on top of the template. Every value is a named choice or a number in a range',
    properties: {
      font: { type: 'object', properties: { body: font, headings: font }, additionalProperties: false, description: 'Fonts for text and headings' },
      ...Object.fromEntries(Object.entries(STYLE_RULES).map(([k, r]) => [k, ruleSchema(r, STYLE_HELP[k as keyof typeof STYLE_RULES])])),
      colors: {
        type: 'object',
        properties: { light: palette, dark: palette },
        additionalProperties: false,
        description: 'bg, text and accent for light and dark. Hatch works out the rest and keeps text readable. Set here, they take the place of the site’s themes',
      },
      fonts: {
        type: 'array',
        maxItems: 8,
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', pattern: FONT_NAME.source },
            file: { type: 'string', pattern: '\\.(woff2?|ttf|otf)$' },
            weight: { oneOf: [{ type: 'number' }, { type: 'string', pattern: '^\\d{1,4}( \\d{1,4})?$' }] },
            style: { enum: ['normal', 'italic'] },
          },
          required: ['name', 'file'],
          additionalProperties: false,
        },
        description: 'Font files in the vault, named for font settings, like { "name": "Brand Sans", "file": "Fonts/brand.woff2", "weight": "100 900" }',
      },
      type: {
        type: 'object',
        properties: Object.fromEntries(TYPE_ROLES.map((r) => [r, { type: 'object', properties: typeProps, additionalProperties: false }])),
        additionalProperties: false,
        description: `One text role at a time: ${TYPE_ROLES.join(', ')}`,
      },
    },
    additionalProperties: false,
  }
}
