/**
 * Routine tools: the format for agents, a check, and a save that checks first,
 * like the component tools. A saved routine runs only once the owner approves
 * it on their runner, so saving one is safe to offer.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { checkRoutine, ROUTINES_DIR, ROUTINES_GUIDE } from '@hatch/routines'
import type { FileSystem } from '@hatch/vault'
import { z } from 'zod'

const text = (t: string) => ({ content: [{ type: 'text' as const, text: t }] })
const fail = (t: string) => ({ content: [{ type: 'text' as const, text: t }], isError: true })
const MAX_ROUTINES = 50

const idOf = (raw: string) =>
  raw
    .trim()
    .toLowerCase()
    .replace(/\.ya?ml$/, '')

export function registerRoutineTools(server: McpServer, fs: FileSystem, readOnly: boolean) {
  const saved = async () => (await fs.list(ROUTINES_DIR).catch(() => [])).filter((e) => /^\.hatch\/routines\/[^/]+\.ya?ml$/.test(e.path))

  server.registerTool(
    'routines',
    {
      title: 'Routines',
      description: "How to write a routine (a scheduled chore with no model: fetch, pick, query, write), and this vault's routines. Call before save_routine.",
    },
    async () => {
      const list = await saved()
      const lines = await Promise.all(
        list.map(async (e) => {
          const id = idOf(e.path.split('/').pop()!)
          const r = checkRoutine(id, await fs.readText(e.path).catch(() => ''))
          return `- ${id}: ${r.routine ? r.routine.name : `has problems: ${r.problems[0] ?? 'unreadable'}`}`
        }),
      )
      return text(`${ROUTINES_GUIDE}\n\n## This vault's routines\n${lines.length ? lines.join('\n') : 'None yet.'}`)
    },
  )

  const input = {
    id: z.string().describe('File name without .yaml, like "morning-reading"'),
    content: z.string().max(20_000).describe('The YAML'),
  }

  server.registerTool(
    'check_routine',
    { title: 'Check a routine', description: 'Checks a routine the way the runner will, without saving. Returns every problem, or "No problems".', inputSchema: input },
    ({ id, content }) => {
      const { problems } = checkRoutine(idOf(id), content.replace(/\r\n/g, '\n'))
      return text(problems.length ? problems.map((p) => `- ${p}`).join('\n') : 'No problems')
    },
  )

  if (readOnly) return
  server.registerTool(
    'save_routine',
    {
      title: 'Save a routine',
      description: `Create or replace ${ROUTINES_DIR}/<id>.yaml. Checked first. It runs only after the owner approves it on their runner: tell them.`,
      inputSchema: input,
    },
    async ({ id: raw, content }) => {
      const id = idOf(raw)
      const source = content.replace(/\r\n/g, '\n')
      const { problems } = checkRoutine(id, source)
      if (problems.length) return fail(`Nothing was saved. Fix these and save again:\n${problems.map((p) => `- ${p}`).join('\n')}`)
      const path = `${ROUTINES_DIR}/${id}.yaml`
      const list = await saved()
      if (list.some((e) => e.path === `${ROUTINES_DIR}/${id}.yml`)) return fail(`${ROUTINES_DIR}/${id}.yml already holds the routine "${id}". Change that file, or pick another id.`)
      if (list.length >= MAX_ROUTINES && !list.some((e) => e.path === path)) return fail(`The vault already has ${MAX_ROUTINES} routines, the most it can have. Change one of them instead.`)
      await fs.writeText(path, source.endsWith('\n') ? source : `${source}\n`)
      return text(`Saved ${path}. It runs once the owner approves it on their runner.`)
    },
  )
}
