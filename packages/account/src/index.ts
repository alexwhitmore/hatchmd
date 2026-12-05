export interface AccountUser {
  id: string
  email: string
  name: string
  image?: string | null
  /** Sign-in asks for a code from an authenticator app too */
  twoStep?: boolean
  /** The account's plan. Only on servers that charge for plans. */
  billing?: AccountBilling | null
}

export interface PlanInfo {
  id: string
  title: string
  /** Cents per month, in US dollars. 0 is free. */
  price: number
  blurb: string
  /** Titles of the features it turns on */
  features: string[]
}

export interface AccountBilling {
  plan: string
  /** `free`, or the paid plan's status (`active`, `trialing`, `past_due`) */
  status: string
  /** When it renews, in ms */
  renews: number | null
  /** When it's set to end, in ms */
  ends: number | null
  /** There's a card, invoices or a subscription to manage */
  manage: boolean
  plans: PlanInfo[]
}

/** A place the account is signed in: this device or another one */
export interface AccountSession {
  id: string
  /** The browser or app, as it described itself */
  agent: string
  createdAt: number
  lastSeen: number
  current: boolean
}

export interface AccountPasskey {
  id: string
  name: string
  createdAt: number
}

/** Signing in needs a second step: a code from an authenticator app, or a backup code */
export const TWO_STEP = 'two-step' as const

export interface TokenStore {
  get(): string | null
  set(token: string | null): void
}

export interface AccountClientOptions {
  /** Server URL, e.g. https://hatch.example.com */
  baseUrl: string
  /** Gate the app behind sign-in. Off by default: accounts are for sync. */
  required?: boolean
  tokens?: TokenStore
  fetch?: typeof fetch
  /**
   * Whether the person turned on "Send performance traces" (Settings, Privacy), asked before each request. When it
   * says yes and the server has said it traces (X-Hatch-Tracing on its answers), requests carry X-Hatch-Trace, the only
   * way the server traces a person's requests. An older server never gets the header, which its CORS would refuse.
   */
  trace?: () => boolean
}

export function localTokenStore(key = 'hatch:token'): TokenStore {
  return {
    get: () => {
      try {
        return localStorage.getItem(key)
      } catch {
        return null
      }
    },
    set: (t) => {
      try {
        if (t) localStorage.setItem(key, t)
        else localStorage.removeItem(key)
      } catch {}
    },
  }
}

function memoryTokenStore(): TokenStore {
  let t: string | null = null
  return { get: () => t, set: (v) => void (t = v) }
}

const pick = (u: Record<string, unknown>, billing?: unknown): AccountUser => ({
  id: String(u.id),
  email: String(u.email),
  name: typeof u.name === 'string' ? u.name : '',
  image: (u.image as string | null | undefined) ?? null,
  // /api/me says twoStep; Better Auth's own answers say twoFactorEnabled
  ...(typeof u.twoStep === 'boolean' ? { twoStep: u.twoStep } : typeof u.twoFactorEnabled === 'boolean' ? { twoStep: u.twoFactorEnabled } : {}),
  ...(billing && typeof billing === 'object' ? { billing: billing as AccountBilling } : {}),
})

const SSO_VERIFIER = 'hatch:sso-verifier'

/** What a single sign-on trip brought back to the page: a code to exchange, or why it stopped */
export type SsoReturn = { code: string } | { error: string }

/**
 * Takes a single sign-on answer off the address (#sso=… or #sso-error=…) before
 * anything else reads it, so it never lands in history or a bookmark.
 */
function takeSsoReturn(): SsoReturn | null {
  if (typeof location === 'undefined' || typeof history === 'undefined') return null
  const m = /^#sso(-error)?=([A-Za-z0-9_-]{1,100})$/.exec(location.hash)
  if (!m) return null
  history.replaceState(history.state, '', location.pathname + location.search)
  return m[1] ? { error: m[2]! } : { code: m[2]! }
}

const session = {
  get: (k: string) => {
    try {
      return sessionStorage.getItem(k)
    } catch {
      return null
    }
  },
  set: (k: string, v: string | null) => {
    try {
      if (v) sessionStorage.setItem(k, v)
      else sessionStorage.removeItem(k)
    } catch {}
  },
}

const b64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '')

/** Small client for the Hatch server's Better Auth endpoints. */
export function createAccountClient(opts: AccountClientOptions) {
  const base = opts.baseUrl.replace(/\/$/, '')
  const tokens = opts.tokens ?? (typeof localStorage !== 'undefined' ? localTokenStore() : memoryTokenStore())
  const f = opts.fetch ?? fetch
  // The middle of a sign-in (waiting for a two-step code, a passkey challenge). Signed by the
  // server, kept in memory only, and sent back in a header (see the server's authState.ts).
  let authState: string | null = null
  let ssoReturn = takeSsoReturn()
  let serverTraces = false
  const tracing = () => serverTraces && opts.trace?.() === true
  const traceHeader = (): Record<string, string> => (tracing() ? { 'x-hatch-trace': '1' } : {})
  const heard = (res: Response) => {
    serverTraces = res.headers.get('x-hatch-tracing') === '1'
  }

  const call = async (path: string, init: RequestInit = {}) => {
    const token = tokens.get()
    // The sign-in's middle steps go only to the sign-in routes
    const relay: Record<string, string> = authState && path.startsWith('/api/auth/') ? { 'x-hatch-auth-state': authState } : {}
    // The caller's own headers win, whatever shape they came in (object, pairs or Headers)
    const headers = new Headers({ 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...relay, ...traceHeader() })
    new Headers(init.headers).forEach((v, k) => headers.set(k, v))
    const res = await f(base + path, { ...init, headers })
    heard(res)
    const state = res.headers.get('x-hatch-auth-state')
    if (state) authState = state
    const body = res.headers.get('content-type')?.includes('json') ? ((await res.json()) as Record<string, unknown> | null) : null
    // Waiting for a two-step code isn't a session yet, whatever token comes with it
    const next = res.headers.get('set-auth-token')
    if (next && !body?.twoFactorRedirect) tokens.set(next)
    if (!res.ok) {
      const msg = typeof body?.message === 'string' ? body.message : `Request failed (${res.status})`
      throw Object.assign(new Error(msg), { status: res.status, code: typeof body?.code === 'string' ? body.code : undefined })
    }
    return body
  }

  return {
    required: !!opts.required,
    baseUrl: base,
    /** Whether this server traces requests for people who turn it on (so Settings, Privacy shows the switch) */
    tracesRequests: () => serverTraces,
    /** A signed-in request to the Hatch server. Returns the raw response. */
    async request(path: string, init: RequestInit = {}): Promise<Response> {
      const token = tokens.get()
      const headers = new Headers(init.headers)
      if (token) headers.set('Authorization', `Bearer ${token}`)
      if (tracing()) headers.set('x-hatch-trace', '1')
      const res = await f(base + path, { ...init, headers })
      heard(res)
      const next = res.headers.get('set-auth-token')
      if (next) tokens.set(next)
      return res
    },
    async current(): Promise<AccountUser | null> {
      if (!tokens.get()) return null
      try {
        const body = await call('/api/me')
        return body?.user ? pick(body.user as Record<string, unknown>, body.billing) : null
      } catch {
        return null
      }
    },
    async signUpEmail(name: string, email: string, password: string): Promise<AccountUser> {
      const body = await call('/api/auth/sign-up/email', { method: 'POST', body: JSON.stringify({ name: name || email.split('@')[0], email, password }) })
      return pick(body!.user as Record<string, unknown>)
    },
    /** Signs in, or answers TWO_STEP when the account asks for a code next (then call verifyTwoStep) */
    async signInEmail(email: string, password: string): Promise<AccountUser | typeof TWO_STEP> {
      const body = await call('/api/auth/sign-in/email', { method: 'POST', body: JSON.stringify({ email, password }) })
      if (body?.twoFactorRedirect) return TWO_STEP
      return pick(body!.user as Record<string, unknown>)
    },
    /**
     * Email a link to set a new password. Answers the same whether or not the
     * account exists. Throws with code RESET_PASSWORD_DISABLED when the server can't send email.
     */
    async requestPasswordReset(email: string): Promise<void> {
      await call('/api/auth/request-password-reset', { method: 'POST', body: JSON.stringify({ email }) })
    },
    /** Change the password while signed in. Other devices are signed out. */
    async changePassword(currentPassword: string, newPassword: string): Promise<void> {
      await call('/api/auth/change-password', { method: 'POST', body: JSON.stringify({ currentPassword, newPassword, revokeOtherSessions: true }) })
    },
    /** Finish a two-step sign-in with the authenticator app's code, or a backup code */
    async verifyTwoStep(code: string, kind: 'app' | 'backup' = 'app'): Promise<AccountUser> {
      const body = await call(kind === 'app' ? '/api/auth/two-factor/verify-totp' : '/api/auth/two-factor/verify-backup-code', {
        method: 'POST',
        body: JSON.stringify({ code: code.replace(/\s/g, '') }),
      })
      authState = null
      return pick(body!.user as Record<string, unknown>)
    },
    /** Start turning on two-step sign-in. Answers the authenticator app's setup link and the backup codes. */
    async startTwoStep(password: string): Promise<{ uri: string; secret: string; backupCodes: string[] }> {
      const body = await call('/api/auth/two-factor/enable', { method: 'POST', body: JSON.stringify({ password }) })
      const uri = String(body?.totpURI)
      return { uri, secret: new URL(uri).searchParams.get('secret') ?? '', backupCodes: (body?.backupCodes as string[] | undefined) ?? [] }
    },
    /** Turn it on, once the app's first code checks out */
    async confirmTwoStep(code: string): Promise<void> {
      await call('/api/auth/two-factor/verify-totp', { method: 'POST', body: JSON.stringify({ code: code.replace(/\s/g, '') }) })
    },
    async stopTwoStep(password: string): Promise<void> {
      await call('/api/auth/two-factor/disable', { method: 'POST', body: JSON.stringify({ password }) })
    },
    /** New backup codes. The old ones stop working. */
    async newBackupCodes(password: string): Promise<string[]> {
      const body = await call('/api/auth/two-factor/generate-backup-codes', { method: 'POST', body: JSON.stringify({ password }) })
      return (body?.backupCodes as string[] | undefined) ?? []
    },
    /** Everywhere the account is signed in, this device first */
    async sessions(): Promise<AccountSession[]> {
      return ((await call('/api/sessions'))?.sessions ?? []) as AccountSession[]
    },
    async signOutSession(id: string): Promise<void> {
      await call(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' })
    },
    /** Sign out everywhere except here */
    async signOutOthers(): Promise<void> {
      await call('/api/auth/revoke-other-sessions', { method: 'POST', body: '{}' })
    },
    /** Passkeys work where the page has a web address the passkey can belong to (not Electron or Capacitor) */
    passkeysWork(): boolean {
      return typeof PublicKeyCredential !== 'undefined' && 'parseCreationOptionsFromJSON' in PublicKeyCredential && typeof location !== 'undefined' && /^https?:$/.test(location.protocol)
    },
    async passkeys(): Promise<AccountPasskey[]> {
      const list = ((await call('/api/auth/passkey/list-user-passkeys')) ?? []) as unknown as Record<string, unknown>[]
      return list.map((p) => ({ id: String(p.id), name: typeof p.name === 'string' && p.name ? p.name : 'Passkey', createdAt: new Date(String(p.createdAt)).getTime() }))
    },
    /** Make a passkey on this device for the signed-in account. Asks for the password first. */
    async addPasskey(name: string, password: string): Promise<void> {
      await call('/api/sessions/confirm', { method: 'POST', body: JSON.stringify({ password }) })
      const options = await call('/api/auth/passkey/generate-register-options')
      const cred = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options as unknown as PublicKeyCredentialCreationOptionsJSON) })
      if (!cred) throw new Error('No passkey was made')
      await call('/api/auth/passkey/verify-registration', { method: 'POST', body: JSON.stringify({ response: (cred as PublicKeyCredential).toJSON(), name }) })
      authState = null
    },
    async removePasskey(id: string): Promise<void> {
      await call('/api/auth/passkey/delete-passkey', { method: 'POST', body: JSON.stringify({ id }) })
    },
    /** Sign in with a passkey: no email or password, and no second step */
    async signInPasskey(): Promise<AccountUser> {
      const options = await call('/api/auth/passkey/generate-authenticate-options')
      const cred = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options as unknown as PublicKeyCredentialRequestOptionsJSON) })
      if (!cred) throw new Error('No passkey was chosen')
      const body = await call('/api/auth/passkey/verify-authentication', { method: 'POST', body: JSON.stringify({ response: (cred as PublicKeyCredential).toJSON() }) })
      authState = null
      const me = await call('/api/me')
      return pick((me?.user ?? (body?.session as Record<string, unknown> | undefined)?.user ?? {}) as Record<string, unknown>, me?.billing)
    },
    /** A page to pay for a plan. `returnTo` is where it comes back to (the server only allows the app's own origins). */
    async checkout(plan: string, returnTo?: string): Promise<string> {
      const body = await call('/api/billing/checkout', { method: 'POST', body: JSON.stringify({ plan, returnTo }) })
      return String(body?.url)
    },
    /** A page to change plan, cancel, or update the card */
    async billingPortal(returnTo?: string): Promise<string> {
      const body = await call('/api/billing/portal', { method: 'POST', body: JSON.stringify({ returnTo }) })
      return String(body?.url)
    },
    /** Delete the account and everything stored with it on the server. Local vaults are untouched. */
    async deleteAccount(password: string): Promise<void> {
      await call('/api/auth/delete-user', { method: 'POST', body: JSON.stringify({ password }) })
      tokens.set(null)
    },
    /** Single sign-on goes through the browser and back to this page, so it works where the page has a web address */
    ssoWorks(): boolean {
      // Capacitor's Android app is https://localhost: a web address, but not a page the sign-in can come back to
      return typeof location !== 'undefined' && /^https?:$/.test(location.protocol) && location.origin !== 'https://localhost' && typeof crypto !== 'undefined' && !!crypto.subtle
    },
    /**
     * The address that starts single sign-on for this email. The page goes there,
     * and comes back with a one-time code that only this tab's secret can redeem.
     */
    async ssoAddress(email: string): Promise<string> {
      const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)))
      const challenge = b64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))))
      session.set(SSO_VERIFIER, verifier)
      return `${base}/api/sso/start?email=${encodeURIComponent(email.trim())}&challenge=${challenge}&return=${encodeURIComponent(location.origin)}`
    },
    /** The answer single sign-on came back with, once: null when the page didn't come back from it */
    ssoReturned(): SsoReturn | null {
      const r = ssoReturn
      ssoReturn = null
      return r
    },
    /** Trade the code single sign-on came back with for a session */
    async finishSso(code: string): Promise<AccountUser> {
      const verifier = session.get(SSO_VERIFIER)
      session.set(SSO_VERIFIER, null)
      if (!verifier) throw Object.assign(new Error('This sign-in started in another tab. Start it again here.'), { code: 'expired' })
      const body = await call('/api/sso/exchange', { method: 'POST', body: JSON.stringify({ code, verifier }) })
      return pick(body!.user as Record<string, unknown>)
    },
    /** Forget a sign-in's middle step ("Start over") */
    resetSignIn(): void {
      authState = null
    },
    async signOut(): Promise<void> {
      authState = null
      try {
        await call('/api/auth/sign-out', { method: 'POST', body: '{}' })
      } finally {
        tokens.set(null)
      }
    },
  }
}

export type HatchAccountClient = ReturnType<typeof createAccountClient>
