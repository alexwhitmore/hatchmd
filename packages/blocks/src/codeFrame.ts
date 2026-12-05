/**
 * Where a component file goes wrong, shown the way Vite's error overlay shows
 * a bad line: the line with a few around it, numbered, the bad one marked.
 * The settings list draws it under the error, and the chat and MCP tools get
 * it as text, so whoever fixes the file sees the spot, not just a message.
 */

/** One line of a code frame */
export interface FrameLine {
  /** Its line number in the file, from 1 */
  n: number
  text: string
  /** The line the error is on */
  at: boolean
}

/**
 * The line in a component file (from 1) that an error message points at, or
 * null when it can't tell. Understands the readers' own wording: "(line 4)"
 * from the YAML reader, "Line 3:" for a line of the template, and a quoted
 * piece of the file ("{{titel}}", a CSS selector) found in the file itself.
 */
export function errorLine(source: string, message: string): number | null {
  const lines = source.split('\n')
  const yaml = /\(line (\d+)\)/.exec(message)
  if (yaml) return clamp(Number(yaml[1]), lines.length)
  // Template lines count from the first line after "template: |"
  const inTemplate = /^Line (\d+):/.exec(message)
  const start = lines.findIndex((l) => /^template:\s*[|>]/.test(l))
  if (inTemplate && start >= 0) return clamp(start + 1 + Number(inTemplate[1]), lines.length)
  // A quoted piece of the file: the first line that holds it
  for (const m of message.matchAll(/"([^"\n]{2,80})"/g)) {
    const i = lines.findIndex((l) => l.includes(m[1]!))
    if (i >= 0) return i + 1
  }
  return null
}

const clamp = (n: number, max: number) => (n >= 1 && n <= max ? n : null)

/** The lines around `line`: `around` before and after it */
export function codeFrame(source: string, line: number, around = 2): FrameLine[] {
  // The empty "line" after a file's last newline isn't one
  const lines = source.replace(/\n$/, '').split('\n')
  const from = Math.max(1, line - around)
  const to = Math.min(lines.length, line + around)
  const out: FrameLine[] = []
  for (let n = from; n <= to; n++) out.push({ n, text: lines[n - 1]!, at: n === line })
  return out
}

/** A frame as plain text, for the chat and MCP tools: "> 12 | <div>" marks the bad line */
export function codeFrameText(frame: FrameLine[]): string {
  const width = String(frame.at(-1)?.n ?? 0).length
  return frame.map((l) => `${l.at ? '>' : ' '} ${String(l.n).padStart(width)} | ${l.text}`).join('\n')
}
