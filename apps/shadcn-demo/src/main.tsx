import './index.css'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'

// Dark when the system is, the way shadcn apps usually follow it
const dark = matchMedia('(prefers-color-scheme: dark)')
const scheme = () => document.documentElement.classList.toggle('dark', dark.matches)
scheme()
dark.addEventListener('change', scheme)

createRoot(document.getElementById('root')!).render(<App />)
