import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { hatchBoot, hatchSource } from '../../packages/app/vite.ts'
import { hatchPluginFrame } from '../../packages/plugin-api/vite.ts'

// The dev server marks elements with the line that drew them, for the source overlay (Option+Shift)
export default defineConfig(({ mode }) => ({
  plugins: [hatchSource(), react(), hatchPluginFrame(), hatchBoot()],
  // The address is the real path (/Reading/Red-Rising), so files load from the root, not next to the page
  base: '/',
  // Every path that isn't a file is the app's page, and the app reads the path
  appType: 'spa',
  server: { fs: { allow: ['../..'] }, proxy: serverProxy(loadEnv(mode, process.cwd(), 'HATCH_').HATCH_DEV_SERVER) },
  // Styles are built for these browsers by name, so Safari keeps the -webkit- prefixes it still needs (backdrop-filter,
  // user-select). ios17 is in the list for the prefixes only the iPhone needs: without it -webkit-text-size-adjust is dropped
  build: { target: 'es2022', cssTarget: ['chrome120', 'safari17', 'ios17', 'firefox121'] },
}))

/**
 * HATCH_DEV_SERVER=http://localhost:8787 passes the account server's routes through the dev
 * server, so the app and its server share one address. With VITE_HATCH_SERVER=/ the app calls
 * whatever address it was opened on: localhost, or another host such as a Tailscale name.
 */
function serverProxy(target: string | undefined) {
  if (!target) return undefined
  const to = { target, changeOrigin: true }
  return { '^/api/': { ...to, ws: true }, '^/s/': to }
}
