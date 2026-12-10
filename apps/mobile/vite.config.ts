import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { hatchBoot } from '../../packages/app/vite.ts'
import { hatchPluginFrame } from '../../packages/plugin-api/vite.ts'

export default defineConfig({
  // hatchBoot paints the last frame, or the theme's background, before the app's code loads, so the app never opens on a blank white page
  plugins: [react(), hatchPluginFrame(), hatchBoot()],
  base: './',
  server: { fs: { allow: ['../..'] } },
  // Styles are built for these browsers by name, so Safari keeps the -webkit- prefixes it still needs (backdrop-filter,
  // user-select). ios17 is in the list for the prefixes only the iPhone needs: without it -webkit-text-size-adjust is dropped
  build: { target: 'es2022', cssTarget: ['chrome120', 'safari17', 'ios17', 'firefox121'] },
})
