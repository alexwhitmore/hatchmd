import { coerceProperty, type FrontmatterValue, PROPERTY_TYPES_PATH, type PropertyType, type PropertyTypes } from '@hatch/markdown'
import { isImeKey } from '@hatch/ui-dom'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AGENTS_KEY, hiddenFromAgents } from '@hatch/vault'
import { useAppState, useStore } from '../store.ts'
import { tagAttrs, tagKey } from '../tagColors.ts'
import { openTagMenu } from '../tagColorPicker.tsx'
import { valueText } from '../valueText.ts'
import { Icon, type IconName } from './Icon.tsx'
import { Button, Menu, type MenuEntry, Popover, Segmented } from './ui.tsx'

/** Frontmatter keys shown as the page header (or not at all) instead of the properties grid */
const NO_TYPES: PropertyTypes = {}

const HEADER_KEYS = new Set(['icon', 'cover', 'cover_y', 'banner', 'title', 'locked'])
/** Properties listed under the title: not the header's own, and not `agents: false`, which the ⋯ menu's Hide from agents shows */
export const listedProp = ([k, v]: [string, unknown]) => !HEADER_KEYS.has(k) && !(k === AGENTS_KEY && hiddenFromAgents({ [k]: v as FrontmatterValue })) && !(k === 'width' && pageWidth(v))

/** `width: narrow | wide | full` sets this note's text width, over the one in Settings. A dashboard note wants the whole window */
export const pageWidth = (v: unknown): string | null => (v === 'narrow' ? '600px' : v === 'wide' ? '820px' : v === 'full' ? '100%' : null)

/** The kinds of property you can add. Each is just how its value is written in the note */
type PropKind = 'text' | 'number' | 'date' | 'checkbox' | 'list'
const KINDS: { value: PropKind; label: string; icon: IconName }[] = [
  { value: 'text', label: 'Text', icon: 'type' },
  { value: 'number', label: 'Number', icon: 'hash' },
  { value: 'date', label: 'Date', icon: 'calendar' },
  { value: 'checkbox', label: 'Checkbox', icon: 'check' },
  { value: 'list', label: 'List', icon: 'list' },
]

const DATE = /^\d{4}-\d{2}-\d{2}$/
const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?$/
const isTags = (key: string) => key === 'tags' || key === 'tag' || key === 'aliases'

/** What kind a value is, by how it's written */
function kindOf(v: unknown): PropKind | null {
  if (Array.isArray(v)) return v.every((x) => x === null || typeof x !== 'object') ? 'list' : null
  if (typeof v === 'boolean') return 'checkbox'
  if (typeof v === 'number') return 'number'
  if (typeof v === 'string') return DATE.test(v) ? 'date' : /[\r\n]/.test(v) ? null : 'text'
  if (v === null || v === undefined) return 'text'
  return null
}

/** How each declared type (.obsidian/types.json) is drawn here. Dates with a time are edited as text */
const KIND_OF_TYPE: Record<PropertyType, PropKind> = { text: 'text', datetime: 'text', number: 'number', checkbox: 'checkbox', date: 'date', multitext: 'list', aliases: 'list', tags: 'list' }

/**
 * A property's kind and the value to draw: the vault's declared type when the
 * value fits it (an empty `due:` declared a date is a date), else what the
 * value looks like, so a value that doesn't fit is still shown as written.
 */
export function kindFor(key: string, value: unknown, types: PropertyTypes): { kind: PropKind | null; value: unknown } {
  const own = kindOf(value)
  const type = types[key]
  if (!type || own === null) return { kind: own, value }
  const c = coerceProperty(value as FrontmatterValue, type)
  if (!c.ok) return { kind: own, value }
  const kind = KIND_OF_TYPE[type]
  // Lists and checkboxes are drawn from the typed value ("yes" is a ticked box); text stays as written
  return { kind, value: kind === 'list' ? (c.value ?? []) : kind === 'checkbox' ? c.value === true : value }
}

/** The type a new property is declared with, for Obsidian */
const typeOfKind = (key: string, kind: PropKind): PropertyType => (kind === 'list' ? (key === 'tags' ? 'tags' : key === 'aliases' ? 'aliases' : 'multitext') : kind)

/** A new property's first value: its kind shows from the start */
function emptyValue(kind: PropKind): FrontmatterValue {
  if (kind === 'number') return 0
  if (kind === 'checkbox') return false
  if (kind === 'list') return []
  if (kind === 'date') return new Date().toISOString().slice(0, 10)
  return null
}

/** Property names are one line, and no colon (it would start a value) */
const validKey = (k: string) => k.trim() !== '' && !/[\r\n:#]/.test(k) && !/^[-?&*!|>'"%@`[\]{}]/.test(k.trim())

/**
 * The note's properties, editable where you see them: click a value to change it, a list item's
 * x to take it out, a name for Rename and Delete. "Add a property" sits under them and shows on
 * hover, like Add icon and Add cover. A locked note shows them read-only.
 */
export function Properties({ path, props, locked }: { path: string; props: [string, unknown][]; locked: boolean }) {
  const store = useStore()
  const [adding, setAdding] = useState<HTMLElement | null>(null)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  const set = (key: string, value: FrontmatterValue | undefined) => store.setNoteProperty(path, key, value)
  const vault = useAppState((s) => s.vault)
  // A new object only when types.json changes, so this re-renders then
  const types = useAppState((s) => s.vault?.propertyTypes()) ?? NO_TYPES
  // The phone app's note menu asks for a new property (Chrome.tsx): it opens by that menu's button
  useEffect(() => {
    if (locked) return
    const ask = (e: Event) => {
      const at = document.querySelector<HTMLElement>('.h-topbar [aria-label="Note actions"]')
      if ((e as CustomEvent<string>).detail === 'property' && at) setAdding(at)
    }
    addEventListener('hatch:page-header', ask)
    return () => removeEventListener('hatch:page-header', ask)
  }, [locked])

  if (!props.length && locked) return null
  return (
    <div className={`h-props-wrap ${props.length ? '' : 'empty'}`}>
      {props.length > 0 && (
        <dl className="h-props" aria-label="Properties">
          {props.map(([k, v]) => (
            <div key={k} className="h-prop">
              <dt className="h-prop-key">{locked ? <span className="h-prop-name">{k}</span> : <KeyButton name={k} path={path} value={v} keys={props.map(([x]) => x)} type={types[k]} />}</dt>
              <dd className="h-prop-val">
                <Value name={k} path={path} value={v} types={types} locked={locked} startEditing={focusKey === k} onEdited={() => setFocusKey(null)} onChange={(next) => set(k, next)} />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {!locked && (
        <button type="button" className="h-ghost-btn h-prop-add" aria-haspopup="dialog" aria-expanded={!!adding} onClick={(e) => setAdding(adding ? null : e.currentTarget)}>
          <Icon name="plus" size={14} /> Add a property
        </button>
      )}
      {adding && (
        <AddProperty
          anchor={adding}
          taken={props.map(([k]) => k)}
          onClose={() => setAdding(null)}
          onAdd={(key, kind) => {
            setAdding(null)
            // An Obsidian vault keeps every property's type; keep this one there too
            if (vault?.has(PROPERTY_TYPES_PATH) && !types[key]) void vault.setPropertyType(key, typeOfKind(key, kind))
            void set(key, emptyValue(kind)).then((ok) => ok && kind !== 'checkbox' && setFocusKey(key))
          }}
        />
      )}
    </div>
  )
}

/** A property's name: a menu to rename or delete it */
function KeyButton({ name, path, value, keys, type }: { name: string; path: string; value: unknown; keys: string[]; type: PropertyType | undefined }) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const btn = useRef<HTMLButtonElement>(null)
  const items: MenuEntry[] = [
    // A value Hatch can't write back (several lines, a nested map) can't move to a new name
    ...(kindOf(value) === null ? [] : [{ label: 'Rename', icon: 'edit' as const, onSelect: () => setRenaming(true) }]),
    {
      label: 'Delete property',
      icon: 'trash',
      danger: true,
      onSelect: () =>
        void store.setNoteProperty(path, name, undefined).then((ok) => {
          // Its value can come back, if the value is one Hatch can write
          if (ok && kindOf(value) !== null)
            store.notify(`Deleted ${name}`, 'info', { sticky: false, action: { label: 'Undo', run: () => void store.setNoteProperty(path, name, value as FrontmatterValue) } })
        }),
    },
  ]
  if (renaming) {
    return (
      <span className="h-prop-rename">
        <input
          className="h-input sm"
          defaultValue={name}
          autoFocus
          aria-label={`Rename ${name}`}
          aria-invalid={problem ? true : undefined}
          onBlur={(e) => {
            const to = e.target.value.trim()
            setRenaming(false)
            setProblem(null)
            if (to === name || !validKey(to) || keys.includes(to) || HEADER_KEYS.has(to)) return
            // Add the new name first, so the value is never lost in between
            void store.setNoteProperty(path, to, value as FrontmatterValue).then((ok) => ok && store.setNoteProperty(path, name, undefined))
            // The declared type goes with it. The old name keeps its own, since other notes may use it.
            if (type && vault && !vault.propertyTypes()[to]) void vault.setPropertyType(to, type)
          }}
          onChange={(e) => {
            const to = e.target.value.trim()
            setProblem(
              to !== name && keys.includes(to)
                ? 'Already a property'
                : to !== name && HEADER_KEYS.has(to)
                  ? 'Hatch uses this name for the page header'
                  : to && !validKey(to)
                    ? 'Names are one line, without a colon'
                    : null,
            )
          }}
          onKeyDown={(e) => {
            if (isImeKey(e)) return
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              e.currentTarget.value = name
              e.currentTarget.blur()
              requestAnimationFrame(() => btn.current?.focus())
            }
          }}
        />
        {problem && <span className="h-prop-problem">{problem}</span>}
      </span>
    )
  }
  return (
    <>
      <button ref={btn} type="button" className="h-row h-prop-name" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(e.currentTarget)}>
        {name}
      </button>
      {menu && <Menu anchor={menu} items={items} label={`Property ${name}`} onClose={() => setMenu(null)} />}
    </>
  )
}

/** One value, drawn by its kind and edited in place */
/** A value that is one link to a note, like `trip: "[[Lisbon]]"`: what it points at, and the words to show */
function propLink(v: unknown): { target: string; label: string } | null {
  const m = typeof v === 'string' ? /^\[\[([^\]|#]+)(#[^\]|]*)?(?:\|([^\]]+))?\]\]$/.exec(v.trim()) : null
  return m ? { target: m[1]!.trim(), label: (m[3] ?? m[1]!).trim() } : null
}

function Value({
  name,
  path,
  value: raw,
  types,
  locked,
  startEditing,
  onEdited,
  onChange,
}: {
  name: string
  path: string
  value: unknown
  types: PropertyTypes
  locked: boolean
  startEditing: boolean
  onEdited(): void
  onChange(v: FrontmatterValue | undefined): Promise<boolean>
}) {
  const store = useStore()
  const vault = useAppState((s) => s.vault)
  const { kind, value } = kindFor(name, raw, types)
  const [editing, setEditing] = useState(false)
  const open = editing || startEditing
  const btn = useRef<HTMLButtonElement>(null)
  const stop = () => {
    setEditing(false)
    onEdited()
    requestAnimationFrame(() => btn.current?.focus())
  }

  if (kind === 'list') {
    return <ListValue name={name} items={value as FrontmatterValue[]} locked={locked} startAdding={startEditing} onAdded={onEdited} onChange={(v) => void onChange(v)} />
  }
  if (kind === 'checkbox') {
    return (
      <label className="h-prop-checkwrap">
        <input type="checkbox" className="h-checkbox h-prop-check" checked={value === true} disabled={locked} aria-label={name} onChange={(e) => void onChange(e.target.checked)} />
      </label>
    )
  }
  // A link opens its note, the way it does in the text. The pencil beside it changes it
  const link = kind === 'text' || kind === null ? propLink(value) : null
  if (link && !open) {
    const to = vault?.resolveLink(link.target, path) ?? null
    return (
      <span className="h-prop-linkrow">
        {to ? (
          <button type="button" className="h-prop-link" onClick={() => void store.flushActive().then(() => store.open(to))}>
            {link.label}
          </button>
        ) : (
          <span className="h-prop-link unresolved">{link.label}</span>
        )}
        {!locked && (
          <button ref={btn} type="button" className="h-icon-btn sm h-prop-link-edit" aria-label={`Edit ${name}`} data-tip="Edit" onClick={() => setEditing(true)}>
            <Icon name="edit" size={14} />
          </button>
        )}
      </span>
    )
  }
  if (locked || kind === null) return <span className="h-prop-text">{shown(value)}</span>

  if (open) {
    const commit = (text: string) => {
      const t = text.trim()
      stop()
      const next: FrontmatterValue = !t ? null : kind === 'number' && NUMBER.test(t) ? Number(t) : t
      if (next !== value) void onChange(next)
    }
    return (
      <input
        className="h-input sm h-prop-input"
        type={kind === 'date' ? 'date' : kind === 'number' ? 'number' : 'text'}
        defaultValue={asText(value)}
        autoFocus
        aria-label={name}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => {
          if (isImeKey(e)) return
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            e.currentTarget.value = asText(value)
            e.currentTarget.blur()
          }
        }}
      />
    )
  }
  const empty = value === null || value === undefined || value === ''
  const display = empty ? 'Empty' : kind === 'date' ? new Date(`${asText(value)}T00:00:00Z`).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) : shown(value)
  // The name holds the words on the button, so voice control finds it by what it shows
  return (
    <button ref={btn} type="button" className={`h-row h-prop-edit ${empty ? 'empty' : ''}`} aria-label={`${name}: ${display}. Edit`} onClick={() => setEditing(true)}>
      {display}
    </button>
  )
}

const asText = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v) : valueText(v))
const shown = (v: unknown) => (v === null || v === undefined || v === '' ? 'Empty' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : valueText(v))

/** A list: chips (tags in their colors), an x on each to take it out, and a field to add one */
function ListValue({
  name,
  items,
  locked,
  startAdding,
  onAdded,
  onChange,
}: {
  name: string
  items: FrontmatterValue[]
  locked: boolean
  startAdding: boolean
  onAdded(): void
  onChange(v: FrontmatterValue[]): void
}) {
  const vault = useAppState((s) => s.vault)
  const indexVersion = useAppState((s) => s.indexVersion)
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState('')
  // Escape leaves without adding what was typed
  const cancelled = useRef(false)
  const open = adding || startAdding
  const tags = isTags(name) && name !== 'aliases'
  const listId = `h-prop-sugg-${name.replace(/[^a-z0-9]/gi, '-')}`
  // Values other notes use for this property, to pick from
  const suggestions = useMemo(() => {
    if (!open || !vault) return []
    const seen = new Set<string>()
    for (const meta of vault.allNotes()) {
      const v = tags ? meta.tags : meta.frontmatter[name]
      for (const x of Array.isArray(v) ? v : []) if (x !== null && typeof x !== 'object') seen.add(String(x).replace(/^#/, ''))
    }
    for (const x of items) seen.delete(valueText(x))
    return [...seen].sort((a, b) => a.localeCompare(b)).slice(0, 50)
  }, [open, vault, indexVersion, name, tags, items])

  const add = () => {
    const t = text.trim().replace(tags ? /^#/ : /^$/, '')
    setText('')
    if (!t || items.some((x) => valueText(x) === t)) return
    onChange([...items, NUMBER.test(t) && !tags ? Number(t) : t])
  }
  return (
    <>
      {items.map((x, i) => {
        const label = valueText(x)
        return (
          <span key={`${i}:${label}`} className={`h-prop-item ${tags ? 'tag' : ''} ${locked ? '' : 'removable'}`} {...(tags ? tagAttrs(label) : {})}>
            {tags ? (
              <button type="button" className="h-tag-chip" {...tagAttrs(label)} aria-haspopup="dialog" onClick={(e) => openTagMenu(tagKey(label), e.currentTarget)}>
                #{label}
              </button>
            ) : (
              <span className="h-chip">{label}</span>
            )}
            {!locked && (
              <button type="button" className="h-icon-btn sm h-prop-remove" aria-label={`Remove ${label} from ${name}`} data-tip="Remove" onClick={() => onChange(items.filter((_, j) => j !== i))}>
                <Icon name="x" size={10} />
              </button>
            )}
          </span>
        )
      })}
      {!items.length && !open && <span className="h-prop-empty">Empty</span>}
      {!locked &&
        (open ? (
          <>
            <input
              className="h-input sm h-prop-add-item"
              value={text}
              autoFocus
              list={listId}
              placeholder={tags ? 'Add a tag' : 'Add an item'}
              aria-label={`Add to ${name}`}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => {
                if (cancelled.current) setText('')
                else add()
                cancelled.current = false
                setAdding(false)
                onAdded()
              }}
              onKeyDown={(e) => {
                if (isImeKey(e)) return
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault()
                  add()
                } else if (e.key === 'Backspace' && !text && items.length) onChange(items.slice(0, -1))
                else if (e.key === 'Escape') {
                  e.preventDefault()
                  e.stopPropagation()
                  cancelled.current = true
                  e.currentTarget.blur()
                }
              }}
            />
            <datalist id={listId}>
              {suggestions.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </datalist>
          </>
        ) : (
          <button type="button" className="h-icon-btn sm h-prop-plus" aria-label={`Add to ${name}`} data-tip="Add" onClick={() => setAdding(true)}>
            <Icon name="plus" size={12} />
          </button>
        ))}
    </>
  )
}

/** Name the new property and pick its kind. Names other notes use come up as you type */
function AddProperty({ anchor, taken, onClose, onAdd }: { anchor: HTMLElement; taken: string[]; onClose(): void; onAdd(key: string, kind: PropKind): void }) {
  const vault = useAppState((s) => s.vault)
  const [name, setName] = useState('')
  const [kind, setKind] = useState<PropKind>('text')
  const used = useMemo(() => {
    const kinds = new Map<string, PropKind>(Object.entries(vault?.propertyTypes() ?? {}).map(([k, t]) => [k, KIND_OF_TYPE[t]]))
    for (const meta of vault?.allNotes() ?? []) for (const [k, v] of Object.entries(meta.frontmatter)) if (!kinds.has(k)) kinds.set(k, kindOf(v) ?? 'text')
    return kinds
  }, [vault])
  const key = name.trim()
  const problem = !key
    ? null
    : taken.includes(key)
      ? 'This note already has it'
      : HEADER_KEYS.has(key)
        ? 'Hatch uses this name for the page header'
        : !validKey(key)
          ? 'Names are one line, without a colon'
          : null
  return (
    <Popover anchor={anchor} label="Add a property" onClose={onClose} className="h-prop-new">
      <form
        className="h-prop-new-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (key && !problem) onAdd(key, kind)
        }}
      >
        <input
          className="h-input"
          value={name}
          list="h-prop-names"
          placeholder="Name"
          aria-label="Property name"
          aria-invalid={problem ? true : undefined}
          onChange={(e) => {
            setName(e.target.value)
            // A name other notes use brings its kind with it
            const k = used.get(e.target.value.trim())
            if (k) setKind(k)
          }}
        />
        <datalist id="h-prop-names">
          {[...used.keys()]
            .filter((k) => !taken.includes(k) && !HEADER_KEYS.has(k))
            .map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
        </datalist>
        {problem && <p className="h-prop-problem">{problem}</p>}
        <Segmented label="Kind" value={kind} options={KINDS.map(({ value, label }) => ({ value, label }))} onChange={(v) => setKind(v)} />
        <Button type="submit" variant="primary" disabled={!key || !!problem}>
          Add
        </Button>
      </form>
    </Popover>
  )
}
