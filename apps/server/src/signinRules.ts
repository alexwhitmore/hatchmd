import type Database from 'better-sqlite3'
import type { Context } from 'hono'
import type { Auth } from './auth.ts'
import { clock } from './clock.ts'
import { confirmedRecently } from './devices.ts'
import { fail } from './failure.ts'
import type { Mailer } from './mail.ts'
import type { WorkspacesStore } from './workspaces.ts'

/**
 * Who may change how a workspace's people sign in (single sign-on, user provisioning): its owners, after entering
 * their password, or signing in with single sign-on, in the last 10 minutes. Owners who joined through single
 * sign-on may have no password. Every change emails every owner.
 */
export function ownerGate(auth: Auth, db: Database.Database, store: WorkspacesStore, mailer?: Mailer) {
  const q = {
    ssoSession: db.prepare(`select created_at as createdAt from sso_session where session_id = ? and workspace_id = ?`),
    owners: db.prepare(`select u.email from member m join user u on u.id = m.userId where m.organizationId = ? and m.role = 'owner'`),
  }
  const signedIn = async (c: Context) => {
    const s = await auth.api.getSession({ headers: c.req.raw.headers })
    if (!s) throw fail.signedOut()
    return s
  }
  const roleIn = (workspaceId: string, userId: string) => {
    const r = store.role(workspaceId, userId)
    if (!r) throw fail.notFound('No such workspace')
    return r
  }
  return {
    signedIn,
    roleIn,
    /** Owners and admins may look */
    async manager(c: Context, workspaceId: string) {
      const s = await signedIn(c)
      const role = roleIn(workspaceId, s.user.id)
      if (role !== 'owner' && role !== 'admin') throw fail.forbidden('Only the workspace’s owners and admins can see this')
      return s
    },
    async owner(c: Context, workspaceId: string) {
      const s = await signedIn(c)
      if (roleIn(workspaceId, s.user.id) !== 'owner') throw fail.forbidden('Only the workspace’s owners can change how its people sign in')
      const sso = q.ssoSession.get(s.session.id, workspaceId) as { createdAt: number } | undefined
      if (!confirmedRecently(auth, s.session.id) && !(sso && sso.createdAt > clock.now() - clock.minutes(10))) throw fail.forbidden('Enter your password first.', 'confirm-password')
      return s
    },
    tellOwners(workspaceId: string, by: string, what: string, o: { subject?: string; note?: string } = {}) {
      if (!mailer?.configured) return
      const name = store.name(workspaceId) ?? 'Your workspace'
      const note = o.note ?? 'Whoever runs your identity provider or directory can sign in as, or add, anyone in its email domain.'
      for (const { email } of q.owners.all(workspaceId) as { email: string }[])
        void mailer
          .send({
            to: email,
            subject: o.subject ?? `Sign-in settings changed for ${name}`,
            text: `${by} ${what} for the ${name} workspace on Hatch.\n\n${note} If you didn’t expect this, open Settings, Workspace and check it.`,
          })
          .catch((e: unknown) => console.error('sign-in settings mail failed:', (e as Error).message))
    },
  }
}

/**
 * An account nobody confirmed may be someone else's squat on an address in a workspace's domain. When the company's
 * identity provider or directory claims the address, every other way into the account ends: password, passkeys,
 * two-step and sessions. Without a mailer no address is ever confirmed, so this is every account there: they set a
 * new password from Settings if they want one.
 */
export function takeBackAddress(db: Database.Database, userId: string) {
  db.prepare(`delete from account where userId = ? and providerId = 'credential'`).run(userId)
  takeBackFromSquat(db, userId)
}

/**
 * The same takeback when the address's real owner sets a new password from the emailed link: the link reached them,
 * so the address is confirmed, and the passkeys, two-step and sessions an earlier sign-up added go.
 */
export function takeBackFromSquat(db: Database.Database, userId: string) {
  for (const sql of [`delete from passkey where userId = ?`, `delete from twoFactor where userId = ?`, `update user set twoFactorEnabled = 0 where id = ?`, `delete from session where userId = ?`])
    db.prepare(sql).run(userId)
}
