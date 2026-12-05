/** The agent's side of the demo: the prompt, each step as it happens, then its answer. Plain HTML, shadcn's look */
export const AGENT_PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Agent</title>
<style>
:root{--bg:#fff;--fg:#0a0a0a;--muted:#737373;--border:#e5e5e5;--card:#fafafa;--accent:#f5f5f5}
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{font:14px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--fg);display:flex;flex-direction:column;padding:32px}
h1{font-size:20px;font-weight:600;letter-spacing:-.01em;margin:0}
.sub{color:var(--muted);margin:2px 0 20px}
.prompt{white-space:pre-wrap;background:var(--accent);border-radius:12px;padding:14px 16px;margin-bottom:16px}
ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:6px;overflow:hidden;flex:0 1 auto;min-height:0}
li{display:flex;gap:10px;align-items:baseline;border:1px solid var(--border);border-radius:8px;padding:7px 12px;background:var(--card);animation:in .18s ease-out}
li b{font-weight:500;white-space:nowrap}li span{color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
li.err{border-color:#fca5a5}
.answer{margin-top:16px;white-space:pre-wrap;font-size:15px}.answer b{font-weight:600}.answer code{font:13px ui-monospace,monospace;background:var(--accent);padding:1px 4px;border-radius:4px}
@keyframes in{from{opacity:0}}
@media (prefers-reduced-motion:reduce){li{animation:none}}
</style>
<h1>Agent</h1><p class="sub" id="model">AI SDK, with a Hatch vault as memory</p>
<div class="prompt" id="prompt" hidden></div>
<ol id="steps"></ol>
<div class="answer" id="answer"></div>
<script>
const label = {
  vault_guide: ['Read', () => 'the vault guide'],
  search_notes: ['Searched', (i) => '“' + (i.query ?? '') + '”'],
  list_notes: ['Listed', (i) => i.folder || 'notes'],
  read_note: ['Read', (i) => i.note],
  create_note: ['Created', (i) => [i.folder, i.title].filter(Boolean).join('/')],
  append_to_note: ['Added to', (i) => i.note],
  add_to_section: ['Added to', (i) => i.note + (i.heading ? ' › ' + i.heading : '')],
  replace_in_note: ['Edited', (i) => i.note + (i.replace ? ': ' + String(i.replace).split('\\n')[0] : '')],
}
const steps = document.getElementById('steps'), answer = document.getElementById('answer')
// The answer is Markdown: show **bold** and \`code\` as such. Text is escaped first, so nothing in it becomes markup
let said = ''
const esc = (t) => t.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])
const show = () => { answer.innerHTML = esc(said).replace(/\\*\\*(.+?)\\*\\*/g, '<b>$1</b>').replace(/\`([^\`]+)\`/g, '<code>$1</code>') }
new EventSource('/events').onmessage = (m) => {
  const e = JSON.parse(m.data)
  if (e.type === 'model') document.getElementById('model').textContent = e.name + ' through the AI SDK, with a Hatch vault as memory'
  if (e.type === 'prompt') { const p = document.getElementById('prompt'); p.textContent = e.text; p.hidden = false }
  if (e.type === 'tool' || e.type === 'tool-error') {
    const [verb, what] = label[e.name] ?? [e.name, () => '']
    const li = document.createElement('li')
    if (e.type === 'tool-error') li.className = 'err'
    li.innerHTML = '<b></b><span></span>'
    li.firstChild.textContent = e.type === 'tool-error' ? 'Retried' : verb
    li.lastChild.textContent = e.type === 'tool-error' ? e.name : String(what(e.input ?? {}) ?? '')
    steps.append(li)
    while (steps.scrollHeight > steps.clientHeight + 1 && steps.children.length > 1) steps.firstChild.remove()
  }
  if (e.type === 'text') { said += e.text; show() }
  if (e.type === 'error') answer.textContent = 'Error: ' + e.text
  if (e.type === 'done') { answer.dataset.done = '1'; if (!answer.textContent) answer.textContent = 'Done.' }
}
</script></html>`

/** The agent on the left, the board and chat reading the same folder on the right */
export function splitPage(): string {
  const app = new URLSearchParams({ vault: '/fs', as: 'Alex', show: 'board,chat', wide: '1', title: 'Northwind', about: 'The board and chat read the same Markdown notes the agent writes.' })
  return `<!doctype html><meta charset="utf-8"><title>Agent memory</title>
<style>html,body{margin:0;height:100%;background:#e5e5e5}body{display:grid;grid-template-columns:36fr 64fr;gap:1px}
iframe{border:0;width:100%;height:100%;background:#fff}
/* The whole board fits: the app is drawn wider and scaled down to the pane */
.app{overflow:hidden;background:#fff}.app iframe{width:133.4%;height:133.4%;transform:scale(.75);transform-origin:0 0}</style>
<iframe id="agent" src="/agent.html"></iframe><div class="app"><iframe id="app" src="/?${app}"></iframe></div>`
}
