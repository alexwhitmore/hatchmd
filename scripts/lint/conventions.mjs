// Hatch's "one way to do it" rules: where a feature has a house helper, raw
// calls to the thing it wraps fail lint, so every module looks the same.
// Each rule names the helper to use instead. Tests may use the raw calls.

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/** Hatch's own interactive UI code (excludes static published sites, server pages, shadcn registry and tests) */
const UI_FILES = /^(?:packages\/(?:app|ui-dom|plugins|editor)\/src|apps\/(?:web|desktop|mobile|team|wiki)\/src)\/.*(?<!\.test)\.(?:tsx?|mjs)$/
/** Files that legitimately define or render non-icon SVGs (the Icon component itself, slide covers, PDF rasterizer) */
const SVG_ALLOWED_FILES = new Set(['packages/app/src/components/Icon.tsx', 'packages/app/src/galleryDecks.ts', 'packages/app/src/export/draw.ts'])

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/gm
const EXTERNAL_ICON_LIB =
  /^(?:lucide-react|lucide-static|react-icons(?:\/.*)?|@heroicons\/.*|@tabler\/icons.*|@radix-ui\/react-icons|phosphor-react|@phosphor-icons\/.*|@fortawesome\/.*|feather-icons)$/
const EXTERNAL_UI_LIB =
  /^(?:@radix-ui\/(?!react-icons$).*|radix-ui|@headlessui\/.*|@base-ui\/.*|@base-ui-components\/.*|@ark-ui\/.*|@ariakit\/.*|react-aria|react-aria-components|@react-aria\/.*|@mui\/.*|@chakra-ui\/.*|@mantine\/.*|antd(?:\/.*)?|primereact(?:\/.*)?|semantic-ui-react|react-bootstrap(?:\/.*)?|flowbite-react|daisyui|cmdk|vaul|sonner|react-day-picker|shadcn(?:\/.*)?|(?:@|~)\/components\/ui(?:\/.*)?|(?:\.\.?\/)+components\/ui(?:\/.*)?)$/

/** @type {Set<string> | null} */
let iconNames = null
/** Every Lucide icon name mapped in `@hatch/icons` (`packages/icons/src/icons.ts`) */
function knownIcons() {
  if (iconNames) return iconNames
  const src = readFileSync(resolve(import.meta.dirname, '../../packages/icons/src/icons.ts'), 'utf8')
  const names = new Set()
  for (const m of src.matchAll(/^\s+(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*:/gm)) {
    const name = m[1] ?? m[2] ?? m[3]
    if (name) names.add(name)
  }
  iconNames = names
  return names
}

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
    // App code, apps built on Hatch, editor and ui-dom. Published pages and server pages keep native <select>: they work without JavaScript
    files: UI_FILES,
    pattern: /<select\b|createElement\(\s*['"]select['"]/g,
    message: "Use <Select> from components/Select.tsx (docs/design-rules.md, Controls). A native <select> opens the operating system's list, which doesn't match Hatch or its keyboard behavior.",
  },
]

/** Blank out JS/TS comments while keeping line and column offsets intact */
function blankComments(/** @type {string} */ text) {
  return text.replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`\\])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '))
}

/**
 * Scan from the end of a `<Tag` match to its closing `>` outside `{...}` expressions
 * @param {string} text
 * @param {number} start
 */
function tagSlice(text, start) {
  let i = start
  let depth = 0
  let quote = ''
  for (; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === '\\') {
        i++
        continue
      }
      if (c === quote) quote = ''
      continue
    }
    if (c === '"' || c === "'" || c === '`') {
      quote = c
    } else if (c === '{') {
      depth++
    } else if (c === '}') {
      depth = Math.max(0, depth - 1)
    } else if (c === '>' && depth === 0 && text[i - 1] !== '=') {
      return text.slice(start, i + 1)
    }
  }
  return text.slice(start)
}

/** @param {string} file */
export function conventionsApply(file) {
  return UI_FILES.test(file) || RULES.some((r) => r.files.test(file))
}

/**
 * @param {string} file
 * @param {string} text
 */
export function conventionDiagnostics(file, text) {
  /** @type {{ code: string, message: string, severity: string, filename: string, line: number, column: number }[]} */
  const out = []
  const report = (/** @type {number} */ at, /** @type {string} */ code, /** @type {string} */ message) => {
    const before = text.slice(0, at)
    out.push({ code, message, severity: 'error', filename: file, line: before.split('\n').length, column: at - before.lastIndexOf('\n') })
  }

  for (const r of RULES) {
    if (!r.files.test(file)) continue
    const source = r.code === 'hatch/use-select' ? blankComments(text) : text
    for (const m of source.matchAll(r.pattern)) {
      report(m.index ?? 0, r.code, r.message)
    }
  }

  if (UI_FILES.test(file)) {
    const code = blankComments(text)

    // External UI component libraries and icon libraries
    for (const m of code.matchAll(IMPORT)) {
      const spec = m[2]
      const at = (m.index ?? 0) + m[0].indexOf(spec)
      if (EXTERNAL_ICON_LIB.test(spec)) {
        report(
          at,
          'hatch/use-icon',
          `Don't import icons from \`${spec}\` (AGENTS.md, Icons). Use <Icon name="..." /> from components/Icon.tsx (or iconSvg from @hatch/icons), adding new Lucide icons in scripts/icons.map.json and running scripts/build-icons.py.`,
        )
      } else if (EXTERNAL_UI_LIB.test(spec)) {
        report(
          at,
          'hatch/no-external-ui',
          `Don't import UI components from \`${spec}\` in Hatch app code (docs/design-rules.md, Never: One-off controls). Use Hatch's shared controls from components/ui.tsx, components/Select.tsx, components/DatePicker.tsx, or @hatch/ui-dom.`,
        )
      }
    }

    // Native date/time inputs
    for (const m of code.matchAll(/<input\b/g)) {
      const at = m.index ?? 0
      const attrs = tagSlice(code, at + m[0].length)
      const typeMatch = /\btype\s*=\s*(?:\{\s*)?['"](date|datetime-local|time|month|week)['"]/.exec(attrs)
      if (typeMatch) {
        report(
          at,
          'hatch/use-date-picker',
          `Don't use native <input type="${typeMatch[1]}"> (docs/design-rules.md, Controls). Use <DatePicker> from components/DatePicker.tsx so date selection matches Hatch across browsers.`,
        )
      }
    }
    for (const m of code.matchAll(/(?:\.type\s*=\s*|setAttribute\(\s*['"]type['"]\s*,\s*)['"](date|datetime-local|time|month|week)['"]/g)) {
      report(
        m.index ?? 0,
        'hatch/use-date-picker',
        `Don't use native input type "${m[1]}" (docs/design-rules.md, Controls). Use <DatePicker> from components/DatePicker.tsx so date selection matches Hatch across browsers.`,
      )
    }

    // A button that copies the shared button's class instead of using it: it drifts from Button's
    // focus ring, sizes, loading state, tooltip and hotkey the next time Button changes
    if (file.endsWith('.tsx') && !file.endsWith('components/ui.tsx')) {
      for (const m of code.matchAll(/<button\b/g)) {
        const at = m.index ?? 0
        const cls = /\bclassName\s*=\s*(?:\{\s*)?(['"`])([^'"`]*)\1/.exec(tagSlice(code, at + m[0].length))
        const own = cls && /(?:^|\s)(h-btn|h-icon-btn)(?=\s|$)/.exec(cls[2])
        if (own) {
          report(
            at,
            'hatch/use-button',
            `Use <${own[1] === 'h-btn' ? 'Button' : 'IconButton'}> from components/ui.tsx instead of a <button> with the ${own[1]} class (docs/design-rules.md, Never: One-off controls). It keeps the shared focus ring, sizes, tooltip and hotkey.`,
          )
        }
      }
    }

    // Browser title tooltips (iframes use title as their accessible name, not a tooltip)
    if (file.endsWith('.tsx')) {
      for (const m of code.matchAll(/<([a-z][a-z0-9]*|Button|IconButton)\b/g)) {
        if (m[1] === 'iframe') continue
        const at = m.index ?? 0
        const attrs = tagSlice(code, at + m[0].length)
        if (/[\s\n]title\s*=/.test(attrs)) {
          report(
            at,
            'hatch/no-title-tooltip',
            "Don't use the browser's title tooltip (docs/design-rules.md, Controls: Tooltips). Use data-tip, aria-label on .h-icon-btn / .h-swatch, or the tooltip prop on Button and IconButton.",
          )
        }
      }
    }
    for (const m of code.matchAll(/\.setAttribute\(\s*['"]title['"]/g)) {
      report(m.index ?? 0, 'hatch/no-title-tooltip', "Don't set a browser title tooltip (docs/design-rules.md, Controls: Tooltips). Use data-tip or aria-label so Hatch's tooltip shows instead.")
    }

    // Inline <svg> outside Icon.tsx (and known non-icon graphic modules)
    if (!SVG_ALLOWED_FILES.has(file)) {
      for (const m of code.matchAll(/<svg\b/g)) {
        report(
          m.index ?? 0,
          'hatch/use-icon',
          'Use <Icon name="..." /> from components/Icon.tsx (or iconSvg from @hatch/icons) instead of inline <svg> (AGENTS.md, Icons). Add new Lucide icons in scripts/icons.map.json and run scripts/build-icons.py.',
        )
      }
    }

    // Literal <Icon name="..." /> must be a real icon in @hatch/icons
    const icons = knownIcons()
    for (const m of code.matchAll(/<Icon\b/g)) {
      const at = m.index ?? 0
      const attrs = tagSlice(code, at + m[0].length)
      const nameMatch = /\bname\s*=\s*(?:\{\s*)?['"]([^'"]+)['"]/.exec(attrs)
      if (nameMatch && !icons.has(nameMatch[1])) {
        report(
          at,
          'hatch/use-icon',
          `Icon \`${nameMatch[1]}\` isn't in @hatch/icons (AGENTS.md, Icons). Pick an existing Lucide icon from packages/icons/src/icons.ts, or add it to scripts/icons.map.json and run scripts/build-icons.py.`,
        )
      }
    }
  }

  return out
}
