// @hatchmd/editor, core set (createEditor without hatchKit), with its stylesheet
import '@hatchmd/editor/style.css'
import { createEditor } from '@hatchmd/editor'

export const name = 'hatch'
export function mount(el, md, onChange) {
  const ed = createEditor({ mount: el, content: md, onChange: (e) => onChange(e.getMarkdown()) })
  return { getMarkdown: () => ed.getMarkdown(), destroy: () => ed.destroy() }
}
