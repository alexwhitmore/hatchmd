/**
 * A vault in a Cloudflare R2 bucket, from a Worker's binding:
 *
 *   const fs = r2FileSystem(env.VAULT, { prefix: 'acme' })
 *
 * Typed by shape, so this package needs no Cloudflare types.
 */
import type { FileSystem } from '@hatch/vault'
import { objectStoreFileSystem, type StoredObject } from './objectStore.ts'

/** The parts of R2Bucket this uses */
export interface R2Like {
  list(options: { prefix?: string; cursor?: string; limit?: number }): Promise<{ objects: { key: string; size: number; uploaded: Date }[]; truncated: boolean; cursor?: string }>
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>
  head(key: string): Promise<unknown>
  put(key: string, value: Uint8Array): Promise<unknown>
  delete(keys: string | string[]): Promise<void>
}

export function r2FileSystem(bucket: R2Like, options: { prefix?: string } = {}): FileSystem {
  return objectStoreFileSystem(
    {
      async list(prefix) {
        const out: StoredObject[] = []
        let cursor: string | undefined
        do {
          const page = await bucket.list({ prefix, cursor, limit: 1000 })
          for (const o of page.objects) out.push({ key: o.key, size: o.size, mtime: o.uploaded.getTime() })
          cursor = page.truncated ? page.cursor : undefined
        } while (cursor)
        return out
      },
      async get(key) {
        const o = await bucket.get(key)
        return o ? new Uint8Array(await o.arrayBuffer()) : null
      },
      has: async (key) => (await bucket.head(key)) !== null,
      put: async (key, data) => {
        await bucket.put(key, data)
      },
      // R2 deletes up to 1000 keys a call
      async delete(keys) {
        for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000))
      },
    },
    options,
  )
}
