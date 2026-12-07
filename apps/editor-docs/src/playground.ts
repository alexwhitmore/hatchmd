// The editor with hatchKit(), and the Markdown it returns under it.
// Used by the home page and Examples. <body data-doc="messy"> opens the round-trip sample instead.
import { createEditor, hatchKit } from '@hatchmd/editor'
import { sourcePane } from './source.ts'
import { MESSY, PLAYGROUND } from './samples.ts'

const content = document.body.dataset.doc === 'messy' ? MESSY : PLAYGROUND
const pane = sourcePane(document.querySelector<HTMLElement>('#source')!, content)

createEditor({
  mount: document.querySelector<HTMLElement>('#editor')!,
  content,
  extensions: hatchKit(),
  placeholder: 'Write something, or type / for blocks',
  onChange: (ed) => pane.update(ed.getMarkdown()),
})
pane.update(content)
