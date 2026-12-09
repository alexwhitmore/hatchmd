/** One problem the conventions lint found */
export interface Diagnostic {
  code: string
  message: string
  severity: string
  filename: string
  line: number
  column: number
}
/** Whether the conventions lint reads this repo-relative file */
export function conventionsApply(file: string): boolean
/** Convention problems in one source file, given its repo-relative path and text */
export function conventionDiagnostics(file: string, text: string): Diagnostic[]
