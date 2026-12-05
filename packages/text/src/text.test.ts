import { describe, expect, it } from 'vitest'
import { diffLines, diffWords, emailHtml, foldDiff, htmlToText, markdownToHtml, markdownToText, PLAIN_HOOKS } from './index.ts'

describe('diff', () => {
  it('diffs lines and folds unchanged runs', () => {
    const a = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n')
    const b = a.replace('line 10', 'line ten')
    const d = diffLines(a, b)
    expect(d.filter((l) => l.kind === 'del').map((l) => l.text)).toEqual(['line 10'])
    expect(d.filter((l) => l.kind === 'add').map((l) => l.text)).toEqual(['line ten'])
    expect(foldDiff(d, 2)[0]).toEqual({ kind: 'fold', count: 8 })
  })

  it('diffs words inside a line', () => {
    expect(diffWords('the cabin roof', 'the cabin porch')).toEqual([
      { kind: 'same', text: 'the cabin ' },
      { kind: 'del', text: 'roof' },
      { kind: 'add', text: 'porch' },
    ])
  })
})

describe('markdownToText', () => {
  it('keeps the words and drops the syntax', () => {
    const md =
      '---\ntags: [a]\n---\n# Cabin\n\nSee **the** [[Projects/Porch plan|porch]] and [docs](https://x.y).\n\n- [x] roof\n- walls\n\n> [!note] Tip\n> Use <b>cedar</b>\n\n| a | b |\n|---|---|\n| 1 | 2 |\n'
    expect(markdownToText(md)).toBe('Cabin\n\nSee the porch and docs.\n\n- [x] roof\n- walls\n\nUse cedar\n\na | b\n1 | 2')
  })

  it('names a wikilink by its note, not its path', () => {
    expect(markdownToText('Read [[Projects/Cabin#Roof]]')).toBe('Read Cabin')
  })
})

describe('markdownToHtml', () => {
  it('shows an API endpoint as a method badge and its path', () => {
    expect(markdownToHtml('```http\nDELETE /v1/keys/{id}\n```').html).toContain('<p class="hb-endpoint"><span class="api-method m-delete">DELETE</span><code>/v1/keys/{id}</code></p>')
    expect(markdownToHtml('```http\nGET /a\nHost: x\n```').html).toContain('<pre data-lang="http">')
  })
  it('renders without fetching anything by default', () => {
    const { html, headings } = markdownToHtml('# Hi\n\n![x](https://evil.example/p.png) [[Other]] $a^2$')
    expect(headings).toEqual([{ level: 1, text: 'Hi', id: 'hi' }])
    expect(html).not.toContain('<img')
    expect(html).toContain('<span class="unpublished">Other</span>')
    expect(html).toContain('<code class="math">a^2</code>')
  })

  it('shows a link label written as code as code, escaped', () => {
    expect(markdownToHtml('[[Other|`use cache`]] and [[Other|`<b>`]]').html).toContain(
      '<span class="unpublished"><code>use cache</code></span> and <span class="unpublished"><code>&lt;b&gt;</code></span>',
    )
  })

  it('keeps inline HTML elements whole, with what is between their tags inside', () => {
    const { html } = markdownToHtml('Press <kbd>Ctrl</kbd>, 2<sup>27</sup> rows, <a href="https://x.y">the **docs**</a>, <a href="javascript:x">bad</a>.')
    expect(html).toContain('Press <kbd>Ctrl</kbd>, 2<sup>27</sup> rows, <a href="https://x.y" rel="noopener nofollow">the <strong>docs</strong></a>, <a rel="noopener nofollow">bad</a>.')
  })

  it('tabs with the same names switch together', () => {
    const tabs = '````tabs\ntab: A\none\n\ntab: B\ntwo\n````'
    const { html } = markdownToHtml(`${tabs}\n\n${tabs}`)
    expect(html.match(/data-hb-sync="A\|B"/g)).toHaveLength(2)
  })

  it('every tab’s headings are in the page’s contents, for the script to show the open tab’s', () => {
    const { headings } = markdownToHtml('# Page\n\n````tabs\ntab: A\n## In A\n\ntab: B\n## In B\n````\n\n## After')
    expect(headings.map((x) => x.text)).toEqual(['Page', 'In A', 'In B', 'After'])
  })

  it('pictures on one line sit in a row; with words beside them they stay a paragraph', () => {
    expect(markdownToHtml('![a](https://x.y/a.png) ![b](https://x.y/b.png)').html).toMatch(/^<p class="images">/)
    expect(markdownToHtml('See ![a](https://x.y/a.png) ![b](https://x.y/b.png)').html).toMatch(/^<p>See/)
  })

  it('pairs tags written side by side, each with its own close', () => {
    // Character references show as their characters, a bare & is escaped, and code keeps them as written
    expect(markdownToHtml('a&nbsp;b &copy; &#8212; &#x2014; & AT&T `&copy;`').html).toContain('a&nbsp;b &copy; &#8212; &#x2014; &amp; AT&amp;T <code>&amp;copy;</code>')
    // A note can't plant the inside marker in an attribute and break out of it
    const planted = markdownToHtml('x <abbr title="\u{E000}hb-inside\u{E000}">[t](<http://x/ onmouseover=alert(1) y=>)</abbr>').html
    expect(planted).not.toMatch(/<abbr[^>]*onmouseover/)
    expect(planted).not.toMatch(/title="[^"]*<a /)
    // An unfinished attribute in a block's open tag can't swallow the inside either
    const swallowed = markdownToHtml('<div><a title=\n\n[a](<https://e.com/ onmouseover=alert(1) x>)\n\n</div>').html
    expect(swallowed).not.toMatch(/<a\s(?:[^>"]|"[^"]*")*\sonmouseover=/)
    expect(swallowed).toContain('>a</a>')
    // A note name with a colon and spaces is still a note, not a scheme
    expect(markdownToHtml('[x](<Meeting notes: Q3.md>)').html).not.toContain('href="#"')
    // Control characters before or inside a scheme don't turn a javascript: link into a vault link
    expect(markdownToHtml('[x](<java\tscript:alert(1)>)').html).not.toContain('javascript')
    expect(markdownToHtml('Use <span class="a">`x()`</span><span class="b">`y()`</span> here.').html).toContain('Use <span><code>x()</code></span><span><code>y()</code></span> here.')
  })

  it('a picture in an HTML block points at the site’s copy of it', () => {
    const { html } = markdownToHtml('<a href="https://x.y">\n  <img src="assets/logo.svg" alt="Logo">\n  <img src="gone.png" alt="">\n</a>', {
      ...PLAIN_HOOKS,
      asset: (s) => (s === 'assets/logo.svg' ? 'assets/logo.1a2b.svg' : null),
    })
    expect(html).toContain('<img src="assets/logo.1a2b.svg" alt="Logo">')
    expect(html).toContain('<img src="gone.png" alt="">')
  })

  it('reads a details block with Markdown and blank lines inside as one element', () => {
    const { html } = markdownToHtml('<details>\n<summary>More</summary>\n\nBody with *words*.\n\n</details>\n\nAfter.')
    expect(html).toMatch(/^<details>\s*<summary>More<\/summary><p>Body with <em>words<\/em>\.<\/p><\/details>\s*<p>After\.<\/p>$/)
  })

  it('lists footnotes at the end, numbered in order, each linked from its mark', () => {
    const { html } = markdownToHtml('A[^b] and B[^1].\n\n[^b]: First **note**.\n[^1]: Second.\n')
    expect(html).toContain('A<sup class="fn"><a href="#fn-b">1</a></sup> and B<sup class="fn"><a href="#fn-1">2</a></sup>.')
    expect(html).toContain('<section class="footnotes" aria-label="Notes"><ol><li id="fn-b">First <strong>note</strong>.</li><li id="fn-1">Second.</li></ol></section>')
  })

  it('shows a picture in one mode only, by GitHub’s #gh-dark-mode-only', () => {
    const { html } = markdownToHtml('![a](https://x.y/a.png#gh-dark-mode-only)', { remoteImages: 'show' } as never)
    expect(html).toContain('class="only-dark"')
    expect(html).not.toContain('#gh-dark')
  })

  it('places centered and right pictures with a class, next to the light/dark one', () => {
    const { html } = markdownToHtml('![Map|center|300](https://x.y/a.png#gh-dark-mode-only) ![center](https://x.y/b.png)', { remoteImages: 'show' } as never)
    expect(html).toContain('alt="Map" width="300" class="only-dark align-center"')
    expect(html).toContain('alt="center" loading')
  })

  it('marks lines, diff rows and Shiki notation, and numbers lines on request', () => {
    const { html } = markdownToHtml('```ts app.ts {1}\nconst a = 1\nconst b = 2 // [!code ++]\n```\n\n```diff\n+ x\n- y\n```\n\n```js lines\nz\n```')
    expect(html).toContain('<span class="line hl"><span class="tok-keyword">const</span> a = <span class="tok-number">1</span>\n</span><span class="line add">')
    expect(html).not.toContain('[!code')
    expect(html).toContain('<span class="line add"><span class="tok-string">+ x</span>\n</span><span class="line del">')
    expect(html).toContain('<pre data-lang="js" class="numbered"><code class="language-js"><span class="line">z\n</span></code></pre>')
  })

  it('a notation comment alone on its line marks the next line, and :N marks N lines', () => {
    const { html } = markdownToHtml('```json\n{\n  // [!code ++]\n  "type": "module"\n}\n```\n\n```js\na // [!code --:2]\nb\nc\n```')
    expect(html).toContain('<span class="line">{\n</span><span class="line add">')
    expect(html).not.toContain('<span class="line add">  \n</span>')
    expect(html.match(/class="line del"/g)).toHaveLength(2)
  })

  it('sanitizes raw HTML', () => {
    expect(markdownToHtml('<script>alert(1)</script>\n\n<a href="javascript:x">y</a>').html).not.toMatch(/script|javascript/)
  })
})

describe('email', () => {
  it('makes links absolute and drops anchors and the title', () => {
    const html = emailHtml('<h1 id="t">T</h1><h2 id="a"><a class="anchor" href="#a">#</a>A</h2><p><a href="/b/">b</a></p>', 'https://me.example/post/')
    expect(html).toBe('<h2 id="a">A</h2><p><a href="https://me.example/b/">b</a></p>')
    expect(htmlToText(html)).toBe('A\n\nb (https://me.example/b/)')
  })
})
