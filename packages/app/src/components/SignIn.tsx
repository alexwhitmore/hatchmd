import { useEffect, useId, useRef, useState } from 'react'
import { useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { Button } from './ui.tsx'

/** Sign in or create an account. Its own module, so the sign-in gate doesn't wait on the whole settings screen. */
export function SignIn({ onSkip }: { onSkip?: () => void }) {
  const store = useStore()
  const [mode, setMode] = useState<'in' | 'up' | 'sso' | 'code' | 'backup' | 'forgot'>('in')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const emailRef = useRef<HTMLInputElement>(null)
  const errId = useId()
  const ids = { name: useId(), email: useId(), password: useId(), code: useId() }
  const passkeys = !!store.accountClient?.signInPasskey && !!store.accountClient.passkeysWork?.()
  const sso = !!store.accountClient?.ssoAddress && !!store.accountClient.ssoWorks?.()
  // The email carried into single sign-on (when a password sign-in is turned away) or a password reset
  const [ssoEmail, setSsoEmail] = useState('')
  // Set once the reset email is on its way
  const [resetSent, setResetSent] = useState(false)
  const canReset = !!store.accountClient?.requestPasswordReset
  const backRef = useRef<HTMLButtonElement>(null)
  // The field and its button go once the link is sent, so focus moves on instead of dropping to the page
  useEffect(() => {
    if (resetSent) backRef.current?.focus()
  }, [resetSent])
  const codeStep = mode === 'code' || mode === 'backup'

  useEffect(() => {
    if (!codeStep) emailRef.current?.focus()
  }, [mode, codeStep])

  const fail = (err: unknown) => setError(err instanceof Error ? err.message : 'Something went wrong')
  const leaveForSso = (email: string) => {
    setBusy(true)
    setError(null)
    // The page leaves for the identity provider and comes back signed in (checkAccount finishes it), so busy stays on
    store.accountClient!.ssoAddress!(email)
      .then((url) => location.assign(url))
      .catch((err: unknown) => (fail(err), setBusy(false)))
  }
  const usePasskey = () => {
    setBusy(true)
    setError(null)
    store
      .signInPasskey()
      // Closing the device's prompt isn't an error worth showing
      .catch((err: unknown) => (err as Error).name !== 'NotAllowedError' && fail(err))
      .finally(() => setBusy(false))
  }

  if (codeStep)
    return (
      <form
        className="h-signin"
        onSubmit={(e) => {
          e.preventDefault()
          const v = new FormData(e.currentTarget).get('code')
          setBusy(true)
          setError(null)
          store
            .finishTwoStep(typeof v === 'string' ? v : '', mode === 'code' ? 'app' : 'backup')
            .catch((err: { status?: number; code?: string; message?: string }) =>
              setError(
                err.status === 429
                  ? (err.message ?? 'Too many tries. Wait a little and try again.')
                  : /TWO_FACTOR_COOKIE|TOO_MANY_ATTEMPTS/i.test(err.code ?? '')
                    ? 'This sign-in ran out of time or tries. Choose Start over and enter your password again.'
                    : mode === 'code'
                      ? 'That code didn’t work. Try the newest one from your app.'
                      : 'That backup code didn’t work, or it was used already.',
              ),
            )
            .finally(() => setBusy(false))
        }}
      >
        <div className="h-signin-mark" aria-hidden>
          H
        </div>
        <h4 className="h-signin-title">{mode === 'code' ? 'Enter your code' : 'Enter a backup code'}</h4>
        <p className="h-signin-sub">{mode === 'code' ? 'Open your authenticator app and type the 6-digit code for Hatch.' : 'Use one of the codes you saved when you turned on two-step sign-in.'}</p>
        <div className="h-field">
          <label htmlFor={ids.code}>{mode === 'code' ? 'Code' : 'Backup code'}</label>
          <input
            key={mode}
            id={ids.code}
            name="code"
            required
            className="h-input"
            autoFocus
            inputMode={mode === 'code' ? 'numeric' : 'text'}
            autoComplete="one-time-code"
            aria-describedby={error ? errId : undefined}
            aria-invalid={!!error}
          />
        </div>
        {error && (
          <p className="h-form-error" id={errId} role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        )}
        <Button variant="primary" className="h-signin-submit" type="submit" loading={busy}>
          Sign in
        </Button>
        <button type="button" className="h-btn ghost" onClick={() => (setMode(mode === 'code' ? 'backup' : 'code'), setError(null))}>
          {mode === 'code' ? 'Lost your phone? Use a backup code' : 'Use the code from your app'}
        </button>
        <button type="button" className="h-btn ghost" onClick={() => (store.accountClient?.resetSignIn?.(), setMode('in'), setError(null))}>
          Start over
        </button>
      </form>
    )

  if (mode === 'forgot')
    return (
      <form
        className="h-signin"
        onSubmit={(e) => {
          e.preventDefault()
          const v = new FormData(e.currentTarget).get('email')
          setBusy(true)
          setError(null)
          store.accountClient!.requestPasswordReset!(typeof v === 'string' ? v.trim() : '')
            .then(() => setResetSent(true))
            .catch((err: { code?: string; status?: number; message?: string }) =>
              setError(err.code === 'RESET_PASSWORD_DISABLED' ? 'This server can’t send email, so it can’t reset passwords. Ask whoever runs it.' : (err.message ?? 'Something went wrong')),
            )
            .finally(() => setBusy(false))
        }}
      >
        <div className="h-signin-mark" aria-hidden>
          H
        </div>
        <h4 className="h-signin-title">Reset your password</h4>
        <p className="h-signin-sub" role="status">
          {resetSent
            ? 'If there’s an account for that email, a link to set a new password is on its way. It works for an hour.'
            : 'Enter your account’s email. We’ll send a link to set a new password.'}
        </p>
        {!resetSent && (
          <div className="h-field">
            <label htmlFor={ids.email}>Email</label>
            <input
              ref={emailRef}
              id={ids.email}
              name="email"
              type="email"
              required
              defaultValue={ssoEmail}
              className="h-input"
              autoComplete="email"
              aria-describedby={error ? errId : undefined}
              aria-invalid={!!error}
            />
          </div>
        )}
        {error && (
          <p className="h-form-error" id={errId} role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        )}
        {!resetSent && (
          <Button variant="primary" className="h-signin-submit" type="submit" loading={busy}>
            Send link
          </Button>
        )}
        <button ref={backRef} type="button" className="h-btn ghost" onClick={() => (setMode('in'), setError(null), setResetSent(false))}>
          Back to sign in
        </button>
      </form>
    )

  if (mode === 'sso')
    return (
      <form
        className="h-signin"
        onSubmit={(e) => {
          e.preventDefault()
          const v = new FormData(e.currentTarget).get('email')
          leaveForSso(typeof v === 'string' ? v : '')
        }}
      >
        <div className="h-signin-mark" aria-hidden>
          H
        </div>
        <h4 className="h-signin-title">Sign in with single sign-on</h4>
        <p className="h-signin-sub">Enter your work email. Your workspace’s sign-in page opens next.</p>
        <div className="h-field">
          <label htmlFor={ids.email}>Work email</label>
          <input
            ref={emailRef}
            id={ids.email}
            name="email"
            type="email"
            required
            defaultValue={ssoEmail}
            className="h-input"
            autoComplete="email"
            aria-describedby={error ? errId : undefined}
            aria-invalid={!!error}
          />
        </div>
        {error && (
          <p className="h-form-error" id={errId} role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        )}
        <Button variant="primary" className="h-signin-submit" type="submit" loading={busy}>
          Continue
        </Button>
        <button type="button" className="h-btn ghost" onClick={() => (setMode('in'), setError(null))}>
          Sign in with a password
        </button>
      </form>
    )

  return (
    <form
      className="h-signin"
      onSubmit={(e) => {
        e.preventDefault()
        // Text fields only, so every value is a string (a file input would give a File)
        const f = new FormData(e.currentTarget)
        const field = (key: string) => {
          const v = f.get(key)
          return typeof v === 'string' ? v : ''
        }
        const [name, email, password] = [field('name'), field('email'), field('password')]
        setBusy(true)
        setError(null)
        const send = mode === 'up' ? store.signUp(name, email, password) : store.signIn(email, password)
        void send
          .then((next) => next === 'two-step' && setMode('code'))
          .catch((err: { code?: string }) => {
            // The workspace signs in through its identity provider: go there with the same email
            if (err.code !== 'sso-required') return fail(err)
            if (!sso) return setError('Your workspace signs in with single sign-on. Sign in to Hatch on the web for now.')
            setSsoEmail(email)
            setMode('sso')
          })
          .finally(() => setBusy(false))
      }}
    >
      <div className="h-signin-mark" aria-hidden>
        H
      </div>
      <h4 className="h-signin-title">{mode === 'in' ? 'Sync your vault' : 'Create your account'}</h4>
      <p className="h-signin-sub">Your notes stay as files on this device. An account adds sync across devices.</p>
      {mode === 'up' && (
        <div className="h-field">
          <label htmlFor={ids.name}>Name</label>
          <input id={ids.name} name="name" className="h-input" autoComplete="name" />
        </div>
      )}
      <div className="h-field">
        <label htmlFor={ids.email}>Email</label>
        <input ref={emailRef} id={ids.email} name="email" type="email" required className="h-input" autoComplete="email" aria-describedby={error ? errId : undefined} aria-invalid={!!error} />
      </div>
      <div className="h-field">
        <label htmlFor={ids.password}>Password</label>
        <input
          id={ids.password}
          name="password"
          type="password"
          required
          minLength={8}
          className="h-input"
          autoComplete={mode === 'in' ? 'current-password' : 'new-password'}
          aria-describedby={error ? errId : undefined}
        />
      </div>
      {error && (
        <p className="h-form-error" id={errId} role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
      <Button variant="primary" className="h-signin-submit" type="submit" loading={busy}>
        {mode === 'in' ? 'Sign in' : 'Create account'}
      </Button>
      {mode === 'in' && passkeys && (
        <Button className="h-signin-passkey" loading={busy} onClick={usePasskey}>
          Sign in with a passkey
        </Button>
      )}
      {mode === 'in' && canReset && (
        <button type="button" className="h-btn ghost" onClick={() => (setSsoEmail(emailRef.current?.value ?? ''), setMode('forgot'), setError(null))}>
          Forgot your password?
        </button>
      )}
      {mode === 'in' && sso && (
        <button type="button" className="h-btn ghost" onClick={() => (setSsoEmail(emailRef.current?.value ?? ''), setMode('sso'), setError(null))}>
          Sign in with single sign-on
        </button>
      )}
      <button type="button" className="h-btn ghost" onClick={() => (setMode(mode === 'in' ? 'up' : 'in'), setError(null))}>
        {mode === 'in' ? 'New here? Create an account' : 'Have an account? Sign in'}
      </button>
      {onSkip && (
        <button type="button" className="h-btn ghost h-signin-skip" onClick={onSkip}>
          Continue without an account
        </button>
      )}
    </form>
  )
}
