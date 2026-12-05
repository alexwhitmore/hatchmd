import { useId, useState } from 'react'
import { clearPendingInvite, pendingInvite, readInviteLink } from '../inviteLink.ts'
import { Icon } from './Icon.tsx'
import { Button } from './ui.tsx'

/**
 * "Join with an invite link": the way into a shared vault for an account whose address isn't
 * confirmed (no mail on the server, say). Takes the whole link or just its code, and starts with the
 * link this tab was opened with, if any. `join` accepts the invite; its error shows under the field.
 */
export function InviteLinkField({ join, disabled, className }: { join(invite: { id: string; code: string }): Promise<void>; disabled?: boolean; className?: string }) {
  const [link, setLink] = useState(pendingInvite)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const id = useId()
  const errorId = useId()
  const submit = async () => {
    const parsed = readInviteLink(link)
    if (!parsed) return setError('That isn’t an invite link. Copy the whole link you were sent.')
    setBusy(true)
    setError('')
    try {
      await join(parsed)
      clearPendingInvite()
      setLink('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const off = !link.trim() || busy || !!disabled
  return (
    // Not a form of its own, so it can sit inside another (a dialog's): Enter in the field joins too
    <div className={className ? `h-invite-link ${className}` : 'h-invite-link'}>
      <label htmlFor={id}>Join with an invite link</label>
      <div className="h-invite-link-row">
        <input
          id={id}
          className="h-input"
          value={link}
          placeholder="Paste the link you were sent"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(e) => setLink(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            e.preventDefault()
            if (!off) void submit()
          }}
        />
        <Button type="button" aria-disabled={off} loading={busy} onClick={() => !off && void submit()}>
          Join
        </Button>
      </div>
      {error ? (
        <p className="h-invite-link-error" role="alert" id={errorId}>
          <Icon name="alert" size={14} /> {error}
        </p>
      ) : null}
    </div>
  )
}
