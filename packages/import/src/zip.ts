/**
 * A minimal ZIP reader: stored and deflated entries, ZIP64 sizes, UTF-8 names.
 * Inflates with the platform's DecompressionStream, so no dependency.
 */

export interface ZipEntry {
  name: string
  size: number
  read(limit?: number): Promise<Uint8Array>
}

const u16 = (b: DataView, o: number) => b.getUint16(o, true)
const u32 = (b: DataView, o: number) => b.getUint32(o, true)

export function isZip(data: Uint8Array) {
  return data.length > 4 && data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04
}

export class ZipLimitError extends Error {}

/** Inflate, stopping as soon as the output passes `limit` bytes (zip bombs). */
async function inflate(data: Uint8Array, limit = Infinity): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > limit) {
      await reader.cancel()
      throw new ZipLimitError('Too large once unzipped')
    }
    chunks.push(value)
  }
  const out = new Uint8Array(total)
  let o = 0
  for (const c of chunks) {
    out.set(c, o)
    o += c.length
  }
  return out
}

export function readZip(data: Uint8Array): ZipEntry[] {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  // End of central directory: search backwards (the comment can be up to 64 KB)
  let eocd = -1
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 65535); i--) {
    if (u32(view, i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error('Not a zip file')
  let count = u16(view, eocd + 10)
  let cdOffset = u32(view, eocd + 16)
  // ZIP64 end of central directory
  if (cdOffset === 0xffffffff || count === 0xffff) {
    const loc = eocd - 20
    if (loc >= 0 && u32(view, loc) === 0x07064b50) {
      const z64 = Number(view.getBigUint64(loc + 8, true))
      count = Number(view.getBigUint64(z64 + 32, true))
      cdOffset = Number(view.getBigUint64(z64 + 48, true))
    }
  }
  const utf8 = new TextDecoder()
  const entries: ZipEntry[] = []
  let p = cdOffset
  for (let k = 0; k < count; k++) {
    if (u32(view, p) !== 0x02014b50) throw new Error('Broken zip directory')
    const method = u16(view, p + 10)
    let csize = u32(view, p + 20)
    let usize = u32(view, p + 24)
    const nlen = u16(view, p + 28)
    const xlen = u16(view, p + 30)
    const clen = u16(view, p + 32)
    let local = u32(view, p + 42)
    const name = utf8.decode(data.subarray(p + 46, p + 46 + nlen))
    // ZIP64 extra field carries the real sizes and offset
    let x = p + 46 + nlen
    const xend = x + xlen
    while (x + 4 <= xend) {
      const id = u16(view, x)
      const len = u16(view, x + 2)
      if (id === 0x0001) {
        let q = x + 4
        if (usize === 0xffffffff) {
          usize = Number(view.getBigUint64(q, true))
          q += 8
        }
        if (csize === 0xffffffff) {
          csize = Number(view.getBigUint64(q, true))
          q += 8
        }
        if (local === 0xffffffff) local = Number(view.getBigUint64(q, true))
      }
      x += 4 + len
    }
    p = xend + clen
    if (name.endsWith('/')) continue
    const size = usize
    const start = () => local + 30 + u16(view, local + 26) + u16(view, local + 28)
    entries.push({
      name,
      size,
      /** The file's bytes. Pass `limit` to refuse anything bigger, whatever the header claims. */
      async read(limit = Infinity) {
        const s = start()
        const raw = data.subarray(s, s + csize)
        if (method === 0) {
          if (raw.length > limit) throw new ZipLimitError('Too large once unzipped')
          return raw.slice()
        }
        if (method === 8) return inflate(raw, limit)
        throw new Error(`Unsupported compression in ${name}`)
      },
    })
  }
  return entries
}

/** Tiny ZIP writer (stored, no compression). Used by tests and exports. */
export function writeZip(files: Record<string, Uint8Array | string>): Uint8Array {
  const enc = new TextEncoder()
  const parts: Uint8Array[] = []
  const central: Uint8Array[] = []
  let offset = 0
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc32 = (d: Uint8Array) => {
    let c = 0xffffffff
    for (const b of d) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  for (const [name, content] of Object.entries(files)) {
    const data = typeof content === 'string' ? enc.encode(content) : content
    const n = enc.encode(name)
    const crc = crc32(data)
    const h = new DataView(new ArrayBuffer(30))
    h.setUint32(0, 0x04034b50, true)
    h.setUint16(4, 20, true)
    h.setUint16(6, 0x0800, true)
    h.setUint32(14, crc, true)
    h.setUint32(18, data.length, true)
    h.setUint32(22, data.length, true)
    h.setUint16(26, n.length, true)
    parts.push(new Uint8Array(h.buffer), n, data)
    const c = new DataView(new ArrayBuffer(46))
    c.setUint32(0, 0x02014b50, true)
    c.setUint16(4, 20, true)
    c.setUint16(6, 20, true)
    c.setUint16(8, 0x0800, true)
    c.setUint32(16, crc, true)
    c.setUint32(20, data.length, true)
    c.setUint32(24, data.length, true)
    c.setUint16(28, n.length, true)
    c.setUint32(42, offset, true)
    central.push(new Uint8Array(c.buffer), n)
    offset += 30 + n.length + data.length
  }
  const cdSize = central.reduce((a, b) => a + b.length, 0)
  const e = new DataView(new ArrayBuffer(22))
  e.setUint32(0, 0x06054b50, true)
  e.setUint16(8, Object.keys(files).length, true)
  e.setUint16(10, Object.keys(files).length, true)
  e.setUint32(12, cdSize, true)
  e.setUint32(16, offset, true)
  const all = [...parts, ...central, new Uint8Array(e.buffer)]
  const out = new Uint8Array(all.reduce((a, b) => a + b.length, 0))
  let o = 0
  for (const part of all) {
    out.set(part, o)
    o += part.length
  }
  return out
}
