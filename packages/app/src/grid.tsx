/**
 * Hatch's spreadsheet grid on its own, for other apps: a CSV or TSV drawn a
 * screenful at a time (a million rows open as fast as ten), with selection,
 * copy and paste, editing in place, sort, filter, find, and adding and
 * taking out rows and columns from the right-click menu. Pair it with
 * `@hatch/app/grid.css`.
 *
 *   <SheetGrid data={csvText} onChange={(bytes) => save(bytes)} />
 */
import { FOUNDATION_DARK, hatchDark, hatchLight, themeToCss } from '@hatch/theme'
import { useLayoutEffect, useMemo } from 'react'
import { CsvGrid } from './components/CsvGrid.tsx'

/**
 * Hatch's colors as defaults the host page can override: light, dark under .dark or data-theme="dark", put first
 * in <head> so any --h-* the page sets wins. Skipped when the editor package has already put them there
 */
function installColors() {
  if (typeof document === 'undefined' || document.querySelector('style[data-hatch-editor], style[data-hatch-colors]')) return
  const block = (sel: string, vars: Record<string, string>) =>
    `${sel} {${Object.entries(vars)
      .map(([k, v]) => `${k}: ${v};`)
      .join('')}}`
  const style = document.createElement('style')
  style.dataset.hatchColors = ''
  style.textContent =
    block(':root, :host', themeToCss(hatchLight)) + block(':root:where(.dark, [data-theme="dark"]), :where(.dark, [data-theme="dark"])', { ...FOUNDATION_DARK, ...themeToCss(hatchDark) })
  document.head.prepend(style)
}

export interface SheetGridProps {
  /** The file: its text, or its bytes as read */
  data: string | Uint8Array
  /** Tab-separated rather than comma-separated */
  tsv?: boolean
  /** What screen readers call the grid */
  name?: string
  /** Keeps column widths apart when a page has more than one grid. The name unless you say */
  id?: string
  /** Every edit: the file's new bytes, with only the rows that changed rewritten */
  onChange?(data: Uint8Array): void
  /** Something to tell the person, such as a paste that was too big. Logged when left out */
  onNotice?(message: string, kind: 'error' | 'warning'): void
}

export function SheetGrid({ data, tsv = false, name = 'Sheet', id, onChange, onNotice }: SheetGridProps) {
  useLayoutEffect(installColors, [])
  const bytes = useMemo(() => (typeof data === 'string' ? new TextEncoder().encode(data) : data), [data])
  return <CsvGrid data={bytes} tab={tsv} name={name} path={id ?? name} onChange={onChange} onNotice={onNotice} />
}
