import type { httpSites, RemoteSite, SiteNotify } from '@hatch/publish'
import { useEffect, useId, useRef, useState } from 'react'
import { isAction, usePending } from '../actions.ts'
import { useAppState, useStore } from '../store.ts'
import { Icon } from './Icon.tsx'
import { SwitchRow } from './ui.tsx'

type Sites = ReturnType<typeof httpSites>

/** The last settings seen, per account and site, so the section shows them at once next time */
const CACHE_KEY = 'sites:notify'

/** Whether the owner hears by email about form responses and job applications while the app is closed */
export function SiteNotifySettings({ sites, site }: { sites: Sites; site: RemoteSite }) {
  const store = useStore()
  const cacheKey = `${CACHE_KEY}:${useAppState((s) => s.account.user?.id) ?? ''}`
  const [all, setAll] = useState<Record<string, SiteNotify>>(() => store.platform.settings.get<Record<string, SiteNotify>>(cacheKey, {}))
  const [error, setError] = useState<string | null>(null)
  const h = useId()
  /** Counts the server's answers to changes, so a read that started before one can't put the old value back */
  const answers = useRef(0)

  useEffect(() => {
    let live = true
    const load = async () => {
      const asked = answers.current
      try {
        const s = await sites.notifications(site.id)
        if (!live || answers.current !== asked) return
        setAll((prev) => {
          const next = { ...prev, [site.id]: s }
          store.platform.settings.set(cacheKey, next)
          return next
        })
      } catch (e) {
        if (live) setError(e instanceof Error ? e.message : String(e))
      }
    }
    void load()
    return () => {
      live = false
    }
  }, [sites, site.id, store, cacheKey])

  // Every answer, also to a change sent after a reload that nobody here awaits, becomes what's shown
  useEffect(
    () =>
      store.actions.onAnswer((a, out) => {
        if (!isAction(a, 'setNotifications') || !out) return
        answers.current++
        setAll((prev) => {
          const next = { ...prev, [a.input.params.id]: out as SiteNotify }
          store.platform.settings.set(cacheKey, next)
          return next
        })
      }),
    [store, cacheKey],
  )

  // The switch moves at once; the server hears when it can (actions.ts)
  const email = usePending(store.actions, `site:${site.id}`, all[site.id]?.email ?? true, (on, a) => (isAction(a, 'setNotifications') ? a.input.body.email : on))
  const save = async (on: boolean) => {
    setError(null)
    try {
      await store.actions.run('setNotifications', { params: { id: site.id }, body: { email: on } }, `site:${site.id}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  return (
    <section className="h-publish-section" id="h-publish-notify" aria-labelledby={h}>
      <h3 id={h}>Notifications</h3>
      <SwitchRow
        checked={email}
        onChange={(on) => void save(on)}
        label="Email me when something arrives"
        description="Form responses and job applications, a few minutes after they come in. The email says how many, not what people wrote."
      />
      {error && (
        <p className="h-form-error" role="alert">
          <Icon name="alert" size={14} /> {error}
        </p>
      )}
    </section>
  )
}
