import { mountHatch } from '@hatch/app'
import '@hatch/app/app.css'
import '@hatch/app/desktop.css'
import { createDesktopPlatform } from '@hatch/platform/desktop'
import { accountFromEnv } from './account.ts'
import { watchPage } from '@hatch/errors/browser'
import { crashReportsOn } from '@hatch/platform'

// Crash reports, when the build sets VITE_HATCH_ERROR_DSN (see docs/errors.md) and while the person has them on in Settings, Privacy
watchPage({ dsn: (import.meta.env.VITE_HATCH_ERROR_DSN as string | undefined), enabled: crashReportsOn, runtime: 'desktop', release: import.meta.env.VITE_HATCH_RELEASE as string | undefined, environment: import.meta.env.MODE })

mountHatch(document.getElementById('root')!, createDesktopPlatform(), accountFromEnv())
