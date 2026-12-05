import { mountHatch } from '@hatch/app'
import '@hatch/app/app.css'
import { createWebPlatform } from '@hatch/platform/web'
import { createRoot } from 'react-dom/client'
import { accountFromEnv } from './account.ts'
import { watchPage } from '@hatch/errors/browser'
import { crashReportsOn } from '@hatch/platform'

// Crash reports, when the build sets VITE_HATCH_ERROR_DSN (see docs/errors.md) and while the person has them on in Settings, Privacy
watchPage({
  dsn: import.meta.env.VITE_HATCH_ERROR_DSN as string | undefined,
  enabled: crashReportsOn,
  runtime: 'web',
  release: import.meta.env.VITE_HATCH_RELEASE as string | undefined,
  environment: import.meta.env.MODE,
})

// Render at once: the starter vault's code and notes load only the first time a vault is made
// VITE_HATCH_STARTER=showcase starts new visitors in the showcase vault, for showing Hatch to people, straight to its notes,
// with the Chat and Tasks example plugins on
const starter = import.meta.env.VITE_HATCH_STARTER as string | undefined
const showcase = starter === 'showcase'
const platform = createWebPlatform({ seed: () => import('@hatch/starter').then((m) => m.loadStarter(starter)), welcome: !showcase, examplePlugins: showcase ? ['chat', 'tasks'] : undefined })
// ?kit shows every component on one page, for design review
const kit = new URLSearchParams(location.search).has('kit')
const el = document.getElementById('root')!
// The kit page has its own code, so the app doesn't load it
if (kit) void import('@hatch/app/kit').then(({ Kit }) => createRoot(el).render(<Kit />))
else mountHatch(el, platform, accountFromEnv())

// Keep the app on this device so it opens without the network (production builds only)
if (import.meta.env.PROD && 'serviceWorker' in navigator && !location.search.includes('nosw')) {
  addEventListener('load', () => void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {}))
}
