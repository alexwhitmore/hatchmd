import { simulateReadableStream } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'

const usage = { inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 1, text: 1, reasoning: undefined } }

/** Stands in for a real model to check the demo's wiring: the steps a model would take for the standup */
export function scriptedModel() {
  const today = new Date().toISOString().slice(0, 10)
  const calls: [string, object][] = [
    ['read_note', { note: 'Team.md' }],
    ['search_notes', { query: 'pricing page' }],
    ['replace_in_note', { note: 'Projects/Website/Pricing page.md', find: 'status: In progress', replace: 'status: Done' }],
    ['replace_in_note', { note: 'Projects/Website/Footer links are broken on mobile.md', find: 'status: Todo', replace: 'status: In review' }],
    ['create_note', { title: 'Status page', folder: 'Projects/Website', properties: { id: 'WEB-6', status: 'Todo', priority: 'High', assignee: 'Priya' }, content: 'Needed before launch.' }],
    ['create_note', { title: 'Write the launch changelog', folder: 'Projects/Website', properties: { id: 'WEB-7', status: 'Todo', priority: 'Medium' }, content: 'For launch day.' }],
    [
      'append_to_note',
      {
        note: `Chat/general/${today}.md`,
        content:
          '###### Agent · 09:45 ^m-agent1\n\nFrom standup: [[Pricing page]] is Done, [[Footer links are broken on mobile]] is in review, and I added [[Status page]] (Priya) and [[Write the launch changelog]].',
      },
    ],
  ]
  let step = 0
  return new MockLanguageModelV4({
    doStream: async () => {
      await new Promise((r) => {
        setTimeout(r, 400)
      })
      const call = calls[step++]
      if (call) {
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: 'tool-call', toolCallId: `c${step}`, toolName: call[0], input: JSON.stringify(call[1]) },
              { type: 'finish', finishReason: { unified: 'tool-calls', raw: undefined }, usage },
            ],
          }),
        }
      }
      return {
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: 't' },
            { type: 'text-delta', id: 't', delta: 'Updated the Website board and posted a summary in #general.' },
            { type: 'text-end', id: 't' },
            { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage },
          ],
        }),
      }
    },
  })
}
