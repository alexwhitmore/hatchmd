import type { GridSort } from '../sheets/protocol.ts'
import type { MenuEntry } from './ui.tsx'

/** What the grid's right-click menu can do, given what was clicked (see CsvGrid) */
export interface GridMenuApi {
  /** Clicked: a cell, a row number (col -1) or a column heading (row -1) */
  row: number
  col: number
  /** Rows and columns the selection takes in */
  rows: number
  /** Rows an insert adds (it stops at a thousand) */
  adds: number
  cols: number
  /** Every column is picked: they can't all go */
  allCols: boolean
  /** Edits are possible (the whole file is read) */
  editable: boolean
  name(col: number): string
  /** The clicked cell's text */
  value: string
  sorted: boolean
  copy(withHeadings: boolean): void
  cut(): void
  paste(): void
  clear(): void
  insertRows(below: boolean): void
  deleteRows(): void
  insertColumn(right: boolean): void
  deleteColumns(): void
  rename(): void
  sortBy(desc: boolean, add: boolean): void
  clearSort(): void
  filterBy(): void
}

const many = (n: number, one: string, more: string) => (n === 1 ? one : `${more.replace('#', n.toLocaleString())}`)

/** The menu's rows. Hidden rather than greyed out when they make no sense here, so the menu stays short */
export function gridMenu(a: GridMenuApi): MenuEntry[] {
  const off = !a.editable
  const columns: MenuEntry[] = [
    { label: 'Insert column left', icon: 'plus', disabled: off, onSelect: () => a.insertColumn(false) },
    { label: 'Insert column right', icon: 'plus', disabled: off, onSelect: () => a.insertColumn(true) },
    { label: many(a.cols, 'Delete column', 'Delete # columns'), icon: 'trash', danger: true, disabled: off || a.allCols, onSelect: a.deleteColumns },
  ]
  const sort: MenuEntry[] = [
    { label: 'Sort ascending', icon: 'sort', onSelect: () => a.sortBy(false, false) },
    { label: 'Sort descending', icon: 'sort', onSelect: () => a.sortBy(true, false) },
    ...(a.sorted
      ? [
          { label: 'Then sort by this column', icon: 'sort' as const, keywords: 'add sort', onSelect: () => a.sortBy(false, true) },
          { label: 'Clear sort', icon: 'x' as const, onSelect: a.clearSort },
        ]
      : []),
  ]
  if (a.row < 0)
    return [
      ...sort,
      'separator',
      { label: 'Rename column', icon: 'edit', disabled: off, onSelect: a.rename },
      ...columns,
      'separator',
      { label: many(a.cols, 'Copy column', 'Copy # columns'), icon: 'copy', hotkey: 'Mod-c', onSelect: () => a.copy(false) },
      { label: 'Copy with headings', icon: 'copy', onSelect: () => a.copy(true) },
    ]
  return [
    { label: 'Copy', icon: 'copy', hotkey: 'Mod-c', onSelect: () => a.copy(false) },
    { label: 'Copy with headings', icon: 'copy', onSelect: () => a.copy(true) },
    { label: 'Cut', icon: 'copy', hotkey: 'Mod-x', disabled: off, onSelect: a.cut },
    { label: 'Paste', icon: 'copy', hotkey: 'Mod-v', disabled: off, onSelect: a.paste },
    { label: 'Clear', icon: 'x', disabled: off, onSelect: a.clear },
    'separator',
    { label: many(a.adds, 'Insert row above', 'Insert # rows above'), icon: 'plus', disabled: off, onSelect: () => a.insertRows(false) },
    { label: many(a.adds, 'Insert row below', 'Insert # rows below'), icon: 'plus', disabled: off, onSelect: () => a.insertRows(true) },
    { label: many(a.rows, 'Delete row', 'Delete # rows'), icon: 'trash', danger: true, disabled: off, onSelect: a.deleteRows },
    ...(a.col >= 0
      ? ([
          'separator',
          ...columns,
          'separator',
          ...sort.slice(0, 2),
          { label: `Only rows with “${a.value.trim() || 'empty'}” here`, icon: 'filter', keywords: 'filter', onSelect: a.filterBy },
        ] as MenuEntry[])
      : []),
  ]
}

/** The sort after a sort button is pressed: up, then down, then off. With `add` (Shift) the column joins the sort instead */
export function nextSort(sort: GridSort[], col: number, add: boolean): GridSort[] {
  const was = sort.find((s) => s.col === col)
  const next = !was ? { col, desc: false } : !was.desc ? { col, desc: true } : null
  const rest = add ? sort.filter((s) => s.col !== col) : []
  return next ? (add && was ? sort.map((s) => (s.col === col ? next : s)) : [...rest, next]) : rest
}
