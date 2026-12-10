import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * `npx @hatchmd/mcp` installs everything the server needs before an agent can
 * use it, so the server keeps clear of the app's heavy parts. On 2026-12-10 a
 * type import pulled in the editor, and with it Mermaid: 258 packages and
 * 268 MB on first run, against 124 and 43 MB without it.
 */
const packages = join(import.meta.dirname, '../..')
const deps = (dir: string): string[] => Object.keys((JSON.parse(readFileSync(join(packages, dir, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> }).dependencies ?? {})

function closure(start: string): Set<string> {
  const seen = new Set<string>()
  const todo = [start]
  while (todo.length) {
    const name = todo.pop()!
    if (seen.has(name)) continue
    seen.add(name)
    if (name.startsWith('@hatch/')) todo.push(...deps(name.slice('@hatch/'.length)))
  }
  return seen
}

describe('what installing the MCP server brings along', () => {
  it('leaves out the editor, React, Mermaid and the TypeScript runner', () => {
    const all = [...closure('@hatch/mcp')]
    const heavy = all.filter((d) => d === '@hatch/editor' || d === '@hatch/app' || d === 'react' || d === 'mermaid' || d === 'tsx' || d.startsWith('prosemirror-'))
    expect(heavy).toEqual([])
  })
})
