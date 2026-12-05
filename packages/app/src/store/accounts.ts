import { createApi } from '@hatch/api'
import { PERF_TRACES } from '@hatch/platform'
import type { Store } from '../store.ts'
import type { AccountUser } from './state.ts'

/** Why single sign-on came back without signing in, as the server names it (sso.ts) */
const SSO_ERRORS: Record<string, string> = {
  none: 'Your workspace doesn’t use single sign-on. Sign in with your password.',
  'outside-domain': 'Your identity provider signed in an email outside your workspace’s domain.',
  expired: 'That sign-in ran out of time. Start it again.',
  'too-many': 'Too many tries. Wait a little and try again.',
  'bad-request': 'Single sign-on couldn’t start. Check the email and try again.',
  failed: 'Single sign-on didn’t finish. Try again, or ask your workspace admin.',
}

/**
 * Signing in and out, and the account's plan.
 * Part of the store: call these through `store` (store.ts), which hands them here.
 */
export class AccountActions {
  constructor(private readonly store: Store) {}

  /** Ask the server for the account's plan again. Offline or signed out, keep what's shown. */
  async refreshPlan() {
    const was = this.store.state.account.user
    const user = was ? await this.store.accountClient?.current().catch(() => null) : null
    if (!was || !user || user.id !== this.store.state.account.user?.id) return
    if (JSON.stringify(user.billing) !== JSON.stringify(this.store.state.account.user.billing))
      this.store.set({ account: { ...this.store.state.account, user: { ...this.store.state.account.user, billing: user.billing } } })
  }

  async checkAccount() {
    if (!this.store.accountClient) return
    // Back from single sign-on: finish it before asking who's signed in
    const sso = this.store.accountClient.ssoReturned?.()
    if (sso) await this.finishSso(sso)
    try {
      const user = await this.store.accountClient.current()
      this.store.set({ account: { ...this.store.state.account, user, checked: true } })
    } catch {
      this.store.set({ account: { ...this.store.state.account, checked: true } })
    }
  }

  /** Answers 'two-step' when the account asks for a code next: finish with finishTwoStep */
  async signIn(email: string, password: string): Promise<'two-step' | void> {
    const user = await this.store.accountClient!.signInEmail(email, password)
    if (user === 'two-step') return user
    this.signedIn(user)
  }
  async finishTwoStep(code: string, kind: 'app' | 'backup' = 'app') {
    this.signedIn(await this.store.accountClient!.verifyTwoStep!(code, kind))
  }
  async signInPasskey() {
    this.signedIn(await this.store.accountClient!.signInPasskey!())
  }
  private async finishSso(r: { code: string } | { error: string }) {
    try {
      if ('error' in r) throw Object.assign(new Error(SSO_ERRORS[r.error] ?? SSO_ERRORS.failed), { code: r.error })
      this.signedIn(await this.store.accountClient!.finishSso!(r.code))
    } catch (e) {
      this.store.notify(e instanceof Error && e.message ? e.message : SSO_ERRORS.failed!, 'error')
    }
  }
  private signedIn(user: AccountUser) {
    this.store.set({ account: { ...this.store.state.account, user } })
    this.store.syncing.setupCloud()
    // Signing in answers who, not which plan
    void this.refreshPlan()
  }
  async signUp(name: string, email: string, password: string) {
    const user = await this.store.accountClient!.signUpEmail(name, email, password)
    this.store.set({ account: { ...this.store.state.account, user } })
    this.store.syncing.setupCloud()
    void this.refreshPlan()
  }
  async signOut() {
    await this.store.flushActive()
    await this.store.accountClient?.signOut()
    // The next person to sign in here makes their own choice
    this.store.platform.settings.set(PERF_TRACES, false)
    this.store.set({ account: { ...this.store.state.account, user: null } })
    this.store.syncing.setupCloud()
    // AI keys this account kept leave this device with it
    void this.store.ai.config.load()
  }
  /**
   * Save everything the server keeps for this account as one JSON file: sites,
   * subscribers, waiting responses, vaults and who they're shared with, and activity.
   */
  async exportAccountData() {
    const ac = this.store.accountClient!
    const res = await createApi(ac.request!.bind(ac)).exportAccount()
    const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'hatch-data.json'
    const { saveFile } = await import('../saveFile.ts')
    if (await saveFile(this.store, name, new Uint8Array(await res.arrayBuffer()), 'application/json')) this.store.notify(`Saved ${name}`)
  }
  /** Delete the account on the server. Notes on this device stay where they are. */
  async deleteAccount(password: string) {
    await this.store.flushActive()
    await this.store.accountClient!.deleteAccount!(password)
    this.store.set({ account: { ...this.store.state.account, user: null } })
    this.store.syncing.setupCloud()
    this.store.notify('Your account is deleted. Your notes on this device are still here.')
  }
  /**
   * Go to the payment page for a plan, or to manage billing when `plan` is
   * left out. Desktop and phone apps open it in the browser. The web app goes
   * there in the same tab and comes back to the same address.
   */
  async openBilling(plan?: string) {
    const ac = this.store.accountClient
    if (!ac?.checkout || !ac.billingPortal || this.store.platform.kind === 'mobile') return
    // The web app goes in this tab (a new one after the wait would be blocked as a popup)
    const external = this.store.platform.kind === 'web' ? undefined : this.store.platform.openExternal?.bind(this.store.platform)
    const returnTo = external ? undefined : location.href
    const url = plan ? await ac.checkout(plan, returnTo) : await ac.billingPortal(returnTo)
    if (external) return external(url)
    await this.store.flushActive()
    location.assign(url)
  }
  skipAccount() {
    this.store.platform.settings.set('account:skipped', true)
    this.store.set({ account: { ...this.store.state.account, skipped: true } })
  }
}
