// Pipeline: notes in a folder as columns of cards, by one property. A small CRM.
//
// The complete plugin from the docs ("A complete plugin, start to finish"). Copy this
// folder to .hatch/plugins/pipeline in a vault and turn it on in Settings, Plugins.
// Each person is a note, so they stay searchable, linkable and open in Obsidian:
//
//   People/Maya Chen.md
//   ---
//   company: "[[Northwind]]"
//   stage: lead
//   value: 12000
//   next_step: Send pricing
//   ---

const FOLDER = 'People'
const PROPERTY = 'stage'
const COLUMNS = ['lead', 'qualified', 'proposal', 'won', 'lost']

const money = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
/** A property as text: "[[Northwind]]" shows as Northwind */
const plain = (v) => (v === null || v === undefined ? '' : String(v).replace(/^\[\[([^\]|]+)(\|[^\]]+)?\]\]$/, (_, t, a) => (a ? a.slice(1) : t)))

const STYLE = `
  .board { display: flex; gap: 12px; padding: 16px; height: 100%; box-sizing: border-box; overflow-x: auto; }
  .col { flex: 1 1 0; min-width: 190px; display: flex; flex-direction: column; gap: 8px; }
  .col h2 { font-size: 13px; margin: 0; display: flex; justify-content: space-between; color: var(--h-text); }
  .col h2 span { color: var(--h-text-muted); font-weight: 400; }
  .card { border: 1px solid var(--h-border); background: var(--h-surface); border-radius: 8px; padding: 8px 10px; display: grid; gap: 2px; }
  .card:focus-within { outline: 2px solid var(--h-focus); outline-offset: 1px; }
  .name { all: unset; cursor: pointer; font-weight: 600; color: var(--h-text); }
  .muted { color: var(--h-text-muted); font-size: 12px; }
  .moves { display: flex; gap: 4px; margin-top: 4px; }
  .moves button { padding: 0 10px; min-height: 28px; }
  .empty { color: var(--h-text-muted); font-size: 12px; padding: 8px 2px; }
  @media (max-width: 600px) { .board { flex-direction: column; overflow-x: visible; overflow-y: auto; } .col { flex: none; min-width: 0; } .moves button { min-height: 36px; min-width: 44px; } }
`

export default {
  activate(ctx) {
    ctx.ui.addView({
      id: 'board',
      title: 'Pipeline',
      render(el) {
        const style = document.createElement('style')
        style.textContent = STYLE
        const board = document.createElement('div')
        board.className = 'board'
        el.replaceChildren(style, board)
        let focusPath = null

        const move = async (path, by) => {
          const note = ctx.vault.get(path)
          const at = COLUMNS.indexOf(String(note?.frontmatter[PROPERTY] ?? COLUMNS[0]))
          const next = COLUMNS[Math.min(COLUMNS.length - 1, Math.max(0, at + by))]
          if (next === COLUMNS[at]) return
          focusPath = path
          // Changes only the stage line. The board draws again from the vault event that follows
          await ctx.vaultWrite.setProperties(path, { [PROPERTY]: next })
        }

        const draw = () => {
          const people = ctx.vault.notes().filter((n) => n.folder === FOLDER)
          board.replaceChildren(
            ...COLUMNS.map((stage, i) => {
              const inStage = people.filter((n) => String(n.frontmatter[PROPERTY] ?? COLUMNS[0]) === stage)
              const total = inStage.reduce((sum, n) => sum + (Number(n.frontmatter.value) || 0), 0)
              const col = document.createElement('section')
              col.className = 'col'
              col.setAttribute('aria-label', stage)
              const h = document.createElement('h2')
              h.append(`${stage[0].toUpperCase()}${stage.slice(1)} (${inStage.length})`)
              const sum = document.createElement('span')
              sum.textContent = money.format(total)
              h.append(sum)
              col.append(h)
              if (!inStage.length) {
                const empty = document.createElement('div')
                empty.className = 'empty'
                empty.textContent = 'No one yet'
                col.append(empty)
              }
              for (const n of inStage) {
                const card = document.createElement('div')
                card.className = 'card'
                const name = document.createElement('button')
                name.type = 'button'
                name.className = 'name'
                name.textContent = n.name
                name.dataset.path = n.path
                // Enter or a click opens the note. [ and ] move it a column
                name.addEventListener('click', () => ctx.workspace.openNote(n.path))
                name.addEventListener('keydown', (e) => {
                  if (e.key === '[' || e.key === ']') {
                    e.preventDefault()
                    void move(n.path, e.key === ']' ? 1 : -1)
                  }
                })
                const company = document.createElement('div')
                company.className = 'muted'
                company.textContent = [plain(n.frontmatter.company), n.frontmatter.value ? money.format(Number(n.frontmatter.value)) : ''].filter(Boolean).join(' · ')
                const nextStep = document.createElement('div')
                nextStep.textContent = plain(n.frontmatter.next_step) || 'No next step'
                nextStep.className = n.frontmatter.next_step ? '' : 'muted'
                const moves = document.createElement('div')
                moves.className = 'moves'
                for (const [by, label, text] of [[-1, `Move ${n.name} back to ${COLUMNS[i - 1]}`, '←'], [1, `Move ${n.name} on to ${COLUMNS[i + 1]}`, '→']]) {
                  if (!COLUMNS[i + by]) continue
                  const b = document.createElement('button')
                  b.type = 'button'
                  b.textContent = text
                  b.setAttribute('aria-label', label)
                  b.title = label
                  b.addEventListener('click', () => void move(n.path, by))
                  moves.append(b)
                }
                card.append(name, company, nextStep, moves)
                col.append(card)
              }
              return col
            }),
          )
          // Keep the keyboard on the card that just moved
          if (focusPath) board.querySelector(`[data-path="${CSS.escape(focusPath)}"]`)?.focus()
          focusPath = null
        }

        draw()
        // Redraw when any note in the folder changes, whoever changed it
        const off = ctx.vault.on((e) => {
          const paths = 'path' in e ? [e.path] : e.type === 'renamed' ? [e.from, e.to] : null
          if (!paths || paths.some((p) => p.startsWith(`${FOLDER}/`))) draw()
        })
        return () => off.dispose()
      },
    })
    ctx.ui.addCommand({ id: 'open', title: 'Open pipeline', run: () => ctx.ui.openView('board') })
  },
}
