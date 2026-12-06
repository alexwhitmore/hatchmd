// One page per editor: window.bench.open(md) mounts it and times until the text shows
import * as editor from 'EDITOR'
let current = null
const w = window
w.bench = {
  name: editor.name,
  value: '',
  getMarkdown: () => current?.getMarkdown(),
  async open(md) {
    current?.destroy()
    const host = document.getElementById('app')
    host.replaceChildren()
    const el = document.createElement('div')
    host.append(el)
    w.bench.value = md
    const t0 = performance.now()
    current = editor.mount(el, md, (v) => (w.bench.value = v))
    for (let i = 0; i < 4000; i++) {
      const ce = document.querySelector('[contenteditable="true"]')
      if (ce && (ce.textContent ?? '').length > 0) break
      await new Promise((r) => setTimeout(r, 1))
    }
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)))
    return performance.now() - t0
  },
}
w.benchReady = true
