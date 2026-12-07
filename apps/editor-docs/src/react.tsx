// HatchEditor in React state, with a word count beside it.
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { HatchEditor } from '@hatchmd/editor/react'

function App() {
  const [markdown, setMarkdown] = useState('# Hello\n\nThis editor lives in React state. Type and the count updates.\n')
  const words = markdown.split(/\s+/).filter((w) => /\w/.test(w)).length
  return (
    <>
      <HatchEditor value={markdown} onChange={setMarkdown} placeholder="Write something" className="demo-editor" />
      <p className="demo-meta" aria-live="polite">
        {words} {words === 1 ? 'word' : 'words'}, {markdown.length} characters
      </p>
    </>
  )
}

createRoot(document.querySelector('#root')!).render(<App />)
