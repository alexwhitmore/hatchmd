import { dragEdge } from './csvGridParts.ts'
import { Button, IconButton } from './ui.tsx'

/** A column dragged narrower stops here, and wider here */
const MIN_COL = 48
const MAX_COL = 1200

/**
 * One column's heading: its name (a button that selects the column), the sort
 * button, and the edge that drags its width.
 */
export function CsvHeadCell({
  c,
  name,
  kind,
  sort,
  picked,
  width,
  left,
  onPick,
  onSort,
  onWidth,
  onFit,
}: {
  c: number
  name: string
  kind: { num: boolean; bool: boolean }
  /** Where this column is in the sort, and how many columns sort */
  sort: { at: number; desc: boolean; of: number } | null
  picked: boolean
  width: number
  left: number
  onPick(add: boolean): void
  onSort(add: boolean): void
  /** Each width while the edge drags, and `done` when it lets go */
  onWidth(w: number, done: boolean): void
  onFit(): void
}) {
  return (
    <div
      role="columnheader"
      aria-colindex={c + 2}
      aria-sort={sort ? (sort.desc ? 'descending' : 'ascending') : undefined}
      aria-selected={picked || undefined}
      className={['h-csv-cell', kind.num && 'num', kind.bool && 'bool', sort && 'sorted', picked && 'on'].filter(Boolean).join(' ')}
      style={{ width, left }}
    >
      {/* Selects the column. The keyboard reaches it too; a pointer is handled by the grid, so it can drag across columns */}
      <button type="button" className="h-base-th" onClick={(e) => e.detail === 0 && onPick(e.metaKey || e.ctrlKey)}>
        <span>{name}</span>
      </button>
      <span className="h-csv-sort">
        <IconButton
          size="xs"
          icon={sort?.desc ? 'forward' : 'back'}
          iconSize={12}
          label={`Sort by ${name}${sort ? (sort.desc ? ', descending' : ', ascending') : ''}`}
          tooltip={sort ? (sort.desc ? 'Sorted descending' : 'Sorted ascending') : 'Sort'}
          onClick={(e) => onSort(e.shiftKey)}
        />
        {sort && sort.of > 1 && (
          <span className="h-csv-sort-n" aria-hidden="true">
            {sort.at + 1}
          </span>
        )}
      </span>
      {/* Pointer only, like a table's in a note: the keyboard has nothing to drag */}
      <span
        className="h-csv-resize"
        aria-hidden="true"
        onPointerDown={(e) =>
          dragEdge(
            e,
            width,
            MIN_COL,
            MAX_COL,
            (w) => onWidth(w, false),
            (w) => onWidth(w, true),
          )
        }
        onDoubleClick={onFit}
      />
    </div>
  )
}

/** Above the grid: the filter box, a chip for each column filter, and how many rows match */
export function CsvBar<F>({
  find,
  filters,
  count,
  said,
  onFind,
  onRemove,
}: {
  find: string
  filters: { key: number; name: string; value: string; f: F }[]
  count: string
  /** What a screen reader hears as the selection moves */
  said: string
  onFind(v: string): void
  onRemove(f: F): void
}) {
  return (
    <div className="h-csv-bar">
      <input className="h-input sm" type="search" aria-label="Filter rows" placeholder="Filter rows" value={find} onChange={(e) => onFind(e.target.value)} />
      {filters.map(({ key, name, value, f }) => (
        <Button key={key} size="sm" icon="x" aria-label={`Remove filter: ${name} is ${value || 'empty'}`} onClick={() => onRemove(f)}>
          {name}: {value || 'empty'}
        </Button>
      ))}
      <span className="h-csv-count" role="status">
        {count}
      </span>
      <span className="sr-only" aria-live="polite">
        {said}
      </span>
    </div>
  )
}
