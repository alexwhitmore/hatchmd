import { routes } from '@hatch/api'
import type { Hono } from 'hono'
import { api } from './api.ts'
import type { Audit } from './audit.ts'
import type { Auth } from './auth.ts'
import { clock } from './clock.ts'
import type { AppEnv } from './features.ts'
import { fail } from './failure.ts'
import { sealer } from './sealed.ts'

/** The services the chat takes a key for (packages/app/src/ai/config.ts) */
const NAMES = new Set(['anthropic', 'openai'])

/**
 * AI keys a person chose to keep in their account, so a browser that clears
 * its storage doesn't lose them (Settings, AI, "Keep keys in my Hatch
 * account"). Off unless they turn it on: the app keeps keys on the device by
 * default, and the choice is stored here, so every device sees the same one.
 *
 * Sealed at rest with AES-256-GCM (sealed.ts) under their own purpose key,
 * and bound to the account and the key's name, so a copy of the database, or
 * a row moved to another account, doesn't give them away. Never logged, never
 * in the data export (only which ones are kept), only the account's own
 * sessions get them back, and they go with the account. Turning it off
 * deletes them.
 */
export function mountAiKeys(app: Hono<AppEnv>, auth: Auth, audit: Audit) {
  const db = auth.options.database
  const seal = sealer(String(auth.options.secret), 'ai-keys')
  const q = {
    keep: db.prepare(`select keep from ai_key_choice where user_id = ?`),
    choose: db.prepare(`insert into ai_key_choice (user_id, keep) values (?, ?) on conflict (user_id) do update set keep = excluded.keep`),
    list: db.prepare(`select name, value from ai_key where user_id = ? order by name`),
    put: db.prepare(`insert into ai_key (user_id, name, value, updated_at) values (?, ?, ?, ?) on conflict (user_id, name) do update set value = excluded.value, updated_at = excluded.updated_at`),
    remove: db.prepare(`delete from ai_key where user_id = ? and name = ?`),
    removeAll: db.prepare(`delete from ai_key where user_id = ?`),
  }
  const keeps = (user: string) => (q.keep.get(user) as { keep: number } | undefined)?.keep === 1
  const name = (n: string) => {
    if (!NAMES.has(n)) throw fail.notFound('No such key')
    return n
  }
  const bind = (user: string, n: string) => `${user}\n${n}`
  // A key must never sit in a cache along the way
  for (const path of ['/api/ai-keys', '/api/ai-keys/*'])
    app.use(path, async (c, next) => {
      await next()
      c.res.headers.set('cache-control', 'no-store')
    })

  api(app, routes.aiKeys, (_c, { user }) => {
    if (!keeps(user)) return { on: false, keys: [] }
    const rows = q.list.all(user) as { name: string; value: string }[]
    const keys = rows.flatMap((r) => {
      try {
        return [{ name: r.name, key: seal.open(r.value, bind(user, r.name)) }]
      } catch {
        // Sealed under another server secret, or not this account's: as good as gone, so the app asks for it again
        return []
      }
    })
    return { on: true, keys }
  })

  api(app, routes.keepAiKeys, (_c, { user, body }) => {
    const on = body.on === true
    db.transaction(() => {
      q.choose.run(user, on ? 1 : 0)
      if (!on) q.removeAll.run(user)
    })()
    audit.record(user, { account: true }, on ? 'account.aikeys.on' : 'account.aikeys.off')
    return { ok: true as const }
  })

  api(app, routes.setAiKey, (_c, { user, params, body }) => {
    const n = name(params.name)
    const key = (body.key ?? '').trim()
    if (!key || key.startsWith('sealed:')) throw fail.input('Paste a key')
    // Another device may have turned it off since this one looked
    if (!keeps(user)) throw fail.conflict('Keeping keys in your account is off.', 'ai-keys-off')
    q.put.run(user, n, seal.seal(key, bind(user, n)), clock.now())
    audit.record(user, { account: true }, 'account.aikeys.set', n)
    return { ok: true as const }
  })

  api(app, routes.removeAiKey, (_c, { user, params }) => {
    const n = name(params.name)
    if (q.remove.run(user, n).changes) audit.record(user, { account: true }, 'account.aikeys.remove', n)
    return { ok: true as const }
  })
}

/** Which AI keys an account keeps, for its data export. Never the keys themselves */
export function aiKeyNames(auth: Auth, user: string): string[] {
  return (auth.options.database.prepare(`select name from ai_key where user_id = ? order by name`).all(user) as { name: string }[]).map((r) => r.name)
}
