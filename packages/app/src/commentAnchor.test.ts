import type { TextAnchor as StoredAnchor } from '@hatch/comments'
import type { TextAnchor } from '@hatch/editor'
import { expectTypeOf, it } from 'vitest'

// The comment store keeps its own copy of the editor's anchor shape, so it (and the MCP server) installs without the editor
it('the comment store and the editor describe an anchor the same way', () => {
  expectTypeOf<StoredAnchor>().toEqualTypeOf<TextAnchor>()
})
