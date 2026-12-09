/** One problem the design lint found */
export interface Diagnostic {
  code: string
  message: string
  severity: string
  filename: string
  line: number
  column: number
}
/** Whether the design lint reads this repo-relative stylesheet */
export function designApplies(file: string): boolean
/** Design problems in one stylesheet, given its repo-relative path and text */
export function designDiagnostics(file: string, text: string): Diagnostic[]
