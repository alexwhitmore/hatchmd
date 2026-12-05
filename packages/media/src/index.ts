/**
 * Images, read from their bytes with no decoder, so it runs the same in the
 * app, a worker, the server and tests:
 *
 * - `sniff`: what an image really is (a .png that is a JPEG is a JPEG)
 * - `imageSize`: width and height from the header, turned the way the
 *   photo's EXIF orientation says, so a page can reserve its space
 * - `stripLocation`: a copy with the GPS position taken out (EXIF and XMP),
 *   for anything that leaves the device: published sites, shared pages
 *
 * Location is removed in place, byte for byte, from the photo, its
 * thumbnail and any extra pictures stored with it (JPEG, PNG, WebP, AVIF
 * and HEIC), so the rest of the file
 * (orientation, colour profile, camera details) stays as it was.
 */

export type ImageKind = 'jpeg' | 'png' | 'webp' | 'gif' | 'avif' | 'heic'

export function sniff(b: Uint8Array): ImageKind | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg'
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png'
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp'
  if (b.length >= 6 && ascii(b, 0, 4) === 'GIF8') return 'gif'
  if (b.length >= 12 && ascii(b, 4, 4) === 'ftyp') {
    const brand = ascii(b, 8, 4)
    if (brand === 'avif' || brand === 'avis') return 'avif'
    if (/^(heic|heix|mif1|msf1|heim|heis)$/.test(brand)) return 'heic'
  }
  return null
}

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n))
const be16 = (b: Uint8Array, at: number) => (b[at]! << 8) | b[at + 1]!
const le16 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8)
const be32 = (b: Uint8Array, at: number) => ((b[at]! << 24) | (b[at + 1]! << 16) | (b[at + 2]! << 8) | b[at + 3]!) >>> 0
const le32 = (b: Uint8Array, at: number) => (b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16) | (b[at + 3]! << 24)) >>> 0
const le24 = (b: Uint8Array, at: number) => b[at]! | (b[at + 1]! << 8) | (b[at + 2]! << 16)

// -- TIFF (the inside of EXIF) ------------------------------------------------

const TYPE_SIZE: Record<number, number> = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 }
const GPS_IFD = 0x8825
const ORIENTATION = 0x0112

/** Reads one TIFF block: its byte order and its first directory's entries */
function tiff(t: Uint8Array) {
  if (t.length < 8) return null
  const order = ascii(t, 0, 2)
  if (order !== 'II' && order !== 'MM') return null
  const u16 = order === 'II' ? le16 : be16
  const u32 = order === 'II' ? le32 : be32
  if (u16(t, 2) !== 42) return null
  /** The entries of the directory at `at`, each with where its value is */
  const entries = (at: number) => {
    if (at + 2 > t.length) return []
    const n = u16(t, at)
    const out: { at: number; tag: number; type: number; count: number; value: number; size: number }[] = []
    for (let i = 0; i < n; i++) {
      const e = at + 2 + i * 12
      if (e + 12 > t.length) break
      const type = u16(t, e + 2)
      const count = u32(t, e + 4)
      const size = (TYPE_SIZE[type] ?? 1) * count
      out.push({ at: e, tag: u16(t, e), type, count, value: size <= 4 ? e + 8 : u32(t, e + 8), size })
    }
    return out
  }
  return { u16, u32, ifd0: entries(u32(t, 4)), entries }
}

/** The EXIF orientation (1 to 8), or 1 */
function tiffOrientation(t: Uint8Array): number {
  const d = tiff(t)
  const e = d?.ifd0.find((x) => x.tag === ORIENTATION)
  const v = e ? d!.u16(t, e.value) : 1
  return v >= 1 && v <= 8 ? v : 1
}

/** Empties every GPS directory in place (the photo's and its thumbnail's). True when there was a position to take out */
function zeroGps(t: Uint8Array): boolean {
  const d = tiff(t)
  if (!d) return false
  let found = false
  const seen = new Set<number>()
  // IFD0 is the photo, IFD1 its thumbnail; each can point at a GPS directory
  for (let at = d.u32(t, 4), n = 0; at > 0 && at + 2 <= t.length && !seen.has(at) && n < 8; n++) {
    seen.add(at)
    const dir = d.entries(at)
    const ptr = dir.find((x) => x.tag === GPS_IFD)
    if (ptr) found = emptyDir(t, d, d.u32(t, ptr.value)) || found
    const next = at + 2 + d.u16(t, at) * 12
    at = next + 4 <= t.length ? d.u32(t, next) : 0
  }
  return found
}

function emptyDir(t: Uint8Array, d: NonNullable<ReturnType<typeof tiff>>, at: number): boolean {
  const gps = d.entries(at)
  if (!gps.length) return false
  for (const e of gps) if (e.size > 4 && e.value + e.size <= t.length) t.fill(0, e.value, e.value + e.size)
  // No entries, and the bytes they took are zero (which also reads as "no next directory")
  t.fill(0, at, Math.min(t.length, at + 2 + gps.length * 12 + 4))
  return true
}

/**
 * EXIF blocks anywhere in the file: the extra pictures a phone stores after
 * the main one (MPF), a thumbnail with its own EXIF, or an AVIF/HEIC Exif
 * item. Each starts "Exif\0\0" and a TIFF header.
 */
function scanExif(b: Uint8Array): boolean {
  let found = false
  for (let i = 0; i + 14 <= b.length; i++) {
    if (b[i] !== 0x45 || ascii(b, i, 6) !== EXIF_HEAD) continue
    const order = ascii(b, i + 6, 2)
    if (order !== 'II' && order !== 'MM') continue
    found = zeroGps(b.subarray(i + 6)) || found
  }
  return found
}

/**
 * TIFF blocks anywhere in the file, for AVIF and HEIC: their Exif item is a
 * four-byte offset and then TIFF data, without the JPEG "Exif" marker. Only
 * headers whose first directory follows at once (offset 8, as every writer
 * does) count, and zeroGps checks the directories before it changes a byte.
 */
function scanTiff(b: Uint8Array): boolean {
  let found = false
  for (let i = 0; i + 8 <= b.length; i++) {
    const le = b[i] === 0x49 && b[i + 1] === 0x49 && b[i + 2] === 0x2a && b[i + 3] === 0 && b[i + 4] === 8 && b[i + 5] === 0 && b[i + 6] === 0 && b[i + 7] === 0
    const be = b[i] === 0x4d && b[i + 1] === 0x4d && b[i + 2] === 0 && b[i + 3] === 0x2a && b[i + 4] === 0 && b[i + 5] === 0 && b[i + 6] === 0 && b[i + 7] === 8
    if (le || be) found = zeroGps(b.subarray(i)) || found
  }
  return found
}

/** XMP packets anywhere in the file */
function scanXmp(b: Uint8Array): boolean {
  const text = new TextDecoder('latin1').decode(b)
  let found = false
  for (let at = text.indexOf('<x:xmpmeta'); at !== -1; at = text.indexOf('<x:xmpmeta', at + 1)) {
    const end = text.indexOf('</x:xmpmeta>', at)
    found = scrubXmp(b, at, end === -1 ? b.length : end) || found
  }
  return found
}

// -- XMP (text) ---------------------------------------------------------------

/** GPS values in XMP, under any prefix (exif:, exifEX:, or one a writer chose) */
const XMP_GPS = /([\w-]+:GPS[A-Za-z]*\s*=\s*)(["'])([^"']*)\2|(<([\w-]+):GPS([A-Za-z]*)[^>]*>)([\s\S]*?)(<\/\5:GPS\6>)/g

/** Blanks GPS values in an XMP packet in place (same length, so nothing around it moves) */
function scrubXmp(b: Uint8Array, from: number, to: number): boolean {
  const text = new TextDecoder('latin1').decode(b.subarray(from, to))
  let found = false
  for (const m of text.matchAll(XMP_GPS)) {
    found = true
    const start = from + m.index + (m[1] !== undefined ? m[1].length + 1 : m[4]!.length)
    const len = m[1] !== undefined ? m[3]!.length : m[7]!.length
    b.fill(0x20, start, start + len)
  }
  return found
}

// -- formats ------------------------------------------------------------------

/** JPEG segments before the image data: [marker, start of data, end] */
function* jpegSegments(b: Uint8Array) {
  let i = 2
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1]!
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2
      continue
    }
    if (marker === 0xd9 || marker === 0xda) return
    const len = be16(b, i + 2)
    yield { marker, data: i + 4, end: Math.min(b.length, i + 2 + len) }
    i += 2 + len
  }
}

const EXIF_HEAD = 'Exif\0\0'
const XMP_HEAD = 'http://ns.adobe.com/xap/1.0/\0'

/** PNG chunks: type, start of data, length */
function* pngChunks(b: Uint8Array) {
  let i = 8
  while (i + 12 <= b.length) {
    const len = be32(b, i)
    const type = ascii(b, i + 4, 4)
    if (i + 12 + len > b.length) return
    yield { at: i, type, data: i + 8, len }
    if (type === 'IEND') return
    i += 12 + len
  }
}

/** WebP chunks: fourcc, start of data, length */
function* webpChunks(b: Uint8Array) {
  let i = 12
  while (i + 8 <= b.length) {
    const len = le32(b, i + 4)
    yield { type: ascii(b, i, 4), data: i + 8, len: Math.min(len, b.length - i - 8) }
    i += 8 + len + (len & 1)
  }
}

let CRC: Uint32Array | null = null
function crc32(b: Uint8Array): number {
  if (!CRC) {
    CRC = new Uint32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      CRC[n] = c >>> 0
    }
  }
  let c = 0xffffffff
  for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** The EXIF orientation of a JPEG (1 to 8) */
function jpegOrientation(b: Uint8Array): number {
  for (const s of jpegSegments(b)) if (s.marker === 0xe1 && ascii(b, s.data, 6) === EXIF_HEAD) return tiffOrientation(b.subarray(s.data + 6, s.end))
  return 1
}

/** Width and height as shown: EXIF orientations 5 to 8 turn a photo on its side */
export function imageSize(b: Uint8Array): { width: number; height: number } | null {
  const kind = sniff(b)
  let size: { width: number; height: number } | null = null
  if (kind === 'png' && b.length >= 24) size = { width: be32(b, 16), height: be32(b, 20) }
  else if (kind === 'gif' && b.length >= 10) size = { width: le16(b, 6), height: le16(b, 8) }
  else if (kind === 'webp') {
    for (const c of webpChunks(b)) {
      if (c.type === 'VP8X' && c.len >= 10) size = { width: 1 + le24(b, c.data + 4), height: 1 + le24(b, c.data + 7) }
      else if (c.type === 'VP8 ' && c.len >= 10) size = { width: le16(b, c.data + 6) & 0x3fff, height: le16(b, c.data + 8) & 0x3fff }
      else if (c.type === 'VP8L' && c.len >= 5) {
        const [b1, b2, b3, b4] = [b[c.data + 1]!, b[c.data + 2]!, b[c.data + 3]!, b[c.data + 4]!]
        size = { width: 1 + (((b2 & 0x3f) << 8) | b1), height: 1 + (((b4 & 0xf) << 10) | (b3 << 2) | ((b2 & 0xc0) >> 6)) }
      }
      if (size) break
    }
  } else if (kind === 'jpeg') {
    for (const s of jpegSegments(b)) {
      const m = s.marker
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc && s.data + 5 <= b.length) {
        size = { width: be16(b, s.data + 3), height: be16(b, s.data + 1) }
        break
      }
    }
    if (size && jpegOrientation(b) >= 5) size = { width: size.height, height: size.width }
  }
  return size && size.width > 0 && size.height > 0 ? size : null
}

/**
 * A copy of the image with its GPS position taken out of EXIF and XMP, and
 * whether there was one. Anything that isn't a JPEG, PNG or WebP comes back
 * as it was. The input is never changed.
 */
export function stripLocation(input: Uint8Array): { data: Uint8Array; removed: boolean } {
  const kind = sniff(input)
  if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp' && kind !== 'avif' && kind !== 'heic') return { data: input, removed: false }
  const b = input.slice()
  let removed = false
  if (kind === 'jpeg') {
    for (const s of jpegSegments(b)) {
      if (s.marker !== 0xe1) continue
      if (ascii(b, s.data, 6) === EXIF_HEAD) removed = zeroGps(b.subarray(s.data + 6, s.end)) || removed
      else if (ascii(b, s.data, XMP_HEAD.length) === XMP_HEAD) removed = scrubXmp(b, s.data, s.end) || removed
    }
    // The other pictures a phone keeps in the file, after the main one
    removed = scanExif(b) || removed
    removed = scanXmp(b) || removed
  } else if (kind === 'avif' || kind === 'heic') {
    removed = scanExif(b) || removed
    removed = scanTiff(b) || removed
    removed = scanXmp(b) || removed
  } else if (kind === 'png') {
    for (const c of pngChunks(b)) {
      let changed = false
      if (c.type === 'eXIf') changed = zeroGps(b.subarray(c.data, c.data + c.len))
      else if ((c.type === 'iTXt' || c.type === 'tEXt') && ascii(b, c.data, 17) === 'XML:com.adobe.xmp') changed = scrubXmp(b, c.data, c.data + c.len)
      if (!changed) continue
      removed = true
      // The chunk's checksum covers its type and data
      const crc = crc32(b.subarray(c.at + 4, c.data + c.len))
      new DataView(b.buffer, b.byteOffset).setUint32(c.data + c.len, crc)
    }
  } else {
    for (const c of webpChunks(b)) {
      if (c.type === 'EXIF') {
        // Some writers keep JPEG's "Exif\0\0" in front
        const skip = ascii(b, c.data, 6) === EXIF_HEAD ? 6 : 0
        removed = zeroGps(b.subarray(c.data + skip, c.data + c.len)) || removed
      } else if (c.type === 'XMP ') removed = scrubXmp(b, c.data, c.data + c.len) || removed
    }
  }
  return removed ? { data: b, removed } : { data: input, removed: false }
}

/** Whether an image carries a GPS position */
export const hasLocation = (b: Uint8Array) => stripLocation(b).removed
