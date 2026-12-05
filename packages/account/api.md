# @hatchmd/account public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/account

```ts
interface AccountBilling
  plan: string
  status: string
  renews: number | null
  ends: number | null
  manage: boolean
  plans: PlanInfo[]
interface AccountClientOptions
  baseUrl: string
  required?: boolean | undefined
  tokens?: TokenStore | undefined
  fetch?: { (input: RequestInfo | URL, init?: RequestInit): Promise<Response>; (input: string | URL | Request, init?: RequestInit): Promise<Response>; } | undefined
  trace?: (() => boolean) | undefined
interface AccountPasskey
  id: string
  name: string
  createdAt: number
interface AccountSession
  id: string
  agent: string
  createdAt: number
  lastSeen: number
  current: boolean
interface AccountUser
  id: string
  email: string
  name: string
  image?: string | null | undefined
  twoStep?: boolean | undefined
  billing?: AccountBilling | null | undefined
function createAccountClient: (opts: AccountClientOptions) => { required: boolean; baseUrl: string; tracesRequests: () => boolean; request(path: string, init?: RequestInit): Promise<Response>; current(): Promise<AccountUser | null>; signUpEmail(name: string, email: string, password: string): Promise<AccountUser>; signInEmail(email: string, password: string): Promise<AccountUser | typeof TWO_STEP>; requestPasswordReset(email: string): Promise<void>; changePassword(currentPassword: string, newPassword: string): Promise<void>; verifyTwoStep(code: string, kind?: "app" | "backup"): Promise<AccountUser>; startTwoStep(password: string): Promise<{ uri: string; secret: string; backupCodes: string[]; }>; confirmTwoStep(code: string): Promise<void>; stopTwoStep(password: string): Promise<void>; newBackupCodes(password: string): Promise<string[]>; sessions(): Promise<AccountSession[]>; signOutSession(id: string): Promise<void>; signOutOthers(): Promise<void>; passkeysWork(): boolean; passkeys(): Promise<AccountPasskey[]>; addPasskey(name: string, password: string): Promise<void>; removePasskey(id: string): Promise<void>; signInPasskey(): Promise<AccountUser>; checkout(plan: string, returnTo?: string): Promise<string>; billingPortal(returnTo?: string): Promise<string>; deleteAccount(password: string): Promise<void>; ssoWorks(): boolean; ssoAddress(email: string): Promise<string>; ssoReturned(): SsoReturn | null; finishSso(code: string): Promise<AccountUser>; resetSignIn(): void; signOut(): Promise<void>; }
type HatchAccountClient = { required: boolean; baseUrl: string; tracesRequests: () => boolean; request(path: string, init?: RequestInit): Promise<Response>; current(): Promise<AccountUser | null>; signUpEmail(name: string, email: string, password: string): Promise<AccountUser>; signInEmail(email: string, password: string): Promise<AccountUser | typeof TWO_STEP>; requestPasswordReset(email: string): Promise<void>; changePassword(currentPassword: string, newPassword: string): Promise<void>; verifyTwoStep(code: string, kind?: "app" | "backup"): Promise<AccountUser>; startTwoStep(password: string): Promise<{ uri: string; secret: string; backupCodes: string[]; }>; confirmTwoStep(code: string): Promise<void>; stopTwoStep(password: string): Promise<void>; newBackupCodes(password: string): Promise<string[]>; sessions(): Promise<AccountSession[]>; signOutSession(id: string): Promise<void>; signOutOthers(): Promise<void>; passkeysWork(): boolean; passkeys(): Promise<AccountPasskey[]>; addPasskey(name: string, password: string): Promise<void>; removePasskey(id: string): Promise<void>; signInPasskey(): Promise<AccountUser>; checkout(plan: string, returnTo?: string): Promise<string>; billingPortal(returnTo?: string): Promise<string>; deleteAccount(password: string): Promise<void>; ssoWorks(): boolean; ssoAddress(email: string): Promise<string>; ssoReturned(): SsoReturn | null; finishSso(code: string): Promise<AccountUser>; resetSignIn(): void; signOut(): Promise<void>; }
function localTokenStore: (key?: string) => TokenStore
interface PlanInfo
  id: string
  title: string
  price: number
  blurb: string
  features: string[]
type SsoReturn = (itself)
interface TokenStore
  get: () => string | null
  set: (token: string | null) => void
const TWO_STEP: "two-step"
```
