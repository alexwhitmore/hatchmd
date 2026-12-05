// A complete community plugin. Plain ES module, no build step.
// Hatch reads manifest.json when the vault opens, and loads this file only
// after you turn the plugin on in Settings, Plugins.

export default {
  activate(ctx) {
    const count = () => {
      const text = ctx.editor.active()?.view.state.doc.textContent ?? ''
      return (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length
    }
    const goal = () => {
      const fm = ctx.editor.active()?.getFrontmatter() ?? ''
      const m = /^goal:\s*(\d+)/m.exec(fm)
      return m ? Number(m[1]) : null
    }

    ctx.ui.addStatusItem({
      id: 'goal',
      priority: 5,
      text() {
        const g = goal()
        if (!g) return ''
        const n = count()
        return n >= g ? `Goal reached · ${n}/${g}` : `${Math.round((n / g) * 100)}% of ${g} words`
      },
    })

    ctx.ui.addCommand({
      id: 'set-goal',
      title: 'Set a word goal for this note',
      icon: '🎯',
      run() {
        const editor = ctx.editor.active()
        if (!editor) return
        const raw = editor.getFrontmatter()
        const line = 'goal: 500'
        const next = raw ? raw.replace(/^goal:.*$/m, '').replace(/\n---\n?$/, `\n${line}\n---\n`).replace(/\n\n+/g, '\n') : `---\n${line}\n---\n`
        editor.setFrontmatter(next)
        ctx.workspace.notify('Goal set to 500 words. Change it in the note properties.')
      },
    })
  },
}
