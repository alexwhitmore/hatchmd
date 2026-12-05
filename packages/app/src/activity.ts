import type { VaultEvent } from '@hatch/sync'

/** One line per event, said the way a person would: "Sam invited ana@example.com" */
export function activityText(e: VaultEvent, me?: string): string {
  const who = !e.actor ? 'Hatch' : e.actor.id === me ? 'You' : e.actor.name || e.actor.email
  const d = e.detail
  switch (e.action) {
    case 'vault.create':
      return `${who} created the vault`
    case 'vault.rename':
      return `${who} renamed the vault to “${d}”`
    case 'vault.invite':
      return `${who} invited ${d}`
    case 'vault.role':
      return `${who} changed what ${d ? d.replace(/ from (\w+) to (\w+)$/, ' can do, from $1 to $2') : 'someone can do'}`
    case 'rule.set':
      return `${who} changed folder access: ${d}`
    case 'vault.invite.cancel':
      return `${who} canceled an invite`
    case 'vault.join':
      return `${who} joined`
    case 'vault.remove':
      return `${who} removed ${d}`
    case 'vault.leave':
      return `${who} left`
    case 'site.create':
      return `${who} created the site ${d}`
    case 'site.rename':
      return `${who} renamed a site to “${d}”`
    case 'site.visibility':
      return `${who} made a site ${d === 'public' ? 'public' : d === 'link' ? 'visible by link only' : 'invite only'}`
    case 'site.publish':
      return `${who} published a site (${d})`
    case 'site.delete':
      return `${who} deleted the site ${d}`
    case 'site.domain.add':
      return `${who} set a site’s domain to ${d}`
    case 'site.domain.remove':
      return `${who} removed the domain ${d}`
    case 'site.vault':
      return `${who} ${d === 'linked' ? 'linked a careers site to this vault' : 'unlinked a careers site'}`
    case 'site.issue':
      return `${who} sent an email update: ${d}`
    case 'site.takedown':
      return `A site was taken down after a report${d ? `: ${d}` : ''}`
    case 'site.restore':
      return 'A site was put back up'
    case 'site.webhook':
      return d ? `${who} sent a site’s form responses to ${d}` : `${who} removed a site’s webhook`
    case 'workspace.create':
      return `${who} created the workspace`
    case 'workspace.delete':
      return `${who} deleted the workspace “${d}”`
    case 'workspace.invite.cancel':
      return `${who} called off ${d}`
    case 'workspace.invite.reject':
      return `${d} turned down the invite`
    case 'workspace.invite':
      return `${who} invited ${d}`
    case 'workspace.member.add':
      return `Added ${d}`
    case 'workspace.member.remove':
      return `${d} left or was removed`
    case 'workspace.member.role':
      return `Changed ${d}`
    case 'workspace.settings':
      return `${who} changed the rules (${d})`
    case 'workspace.domain.add':
      return `${who} added the domain ${d}`
    case 'workspace.domain.verify':
      return `${who} verified the domain ${d}`
    case 'workspace.domain.remove':
      return `${who} removed the domain ${d}`
    case 'workspace.vault.add':
      return `${who} added the vault “${d}”`
    case 'workspace.sso.set':
      return `${who} set up single sign-on (${d})`
    case 'workspace.sso.remove':
      return `${who} turned off single sign-on`
    case 'workspace.scim.set':
      return `${who} turned on user provisioning`
    case 'workspace.scim.rotate':
      return `${who} made a new user provisioning token`
    case 'workspace.scim.remove':
      return `${who} turned off user provisioning`
    case 'workspace.signin':
      return `${who} signed in with ${d}`
    case 'workspace.signin.fail':
      return `Someone tried to sign in as ${e.actor?.email ?? 'a member'} with a wrong password${d.includes(' from ') ? ` from ${d.split(' from ')[1]}` : ''}`
    case 'workspace.stream.set':
      return `${who} started sending activity to ${d}`
    case 'workspace.activity.export':
      return `${who} downloaded the activity (${d})`
    case 'workspace.stream.remove':
      return `${who} stopped sending activity elsewhere`
    case 'workspace.vault.remove':
      return `${who} took the vault “${d}” out`
    default:
      return `${who}: ${e.action}`
  }
}

/** "Today, 9:41", "Yesterday, 18:02" or "Nov 3, 2026" */
export function activityWhen(at: number, now = Date.now()): string {
  const d = new Date(at)
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const days = Math.floor((new Date(now).setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000)
  if (days === 0) return `Today, ${time}`
  if (days === 1) return `Yesterday, ${time}`
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}
