import { createApi } from '@hatch/api'

/**
 * Workspaces from the app's side. Members, roles and invites are Better Auth's
 * organization endpoints (/api/auth/organization/*); rules, domains, vaults and
 * activity are Hatch's own typed routes (see the server's workspaces.ts).
 */
export type WorkspaceRole = 'owner' | 'admin' | 'member' | 'viewer'
export const ROLES: { value: WorkspaceRole; label: string; help: string }[] = [
  { value: 'owner', label: 'Owner', help: 'Everything, including deleting the workspace' },
  { value: 'admin', label: 'Admin', help: 'Manages people, rules and vaults' },
  { value: 'member', label: 'Member', help: 'Reads and edits the workspace’s vaults' },
  { value: 'viewer', label: 'Viewer', help: 'Reads its vaults and changes nothing' },
]
export const roleLabel = (r: string) => ROLES.find((x) => x.value === r)?.label ?? r

export interface WorkspaceSummary {
  id: string
  name: string
}
export interface WorkspaceMember {
  id: string
  userId: string
  role: WorkspaceRole
  email: string
  name: string
}
export interface WorkspaceInvite {
  id: string
  email: string
  role: WorkspaceRole
}
export interface InviteToMe {
  id: string
  workspace: string
  role: WorkspaceRole
}

type Request = (path: string, init?: RequestInit) => Promise<Response>

export function workspacesClient(request: Request) {
  const auth = async (path: string, body?: unknown): Promise<unknown> => {
    const res = await request(`/api/auth/organization/${path}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const json = (await res.json().catch(() => null)) as { message?: unknown } | null
    if (!res.ok) throw new Error(typeof json?.message === 'string' ? json.message : `${res.status} from the server`)
    return json
  }
  const api = createApi(request)
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  return {
    ...api,
    async list(): Promise<WorkspaceSummary[]> {
      return ((await auth('list')) as Record<string, unknown>[]).map((w) => ({ id: str(w.id), name: str(w.name) }))
    },
    async create(name: string): Promise<WorkspaceSummary> {
      // Slugs must be unique; people never see this one
      const slug = `${
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 40) || 'workspace'
      }-${crypto.randomUUID().slice(0, 8)}`
      const w = (await auth('create', { name, slug })) as Record<string, unknown>
      return { id: str(w.id), name: str(w.name) }
    },
    async people(workspaceId: string): Promise<{ members: WorkspaceMember[]; invites: WorkspaceInvite[] }> {
      const full = (await auth(`get-full-organization?organizationId=${encodeURIComponent(workspaceId)}`)) as { members?: Record<string, unknown>[]; invitations?: Record<string, unknown>[] }
      return {
        members: (full.members ?? []).map((m) => {
          const u = (m.user ?? {}) as Record<string, unknown>
          return { id: str(m.id), userId: str(m.userId), role: str(m.role) as WorkspaceRole, email: str(u.email), name: str(u.name) }
        }),
        invites: (full.invitations ?? []).filter((i) => i.status === 'pending').map((i) => ({ id: str(i.id), email: str(i.email), role: str(i.role) as WorkspaceRole })),
      }
    },
    invite: (workspaceId: string, email: string, role: WorkspaceRole) => auth('invite-member', { organizationId: workspaceId, email, role }),
    cancelInvite: (invitationId: string) => auth('cancel-invitation', { invitationId }),
    setRole: (workspaceId: string, memberId: string, role: WorkspaceRole) => auth('update-member-role', { organizationId: workspaceId, memberId, role }),
    remove: (workspaceId: string, memberIdOrEmail: string) => auth('remove-member', { organizationId: workspaceId, memberIdOrEmail }),
    leave: (workspaceId: string) => auth('leave', { organizationId: workspaceId }),
    /** Invites waiting for this account (Hatch's own route: Better Auth's needs a confirmed address even where none can be confirmed) */
    invitesToMe: (): Promise<{ invites: InviteToMe[]; confirmed: boolean }> => api.workspaceInvites(),
    accept: (invitationId: string) => auth('accept-invitation', { invitationId }),
    decline: (invitationId: string) => auth('reject-invitation', { invitationId }),
  }
}

export type WorkspacesClient = ReturnType<typeof workspacesClient>
