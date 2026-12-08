/** One problem the docs lint found */
export interface Diagnostic {
  code: string
  message: string
  severity: string
  filename: string
  line: number
  column: number
}
/** Whether the docs lint reads this repo-relative file */
export function docsApply(file: string): boolean
/** Problems in one Markdown file, given its repo-relative path and text */
export function docsDiagnostics(file: string, text: string): Diagnostic[]
/** Whole-repo problems: stray write-ups, guides missing from docs/README.md, links to the private repo */
export function repoDocsDiagnostics(): Diagnostic[]
