import { STYLE_RULES, type Rule, type SiteStyle } from './siteStyle.ts'

/*
 * Every style setting as a person sees it: a plain label, where it sits in the
 * Look panel, the words for each choice, and the plain asks that mean it ("airier",
 * "bolder headings"). The Publish panel draws its controls from this list, the
 * schema puts the asks in each setting's description, and `styleGuide()` gives
 * agents the whole map, so a change asked for in words lands on the right setting.
 */

export type StyleKey = keyof typeof STYLE_RULES
export type StyleGroup = 'Text' | 'Layout' | 'Blocks' | 'Header' | 'Posts' | 'Details'
/** Blocks: the parts of a page that come in several versions, swapped whole (the header, post lists, On this page, Older and Newer, the footer) */
export const STYLE_GROUPS: readonly StyleGroup[] = ['Text', 'Layout', 'Blocks', 'Header', 'Posts', 'Details']

export interface StyleField {
  key: StyleKey | 'font.body' | 'font.headings'
  group: StyleGroup
  label: string
  /** A smaller heading inside the group, where it starts a new part (Posts: Lists, then Each post) */
  part?: string
  /** For numbers: the slider's step and unit */
  step?: number
  unit?: string
  /** For choices: the words for each value, in order */
  choices?: Record<string, string>
  /** What people say when they mean this setting, and which way it goes */
  asks: string[]
}

const FONTS = { sans: 'Sans', system: 'System', serif: 'Serif', book: 'Book serif', mono: 'Mono' }
const SHOW = { show: 'Show', hide: 'Hide' }

export const STYLE_FIELDS: readonly StyleField[] = [
  { key: 'font.body', group: 'Text', label: 'Text font', choices: FONTS, asks: ['serif or sans text', 'a bookish feel (book)', 'code-like, terminal look (mono)'] },
  { key: 'font.headings', group: 'Text', label: 'Heading font', choices: FONTS, asks: ['serif headings', 'headings in a different face from the text'] },
  { key: 'size', group: 'Text', label: 'Text size', step: 1, unit: 'px', asks: ['bigger or smaller text', 'easier to read (up)', 'denser (down)'] },
  { key: 'leading', group: 'Text', label: 'Line height', step: 0.05, asks: ['more room between lines (up)', 'tighter lines (down)'] },
  { key: 'scale', group: 'Text', label: 'Heading sizes', step: 0.05, asks: ['bigger headings (up)', 'flatter, calmer headings (down; 1 means weight only)'] },
  { key: 'headingWeight', group: 'Text', label: 'Heading weight', step: 50, asks: ['bolder headings (up)', 'lighter headings (down)'] },
  { key: 'width', group: 'Layout', label: 'Column', step: 4, unit: 'px', asks: ['narrower or wider text column', 'shorter lines (down)'] },
  { key: 'space', group: 'Layout', label: 'Spacing', step: 0.05, asks: ['airier, more breathing room (up)', 'tighter, more compact (down)'] },
  { key: 'align', group: 'Layout', label: 'Column sits', choices: { center: 'Center', left: 'Left' }, asks: ['left-aligned page', 'centered page'] },
  { key: 'radius', group: 'Layout', label: 'Corners', step: 1, unit: 'px', asks: ['rounder corners (up)', 'square corners (0)'] },
  {
    key: 'header',
    group: 'Blocks',
    label: 'Header',
    choices: { bar: 'Bar', plain: 'Plain', stacked: 'Name and tagline', none: 'None' },
    asks: ['sticky header (bar)', 'no line under the header (plain)', 'name with a line about me under it (stacked)', 'no header at all, no site name on top (none)'],
  },
  {
    key: 'headerAlign',
    group: 'Header',
    label: 'Header sits',
    choices: { left: 'Left', center: 'Center' },
    asks: ['centered name and links on top (center)', 'centered header and footer, like a title page (center)'],
  },
  { key: 'tagline', group: 'Header', label: 'Tagline', asks: ['a line under my name', 'my role or one line about me'] },
  { key: 'logoSize', group: 'Header', label: 'Logo size', step: 2, unit: 'px', asks: ['bigger or smaller logo or avatar'] },
  { key: 'logoShape', group: 'Header', label: 'Logo shape', choices: { square: 'Square', round: 'Round' }, asks: ['round avatar, a circle photo (round)'] },
  { key: 'nav', group: 'Header', label: 'Page links', choices: SHOW, asks: ['hide the header links', 'a cleaner header'] },
  { key: 'search', group: 'Header', label: 'Search button', choices: SHOW, asks: ['hide search (/ still opens it)'] },
  { key: 'themeToggle', group: 'Header', label: 'Light and dark switch', choices: SHOW, asks: ['hide the dark mode button'] },
  { key: 'hero', group: 'Header', label: 'Home heading', choices: SHOW, asks: ['no big title on the home page'] },
  {
    key: 'posts',
    group: 'Blocks',
    label: 'Post lists',
    choices: {
      list: 'Title, date and description',
      stacked: 'Title over description',
      rows: 'Title and date on one line',
      years: 'Grouped by year',
      table: 'Table with columns',
      columns: 'Date on the left',
      grid: 'Cards in two columns',
    },
    asks: [
      'an archive look (years)',
      'compact list (rows)',
      'show descriptions (list, stacked)',
      'posts as a table with columns (table)',
      'dates in a column on the left (columns)',
      'posts as cards with pictures (grid)',
    ],
  },
  {
    key: 'toc',
    group: 'Blocks',
    label: 'On this page',
    choices: { hide: 'None', side: 'Beside the text', inline: 'Above the text', float: 'Floating button', rail: 'Marks at the edge' },
    asks: ['a table of contents (side, inline)', 'sticky contents beside the post (side)', 'contents that stay out of the way (float, rail)', 'no table of contents (hide)'],
  },
  {
    key: 'pager',
    group: 'Blocks',
    label: 'Older and Newer',
    choices: { cards: 'Cards', plain: 'Plain', hide: 'Hide' },
    asks: ['no next/previous links (hide)', 'simpler next/previous (plain)'],
  },
  { key: 'footer', group: 'Blocks', label: 'Footer', choices: { bar: 'Line above', plain: 'No line' }, asks: ['no line above the footer (plain)'] },
  {
    key: 'postDate',
    group: 'Posts',
    part: 'Lists',
    label: 'Date in lists',
    choices: { side: 'Beside the title', under: 'Under the title' },
    asks: ['date under the title', 'date on its own line in the list (under)'],
  },
  { key: 'rowLines', group: 'Posts', label: 'Lines between rows', choices: SHOW, asks: ['no lines between posts (hide)', 'cleaner rows without dividers (hide)'] },
  { key: 'postsLabel', group: 'Posts', label: 'Heading over posts', asks: ['call the post list Writing, Notes or Essays'] },
  {
    key: 'labels',
    group: 'Posts',
    label: 'Section titles',
    choices: { quiet: 'Quiet', strong: 'Strong', heading: 'Heading', side: 'In a left column' },
    asks: ['louder section titles (strong, heading)', 'subtler section titles (quiet)', 'section names in a column on the left, like a CV (side)'],
  },
  { key: 'dates', group: 'Posts', part: 'Each post', label: 'Dates', choices: SHOW, asks: ['hide dates', 'timeless posts'] },
  { key: 'readingTime', group: 'Posts', label: 'Reading time', choices: SHOW, asks: ['show how long a post takes to read', 'min read'] },
  { key: 'views', group: 'Posts', label: 'View counts', choices: SHOW, asks: ['show how many people read each post', 'page views', 'view counter'] },
  { key: 'backlinks', group: 'Posts', label: 'Linked from', choices: SHOW, asks: ['show which pages link to a post', 'backlinks', 'digital garden'] },
  { key: 'dropCap', group: 'Posts', label: 'Drop cap', choices: SHOW, asks: ['big first letter', 'drop cap', 'bookish opening'] },
  { key: 'related', group: 'Posts', label: 'Related posts', choices: SHOW, asks: ['suggest more posts under each post', 'related posts by tag'] },
  {
    key: 'hover',
    group: 'Details',
    label: 'Pointing at a post',
    choices: { list: 'The list’s own', underline: 'Underline', dim: 'Dim the rest', none: 'Nothing' },
    asks: ['underline posts on hover (underline)', 'fade the other posts on hover (dim)', 'no hover effect (none)'],
  },
  { key: 'links', group: 'Details', label: 'Links', choices: { underline: 'Underline', subtle: 'Subtle', plain: 'Plain' }, asks: ['quieter links (subtle, plain)', 'obvious links (underline)'] },
  { key: 'italic', group: 'Details', label: 'Italic', choices: { normal: 'Same font', serif: 'Serif' }, asks: ['elegant serif italics'] },
  { key: 'code', group: 'Details', label: 'Code', choices: { fill: 'Filled', outline: 'Outlined' }, asks: ['lighter code blocks (outline)'] },
]

/** A field's rule: its range or its choices */
export const fieldRule = (f: StyleField): Rule => (f.key === 'font.body' || f.key === 'font.headings' ? { kind: 'text', max: 60 } : STYLE_RULES[f.key])

/** A field's value in a resolved style */
export const fieldValue = (s: SiteStyle, f: StyleField): string | number => (f.key === 'font.body' ? s.font.body : f.key === 'font.headings' ? s.font.headings : (s[f.key] ?? ''))

/**
 * The whole map for agents, in plain text: each setting, its range or choices,
 * and the asks that mean it. Shown by the MCP style tool and written beside site.json
 */
export function styleGuide(): string {
  const lines = ['Change a blog or portfolio’s look by editing "style" in .hatch/site.json. Change the fewest settings. Numbers go up for more, down for less.', '']
  for (const g of STYLE_GROUPS) {
    lines.push(`## ${g}`)
    for (const f of STYLE_FIELDS.filter((x) => x.group === g)) {
      const r = fieldRule(f)
      const takes = f.choices
        ? Object.keys(f.choices)
            .map((v) => `"${v}"`)
            .join(' | ')
        : r.kind === 'number'
          ? `${r.min} to ${r.max}${f.unit ? ` ${f.unit}` : ''}`
          : r.kind === 'text'
            ? 'text'
            : r.values.join(' | ')
      lines.push(`- ${f.key} (${f.label}): ${takes}. Asks: ${f.asks.join('; ')}.`)
    }
    lines.push('')
  }
  lines.push('Fonts: font.body and font.headings also take a name from style.fonts (font files in the vault).')
  lines.push('Colors: style.colors.light and .dark take { bg, text, accent } hex colors.')
  lines.push(
    'Blocks can also be your own: a component in .hatch/components with "part: toc" (or posts, pager) stands in for that block when site.json has "parts": { "toc": "<component name>" }. The site fills its keys (see the component guide).',
  )
  lines.push('One text role at a time: style.type.<role> with size, weight, tracking, leading, color, case, italic, font.')
  return lines.join('\n')
}
