import { describe, expect, it } from 'vitest'
import { pmToMarkdown } from './bridge.ts'
import { createClipboardParser, createSchema } from './editor.ts'
import { cleanPastedHtml, pastedHtmlHasText } from './pasteClean.ts'
import { testDom } from './testDom.ts'

const schema = createSchema()
const parser = createClipboardParser(schema)
/** What the editor holds after this HTML is pasted into an empty note, as Markdown */
const pasteRaw = (html: string) =>
  pmToMarkdown(parser.parse(testDom(html) as unknown as Node), { frontmatter: null, trailing: '\n' })
    .replace(/ +\|/g, ' |')
    .replace(/-{3,}/g, '---')
const paste = (html: string) => pasteRaw(cleanPastedHtml(html))

// -- Fixtures: what these apps really put on the clipboard, shortened --------------------

const SPAN = 'font-size:11pt;font-family:Arial,sans-serif;color:#000000;background-color:transparent;font-variant:normal;vertical-align:baseline;white-space:pre;white-space:pre-wrap;'
const gspan = (text: string, extra = 'font-weight:400;font-style:normal;text-decoration:none;') => `<span style="${SPAN}${extra}">${text}</span>`

const GDOCS_TEXT = `<meta charset='utf-8'><meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-3f0c5c5e-7fff-9d5b-3a55-0d7e2a0f7b11"><h1 dir="ltr" style="line-height:1.38;margin-top:20pt;margin-bottom:6pt;">${gspan('Trip plan', 'font-size:20pt;font-weight:400;font-style:normal;text-decoration:none;')}</h1><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;">${gspan('We leave on ')}${gspan('Friday', 'font-weight:700;font-style:normal;text-decoration:none;')}${gspan(' and come back ')}${gspan('late', 'font-weight:400;font-style:italic;text-decoration:none;')}${gspan('. ')}${gspan('Not Sunday', 'font-weight:400;font-style:normal;text-decoration:line-through;')}${gspan('. ')}${gspan('Underlined', 'font-weight:400;font-style:normal;text-decoration:underline;')}${gspan(' text and ')}<span style="${SPAN}font-family:'Courier New',monospace;font-weight:400;">npm test</span>${gspan('. See ')}<a href="https://example.com/map" style="text-decoration:none;">${gspan('the map', 'color:#1155cc;font-weight:400;text-decoration:underline;')}</a>${gspan('.')}</p><br /><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;">${gspan('Second paragraph.')}</p></b><br class="Apple-interchange-newline">`

const li = (level: number, type: string, inner: string) =>
  `<li dir="ltr" style="list-style-type:${type};font-size:11pt;font-family:Arial,sans-serif;" aria-level="${level}"><p dir="ltr" style="line-height:1.38;margin-top:0pt;margin-bottom:0pt;" role="presentation">${inner}</p></li>`
const GDOCS_LISTS = `<meta charset='utf-8'><b style="font-weight:normal;" id="docs-internal-guid-91a2"><ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;">${li(1, 'disc', gspan('Tent'))}<ul style="margin-top:0;margin-bottom:0;padding-inline-start:48px;">${li(2, 'circle', gspan('Poles'))}${li(2, 'circle', gspan('Pegs', 'font-weight:700;'))}</ul>${li(1, 'disc', gspan('Stove'))}</ul><ol style="margin-top:0;margin-bottom:0;padding-inline-start:48px;">${li(1, 'decimal', gspan('Pack'))}${li(1, 'decimal', gspan('Drive'))}</ol></b>`

const WORD_HEAD = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta http-equiv=Content-Type content="text/html; charset=utf-8"><meta name=Generator content="Microsoft Word 15"><!--[if gte mso 9]><xml><w:WordDocument><w:View>Normal</w:View></w:WordDocument></xml><![endif]--><style><!-- /* Style Definitions */ p.MsoNormal, li.MsoNormal {margin:0cm;font-size:11.0pt;font-family:"Calibri",sans-serif;} --></style></head><body lang=EN-US style='tab-interval:36.0pt'><!--StartFragment-->`
const WORD_TAIL = `<!--EndFragment--></body></html>`
const wli = (cls: string, level: number, list: string, marker: string, font: string, text: string) =>
  `<p class=${cls} style='margin-left:${level * 36}.0pt;mso-add-space:auto;text-indent:-18.0pt;mso-list:${list} level${level} lfo1'><![if !supportLists]><span style='font-family:${font};mso-fareast-font-family:${font}'><span style='mso-list:Ignore'>${marker}<span style='font:7.0pt "Times New Roman"'>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; </span></span></span><![endif]>${text}<o:p></o:p></p>\n\n`

const WORD_DOC = `${WORD_HEAD}<h1>Quarterly report<o:p></o:p></h1>

<p class=MsoNormal>Sales went <b style='mso-bidi-font-weight:normal'>up</b> and
costs went <i style='mso-bidi-font-style:normal'>down</i>.<span
style='mso-spacerun:yes'>&nbsp; </span>See <a href="https://example.com/q3">the
numbers</a> and <a name="_Toc123"></a><u>this</u> <s>draft</s>.<o:p></o:p></p>

<p class=MsoNormal><o:p>&nbsp;</o:p></p>

<h2>Next steps<o:p></o:p></h2>

${wli('MsoListParagraphCxSpFirst', 1, 'l0', '·', 'Symbol', 'Hire two people')}${wli('MsoListParagraphCxSpMiddle', 2, 'l0', 'o', '"Courier New"', 'One engineer')}${wli('MsoListParagraphCxSpMiddle', 2, 'l0', 'o', '"Courier New"', 'One <b>designer</b>')}${wli('MsoListParagraphCxSpLast', 1, 'l0', '·', 'Symbol', 'Move office')}<p class=MsoNormal>Then, in order:<o:p></o:p></p>

${wli('MsoListParagraphCxSpFirst', 1, 'l1', '1.', '"Calibri",sans-serif', 'Plan')}${wli('MsoListParagraphCxSpMiddle', 2, 'l1', 'a.', '"Calibri",sans-serif', 'Budget')}${wli('MsoListParagraphCxSpLast', 1, 'l1', '2.', '"Calibri",sans-serif', 'Ship')}<p class=MsoHeading3>A styled heading<o:p></o:p></p>

<p class=MsoNormal>Done.<o:p></o:p></p>${WORD_TAIL}`

const cell = (text: string, style = '') =>
  `<td style="overflow:hidden;padding:2px 3px 2px 3px;vertical-align:bottom;${style}" data-sheets-value="{&quot;1&quot;:2,&quot;2&quot;:&quot;${text}&quot;}">${text}</td>`
const GSHEETS = `<meta charset='utf-8'><google-sheets-html-origin><style type="text/css"><!--td {border: 1px solid #cccccc;}br {mso-data-placement:same-cell;}--></style><table xmlns="http://www.w3.org/1999/xhtml" cellspacing="0" cellpadding="0" dir="ltr" border="1" style="table-layout:fixed;font-size:10pt;font-family:Arial;width:0px;border-collapse:collapse;border:none" data-sheets-root="1"><colgroup><col width="100"/><col width="100"/><col width="100"/></colgroup><tbody><tr style="height:21px;">${cell('Name', 'font-weight:bold;')}${cell('Role', 'font-weight:bold;')}${cell('Days', 'font-weight:bold;')}</tr><tr style="height:21px;">${cell('Ada')}${cell('Engineer')}${cell('12', 'text-align:right;')}</tr><tr style="height:21px;">${cell('Grace', 'font-weight:bold;')}${cell('Admiral<br/>Retired')}${cell('30', 'text-align:right;')}</tr></tbody></table></google-sheets-html-origin>`

const EXCEL = `<html xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><meta http-equiv=Content-Type content="text/html; charset=utf-8"><meta name=ProgId content=Excel.Sheet><style><!--table {mso-displayed-decimal-separator:"\\.";} .xl65 {font-weight:700;} --></style></head><body link="#0563C1" vlink="#954F72"><table border=0 cellpadding=0 cellspacing=0 width=192 style='border-collapse:collapse;width:144pt'><!--StartFragment--><col width=64 span=3 style='width:48pt'><tr height=20 style='height:15.0pt'><td height=20 class=xl65 colspan=2 width=128 style='height:15.0pt;width:96pt'>Region</td><td class=xl65 width=64 style='width:48pt'>Total</td></tr><tr height=20 style='height:15.0pt'><td height=20 rowspan=2 style='height:30.0pt'>North</td><td>Q1</td><td align=right>10</td></tr><tr height=20 style='height:15.0pt'><td height=20 style='height:15.0pt'>Q2</td><td align=right>14</td></tr><!--EndFragment--></table></body></html>`

// -- Tests ------------------------------------------------------------------------------

describe('pasting from Google Docs', () => {
  it('reads formatting from styles and ignores the bold wrapper', () => {
    expect(paste(GDOCS_TEXT)).toBe(
      '# Trip plan\n\nWe leave on **Friday** and come back *late*. ~~Not Sunday~~. Underlined text and `npm test`. See [the map](https://example.com/map).\n\nSecond paragraph.\n',
    )
  })

  it('would turn everything bold without the cleanup', () => {
    expect(pasteRaw(GDOCS_TEXT)).toContain('**We leave on')
  })

  it('nests lists that sit beside their item', () => {
    expect(paste(GDOCS_LISTS)).toBe('- Tent\n  - Poles\n  - **Pegs**\n- Stove\n\n1. Pack\n2. Drive\n')
  })

  it('writes plain list markup', () => {
    expect(cleanPastedHtml(GDOCS_LISTS)).toBe(
      '<ul><li><p>Tent</p><ul><li><p>Poles</p></li><li><p><strong>Pegs</strong></p></li></ul></li><li><p>Stove</p></li></ul><ol><li><p>Pack</p></li><li><p>Drive</p></li></ol>',
    )
  })
})

describe('pasting from Word', () => {
  it('keeps headings, marks and links, and drops Word filler', () => {
    const md = paste(WORD_DOC)
    expect(md).toContain('# Quarterly report\n\nSales went **up** and costs went *down*. See [the numbers](https://example.com/q3) and this ~~draft~~.\n\n## Next steps\n')
    expect(md).toContain('### A styled heading\n\nDone.\n')
    expect(md).not.toMatch(/o:p|Mso|mso-|WordDocument|Style Definitions|\u00a0/)
  })

  it('turns list paragraphs into nested lists', () => {
    const md = paste(WORD_DOC)
    expect(md).toContain('- Hire two people\n  - One engineer\n  - One **designer**\n- Move office\n\nThen, in order:\n\n1. Plan\n   1. Budget\n2. Ship\n')
    expect(md).not.toContain('·')
  })

  it('keeps the number a list starts at', () => {
    expect(cleanPastedHtml(wli('MsoListParagraph', 1, 'l2', '4.', 'Calibri', 'Four') + wli('MsoListParagraph', 1, 'l2', '5.', 'Calibri', 'Five'))).toBe(
      '<ol start="4"><li><p>Four</p></li><li><p>Five</p></li></ol>',
    )
  })
})

describe('pasting from spreadsheets', () => {
  it('makes a Google Sheets range a table with a header row', () => {
    expect(paste(GSHEETS)).toBe('| Name | Role | Days |\n| --- | --- | ---: |\n| Ada | Engineer | 12 |\n| **Grace** | Admiral Retired | 30 |\n')
  })

  it('splits merged Excel cells into plain cells', () => {
    expect(cleanPastedHtml(EXCEL)).toBe(
      '<table><tr><th>Region</th><th></th><th style="text-align: right">Total</th></tr><tr><td>North</td><td>Q1</td><td style="text-align: right">10</td></tr><tr><td></td><td>Q2</td><td style="text-align: right">14</td></tr></table>',
    )
    // Excel right-aligns numbers, and the column keeps that
    expect(paste(EXCEL)).toBe('| Region | | Total |\n| --- | --- | ---: |\n| North | Q1 | 10 |\n| | Q2 | 14 |\n')
  })
})

describe('paste cleanup in general', () => {
  it('never keeps scripts, styles, handlers or unsafe links', () => {
    const out = cleanPastedHtml(
      '<p onclick="x()">Hi <a href="javascript:alert(1)">there</a> <a href="mailto:a@b.co">mail</a></p><script>alert(1)</script><style>p{color:red}</style><img src="file:///C:/x.png"><img src="https://example.com/a.png" onerror="x()" alt="A">',
    )
    expect(out).toBe('<p>Hi there <a href="mailto:a@b.co">mail</a></p><p><img src="https://example.com/a.png" alt="A"></p>')
  })

  it('keeps a few pasted words inline', () => {
    expect(cleanPastedHtml('<meta charset="utf-8"><span style="font-weight:700">two words</span>')).toBe('<strong>two words</strong>')
  })

  it('knows a picture from text', () => {
    expect(pastedHtmlHasText('<img src="https://example.com/a.png" alt="A">')).toBe(false)
    expect(pastedHtmlHasText(EXCEL)).toBe(true)
  })
})

describe('pasted code blocks', () => {
  it('keeps lines made with <br>', () => {
    expect(cleanPastedHtml('<pre>a<br>b<br>  c</pre>')).toBe('<pre>a\nb\n  c</pre>')
    expect(paste('<pre>a<br>b</pre>')).toBe('```\na\nb\n```\n')
  })

  it('keeps lines made with a box each, and empty lines between them', () => {
    expect(cleanPastedHtml('<pre><div>a</div><div><br></div><div>  b</div></pre>')).toBe('<pre>a\n\n  b</pre>')
    expect(cleanPastedHtml('<pre><code><span class="line">x = 1</span>\n<span class="line">y = 2</span>\n</code></pre>')).toBe('<pre>x = 1\ny = 2</pre>')
  })

  it('leaves out the copy button a site puts in the block', () => {
    expect(cleanPastedHtml('<pre><button>Copy</button><code>ls -la</code></pre>')).toBe('<pre>ls -la</pre>')
  })

  it('keeps the language', () => {
    expect(paste('<pre><code class="hljs language-ts">const a = 1\nconst b = 2</code></pre>')).toBe('```ts\nconst a = 1\nconst b = 2\n```\n')
    expect(cleanPastedHtml('<pre class="lang-py"><code>x</code></pre>')).toBe('<pre data-lang="py">x</pre>')
    expect(cleanPastedHtml('<pre data-lang="Rust">x</pre>')).toBe('<pre data-lang="rust">x</pre>')
    expect(cleanPastedHtml("<pre><code class='language-\"><img>'>x</code></pre>")).toBe('<pre>x</pre>')
  })
})

describe('pasted links and tables', () => {
  it('keeps a link title', () => {
    expect(cleanPastedHtml('<p><a href="https://example.com" title="The site" target="_blank">site</a></p>')).toBe('<p><a href="https://example.com" title="The site">site</a></p>')
    expect(paste('<p><a href="https://example.com" title="The site">site</a></p>')).toBe('[site](https://example.com "The site")\n')
  })

  it('keeps centered and right-aligned columns', () => {
    expect(
      cleanPastedHtml(
        '<table><tr><th>A</th><th style="text-align: Right">B</th><th>C</th></tr><tr><td align="center">1</td><td style="text-align:left">2</td><td align="right">3</td></tr><tr><td align="center">4</td><td>5</td><td></td></tr></table>',
      ),
    ).toBe(
      '<table><tr><th style="text-align: center">A</th><th>B</th><th style="text-align: right">C</th></tr><tr><td style="text-align: center">1</td><td>2</td><td style="text-align: right">3</td></tr><tr><td style="text-align: center">4</td><td>5</td><td style="text-align: right"></td></tr></table>',
    )
  })

  it('turns a table that asks for too many cells into text, quickly', () => {
    const huge = `<table><tr><td rowspan="2000" colspan="200">first</td></tr>${'<tr><td>next</td></tr>'.repeat(1999)}</table>`.repeat(20)
    const t0 = performance.now()
    const out = cleanPastedHtml(huge)
    expect(performance.now() - t0).toBeLessThan(1500)
    expect(out).not.toContain('<table')
    expect(out).toContain('<p>first</p><p>next</p>')
    expect(out.length).toBeLessThan(huge.length)
  })

  it('counts the cells a wide row adds to every other row', () => {
    const wide = `<table><tr>${'<td>a</td>'.repeat(200)}</tr>${'<tr><td>b</td></tr>'.repeat(400)}</table>`
    expect(cleanPastedHtml(wide)).not.toContain('<table')
  })

  it('still makes a large honest table', () => {
    const big = `<table>${`<tr>${'<td>x</td>'.repeat(50)}</tr>`.repeat(200)}</table>`
    expect(cleanPastedHtml(big).match(/<t[dh]>/g)).toHaveLength(10_000)
  })
})

describe("the editor's own clipboard", () => {
  const own = (inner: string) => `<p data-pm-slice="1 1 []">${inner}</p>`

  it('comes back as it was', () => {
    for (const html of [
      own('Hi <span data-wikilink="x">x</span>'),
      '<meta charset="utf-8"><ul data-pm-slice="2 2 []"><li><p>One &amp; <strong>two</strong></p><ul><li><p>Deep</p></li></ul></li></ul>',
      '<pre class="h-code" data-lang="ts" data-pm-slice="0 0 []"><code>a &lt; b\n  c</code></pre>',
      '<table data-pm-slice="1 1 []"><tbody><tr><th style="text-align: right"><p>A</p></th></tr><tr><td><p>1<br>2</p></td></tr></tbody></table>',
      own(
        '<a href="https://example.com/a?b=1&amp;c=2" title="T" class="h-link" rel="noopener noreferrer">x</a> <a href="Notes/Plan.md#Next">plan</a> <a href="mailto:a@b.co">m</a> <a href="tel:+15550100">t</a> <a href="obsidian://open?vault=v">o</a>',
      ),
      own('<img src="attachments/Pasted image 1.png" alt="A"><img src="data:image/png;base64,iVBORw0KGgo=" alt="">'),
    ])
      expect(cleanPastedHtml(html)).toBe(html)
  })

  it('loses unsafe addresses, handlers and scripts even when a page claims to be Hatch', () => {
    expect(
      cleanPastedHtml(
        own('<a href="javascript:alert(1)">a</a><a href=" JaVa\nScript:alert(1)">b</a><a href="vbscript:x">c</a><a href="file:///etc/passwd">d</a><a href="data:text/html,<script>x</script>">e</a>'),
      ),
    ).toBe(own('<a>a</a><a>b</a><a>c</a><a>d</a><a>e</a>'))
    expect(cleanPastedHtml(own('<img src="data:image/svg+xml,<svg onload=x>" alt="A" onerror="x()"><img src="file:///C:/x.png"><iframe src="javascript:x"></iframe><script>alert(1)</script>ok'))).toBe(
      own('<img alt="A"><img><iframe></iframe>ok'),
    )
  })

  it('keeps the language of a code block copied between notes', () => {
    expect(pasteRaw('<pre class="h-code" data-lang="ts" data-pm-slice="0 0 []"><code>a</code></pre>')).toBe('```ts\na\n```\n')
  })
})
