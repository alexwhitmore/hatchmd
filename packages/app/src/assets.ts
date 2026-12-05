import type { Vault } from '@hatch/vault'
import { VIDEO_FILE, videoType } from '@hatch/blocks'
import { useLoaded } from './hooks.ts'

/**
 * Turns vault-relative paths into object URLs, cached per vault. Each file is
 * read and given an address once, so an image shown before is the same,
 * already decoded picture everywhere it appears.
 */
const assetCache = new WeakMap<Vault, Map<string, Promise<string | null>>>()
/** Addresses that are ready, for drawing them in the same frame */
const readyUrls = new WeakMap<Vault, Map<string, string>>()
export function assetUrl(vault: Vault, path: string): Promise<string | null> {
  let cache = assetCache.get(vault)
  if (!cache) assetCache.set(vault, (cache = new Map<string, Promise<string | null>>()))
  let p = cache.get(path)
  if (!p) {
    // The header reader loads alongside the file, not at startup
    p = Promise.all([vault.readBinary(path), media().catch(() => null)])
      .then(([data, m]) => {
        const ext = path.split('.').pop()!.toLowerCase()
        const type = VIDEO_FILE.test(path) ? videoType(path) : ext === 'svg' ? 'image/svg+xml' : `image/${ext.replace('jpg', 'jpeg')}`
        // Its size comes from the file's header now, so the note can give it its final box before the picture decodes
        if (m) keepSize(vault, path, m.imageSize(data))
        const url = URL.createObjectURL(new Blob([data as BlobPart], { type }))
        let ready = readyUrls.get(vault)
        if (!ready) readyUrls.set(vault, (ready = new Map<string, string>()))
        ready.set(path, url)
        return url
      })
      .catch(() => null)
    cache.set(path, p)
  }
  return p
}

/** The address for a file, if it's ready now. Otherwise null, and `assetUrl` gets it */
export function assetUrlNow(vault: Vault, path: string): string | null {
  return readyUrls.get(vault)?.get(path) ?? null
}

/** An image's address in React: at once when it's been shown before, otherwise as soon as it's read */
export function useAssetUrl(vault: Vault, path: string | null): string | null {
  const now = path ? assetUrlNow(vault, path) : null
  const loaded = useLoaded(now ? null : path, (p) => assetUrl(vault, p))
  return now ?? loaded
}

const SIZES_KEY = 'hatch:image-sizes'
/** Enough for every image someone looks at often. The oldest go first */
const MAX_SIZES = 2000
let sizes: Map<string, [number, number]> | null = null
let saving: ReturnType<typeof setTimeout> | null = null

function sizeMap() {
  if (sizes) return sizes
  sizes = new Map()
  try {
    const raw = JSON.parse(localStorage.getItem(SIZES_KEY) ?? '[]') as unknown
    if (Array.isArray(raw))
      for (const e of raw as unknown[]) {
        if (Array.isArray(e) && typeof e[0] === 'string' && Number.isFinite(e[1]) && Number.isFinite(e[2]) && e[1] > 0 && e[2] > 0) sizes.set(e[0], [e[1] as number, e[2] as number])
      }
  } catch {
    // Storage blocked or a bad entry: images measure themselves again
  }
  return sizes
}

/**
 * The width and height each image had when it was last shown, kept on this
 * device. On the next visit an image takes its own space before its file is
 * read, so the note doesn't jump as pictures arrive.
 */
export const imageSizes = {
  get(vault: Vault, path: string): { width: number; height: number } | null {
    const s = sizeMap().get(`${vault.name}\n${path}`)
    return s ? { width: s[0], height: s[1] } : null
  },
  set(vault: Vault, path: string, size: { width: number; height: number }) {
    const map = sizeMap()
    const key = `${vault.name}\n${path}`
    map.delete(key)
    map.set(key, [Math.round(size.width), Math.round(size.height)])
    for (const k of map.keys()) {
      if (map.size <= MAX_SIZES) break
      map.delete(k)
    }
    if (saving) return
    saving = setTimeout(() => {
      saving = null
      try {
        localStorage.setItem(SIZES_KEY, JSON.stringify([...map].map(([k, [w, h]]) => [k, w, h])))
      } catch {
        // Storage full or blocked: sizes are only a head start
      }
    }, 500)
  },
}

const media = () => import('@hatch/media')

function keepSize(vault: Vault, path: string, size: { width: number; height: number } | null) {
  if (!size) return
  const known = imageSizes.get(vault, path)
  if (known?.width !== size.width || known.height !== size.height) imageSizes.set(vault, path, size)
}

/** Keeps a saved picture's width and height, read from its header, so even its first showing takes its final space */
export async function rememberImageSize(vault: Vault, path: string, data: Uint8Array) {
  const m = await media().catch(() => null)
  if (m) keepSize(vault, path, m.imageSize(data))
}

/** A timestamp for pasted file names, like 20261130164900 */
export function stamp() {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}
