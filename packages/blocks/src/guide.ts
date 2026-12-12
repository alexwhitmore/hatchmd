import { allBlocks, blockDef, type KeySpec } from './defs.ts'

/**
 * Instructions for agents (the MCP server, and later the in-app chat) on
 * writing components. Built from the same definitions the editor checks
 * against, so the syntax an agent is told is always the syntax Hatch accepts.
 */

export const COMPONENT_RULES = `Components are fenced code blocks named after the component, with YAML inside (tabs and steps use "tab: Name" or "step: Title" lines with Markdown between).
Rules:
- Use only the keys listed. Unknown keys are marked as problems.
- Before making a new component because one almost fits, read that one's settings here: a setting (sync: off on tabs, look: list on cards, start: 4 on steps) usually does it. Make your own component only when none does.
- Never add colors, sizes, CSS or HTML. The reader's theme styles every component, so they always match.
- Write values plainly: lists as [a, b, c], text without quotes unless it has a colon.
- Links are a web address or a note link in quotes, like "[[Welcome]]" (YAML reads bare [[ ]] as a list).
- After writing one, check it with check_component and fix anything it reports.`

const describeKey = (k: KeySpec, indent = ''): string => {
  const bits = [k.type === 'enum' ? `one of: ${k.values!.join(', ')}` : k.type, k.required ? 'required' : '', k.default !== undefined ? `default: ${k.default}` : '']
  let line = `${indent}- ${k.name} (${bits.filter(Boolean).join(', ')}): ${k.doc}`
  if (k.itemKeys) line += `\n${k.itemKeys.map((i) => describeKey(i, `${indent}  `)).join('\n')}`
  if (k.listValues?.length) line += `\n${indent}  Examples: ${k.listValues.map((v) => `"${v.label}"`).join(', ')}`
  return line
}

/** The guide for some components, or all of them. Short enough to send whole */
export function componentGuide(names?: string[]): string {
  const defs = names?.length ? names.map((n) => blockDef(n)).filter((d) => !!d) : allBlocks()
  const parts = defs.map((d) => {
    const word = d.marker ?? 'tab'
    const code =
      d.name === 'tabs'
        ? '\nA tab can hold a code block: then write the outer fence with four backticks (````tabs). Tabs that each hold only a code block show as one code box with the tab names on top, for the same code in several languages.'
        : ''
    const keys = d.syntax
      ? d.syntax
      : d.body === 'markdown'
        ? '- Everything inside is Markdown (or HTML). A code block inside needs the outer fence written with four backticks.'
        : d.body === 'tabs'
          ? d.name === 'columns'
            ? '- Each column starts with a "column:" line (or "column: 2" for one twice as wide as a plain column). Markdown follows until the next column line. Up to 4 columns.'
            : `- Each ${word} starts with a "${word}: ${word === 'step' ? 'Title' : 'Name'}" line. Markdown follows until the next ${word} line.${code}${d.keys.length ? `\nSettings, each on its own line above the first ${word} line:\n${d.keys.map((k) => describeKey(k)).join('\n')}` : ''}`
          : d.keys.map((k) => describeKey(k)).join('\n')
    const extra = d.name === 'form' ? '\nField types go in brackets after the name: (long), (email), (checkbox), or choices like (Red | Green | Blue). A * after the name makes it required.' : ''
    return `## ${d.name}: ${d.title}\n${d.doc}\n${keys}${extra}\nExample:\n\`\`\`${d.name}\n${d.example.replace(/\n$/, '')}\n\`\`\``
  })
  return `${COMPONENT_RULES}\n\n${parts.join('\n\n')}`
}
