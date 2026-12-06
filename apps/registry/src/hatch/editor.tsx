'use client'

import { HatchEditor } from '@hatch/editor/react'
import '@hatch/editor/style.css'
import { registerTools } from '@hatch/webmcp'
import { useEffect, useRef } from 'react'
import { shadcnTokens } from './hatch-theme'

/**
 * Hatch's editor: people write like in a notes app, you get Markdown back,
 * and blocks nobody changed come back byte for byte. Toolbar over selected
 * text, a / menu, tables, tasks, callouts, math and diagrams. Takes your
 * shadcn colors and dark mode.
 *
 * The AI built into the browser can read and change what's written (WebMCP
 * tools `editor_read` and `editor_edit`). With two editors on a page, give
 * each its own `agentName`.
 */
export function Editor({
  value,
  onChange,
  placeholder = 'Write something, or press / for blocks',
  className = '',
  agentName = 'editor',
}: {
  value: string
  onChange(markdown: string): void
  placeholder?: string
  className?: string
  agentName?: string
}) {
  // The tools read the latest text and onChange, without registering again on every keystroke
  const now = useRef({ value, onChange })
  useEffect(() => {
    now.current = { value, onChange }
  })
  useEffect(() => {
    // Aborting takes the tools back at once, even mid-registration
    const batch = new AbortController()
    void registerTools(
      [
        {
          name: `${agentName}_read`,
          description: 'The Markdown written in the editor now.',
          annotations: { readOnlyHint: true, untrustedContentHint: true },
          execute: () => now.current.value,
        },
        {
          name: `${agentName}_edit`,
          description: 'Change the Markdown in the editor. Give `find` (text that appears exactly once) and `replace`, or `append` to add at the end, or `content` to replace it all.',
          inputSchema: {
            type: 'object',
            properties: { find: { type: 'string' }, replace: { type: 'string' }, append: { type: 'string' }, content: { type: 'string' } },
          },
          execute: (input: { find?: string; replace?: string; append?: string; content?: string }) => {
            const before = now.current.value
            let after = input.content
            if (after === undefined && input.append !== undefined) after = `${before.replace(/\n*$/, '')}\n\n${input.append}\n`
            if (after === undefined) {
              const at = input.find ? before.indexOf(input.find) : -1
              if (at < 0 || before.indexOf(input.find!, at + 1) >= 0) throw new Error('Give `find` text that appears exactly once, or `append` or `content`.')
              after = before.slice(0, at) + (input.replace ?? '') + before.slice(at + input.find!.length)
            }
            now.current.onChange(after)
            return 'Changed'
          },
        },
      ],
      { signal: batch.signal },
    ).catch((e: unknown) => console.warn('Could not give the browser its tools', e))
    return () => batch.abort()
  }, [agentName])
  return (
    <div style={shadcnTokens} className={`rounded-xl border bg-background px-4 py-2 ${className}`}>
      <HatchEditor value={value} onChange={onChange} placeholder={placeholder} />
    </div>
  )
}
