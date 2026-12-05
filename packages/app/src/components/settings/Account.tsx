import { useEffect, useId, useState } from 'react'
import { useAppState, useStore } from '../../store.ts'
import { Icon } from '../Icon.tsx'
import { SignIn } from '../SignIn.tsx'
import { Button, Dialog } from '../ui.tsx'
import { Row } from './Row.tsx'
import { SecuritySettings } from './Security.tsx'
import { SyncSettings } from './Sync.tsx'

// -- Account ---------------------------------------------------------------------------------

export function AccountSettings() {
  const store = useStore()
  const account = useAppState((s) => s.account)
  if (!store.accountClient) {
    return (
      <div className="h-account-empty">
        <p className="h-settings-intro">Your notes are stored as files on this device. There is no account on this build, so nothing leaves your computer.</p>
        <p className="h-settings-intro">
          Sync needs a Hatch server. Set one up with <code>pnpm --filter @hatch/server start</code> and point the app at it.
        </p>
      </div>
    )
  }
  if (account.user) {
    return (
      <>
        <Row
          label={account.user.name || 'Signed in'}
          description={account.user.email}
          control={
            <button type="button" className="h-btn" onClick={() => void store.signOut()}>
              Sign out
            </button>
          }
        />
        <SyncSettings />
        <SecuritySettings />
        {(store.accountClient.request || store.accountClient.deleteAccount) && <h3 className="h-settings-section">Your data</h3>}
        {store.accountClient.request && <ExportData />}
        {store.accountClient.deleteAccount && <DeleteAccount />}
      </>
    )
  }
  return <SignIn />
}

/** Download what the server keeps for this account */
function ExportData() {
  const store = useStore()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const download = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await store.exportAccountData()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Row
      label="Download your data"
      description={
        error ? (
          <span role="alert">{error}</span>
        ) : (
          'Everything the server keeps for you, in one file: sites, subscribers, waiting responses, shared vaults and activity. Your notes are already on this device.'
        )
      }
      control={
        <Button loading={busy} onClick={() => void download()}>
          Download
        </Button>
      }
    />
  )
}

// -- Plan ------------------------------------------------------------------------------------

const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)} a month`
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })

/** The account's plan, the other plans, and the way to pay or manage billing */
export function PlanSettings() {
  const store = useStore()
  const billing = useAppState((s) => s.account.user?.billing)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Payments finish in another tab or app: check again when the person comes back
  useEffect(() => {
    void store.refreshPlan()
    const again = () => void store.refreshPlan()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [store])
  if (!billing) return null

  const current = billing.plans.find((p) => p.id === billing.plan)
  const name = current?.title ?? 'Free'
  const paid = billing.plan !== 'free'
  // The phone apps don't sell plans (app stores have their own rules for that, and Stripe can't hand back to the app)
  const canBuy = store.platform.kind !== 'mobile'
  const go = async (key: string, plan?: string) => {
    if (busy) return
    setBusy(key)
    setError(null)
    try {
      await store.openBilling(plan)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(null)
    }
  }
  const status =
    billing.status === 'past_due'
      ? `Your last payment didn’t go through. Update your card to keep ${name}.`
      : billing.ends
        ? `You’re on ${name} until ${day(billing.ends)}. Then you move to Free.`
        : billing.renews
          ? `You’re on ${name}. It renews on ${day(billing.renews)}.`
          : `You’re on ${name}.`

  return (
    <>
      <p className="h-settings-intro">{status}</p>
      {!canBuy && <p className="h-settings-intro">To change your plan, sign in to Hatch on the web or on your computer.</p>}
      {canBuy && billing.manage && (
        <Row
          label="Billing"
          description="Change your plan, update your card, see invoices or cancel."
          control={
            <Button loading={busy === 'manage'} onClick={() => void go('manage')}>
              Manage billing
            </Button>
          }
        />
      )}
      {error && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
      <h3 className="h-settings-section">Plans</h3>
      {billing.plans.map((p) => (
        <Row
          key={p.id}
          label={p.title}
          description={p.price === 0 ? p.blurb : `${money(p.price)}. ${p.blurb}`}
          control={
            p.id === billing.plan ? (
              <span className="h-badge">Current plan</span>
            ) : p.price === 0 || !canBuy ? null : (
              // Paying already: switching happens in billing, so nobody pays twice
              <Button loading={busy === p.id} onClick={() => void go(p.id, paid ? undefined : p.id)}>
                {paid ? `Switch to ${p.title}` : `Choose ${p.title}`}
              </Button>
            )
          }
        />
      ))}
    </>
  )
}

/** Delete the account: the password, and the word typed out, so it can't happen by accident */
function DeleteAccount() {
  const store = useStore()
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [word, setWord] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ids = { pw: useId(), word: useId(), body: useId() }
  const close = () => {
    setOpen(false)
    setPassword('')
    setWord('')
    setError(null)
  }
  const ready = !!password && word.trim().toLowerCase() === 'delete'
  const submit = async () => {
    if (!ready || busy) return
    setBusy(true)
    setError(null)
    try {
      await store.deleteAccount(password)
      close()
    } catch (e) {
      setError(/password/i.test((e as Error).message) ? 'That password isn’t right.' : (e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Row
        label="Delete account"
        description="Removes your synced vaults, published sites, subscribers and waiting applications from the server. Notes on this device stay."
        control={
          <button type="button" className="h-btn danger" onClick={() => setOpen(true)}>
            Delete account
          </button>
        }
      />
      <Dialog open={open} onClose={close} title="Delete your account?" role="alertdialog" describedBy={ids.body} className="h-confirm h-delete-account">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <p id={ids.body} className="h-confirm-body">
            This can’t be undone. Your published sites go offline, and the server forgets your synced vaults, subscribers and anything waiting in your inboxes. The notes on this device stay where they
            are.
          </p>
          <div className="h-field">
            <label htmlFor={ids.pw}>Password</label>
            <input id={ids.pw} className="h-input" type="password" autoComplete="current-password" data-autofocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <div className="h-field">
            <label htmlFor={ids.word}>
              Type <strong>delete</strong> to confirm
            </label>
            <input id={ids.word} className="h-input" autoComplete="off" value={word} onChange={(e) => setWord(e.target.value)} />
          </div>
          {error && (
            <p className="h-form-error" role="alert">
              <Icon name="alert" size={14} /> {error}
            </p>
          )}
          <div className="h-confirm-actions">
            <button type="button" className="h-btn" onClick={close}>
              Cancel
            </button>
            <Button type="submit" variant="danger" aria-disabled={!ready} loading={busy}>
              Delete account
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  )
}
