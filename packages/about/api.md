# @hatchmd/about public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/about

```ts
const ABOUT_TOOL_DESCRIPTION: string
function aboutHatch: (question?: string) => string
interface Area
  title: string
  summary: string
  words: string[]
  guides: string[]
  lines: string[]
const areas: () => readonly about/about:Area[]
const CAPABILITIES_MD: string
function matchAreas: (question: string) => about/about:Area[]
function parseCapabilities: (md: string) => { intro: string; areas: about/about:Area[]; }
```
