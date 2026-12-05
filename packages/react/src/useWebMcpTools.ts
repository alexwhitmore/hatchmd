import { registerTools, type RegisterOptions, type WebMcpTool } from '@hatch/webmcp'
import { useEffect, useRef } from 'react'

/**
 * Give the AI built into the browser tools while this component is on screen
 * (WebMCP). The agent calls them directly instead of reading the page and
 * clicking. In a browser without WebMCP this does nothing.
 *
 *   useWebMcpTools([
 *     { name: 'board_add_card', description: 'Add a card', inputSchema, execute: ({ title }) => addTask({ title }) },
 *   ])
 *
 * Tools are registered again only when a name, description or schema changes:
 * each call runs the `execute` from the latest render, so it sees current state.
 * Pass `null` to give none (while a project loads, say).
 */
export function useWebMcpTools(tools: readonly WebMcpTool[] | null, options?: RegisterOptions): void {
  const latest = useRef(tools)
  const opts = useRef(options)
  useEffect(() => {
    latest.current = tools
    opts.current = options
  })
  const shape = tools ? JSON.stringify(tools.map(({ name, description, title, inputSchema, outputSchema, annotations }) => [name, description, title, inputSchema, outputSchema, annotations])) : ''
  useEffect(() => {
    if (!shape || !latest.current) return
    const forward = latest.current.map((t): WebMcpTool => ({
      ...t,
      execute: (input, ctx) => {
        const now = latest.current?.find((x) => x.name === t.name)
        if (!now) throw new Error(`${t.name} is not available any more`)
        return now.execute(input, ctx)
      },
    }))
    // Aborting takes the tools back at once, even mid-registration, so the next effect's batch never collides
    const batch = new AbortController()
    registerTools(forward, {
      signal: batch.signal,
      allow: (c) => opts.current?.allow?.(c) ?? true,
      onCall: (c, r) => opts.current?.onCall?.(c, r),
    }).catch((e: unknown) => console.warn('Could not give the browser its tools', e))
    return () => batch.abort()
  }, [shape])
}
