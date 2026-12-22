import type { CustomPart } from './custom.ts'

/**
 * The blocks Hatch knows. Each is a fenced code block whose language is the
 * block's name, with YAML inside (tabs use `tab:` lines instead), so it reads
 * fine as plain text in Obsidian or on GitHub.
 */

export type KeyType = 'text' | 'number' | 'boolean' | 'enum' | 'list' | 'link' | 'image' | 'date' | 'items'

/** One key a block accepts: its name, type and what it means. Drives checking and suggestions. */
export interface KeySpec {
  /** The key as written in the block */
  name: string
  /** What kind of value it takes */
  type: KeyType
  /** One line, shown next to the suggestion */
  doc: string
  /** Flag a warning when the key is missing */
  required?: boolean
  /** For enums */
  values?: readonly string[]
  /** For `items`: the keys each list item has */
  itemKeys?: KeySpec[]
  /** Suggestions for each line of a list */
  listValues?: { label: string; doc: string }[]
  /** Used when the key is left out (custom components) */
  default?: string
}

/** Describes one block: its name, keys and a starter example. */
export interface BlockDef {
  /** The fence language, for example "callout". Lower case. */
  name: string
  /** Human name shown in the slash menu */
  title: string
  /** One line about what the block does */
  doc: string
  /** A single character shown beside the title */
  glyph: string
  /** Words the slash menu matches */
  keywords: string
  /** `yaml` (the default), `tabs` (tab: lines with Markdown between) or `markdown` (all of it is Markdown) */
  body?: 'yaml' | 'tabs' | 'markdown'
  /** For `tabs` bodies: the word that starts each part. Default: tab */
  marker?: string
  keys: KeySpec[]
  /** What the slash menu inserts */
  example: string
  /** Set for the vault's own components (see custom.ts) */
  custom?: CustomPart
  /** For `markdown` bodies that aren't Markdown: how to write one, for agents */
  syntax?: string
}

/** Where a form can sit in the page. `full` takes the whole width of the text */
export const FORM_ALIGNS = ['left', 'center', 'right', 'full'] as const
/** One of FORM_ALIGNS: left (the default), center, right or full */
export type FormAlign = (typeof FORM_ALIGNS)[number]
/** Read a form's `align` value. Anything else is the default, left */
export const formAlign = (v: unknown): FormAlign => {
  const s = typeof v === 'string' ? v.trim().toLowerCase() : ''
  return (FORM_ALIGNS as readonly string[]).includes(s) ? (s as FormAlign) : 'left'
}

/** Field kinds a form understands, in the order suggestions show them */
export const FORM_FIELD_TYPES = [
  { label: 'long', doc: 'A big text box' },
  { label: 'email', doc: 'Checks for an email address' },
  { label: 'checkbox', doc: 'A tick box' },
  { label: 'A | B | C', doc: 'A list to choose from' },
]

/** Every block Hatch knows, in slash menu order. */
export const BLOCKS: BlockDef[] = [
  {
    name: 'form',
    title: 'Form',
    doc: 'A form on your published site. Responses come into your vault as notes.',
    glyph: '☰',
    keywords: 'input survey contact signup fields',
    keys: [
      { name: 'title', type: 'text', doc: 'Shown above the form' },
      { name: 'folder', type: 'text', doc: 'Where responses are saved', required: true },
      {
        name: 'fields',
        type: 'list',
        doc: 'One field per line. * makes it required',
        required: true,
        listValues: [
          { label: 'Name*', doc: 'A required one-line field' },
          { label: 'Email (email)*', doc: 'A required email field' },
          { label: 'Message (long)', doc: 'A big text box' },
          { label: 'Topic (Sales | Support)', doc: 'A list to choose from' },
          { label: 'Keep me posted (checkbox)', doc: 'A tick box' },
        ],
      },
      { name: 'button', type: 'text', doc: 'The send button. Default: Send' },
      { name: 'thanks', type: 'text', doc: 'Shown after someone sends it' },
      { name: 'align', type: 'enum', doc: 'Where the form sits: left, center, right, or full for the whole width. Default: left', values: FORM_ALIGNS },
    ],
    example: 'title: Get in touch\nfolder: Leads\nfields:\n  - Name*\n  - Email (email)*\n  - Message (long)\nbutton: Send\n',
  },
  {
    name: 'chart',
    title: 'Chart',
    doc: 'A bar, line or pie chart. Same format as the Obsidian Charts plugin.',
    glyph: '▥',
    keywords: 'graph bar line pie plot data',
    keys: [
      { name: 'type', type: 'enum', doc: 'What kind of chart', values: ['bar', 'line', 'pie'], required: true },
      { name: 'labels', type: 'list', doc: 'Names along the bottom, like [Mon, Tue, Wed]' },
      {
        name: 'series',
        type: 'items',
        doc: 'The numbers. One series per line of data',
        itemKeys: [
          { name: 'title', type: 'text', doc: 'What this series is' },
          { name: 'data', type: 'list', doc: 'One number per label, like [1, 2, 3]' },
          { name: 'y', type: 'text', doc: 'With url: where this series\u2019 numbers are in the answer, like days.*.count' },
        ],
      },
      { name: 'title', type: 'text', doc: 'Shown above the chart' },
      { name: 'beginAtZero', type: 'boolean', doc: 'Start the axis at 0. Default: true' },
      { name: 'values', type: 'boolean', doc: 'Write each number over its bar. Default: false' },
      {
        name: 'format',
        type: 'enum',
        doc: 'How numbers read on the axis, in the tooltip and over bars: $250k with currency, 40% with percent. Default: number',
        values: ['number', 'currency', 'percent'],
      },
      { name: 'currency', type: 'text', doc: 'With format: currency, its three-letter code, like EUR or GBP. Default: USD' },
      { name: 'colors', type: 'list', doc: 'A color per series (or pie slice), in order: default, blue, green, yellow, purple, pink, teal or gray' },
      { name: 'collection', type: 'link', doc: 'Chart a collection instead, like Books.base' },
      { name: 'view', type: 'text', doc: "The collection's view to use. Default: the first" },
      { name: 'x', type: 'text', doc: 'One bar per value of this property, like status. With url: where the labels are, like days.*.date' },
      { name: 'y', type: 'text', doc: 'Add up this property, like pages. Default: count notes. With url: where the numbers are' },
      { name: 'aggregate', type: 'enum', doc: 'How to add up y. Default: sum', values: ['sum', 'average', 'min', 'max', 'count'] },
      { name: 'url', type: 'text', doc: 'Chart live numbers from a JSON web address, with x and y as paths into it' },
      { name: 'source', type: 'text', doc: "Chart a plugin's source instead, like fleet/runs, with x and y as paths into its answer" },
      {
        name: 'every',
        type: 'enum',
        doc: 'With url or source: how often to read it again. Default: 1h (1m for a source). 30s and 1m are for sources',
        values: ['30s', '1m', '5m', '15m', '30m', '1h', '6h', '12h', '1d'],
      },
      { name: 'last', type: 'number', doc: 'With url: only the last this many points, like 30' },
    ],
    example: 'type: bar\nlabels: [Mon, Tue, Wed, Thu, Fri]\nseries:\n  - title: Pages read\n    data: [12, 30, 8, 22, 15]\n',
  },
  {
    name: 'progress',
    title: 'Progress bar',
    doc: 'How far along something is.',
    glyph: '▰',
    keywords: 'percent goal bar done',
    keys: [
      { name: 'value', type: 'number', doc: 'How much is done', required: true },
      { name: 'max', type: 'number', doc: 'The total. Default: 100' },
      { name: 'title', type: 'text', doc: 'Shown above the bar' },
      { name: 'label', type: 'text', doc: 'The same as title (an older name)' },
    ],
    example: 'title: Chapters written\nvalue: 7\nmax: 12\n',
  },
  {
    name: 'button',
    title: 'Button',
    doc: 'A link that looks like a button.',
    glyph: '⏺',
    keywords: 'link cta action',
    keys: [
      { name: 'text', type: 'text', doc: 'What the button says', required: true },
      { name: 'link', type: 'link', doc: 'A web address or [[a note]]', required: true },
      { name: 'style', type: 'enum', doc: 'How it looks. Default: primary', values: ['primary', 'secondary'] },
    ],
    example: 'text: Read the guide\nlink: "[[Welcome]]"\n',
  },
  {
    name: 'toc',
    title: 'Table of contents',
    doc: "Links to this note's headings.",
    glyph: '≡',
    keywords: 'contents outline headings index',
    keys: [
      { name: 'title', type: 'text', doc: 'Shown above the list. Default: Contents' },
      { name: 'depth', type: 'number', doc: 'Deepest heading level shown, 1 to 6. Default: 3' },
    ],
    example: 'depth: 3\n',
  },
  {
    name: 'pages',
    title: 'Page tree',
    doc: "A folder's notes as a tree of links, with their descriptions. It follows the folder: new, moved and renamed notes show up by themselves.",
    glyph: '⌥',
    keywords: 'page tree pages list folder index section contents children sitemap category',
    keys: [
      { name: 'folder', type: 'link', doc: 'Which folder, like "[[Guides]]". Default: the folder this note is in' },
      { name: 'depth', type: 'number', doc: 'How many folder levels to show, 1 to 6. Default: 2' },
      { name: 'title', type: 'text', doc: 'Shown above the tree. Default: none' },
      { name: 'descriptions', type: 'boolean', doc: "Show each page's description under its name. Default: true" },
      { name: 'look', type: 'enum', doc: 'tree: nested links. cards: a card for each page and folder at the top level. Default: tree', values: ['tree', 'cards'] },
    ],
    example: 'depth: 2\n',
  },
  {
    name: 'posts',
    title: 'Post list',
    doc: 'Where a published blog or portfolio lists its posts, newest first. On the home page it takes the place of the list Hatch adds at the end.',
    glyph: '☰',
    keywords: 'blog writing latest articles list feed',
    keys: [
      { name: 'title', type: 'text', doc: 'Shown above the list, like Writing. Default: none' },
      { name: 'limit', type: 'number', doc: 'How many to show, newest first. Default: all' },
    ],
    example: 'title: Writing\n',
  },
  {
    name: 'tabs',
    title: 'Tabs',
    doc: 'Content split into tabs. Each "tab: Name" line starts one. Settings go on their own lines above the first tab.',
    glyph: '⊟',
    keywords: 'switch panels sections',
    body: 'tabs',
    keys: [
      {
        name: 'sync',
        type: 'text',
        doc: "Which tabs switch together, remembering the reader's pick: every tabs block with the same name. off: these switch on their own. Default: tabs with the same tab names switch together",
      },
      { name: 'open', type: 'text', doc: 'The name of the tab shown first. Default: the first tab' },
    ],
    example: 'tab: First\nWhat the first tab says.\n\ntab: Second\nWhat the second tab says.\n',
  },
  {
    name: 'steps',
    title: 'Steps',
    doc: 'Numbered steps, each with a title and Markdown under it. Each "step: Title" line starts one. Settings go on their own lines above the first step.',
    glyph: '①',
    keywords: 'guide tutorial howto install procedure numbered',
    body: 'tabs',
    marker: 'step',
    keys: [{ name: 'start', type: 'number', doc: "The first step's number, to carry on from steps earlier on the page. Default: 1" }],
    example: 'step: Install the app\nDownload it and open it.\n\nstep: Make your first note\nPress **New note** and start typing.\n',
  },
  {
    name: 'columns',
    title: 'Columns',
    doc: 'Content side by side: a picture next to text, or two paragraphs. Each "column:" line starts one, and "column: 2" makes it twice as wide. Up to 4. They stack on phones.',
    glyph: '▥',
    keywords: 'side by side layout split two three grid',
    body: 'tabs',
    marker: 'column',
    keys: [],
    example: 'column:\nWhat goes on the left.\n\ncolumn:\nWhat goes on the right.\n',
  },
  {
    name: 'preview',
    title: 'Preview',
    doc: 'Shows Markdown or HTML the way it looks, in a frame, with its source under View code. For documenting what something looks like.',
    glyph: '◫',
    keywords: 'example demo showcase live component source code',
    body: 'markdown',
    keys: [],
    example: '> [!tip] Previews\n> Readers see this as it looks, and its source under View code.\n',
  },
  {
    name: 'demo',
    title: 'Demo',
    doc: 'A working page from your vault in a frame, like a built component example. Its scripts run walled off from the site. Shows on the published site.',
    glyph: '▣',
    keywords: 'live example component sandbox iframe playground',
    keys: [
      { name: 'src', type: 'link', doc: 'An HTML page in your vault, like "[[previews/button/index.html]]". Files next to it come along', required: true },
      { name: 'height', type: 'number', doc: 'How tall the frame is, in pixels. Default: 280' },
      { name: 'fit', type: 'boolean', doc: "The frame takes its page's height once it loads, so nothing inside scrolls. height is its height until then. Default: false" },
      { name: 'title', type: 'text', doc: 'What screen readers call the demo. Default: Demo' },
    ],
    example: 'src: "[[previews/button/index.html]]"\nheight: 240\n',
  },
  {
    name: 'files',
    title: 'File tree',
    doc: 'Folders and files as a tree, from a list. A name ending in / is a folder, **bold** marks one to notice, and text after # is a note beside it.',
    glyph: '⌸',
    keywords: 'folder directory structure project tree layout',
    body: 'markdown',
    keys: [],
    example: '- src/\n  - components/\n    - **button.tsx** # the one you add\n  - app.tsx\n- package.json\n',
  },
  {
    name: 'prompt',
    title: 'Prompt for agents',
    doc: 'A prompt readers hand to their AI agent to set something up, with a copy button and links that open it in Claude Code, Codex or Cursor. An install command can go above it.',
    glyph: '❯',
    keywords: 'agent ai setup install prompt claude codex cursor chatgpt llm',
    keys: [
      { name: 'title', type: 'text', doc: 'Shown above it, like Set up with your agent. Default: none' },
      { name: 'command', type: 'text', doc: 'An install command shown above the prompt, with its own copy button' },
      { name: 'prompt', type: 'text', doc: 'What the agent is asked to do. Write "prompt: |" and the text on the lines under it', required: true },
      {
        name: 'apps',
        type: 'list',
        doc: 'Where the Open in links go, in order. Default: [claude-code, codex, cursor]. Links to apps are hidden on phones',
        listValues: [
          { label: 'claude-code', doc: 'Claude Code on the computer' },
          { label: 'codex', doc: 'Codex in the ChatGPT desktop app' },
          { label: 'cursor', doc: 'Cursor' },
          { label: 'claude', doc: 'A new chat on claude.ai' },
          { label: 'chatgpt', doc: 'A new chat on chatgpt.com' },
        ],
      },
    ],
    example:
      'title: Set up with your agent\ncommand: npm install my-package\nprompt: |\n  Set up my-package in this project. Read https://example.com/llms.txt first.\n  Look at the project before you change anything, then ask me about the settings, with your recommendation first.\n',
  },
  {
    name: 'sketch',
    title: 'Sketch',
    doc: 'A hand-drawn diagram from plain lines like "idea -> draft -> ship". Boxes, arrows and handwriting draw themselves in, in your theme colors.',
    glyph: '✎',
    keywords: 'diagram flow drawing hand drawn whiteboard excalidraw tldraw arrows boxes doodle',
    body: 'markdown',
    keys: [],
    syntax:
      '- One line each: a chain of arrows (a -> b -> c), or one thing on its own. The same name is the same thing.\n- Arrows: -> points right, <- points back, <-> both ways, -- a plain line. "a -> b: why" writes a note on the last arrow.\n- Shapes: plain text is a box, (text) a rounded one, <text> or {text} a diamond for a choice. *text* colors it in, to point at the one that matters.\n- Settings, each on its own line: direction: right, down or auto (the default: right, and down on narrow screens). title: what screen readers say. animate: off draws it still.\n- Keep it small: up to 30 things, names of a few words.',
    example: 'idea -> draft -> *ship*\ndraft -> (feedback) -> draft: again\n',
  },
  {
    name: 'cards',
    title: 'Cards',
    doc: 'Linked cards in a grid, for pointing readers to the next pages.',
    glyph: '▦',
    keywords: 'grid links overview navigation tiles columns',
    keys: [
      { name: 'cols', type: 'number', doc: 'Cards in a row on wide screens, 1 to 4. Default: 2' },
      { name: 'look', type: 'enum', doc: 'cards: boxes in a grid. list: quiet rows, a title over its line, like a list of projects. Default: cards', values: ['cards', 'list'] },
      {
        name: 'items',
        type: 'items',
        doc: 'The cards. One "- title:" per card',
        required: true,
        itemKeys: [
          { name: 'title', type: 'text', doc: 'The card title', required: true },
          { name: 'text', type: 'text', doc: 'A line or two under the title' },
          { name: 'link', type: 'link', doc: 'A web address or [[a note]] the card opens' },
        ],
      },
    ],
    example:
      'cols: 2\nitems:\n  - title: Quickstart\n    text: Set up in five minutes.\n    link: "[[Quickstart]]"\n  - title: Guides\n    text: Step by step help for common tasks.\n    link: "[[Guides]]"\n',
  },
]

// -- the vault's own components ----------------------------------------------------------

let custom: BlockDef[] = []
let everything: BlockDef[] = BLOCKS
const listeners = new Set<() => void>()
/** Goes up by one each time the vault's components change */
export let customVersion = 0

/**
 * Set the open vault's own components (read with `readComponent`). Names that
 * clash with a built-in one are skipped. Editors and previews listening with
 * `onCustomBlocks` redraw.
 */
export function setCustomBlocks(list: BlockDef[]) {
  const seen = new Set(BLOCKS.map((b) => b.name))
  custom = []
  for (const b of list) {
    if (seen.has(b.name)) continue
    seen.add(b.name)
    custom.push(b)
  }
  everything = custom.length ? [...BLOCKS, ...custom] : BLOCKS
  customVersion++
  for (const fn of listeners) fn()
}

/** The vault's own components */
export const customBlocks = (): readonly BlockDef[] => custom
/** Every component: the built-in ones, then the vault's own */
export const allBlocks = (): readonly BlockDef[] => everything
/** Call `fn` when the vault's components change. Returns a function that stops listening */
export function onCustomBlocks(fn: () => void): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** Look up a block by name, ignoring case. Undefined when the name is not a block. */
export const blockDef = (name: string): BlockDef | undefined => {
  const n = name.toLowerCase()
  return BLOCKS.find((b) => b.name === n) ?? (custom.length ? custom.find((b) => b.name === n) : undefined)
}
