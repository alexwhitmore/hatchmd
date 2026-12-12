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

  it("names the site's origin in a demo frame's policy, so Safari loads its files", () => {
    const rule = (out: string) => out.split('\n\n').find((b) => b.startsWith('/frames/'))!
    const named = rule(staticHeaders(['frames/demo-1.html'], { origin: 'https://docs.example.com' }))
    for (const d of ['script-src', 'style-src', 'img-src', 'font-src', 'connect-src', 'media-src', 'frame-src']) expect(named).toContain(`${d} 'self' https://docs.example.com`)
    // Navigation and framing stay as they were
    expect(named).toContain("frame-ancestors 'self'; base-uri 'self'; form-action 'self'")
    // Pages outside frames/ keep the plain policy
    expect(staticHeaders(['frames/demo-1.html'], { origin: 'https://docs.example.com' }).split('\n\n')[0]).not.toContain('https://docs.example.com')
    // Anything that isn't a plain origin is left out
    expect(rule(staticHeaders(['frames/demo-1.html'], { origin: 'https://x.com; script-src *' }))).not.toContain('x.com')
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
