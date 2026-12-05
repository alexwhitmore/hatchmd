// The Hatch Markdown AST. Inline content is flat (text runs carry marks),
// which maps 1:1 onto ProseMirror and keeps serialization simple.

export type Mark =
  | { type: 'strong' }
  | { type: 'em' }
  | { type: 'code' }
  | { type: 'strike' }
  | { type: 'highlight' }
  | { type: 'link'; href: string; title?: string }
  /** Text kept exactly as written: inline HTML, math, footnote refs, reference links */
  | { type: 'raw' }

export type Inline =
  | { type: 'text'; text: string; marks: Mark[] }
  | { type: 'wikilink'; target: string; alias?: string; embed: boolean; marks: Mark[] }
  | { type: 'image'; src: string; alt: string; title?: string; marks: Mark[] }
  | { type: 'hardBreak'; style: 'spaces' | 'backslash' }
  | { type: 'softBreak' }

export interface ListItem {
  checked: boolean | null
  children: Block[]
}

export type Block =
  | { type: 'paragraph'; content: Inline[] }
  | { type: 'heading'; level: number; content: Inline[]; setext?: '=' | '-' }
  | { type: 'code'; lang: string; text: string; fence: string }
  | { type: 'math'; text: string }
  | { type: 'quote'; children: Block[]; callout?: Callout }
  | {
      type: 'list'
      ordered: boolean
      start: number
      marker: string
      tight: boolean
      items: ListItem[]
    }
  | { type: 'hr'; raw: string }
  /** `widths`: relative column widths, one per column, from the dash counts under the header. Absent when the columns share the width evenly */
  | { type: 'table'; align: TableAlign[]; rows: Inline[][][]; widths?: number[] }
  | { type: 'raw'; kind: 'table' | 'html' | 'def' | 'indent'; text: string }

export type TableAlign = 'left' | 'center' | 'right' | null

export interface Callout {
  kind: string
  title: string
  fold: '' | '+' | '-'
}

/** A top-level block plus the exact source it came from. */
export interface SourceBlock {
  block: Block
  /** Exact source text of the block, no surrounding newlines. */
  src: string
  /** Exact whitespace between the previous block (or frontmatter) and this one. */
  gap: string
}

export interface MarkdownDocument {
  /** Raw frontmatter including the --- fences and its trailing newline, or null. */
  frontmatter: string | null
  blocks: SourceBlock[]
  /** Exact text after the last block (usually a single newline). */
  trailing: string
}
