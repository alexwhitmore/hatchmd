/**
 * Invite links. Sharing a vault gives the inviter a link to send on (the server keeps only a hash of
 * its code). In the web app it opens Account and sync with the code in the #fragment, so it never
 * reaches a server's or proxy's logs. The desktop and mobile apps have no web address to give, so
 * there the code itself is sent, for the Join with an invite link field.
 */

const KEY = 'hatch:invite'

/** What to send someone so they can accept an invite */
export const inviteLink = (code: string, web: boolean) => (web ? `${location.origin}/settings/account#invite=${encodeURIComponent(code)}` : code)

const decode = (s: string) => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** The invite id and secret in a pasted link or code, or null */
export function readInviteLink(text: string): { id: string; code: string } | null {
  const m = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.([A-Za-z0-9_-]{16,100})/i.exec(decode(text))
  return m ? { id: m[1]!.toLowerCase(), code: m[2]! } : null
}

/**
 * At start: an invite link's code moves from the address to this tab's storage, so it isn't kept in
 * history or the last frame, and still waits there while the person signs in or signs up
 */
export function keepInviteFromAddress() {
  if (typeof location === 'undefined') return
  const m = /(?:^#|&)invite=([^&]+)/.exec(location.hash)
  if (!m) return
  try {
    sessionStorage.setItem(KEY, decode(m[1]!))
  } catch {}
  history.replaceState(history.state, '', location.pathname + location.search)
}

/** The invite link opened in this tab, if any, for the Join field */
export function pendingInvite(): string {
  try {
    return sessionStorage.getItem(KEY) ?? ''
  } catch {
    return ''
  }
}

/** The opened link was used (or replaced): forget it */
export function clearPendingInvite() {
  try {
    sessionStorage.removeItem(KEY)
  } catch {}
}
