import { useId, useState } from 'react'
import { Icon } from '../Icon.tsx'

/** A collection's settings as YAML, for fixing a file Hatch can't read or editing it by hand. Part of BasesView.tsx */
export function SourceEditor({
  title,
  text,
  problem,
  onSave,
  onCancel,
  read,
}: {
  title: string
  text: string
  problem: string | null
  onSave(text: string): Promise<void>
  onCancel: (() => void) | null
  read(): Promise<string>
}) {
  const [value, setValue] = useState(text)
  const [error, setError] = useState<string | null>(null)
  /** The file as it was when editing started, to notice changes made elsewhere meanwhile */
  const [from, setFrom] = useState(text)
  const [changed, setChanged] = useState<string | null>(null)
  const save = async (force: boolean) => {
    try {
      const disk = await read().catch(() => from)
      if (!force && disk !== from) {
        setChanged(disk)
        return
      }
      await onSave(value)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const id = useId()
  return (
    <div className="h-base h-base-source">
      <h1 className="h-base-source-title">{title}</h1>
      {problem && (
        <div className="h-base-broken" role="alert">
          <Icon name="alert" size={15} /> This collection can't be read: {problem}. Fix it below, or open it in another editor. Hatch won't change it until it reads.
        </div>
      )}
      <label htmlFor={id} className="h-visually-hidden">
        Collection settings as YAML
      </label>
      <textarea id={id} className="h-input" value={value} spellCheck={false} onChange={(e) => setValue(e.target.value)} aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined} />
      {error && (
        <p id={`${id}-err`} className="h-base-expr-err" role="alert">
          {error}
        </p>
      )}
      {changed !== null && (
        <div className="h-base-broken" role="alert">
          <Icon name="alert" size={15} />
          <span>This collection changed somewhere else while you were editing.</span>
          <button
            type="button"
            className="h-btn"
            onClick={() => {
              setValue(changed)
              setFrom(changed)
              setChanged(null)
            }}
          >
            Load the new version
          </button>
          <button type="button" className="h-btn" onClick={() => void (setChanged(null), save(true))}>
            Save mine anyway
          </button>
        </div>
      )}
      <div className="h-base-actions">
        {onCancel && (
          <button type="button" className="h-btn" onClick={onCancel}>
            Cancel
          </button>
        )}
        <button type="button" className="h-btn primary" onClick={() => void save(false)}>
          Save
        </button>
      </div>
    </div>
  )
}
