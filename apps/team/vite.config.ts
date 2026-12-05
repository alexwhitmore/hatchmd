import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Team is its own app on Hatch's packages: no Hatch app shell, plugins or boot script
export default defineConfig({
  plugins: [react()],
  base: '/',
  server: { port: 5180, fs: { allow: ['../..'] } },
  build: { target: 'es2022', cssTarget: ['chrome120', 'safari17', 'ios17', 'firefox121'] },
})
