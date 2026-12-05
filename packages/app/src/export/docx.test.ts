import { readZip } from '@hatch/import'
import { describe, expect, it } from 'vitest'
import { docxBytes, type DocxImage, imageInfo } from './docx.ts'

/** The parts of the .docx a test looks at */
async function build(md: string, opts: Parameters<typeof docxBytes>[1] = {}) {
  const entries = readZip(await docxBytes(md, opts))
  const read = async (name: string) => new TextDecoder().decode(await entries.find((e) => e.name === name)!.read())
  return {
    xml: await read('word/document.xml'),
    numbering: await read('word/numbering.xml'),
    rels: await read('word/_rels/document.xml.rels'),
    styles: await read('word/styles.xml'),
    names: entries.map((e) => e.name),
  }
}
/** Each paragraph's XML */
const paragraphs = (xml: string) => xml.match(/<w:p>[\s\S]*?<\/w:p>|<w:p\/>/g) ?? []
const textOf = (xml: string) => [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((m) => m[1]).join('')
/** The paragraph holding this text */
const para = (xml: string, text: string) => paragraphs(xml).find((p) => textOf(p).includes(text)) ?? ''
/** The runs of a paragraph as [text, properties] */
const runs = (p: string) => [...p.matchAll(/<w:r>([\s\S]*?)<\/w:r>/g)].map((m) => [textOf(m[1]!), /<w:rPr>([\s\S]*?)<\/w:rPr>/.exec(m[1]!)?.[1] ?? ''] as const)
const run = (p: string, text: string) => runs(p).find((r) => r[0] === text)?.[1]

// A 3 by 2 pixel PNG header is all the size reader needs
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0x07, 0xd0, 0, 0, 0x03, 0xe8, 8, 6, 0, 0, 0])

describe('a note as a Word document', () => {
  it('drops frontmatter and maps heading levels', async () => {
    const { xml } = await build('---\ntitle: Secret\ntags: [a]\n---\n# One\n\n## Two\n\n###### Six\n\nBody\n')
    expect(xml).not.toContain('Secret')
    expect(para(xml, 'One')).toContain('<w:pStyle w:val="Heading1"/>')
    expect(para(xml, 'Two')).toContain('<w:pStyle w:val="Heading2"/>')
    expect(para(xml, 'Six')).toContain('<w:pStyle w:val="Heading6"/>')
    expect(para(xml, 'Body')).not.toContain('w:pStyle')
  })

  it('adds the note name as a title unless the note starts with a heading', async () => {
    expect(para((await build('Hello\n', { title: 'My note' })).xml, 'My note')).toContain('<w:pStyle w:val="Title"/>')
    expect((await build('# Hello\n', { title: 'My note' })).xml).not.toContain('My note')
  })

  it('uses plain defaults: Calibri 11 and black headings', async () => {
    const { styles } = await build('# A\n')
    expect(styles).toContain('w:ascii="Calibri"')
    expect(styles).toContain('<w:sz w:val="22"/>')
    expect(styles).not.toMatch(/2E74B5|1F4D78/i)
  })

  it('writes marks as run formatting', async () => {
    const { xml, rels } = await build('Plain **bold** *italic* ~~gone~~ `code` ==marked== [site](https://example.com/x) [[Other note|alias]] and [[Folder/Deep note]]\n')
    const p = para(xml, 'Plain')
    expect(run(p, 'bold')).toContain('<w:b/>')
    expect(run(p, 'Plain ')).not.toContain('<w:b/>')
    expect(run(p, 'italic')).toContain('<w:i/>')
    expect(run(p, 'gone')).toContain('<w:strike/>')
    expect(run(p, 'code')).toContain('w:ascii="Consolas"')
    expect(run(p, 'code')).toContain('<w:shd')
    expect(run(p, 'marked')).toContain('<w:highlight w:val="yellow"/>')
    expect(p).toMatch(/<w:hyperlink [^>]*r:id="[^"]+"[^>]*>[\s\S]*site[\s\S]*<\/w:hyperlink>/)
    expect(rels).toContain('Target="https://example.com/x"')
    expect(textOf(p)).toContain('alias and Deep note')
    expect(textOf(p)).not.toContain('[[')
  })

  it('numbers lists, nests them and restarts each one', async () => {
    const { xml, numbering } = await build('- a\n  - b\n    1. c\n- d\n\n1. one\n2. two\n\nBreak\n\n5. five\n6. six\n')
    const num = (text: string) => /<w:numPr><w:ilvl w:val="(\d)"\/><w:numId w:val="(\d+)"\/><\/w:numPr>/.exec(para(xml, text))?.slice(1, 3).map(Number)
    const [a, b, c, d, one, two, five, six] = ['a', 'b', 'c', 'd', 'one', 'two', 'five', 'six'].map((t) => num(t)!)
    expect([a![0], b![0], c![0], d![0]]).toEqual([0, 1, 2, 0])
    expect(a![1]).toBe(b![1])
    expect(a![1]).toBe(d![1])
    // Three numbered lists, each its own
    expect(new Set([c![1], one![1], five![1], a![1]]).size).toBe(4)
    expect(one![1]).toBe(two![1])
    expect(five![1]).toBe(six![1])
    expect(numbering).toContain('<w:numFmt w:val="bullet"/>')
    expect(numbering).toContain('<w:numFmt w:val="decimal"/>')
    expect(numbering).toContain('<w:start w:val="5"/>')
    // Deeper items sit further in
    const left = (text: string) => Number(/<w:ind [^>]*w:left="(\d+)"/.exec(para(xml, text))![1])
    expect(left('b')).toBeGreaterThan(left('a'))
    expect(left('c')).toBeGreaterThan(left('b'))
  })

  it('writes tasks as boxes, without bullets', async () => {
    const { xml } = await build('- [ ] open\n- [x] done\n')
    expect(textOf(para(xml, 'open'))).toContain('☐')
    expect(textOf(para(xml, 'done'))).toContain('☑')
    expect(para(xml, 'open')).not.toContain('w:numPr')
  })

  it('draws quotes with a line and callouts as a shaded box with a bold title', async () => {
    const { xml } = await build('> Quoted\n\n> [!warning] Mind the gap\n> Body text\n\n> [!note]\n> Untitled\n')
    expect(para(xml, 'Quoted')).toMatch(/<w:pBdr><w:left /)
    const box = /<w:tbl>[\s\S]*?<\/w:tbl>/.exec(xml)![0]
    expect(box).toContain('w:fill="F2F2F2"')
    expect(run(para(box, 'Mind the gap'), 'Mind the gap')).toContain('<w:b/>')
    expect(run(para(box, 'Body text'), 'Body text')).not.toContain('<w:b/>')
    expect(textOf(xml)).toContain('Note')
  })

  it('writes code in monospace on shading, one line per line', async () => {
    const { xml } = await build('```js\nconst a = 1\nconst b = 2\n```\n')
    const p = para(xml, 'const a = 1')
    expect(p).toContain('<w:shd')
    expect(p).toContain('w:ascii="Consolas"')
    expect(p).toContain('<w:br/>')
    expect(textOf(p)).toBe('const a = 1const b = 2')
  })

  it('writes tables with a bold header row and borders', async () => {
    const { xml } = await build('| Name | Qty |\n| --- | ---: |\n| Apple | 3 |\n| Pear | 4 |\n')
    const tbl = /<w:tbl>[\s\S]*?<\/w:tbl>/.exec(xml)![0]
    const rows = tbl.match(/<w:tr>[\s\S]*?<\/w:tr>/g)!
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain('<w:tblHeader/>')
    expect(run(para(rows[0], 'Name'), 'Name')).toContain('<w:b/>')
    expect(run(para(rows[1]!, 'Apple'), 'Apple')).not.toContain('<w:b/>')
    expect(rows[1]!.match(/<w:tc>/g)).toHaveLength(2)
    expect(tbl).toMatch(/<w:tblBorders>[\s\S]*<w:insideH w:val="single"/)
    expect(para(rows[1]!, '3')).toContain('<w:jc w:val="right"/>')
  })

  it('writes a rule as a bottom border', async () => {
    expect((await build('A\n\n---\n\nB\n')).xml).toMatch(/<w:pBdr><w:bottom w:val="single"/)
  })

  it('embeds vault images scaled to the page, and skips missing ones', async () => {
    const asked: string[] = []
    const image = async (src: string): Promise<DocxImage | null> => {
      asked.push(src)
      return src.includes('missing') ? null : { data: PNG, ...imageInfo(PNG)! }
    }
    const { xml, names } = await build('![Wide](pics/wide.png)\n\n![[small.png|100]]\n\n![Gone](missing.png)\n\nAfter\n', { image })
    expect(asked).toEqual(['pics/wide.png', 'small.png', 'missing.png'])
    expect(names.filter((n) => n.startsWith('word/media/')).length).toBeGreaterThan(0)
    // 2000 by 1000 pixels fits the 601 pixel text width. 9525 EMU to the pixel
    const sizes = [...xml.matchAll(/<wp:extent cx="(\d+)" cy="(\d+)"\/>/g)].map((m) => [Number(m[1]) / 9525, Number(m[2]) / 9525])
    expect(sizes).toEqual([
      [601, 301],
      [100, 50],
    ])
    expect(textOf(xml)).toContain('Gone')
    expect(textOf(xml)).toContain('After')
  })

  it('reads image sizes', () => {
    expect(imageInfo(PNG)).toEqual({ type: 'png', width: 2000, height: 1000 })
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x20, 0x00, 0x10, 0x00, 0, 0])
    expect(imageInfo(gif)).toEqual({ type: 'gif', width: 32, height: 16 })
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x30, 0x00, 0x40, 0x03, 0x01, 0x22, 0x00])
    expect(imageInfo(jpg)).toEqual({ type: 'jpg', width: 64, height: 48 })
    expect(imageInfo(new Uint8Array([1, 2, 3]))).toBeNull()
  })
})

describe('components in a Word document', () => {
  it('writes a chart as a captioned table of its data', async () => {
    const { xml } = await build('```chart\ntype: bar\ntitle: Reading\nlabels: [Mon, Tue]\nseries:\n  - title: Pages\n    data: [12, 30]\n  - title: Minutes\n    data: [20, 45.5]\n```\n')
    expect(textOf(para(xml, 'Reading'))).toBe('Reading')
    const rows = /<w:tbl>[\s\S]*?<\/w:tbl>/.exec(xml)![0].match(/<w:tr>[\s\S]*?<\/w:tr>/g)!
    expect(rows.map((r) => (r.match(/<w:tc>[\s\S]*?<\/w:tc>/g) ?? []).map(textOf))).toEqual([
      ['Label', 'Pages', 'Minutes'],
      ['Mon', '12', '20'],
      ['Tue', '30', '45.5'],
    ])
    expect(xml).not.toContain('type: bar')
  })

  it('takes chart numbers from a collection when it can', async () => {
    const collection = () => ({ labels: ['Read', 'Unread'], series: [{ title: 'Books', data: [4, 9] }] })
    const { xml } = await build('```chart\ntype: pie\ncollection: Books.base\nx: status\n```\n', { collection })
    expect(textOf(xml)).toContain('Read4Unread9')
  })

  it('writes progress as text', async () => {
    expect(textOf((await build('```progress\ntitle: Chapters written\nvalue: 7\nmax: 12\n```\n')).xml)).toBe('Chapters written: 7 of 12')
  })

  it('writes tabs as bold titles with their content', async () => {
    const { xml } = await build('```tabs\ntab: First\nHello **there**\n\ntab: Second\n- item\n```\n')
    expect(run(para(xml, 'First'), 'First')).toContain('<w:b/>')
    expect(run(para(xml, 'Second'), 'Second')).toContain('<w:b/>')
    expect(run(para(xml, 'Hello'), 'there')).toContain('<w:b/>')
    expect(para(xml, 'item')).toContain('w:numPr')
  })

  it('writes a button as a link', async () => {
    const { xml, rels } = await build('```button\ntext: Read the guide\nlink: https://example.com/guide\n```\n')
    expect(xml).toMatch(/<w:hyperlink[\s\S]*Read the guide[\s\S]*<\/w:hyperlink>/)
    expect(rels).toContain('Target="https://example.com/guide"')
  })

  it('writes a form as its title and field names', async () => {
    const { xml } = await build('```form\ntitle: Get in touch\nfolder: Leads\nfields:\n  - Name*\n  - Email (email)*\n  - Message (long)\n```\n')
    expect(run(para(xml, 'Get in touch'), 'Get in touch')).toContain('<w:b/>')
    expect(para(xml, 'Name (required)')).toContain('w:numPr')
    expect(textOf(para(xml, 'Message'))).toBe('Message')
    expect(textOf(xml)).not.toContain('Leads')
  })

  it('skips a table of contents and keeps unknown blocks as code', async () => {
    const { xml } = await build('```toc\ndepth: 2\n```\n\n```chart\ntype: radar\n```\n')
    expect(textOf(xml)).toBe('type: radar')
  })
})
