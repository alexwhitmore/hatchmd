import { useAppState, useStore } from '../store.ts'
import { syncLabel } from '../cloud.ts'
import { Icon } from './Icon.tsx'

/** Sidebar footer slot: avatar when signed in, "Sign in to sync" when not. */
export function AccountButton() {
  const store = useStore()
  const account = useAppState((s) => s.account)
  const cloud = useAppState((s) => s.cloud)
  if (!account.user) {
    return (
      <button type="button" className="h-row h-account-btn" onClick={() => store.openSettings('account')}>
        {/* Local only is where the notes live, not a person: no account to show yet */}
        <Icon name={account.available ? 'user' : 'cloudOff'} size={16} className="h-account-icon" />
        <span className="h-account-label">{account.available ? 'Sign in to sync' : 'Local only'}</span>
      </button>
    )
  }
  const initials = (account.user.name || account.user.email).slice(0, 1).toUpperCase()
  const sync = syncLabel(cloud)
  const name = account.user.name || account.user.email
  const icon = cloud.status === 'idle' ? 'check' : cloud.status === 'off' ? 'cloudOff' : cloud.status === 'syncing' ? 'sync' : 'alert'
  return (
    <button type="button" className="h-row h-account-btn" onClick={() => store.openSettings('account')} data-tip="Account and sync">
      <span className="h-avatar" aria-hidden>
        {account.user.image ? <img src={account.user.image} alt="" /> : initials}
      </span>
      <span className="h-account-label">{name}</span>
      <span className={`h-account-sync ${sync.dot}`}>
        <Icon name={icon} size={12} />
        <span className={cloud.status === 'idle' ? 'sr-only' : ''}>{cloud.status === 'off' ? 'Not syncing' : sync.text}</span>
      </span>
    </button>
  )
}
