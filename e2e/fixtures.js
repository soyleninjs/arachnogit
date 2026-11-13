// One real Electron app for the whole run (its own user-data dir, so it never touches the real Arachnogit profile or its single-instance lock).
import { test as base, _electron, expect } from '@playwright/test'
import { resolve } from 'node:path'

const tmp = resolve('e2e/.tmp')
export const test = base.extend({
  app: [async ({}, use) => {
    const app = await _electron.launch({ args: ['.', `--user-data-dir=${tmp}/userdata`], env: { ...process.env, PATH: `${tmp}/bin:${process.env.PATH}`, ARACHNOGIT_HOME: `${tmp}/home`, ARACHNOGIT_E2E: '1' } })
    await use(app)
    await app.close()
  }, { scope: 'worker' }],
  page: async ({ app }, use) => {
    const page = await app.firstWindow()
    if (!page.__guarded) { // fail on uncaught page errors and console errors, once per window
      page.__guarded = true
      page.on('pageerror', e => { throw e })
      page.on('console', m => { if (m.type() === 'error' && !/status of 4\d\d/.test(m.text())) throw new Error('console error: ' + m.text()) })
    }
    await use(page)
  },
})
export { expect }
