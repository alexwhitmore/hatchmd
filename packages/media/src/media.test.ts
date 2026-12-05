import { describe, expect, it } from 'vitest'
import { hasLocation, imageSize, sniff, stripLocation } from './index.ts'

/** 40x30 photos made with Pillow: orientation 6 (turned), camera "Canon", and a GPS position */
const FIXTURES = {
  jpg: '/9j/4AAQSkZJRgABAQAAAQABAAD/4QCmRXhpZgAATU0AKgAAAAgAAwEPAAIAAAAGAAAAMgESAAMAAAABAAYAAIglAAQAAAABAAAAOAAAAABDYW5vbgAABAABAAIAAAACTgAAAAACAAUAAAADAAAAbgADAAIAAAACVwAAAAAEAAUAAAADAAAAhgAAAAAAAAAlAAAAAQAAAC4AAAABAAAAHgAAAAEAAAB6AAAAAQAAABkAAAABAAAACgAAAAH/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAeACgDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDnqKKK8k/QwooooAKKKKACiiigAooooAKKKKAP/9k=',
  png: 'iVBORw0KGgoAAAANSUhEUgAAACgAAAAeCAIAAADRv8uKAAAAnmVYSWZNTQAqAAAACAADAQ8AAgAAAAYAAAAyARIAAwAAAAEABgAAiCUABAAAAAEAAAA4AAAAAENhbm9uAAAEAAEAAgAAAAJOAAAAAAIABQAAAAMAAABuAAMAAgAAAAJXAAAAAAQABQAAAAMAAACGAAAAAAAAACUAAAABAAAALgAAAAEAAAAeAAAAAQAAAHoAAAABAAAAGQAAAAEAAAAKAAAAAXngSLgAAAAsSURBVHic7c0xAQAABAAwRNI/gFgq+DxbgeV0x4d6WcVisVgsFovFYrFYfLJUxgFo1x4jLwAAAABJRU5ErkJggg==',
  webp: 'UklGRgQBAABXRUJQVlA4WAoAAAAIAAAAJwAAHQAAVlA4IEAAAAAwAwCdASooAB4APm02l0ikIyIhJWgAgA2JZwB2AABX8FvAAP7tTd//WoRhzOb//64D/5wH/zgP5bwQwkzYAAAARVhJRp4AAABNTQAqAAAACAADAQ8AAgAAAAYAAAAyARIAAwAAAAEABgAAiCUABAAAAAEAAAA4AAAAAENhbm9uAAAEAAEAAgAAAAJOAAAAAAIABQAAAAMAAABuAAMAAgAAAAJXAAAAAAQABQAAAAMAAACGAAAAAAAAACUAAAABAAAALgAAAAEAAAAeAAAAAQAAAHoAAAABAAAAGQAAAAEAAAAKAAAAAQ==',
}
const file = (k: keyof typeof FIXTURES) => Uint8Array.from(atob(FIXTURES[k]), (c) => c.charCodeAt(0))
const text = (b: Uint8Array) => new TextDecoder('latin1').decode(b)

/** A JPEG with only the segments that matter here: XMP, then a frame header */
function jpegWithXmp(xmp: string): Uint8Array {
  const head = new TextEncoder().encode(`http://ns.adobe.com/xap/1.0/\0${xmp}`)
  const app1 = [0xff, 0xe1, (head.length + 2) >> 8, (head.length + 2) & 0xff, ...head]
  const sof = [0xff, 0xc0, 0, 11, 8, 0, 20, 0, 10, 1, 1, 0x11, 0]
  return Uint8Array.from([0xff, 0xd8, ...app1, ...sof, 0xff, 0xda, 0, 2, 0xff, 0xd9])
}

describe('media', () => {
  it('knows a file by its bytes', () => {
    expect(sniff(file('jpg'))).toBe('jpeg')
    expect(sniff(file('png'))).toBe('png')
    expect(sniff(file('webp'))).toBe('webp')
    expect(sniff(new TextEncoder().encode('GIF89a\x02\0\x03\0'))).toBe('gif')
    expect(sniff(new TextEncoder().encode('# not a picture'))).toBeNull()
  })

  it('reads the size as shown, turned by EXIF orientation', () => {
    expect(imageSize(file('jpg'))).toEqual({ width: 30, height: 40 })
    expect(imageSize(file('png'))).toEqual({ width: 40, height: 30 })
    expect(imageSize(file('webp'))).toEqual({ width: 40, height: 30 })
    expect(imageSize(new TextEncoder().encode('GIF89a\x02\0\x03\0'))).toEqual({ width: 2, height: 3 })
    expect(imageSize(jpegWithXmp(''))).toEqual({ width: 10, height: 20 })
    expect(imageSize(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull()
  })

  it.each(['jpg', 'png', 'webp'] as const)('takes the GPS position out of a %s and keeps the rest', (k) => {
    const before = file(k)
    const copy = before.slice()
    expect(hasLocation(before)).toBe(true)
    const r = stripLocation(before)
    expect(r.removed).toBe(true)
    expect(r.data.length).toBe(before.length)
    expect(before).toEqual(copy)
    expect(hasLocation(r.data)).toBe(false)
    expect(text(r.data)).toContain('Canon')
    expect(imageSize(r.data)).toEqual(imageSize(before))
    // Done once, there's nothing left to take
    expect(stripLocation(r.data)).toEqual({ data: r.data, removed: false })
  })

  it('blanks GPS in XMP without moving anything', () => {
    const before = jpegWithXmp('<rdf:Description exif:GPSLatitude="37,46.5N" exif:Make="Canon"><exif:GPSLongitude>122,25.1W</exif:GPSLongitude></rdf:Description>')
    const r = stripLocation(before)
    expect(r.removed).toBe(true)
    expect(r.data.length).toBe(before.length)
    const t = text(r.data)
    expect(t).not.toMatch(/37,46|122,25/)
    expect(t).toContain('exif:GPSLatitude="        "')
    expect(t).toContain('<exif:GPSLongitude>         </exif:GPSLongitude>')
    expect(t).toContain('exif:Make="Canon"')
  })

  it('leaves files without a position, and other files, as they are', () => {
    const plain = jpegWithXmp('<x/>')
    expect(stripLocation(plain).data).toBe(plain)
    const notes = new TextEncoder().encode('# Notes')
    expect(stripLocation(notes)).toEqual({ data: notes, removed: false })
  })
})

/** A TIFF block whose GPS hangs off the thumbnail's directory (IFD1), not the photo's */
function tiffWithThumbnailGps(): Uint8Array {
  const t = new DataView(new ArrayBuffer(98))
  const u8 = new Uint8Array(t.buffer)
  u8.set([0x49, 0x49], 0)
  t.setUint16(2, 42, true)
  t.setUint32(4, 8, true)
  // IFD0: orientation 1, then IFD1
  t.setUint16(8, 1, true)
  t.setUint16(10, 0x0112, true)
  t.setUint16(12, 3, true)
  t.setUint32(14, 1, true)
  t.setUint16(18, 1, true)
  t.setUint32(22, 26, true)
  // IFD1: the GPS pointer
  t.setUint16(26, 1, true)
  t.setUint16(28, 0x8825, true)
  t.setUint16(30, 4, true)
  t.setUint32(32, 1, true)
  t.setUint32(36, 44, true)
  t.setUint32(40, 0, true)
  // GPS: latitude ref N, latitude 37/1 46/1 30/1
  t.setUint16(44, 2, true)
  t.setUint16(46, 1, true)
  t.setUint16(48, 2, true)
  t.setUint32(50, 2, true)
  u8[54] = 0x4e
  t.setUint16(58, 2, true)
  t.setUint16(60, 5, true)
  t.setUint32(62, 3, true)
  t.setUint32(66, 74, true)
  ;[37, 1, 46, 1, 30, 1].forEach((v, i) => t.setUint32(74 + i * 4, v, true))
  return u8
}
const EXIF = new TextEncoder().encode('Exif\0\0')

describe('location in less usual places', () => {
  it("finds it on the thumbnail's directory", () => {
    const tiff = tiffWithThumbnailGps()
    const body = Uint8Array.from([...EXIF, ...tiff])
    const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff, ...body, 0xff, 0xd9])
    expect(hasLocation(jpeg)).toBe(true)
    const r = stripLocation(jpeg)
    expect(hasLocation(r.data)).toBe(false)
    // The coordinates themselves are gone, not just unlinked
    expect(r.data.subarray(6 + 6 + 74, 6 + 6 + 98).every((x) => x === 0)).toBe(true)
  })

  it('finds it in a second picture stored after the first (MPF)', () => {
    const both = Uint8Array.from([...jpegWithXmp('<x/>'), ...file('jpg')])
    expect(hasLocation(both)).toBe(true)
    expect(hasLocation(stripLocation(both).data)).toBe(false)
  })

  it('finds it in AVIF and under any XMP prefix', () => {
    const avif = Uint8Array.from([0, 0, 0, 24, ...new TextEncoder().encode('ftypavif'), 0, 0, 0, 0, ...new TextEncoder().encode('mif1'), ...EXIF, ...tiffWithThumbnailGps()])
    expect(sniff(avif)).toBe('avif')
    expect(hasLocation(avif)).toBe(true)
    expect(hasLocation(stripLocation(avif).data)).toBe(false)
    // As cameras write it: the Exif item is a four-byte offset, then TIFF, with no "Exif" marker
    const heic = Uint8Array.from([0, 0, 0, 24, ...new TextEncoder().encode('ftypheic'), 0, 0, 0, 0, ...new TextEncoder().encode('mif1'), 0, 0, 0, 0, ...tiffWithThumbnailGps()])
    expect(sniff(heic)).toBe('heic')
    expect(hasLocation(heic)).toBe(true)
    expect(hasLocation(stripLocation(heic).data)).toBe(false)
    const xmp = jpegWithXmp('<x:xmpmeta><rdf:Description exifEX:GPSLatitude="37,46.5N"><my:GPSLongitude>122,25.1W</my:GPSLongitude></rdf:Description></x:xmpmeta>')
    const t = text(stripLocation(xmp).data)
    expect(t).not.toMatch(/37,46|122,25/)
  })
})
