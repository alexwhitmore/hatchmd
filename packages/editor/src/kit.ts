import { Blocks } from './blocks.ts'
import { codeHighlight } from './highlight.ts'
import { RichRender } from './render.ts'
import { slashExtension } from './slash.ts'

/**
 * Everything a Hatch note has beyond the core set: colored code, components
 * (callouts with forms, charts, tabs...), math and diagrams drawn in place, and
 * the `/` menu.
 * Pass it to `createEditor` for the full editor:
 *
 * @example
 * ```ts
 * createEditor({ mount, content, extensions: hatchKit() })
 * ```
 */
export const hatchKit = () => [codeHighlight(), Blocks, RichRender, slashExtension()] as const
