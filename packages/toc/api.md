# @hatchmd/toc public API

Written by `npx tsx scripts/api-report.ts`. Don't edit by hand: a change here is a change to what people who install this package can use. See docs/stability.md.

## @hatchmd/toc

```ts
function activeHeading: (tops: readonly number[], line: number, box: toc/active:ScrollBox) => number
function headingIds: () => (text: string) => string
interface HeadingTracker
  update: () => void
  pin: (index: number) => void
  current: () => number
  dispose: () => void
interface ScrollBox
  scrollTop: number
  clientHeight: number
  scrollHeight: number
function trackHeadings: (o: toc/track:TrackOptions) => toc/track:HeadingTracker
interface TrackOptions
  scroller: HTMLElement | Window
  headings: () => readonly (Element | null | undefined)[]
  line?: number | undefined
  onChange: (index: number) => void
function uniqueHeadingId: (text: string, seen: Map<string, number>) => string
```
