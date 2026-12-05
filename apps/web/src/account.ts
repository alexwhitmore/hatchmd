import { createAccountClient } from '@hatch/account'
import { tracesOn } from '@hatch/platform'

/**
 * Accounts are optional. Set VITE_HATCH_SERVER to a Hatch server URL to turn
 * on sign-in and sync. Set VITE_HATCH_REQUIRE_ACCOUNT=true to require it. A path such
 * as "/" means the server is on the same address as the page (see HATCH_DEV_SERVER in
 * vite.config.ts).
 */
export function accountFromEnv() {
  const url = import.meta.env.VITE_HATCH_SERVER as string | undefined
  if (!url) return undefined
  return createAccountClient({ baseUrl: new URL(url, location.origin).href, required: import.meta.env.VITE_HATCH_REQUIRE_ACCOUNT === 'true', trace: tracesOn })
}
