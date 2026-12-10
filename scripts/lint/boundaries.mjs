// Package boundaries. Hatch's packages are building blocks that get sold and
// reused on their own, so what each one may import is part of its design:
//
// - A package imports another only by its name (`@hatch/vault`), and only one
//   it lists in its package.json. Never by a path into another package's
//   folder, which hides the dependency and drags the whole package along.
// - Nothing but an app imports `@hatch/app`, and no package imports an app.
// - Packages that run on the server or with no DOM (the content store,
//   publishing, sync, the AI and MCP tools, the server itself) never import
//   the editor or other UI packages.
// - Packages that promise no DOM at all (their guides used to say so) never
//   touch browser globals like `document` or `window`, so they run in Node,
//   workers and the server unchanged (hatch/no-dom).
//
// Tests may reach into another package's source by path, to build fixtures.
// So may build configs, which run in Node before anything is bundled.

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, normalize, relative } from 'node:path'

const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
// Tests and test helpers. Build configs run in Node before anything is bundled,
// so they load a package's plugin file by path.
const EXEMPT = /\.test\.(ts|tsx|mts|js|mjs)$|(^|\/)testing\.ts$|(^|\/)vite\.config\.ts$|(^|\/)vitest\.oracle\.config\.ts$/

/** Packages that must stay free of UI, so they run in a server, a worker or the CLI */
const HEADLESS = new Set(['account', 'ai', 'bases', 'errors', 'git-backup', 'import', 'markdown', 'mcp', 'net', 'publish', 'routines', 'runner', 'sync', 'vault', 'yaml', 'server'])
/** Packages that promise no third-party dependencies (their guides and READMEs say so). They run everywhere */
const NO_DEPS = new Set(['api', 'errors', 'import', 'markdown'])
/** Packages with no DOM at all: no browser globals, even behind a check */
const NO_DOM = new Set(['bases', 'canvas', 'highlight', 'markdown', 'openapi', 'team-model', 'text', 'yaml'])
// Not after a dot (a property) and not a method or key of the same name
const DOM_GLOBAL = /(?<![.\w$#])(document|window|navigator|localStorage|sessionStorage|HTMLElement|DOMParser|customElements|requestAnimationFrame)\b(?!\s*:)(?!\s*\([^)]*\)\s*[:{])/g
/** UI packages a headless one may never import */
const UI = new Set(['app', 'editor', 'ui-dom', 'icons', 'plugins', 'plugin-api', 'live'])

/** @param {string} file  repo-relative, forward slashes */
function owner(file) {
  const m = /^(packages|apps)\/([^/]+)\//.exec(file)
  return m ? { kind: m[1], name: m[2], dir: `${m[1]}/${m[2]}` } : null
}

/** @type {Map<string, { name: string, deps: Set<string> }>} */
const manifests = new Map()
/** @param {string} dir */
function manifest(dir) {
  let m = manifests.get(dir)
  if (!m) {
    const path = join(dir, 'package.json')
    /** @type {{ name?: string, dependencies?: object, devDependencies?: object, peerDependencies?: object }} */
    const json = existsSync(path) ? /** @type {never} */ (JSON.parse(readFileSync(path, 'utf8'))) : {}
    m = { name: json.name ?? '', deps: new Set(Object.keys({ ...json.dependencies, ...json.devDependencies, ...json.peerDependencies })) }
    manifests.set(dir, m)
  }
  return m
}

/** @param {string} file */
export function boundariesApply(file) {
  return CODE.test(file) && owner(file) !== null && !/(^|\/)(node_modules|dist)\//.test(file)
}

const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/gm

/**
 * @param {string} file  repo-relative, forward slashes
 * @param {string} text
 */
export function boundaryDiagnostics(file, text) {
  const own = owner(file)
  if (!own) return []
  const { name: self, deps } = manifest(own.dir)
  const exempt = EXEMPT.test(file)
  /** @type {{ code: string, message: string, severity: string, filename: string, line: number, column: number }[]} */
  const out = []
  const report = (/** @type {number} */ at, /** @type {string} */ code, /** @type {string} */ message) => {
    const before = text.slice(0, at)
    out.push({ code, message, severity: 'error', filename: file, line: before.split('\n').length, column: at - before.lastIndexOf('\n') })
  }
  // Comments can name packages ("never import @hatch/app here"). Blank them, keeping offsets for line numbers
  const code = text.replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`\\])\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, ' '))
  if (!exempt && own.kind === 'packages' && NO_DOM.has(own.name)) {
    // Strings and template text can name these words ("window" in a sentence), so blank them too
    const bare = code.replace(/(['"`])(?:\\.|(?!\1)[^\\\n])*\1/g, (m) => m.replace(/[^\n]/g, ' '))
    for (const m of bare.matchAll(DOM_GLOBAL)) {
      report(
        m.index ?? 0,
        'hatch/no-dom',
        `${self} has no DOM, so it runs in Node, workers and on the server. \`${m[1]}\` isn't there: take what you need as an argument, or move this code to the app or the editor.`,
      )
    }
  }
  for (const m of code.matchAll(IMPORT)) {
    const spec = m[2]
    const at = (m.index ?? 0) + m[0].indexOf(spec)
    const pkg = /^@hatch\/([^/]+)/.exec(spec)
    if (pkg) {
      const target = pkg[1]
      const full = `@hatch/${target}`
      if (full === self) continue
      if (target === 'app' && own.kind !== 'apps') {
        report(at, 'hatch/boundaries', `Only apps import @hatch/app. Move what ${self} needs into a package both can use.`)
      } else if (HEADLESS.has(own.name) && UI.has(target)) {
        report(at, 'hatch/boundaries', `${self} runs without a DOM, so it can't import ${full}. Keep UI code in the app or the editor.`)
      } else if (!deps.has(full)) {
        report(at, 'hatch/boundaries', `${full} isn't in ${own.dir}/package.json. Add it to dependencies, so the package graph stays honest.`)
      }
      continue
    }
    if (!exempt && NO_DEPS.has(own.name) && own.kind === 'packages' && !spec.startsWith('.') && !spec.startsWith('node:')) {
      report(
        at,
        'hatch/no-dependencies',
        `${self} has no dependencies, so it runs in the browser, the server and other people's apps. Write what you need from ${spec} here, or move this code to a package that may depend on it.`,
      )
      continue
    }
    if (exempt || !spec.startsWith('.')) continue
    const resolved = normalize(join(dirname(file), spec)).replaceAll('\\', '/')
    if (resolved.startsWith('..')) continue
    const into = owner(`${resolved}/`)
    if (into && into.dir !== own.dir) {
      const target = manifest(into.dir).name || into.dir
      report(at, 'hatch/boundaries', `Import ${target} by name, not by a path into ${relative(own.dir, into.dir).replaceAll('\\', '/')}. Export what you need from it (a subpath export is fine).`)
    }
  }
  return out
}
