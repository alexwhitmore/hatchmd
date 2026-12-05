// One layout for all code and CSS, so diffs show what changed and not how
// someone's editor wraps lines. oxfmt does the formatting (.oxfmtrc.json):
// `pnpm fmt` fixes every file, `pnpm exec oxfmt <file>` one file.
import { execFileSync } from 'node:child_process'

const FORMATTED = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|css)$/

export const formatApplies = (/** @type {string} */ file) => FORMATTED.test(file)

/**
 * Files oxfmt would change, one error each
 * @param {string[]} paths files or folders
 */
export function formatDiagnostics(paths) {
  if (paths.length === 0) return []
  /** @type {string} */
  let out
  try {
    out = execFileSync('node_modules/.bin/oxfmt', ['--list-different', '--no-error-on-unmatched-pattern', ...paths], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
  } catch (error) {
    // oxfmt exits 1 when a file needs formatting. The list is still on stdout
    const stdout = /** @type {{ stdout?: string }} */ (error).stdout
    if (stdout === undefined) throw error
    out = stdout
  }
  return out
    .split('\n')
    .map((f) => f.trim())
    .filter((f) => formatApplies(f))
    .map((filename) => ({
      code: 'hatch/format',
      message: 'Not formatted. Run `pnpm exec oxfmt ' + filename + '`.',
      severity: 'error',
      filename,
      line: 1,
      column: 1,
    }))
}
