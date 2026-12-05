import { type FolderRule, httpSyncAccount, httpSyncApi, type FileVersion, type RuleRole, type ShareRole, type SyncApi, type VaultPerson, type VaultRole } from './http.ts'

type Request = (path: string, init?: RequestInit) => Promise<Response>

/** Something someone may do with a file: read it, change it, or manage who may */
export type Need = 'read' | 'write' | 'manage'

const ALLOWS: Record<VaultRole, readonly Need[]> = {
  owner: ['read', 'write', 'manage'],
  manager: ['read', 'write', 'manage'],
  editor: ['read', 'write'],
  viewer: ['read'],
  // A guest's vault-wide role reaches nothing: folder rules open what they see
  guest: [],
}

const pathKey = (p: string) => p.normalize('NFC').toLowerCase()
const under = (key: string, folder: string) => key === folder || key.startsWith(`${folder}/`)
const isConfig = (key: string) => under(key, '.hatch') || under(key, '.obsidian')

/**
 * Someone's role for a path: the deepest rule that applies (theirs beats
 * everyone's in the same folder; everyone's skips managers), then their vault role. The same as the server's (rules.ts),
 * which is what holds; this is for showing the right controls.
 */
export function roleForPath(you: { id: string; role: VaultRole } | null, rules: readonly FolderRule[], path: string): VaultRole | null {
  if (!you) return null
  if (you.role === 'owner') return 'owner'
  const key = pathKey(path)
  if (isConfig(key)) return you.role === 'guest' ? null : you.role
  let best: { depth: number; mine: boolean; role: FolderRule['role'] } | null = null
  for (const r of rules) {
    const folder = pathKey(r.folder)
    if (!under(key, folder)) continue
    const mine = r.who === you.id
    // Rules for everyone are for people below manager
    if (!mine && (r.who !== '*' || you.role === 'manager')) continue
    if (!best || folder.length > best.depth || (folder.length === best.depth && mine && !best.mine)) best = { depth: folder.length, mine, role: r.role }
  }
  const rule = best?.role
  if (rule === 'none') return null
  if (rule) return rule
  return you.role === 'guest' ? null : you.role
}

/** Whether a role allows something. Null (no access) allows nothing. */
export const roleAllows = (role: VaultRole | null, need: Need) => !!role && ALLOWS[role].includes(need)

/** What's known about a vault's people, for `subscribe`. Members and you stay from the last good load when a load fails. */
export interface TeamSnapshot {
  members: VaultPerson[]
  /** You, with your role. Null when the server doesn't say. */
  me: VaultPerson | null
  loading: boolean
  error: string | null
}

export interface VaultTeam {
  /** Read who's in the vault and your role again. Call once before `roleFor` and `can`. Calls made while one runs share it. */
  refresh(): Promise<void>
  /** What's known now, or null before the first load starts. The same object until something changes. */
  snapshot(): TeamSnapshot | null
  /** Told whenever the snapshot changes (a load starts or ends, a role changes, you leave). Returns a function that stops it. */
  subscribe(fn: () => void): () => void
  /** The signed-in account, with its role in this vault */
  me(): Promise<VaultPerson>
  /** The owner first, then everyone the vault is shared with */
  members(): Promise<VaultPerson[]>
  /**
   * Your role for a path, folder rules applied, or null before `refresh` or without access. For showing the
   * right controls: the server decides. A folder hidden from you isn't named to you, so this can say you may
   * read one you can't.
   */
  roleFor(path: string): VaultRole | null
  can(path: string, need: Need): boolean
  /** Folder rules: every one for owners and managers; for anyone else the ones that open or narrow folders for them */
  rules(): Promise<FolderRule[]>
  /** Give someone (their id) or everyone (`*`) a role in a folder and everything in it, or take the rule away with null (owners and managers, plain vaults) */
  setRule(rule: { folder: string; who: string; role: RuleRole | null }): Promise<void>
  /** Change someone's role (owners and managers) */
  setRole(userId: string, role: ShareRole): Promise<void>
  /** Invite someone by email with a role (owners and managers) */
  invite(email: string, role?: ShareRole): Promise<void>
  /** Take someone out, or leave when it's you */
  remove(userId: string): Promise<void>
  /** A file's kept versions, newest first, each with who saved it */
  history(path: string): Promise<FileVersion[]>
  /** One version's bytes, or null when it's gone. Takes an entry from `history`. */
  version(path: string, version: Pick<FileVersion, 'id' | 'hash'>): Promise<Uint8Array | null>
}

type People = { members: VaultPerson[]; you: { id: string; role: VaultRole } | null; rules: FolderRule[] }

const teams = new WeakMap<object, Map<string, VaultTeam>>()

/**
 * Who is in a synced vault and what they may do, for any app built on Hatch.
 * `request` is fetch with the account's session (`createAccountClient(...).request`).
 * For an end-to-end encrypted vault pass the sync client's `api`
 * (`client.syncApi()`), so history opens. The same request (or api) and vault
 * give back the same object, so it's safe to call during render.
 *
 *   const team = vaultTeam({ request, vault })
 *   await team.refresh()
 *   if (team.can('Projects/Plan.md', 'write')) ...
 */
export function vaultTeam(o: { request: Request; vault: string; api?: SyncApi }): VaultTeam {
  const owner: object = o.api ?? o.request
  let byVault = teams.get(owner)
  if (!byVault) teams.set(owner, (byVault = new Map<string, VaultTeam>()))
  let team = byVault.get(o.vault)
  if (!team) byVault.set(o.vault, (team = makeTeam(o)))
  return team
}

function makeTeam({ request, vault, api = httpSyncApi(request, vault) }: { request: Request; vault: string; api?: SyncApi }): VaultTeam {
  const account = httpSyncAccount(request)
  let people: People | null = null
  let snap: TeamSnapshot | null = null
  const listeners = new Set<() => void>()
  const set = (next: TeamSnapshot | null) => {
    snap = next
    for (const fn of listeners) {
      try {
        fn()
      } catch (e) {
        console.error(e)
      }
    }
  }
  const meOf = (p: People): VaultPerson | null => {
    const you = p.you
    if (!you) return null
    const row = p.members.find((m) => m.id === you.id)
    return { id: you.id, name: row?.name ?? '', email: row?.email ?? '', addedAt: row?.addedAt ?? 0, role: you.role }
  }
  let inFlight: Promise<People> | null = null
  const load = () =>
    (inFlight ??= (async () => {
      set({ members: snap?.members ?? [], me: snap?.me ?? null, error: snap?.error ?? null, loading: true })
      try {
        // A server from before folder rules has none
        const [p, r] = await Promise.all([account.people(vault), account.rules(vault).catch(() => null)])
        const next = { members: p.members, you: p.you ?? null, rules: r?.rules ?? [] }
        people = next
        set({ members: next.members, me: meOf(next), loading: false, error: null })
        return next
      } catch (e) {
        set({ members: snap?.members ?? [], me: snap?.me ?? null, loading: false, error: (e as Error).message })
        throw e
      } finally {
        inFlight = null
      }
    })())
  const known = async () => people ?? (await load())
  return {
    async refresh() {
      await load()
    },
    snapshot: () => snap,
    subscribe(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    async me() {
      const me = meOf(await known())
      if (!me) throw new Error('This server doesn’t say who you are. Update it to use vaultTeam.')
      return me
    },
    members: async () => (await known()).members,
    roleFor: (path) => roleForPath(people?.you ?? null, people?.rules ?? [], path),
    rules: async () => (await known()).rules,
    async setRule(rule) {
      await account.setRule(vault, rule)
      await load()
    },
    can(path, need) {
      return roleAllows(this.roleFor(path), need)
    },
    async setRole(userId, role) {
      await account.setRole(vault, userId, role)
      await load()
    },
    async invite(email, role) {
      await account.invite(vault, email, role)
    },
    async remove(userId) {
      await account.removePerson(vault, userId)
      // Leaving, or a list that won't load: nothing is known any more, so nothing is allowed
      if (userId === people?.you?.id) {
        people = null
        set(null)
      } else
        await load().catch(() => {
          people = null
          set({ members: [], me: null, loading: false, error: 'Couldn’t read who’s in this vault' })
        })
    },
    async history(path) {
      if (!api.versions) throw new Error('This server doesn’t keep history')
      return api.versions(path)
    },
    async version(path, v) {
      if (!api.version) throw new Error('This server doesn’t keep history')
      return api.version(path, v)
    },
  }
}
