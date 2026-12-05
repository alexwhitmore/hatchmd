import type { FolderRule, RuleRole, VaultPerson } from '@hatch/sync'
import { useEffect, useId, useState } from 'react'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { Select } from './Select.tsx'
import { Button } from './ui.tsx'

const RULE_ROLES: { value: RuleRole; label: string }[] = [
  { value: 'editor', label: 'Can edit' },
  { value: 'viewer', label: 'Can view' },
  { value: 'none', label: 'Hidden' },
]
const RULE_LABEL: Record<RuleRole, string> = { editor: 'can edit', viewer: 'can view', none: 'can’t see it' }

/**
 * Folder access in a shared vault: a role in one folder for one person or
 * for everyone. Guests see only folders opened here. Owners and managers set
 * these; the server holds them, so they apply on every device.
 */
export function VaultRules({ vault, people, mine }: { vault: string; people: readonly VaultPerson[]; mine: 'owner' | 'manager' }) {
  const store = useStore()
  const api = store.syncAccount
  const tree = useAppState((s) => s.tree)
  const [rules, setRules] = useState<FolderRule[] | null>(null)
  const [folder, setFolder] = useState('')
  const [who, setWho] = useState('*')
  const [role, setRole] = useState<RuleRole>('viewer')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  const ids = { h: useId(), folder: useId() }

  useEffect(() => {
    if (!api) return
    let live = true
    api.rules(vault).then(
      (r) => live && setRules(r.rules),
      // Offline: the list shows when it can be read
      () => {},
    )
    return () => {
      live = false
    }
  }, [api, vault, version])

  if (!api) return null
  const folders = tree.filter((n) => n.kind === 'folder' && !n.path.startsWith('.')).map((n) => n.path)
  const name = (id: string) => (id === '*' ? 'Everyone' : ((people.find((p) => p.id === id)?.name || people.find((p) => p.id === id)?.email) ?? 'Someone who left'))
  // A manager sets rules for editors, viewers and guests. Only the owner limits a manager.
  const named = people.filter((p) => p.role !== 'owner' && (mine === 'owner' || p.role !== 'manager'))
  const whoOptions = [{ value: '*', label: 'Everyone' }, ...named.map((p) => ({ value: p.id, label: p.name || p.email }))]

  const set = async (rule: { folder: string; who: string; role: RuleRole | null }, label: string) => {
    setBusy(label)
    setError(null)
    try {
      await api.setRule(vault, rule)
      setVersion((v) => v + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="h-sync-rules">
      <h4 className="h-sync-subtitle" id={ids.h}>
        Folder access
      </h4>
      <p className="h-help">
        Give someone, or everyone below manager, a different role in one folder and everything in it. The rule on the deepest folder wins. Guests see only the folders opened to them here.
      </p>
      {rules && rules.length > 0 && (
        <ul className="h-sync-people-list" aria-labelledby={ids.h}>
          {rules.map((r) => (
            <li key={`${r.folder}\n${r.who}`} className="h-sync-person">
              <Icon name={r.role === 'none' ? 'lock' : 'folder'} size={16} />
              <span className="h-sync-person-text">
                <strong>{r.folder}</strong>
                <span className="h-sync-meta">
                  {name(r.who)} {RULE_LABEL[r.role]}
                </span>
              </span>
              <Button
                size="sm"
                variant="ghost"
                aria-disabled={!!busy}
                loading={busy === `${r.folder}\n${r.who}`}
                onClick={() => !busy && void set({ folder: r.folder, who: r.who, role: null }, `${r.folder}\n${r.who}`)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="h-field"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          if (folder && !busy) void set({ folder, who, role }, 'add')
        }}
      >
        <label htmlFor={ids.folder}>Folder</label>
        <div className="h-sync-invite">
          <Select id={ids.folder} className="h-workspace-role" value={folder} placeholder="Choose a folder" options={folders.map((f) => ({ value: f, label: f }))} onChange={setFolder} />
          <Select className="h-workspace-role" label="Who" value={who} options={whoOptions} onChange={setWho} />
          <Select className="h-workspace-role" label="Access" value={role} options={RULE_ROLES} onChange={setRole} />
          <Button type="submit" aria-disabled={!folder || !!busy} loading={busy === 'add'}>
            Set
          </Button>
        </div>
      </form>
      {error && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
    </div>
  )
}
