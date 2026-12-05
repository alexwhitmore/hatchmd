import { Button, Dialog, Icon, Select } from '@hatch/app/ui'
import { useMembers } from '@hatch/react'
import type { FolderRule, RuleRole, VaultTeam } from '@hatch/sync'
import { useEffect, useState } from 'react'
import { ROLE_LABEL } from './Team.tsx'

type Choice = RuleRole | 'default'
const CHOICES: { value: Choice; label: string }[] = [
  { value: 'default', label: 'As in the wiki' },
  { value: 'editor', label: 'Can edit' },
  { value: 'viewer', label: 'Can view' },
  { value: 'none', label: 'No access' },
]

/**
 * Who sees and changes one collection: a role for everyone, then for each
 * person, over what the wiki gives them. Rules are the server's folder rules,
 * so they hold for sync, agents and every app on the vault.
 */
export function AccessDialog({ team, folder, name, open, onClose }: { team: VaultTeam; folder: string; name: string; open: boolean; onClose(): void }) {
  const { members, me } = useMembers(team)
  const [rules, setRules] = useState<FolderRule[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!open) return
    let live = true
    team.rules().then(
      (r) => live && setRules(r),
      (e: Error) => live && setError(e.message),
    )
    return () => {
      live = false
    }
  }, [team, open])
  const here = (who: string): Choice => rules?.find((r) => r.folder === folder && r.who === who)?.role ?? 'default'
  const set = async (who: string, choice: Choice) => {
    setBusy(true)
    setError('')
    try {
      // The collection's overview (its icon, order and pins) sits beside the folder: the same rule covers it
      const role = choice === 'default' ? null : choice
      await team.setRule({ folder, who, role })
      await team.setRule({ folder: `${folder}.md`, who, role })
      setRules(await team.rules())
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  // The owner sees everything, and managers aren't narrowed by rules for everyone: they're set one by one
  const people = members.filter((m) => m.role !== 'owner' && m.id !== me?.id)
  return (
    <Dialog open={open} onClose={onClose} title={`Access to ${name}`}>
      <div className="h-dialog-body w-access">
        <p className="t-quiet">Narrow or open this collection. Guests see only what's opened to them here. Comments, stars and the trash follow each person's role in the wiki.</p>
        <ul className="w-people">
          <li className="w-person">
            <span className="w-person-text">
              <span>Everyone</span>
              <span className="t-quiet">Except the owner and managers</span>
            </span>
            <Select size="sm" label="Access for everyone" value={here('*')} options={CHOICES} disabled={busy || !rules} onChange={(c) => void set('*', c)} />
          </li>
          {people.map((m) => (
            <li key={m.id} className="w-person">
              <span className="w-person-text">
                <span>{m.name || m.email}</span>
                <span className="t-quiet">{ROLE_LABEL[m.role]} in the wiki</span>
              </span>
              <Select size="sm" label={`Access for ${m.name || m.email}`} value={here(m.id)} options={CHOICES} disabled={busy || !rules} onChange={(c) => void set(m.id, c)} />
            </li>
          ))}
        </ul>
        {error ? (
          <p className="h-form-error" role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        ) : null}
      </div>
      <div className="h-dialog-actions">
        <Button variant="primary" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  )
}
