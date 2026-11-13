import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// the UI is loaded by Electron: from web/dist (app://) in production, from this dev server with `npm run dev`
export default defineConfig({ root: 'web', base: './', plugins: [react()] })
