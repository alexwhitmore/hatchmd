/**
 * Hatch's Cloudflare setup, as code (Alchemy, https://alchemy.run). Everything
 * here is on Cloudflare's free plan. See docs/deploy.md, "Cloudflare with
 * Alchemy", for the steps.
 *
 * - The web app is served from Workers static assets at HATCH_APP_HOST. Each
 *   deploy keeps the last 30 days of builds' files (build-web.sh), so a tab
 *   opened before a deploy still loads its own code.
 * - The API (HATCH_API_HOST) and published sites (*.HATCH_SITES_ZONE) go
 *   through Cloudflare's proxy to the server at HATCH_ORIGIN_IPV4 (and
 *   HATCH_ORIGIN_IPV6), for its DDoS cover and WAF.
 * - Both zones get strict TLS (TLS 1.2 or newer), the free managed WAF rules,
 *   a few custom rules for probes, and a rate limit on sign-in. Each ruleset
 *   owns its whole phase on the zone: rules added there by hand are replaced.
 * - Two private R2 buckets: files (HATCH_R2_BUCKET) and backups
 *   (HATCH_BACKUP_BUCKET). Existing ones are taken over, never emptied.
 *
 * Custom site domains (blog.example.com) stay DNS only, pointed at the server,
 * which gets their certificates itself. Proxying them too needs Cloudflare for
 * SaaS, which is a later step.
 *
 * The zones must already be on Cloudflare: this reads them and never creates
 * or deletes one.
 */
import * as Cloudflare from '@alchemy.run/cloudflare'
import * as Alchemy from 'alchemy'
import { adopt } from 'alchemy/AdoptPolicy'
import * as RemovalPolicy from 'alchemy/RemovalPolicy'
import * as Config from 'effect/Config'
import * as Effect from 'effect/Effect'
import * as Option from 'effect/Option'

/** Cloudflare's Free Managed Ruleset, deployed on every plan */
const FREE_MANAGED_RULESET = '77454fe2d30c4220b5701f6fdfb893ba'

/** Sign-in, sign-up, password reset and the second step of sign-in (Better Auth's paths) */
const SIGN_IN_PATHS = [
  '/api/auth/sign-in/email',
  '/api/auth/sign-up/email',
  '/api/auth/request-password-reset',
  '/api/auth/reset-password',
  '/api/auth/two-factor/verify-totp',
  '/api/auth/two-factor/verify-backup-code',
  '/api/auth/two-factor/verify-otp',
]

/** Paths only scanners ask for: Hatch serves none of them */
const PROBES = ['/.env', '/.git', '/wp-admin', '/wp-login', '/xmlrpc.php', '/phpmyadmin', '/cgi-bin', '/.aws', '/server-status']

export default Alchemy.Stack(
  'Hatch',
  { providers: Cloudflare.providers(), state: Alchemy.localState() },
  Effect.gen(function* () {
    const zoneName = yield* Config.String('HATCH_ZONE')
    const appHost = yield* Config.String('HATCH_APP_HOST')
    const apiHost = yield* Config.String('HATCH_API_HOST')
    const sitesZoneName = yield* Config.String('HATCH_SITES_ZONE')
    const ipv4 = yield* Config.String('HATCH_ORIGIN_IPV4')
    const ipv6 = yield* Config.option(Config.String('HATCH_ORIGIN_IPV6'))
    const filesBucket = yield* Config.withDefault(Config.String('HATCH_R2_BUCKET'), 'hatch')
    const backupBucket = yield* Config.withDefault(Config.String('HATCH_BACKUP_BUCKET'), 'hatch-backups')
    // Both zones get their own settings and rulesets, so one zone for both would have each overwrite the other
    if (zoneName === sitesZoneName) return yield* Effect.die(new Error('HATCH_SITES_ZONE must be its own domain, not HATCH_ZONE (docs/deploy.md)'))

    // The custom rules on the app zone cover only Hatch's own hosts, so the zone's other sites keep working as they do
    const zones = [
      { id: 'App', zone: Cloudflare.Zone.Zone.lookup({ name: zoneName }), hosts: `http.host in {"${appHost}" "${apiHost}"}` },
      { id: 'Sites', zone: Cloudflare.Zone.Zone.lookup({ name: sitesZoneName }), hosts: 'true' },
    ]

    for (const { id, zone, hosts } of zones) {
      // TLS all the way to the server, nothing older than TLS 1.2. Plain HTTP still reaches Caddy, which renews its
      // certificates over it (HTTP-01) and sends everything else to HTTPS itself.
      for (const [setting, value] of [
        ['ssl', 'strict'],
        ['automatic_https_rewrites', 'on'],
        ['min_tls_version', '1.2'],
        ['tls_1_3', 'on'],
      ] as const)
        yield* Cloudflare.Zone.Setting(`${id}-${setting}`, { zoneId: zone.zoneId, settingId: setting, value })

      // Cloudflare's own rules for known attacks
      yield* Cloudflare.Ruleset.Ruleset(`${id}-Managed`, {
        zone,
        phase: 'http_request_firewall_managed',
        rules: [{ description: 'Cloudflare Free Managed Ruleset', expression: 'true', action: 'execute', actionParameters: { id: FREE_MANAGED_RULESET } }],
      })
      // Scanners and methods Hatch never answers (the free plan allows five custom rules)
      yield* Cloudflare.Ruleset.Ruleset(`${id}-Custom`, {
        zone,
        phase: 'http_request_firewall_custom',
        rules: [
          { description: 'Block scanner probes', expression: `${hosts} and (${PROBES.map((p) => `starts_with(lower(http.request.uri.path), "${p}")`).join(' or ')})`, action: 'block' },
          { description: 'Block methods Hatch never uses', expression: `${hosts} and not http.request.method in {"GET" "HEAD" "POST" "PUT" "PATCH" "DELETE" "OPTIONS"}`, action: 'block' },
        ],
      })
    }

    const [app, sites] = zones as [(typeof zones)[number], (typeof zones)[number]]

    // Sign-in, sign-up, password reset and the second step: on top of the server's own limits, a burst from one
    // address stops at the edge. The free plan allows one rule, counted over 10 seconds, matching on the path only.
    // These paths exist only on the API, and SCIM and the rest of /api/auth/ stay out of it.
    yield* Cloudflare.Ruleset.Ruleset('App-RateLimit', {
      zone: app.zone,
      phase: 'http_ratelimit',
      rules: [
        {
          description: 'Sign-in bursts',
          expression: `http.request.uri.path in {${SIGN_IN_PATHS.map((p) => `"${p}"`).join(' ')}}`,
          action: 'block',
          ratelimit: { characteristics: ['ip.src', 'cf.colo.id'], period: 10, requestsPerPeriod: 20, mitigationTimeout: 10 },
        },
      ],
    })

    // The server, behind the proxy. Records made by hand for these names are taken over.
    const origin = (name: string, zoneId: typeof app.zone.zoneId, key: string) => [
      Cloudflare.DNS.Record(`${key}-A`, { zoneId, name, type: 'A', content: ipv4, proxied: true }).pipe(adopt(true)),
      ...Option.match(ipv6, { onNone: () => [], onSome: (v6) => [Cloudflare.DNS.Record(`${key}-AAAA`, { zoneId, name, type: 'AAAA', content: v6, proxied: true }).pipe(adopt(true))] }),
    ]
    for (const record of [...origin(apiHost, app.zone.zoneId, 'Api'), ...origin(`*.${sitesZoneName}`, sites.zone.zoneId, 'Sites')]) yield* record

    // The web app: this build plus the last 30 days of earlier builds' files (build-web.sh makes the folder). A
    // missing file gets a 404 from web-worker.ts, never the app's page. No Workers Logs: visitors' requests aren't kept.
    const web = yield* Cloudflare.Worker('Web', {
      main: './web-worker.ts',
      assets: { directory: './.web', htmlHandling: 'none', notFoundHandling: 'single-page-application' },
      observability: { enabled: false },
      domain: appHost,
      workersDev: false,
    })

    // Private buckets for files and backups. Taken over if they exist, and kept if this stack is ever destroyed.
    yield* Cloudflare.R2.Bucket('Files', { name: filesBucket }).pipe(adopt(true), RemovalPolicy.retain())
    yield* Cloudflare.R2.Bucket('Backups', { name: backupBucket }).pipe(adopt(true), RemovalPolicy.retain())

    return { app: web.url }
  }),
)
