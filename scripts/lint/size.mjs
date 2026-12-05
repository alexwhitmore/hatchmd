// Long files are where parallel work collides and where agents lose the
// thread. A code file stops at MAX_LINES. The ones that were already longer
// are in the baseline, counted in steps of STEP lines over the limit, so they
// can shrink but never grow by more than a step. Split them by concern.

const MAX_LINES = 800
const STEP = 100
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
// Tests can be as long as their cases need. Generated files say so on line 1.
const EXEMPT = /\.test\.|\.d\.m?ts$/

export const sizeApplies = (/** @type {string} */ file) => CODE.test(file) && !EXEMPT.test(file)

/**
 * @param {string} file
 * @param {string} text
 */
export function sizeDiagnostics(file, text) {
  if (/^\/\/ Made by .*Don't edit by hand/.test(text)) return []
  const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0)
  if (lines <= MAX_LINES) return []
  return [
    {
      code: 'hatch/file-size',
      message: `${lines} lines, over the ${MAX_LINES}-line limit. Split it by concern into smaller modules instead of adding to it.`,
      severity: 'error',
      filename: file,
      line: 1,
      column: 1,
      // Each step over the limit counts as one error, so the baseline holds the size
      weight: Math.ceil((lines - MAX_LINES) / STEP),
    },
  ]
}
