import { type FileChangePreview, type SessionsBridge, type SessionsStatus, type Tool, TOOL_NAMES } from '@hatch/sessions'
import { useState } from 'react'
import { useLive } from '../sessionsLive.ts'
import { tilde, TOOLS, why } from '../sessionsText.ts'
import { useStore } from '../store.ts'
import { DiffView, noteDiff } from './DiffView.tsx'
import { Button, Confirm, Dialog, IconButton, Segmented, Switch } from './ui.tsx'

/**
 * Setting up Agent sessions: which folders Hatch reads, each tool's hooks
 * (shown as a change to its settings file first), and how long Hatch keeps
 * its copy.
 */

const KEEP: { value: string; label: string }[] = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
  { value: '0', label: 'Forever' },
]
const HOOK_TEXT: Partial<Record<SessionsStatus['hooks'][Tool], string>> = {
  none: 'Not on this computer',
  on: 'Hooks are on',
  unsupported: 'Hooks need a Unix shell, so they aren’t available on Windows yet',
}

/** Focus moves to the preview a switch opened, so a keyboard or screen reader finds it. Stable, so it runs once per preview */
const focusOnShow = (h: HTMLElement | null) => h?.focus()

export function SessionsSetup({ open, onClose, bridge, status }: { open: boolean; onClose(): void; bridge: SessionsBridge; status: SessionsStatus }) {
  const store = useStore()
  const [hookPreview, setHookPreview] = useState<{ tool: Tool; on: boolean; changes: FileChangePreview[] } | null>(null)
  const [busy, setBusy] = useState(false)
  // Shortening deletes sessions older than the new limit, so it asks first
  const [shorter, setShorter] = useState<0 | 30 | 90 | 365 | null>(null)
  const rules = Object.entries(status.folders).toSorted(([a], [b]) => a.localeCompare(b))
  const fail = (what: string) => () => store.notify(what, 'warning')

  const askHooks = async (tool: Tool, on: boolean) => {
    try {
      const changes = await bridge.previewHooks(tool, on)
      // Already as asked in every file: nothing to show
      if (changes.length) setHookPreview({ tool, on, changes })
      else await bridge.setHooks(tool, on)
    } catch (e) {
      const message = why(e, '')
      store.notify(/Windows|list/.test(message) ? message : `Hatch can’t read ${TOOL_NAMES[tool]}’s settings file, so it won’t change it.`, 'warning')
    }
  }
  const setHooks = async () => {
    if (!hookPreview) return
    setBusy(true)
    try {
      if (await bridge.setHooks(hookPreview.tool, hookPreview.on)) setHookPreview(null)
    } catch (e) {
      const message = why(e, '')
      store.notify(/changed while/.test(message) ? message : 'The hooks could not be changed.', 'warning')
    } finally {
      setBusy(false)
    }
  }
  const setKeep = (days: 0 | 30 | 90 | 365) => {
    const longer = days === 0 || (status.keepDays !== 0 && days >= status.keepDays)
    if (longer) void bridge.setKeep(days).catch(fail('That could not be changed.'))
    else setShorter(days)
  }

  return (
    <>
      <Dialog open={open} onClose={onClose} title="Set up agent sessions" className="h-sessions-dialog h-sessions-setup">
        <div className="h-sessions-dialog-body">
          <h3 className="h-settings-section">Folders</h3>
          <p className="h-settings-intro">Hatch only reads sessions from folders you include. Its copy is locked with this computer’s keychain.</p>
          {status.newFolders.map((f) => (
            <div key={f.folder} className="h-setting">
              <div className="h-setting-text">
                <span className="h-setting-label">{tilde(f.folder, status.home)}</span>
                <p className="h-setting-desc">
                  {f.sessions} {f.sessions === 1 ? 'session' : 'sessions'}, not read yet
                </p>
              </div>
              <div className="h-setting-control h-row-actions">
                <Button onClick={() => void bridge.setFolder(f.folder, 'exclude').catch(fail('That folder could not be set.'))}>Skip</Button>
                <Button variant="primary" onClick={() => void bridge.setFolder(f.folder, 'include').catch(fail('That folder could not be set.'))}>
                  Include
                </Button>
              </div>
            </div>
          ))}
          {rules.map(([folder, rule]) => (
            <div key={folder} className="h-setting">
              <div className="h-setting-text">
                <span className="h-setting-label">{tilde(folder, status.home)}</span>
                <p className="h-setting-desc">{rule === 'include' ? 'Read, with the folders inside it' : 'Skipped, with the folders inside it'}</p>
              </div>
              <div className="h-setting-control h-row-actions">
                <Segmented
                  label={`Sessions in ${tilde(folder, status.home)}`}
                  value={rule}
                  options={[
                    { value: 'include', label: 'Read' },
                    { value: 'exclude', label: 'Skip' },
                  ]}
                  onChange={(r) => void bridge.setFolder(folder, r)}
                />
                <IconButton icon="x" label={`Ask again about ${tilde(folder, status.home)}`} onClick={() => void bridge.setFolder(folder, null)} />
              </div>
            </div>
          ))}
          {!status.newFolders.length && !rules.length && <p className="h-setting-desc">No agent has worked on this computer yet.</p>}

          <h3 className="h-settings-section">Claude Code accounts</h3>
          <p className="h-settings-intro">Hatch reads every account: ~/.claude, and folders next to it like ~/.claude-work. Add any other folder an account’s CLAUDE_CONFIG_DIR points at.</p>
          {status.accounts.map((a) => (
            <div key={a.dir} className="h-setting">
              <div className="h-setting-text">
                <span className="h-setting-label">{a.dir}</span>
                <p className="h-setting-desc">{a.name ? `Sessions show as Claude Code (${a.name})` : 'Sessions show as Claude Code'}</p>
              </div>
              {a.added && <IconButton icon="x" label={`Stop reading ${a.dir}`} onClick={() => void bridge.removeAccount(a.dir).catch(fail('That account could not be taken out.'))} />}
            </div>
          ))}
          <div className="h-row-actions h-sessions-add">
            <Button icon="plus" onClick={() => void bridge.addAccount().catch((e: unknown) => store.notify(why(e, 'That folder could not be added.'), 'warning'))}>
              Add a folder
            </Button>
          </div>

          {bridge.workNotes && <WorkNotes bridge={bridge} home={status.home} />}

          <h3 className="h-settings-section">Hooks</h3>
          <p className="h-settings-intro">
            With hooks, each agent tells Hatch when a turn starts or ends, or when it waits on a permission. That’s what puts sessions in Needs you the moment they stop.
          </p>
          {TOOLS.map((t) => (
            <div key={t} className="h-setting">
              <div className="h-setting-text">
                <span className="h-setting-label" aria-hidden="true">
                  {TOOL_NAMES[t]}
                </span>
                <p className="h-setting-desc">{HOOK_TEXT[status.hooks[t]] ?? (t === 'codex' ? 'Off. Codex asks you to trust new hooks in /hooks.' : 'Off')}</p>
              </div>
              {(status.hooks[t] === 'on' || status.hooks[t] === 'off') && <Switch checked={status.hooks[t] === 'on'} label={`Hooks for ${TOOL_NAMES[t]}`} onChange={(on) => void askHooks(t, on)} />}
            </div>
          ))}
          {hookPreview && (
            <section className="h-sessions-preview-file" aria-label={`Changes to ${TOOL_NAMES[hookPreview.tool]}’s settings`}>
              {hookPreview.changes.map((c, i) => (
                <div key={c.file}>
                  <h3 tabIndex={-1} ref={i === 0 ? focusOnShow : undefined}>
                    {c.file}
                  </h3>
                  <DiffView diff={noteDiff(c.before, c.after)} label={`Changes to ${c.file}`} />
                </div>
              ))}
              <div className="h-row-actions">
                <Button onClick={() => setHookPreview(null)}>Cancel</Button>
                <Button variant="primary" loading={busy} onClick={() => void setHooks()}>
                  {hookPreview.on ? 'Add hooks' : 'Take hooks out'}
                </Button>
              </div>
            </section>
          )}

          <h3 className="h-settings-section">Hatch’s copy</h3>
          <div className="h-setting">
            <div className="h-setting-text">
              <span className="h-setting-label">Keep sessions for</span>
              <p className="h-setting-desc">Agents delete old sessions on their own. Hatch keeps its copy this long.</p>
            </div>
            <Segmented label="Keep sessions for" value={String(status.keepDays)} options={KEEP} onChange={(v) => setKeep(Number(v) as 0 | 30 | 90 | 365)} />
          </div>
          <div className="h-setting">
            <div className="h-setting-text">
              <span className="h-setting-label">Delete Hatch’s copy</span>
              <p className="h-setting-desc">Each tool’s own files stay as they are.</p>
            </div>
            {/* The system asks first */}
            <Button variant="danger" onClick={() => void bridge.clear().catch(fail('Hatch’s copy could not be deleted.'))}>
              Delete copy
            </Button>
          </div>
        </div>
        <div className="h-confirm-actions">
          <Button onClick={onClose}>Done</Button>
        </div>
      </Dialog>
      <Confirm
        open={shorter !== null}
        title="Keep sessions for less time?"
        body={`Hatch deletes its copy of sessions older than ${KEEP.find((k) => k.value === String(shorter))?.label ?? 'that'}. Each tool’s own files stay as they are.`}
        action="Delete older sessions"
        onResult={(ok) => {
          const days = shorter
          setShorter(null)
          if (ok && days !== null) void bridge.setKeep(days).catch(fail('That could not be changed.'))
        }}
      />
    </>
  )
}

/**
 * Work notes: one folder's sessions (a day job's) are read apart, and what was decided and learned there is
 * kept in a vault of its own, never the one open here. Its sessions stay out of everything else in Hatch.
 */
function WorkNotes({ bridge, home }: { bridge: SessionsBridge; home: string }) {
  const store = useStore()
  const state = useLive(bridge, 'work-notes', (b) => b.workNotes?.() ?? Promise.resolve(null))
  if (!state) return null
  const pick = (fn: (() => Promise<boolean>) | undefined) => () => void fn?.().catch((e: unknown) => store.notify(why(e, 'That folder could not be chosen.'), 'warning'))
  return (
    <>
      <h3 className="h-settings-section">Work notes</h3>
      <p className="h-settings-intro">
        Sessions in your work folder are read apart from everything else here, and what was decided and learned in them goes only to a vault of its own, for agents working in the work folder. Nothing
        from the work folder itself is copied.
      </p>
      <div className="h-setting">
        <div className="h-setting-text">
          <span className="h-setting-label">Work folder</span>
          <p className="h-setting-desc">{state.folder ? tilde(state.folder, home) : 'Not set'}</p>
        </div>
        <Button onClick={pick(bridge.pickWorkFolder)}>{state.folder ? 'Change' : 'Choose'}</Button>
      </div>
      <div className="h-setting">
        <div className="h-setting-text">
          <span className="h-setting-label">Work vault</span>
          <p className="h-setting-desc">
            {state.vault ? `${tilde(state.vault, home)}${state.folder ? `, ${state.kept === 1 ? '1 note reaches' : `${state.kept} notes reach`} agents` : ''}` : 'Not set'}
          </p>
        </div>
        <Button onClick={pick(bridge.pickWorkVault)}>{state.vault ? 'Change' : 'Choose'}</Button>
      </div>
      {(state.folder || state.vault) && (
        <div className="h-row-actions h-sessions-add">
          <Button onClick={() => void bridge.workNotesOff?.().catch(() => store.notify('Work notes could not be turned off.', 'warning'))}>Turn off work notes</Button>
        </div>
      )}
    </>
  )
}
