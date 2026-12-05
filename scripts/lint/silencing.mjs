// Comments that switch a check off. Each one hides a problem instead of fixing
// it, so a new one fails lint like any other error. When one is truly right
// (a rule is wrong about this line), a person adds it and grows the baseline.

const SILENCE = /\/[/*]\s*(?:(?:oxlint|eslint)-disable|@ts-(?:ignore|nocheck|expect-error))/g

/**
 * @param {string} file
 * @param {string} text
 */
export function silencingDiagnostics(file, text) {
  const out = []
  for (const m of text.matchAll(SILENCE)) {
    const before = text.slice(0, m.index)
    const line = before.split('\n').length
    const column = m.index - before.lastIndexOf('\n')
    out.push({
      code: 'hatch/no-silencing',
      message: 'A comment that turns a check off. Fix the problem it reports instead.',
      severity: 'error',
      filename: file,
      line,
      column,
    })
  }
  return out
}
