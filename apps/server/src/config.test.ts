import { describe, expect, it } from 'vitest'
import { ConfigError, loadConfig } from './config.ts'

describe('server settings', () => {
  it('fill in local defaults', () => {
    expect(loadConfig({})).toMatchObject({ port: 8787, url: 'http://localhost:8787', dbPath: './data/hatch.db', trustProxy: false, sitesHost: undefined })
  })

  it('list every problem at once', () => {
    const run = () => loadConfig({ PORT: 'eighty', HATCH_ORIGINS: 'app.example.com', HATCH_MAIL: 'resend', STRIPE_SECRET_KEY: 'sk_live', HATCH_MAX_SITES: 'lots', HATCH_TRUST_PROXY: 'yes' })
    expect(run).toThrow(ConfigError)
    const message = (() => {
      try {
        run()
        return ''
      } catch (e) {
        return (e as Error).message
      }
    })()
    for (const name of ['PORT', 'HATCH_ORIGINS', 'HATCH_MAIL_KEY', 'STRIPE_WEBHOOK_SECRET', 'HATCH_MAX_SITES', 'HATCH_TRUST_PROXY']) expect(message).toContain(name)
  })

  it('keep sites off the API host, so they cannot read its cookies', () => {
    expect(() => loadConfig({ HATCH_URL: 'https://api.example.com', HATCH_SITES_HOST: 'api.example.com' })).toThrow(/must differ/)
    expect(loadConfig({ HATCH_URL: 'https://api.example.com', HATCH_SITES_HOST: 'example.site' }).sitesHost).toBe('example.site')
  })

  it('never use a fake DNS file in production', () => {
    expect(loadConfig({ HATCH_DNS_FILE: 'dns.json' }).dnsFile).toBe('dns.json')
    expect(loadConfig({ HATCH_DNS_FILE: 'dns.json', NODE_ENV: 'production' }).dnsFile).toBeUndefined()
  })
})
