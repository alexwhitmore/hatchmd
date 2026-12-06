export { aboutHatch, areas, matchAreas, parseCapabilities, type Area } from './about.ts'
export { CAPABILITIES_MD } from './capabilities.gen.ts'

/** The tool description the MCP server and the chat share, so both offer it the same way */
export const ABOUT_TOOL_DESCRIPTION =
  'What Hatch, this notes app, can and can\'t do, and the guide for each. Call before answering any question about Hatch itself ("can it publish a blog?"). No question: every area.'
