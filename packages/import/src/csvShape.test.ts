import { describe, expect, it } from 'vitest'
import { type CsvShape, reshapeCsv } from './csvShape.ts'
import { csvRowStarts } from './sheets.ts'

const enc = (s: string) => new TextEncoder().encode(s)
const dec = (b: Uint8Array) => new TextDecoder().decode(b)
const reshape = (text: string, op: CsvShape, sep = ',', skip = 0) => {
  const data = enc(text)
  const out = reshapeCsv({ data, sep, starts: csvRowStarts(data, sep).starts.slice(skip) }, op)
  // Its rows are where a fresh read finds them
  expect([...out.starts]).toEqual([...csvRowStarts(out.data, sep).starts.slice(skip)])
  return dec(out.data)
}

describe('changing a CSV shape', () => {
  it("adds empty rows anywhere, with the file's line breaks", () => {
    expect(reshape('a,b\r\n1,2\r\n3,4\r\n', { kind: 'insertRows', at: 1, count: 2 })).toBe('a,b\r\n1,2\r\n,\r\n,\r\n3,4\r\n')
    expect(reshape('a,b\n1,2', { kind: 'insertRows', at: 9, count: 1 })).toBe('a,b\n1,2\n,')
    expect(reshape('a,b\n1,2\n', { kind: 'insertRows', at: 1, count: 1 })).toBe('a,b\n1,2\n,\n')
    expect(reshape('a\nx\n', { kind: 'insertRows', at: 0, count: 1 })).toBe('a\n""\nx\n')
    // Every added row is a row
    const out = enc(reshape('a,b\n1,2\n', { kind: 'insertRows', at: 0, count: 3 }))
    expect(reshape('a,b\n1,2\n', { kind: 'insertRows', at: 1, count: 2 })).toBe('a,b\n1,2\n,\n,\n')
    expect(csvRowStarts(out, ',').starts.length).toBe(6)
  })

  it('takes rows out, ending the file as it did', () => {
    expect(reshape('h\n1\n2\n3\n', { kind: 'deleteRows', rows: [0, 2] })).toBe('h\n2\n')
    expect(reshape('h\n1\n2', { kind: 'deleteRows', rows: [1] })).toBe('h\n1')
    expect(reshape('h\n"x\ny"\n2\n', { kind: 'deleteRows', rows: [0] })).toBe('h\n2\n')
    expect(reshape('h\n1\n2\n3\n4', { kind: 'deleteRows', rows: [1, 3] })).toBe('h\n1\n3')
    expect(reshape('h\n1\n2', { kind: 'deleteRows', rows: [0, 1] })).toBe('h')
  })

  it('adds and takes out columns, keeping every other cell as written', () => {
    expect(reshape('a,b\n "x" ,"1,2"\nshort\n', { kind: 'insertColumn', at: 1, name: 'New, one' })).toBe('a,"New, one",b\n "x" ,," 1,2"\nshort,\n'.replace('," 1,2"', ',"1,2"'))
    expect(reshape('a,b\n1,2\n', { kind: 'insertColumn', at: 2, name: 'c' })).toBe('a,b,c\n1,2,\n')
    expect(reshape('a,b,c\r\n1,"x,y",3\r\n\r\n4,5,6', { kind: 'deleteColumns', cols: [1] })).toBe('a,c\r\n1,3\r\n\r\n4,6')
    expect(reshape('a,b\n,2\n', { kind: 'deleteColumns', cols: [1] })).toBe('a\n""\n')
    expect(reshape('a,b,c,d\n1,2,3,4\n5\n', { kind: 'deleteColumns', cols: [1, 2] })).toBe('a,d\n1,4\n5\n')
    expect(reshape('a,b\n1,2\n', { kind: 'insertColumn', at: 0, name: 'z' })).toBe('z,a,b\n,1,2\n')
  })

  it('leaves blank lines above the header alone', () => {
    expect(reshape(' \n;;\na;b\n1;2\n', { kind: 'insertColumn', at: 0, name: 'z' }, ';', 2)).toBe(' \n;;\nz;a;b\n;1;2\n')
  })
})
