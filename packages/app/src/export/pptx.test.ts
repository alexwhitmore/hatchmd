import { describe, expect, it } from 'vitest'
import { parseDocument } from '@hatch/markdown'
import { splitSlides } from '@hatch/publish'
import { deckPptx } from './pptx.ts'

const DECK = `# Trip

Where we go next

Note: Say hello first.

---

## Budget

- Cabin: **$400**
- Fuel: $120

| Item | Cost |
| --- | ---: |
| Cabin | 400 |

---

## By month

\`\`\`chart
type: bar
labels: [Jun, Jul]
series:
  - title: Spend
    data: [120, 400]
\`\`\`

---

\`\`\`mermaid
flowchart LR
  A --> B
\`\`\`

![[Recap]]
`

/** The names of the parts inside the file, read from the zip's directory (stored as plain text) */
const parts = (bytes: Uint8Array) => [...new TextDecoder('latin1').decode(bytes).matchAll(/ppt\/[\w/]+\.xml/g)].map((m) => m[0])

describe('deck as PowerPoint', () => {
  it('writes slides, a native chart and speaker notes, and leaves out what it cannot draw', async () => {
    const drawn: string[] = []
    const bytes = await deckPptx({
      title: 'Trip',
      slides: splitSlides(parseDocument(DECK).blocks.map((b) => b.block)),
      picture: async () => null,
      drawing: async (b) => {
        drawn.push(b.type === 'code' ? b.lang : b.type)
        return null
      },
      embed: (t) => (t === 'Recap' ? parseDocument('Shared after the trip').blocks.map((b) => b.block) : null),
      table: () => null,
    })
    expect(bytes[0]).toBe(0x50) // PK: a zip
    const names = new Set(parts(bytes))
    expect(names.has('ppt/slides/slide4.xml')).toBe(true)
    expect(names.has('ppt/slides/slide5.xml')).toBe(false)
    expect([...names].some((n) => n.startsWith('ppt/charts/chart'))).toBe(true)
    expect(names.has('ppt/notesSlides/notesSlide1.xml')).toBe(true)
    // The diagram was asked for as a picture, and the chart with its own numbers wasn't
    expect(drawn).toEqual(['mermaid'])
  })
})
