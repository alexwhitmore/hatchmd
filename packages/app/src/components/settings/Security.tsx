import { useEffect, useId, useState } from 'react'
import { useAppState, useStore } from '../../store.ts'
import type { AccountPasskey, AccountSession } from '../../store/state.ts'
import { Icon } from '../Icon.tsx'
import { Button, Dialog } from '../ui.tsx'
import { Row } from './Row.tsx'

/** Two-step sign-in, passkeys and where the account is signed in. Settings, Account and sync. */
export function SecuritySettings() {
  const client = useStore().accountClient
  if (!client?.startTwoStep || !client.sessions) return null
  return (
    <>
      <h3 className="h-settings-section">Security</h3>
      {client.changePassword && <ChangePassword />}
      <TwoStep />
      {client.passkeysWork?.() && <Passkeys />}
      <Devices />
    </>
  )
}

const wrongPassword = (e: unknown) => (/password/i.test((e as Error).message) ? 'That password isn’t right.' : (e as Error).message)

// -- Password -----------------------------------------------------------------------------------

function ChangePassword() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Row
        label="Password"
        description="Change it if it leaked or you reuse it elsewhere. Your other devices are signed out."
        control={<Button onClick={() => setOpen(true)}>Change password</Button>}
      />
      {open && <ChangePasswordDialog onClose={() => setOpen(false)} />}
    </>
  )
}

function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ids = { current: useId(), next: useId(), body: useId(), hint: useId() }
  const ready = !!current && next.length >= 8
  return (
    <Dialog open onClose={onClose} title="Change your password" describedBy={ids.body} className="h-confirm h-security-dialog">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!ready || busy) return
          setBusy(true)
          setError(null)
          store.accountClient!.changePassword!(current, next)
            .then(() => {
              store.notify('Password changed. Your other devices were signed out.')
              onClose()
            })
            .catch((err: { code?: string; message?: string }) =>
              setError(
                err.code === 'INVALID_PASSWORD'
                  ? 'That password isn’t right.'
                  : err.code === 'CREDENTIAL_ACCOUNT_NOT_FOUND'
                    ? 'This account has no password: it signs in with single sign-on.'
                    : (err.message ?? 'Something went wrong'),
              ),
            )
            .finally(() => setBusy(false))
        }}
      >
        <p id={ids.body} className="h-confirm-body">
          Your other devices are signed out, so sign in there again with the new password.
        </p>
        <div className="h-field">
          <label htmlFor={ids.current}>Current password</label>
          <input id={ids.current} className="h-input" type="password" autoComplete="current-password" data-autofocus value={current} onChange={(e) => setCurrent(e.target.value)} />
        </div>
        <div className="h-field">
          <label htmlFor={ids.next}>New password</label>
          <input
            id={ids.next}
            className="h-input"
            type="password"
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            aria-describedby={ids.hint}
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <p id={ids.hint} className="h-help">
            8 to 128 characters.
          </p>
        </div>
        {error && (
          <p className="h-form-error" role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        )}
        <div className="h-confirm-actions">
          <button type="button" className="h-btn" onClick={onClose}>
            Cancel
          </button>
          <Button type="submit" variant="primary" aria-disabled={!ready} loading={busy}>
            Change password
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

// -- Two-step sign-in ---------------------------------------------------------------------------

function TwoStep() {
  const store = useStore()
  const on = useAppState((s) => !!s.account.user?.twoStep)
  const [open, setOpen] = useState<'on' | 'off' | 'codes' | null>(null)
  return (
    <>
      <Row
        label="Two-step sign-in"
        description={on ? 'On. Signing in asks for a code from your authenticator app after your password.' : 'Off. Turn it on so a stolen password isn’t enough to get into your account.'}
        control={
          <Button variant={on ? 'default' : 'primary'} onClick={() => setOpen(on ? 'off' : 'on')}>
            {on ? 'Turn off' : 'Turn on'}
          </Button>
        }
      />
      {on && (
        <Row
          label="Backup codes"
          description="Each one signs you in once if you lose your phone. Get new ones if you used or lost them."
          control={<Button onClick={() => setOpen('codes')}>New codes</Button>}
        />
      )}
      {open === 'on' && <TurnOn onClose={() => setOpen(null)} />}
      {(open === 'off' || open === 'codes') && (
        <PasswordStep
          title={open === 'off' ? 'Turn off two-step sign-in?' : 'Get new backup codes?'}
          body={open === 'off' ? 'Signing in will take only your password again.' : 'Your old backup codes stop working.'}
          action={open === 'off' ? 'Turn off' : 'Get new codes'}
          run={async (password) => {
            if (open === 'off') {
              await store.accountClient!.stopTwoStep!(password)
              await store.checkAccount()
              return null
            }
            return store.accountClient!.newBackupCodes!(password)
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  )
}

/** Asks for the password, runs the change, and shows backup codes when it answers some */
export function PasswordStep({
  title,
  body,
  action,
  run,
  onClose,
}: {
  title: string
  body: string
  action: string
  run: (password: string) => Promise<string[] | null | 'stay'>
  onClose: () => void
}) {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const ids = { pw: useId(), body: useId() }
  return (
    <Dialog open onClose={onClose} title={codes ? 'Your backup codes' : title} describedBy={codes ? undefined : ids.body} className="h-confirm h-security-dialog">
      {codes ? (
        <BackupCodes codes={codes} onDone={onClose} />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!password || busy) return
            setBusy(true)
            setError(null)
            run(password)
              .then((c) => (c === 'stay' ? undefined : c ? setCodes(c) : onClose()))
              .catch((err: unknown) => setError(wrongPassword(err)))
              .finally(() => setBusy(false))
          }}
        >
          <p id={ids.body} className="h-confirm-body">
            {body}
          </p>
          <div className="h-field">
            <label htmlFor={ids.pw}>Password</label>
            <input id={ids.pw} className="h-input" type="password" autoComplete="current-password" data-autofocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          {error && (
            <p className="h-form-error" role="alert">
              <Icon name="alert" size={14} /> {error}
            </p>
          )}
          <div className="h-confirm-actions">
            <button type="button" className="h-btn" onClick={onClose}>
              Cancel
            </button>
            <Button type="submit" variant="primary" aria-disabled={!password} loading={busy}>
              {action}
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

/** Password, then scan the code and type the first number, then save the backup codes */
function TurnOn({ onClose }: { onClose: () => void }) {
  const store = useStore()
  const [setup, setSetup] = useState<{ uri: string; secret: string; backupCodes: string[] } | null>(null)
  const [confirmed, setConfirmed] = useState(false)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ids = { code: useId(), body: useId() }
  const close = () => {
    if (confirmed) void store.checkAccount()
    onClose()
  }
  if (!setup)
    return (
      <PasswordStep
        title="Turn on two-step sign-in"
        body="You’ll need an authenticator app on your phone, like 1Password, Google Authenticator or Authy."
        action="Continue"
        run={async (password) => {
          setSetup(await store.accountClient!.startTwoStep!(password))
          return 'stay'
        }}
        onClose={onClose}
      />
    )
  return (
    <Dialog open onClose={close} title={confirmed ? 'Save your backup codes' : 'Scan this with your authenticator app'} describedBy={ids.body} className="h-confirm h-security-dialog">
      {confirmed ? (
        <BackupCodes codes={setup.backupCodes} onDone={close} />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (code.replace(/\D/g, '').length !== 6 || busy) return
            setBusy(true)
            setError(null)
            store.accountClient!.confirmTwoStep!(code)
              .then(() => setConfirmed(true))
              .catch(() => setError('That code didn’t match. Check the time on your phone and try the newest code.'))
              .finally(() => setBusy(false))
          }}
        >
          <p id={ids.body} className="h-confirm-body">
            Then type the 6-digit code it shows. Can’t scan? Add the key below to the app by hand.
          </p>
          <QrCode text={setup.uri} />
          <p className="h-twostep-secret">
            <code>{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
          </p>
          <div className="h-field">
            <label htmlFor={ids.code}>Code</label>
            <input id={ids.code} className="h-input" inputMode="numeric" autoComplete="one-time-code" maxLength={7} data-autofocus value={code} onChange={(e) => setCode(e.target.value)} />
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
            <Button type="submit" variant="primary" aria-disabled={code.replace(/\D/g, '').length !== 6} loading={busy}>
              Turn on
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  )
}

/** The codes, with a way to copy them all, and a reminder that they're shown once */
function BackupCodes({ codes, onDone }: { codes: string[]; onDone: () => void }) {
  const store = useStore()
  return (
    <div className="h-twostep-codes-wrap">
      <p className="h-confirm-body">
        Two-step sign-in is on, and your other devices were signed out. Keep these somewhere safe, like your password manager. Each works once. You won’t see them again.
      </p>
      <ul className="h-twostep-codes" aria-label="Backup codes">
        {codes.map((c) => (
          <li key={c}>
            <code>{c}</code>
          </li>
        ))}
      </ul>
      <div className="h-confirm-actions">
        <Button
          onClick={() =>
            void navigator.clipboard
              .writeText(codes.join('\n'))
              .then(() => store.notify('Copied the backup codes'))
              .catch(() => store.notify('Couldn’t copy. Select the codes instead.'))
          }
        >
          Copy codes
        </Button>
        <Button variant="primary" data-autofocus onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  )
}

/** A QR code drawn as squares, from the uqr encoder (loaded only when this opens) */
function QrCode({ text }: { text: string }) {
  const [grid, setGrid] = useState<boolean[][] | null>(null)
  useEffect(() => {
    let live = true
    void import('uqr').then(({ encode }) => live && setGrid(encode(text, { ecc: 'M', border: 2 }).data))
    return () => {
      live = false
    }
  }, [text])
  const n = grid?.length ?? 29
  return (
    <svg className="h-twostep-qr" viewBox={`0 0 ${n} ${n}`} role="img" aria-label="QR code for your authenticator app" shapeRendering="crispEdges">
      <rect width={n} height={n} fill="#fff" />
      {grid?.flatMap((row, y) => row.map((on, x) => (on ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill="#000" /> : null)))}
    </svg>
  )
}

// -- Passkeys -----------------------------------------------------------------------------------

function Passkeys() {
  const store = useStore()
  const client = store.accountClient!
  const [list, setList] = useState<AccountPasskey[] | null>(null)
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const load = () => void client.passkeys!().then(setList, () => setList([]))
  useEffect(load, [client])
  const remove = (p: AccountPasskey) =>
    void client.removePasskey!(p.id).then(
      () => load(),
      (e: unknown) => setError((e as Error).message),
    )
  return (
    <>
      <Row
        label="Passkeys"
        description={error ? <span role="alert">{error}</span> : 'Sign in with your fingerprint, face or device PIN instead of a password. No code needed.'}
        control={<Button onClick={() => (setError(null), setAdding(true))}>Add passkey</Button>}
      />
      {list?.map((p) => (
        <Row
          key={p.id}
          label={p.name}
          description={`Added ${new Date(p.createdAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}`}
          control={
            <button type="button" className="h-btn" aria-label={`Remove passkey ${p.name}, added ${new Date(p.createdAt).toLocaleDateString()}`} onClick={() => remove(p)}>
              Remove
            </button>
          }
        />
      ))}
      {adding && (
        <PasswordStep
          title="Add a passkey"
          body="Enter your password, then follow your device’s prompt."
          action="Continue"
          run={async (password) => {
            try {
              await client.addPasskey!(describeDevice(navigator.userAgent), password)
              load()
            } catch (e) {
              // Closing the device's prompt isn't an error worth showing
              if ((e as Error).name !== 'NotAllowedError') throw e
            }
            return null
          }}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  )
}

// -- Signed-in devices --------------------------------------------------------------------------

/** "Chrome on Mac" from a user agent. Rough on purpose: it's a label, not a fingerprint. */
export function describeDevice(agent: string): string {
  const app = /Electron\//.test(agent)
    ? 'Hatch for desktop'
    : /Edg\//.test(agent)
      ? 'Edge'
      : /Firefox\//.test(agent)
        ? 'Firefox'
        : /Chrome\//.test(agent)
          ? 'Chrome'
          : /Safari\//.test(agent)
            ? 'Safari'
            : /node|undici/i.test(agent)
              ? 'Command line'
              : 'A browser'
  const os = /iPhone|iPad/.test(agent)
    ? 'iPhone or iPad'
    : /Android/.test(agent)
      ? 'Android'
      : /Mac OS X|Macintosh/.test(agent)
        ? 'Mac'
        : /Windows/.test(agent)
          ? 'Windows'
          : /Linux/.test(agent)
            ? 'Linux'
            : ''
  return os ? `${app} on ${os}` : app
}

const ago = (t: number) => {
  const mins = Math.round((Date.now() - t) / 60_000)
  if (mins < 2) return 'Active now'
  if (mins < 60) return `Active ${mins} minutes ago`
  const hours = Math.round(mins / 60)
  if (hours < 24) return `Active ${hours} ${hours === 1 ? 'hour' : 'hours'} ago`
  return `Active ${new Date(t).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`
}

function Devices() {
  const store = useStore()
  const client = store.accountClient!
  const [list, setList] = useState<AccountSession[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const load = () =>
    void client.sessions!().then(
      (l) => (setList(l), setError(null)),
      (e: unknown) => setError((e as Error).message),
    )
  useEffect(load, [client])
  const others = list?.filter((s) => !s.current).length ?? 0
  return (
    <>
      <Row
        label="Signed-in devices"
        description={
          error ? (
            <span role="alert">{error}</span>
          ) : !list ? (
            'Where your account is signed in.'
          ) : others ? (
            `Signed in on this device and ${others} other ${others === 1 ? 'place' : 'places'}.`
          ) : (
            'Signed in only on this device.'
          )
        }
        control={
          others ? (
            <Button
              loading={busy}
              onClick={() => {
                setBusy(true)
                client.signOutOthers!()
                  .then(() => load())
                  .catch((e: unknown) => store.notify((e as Error).message))
                  .finally(() => setBusy(false))
              }}
            >
              Sign out everywhere else
            </Button>
          ) : null
        }
      />
      {list?.map((s) => (
        <Row
          key={s.id}
          label={describeDevice(s.agent)}
          description={s.current ? 'This device' : ago(s.lastSeen)}
          control={
            s.current ? null : (
              <button
                type="button"
                className="h-btn"
                aria-label={`Sign out ${describeDevice(s.agent)}, ${ago(s.lastSeen).toLowerCase()}`}
                onClick={() =>
                  void client.signOutSession!(s.id).then(
                    () => load(),
                    (e: unknown) => setError((e as Error).message),
                  )
                }
              >
                Sign out
              </button>
            )
          }
        />
      ))}
    </>
  )
}
