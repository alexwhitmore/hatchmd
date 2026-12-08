import type { SavedVault } from '@hatch/platform'
import { useEffect, useId, useState } from 'react'
import { useDraft } from '../../hooks.ts'
import { useAppState, useStore } from '../../store.ts'
import { shortPath } from '../VaultButton.tsx'
import { Button } from '../ui.tsx'

/**
 * Settings, Vaults, desktop only: the vaults the sidebar's vault menu switches between.
 * Each gets a name (Journal, Work) with its folder under it. A folder joins the list
 * when it's opened. Store side in store/vaults.ts, the list itself in the shell.
 */
export function VaultSettings() {
  const store = useStore()
  const vaults = useAppState((s) => s.vaults)
  const [error, setError] = useState('')
  useEffect(() => void store.savedVaults.refresh(), [store])
  const run = (task: () => Promise<unknown>) => {
    setError('')
    task().catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }

  return (
    <>
      <p className="h-settings-intro">
        Vaults to switch between from the vault name at the top of the sidebar, or with Switch vault in the command palette. Name each one so you know which is which. Each keeps its notes in its own
        folder, and removing one from this list leaves its folder as it is.
      </p>
      <ul className="h-vault-list" aria-label="Vaults">
        {vaults.map((v) => (
          <VaultRow key={v.path} vault={v} run={run} />
        ))}
      </ul>
      {error && (
        <p className="h-help h-vault-error" role="alert">
          {error}
        </p>
      )}
      <Button icon="open" onClick={() => run(() => store.pickVault())}>
        Add a vault
      </Button>
    </>
  )
}

function VaultRow({ vault, run }: { vault: SavedVault; run: (task: () => Promise<unknown>) => void }) {
  const store = useStore()
  const id = useId()
  const [name, setName] = useDraft(vault.name)
  const save = () => {
    if (name.trim() !== vault.name) run(() => store.savedVaults.rename(vault.path, name))
  }
  const where = shortPath(vault.path)

  return (
    <li className="h-vault-row">
      <div className="h-vault-row-text">
        <label className="h-visually-hidden" htmlFor={id}>
          Name of the vault in {where}
        </label>
        <input
          id={id}
          className="h-input"
          value={name}
          maxLength={60}
          spellCheck={false}
          onChange={(e) => setName(e.target.value)}
          onBlur={save}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save()
            if (e.key === 'Escape' && name !== vault.name) {
              e.stopPropagation()
              setName(vault.name)
            }
          }}
        />
        <span className="h-vault-row-path" data-tip={vault.path}>
          {vault.missing ? `Not found: ${where}` : where}
        </span>
      </div>
      {vault.open ? (
        <span className="h-vault-row-open">Open now</span>
      ) : (
        <>
          <Button size="sm" disabled={vault.missing} onClick={() => run(() => store.savedVaults.switchTo(vault.path))}>
            Switch
          </Button>
          <Button size="sm" variant="ghost" aria-label={`Remove ${vault.name} from the list`} onClick={() => run(() => store.savedVaults.forget(vault.path))}>
            Remove
          </Button>
        </>
      )}
    </li>
  )
}
