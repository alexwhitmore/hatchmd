import { readSiteConfig } from '@hatch/publish'
import { useEffect, useId, useState } from 'react'
import { isCandidate } from '../candidate.ts'
import { candidateVars, emailTemplates, type EmailTemplate, fillTemplate, mailtoLink, recordCandidateEmail, TEMPLATES, writeStarterTemplates } from '../careersMail.ts'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { Dialog } from './ui.tsx'
import { Select } from './Select.tsx'

/**
 * Write to a candidate from their note or the hiring board. Pick a template,
 * change anything, then it opens in your email app, sent from your own
 * address. Stays mounted once opened, so focus goes back where it was.
 */
export default function EmailCandidate() {
  const store = useStore()
  const path = useAppState((s) => s.emailCandidate)
  const vault = useAppState((s) => s.vault)
  const note = path ? vault?.get(path) : null
  const open = !!path && isCandidate(note)
  const [templates, setTemplates] = useState<EmailTemplate[] | null>(null)
  const [company, setCompany] = useState('')
  const [picked, setPicked] = useState('')
  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const ids = { tpl: useId(), subject: useId(), text: useId(), help: useId() }

  // Read the team's templates when the dialog opens for a candidate. Only then: a later account update doesn't touch what's typed.
  useEffect(() => {
    if (!path || !vault) return
    let live = true
    const load = async () => {
      try {
        const [list, config] = await Promise.all([emailTemplates(vault), readSiteConfig(vault)])
        const n = vault.get(path)
        if (!live || !n) return
        const first = list[0]
        const vars = candidateVars(n, config?.title ?? '', store.state.account.user?.name || '')
        setTemplates(list)
        setCompany(config?.title ?? '')
        setPicked(first?.name ?? '')
        setSubject(first ? fillTemplate(first.subject, vars) : '')
        setText(first ? fillTemplate(first.body, vars) : '')
        setError(null)
      } catch (e) {
        if (live) setError(`The templates couldn’t be read: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    void load()
    return () => {
      live = false
    }
  }, [path, vault, store])

  const close = () => store.set({ emailCandidate: null })
  const pick = (name: string) => {
    const t = templates?.find((x) => x.name === name)
    setPicked(name)
    if (!t || !note) return
    const vars = candidateVars(note, company, store.state.account.user?.name || '')
    setSubject(fillTemplate(t.subject, vars))
    setText(fillTemplate(t.body, vars))
  }
  const editTemplates = async () => {
    if (!vault) return
    try {
      const first = await writeStarterTemplates(vault)
      close()
      store.open(first)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  const to = note ? String(note.frontmatter.email) : ''
  const ready = !!templates && !!subject.trim() && !!text.trim()

  return (
    <Dialog open={open} onClose={close} title={`Email ${note?.title ?? ''}`} className="h-import h-email-candidate" describedBy={ids.help}>
      <button type="button" className="h-icon-btn h-dialog-close" aria-label="Close" onClick={close}>
        <Icon name="x" size={14} />
      </button>
      <p className="h-settings-intro" id={ids.help}>
        To {to}. It opens in your email app, so it comes from your address and replies come to you.{' '}
        <button type="button" className="h-linkbtn" onClick={() => void editTemplates()}>
          Edit the templates
        </button>{' '}
        in {TEMPLATES}.
      </p>
      <div className="h-email-candidate-form">
        {templates && templates.length > 0 && (
          <div className="h-field">
            <label htmlFor={ids.tpl}>Template</label>
            <Select id={ids.tpl} value={picked} options={templates.map((t) => ({ value: t.name, label: t.name }))} onChange={pick} />
          </div>
        )}
        <div className="h-field">
          <label htmlFor={ids.subject}>Subject</label>
          <input id={ids.subject} className="h-input" value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} />
        </div>
        <div className="h-field">
          <label htmlFor={ids.text}>Message</label>
          <textarea id={ids.text} className="h-input h-textarea" rows={8} value={text} maxLength={6000} onChange={(e) => setText(e.target.value)} />
        </div>
        {error && (
          <p className="h-form-error" role="alert">
            <Icon name="alert" size={14} /> {error}
          </p>
        )}
        <div className="h-confirm-actions">
          <button type="button" className="h-btn" onClick={close}>
            Cancel
          </button>
          {/* A real link: the browser hands mailto: to the mail app, no new tab */}
          <a
            className="h-btn primary"
            href={ready ? mailtoLink(to, subject.trim(), text) : undefined}
            role={ready ? undefined : 'link'}
            aria-disabled={!ready}
            onClick={(e) => {
              if (!ready || !note) {
                e.preventDefault()
                setError('Add a subject and a message')
                return
              }
              const n = note
              const s = subject.trim()
              close()
              void recordCandidateEmail(store, n, s).then((ok) => {
                if (!ok) store.notify(`Opened an email to ${n.title}. It couldn’t be noted in their note.`, 'warning')
              })
            }}
          >
            Open in email app
          </a>
        </div>
      </div>
    </Dialog>
  )
}
