/** One problem the boundaries lint found */
export interface Diagnostic {
  code: string
  message: string
  severity: string
  filename: string
  line: number
  column: number
}
/** The packages in layers, lowest first */
export const LAYERS: { name: string; about: string; packages: string[] }[]
/** Whether the boundaries lint reads this repo-relative file */
export function boundariesApply(file: string): boolean
/** Import rules for one file */
export function boundaryDiagnostics(file: string, text: string): Diagnostic[]
/** Layers and loops in the package graph, from every package.json under rootDir */
export function packageGraphDiagnostics(rootDir?: string, read?: (dir: string) => { name: string; runtime: string[] } | null): Diagnostic[]
