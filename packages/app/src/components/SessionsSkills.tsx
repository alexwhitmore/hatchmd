import { type QuietRule, readSkill, type SessionsBridge, SKILLS_FOLDER, skillHash, skillName, type SkillSource } from '@hatch/sessions'
import { useState } from 'react'
import { useLive } from '../sessionsLive.ts'
import { tilde } from '../sessionsText.ts'
import { useAppState, useStore } from '../store.ts'
import { Button } from './ui.tsx'

const TEMPLATE = `---
description: When to use this skill, in one line. Agents read this to decide.
---

# What it does

1. The steps, in order.
`

/** One source for skills: each note in the "Agent skills" folder goes to Claude Code and Codex as a skill */
export function SkillsRow({ bridge }: { bridge: SessionsBridge }) {
  const store = useStore()
  const where = useLive(bridge, 'skills', (b) => b.skills?.() ?? Promise.resolve(null))
  // A string, so the selector's answer stays the same between renders when nothing changed
  const listed = useAppState((s) =>
    s.vault?.hasFolder(SKILLS_FOLDER)
      ? s.vault
          .folderContents(SKILLS_FOLDER)
          .files.filter((f) => f.endsWith('.md') && !f.slice(SKILLS_FOLDER.length + 1).includes('/'))
          .join('\n')
      : '',
  )
  const notes = listed ? listed.split('\n') : []
  const [busy, setBusy] = useState(false)
  if (!where || !bridge.applySkills || !where.targets.length) return null
  const create = async () => {
    const n = await store.state.vault?.create(SKILLS_FOLDER, 'New skill', TEMPLATE)
    if (n) store.open(n.path)
  }
  const update = async () => {
    setBusy(true)
    try {
      const skills: SkillSource[] = []
      const bad: string[] = []
      const keep: string[] = []
      for (const path of notes) {
        const title = path.slice(SKILLS_FOLDER.length + 1, -3)
        const text = await store.currentText(path)
        const s = text === null ? { error: 'it couldn’t be read' } : readSkill(path, text)
        if ('error' in s) {
          bad.push(`${title}: ${s.error}`)
          // Its copy stays: the note is there, just not usable now
          keep.push(skillName(path))
        } else if (skills.some((x) => x.name === s.name)) bad.push(`${title}: another note has the same name`)
        else skills.push(s)
      }
      if (bad.length) store.notify(`Not copied: ${bad.slice(0, 3).join('. ')}`, 'warning')
      // Which vault wrote a skill: a deleted note only takes out copies from this vault
      const source = skillHash(store.state.vaultLocation || store.state.vaultName)
      const r = await bridge.applySkills!({ skills, keep, source })
      if (r.changed < 0) return
      const notes2 = [...r.failed.map((f) => `Not done: ${f}`), ...r.skipped.map((f) => `Left alone: ${f}`)].slice(0, 3)
      const more = r.later ? ` Update again for ${r.later} more.` : ''
      store.notify(
        `${r.changed ? `Updated ${r.changed} ${r.changed === 1 ? 'skill copy' : 'skill copies'}.` : 'Every agent already has these skills.'}${more}${notes2.length ? ` ${notes2.join('. ')}.` : ''}`,
        r.failed.length || r.skipped.length ? 'warning' : undefined,
      )
    } catch (e) {
      store.notify(e instanceof Error && e.message ? e.message : 'The skills could not be copied.', 'warning')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="h-sessions-rules h-sessions-skills">
      <div>
        <h2>Agent skills</h2>
        <p>{`Each note in the folder “${SKILLS_FOLDER}” becomes a skill in ${where.targets.join(', ')}. You write it once here. ${notes.length ? `${notes.length} ${notes.length === 1 ? 'note' : 'notes'} now.` : 'No notes yet.'}`}</p>
      </div>
      <div className="h-row-actions">
        <Button onClick={() => void create()}>New skill</Button>
        <Button variant="primary" loading={busy} onClick={() => void update()}>
          Update skills
        </Button>
      </div>
    </div>
  )
}

/** A skill note started from a rule: the rule as its body, and a description for the person to finish */
const skillFromRule = (rule: string) => `---
description: When to use this skill, in one line. Agents read this to decide.
---

${rule}
`

/** A note title from a rule's first words */
const titleOf = (rule: string) => {
  const words = rule
    .replace(/[`*_[\]()]/g, '')
    .split(/\s+/)
    .slice(0, 6)
    .join(' ')
  return (
    words
      .replace(/[\\/:*?"<>|#^]/g, '')
      .replace(/[.,;:!]+$/, '')
      .trim() || 'New skill'
  )
}

/** Rules in the instruction files that no recent session touched: each costs tokens on every call */
export function QuietRules({ list, home }: { list: QuietRule[] | undefined; home: string }) {
  const store = useStore()
  if (!list?.length) return null
  const total = list.reduce((n, r) => n + r.tokens, 0)
  const make = async (r: QuietRule) => {
    const n = await store.state.vault?.create(SKILLS_FOLDER, titleOf(r.line), skillFromRule(r.line))
    if (n) store.open(n.path)
  }
  return (
    <section aria-labelledby="h-usage-quiet" className="h-usage-quiet">
      <h2 id="h-usage-quiet" className="h-settings-section">
        Rules that never came up
      </h2>
      <p className="h-help">{`No session in the 30 days before touched what these are about, yet together they add about ${total.toLocaleString()} tokens to every call. A rule for something that rarely happens fits better as a skill, which agents load only when the task fits. Make it a skill, then take the line out of its file.`}</p>
      <ul className="h-sessions-list" aria-label="Rules that never came up">
        {list.map((r) => (
          <li key={`${r.repo ?? ''}${r.line}`} className="h-followup">
            <div className="h-followup-text">
              <span className="h-followup-rule">{r.line}</span>
              <span className="h-followup-meta">{`In ${r.files.map((f) => tilde(f, home)).join(', ')}. About ${r.tokens} tokens a call.`}</span>
            </div>
            <Button size="sm" onClick={() => void make(r)}>
              Make it a skill
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}
