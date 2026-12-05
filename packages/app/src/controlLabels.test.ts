import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

/**
 * A control's label is one line (docs/design-rules.md, Controls). When a panel is
 * narrow, the text beside a button wraps, never the button's own label.
 *
 * 01-buttons.css sets `white-space: nowrap` on the shared controls once, and
 * this test fails on any stylesheet that lets one of them wrap again. The
 * browser side of the same rule is scripts/fit-check.py (desktop, sidebar and
 * panel at their narrowest) and scripts/responsive-check.py (phones), which
 * look for labels that actually broke onto two lines.
 */

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const CONTROLS = ['.h-btn', '.h-ghost-btn', '.h-badge', '.h-segmented button', '.h-toast-action', '.h-base-tab']
const CONTROL = /\.h-(?:btn|ghost-btn|badge|toast-action|base-tab)(?![\w-])|\.h-segmented button/

function cssFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name.startsWith('.')) continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) cssFiles(path, out)
    else if (name.endsWith('.css')) out.push(path)
  }
  return out
}

/** Innermost rules: selector and body. Good enough for our own stylesheets */
const rules = (css: string) => [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }))

describe('control labels stay on one line', () => {
  it('the shared controls are set not to wrap', () => {
    const css = readFileSync(join(root, 'packages/app/src/styles/01-buttons.css'), 'utf8')
    const rule = rules(css).find((r) => /white-space:\s*nowrap/.test(r.body) && CONTROLS.every((c) => r.selector.includes(c)))
    expect(rule, `01-buttons.css should set white-space: nowrap on ${CONTROLS.join(', ')}`).toBeTruthy()
  })

  it('no stylesheet lets a shared control wrap again', () => {
    const bad: string[] = []
    for (const file of [...cssFiles(join(root, 'packages')), ...cssFiles(join(root, 'apps'))]) {
      for (const { selector, body } of rules(readFileSync(file, 'utf8'))) {
        const ws = /white-space:\s*([\w-]+)/.exec(body)?.[1]
        if (ws && ws !== 'nowrap' && CONTROL.test(selector)) bad.push(`${relative(root, file)}: ${selector} { white-space: ${ws} }`)
      }
    }
    expect(bad, 'Let the text beside the control wrap instead, or make it a row (.h-row) if it holds content').toEqual([])
  })
})
