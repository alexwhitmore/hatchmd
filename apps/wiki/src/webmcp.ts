import { registerTools, type WebMcpTool } from '@hatch/react'
import { type Wiki, wikiTools } from '@hatch/wiki-model'
import { z } from 'zod'

/**
 * The wiki's agent tools (wiki_overview, wiki_search, wiki_create_page...)
 * given to the AI built into the browser, the same ones agents get over MCP.
 * Loaded only where the browser has WebMCP, so the first screen never waits
 * for it. Pages it makes are drafts by "Agent" until someone publishes them.
 */
export function giveTools(wiki: Wiki, signal: AbortSignal) {
  const tools = wikiTools(wiki, 'Agent').map((t): WebMcpTool => ({
    name: t.name,
    title: t.title,
    description: t.description,
    inputSchema: z.toJSONSchema(z.object(t.input)) as Record<string, unknown>,
    annotations: t.readOnly ? { readOnlyHint: true, untrustedContentHint: true } : {},
    execute: (input) => t.run(z.object(t.input).parse(input)),
  }))
  return registerTools(tools, { signal })
}
