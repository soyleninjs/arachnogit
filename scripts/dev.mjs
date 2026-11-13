// `npm run dev`: Vite serves the UI with hot reload and Electron opens it (no build, no .dmg).
// Changes under web/ update live; changes under electron/ or server/ restart the window (the main process cannot hot-reload).
import { spawn } from 'node:child_process'
import { watch } from 'node:fs'
import { createServer } from 'vite'
import electron from 'electron'

const vite = await createServer()
await vite.listen()
const url = vite.resolvedUrls.local[0].replace(/\/$/, '')

let app = null, restarting = false, quitting = false
const start = () => {
  app = spawn(electron, ['.'], { stdio: 'inherit', env: { ...process.env, ARACHNOGIT_DEV_URL: url } })
  app.on('exit', async () => {
    if (restarting) { restarting = false; return start() }
    if (!quitting) { quitting = true; await vite.close(); process.exit(0) } // window closed by the user
  })
}
start()

let t
for (const dir of ['electron', 'server', 'web/src/shortcuts.js']) {
  watch(dir, { recursive: true }, (_, f) => {
    if (f && /\.test\.js$/.test(f)) return
    clearTimeout(t)
    t = setTimeout(() => { console.log(`\n[dev] ${dir}/${f ?? ''} changed: restarting Electron`); restarting = true; app.kill() }, 300)
  })
}
