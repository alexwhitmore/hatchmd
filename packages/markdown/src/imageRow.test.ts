import { describe, expect, it } from 'vitest'
import { isImageRow, parseBlocks, rowPart } from './index.ts'

const row = (md: string) => {
  const b = parseBlocks(md)[0]!
  return b.type === 'paragraph' && isImageRow(b.content.map(rowPart))
}

describe('isImageRow', () => {
  it('is pictures on one line, or on lines next to each other', () => {
    expect(row('![a](a.png) ![b](b.jpg)')).toBe(true)
    expect(row('![[a.png]] ![[b.png|200]]')).toBe(true)
    expect(row('![[a.png]]\n![[b.png]]')).toBe(true)
  })
  it('is not one picture, words beside them, or a video', () => {
    expect(row('![[a.png]]')).toBe(false)
    expect(row('![[a.png]] and ![[b.png]]')).toBe(false)
    expect(row('![[a.png]] ![[clip.mp4]]')).toBe(false)
    expect(row('![[a.png]] [[Note]]')).toBe(false)
  })
})
