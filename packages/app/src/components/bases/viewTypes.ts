import { parseDate, type FileInfo } from '@hatch/bases'
import type { IconName } from '../Icon.tsx'

/** The kinds of collection view, the file properties every note has, and guessing a date property for the calendar. Part of BasesView.tsx. */

export const VIEW_TYPES: { type: string; label: string; icon: IconName }[] = [
  { type: 'table', label: 'Table', icon: 'table' },
  { type: 'cards', label: 'Cards', icon: 'cards' },
  { type: 'list', label: 'List', icon: 'list' },
  { type: 'board', label: 'Board', icon: 'board' },
  { type: 'calendar', label: 'Calendar', icon: 'calendar' },
  { type: 'chart', label: 'Chart', icon: 'chart' },
]
export const FILE_PROPS = ['file.name', 'file.basename', 'file.path', 'file.folder', 'file.ext', 'file.size', 'file.ctime', 'file.mtime', 'file.tags', 'file.links', 'file.backlinks']
export const iconFor = (type: string): IconName => VIEW_TYPES.find((t) => t.type === type)?.icon ?? 'table'

/** Every file in the vault as Bases sees it */

/** The note property that holds dates most often, for a new calendar */
export function guessDate(files: FileInfo[]): string | null {
  const keys = new Map<string, number>()
  for (const f of files) if (f.props) for (const [k, v] of Object.entries(f.props)) if (typeof v === 'string' && parseDate(v)) keys.set(k, (keys.get(k) ?? 0) + 1)
  const top = [...keys].toSorted((a, b) => b[1] - a[1])[0]
  return top ? `note.${top[0]}` : null
}
