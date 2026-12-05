import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// The wiki is its own app on Hatch's packages: no Hatch app shell, plugins or boot script
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: '/',
  server: { port: 5198, fs: { allow: ['../..'] }, proxy: serverProxy(loadEnv(mode, process.cwd(), 'HATCH_').HATCH_DEV_SERVER) },
  preview: { proxy: serverProxy(loadEnv(mode, process.cwd(), 'HATCH_').HATCH_DEV_SERVER) },
  build: { target: 'es2022', cssTarget: ['chrome120', 'safari17', 'ios17', 'firefox121'] },
}))

/**
 * HATCH_DEV_SERVER=http://localhost:8787 passes the account server's routes through the dev
 * server, so the wiki and its server share one address (VITE_HATCH_SERVER=/), as the notes app does
 */
function serverProxy(target: string | undefined) {
  if (!target) return undefined
  return { '^/api/': { target, changeOrigin: true, ws: true } }
}
