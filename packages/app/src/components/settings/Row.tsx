import { useId, type ReactNode } from 'react'

export function Row({ label, description, control, htmlFor }: { label: string; description?: ReactNode; control: ReactNode; htmlFor?: string }) {
  const descId = useId()
  const labelId = useId()
  return (
    <div className="h-setting" role="group" aria-labelledby={labelId} aria-describedby={description ? descId : undefined}>
      <div className="h-setting-text">
        {htmlFor ? (
          <label className="h-setting-label" htmlFor={htmlFor} id={labelId}>
            {label}
          </label>
        ) : (
          <span className="h-setting-label" id={labelId}>
            {label}
          </span>
        )}
        {description && (
          <p className="h-setting-desc" id={descId}>
            {description}
          </p>
        )}
      </div>
      <div className="h-setting-control">{control}</div>
    </div>
  )
}
