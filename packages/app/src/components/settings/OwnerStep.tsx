import { ApiFailure } from '@hatch/api'
import { type ReactNode, useState } from 'react'
import type { WorkspacesClient } from '../../workspaces.ts'
import { PasswordStep } from './Security.tsx'

type Run = (fn: () => Promise<unknown>) => Promise<boolean>

/**
 * Changes to how a workspace's people sign in (single sign-on, user provisioning) need an owner who entered their
 * password or signed in with single sign-on in the last 10 minutes. A change is tried first without asking, since a
 * fresh single sign-on counts and owners who joined through it may have no password. When the server wants the
 * password, it's asked for and the change runs again.
 */
export function useOwnerStep(client: WorkspacesClient, run: Run): { attempt: (fn: () => Promise<void>) => void; step: ReactNode } {
  const [waiting, setWaiting] = useState<(() => Promise<void>) | null>(null)
  const attempt = (fn: () => Promise<void>) =>
    void run(async () => {
      try {
        await fn()
      } catch (e) {
        if (!(e instanceof ApiFailure) || e.code !== 'confirm-password') throw e
        setWaiting(() => fn)
      }
    })
  const step = waiting && (
    <PasswordStep
      title="Enter your password"
      body="Changes to how your workspace signs in need your password, or a single sign-on in the last 10 minutes."
      action="Continue"
      onClose={() => setWaiting(null)}
      run={async (pw) => {
        await client.confirmPassword({ body: { password: pw } })
        await waiting()
        setWaiting(null)
        return 'stay'
      }}
    />
  )
  return { attempt, step }
}
