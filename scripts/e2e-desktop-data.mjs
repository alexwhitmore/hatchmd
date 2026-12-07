// The desktop app runs a plugin's local commands for real (ctx.local, docs/plans/data-sources.md).
//
// Usage: node scripts/e2e-desktop-data.mjs [--fleet]
//
// Builds nothing: run `pnpm --filter ./apps/desktop build` first. Opens the built app
// with Playwright's Electron driver, a throwaway profile and a throwaway vault, and
// answers the approval dialog from the main process (Playwright can't click native
// dialogs), checking what it showed. On Linux without a screen, run it under xvfb-run.
//
// Default: a small plugin whose command is `uname -s`, so it works on any machine.
// --fleet: examples/fleet with real data (needs tailscale signed in on this computer).
// --shots <dir>: with --fleet, also save the sample dashboard in light and dark, and the real one.

import { mkdtempSync, cpSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(join(ROOT, 'apps/desktop/package.json'))
// The machine's own Playwright (preinstalled, like the Python one the other suites use) and
// the desktop app's Electron, found from apps/desktop rather than listed in package.json
const PLAYWRIGHT = 'playwright'
const ELECTRON = 'electron'
const { _electron } = require(PLAYWRIGHT)
const fleet = process.argv.includes('--fleet')
const shots = process.argv.includes('--shots') ? resolve(process.argv[process.argv.indexOf('--shots') + 1]) : ''

const work = mkdtempSync(join(tmpdir(), 'hatch-desktop-data-'))
const vault = join(work, 'vault')
const profile = join(work, 'profile')
if (fleet) {
  cpSync(join(ROOT, 'examples/fleet'), vault, { recursive: true })
  writeFileSync(join(vault, 'Live.md'), '# Live\n\n```fleet-hosts\nsample: no\nstats: yes\n```\n')
} else {
  mkdirSync(join(vault, '.hatch/plugins/probe'), { recursive: true })
  writeFileSync(
    join(vault, '.hatch/plugins/probe/manifest.json'),
    JSON.stringify({
      id: 'probe',
      name: 'Probe',
      version: '1.0.0',
      main: 'main.js',
      permissions: ['data', 'local', 'site'],
      local: { commands: { os: { run: ['uname', '-s'], description: 'Name the system' } } },
    }),
  )
  writeFileSync(
    join(vault, '.hatch/plugins/probe/main.js'),
    `const OS = \`title: Probe
description: What uname says
keys:
  x:
    type: text
example: |
  x: a
data:
  source: probe/os
  keys:
    os: { type: text }
template: |
  <p class="os">{{#if @data}}{{os}}{{else}}waiting{{/if}}</p>
\`
export default {
  activate(ctx) {
    ctx.subscriptions.push(
      ctx.data.addSource({ name: 'os', async read() { const r = await ctx.local.run('os'); return { os: r.stdout.trim() } } }),
      ctx.site.addComponent({ name: 'probe-os', source: OS }),
    )
  },
}
`,
  )
  writeFileSync(join(vault, 'A.md'), '# Start\n')
  writeFileSync(join(vault, 'Probe.md'), '# Probe\n\n```probe-os\nx: a\n```\n')
}

let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || !detail ? '' : `  [${String(detail).slice(0, 300)}]`}`)
  if (!ok) failed++
}

const app = await _electron.launch({
  // The electron package's binary, which the playwright install doesn't know about
  executablePath: require(ELECTRON),
  // A window nobody is looking at (a test, a screen without a desktop) has its timers held back by Chromium
  args: [join(ROOT, 'apps/desktop'), `--user-data-dir=${profile}`, '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'],
  env: {
    ...process.env,
    HATCH_VAULT: vault,
    HATCH_NO_UPDATES: '1',
    // Screenshot mode opens the app with its store reachable for scripted checks. The
    // capture is put off far beyond this run, which closes the app itself
    HATCH_SCREENSHOT: join(work, 'unused.png'),
    HATCH_SCREENSHOT_DELAY: '600000',
  },
})
try {
  // The approval dialog, answered "Allow", with what it showed kept for the checks
  await app.evaluate(({ dialog }) => {
    globalThis.__shown = []
    dialog.showMessageBox = async (a, b) => {
      const o = b ?? a
      globalThis.__shown.push(`${o.message}\n${o.detail}`)
      return { response: 0 }
    }
  })
  const page = await app.firstWindow()
  await page.waitForFunction(() => globalThis.__hatch?.state?.vault, null, { timeout: 30_000 })
  const id = fleet ? 'fleet' : 'probe'
  const before = await page.evaluate(
    (id) =>
      __hatch.platform.local.run(id, id === 'probe' ? 'os' : 'tailnet', {}).then(
        () => 'ran',
        (e) => e.message,
      ),
    id,
  )
  check('nothing runs before it is allowed', /allow/i.test(before), before)
  const approved = await page.evaluate((id) => __hatch.platform.local.approve(id), id)
  const shown = await app.evaluate(() => globalThis.__shown)
  check('turning it on asks in the desktop dialog', approved === true && shown.length === 1, JSON.stringify(shown))
  check('the dialog lists the command line with the program found', fleet ? /tailscale/.test(shown[0] ?? '') : /\/uname -s/.test(shown[0] ?? ''), shown[0])
  await page.evaluate((id) => __hatch.plugins.setEnabled(id, true), id)
  await page.evaluate((note) => __hatch.open(note), fleet ? 'Live.md' : 'Probe.md')

  if (fleet) {
    await page.waitForSelector('.hb-x-fleet-hosts .row:not(.head), .hb-live-problem', { timeout: 40_000 })
    const problem = await page.locator('.hb-live-problem').allInnerTexts()
    check("a problem reads as Hatch wrote it, without Electron's wrapping", !problem.some((p) => /remote method/.test(p)), problem.join(' | '))
    check('Fleet reads the tailnet', problem.length === 0, problem.join(' | '))
    const rows = await page.locator('.hb-x-fleet-hosts .row:not(.head)').count()
    check('and lists its machines', rows > 0, rows)
    const meters = await page.locator('.hb-x-fleet-hosts .meter').count()
    console.log(`  ${rows} machines, ${meters / 3} with load figures`)
    if (shots) {
      mkdirSync(shots, { recursive: true })
      await page.screenshot({ path: join(shots, 'desktop-live.png') })
      // The sample dashboard, in both themes, for a design review
      await page.evaluate(() => __hatch.open('Fleet.md'))
      await page.waitForSelector('.hb-x-fleet-runners .row', { timeout: 20_000 })
      for (const theme of ['hatch-light', 'hatch-dark']) {
        await page.evaluate((t) => __hatch.setTheme(t), theme)
        await page.waitForTimeout(800)
        await page.screenshot({ path: join(shots, `desktop-sample-${theme}.png`), fullPage: true })
      }
      console.log(`  screenshots in ${shots}`)
    }
  } else {
    await page.waitForFunction(() => /^(Linux|Darwin)/.test(document.querySelector('.hb-x-probe-os .os')?.textContent ?? ''), null, { timeout: 20_000 }).catch(() => {})
    const text = (
      await page
        .locator('.hb-x-probe-os')
        .innerText()
        .catch(() => '')
    ).trim()
    const problem = await page.locator('.hb-live-problem').allInnerTexts()
    check("the component shows the command's output", /^(Linux|Darwin)/.test(text), `${text} ${problem.join(' | ')}`)
    const sneaky = await page.evaluate(() =>
      __hatch.platform.local.run('probe', 'os', { extra: '-a' }).then(
        (r) => r.stdout.trim(),
        (e) => e.message,
      ),
    )
    check('values with no placeholder change nothing', /^(Linux|Darwin)$/.test(sneaky), sneaky)
    const missing = await page.evaluate(() =>
      __hatch.platform.local.run('probe', 'rm', {}).then(
        () => 'ran',
        (e) => e.message,
      ),
    )
    check('a command the manifest does not list refuses', missing !== 'ran', missing)
  }
} finally {
  await app.close().catch(() => {})
  rmSync(work, { recursive: true, force: true })
}
console.log(failed ? `\n${failed} failed` : '\nAll desktop data checks passed')
process.exit(failed ? 1 : 0)
