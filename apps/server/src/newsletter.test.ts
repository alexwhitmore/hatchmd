import { describe, expect, it } from 'vitest'
import { inlineStyles, issueEmail } from './newsletter.ts'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

describe('newsletter email', () => {
  it('gives each tag its own style, since mail apps drop style sheets', () => {
    const out = inlineStyles('<blockquote><p><strong>Tip</strong></p><p>Body</p></blockquote><pre><code>x</code></pre><p>a <code>b</code></p>')
    expect(out).toContain('<blockquote style="')
    expect(out).toContain('<p style="margin:0 0 8px"><strong>Tip</strong>')
    // Code in a block takes the block's look, inline code its own
    expect(out).toMatch(/<pre style="[^"]*"><code>x<\/code><\/pre>/)
    expect(out).toMatch(/<p style="[^"]*">a <code style="[^"]*">b<\/code><\/p>/)
  })

  it('styles only what survived the sanitizer', () => {
    const { html } = issueEmail({ title: 'T', subject: 'S', html: '<p style="color:red" onclick="x()">Hi</p><script>bad()</script>', text: 'Hi', url: null, escHtml: esc }).for('https://u')
    expect(html).not.toContain('color:red')
    expect(html).not.toContain('onclick')
    expect(html).not.toContain('<script')
    expect(html).toContain('<p style="margin:0 0 14px">Hi</p>')
  })
})
