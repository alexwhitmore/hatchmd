import { fitTextarea, isImeKey, needsAutosize } from '@hatch/ui-dom'
import { useLayoutEffect, useRef } from 'react'

/**
 * A page's name, drawn as its title and edited in place. A text area so a
 * long name wraps. It carries `h-inline-title`, the class Hatch's note title
 * has, so the touch styles keep its size instead of forcing fields to 16px.
 */
export function TitleField({ value, onChange, onCommit, onCancel }: { value: string; onChange(v: string): void; onCommit(): void; onCancel(): void }) {
  const ref = useRef<HTMLTextAreaElement>(null)
  // Escape leaves without renaming: the blur that follows mustn't commit
  const cancelled = useRef(false)
  // Grows with its text (CSS field-sizing where the browser has it)
  useLayoutEffect(() => {
    if (ref.current && needsAutosize()) fitTextarea(ref.current)
  }, [value])
  return (
    <textarea
      ref={ref}
      className="t-title h-inline-title"
      aria-label="Title"
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\r?\n/g, ' '))}
      onBlur={() => {
        if (!cancelled.current) onCommit()
        cancelled.current = false
      }}
      onKeyDown={(e) => {
        // Enter and Escape while typing with an input method pick or drop a candidate: not a rename
        if (isImeKey(e)) return
        if (e.key === 'Enter') {
          e.preventDefault()
          e.currentTarget.blur()
        }
        if (e.key === 'Escape') {
          cancelled.current = true
          onCancel()
          e.currentTarget.blur()
        }
      }}
    />
  )
}
