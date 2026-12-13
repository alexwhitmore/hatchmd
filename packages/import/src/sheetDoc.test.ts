import { describe, expect, it } from 'vitest'
import { importFiles, sheetImport } from './index.ts'
import { sheetMarkdown } from './sheetDoc.ts'
import { readXlsx, shownDate } from './sheets.ts'
import { writeZip } from './zip.ts'

/** A workbook of one sheet: rows of cells by column letter, a number style per cell, merged ranges */
function workbook(rows: Record<number, Record<string, string | number>>, merges: string[], dated: string[] = []) {
  const xml = Object.entries(rows)
    .map(([r, cells]) => {
      const cs = Object.entries(cells).map(([col, v]) => {
        const ref = `${col}${r}`
        if (typeof v === 'number') return `<c r="${ref}"${dated.includes(ref) ? ' s="1"' : ''}><v>${v}</v></c>`
        return `<c r="${ref}" t="inlineStr"><is><t>${v.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</t></is></c>`
      })
      return `<row r="${r}">${cs.join('')}</row>`
    })
    .join('')
  const sheet = `<worksheet><sheetData>${xml}</sheetData><mergeCells>${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells></worksheet>`
  const styles = '<styleSheet><numFmts><numFmt numFmtId="164" formatCode="m\\-d"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>'
  const wb = '<workbook><sheets><sheet name="Plan" sheetId="1" r:id="rId1"/></sheets></workbook>'
  const rels = '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>'
  return writeZip({ 'xl/workbook.xml': wb, 'xl/_rels/workbook.xml.rels': rels, 'xl/styles.xml': styles, 'xl/worksheets/sheet1.xml': sheet })
}

// A training plan laid out like a page: a title, notes, then a week's table
// with a header three rows deep and a day column that groups the rows
const PLAN = workbook(
  {
    1: { B: 'Strength Plan' },
    3: { B: 'Read first\n\n● Warm up well.\n\n● Rest when you need to.' },
    5: { B: 'Week 1', C: 'Exercise', D: 'Warm-up Sets', E: 'Tracking', G: 'Rest' },
    6: { E: 'Set 1' },
    7: { E: 'Load', F: 'Reps' },
    8: { B: 'Push', C: 'Bench | Press', D: 45659, G: '2-3 min' },
    9: { C: 'Dips', D: '0-1', G: '1-2 min' },
    10: { B: 'Rest day' },
    11: { B: 'Pull', C: 'Rows', D: 45659, G: '2-3 min' },
    12: { C: 'Curls', D: '0-1', G: '1 min' },
    14: { B: 'Week 2', C: 'Exercise', D: 'Warm-up Sets', E: 'Tracking', G: 'Rest' },
    15: { E: 'Set 1' },
    16: { E: 'Load', F: 'Reps' },
    17: { B: 'Push', C: 'Bench', D: '1-2', G: '2-3 min' },
    18: { C: 'Dips', D: '0-1', G: '1-2 min' },
    19: { C: 'Flyes', D: '0-1', G: '1-2 min' },
    20: { C: 'Pushdowns', D: '0-1', G: '1 min' },
  },
  ['B1:G1', 'B3:G3', 'B5:B7', 'C5:C7', 'D5:D7', 'E5:F5', 'E6:F6', 'G5:G7', 'B8:B9', 'B10:G10', 'B11:B12', 'B14:B16', 'C14:C16', 'D14:D16', 'E14:F14', 'E15:F15', 'G14:G16', 'B17:B20'],
  ['D8', 'D11'],
)

const TABLE = (rows: string[]) => ['| Exercise | Warm-up Sets | Load | Reps | Rest |', '| --- | --- | --- | --- | --- |', ...rows].join('\n')

describe('sheets laid out like a page', () => {
  it('reads as one note: a title, notes as a list, a table per group under its heading', async () => {
    const [sheet] = await readXlsx(PLAN)
    expect(sheetMarkdown(sheet!)).toBe(
      [
        '## Strength Plan',
        'Read first\n\n- Warm up well.\n- Rest when you need to.',
        '### Week 1',
        '#### Push',
        TABLE(['| Bench \\| Press | 1-2 |  |  | 2-3 min |', '| Dips | 0-1 |  |  | 1-2 min |']),
        '*Rest day*',
        '#### Pull',
        TABLE(['| Rows | 1-2 |  |  | 2-3 min |', '| Curls | 0-1 |  |  | 1 min |']),
        '### Week 2',
        '#### Push',
        TABLE(['| Bench | 1-2 |  |  | 2-3 min |', '| Dips | 0-1 |  |  | 1-2 min |', '| Flyes | 0-1 |  |  | 1-2 min |', '| Pushdowns | 0-1 |  |  | 1 min |']),
      ].join('\n\n') + '\n',
    )
  })

  it('starts as one note, since a note per row would make no sense of it', async () => {
    const r = await importFiles([{ path: 'Plan.xlsx', data: PLAN }])
    expect(r.sheets!.layout).toBe('table')
    expect([...r.files.keys()]).toEqual(['Plan.md'])
  })

  it('names a repeated column by the header above it', async () => {
    const data = workbook({ 1: { A: 'Day', B: 'Set 1', D: 'Set 2' }, 2: { B: 'Load', C: 'Reps', D: 'Load', E: 'Reps' }, 3: { A: 'Mon', B: 50, C: 8, D: 55, E: 6 } }, ['A1:A2', 'B1:C1', 'D1:E1'])
    const [sheet] = await readXlsx(data)
    expect(sheetMarkdown(sheet!).split('\n')[0]).toBe('| Day | Set 1 Load | Set 1 Reps | Set 2 Load | Set 2 Reps |')
  })

  it('keeps a plain sheet one plain table, and its line breaks on one line', async () => {
    const r = await importFiles([{ path: 'Prices.csv', data: new TextEncoder().encode('Item,Note\nA,"one\ntwo"\n') }])
    expect(r.sheets!.layout).toBe('collection')
    const t = sheetImport({ ...r.sheets!, layout: 'table' })
    expect(new TextDecoder().decode(t.files.get('Prices.md'))).toBe('| Item | Note |\n| --- | --- |\n| A | one two |\n')
  })
})

describe('dates without a year', () => {
  it('read as the sheet shows them, since Excel made them from typed text like 1-2', () => {
    expect(shownDate(45659, 'm\\-d')).toBe('1-2')
    expect(shownDate(45659, 'd-mmm')).toBe('2-Jan')
    expect(shownDate(45659, 'mmmm d')).toBe('January 2')
    expect(shownDate(45659, 'yyyy-mm-dd')).toBe(null)
    expect(shownDate(45659.5, 'h:mm')).toBe(null)
  })
})
