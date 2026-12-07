import { describe, expect, it } from 'vitest'
import { SITE_CSP, staticHeaders } from './staticHost.ts'

describe('staticHeaders', () => {
  it('protects every page and keeps hashed files for a year', () => {
    const out = staticHeaders(['index.html', 'site.628786ad6a.css', 'search.json', 'blog/a/index.html', 'photo.3f2a9c1e0b.webp'])
    expect(out.startsWith(`/*\n  Content-Security-Policy: ${SITE_CSP}\n  X-Frame-Options: DENY\n`)).toBe(true)
    expect(out).toContain('/site.628786ad6a.css\n  Cache-Control: public, max-age=31536000, immutable')
    expect(out).toContain('/photo.3f2a9c1e0b.webp\n')
    expect(out).not.toContain('/search.json')
    expect(out).not.toContain('/frames/')
  })

  it('lets demo pages be framed by their own site', () => {
    const out = staticHeaders(['frames/demo-1.html'])
    expect(out).toContain('/frames/*\n  ! Content-Security-Policy\n  ! X-Frame-Options\n')
    expect(out).toContain("frame-ancestors 'self'; base-uri 'self'; form-action 'self'; sandbox allow-scripts allow-forms")
    // Module scripts in the sandbox (no origin) load only with CORS
    expect(out).toContain('X-Frame-Options: SAMEORIGIN\n  Access-Control-Allow-Origin: *')
  })

  it('stays within the 100 rules Cloudflare Pages reads, style sheet and scripts first', () => {
    const images = Array.from({ length: 150 }, (_, i) => `img/p${String(i).padStart(3, '0')}.0123456789.webp`)
    const out = staticHeaders([...images, 'site.aaaaaaaaaa.css', 'mode.bbbbbbbbbb.js'])
    expect(out.split('\n\n')).toHaveLength(100)
    expect(out).toContain('/site.aaaaaaaaaa.css')
    expect(out).toContain('/mode.bbbbbbbbbb.js')
  })

  it('lets Cloudflare Web Analytics load and report when asked', () => {
    const out = staticHeaders(['index.html'], { cloudflareAnalytics: true })
    expect(out).toContain("script-src 'self' https://static.cloudflareinsights.com 'inline-speculation-rules'")
    expect(out).toContain("connect-src 'self' https://cloudflareinsights.com;")
    expect(staticHeaders(['index.html'])).not.toContain('cloudflareinsights')
  })
})
