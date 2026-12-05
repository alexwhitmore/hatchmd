import { ConfigError, loadConfig, SETTINGS } from './config.ts'

/**
 * Checks this environment's server settings without starting the server:
 *
 *   pnpm --filter @hatch/server check-config
 */
try {
  const cfg = loadConfig()
  console.log(`Settings look right. API at ${cfg.url}, sites under ${cfg.sitesHost ?? '(sites off)'}.\n`)
  for (const s of SETTINGS) console.log(`${s.env.padEnd(22)} ${s.what}`)
} catch (e) {
  if (!(e instanceof ConfigError)) throw e
  console.error(e.message)
  process.exitCode = 1
}
