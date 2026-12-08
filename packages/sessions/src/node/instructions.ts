import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { ruleLines } from '../corrections.ts'

/** The lines of the agents' instruction files: personal ones, and CLAUDE.md and AGENTS.md at the top of each repo */
export async function readInstructions(global: string[], worktrees: Set<string>): Promise<{ file: string; repo?: string; lines: string[]; chars: number }[]> {
  const out: { file: string; repo?: string; lines: string[]; chars: number }[] = []
  const read = async (file: string, repo?: string) => {
    try {
      const s = await stat(file)
      if (!s.isFile() || s.size > 512_000) return
      const text = await readFile(file, 'utf8')
      out.push({ file, ...(repo ? { repo } : {}), lines: ruleLines(text), chars: text.length })
    } catch {}
  }
  for (const f of new Set(global)) await read(f)
  for (const root of [...worktrees].slice(0, 50)) for (const name of ['CLAUDE.md', 'AGENTS.md', join('.claude', 'CLAUDE.md')]) await read(join(root, name), root)
  return out
}
