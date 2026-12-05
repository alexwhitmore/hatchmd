import type { Tool } from '@hatch/ai'
import type { PluginHost } from '@hatch/plugin-api'

/** Biggest answer a plugin tool may hand the model */
const MAX_OUTPUT = 32_000

/**
 * What plugins with the `agent` permission add to the chat: their tools, next to
 * the vault's, and their lines on top of the system prompt
 */
export function pluginAgent(plugins: Pick<PluginHost, 'agentTools' | 'instructions'>, system: string): { system: string; tools: Tool[] } {
  const lines = plugins.instructions
    .all()
    .map((i) => i.text.trim())
    .filter(Boolean)
  const tools: Tool[] = plugins.agentTools.all().map((t) => ({
    name: t.id,
    description: t.description.slice(0, 1000),
    parameters: t.parameters,
    run: async (input) => {
      try {
        const out = await t.run(input as Parameters<typeof t.run>[0])
        const text = typeof out === 'string' ? out : (JSON.stringify(out) ?? '')
        return { output: text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n(cut off)` : text || 'Done' }
      } catch (e) {
        return { output: e instanceof Error ? e.message : String(e), isError: true }
      }
    },
  }))
  return { system: lines.length ? `${system}\n\nFrom plugins the person turned on:\n${lines.map((l) => `- ${l}`).join('\n')}` : system, tools }
}
