import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

// The registry's components (apps/registry) used in place: this app is what `npx shadcn add @hatch/...` gives you
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      // The editor as people install it from npm: one bundle and its stylesheet (built by predev and prebuild)
      '@hatch/editor/react': fileURLToPath(new URL('../../packages/editor/dist/react.js', import.meta.url)),
      '@hatch/editor/style.css': fileURLToPath(new URL('../../packages/editor/dist/style.css', import.meta.url)),
    },
  },
  server: { port: 5185, fs: { allow: ['../..'] } },
  build: { target: 'es2022' },
})
