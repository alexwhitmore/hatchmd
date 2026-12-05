'use client'

import '@hatch/app/grid.css'
import { SheetGrid } from '@hatch/app/grid'
import { shadcnTokens } from './hatch-theme'

/**
 * Hatch's spreadsheet grid: a CSV drawn a screenful at a time (a million rows
 * open as fast as ten), with selection, copy and paste, editing in place,
 * sort, filter, find, and adding or taking out rows and columns from the
 * right-click menu. `onChange` gets the file's new bytes.
 */
export function Grid({ csv, onChange, name = 'Sheet', className = '' }: { csv: string | Uint8Array; onChange?(data: Uint8Array): void; name?: string; className?: string }) {
  return (
    <div style={shadcnTokens} className={`flex h-96 flex-col overflow-hidden rounded-xl border bg-background ${className}`}>
      <SheetGrid data={csv} name={name} onChange={onChange} />
    </div>
  )
}
