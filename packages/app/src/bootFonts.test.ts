import { describe, expect, it } from 'vitest'
import { absoluteSrc } from './bootFonts.ts'

describe('absoluteSrc', () => {
  it('resolves each font url against its stylesheet, keeping the format hints', () => {
    const src = 'url("./files/inter.woff2") format("woff2-variations"), url(files/inter.woff) format("woff")'
    expect(absoluteSrc(src, 'http://localhost:5175/assets/app.css')).toBe(
      'url("http://localhost:5175/assets/files/inter.woff2") format("woff2-variations"), url("http://localhost:5175/assets/files/inter.woff") format("woff")',
    )
  })

  it('leaves absolute urls where they point, including in a packaged app', () => {
    expect(absoluteSrc("url('/assets/a.woff2')", 'file:///Applications/Hatch.app/index.html')).toBe('url("file:///assets/a.woff2")')
    expect(absoluteSrc('url(https://cdn.example/a.woff2)', 'http://localhost/app.css')).toBe('url("https://cdn.example/a.woff2")')
  })
})
