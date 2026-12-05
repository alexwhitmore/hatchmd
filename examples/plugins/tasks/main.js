// Tasks: a board of notes, one column per status.
//
// A complete Hatch community plugin, written to be read and copied. Each task is a note
// with a `status` property, so tasks are searchable, linkable and open in Obsidian.
// It uses the app-building hooks:
//   ctx.ui.addView        the board, one per folder
//   ctx.vaultWrite.update moving a task changes one property, safely
//   ctx.live.channel      a move shows on everyone's board before sync catches up
//   ctx.agent             the AI chat can list, create and move tasks
//
// Plain ES module, no build step, no imports. Copy this folder to .hatch/plugins/tasks
// in a vault and turn it on in Settings, Plugins. AGENTS.md beside it has the note format.

// -- The note format -------------------------------------------------------------------
//
//   Tasks/CAB-3 Fix the porch.md
//   ---
//   id: CAB-3
//   status: doing
//   assignee: Alex
//   ---
//   What needs doing.
//
// The folder may have a note of its own name (Tasks/Tasks.md) with `key: CAB` and
// `statuses: [todo, doing, done]`. Without one the key comes from the folder name.

const DEFAULT_FOLDER = 'Tasks'
const DEFAULT_STATUSES = ['todo', 'doing', 'done']

/** The folder's own note (Tasks/Tasks.md), which holds the board's settings */
const homePath = (folder) => `${folder}/${folder.split('/').pop()}.md`

/** Set one frontmatter property in a note's text, keeping everything else as it was */
function setProperty(text, key, value) {
  const line = `${key}: ${value}`
  const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)
  if (!fm) return `---\n${line}\n---\n${text}`
  const re = new RegExp(`^${key}:.*$`, 'm')
  // A function, so a "$" in the value is kept as it is
  const inner = re.test(fm[1]) ? fm[1].replace(re, () => line) : `${fm[1]}\n${line}`
  return `---\n${inner}\n---${text.slice(fm[0].length)}`
}

export default {
  activate(ctx) {
    /** The board's settings: its statuses and the key task ids start with */
    const settings = (folder) => {
      const home = ctx.vault.get(homePath(folder))?.frontmatter ?? {}
      const statuses = Array.isArray(home.statuses) && home.statuses.length ? home.statuses.map(String) : DEFAULT_STATUSES
      const key = typeof home.key === 'string' && /^[A-Z][A-Z0-9]{0,5}$/.test(home.key) ? home.key : folder.split('/').pop().replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'T'
      return { statuses, key }
    }

    /** Moves seen on the live channel, shown until the vault catches up: path -> status */
    const pending = new Map()

    /** Every task in a folder: its notes with a status, the folder's own note left out */
    const tasks = (folder) =>
      ctx.vault
        .notes()
        .filter((n) => n.folder === folder && n.path !== homePath(folder) && n.frontmatter?.status !== undefined)
        .map((n) => {
          const status = pending.get(n.path) ?? String(n.frontmatter.status)
          if (pending.get(n.path) === String(n.frontmatter.status)) pending.delete(n.path)
          const id = n.frontmatter.id ? String(n.frontmatter.id) : ''
          // The note is named "CAB-3 Fix the porch": the card shows the id once
          const title = id && n.title.startsWith(`${id} `) ? n.title.slice(id.length + 1) : n.title
          return { path: n.path, title, id, assignee: n.frontmatter.assignee ? String(n.frontmatter.assignee) : '', status }
        })
        .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }))

    /**
     * The next free id, one past the highest in the folder. The note list can lag a moment
     * behind a note just made, so the last id given out counts too
     */
    const issued = new Map()
    const nextId = (folder) => {
      const { key } = settings(folder)
      const used = tasks(folder).map((t) => Number(new RegExp(`^${key}-(\\d+)$`).exec(t.id)?.[1] ?? 0))
      const n = Math.max(0, issued.get(`${folder}/${key}`) ?? 0, ...used) + 1
      issued.set(`${folder}/${key}`, n)
      return `${key}-${n}`
    }

    const rooms = new Map()
    const live = (folder) => {
      if (!rooms.has(folder)) rooms.set(folder, ctx.live.channel(`board/${folder}`))
      return rooms.get(folder)
    }

    /** Move a task: change its status property, and tell everyone on the board */
    const move = async (folder, path, status) => {
      if (!settings(folder).statuses.includes(status)) throw new Error(`"${status}" is not a column on this board`)
      // Only this board's own tasks: a dropped link or a typo never touches another note
      if (!tasks(folder).some((t) => t.path === path)) throw new Error(`"${path}" is not a task on this board`)
      await ctx.vaultWrite.update(path, (text) => (text === null ? null : setProperty(text, 'status', status)))
      live(folder).send({ type: 'moved', path, status })
    }

    /** Make a task note with the next id. Returns its path */
    const create = async (folder, title, status) => {
      const s = status ?? settings(folder).statuses[0]
      if (!settings(folder).statuses.includes(s)) throw new Error(`"${s}" is not a column on this board`)
      if (!String(title).trim()) throw new Error('The task needs a title')
      const id = nextId(folder)
      const path = await ctx.vaultWrite.create(folder, `${id} ${String(title).replace(/[\\/:*?"<>|#^[\]]/g, ' ').trim()}`, `---\nid: ${id}\nstatus: ${s}\n---\n`)
      live(folder).send({ type: 'created', path })
      return { id, path }
    }

    ctx.ui.addView({
      id: 'board',
      title: 'Tasks',
      icon: '✅',
      render(el, { arg }) {
        const folder = arg || DEFAULT_FOLDER
        el.innerHTML = `<style>${CSS}</style><div class="board"><header class="board-head"><h1></h1></header><div class="board-cols"></div></div>`
        el.querySelector('h1').textContent = folder
        const cols = el.querySelector('.board-cols')

        const draw = () => {
          const { statuses } = settings(folder)
          const all = tasks(folder)
          cols.replaceChildren(
            ...statuses.map((status, i) => {
              const col = document.createElement('section')
              col.className = 'board-col'
              col.setAttribute('aria-label', status)
              const mine = all.filter((t) => t.status === status)
              const h = document.createElement('h2')
              h.textContent = `${status} · ${mine.length}`
              const list = document.createElement('ul')
              for (const t of mine) list.append(card(t, statuses, i))
              col.append(h, list, addForm(status))
              // Drop a card here to move it. The arrow buttons on each card do the same by keyboard
              col.addEventListener('dragover', (e) => e.preventDefault())
              col.addEventListener('drop', (e) => {
                e.preventDefault()
                const path = e.dataTransfer.getData('text/plain')
                if (path) void act(() => move(folder, path, status), path, status)
              })
              return col
            }),
          )
        }

        /** One task card: its id and title (opens the note), and buttons to move it */
        const card = (t, statuses, i) => {
          const li = document.createElement('li')
          li.className = 'board-card'
          li.draggable = true
          li.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/plain', t.path))
          const open = document.createElement('button')
          open.type = 'button'
          open.className = 'board-title'
          open.textContent = t.title
          open.onclick = () => ctx.workspace.openNote(t.path)
          const meta = document.createElement('div')
          meta.className = 'board-meta muted'
          meta.textContent = [t.id, t.assignee].filter(Boolean).join(' · ')
          const moves = document.createElement('div')
          moves.className = 'board-moves'
          for (const [label, to] of [['←', statuses[i - 1]], ['→', statuses[i + 1]]]) {
            if (!to) continue
            const b = document.createElement('button')
            b.type = 'button'
            b.textContent = label
            b.setAttribute('aria-label', `Move ${t.title} to ${to}`)
            b.onclick = () => void act(() => move(folder, t.path, to), t.path, to)
            moves.append(b)
          }
          li.append(open, meta, moves)
          return li
        }

        /** "New task" at the bottom of a column */
        const addForm = (status) => {
          // A plain field, not a <form>: forms never submit inside a plugin's sandbox
          const input = document.createElement('input')
          input.className = 'board-add'
          input.setAttribute('aria-label', `New task in ${status}`)
          input.placeholder = 'New task'
          input.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return
            const title = input.value.trim()
            if (!title) return
            input.value = ''
            void act(() => create(folder, title, status))
          })
          return input
        }

        /** Run a change. With a move, the card goes to its new column right away */
        const act = async (fn, path, status) => {
          if (path) {
            pending.set(path, status)
            draw()
          }
          try {
            await fn()
          } catch (err) {
            if (path) pending.delete(path)
            ctx.workspace.notify(err.message, { kind: 'error' })
          }
          draw()
        }

        const subs = [
          ctx.vault.on(() => draw()),
          // Someone else moved a card: show it now, before their change syncs here
          live(folder).on((data) => {
            if (data?.type === 'moved' && typeof data.path === 'string' && typeof data.status === 'string') pending.set(data.path, data.status)
            draw()
          }),
        ]
        draw()
        return () => subs.forEach((s) => s.dispose())
      },
    })

    ctx.ui.addCommand({ id: 'open', title: 'Open tasks board', icon: '✅', run: () => ctx.ui.openView('board', DEFAULT_FOLDER) })

    // -- What the AI chat can do ---------------------------------------------------------

    ctx.agent.addInstructions('Tasks are notes with id and status properties in a folder (Tasks/ by default). Use tasks__list_tasks, tasks__create_task and tasks__move_task for them, so ids stay unique.')

    const folderParam = { type: 'string', description: `Folder of the board. Default "${DEFAULT_FOLDER}"` }
    ctx.agent.addTool({
      name: 'list_tasks',
      description: 'List the tasks on a board with their id, status, assignee and note path.',
      parameters: { type: 'object', properties: { folder: folderParam } },
      run: ({ folder }) => {
        const f = String(folder || DEFAULT_FOLDER)
        const list = tasks(f)
        return list.length ? list.map((t) => `${t.id} [${t.status}] ${t.title}${t.assignee ? ` (${t.assignee})` : ''} -> ${t.path}`).join('\n') : `No tasks in ${f}. Columns: ${settings(f).statuses.join(', ')}.`
      },
    })
    ctx.agent.addTool({
      name: 'create_task',
      description: 'Make a task with the next free id. Returns its id and path.',
      parameters: { type: 'object', properties: { folder: folderParam, title: { type: 'string' }, status: { type: 'string', description: 'Column. Default: the first one' } }, required: ['title'] },
      run: async ({ folder, title, status }) => {
        const r = await create(String(folder || DEFAULT_FOLDER), String(title), status ? String(status) : undefined)
        return `Created ${r.id} at ${r.path}`
      },
    })
    ctx.agent.addTool({
      name: 'move_task',
      description: 'Move a task to another column by its id (like "CAB-3").',
      parameters: { type: 'object', properties: { folder: folderParam, id: { type: 'string' }, status: { type: 'string' } }, required: ['id', 'status'] },
      run: async ({ folder, id, status }) => {
        const f = String(folder || DEFAULT_FOLDER)
        const t = tasks(f).find((x) => x.id === String(id))
        if (!t) throw new Error(`No task ${id} in ${f}`)
        await move(f, t.path, String(status))
        return `Moved ${id} to ${status}`
      },
    })
  },
}

const CSS = `
.board { display: flex; flex-direction: column; height: 100%; }
.board-head { padding: 12px 16px; border-bottom: 1px solid var(--h-border); }
.board-head h1 { font-size: 15px; margin: 0; }
.board-cols { flex: 1; min-height: 0; display: flex; gap: 12px; padding: 12px 16px; overflow-x: auto; }
.board-col { width: 260px; flex: none; display: flex; flex-direction: column; gap: 8px; background: var(--h-bg-subtle); border-radius: 8px; padding: 8px; overflow-y: auto; }
.board-col h2 { font-size: 12px; text-transform: capitalize; color: var(--h-text-muted); margin: 0; padding: 4px; }
.board-col ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.board-card { background: var(--h-surface); border: 1px solid var(--h-border); border-radius: 6px; padding: 8px; cursor: grab; }
.board-title { all: unset; cursor: pointer; display: block; overflow-wrap: anywhere; }
.board-title:focus-visible { outline: 2px solid var(--h-focus); }
.board-meta { font-size: 12px; margin-top: 2px; }
.board-moves { display: flex; gap: 4px; justify-content: flex-end; }
.board-moves button { padding: 0 8px; }
.board-add { width: 100%; box-sizing: border-box; }
`
