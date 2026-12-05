// Hatch's "one way to do it" rules: where a feature has a house helper, raw
// calls to the thing it wraps fail lint, so every module looks the same.
// Each rule names the helper to use instead. Tests may use the raw calls.

/** @type {{ code: string, files: RegExp, pattern: RegExp, message: string }[]} */
const RULES = [
  {
    code: 'hatch/use-clock',
    files: /^apps\/server\/src\/(?!clock\.ts$).*(?<!\.test)\.ts$/,
    pattern: /\bDate\.now\b/g,
    message: 'Use clock.now() from clock.ts, so tests can move time.',
  },
  {
    code: 'hatch/use-config',
    files: /^apps\/server\/src\/(?!config\.ts$).*(?<!\.test)\.ts$/,
    pattern: /\bprocess\.env\b/g,
    message: 'Read settings from config() in config.ts, where they are checked at start-up. Add new ones there.',
  },
  {
    code: 'hatch/use-schedule',
    files: /^apps\/server\/src\/(?!schedule\.ts$).*(?<!\.test)\.ts$/,
    pattern: /\bsetInterval\(/g,
    message: "Add timed work with ctx.schedule.every(...) from schedule.ts, so it's logged, reported and runnable in tests.",
  },
  {
    code: 'hatch/use-body',
    files: /^apps\/server\/src\/(?!api\.ts$).*(?<!\.test)\.ts$/,
    pattern: /\.req\.json\(/g,
    message: 'Mount the route with api(app, routes.x, ...) from api.ts, which reads the body against the contract in @hatch/api.',
  },
  {
    code: 'hatch/client-ip',
    // app.ts reads the header only to tell a proxied request from Caddy's own (the /tls/ask check)
    files: /^apps\/server\/src\/(?!mail\.ts$|app\.ts$).*(?<!\.test)\.ts$/,
    pattern: /x-forwarded-for/gi,
    message: "Use clientIp(c) from mail.ts. Anyone can send X-Forwarded-For, and clientIp only trusts it behind Hatch's own proxy.",
  },
  {
    code: 'hatch/visible-viewport',
    // Code that places menus, popups and tooltips. viewport.ts is the one place that reads the window
    files: /^packages\/(editor|plugins|plugin-api|ui-dom)\/src\/(?!viewport\.ts$).*(?<!\.test)\.tsx?$/,
    pattern: /\binner(Width|Height)\b/g,
    message: 'Place floating things with visibleViewport() from @hatch/ui-dom. It leaves out the notch, the home bar and the on-screen keyboard, which innerWidth and innerHeight include.',
  },
  {
    code: 'hatch/strict-tables',
    files: /^apps\/server\/src\/.*(?<!\.test)\.ts$/,
    // A create table whose closing parenthesis isn't followed by `strict`. Older tables are in the lint baseline
    pattern: /\bcreate table\b[^;`]*\)(?!\s*strict\b)(?=\s*[;`'"])/gi,
    message: 'End new tables with `strict`, so SQLite refuses a value of the wrong type instead of storing it: create table x (...) strict',
  },
  {
    code: 'hatch/effect-copies-ref',
    // An effect whose whole body copies a value into a ref
    files: /^packages\/[\w-]+\/src\/.*(?<!\.test)\.tsx?$/,
    pattern: /\buse(?:Layout)?Effect\(\(\) => \{\s*\w+\.current = [^\n;]+;?\s*\}, \[/g,
    message: 'Assign the ref while rendering (`onFitRef.current = onFit`). An effect leaves it out of date until after paint..',
  },
  {
    code: 'hatch/effect-sets-state',
    // An effect whose whole body sets state, maybe behind one if: the next frame redraws with what this one should have had
    files: /^packages\/[\w-]+\/src\/.*(?<!\.test)\.tsx?$/,
    pattern: /\buse(?:Layout)?Effect\(\(\) => (?:\{\s*(?:if \([^\n]*\) )?set(?!Ref\b)[A-Z]\w*\([^\n]*\s*\}|set(?!Ref\b)[A-Z]\w*\([^\n]*), \[/g,
    message:
      'This effect only sets state, so the screen draws a frame with the old value first. Compute it while rendering, reset it with useResetOn or useDraft from hooks.ts, or set it in the event that caused the change..',
  },
  {
    code: 'hatch/use-select',
    // App code, and the non-React controls in ui-dom. Published pages and server pages keep native <select>: they work without JavaScript
    files: /^packages\/(app|ui-dom|plugins)\/src\/.*(?<!\.test)\.(tsx?|mjs)$/,
    pattern: /<select\b|createElement\(\s*['"]select['"]/g,
    message: "Use <Select> from components/Select.tsx. A native <select> opens the operating system's list, which doesn't match Hatch or its keyboard behavior.",
  },
]

/** @param {string} file */
export function conventionsApply(file) {
  return RULES.some((r) => r.files.test(file))
}

/**
 * @param {string} file
 * @param {string} text
 */
export function conventionDiagnostics(file, text) {
  /** @type {{ code: string, message: string, severity: string, filename: string, line: number, column: number }[]} */
  const out = []
  for (const r of RULES) {
    if (!r.files.test(file)) continue
    for (const m of text.matchAll(r.pattern)) {
      const at = m.index ?? 0
      const before = text.slice(0, at)
      out.push({ code: r.code, message: r.message, severity: 'error', filename: file, line: before.split('\n').length, column: at - before.lastIndexOf('\n') })
    }
  }
  return out
}
