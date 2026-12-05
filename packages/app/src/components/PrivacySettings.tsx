import { CRASH_REPORTS, PERF_TRACES, type PrivacyChoices } from '@hatch/platform'
import type { SessionsStatus } from '@hatch/sessions'
import { hasWebMcp } from '@hatch/webmcp'
import { useEffect, useState } from 'react'
import { WEBMCP_CHANGED, WEBMCP_SETTING } from '../ai/webmcpSetting.ts'
import { useAppState, useStore } from '../store.ts'
import { SwitchRow } from './ui.tsx'

/**
 * Settings, Privacy: one switch for each thing Hatch sends without being
 * asked each time, each saying what it sends. Hatch collects no usage data or
 * analytics, so there is nothing else to list. Crash reports are off until
 * the person turns them on.
 */
export function PrivacySettings() {
  const store = useStore()
  const { privacy, sessions } = store.platform
  // The desktop app keeps the choice in main, the web and mobile apps in this device's settings
  const [crash, setCrash] = useState(() => (privacy?.crashReports ? privacy.crashReports() : store.platform.settings.get<boolean>(CRASH_REPORTS, false) === true))
  const [desktop, setDesktop] = useState<PrivacyChoices | null>(null)
  const [agents, setAgents] = useState<SessionsStatus | null>(null)
  const [traces, setTraces] = useState(() => store.platform.settings.get<boolean>(PERF_TRACES, false) === true)
  // Only for a server whose operator set up tracing, which it says on every answer
  const signedIn = useAppState((s) => !!s.account.user)
  const hasServer = signedIn && store.accountClient?.tracesRequests?.() === true
  // What the desktop shell keeps (it reads them at start), and whether the Claude Code check is on
  useEffect(() => {
    let live = true
    void privacy?.get().then(
      (c) => live && setDesktop(c),
      () => {},
    )
    void sessions?.status().then(
      (s) => live && setAgents(s),
      () => {},
    )
    return () => {
      live = false
    }
  }, [privacy, sessions])

  const changeCrash = (on: boolean) => {
    if (!privacy) {
      store.platform.settings.set(CRASH_REPORTS, on)
      setCrash(on)
      return
    }
    setCrash(on)
    void privacy.set({ crashReports: on }).catch(() => {
      setCrash(!on)
      store.notify('That could not be changed.', 'warning')
    })
  }
  const changeTraces = (on: boolean) => {
    store.platform.settings.set(PERF_TRACES, on)
    setTraces(on)
  }
  const [browserAgent, setBrowserAgent] = useState(() => store.platform.settings.get<boolean>(WEBMCP_SETTING, true) !== false)
  const changeBrowserAgent = (on: boolean) => {
    store.platform.settings.set(WEBMCP_SETTING, on)
    setBrowserAgent(on)
    dispatchEvent(new Event(WEBMCP_CHANGED))
  }
  const changeUpdates = (on: boolean) => {
    setDesktop((d) => (d ? { ...d, updates: on } : d))
    void privacy?.set({ updates: on }).catch(() => store.notify('That could not be changed.', 'warning'))
  }
  const changeCheck = async (on: boolean) => {
    if (!sessions) return
    try {
      if (await sessions.setCheck(on)) setAgents(await sessions.status())
    } catch {
      store.notify('That could not be changed.', 'warning')
    }
  }

  return (
    <div className="h-privacy">
      <p className="h-settings-intro">
        Hatch collects no usage data or analytics. These are the only things it sends on its own. Sync, sharing, publishing and AI chat send what you ask, when you use them.
      </p>
      <SwitchRow
        label="Send crash reports"
        checked={crash}
        onChange={changeCrash}
        description="When something breaks, Hatch sends the error, where in its own code it happened, the app version and your operating system. Never your notes, file names or anything you typed. Off until you turn it on."
      />
      {hasServer && (
        <SwitchRow
          label="Send performance traces"
          checked={traces}
          onChange={changeTraces}
          description="Lets your Hatch server time your requests to it, like sync, and send those timings to the monitoring service its operator chose. Each timing has the kind of request, how long it took, whether it worked and a few counts. Never your notes, file names, email or account. Off until you turn it on, and off again when you sign out."
        />
      )}
      {privacy && desktop && (
        <SwitchRow
          label="Check for updates"
          checked={desktop.updates}
          onChange={changeUpdates}
          description="Asks GitHub for the newest version when Hatch opens and every few hours, which sends your app version and operating system. Applies the next time Hatch opens."
        />
      )}
      {hasWebMcp() && (
        <SwitchRow
          label="Let your browser's AI use Hatch"
          checked={browserAgent}
          onChange={changeBrowserAgent}
          description="When you ask the AI built into your browser to do something here, it can search, read, write and edit your notes and run commands directly, instead of reading the screen and clicking. It acts only when you ask it, and you can undo its changes. What it reads goes to your browser's AI."
        />
      )}
      {sessions && agents?.claudeFound && (
        <SwitchRow
          label="Check suggestions with Claude Code"
          checked={agents.checkWithClaude}
          onChange={(on) => void changeCheck(on)}
          description="In Agent sessions, your own Claude Code reads each suggested rule and what you said, and sends them to Anthropic with your Claude Code sign-in. Off until you turn it on."
        />
      )}
    </div>
  )
}

/** Settings, About */
export function About() {
  return (
    <div className="h-about">
      <p className="h-settings-intro">
        <strong>Hatch</strong> is a notes app for you and your agents. Notes are plain Markdown files in a folder you own.
      </p>
      <p className="h-settings-intro">Open source, MIT licensed. Fonts: Inter, JetBrains Mono and Source Serif 4 (SIL Open Font License). Icons: Lucide (ISC).</p>
    </div>
  )
}
