// The vault as private files in a Vercel Blob store: one blob per note, under VAULT_PREFIX.
import { objectStoreFileSystem } from '@hatchmd/ai-sdk'
import { BlobNotFoundError, del, get, head, list, put } from '@vercel/blob'

export function blobVault(prefix = process.env.VAULT_PREFIX ?? 'vault') {
  return objectStoreFileSystem(
    {
      async list(under) {
        const out = []
        let cursor: string | undefined
        do {
          const page = await list({ prefix: under, cursor, limit: 1000 })
          for (const b of page.blobs) out.push({ key: b.pathname, size: b.size, mtime: b.uploadedAt.getTime() })
          cursor = page.hasMore ? page.cursor : undefined
        } while (cursor)
        return out
      },
      async get(key) {
        // useCache: false, so a note written a moment ago reads back as written
        const found = await get(key, { access: 'private', useCache: false })
        if (!found || found.statusCode !== 200) return null
        return new Uint8Array(await new Response(found.stream).arrayBuffer())
      },
      async has(key) {
        try {
          await head(key)
          return true
        } catch (e) {
          if (e instanceof BlobNotFoundError) return false
          throw e
        }
      },
      async put(key, data) {
        await put(key, Buffer.from(data), { access: 'private', addRandomSuffix: false, allowOverwrite: true })
      },
      async delete(keys) {
        if (keys.length) await del(keys)
      },
    },
    { prefix },
  )
}
