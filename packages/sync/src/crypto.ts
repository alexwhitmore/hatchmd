import { type SyncApi, SyncError } from './http.ts'

/**
 * End-to-end encryption for sync. A passphrase becomes a key on the device
 * (PBKDF2, then HKDF into separate keys); the server stores only ciphertext,
 * opaque file ids and a check value. Lose the passphrase and the server copy
 * can't be read; your devices still have the plain files.
 *
 *  - contents and real paths: AES-256-GCM, fresh random IV per write
 *  - file ids on the server: HMAC-SHA256 of the path, so the server can key
 *    by file without learning names
 *  - version hashes: HMAC-SHA256 of the plain bytes, so devices can tell equal
 *    files apart without the server learning anything from the hash
 */

export interface EncryptionInfo {
  v: 2
  kdf: 'PBKDF2-SHA256'
  iterations: number
  /** base64 */
  salt: string
  /** base64 of iv + AES-GCM("hatch") under the content key */
  check: string
}

export interface VaultKeys {
  content: CryptoKey
  ids: CryptoKey
  hashes: CryptoKey
  /** The derived root secret, so a device can stay unlocked */
  root: Uint8Array
}

const enc = new TextEncoder()
const dec = new TextDecoder()
const subtle = () => globalThis.crypto.subtle
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b))
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')
const buf = (b: Uint8Array) => b as Uint8Array<ArrayBuffer>

const ITERATIONS = 600_000
const CHECK = 'hatch'

async function derive(root: Uint8Array): Promise<VaultKeys> {
  const base = await subtle().importKey('raw', buf(root), 'HKDF', false, ['deriveKey'])
  const hk = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: enc.encode(info) })
  const [content, ids, hashes] = await Promise.all([
    subtle().deriveKey(hk('hatch/content'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']),
    subtle().deriveKey(hk('hatch/ids'), base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']),
    subtle().deriveKey(hk('hatch/hashes'), base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign']),
  ])
  return { content, ids, hashes, root }
}

async function rootFrom(passphrase: string, salt: Uint8Array, iterations: number) {
  const pw = await subtle().importKey('raw', enc.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await subtle().deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: buf(salt), iterations }, pw, 256))
}

/**
 * AES-GCM with associated data: a sealed file only opens under the id it was
 * written for, and the check value can never pass for a file.
 */
async function seal(key: CryptoKey, plain: Uint8Array, aad: string): Promise<Uint8Array> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(aad) }, key, buf(plain)))
  const out = new Uint8Array(12 + ct.length)
  out.set(iv)
  out.set(ct, 12)
  return out
}

async function open(key: CryptoKey, sealed: Uint8Array, aad: string): Promise<Uint8Array> {
  if (sealed.length < 28) throw new Error('Encrypted data is too short')
  return new Uint8Array(await subtle().decrypt({ name: 'AES-GCM', iv: buf(sealed.subarray(0, 12)), additionalData: enc.encode(aad) }, key, buf(sealed.subarray(12))))
}
const CHECK_AAD = 'hatch/check'
const fileAad = (id: string) => `hatch/file/${id}`
/** A delete's proof: sealed apart from files, so neither can pass for the other */
const deleteAad = (id: string) => `hatch/delete/${id}`

/** base64 in chunks, so big documents don't overflow the call stack */
const b64Big = (b: Uint8Array) => {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s)
}

/** New encryption for a vault, from a passphrase the user chose. */
export async function createEncryption(passphrase: string, iterations = ITERATIONS): Promise<{ info: EncryptionInfo; keys: VaultKeys }> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const keys = await derive(await rootFrom(passphrase, salt, iterations))
  const check = await seal(keys.content, enc.encode(CHECK), CHECK_AAD)
  return { info: { v: 2, kdf: 'PBKDF2-SHA256', iterations, salt: b64(salt), check: b64(check) }, keys }
}

/** Unlock with a passphrase. Throws "Wrong passphrase" when it doesn't match. */
export async function unlock(info: EncryptionInfo, passphrase: string): Promise<VaultKeys> {
  // The server hands us these; don't let it pick something weak or something that hangs us
  if (info?.v !== 2 || info.kdf !== 'PBKDF2-SHA256' || !(info.iterations >= 100_000 && info.iterations <= 5_000_000) || typeof info.salt !== 'string' || unb64(info.salt).length < 16) {
    throw new Error('This vault uses encryption settings this version of Hatch does not accept')
  }
  const keys = await derive(await rootFrom(passphrase, unb64(info.salt), info.iterations))
  try {
    if (dec.decode(await open(keys.content, unb64(info.check), CHECK_AAD)) !== CHECK) throw new Error('Wrong passphrase')
  } catch {
    throw new Error('Wrong passphrase')
  }
  return keys
}

export const exportKeys = (k: VaultKeys) => b64(k.root)
export const importKeys = (s: string) => derive(unb64(s))

export async function hashWith(keys: VaultKeys, data: Uint8Array) {
  return hex(await subtle().sign('HMAC', keys.hashes, buf(data)))
}

/**
 * Wrap a SyncApi so everything that reaches the server is encrypted.
 * `known` lists paths this device knows about (its files and its sync state),
 * so changes to them can be recognised by id without downloading.
 */
/** Highest version seen per file id, so a server can't serve an older one back. */
export interface VersionStore {
  get(id: string): number
  set(id: string, version: number): void
}

export function memoryVersions(): VersionStore {
  const m = new Map<string, number>()
  return { get: (id) => m.get(id) ?? 0, set: (id, v) => void m.set(id, v) }
}

/** What the server sent that didn't hold up, since the last time it was taken */
export interface IntegrityProblems {
  /** Files that failed a check, so they weren't used: a path, or the server's id for a file this device can't name */
  untrusted: string[]
  /** Deletes the server reported without a sealed proof from a device with the key. The files stay. */
  unconfirmedDeletes: string[]
}

export type EncryptedSyncApi = SyncApi & { takeProblems(): IntegrityProblems }

/** Plain bytes inside a sealed file: version counter, path, then the file */
function unpack(plain: Uint8Array) {
  if (plain.length < 6) return null
  const view = new DataView(plain.buffer, plain.byteOffset, plain.byteLength)
  const len = view.getUint16(4)
  if (6 + len > plain.length) return null
  return { version: view.getUint32(0), path: dec.decode(plain.subarray(6, 6 + len)), data: plain.slice(6 + len) }
}

function packPlain(path: string, data: Uint8Array, version: number) {
  const p = enc.encode(path)
  const out = new Uint8Array(6 + p.length + data.length)
  const view = new DataView(out.buffer)
  view.setUint32(0, version)
  view.setUint16(4, p.length)
  out.set(p, 6)
  out.set(data, 6 + p.length)
  return out
}

/**
 * Wrap a SyncApi so everything that reaches the server is encrypted, and
 * nothing the server sends back is trusted without checking:
 *  - each file is sealed to its id (AAD), so blobs can't be swapped between files
 *  - the real path inside must hash to the id it came under
 *  - the version hash must match the bytes
 *  - a per-file counter only goes up, so old versions can't be replayed
 *  - a delete carries a proof sealed by the device that made it; one without
 *    is the server's word alone, so the file stays
 * What fails a check is never used, and is reported by `takeProblems`.
 * `known` lists paths this device knows (its files and sync state), so
 * changes to them are recognised by id without downloading.
 */
export function encryptedApi(inner: SyncApi, keys: VaultKeys, known: () => Promise<Iterable<string>>, versions: VersionStore = memoryVersions()): EncryptedSyncApi {
  const idCache = new Map<string, string>()
  const byId = new Map<string, string>()
  const fetched = new Map<string, { hash: string; data: Uint8Array }>()
  const untrusted = new Set<string>()
  const unconfirmed = new Set<string>()
  const computeId = async (path: string) => hex(await subtle().sign('HMAC', keys.ids, enc.encode(path)))
  const idOf = async (path: string) => {
    let id = idCache.get(path)
    if (!id) {
      id = await computeId(path)
      idCache.set(path, id)
      byId.set(id, path)
    }
    return id
  }
  /**
   * Open a file from the server and check everything about it. Null when it fails a check.
   * `old` is a version from the file's history: its counter is behind on purpose, so it isn't checked or recorded.
   */
  const receive = async (id: string, file: { hash: string; data: Uint8Array }, old = false) => {
    let plain: Uint8Array
    try {
      plain = await open(keys.content, file.data, fileAad(id))
    } catch {
      return null
    }
    const got = unpack(plain)
    if (!got) return null
    const { version, path, data } = got
    if ((await computeId(path)) !== id) return null
    if ((await hashWith(keys, data)) !== file.hash) return null
    if (old) return { path, data, hash: file.hash }
    if (version < versions.get(id)) return null // an older version served again
    versions.set(id, version)
    return { path, data, hash: file.hash }
  }
  const pack = (id: string, path: string, data: Uint8Array, version: number) => seal(keys.content, packPlain(path, data, version), fileAad(id))
  /**
   * A delete the server passed on: sealed for this file, naming this path, and newer than anything this
   * device has seen of it. Strictly newer: a proof the server kept from a delete it refused has the counter
   * of the write that went through instead, and must not apply over it.
   */
  const confirmDelete = async (id: string, path: string, proof: string | undefined) => {
    if (!proof) return false
    let got: ReturnType<typeof unpack>
    try {
      got = unpack(await open(keys.content, unb64(proof), deleteAad(id)))
    } catch {
      return false
    }
    if (!got || got.path !== path || got.data.length || got.version <= versions.get(id)) return false
    versions.set(id, got.version)
    return true
  }

  return {
    async changes(since) {
      // Files opened for the previous page were either downloaded or not needed
      fetched.clear()
      const have = new Set(await known())
      for (const p of have) await idOf(p)
      const page = await inner.changes(since)
      const changes = []
      for (const { proof, ...c } of page.changes) {
        let path = byId.get(c.path)
        if (!path) {
          if (c.deleted) continue // never had it
          // A file this device has never seen: open it to learn its name
          const file = await inner.download(c.path)
          if (!file) continue // deleted since
          const got = await receive(c.path, file)
          if (!got) {
            untrusted.add(c.path)
            continue
          }
          path = got.path
          idCache.set(path, c.path)
          byId.set(c.path, path)
          fetched.set(path, { hash: got.hash, data: got.data })
        } else if (c.deleted && !(await confirmDelete(c.path, path, proof))) {
          // The server's word alone: keep the file, and say so. Nothing here to keep (often this device's own delete coming back) needs no word.
          if (have.has(path)) unconfirmed.add(path)
          continue
        }
        changes.push({ ...c, path })
      }
      return { ...page, changes }
    },
    async download(path) {
      const hit = fetched.get(path)
      if (hit) {
        fetched.delete(path)
        return hit
      }
      const id = await idOf(path)
      const file = await inner.download(id)
      if (!file) return null
      const got = await receive(id, file)
      if (!got) untrusted.add(path)
      return got ? { hash: got.hash, data: got.data } : null
    },
    async upload(path, base, data, hash, agent) {
      const id = await idOf(path)
      const version = versions.get(id) + 1
      const r = await inner.upload(id, base, await pack(id, path, data, version), hash ?? (await hashWith(keys, data)), agent)
      if (r.ok) versions.set(id, version)
      return r
    },
    async remove(path, base) {
      const id = await idOf(path)
      const version = versions.get(id) + 1
      // Counted before it's sent, whatever the answer: the server may keep a proof it refused, so no later write may share its counter
      versions.set(id, version)
      const proof = b64Big(await seal(keys.content, packPlain(path, new Uint8Array(), version), deleteAad(id)))
      return inner.remove(id, base, proof)
    },
    takeProblems() {
      const out = { untrusted: [...untrusted], unconfirmedDeletes: [...unconfirmed] }
      untrusted.clear()
      unconfirmed.clear()
      return out
    },
    ...(inner.versions && inner.version
      ? {
          versions: async (path: string) => inner.versions!(await idOf(path)),
          version: async (path: string, v: { id: number; hash: string }) => {
            const id = await idOf(path)
            const data = await inner.version!(id, v)
            if (!data) return null
            // Sealed to this file, holding this path, and the bytes the history named
            const got = await receive(id, { hash: v.hash, data }, true)
            // Gone is null. Bytes that fail a check are an error, so it isn't mistaken for a version no longer kept.
            if (!got || got.path !== path) throw new SyncError('This version failed its integrity check, so Hatch won’t show it')
            return got.data
          },
        }
      : {}),
  }
}

/**
 * Live editing: room ids and messages for a vault's notes. The server sees a
 * keyed hash instead of the note's name, and only ciphertext for encrypted
 * vaults. Each message only opens in the room it was sealed for.
 */
export interface LiveCipher {
  roomId(path: string): Promise<string>
  /** A plain vault's rooms: the note's path goes with a join, so the server can apply folder rules. Never for encrypted vaults. */
  plain?: boolean
  /** `kind` says what the message is (step, snapshot, meta…), so one can't be passed off as another */
  seal(room: string, text: string, kind: string): Promise<string>
  open(room: string, sealed: string, kind: string): Promise<string>
}

export function liveCipher(keys: VaultKeys | null, vaultId: string): LiveCipher {
  const aad = (room: string, kind: string) => `hatch/live/${room}/${kind}`
  return {
    plain: !keys,
    async roomId(path) {
      if (keys) return hex(await subtle().sign('HMAC', keys.ids, enc.encode(`live:${path}`))).slice(0, 64)
      return hex(await subtle().digest('SHA-256', enc.encode(`hatch-live:${vaultId}:${path}`))).slice(0, 64)
    },
    async seal(room, text, kind) {
      if (!keys) return text
      return b64Big(await seal(keys.content, enc.encode(text), aad(room, kind)))
    },
    async open(room, sealed, kind) {
      if (!keys) return sealed
      return dec.decode(await open(keys.content, unb64(sealed), aad(room, kind)))
    },
  }
}
