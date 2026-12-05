import type Database from 'better-sqlite3'
import { clock } from './clock.ts'

/**
 * Folder rules: a role in one folder and everything under it, for one person
 * or for everyone (`*`). The deepest rule that applies wins; in the same
 * folder one naming the person beats the one for everyone. With none, their
 * vault role holds. `none` hides a folder. The owner is never limited, and
 * `*` rules are for people below manager: a rule binds a manager only when
 * it names them.
 *
 * Rules hold only in plain vaults: in an encrypted one the server sees keyed
 * hashes, not paths, and anyone with the passphrase can read every file.
 *
 * Folders are matched NFC-normalized and case-folded, so `Plans/` and
 * `plans/` are one folder on a Mac and on the server alike.
 */

export type RuleRole = 'editor' | 'viewer' | 'none'
export type Need = 'read' | 'write'
export type Rule = { folder: string; who: string; role: RuleRole; at: number; by: string | null }

/** What someone may do in a folder, from a rule or their vault role */
export type PathRole = 'owner' | 'manager' | 'editor' | 'viewer' | null

/** Matching key for a path: Unicode-normalized and case-folded */
const pathKey = (p: string) => p.normalize('NFC').toLowerCase()

/** Inside `folder` (the folder itself, or anything under it) */
const under = (key: string, folder: string) => key === folder || key.startsWith(`${folder}/`)

/** Folders whose files steer the vault (plugins, settings, the move log). Only vault-wide roles reach them. */
const CONFIG = ['.hatch', '.obsidian']
const isConfig = (key: string) => CONFIG.some((f) => under(key, f))
/** Config files that name other files (the move log, Obsidian's open tabs), so a limited view never gets them */
const NAMES_FILES = new Set(['.hatch/moves.jsonl', '.obsidian/workspace.json', '.obsidian/workspace-mobile.json'])

export function createRulesStore(db: Database.Database) {
  const q = {
    rules: db.prepare(`select folder, who, role, set_at as at, set_by as by from vault_rule where vault_id = ? order by folder_key, who`),
    set: db.prepare(`insert into vault_rule (vault_id, folder, folder_key, who, role, set_at, set_by) values (?, ?, ?, ?, ?, ?, ?)
      on conflict (vault_id, folder_key, who) do update set folder = excluded.folder, role = excluded.role, set_at = excluded.set_at, set_by = excluded.set_by`),
    drop: db.prepare(`delete from vault_rule where vault_id = ? and folder_key = ? and who = ?`),
    under: db.prepare(`select folder, folder_key as key, who, role from vault_rule where vault_id = ? and (folder_key = ? or folder_key like ? escape '\\')`),
    copy: db.prepare(`insert into vault_rule (vault_id, folder, folder_key, who, role, set_at, set_by) values (?, ?, ?, ?, ?, ?, ?) on conflict do nothing`),
    forget: db.prepare(`delete from vault_rule where vault_id = ? and who = ?`),
    epoch: db.prepare(`select rules_epoch as n from sync_vault where id = ?`),
    bump: db.prepare(`update sync_vault set rules_epoch = rules_epoch + 1 where id = ?`),
  }

  // Rules are read on every file request: keep each vault's list until it changes
  const cache = new Map<string, { folder: string; key: string; who: string; role: RuleRole }[]>()
  const list = (vaultId: string) => {
    let rules = cache.get(vaultId)
    if (!rules) {
      rules = (q.rules.all(vaultId) as Rule[]).map((r) => ({ folder: r.folder, key: pathKey(r.folder), who: r.who, role: r.role }))
      if (cache.size > 2000) cache.clear()
      cache.set(vaultId, rules)
    }
    return rules
  }
  const changed = (vaultId: string) => {
    cache.delete(vaultId)
    q.bump.run(vaultId)
  }

  /** The deepest rule for this person over `key` (theirs beats everyone's in the same folder), or null */
  const ruleFor = (vaultId: string, userId: string, vaultRole: string, key: string): RuleRole | null => {
    let best: { depth: number; mine: boolean; role: RuleRole } | null = null
    for (const r of list(vaultId)) {
      if (!under(key, r.key)) continue
      const mine = r.who === userId
      if (!mine && (r.who !== '*' || vaultRole === 'manager')) continue
      const depth = r.key.length
      if (!best || depth > best.depth || (depth === best.depth && mine && !best.mine)) best = { depth, mine, role: r.role }
    }
    return best?.role ?? null
  }

  return {
    /** Every rule on a vault, by folder */
    rules: (vaultId: string): Rule[] => q.rules.all(vaultId) as Rule[],

    /** Changes whenever a vault's rules do, so a client knows to list the vault again */
    epoch: (vaultId: string) => (q.epoch.get(vaultId) as { n: number } | undefined)?.n ?? 0,

    /** Set a rule, or take it away with `role` null. The caller checks who may. */
    set(vaultId: string, folder: string, who: string, role: RuleRole | null, by: string) {
      if (role) q.set.run(vaultId, folder.normalize('NFC'), pathKey(folder), who, role, clock.now(), by)
      else if (!q.drop.run(vaultId, pathKey(folder), who).changes) return false
      changed(vaultId)
      return true
    },

    /**
     * A folder was renamed or moved: its rules (and those of folders inside it) are copied to
     * the new place, where no rule for the same person is there already. The old ones stay,
     * because the old paths' deleted files and history are still on the server. `keep` says
     * which rules this caller may carry.
     */
    copy(vaultId: string, from: string, to: string, by: string, keep: (r: { folder: string; who: string; role: RuleRole }) => boolean) {
      const fromKey = pathKey(from)
      const like = `${fromKey.replace(/[\\%_]/g, (c) => `\\${c}`)}/%`
      const rows = (q.under.all(vaultId, fromKey, like) as { folder: string; key: string; who: string; role: RuleRole }[])
        // Folders are stored NFC, so the part under `from` starts after its NFC length
        .map((r) => ({ ...r, folder: (to + r.folder.slice(from.normalize('NFC').length)).normalize('NFC') }))
        // Each copy is judged where it lands
        .filter(keep)
      let copied = 0
      db.transaction(() => {
        for (const r of rows) {
          const folder = r.folder
          copied += q.copy.run(vaultId, folder, pathKey(folder), r.who, r.role, clock.now(), by).changes
        }
      })()
      if (copied) changed(vaultId)
      return copied
    },

    /** Someone left the vault: rules naming them go */
    forget(vaultId: string, who: string) {
      if (q.forget.run(vaultId, who).changes) changed(vaultId)
    },

    /** What someone may read changed some other way (a new role): clients list the vault again */
    touch: (vaultId: string) => void q.bump.run(vaultId),

    /** Whether the vault has any rules at all, so file lists for everyone else go unfiltered */
    any: (vaultId: string) => list(vaultId).length > 0,

    /** Whether any rule applies to this person, so their client must understand rules (or they're a guest) */
    affects(vaultId: string, userId: string, vaultRole: string | null) {
      if (vaultRole === 'owner') return false
      return vaultRole === 'guest' || list(vaultId).some((r) => r.who === userId || (r.who === '*' && vaultRole !== 'manager'))
    },

    /** Whether any rule narrows what this person sees (a hidden folder, or they're a guest) */
    limited(vaultId: string, userId: string, vaultRole: string | null) {
      if (vaultRole === 'owner') return false
      if (vaultRole === 'guest') return true
      return list(vaultId).some((r) => r.role === 'none' && (r.who === userId || (r.who === '*' && vaultRole !== 'manager')))
    },

    /**
     * What someone may do with one path: the folder rules applied to their
     * vault role. `vaultRole` is what `access` says (guest included).
     */
    pathRole(vaultId: string, userId: string, vaultRole: string | null, path: string): PathRole {
      if (!vaultRole) return null
      if (vaultRole === 'owner') return 'owner'
      const key = pathKey(path)
      if (isConfig(key)) {
        // Settings and plugins follow the vault role alone, and a limited view never gets the move log
        if (vaultRole === 'guest') return null
        if (NAMES_FILES.has(key) && this.limited(vaultId, userId, vaultRole)) return null
        return vaultRole as PathRole
      }
      const rule = ruleFor(vaultId, userId, vaultRole, key)
      if (rule === 'none') return null
      if (rule) return rule
      return vaultRole === 'guest' ? null : (vaultRole as PathRole)
    },

    /** Whether a path role allows reading or writing */
    allows: (role: PathRole, need: Need) => !!role && (need === 'read' || role !== 'viewer'),
  }
}
