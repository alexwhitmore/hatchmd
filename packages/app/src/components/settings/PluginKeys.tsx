import { useEffect, useId, useState } from 'react'
import type { LocalBridge } from '@hatch/platform'
import { refreshSources } from '../../liveData.ts'
import { useStore } from '../../store.ts'
import { Button } from '../ui.tsx'

type Status = Awaited<ReturnType<LocalBridge['status']>>

/**
 * Under a plugin that runs things on this computer (`local`), in Settings,
 * Plugins: whether its commands are allowed, and a field for each key it uses.
 * The desktop's main process keeps the keys. This screen only says whether one
 * is there, never what it is. Desktop only: elsewhere it says so.
 */
export function LocalKeys({ pluginId, name }: { pluginId: string; name: string }) {
  const store = useStore()
  const local = store.platform.local
  const [status, setStatus] = useState<Status | null>(null)
  const [problem, setProblem] = useState('')
  const refresh = () =>
    local
      ?.status(pluginId)
      .then((s) => (setStatus(s), setProblem('')))
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)))
  useEffect(() => void refresh(), [pluginId])
  if (!local) return <p className="h-plugin-perms">Its commands and keys work in the Hatch desktop app.</p>
  if (problem)
    return (
      <p className="h-plugin-error" role="alert">
        {problem}
      </p>
    )
  if (!status) return null
  return (
    <div className="h-plugin-local">
      {!status.approved && (
        <p className="h-plugin-perms">
          What it runs on this computer isn't allowed yet.{' '}
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void local
                .approve(pluginId)
                .then(() => (refreshSources(pluginId), refresh()))
                .catch(() => {})
            }
          >
            Review and allow
          </Button>
        </p>
      )}
      {status.keys.map((k) => (
        <KeyRow key={k.name} pluginId={pluginId} plugin={name} k={k} approved={status.approved} session={status.where === 'session'} onChange={() => void refresh()} />
      ))}
    </div>
  )
}

function KeyRow({ pluginId, plugin, k, approved, session, onChange }: { pluginId: string; plugin: string; k: Status['keys'][number]; approved: boolean; session: boolean; onChange(): void }) {
  const store = useStore()
  const local = store.platform.local!
  const id = useId()
  const [value, setValue] = useState('')
  const [error, setError] = useState('')
  const save = () =>
    void local
      .setSecret(pluginId, k.name, value)
      .then(() => (setValue(''), setError(''), refreshSources(pluginId), onChange()))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  return (
    <div className="h-plugin-key">
      <label htmlFor={id} className="h-plugin-key-label">
        {k.label}
        {/* Where it goes first: the label is the plugin's words, the hosts are what Hatch enforces */}
        <span className="h-plugin-perms">
          Sent only to {k.hosts.join(', ')}, with {k.methods.join(', ')}
          {k.paths.length ? `, for paths under ${k.paths.join(', ')}` : ''}. {k.set ? 'Saved' : 'Not added yet'}
          {session ? ', kept until Hatch closes (this computer has no keychain)' : ''}
        </span>
      </label>
      <div className="h-plugin-key-field">
        <input
          id={id}
          className="h-input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder={k.set ? 'Replace the saved key' : 'Paste the key'}
          value={value}
          disabled={!approved}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && value.trim() && save()}
        />
        <Button size="sm" disabled={!approved || !value.trim()} onClick={save}>
          Save
        </Button>
        {k.set && (
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Remove ${plugin}'s ${k.label}`}
            onClick={() =>
              void local
                .removeSecret(pluginId, k.name)
                .then(() => (refreshSources(pluginId), onChange()))
                .catch(() => {})
            }
          >
            Remove
          </Button>
        )}
      </div>
      {error && (
        <p className="h-plugin-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
