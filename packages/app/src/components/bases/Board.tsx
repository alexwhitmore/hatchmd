import { displayName, groupByYaml, type Row, toText, type Value } from '@hatch/bases'
import type { FrontmatterValue } from '@hatch/markdown'
import { useState } from 'react'
import { useStore } from '../../store.ts'
import { Icon } from '../Icon.tsx'
import { Menu } from '../ui.tsx'
import { NewRow, type ResultsProps, ValueView, useOpen } from './cells.tsx'

/** The board view: columns by a property, with cards that move between them. Part of BasesView.tsx. */

/** Cards a column shows before "Show more", so a big collection opens fast. Every card stays reachable */
const PAGE = 50

/** Value to write back when a card moves to a column */
const columnValue = (v: Value): FrontmatterValue => (v === null ? null : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : toText(v))

export function Board({ doc, result, onAnnounce, onNew, onPatchView }: ResultsProps) {
  const store = useStore()
  const open = useOpen()
  const [over, setOver] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ row: Row; el: HTMLElement } | null>(null)
  const [colMenu, setColMenu] = useState<{ index: number; el: HTMLElement } | null>(null)
  // Pages shown per column, by its label
  const [pages, setPages] = useState<Record<string, number>>({})
  const prop = result.view.groupBy?.property ?? null
  if (!prop || !result.groups) {
    return (
      <div className="h-base-empty">
        <Icon name="board" size={20} />
        <p>Pick a property for the columns in Edit view.</p>
      </div>
    )
  }
  const editable = prop.startsWith('note.')
  const groups = result.groups
  const rest = result.columns.filter((c) => c !== 'file.name' && c !== 'file.basename' && c !== prop)
  // Moving a column saves every column's place in the view (groupBy order), so new values go after them
  const moveColumn = (from: number, to: number) => {
    const labels = groups.map((g) => g.label)
    const [label] = labels.splice(from, 1)
    labels.splice(to, 0, label!)
    onPatchView({ groupBy: groupByYaml({ ...result.view.groupBy!, order: labels }) })
    onAnnounce(`Moved the ${label || 'Empty'} column ${to < from ? 'left' : 'right'}`)
  }
  const move = async (row: Row, to: (typeof groups)[number]) => {
    if (!editable || !row.file.props) return
    if (await store.setNoteProperty(row.file.path, prop.slice(5), columnValue(to.key))) onAnnounce(`Moved ${row.file.basename} to ${to.label || 'Empty'}`)
  }
  return (
    <div className="h-base-board" aria-label={`Board by ${displayName(doc, prop)}`}>
      {groups.map((g) => (
        <section
          key={g.label}
          className={`h-base-col ${over === g.label ? 'over' : ''}`}
          aria-label={`${g.label || 'Empty'}, ${g.rows.length}`}
          onDragOver={(e) => {
            if (!editable) return
            e.preventDefault()
            setOver(g.label)
          }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => {
            e.preventDefault()
            setOver(null)
            const row = result.rows.find((r) => r.file.path === e.dataTransfer.getData('text/x-hatch-path'))
            if (row) void move(row, g)
          }}
        >
          <div className="h-base-col-head">
            <h2>
              {g.label || <span className="h-base-none">Empty</span>} <span className="h-badge">{g.rows.length}</span>
            </h2>
            {groups.length > 1 && (
              <button
                type="button"
                className="h-icon-btn sm"
                aria-label={`${g.label || 'Empty'} column`}
                data-tip="Column"
                aria-haspopup="menu"
                onClick={(e) => setColMenu({ index: groups.indexOf(g), el: e.currentTarget })}
              >
                <Icon name="more" size={14} />
              </button>
            )}
          </div>
          <ul>
            {g.rows.slice(0, (pages[g.label] ?? 1) * PAGE).map((r) => (
              <li key={r.file.path} className="h-base-bcard" draggable={editable} onDragStart={(e) => e.dataTransfer.setData('text/x-hatch-path', r.file.path)}>
                <div className="h-base-bcard-top">
                  <button type="button" className="h-base-card-title" data-path={r.file.path} onClick={(e) => open(r.file.path, e)}>
                    {r.file.basename}
                  </button>
                  {editable && groups.length > 1 && (
                    <button
                      type="button"
                      className="h-icon-btn sm"
                      aria-label={`Move ${r.file.basename}`}
                      data-tip="Move to"
                      aria-haspopup="menu"
                      onClick={(e) => setMenu({ row: r, el: e.currentTarget })}
                    >
                      <Icon name="more" size={14} />
                    </button>
                  )}
                </div>
                {rest.length > 0 && (
                  <dl>
                    {rest.map((c) => {
                      const v = r.get(c)
                      if (v === null || v === '' || v === false || (Array.isArray(v) && !v.length)) return null
                      return (
                        <div key={c}>
                          <dt>{displayName(doc, c)}</dt>
                          <dd>
                            <ValueView v={v} />
                          </dd>
                        </div>
                      )
                    })}
                  </dl>
                )}
              </li>
            ))}
          </ul>
          {g.rows.length > (pages[g.label] ?? 1) * PAGE && (
            <button type="button" className="h-btn sm h-base-more" onClick={() => setPages((p) => ({ ...p, [g.label]: (p[g.label] ?? 1) + 1 }))}>
              Show {Math.min(PAGE, g.rows.length - (pages[g.label] ?? 1) * PAGE)} more
            </button>
          )}
          {editable && <NewRow label="New" onNew={() => onNew({ [prop.slice(5)]: columnValue(g.key) })} />}
        </section>
      ))}
      {menu && (
        <Menu
          anchor={menu.el}
          label={`Move ${menu.row.file.basename} to`}
          onClose={() => setMenu(null)}
          items={groups.filter((g) => !g.rows.includes(menu.row)).map((g) => ({ label: `Move to ${g.label || 'Empty'}`, onSelect: () => void move(menu.row, g) }))}
        />
      )}
      {colMenu && (
        <Menu
          anchor={colMenu.el}
          label={`${groups[colMenu.index]?.label || 'Empty'} column`}
          onClose={() => setColMenu(null)}
          items={[
            ...(colMenu.index > 0 ? [{ label: 'Move left', onSelect: () => moveColumn(colMenu.index, colMenu.index - 1) }] : []),
            ...(colMenu.index < groups.length - 1 ? [{ label: 'Move right', onSelect: () => moveColumn(colMenu.index, colMenu.index + 1) }] : []),
          ]}
        />
      )}
      {!editable && <p className="h-base-hint">Cards move between columns when the columns come from a note property.</p>}
    </div>
  )
}
