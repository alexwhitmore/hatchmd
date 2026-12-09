/** One problem the copy lint found */
export interface Diagnostic {
  code: string
  message: string
  severity: string
  filename: string
  line: number
  column: number
}
/** Whether the copy lint reads this repo-relative file */
export function copyApplies(file: string): boolean
/** Interface copy problems in one source file, given its repo-relative path and text */
export function copyDiagnostics(file: string, text: string): Diagnostic[]
