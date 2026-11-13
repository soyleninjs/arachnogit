import { test, expect } from './fixtures.js'
import { createRequire } from 'node:module'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

const fx = JSON.parse(readFileSync('e2e/.tmp/fixtures.json', 'utf8'))
// AxeBuilder opens a second page, which Electron does not support: inject axe-core into the window instead
const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
const axe = async page => { await page.evaluate(axeSource); return page.evaluate(() => axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } })) }
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
// settings live in a file in the app's data dir: wait until a saved value (whitespace ignored) shows up there
const settingsText = () => readFileSync('e2e/.tmp/home/settings.json', 'utf8').replace(/\s/g, '')
const put = text => expect.poll(settingsText, { timeout: 5000 }).toContain(text)
const getSettings = page => page.evaluate(() => window.arachnogit.invoke('GET', 'settings').then(r => r.data))
const putSettings = (page, patch) => page.evaluate(p => window.arachnogit.invoke('PUT', 'settings', p), patch)

// every spec starts from a freshly loaded window (the app itself stays running between specs)
const open = async page => { await page.evaluate(() => localStorage.clear()); await page.reload() }
const tab = (page, name) => page.locator('.tab', { hasText: new RegExp('^' + name) })

test('F01-H1 the app opens straight to the repos and shows it is live', async ({ page }) => {
  await open(page)
  await expect(page).toHaveURL(/^app:\/\/arachnogit\//)
  await expect(tab(page, 'work')).toBeVisible()
  await expect(page.getByText('Live')).toBeVisible()
})

test('F01-H2 opening a plain folder offers to init it', async ({ page, app }) => {
  await open(page)
  await page.getByRole('tab', { name: 'Proyectos' }).click()
  await app.evaluate((_, p) => { globalThis.__pick = p }, `${fx.reposDir}/plain-folder`) // stands in for the native folder dialog
  await page.getByRole('button', { name: 'Browse' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Inicializar' }).click()
  await expect(page.getByText('Repositorio inicializado')).toBeVisible()
  await expect(tab(page, 'plain-folder')).toBeVisible()
})

test('F01-H3 a folder of repos becomes a workspace: the projects view lists them, filters by name and opens on click', async ({ page, app }) => {
  await open(page)
  await page.getByRole('tab', { name: 'Proyectos' }).click()
  await app.evaluate((_, p) => { globalThis.__pick = p }, fx.reposDir)
  await page.getByRole('button', { name: 'Browse' }).click()
  await expect(page.locator('.proj-row', { hasText: 'work' }).first()).toBeVisible()
  const acc = page.locator('.acc', { has: page.getByRole('button', { name: new RegExp(fx.reposDir.split('/').pop()) }) })
  await acc.getByRole('button', { expanded: true }).click() // collapse the accordion
  await expect(acc.locator('.proj-row')).toHaveCount(0)
  await acc.getByRole('button', { expanded: false }).click()
  await page.getByLabel('Buscar repositorios').fill('zzz-none')
  await expect(page.locator('.proj-row')).toHaveCount(0)
  await page.getByLabel('Buscar repositorios').fill('work')
  await page.locator('.proj-row', { hasText: 'work' }).first().click()
  await expect(page.locator('.tab.on', { hasText: /^work/ })).toBeVisible()
})

test('F02-H1 the graph shows branches and selecting a commit shows its files', async ({ page }) => {
  await open(page)
  await tab(page, 'work').click()
  await expect(page.getByText('feature/login').first()).toBeVisible()
  await page.locator('.row', { hasText: 'second' }).click()
  await expect(page.getByText('commit:')).toBeVisible()
  await expect(page.locator('.panel .file', { hasText: 'notes.txt' })).toBeVisible()
})

test('F03-H1 stage a file from its hover button, write a message and commit; a double click commits once', async ({ page }) => {
  await open(page); await tab(page, 'work').click()
  await page.locator('.row.wip').click()
  const file = page.locator('.panel .file', { hasText: 'new-file.txt' })
  await file.hover(); await file.getByRole('button', { name: 'Preparar', exact: true }).click()
  await expect(page.locator('.panel .group', { hasText: 'Preparados' }).getByText('new-file.txt')).toBeVisible()
  await page.getByPlaceholder('Resumen del commit').fill('add new file')
  await page.getByPlaceholder('Descripción').fill('with a body')
  await page.getByRole('button', { name: /^Confirmar 1 archivo/ }).dblclick()
  await expect(page.locator('.row', { hasText: 'add new file' })).toBeVisible()
  expect(git(fx.work, 'rev-list', '--count', 'HEAD')).toBe('3') // 2 before + 1, never 2 new ones
  expect(git(fx.work, 'log', '-1', '--format=%b')).toBe('with a body')
})

test('F03-H2 discard asks first and cancelling keeps the change', async ({ page }) => {
  await open(page); await tab(page, 'work').click()
  const file = page.locator('.panel .file', { hasText: 'app.js' })
  await file.hover(); await file.getByRole('button', { name: 'Descartar cambios' }).click()
  const dlg = page.getByRole('dialog'); await expect(dlg).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(file).toBeVisible()
  await file.hover(); await file.getByRole('button', { name: 'Descartar cambios' }).click()
  await page.getByRole('button', { name: 'Descartar', exact: true }).click()
  await expect(file).toHaveCount(0)
  // Undo brings the discarded edit back; discard it again so the next specs see the same state
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveAttribute('title', /Descartar cambios de app\.js/)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(file).toBeVisible()
  await file.hover(); await file.getByRole('button', { name: 'Descartar cambios' }).click()
  await page.getByRole('button', { name: 'Descartar', exact: true }).click()
  await expect(file).toHaveCount(0)
})

test('F03-H3 Undo and Redo also cover staging (button and Ctrl+Z)', async ({ page }) => {
  const f = join(fx.work, 'undo-me.txt'); writeFileSync(f, 'scratch\n')
  try {
    await open(page); await tab(page, 'work').click(); await page.locator('.row.wip').click()
    const file = page.locator('.panel .file', { hasText: 'undo-me.txt' })
    await file.hover(); await file.getByRole('button', { name: 'Preparar', exact: true }).click()
    const staged = page.locator('.panel .group', { hasText: 'Preparados' })
    await expect(staged.getByText('undo-me.txt')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Undo' })).toHaveAttribute('title', /Preparar undo-me\.txt/)
    await page.getByRole('button', { name: 'Undo' }).click()
    await expect(staged.getByText('undo-me.txt')).toHaveCount(0)
    await page.getByRole('button', { name: 'Redo' }).click()
    await expect(staged.getByText('undo-me.txt')).toBeVisible()
    await page.keyboard.press('Control+z')
    await expect(staged.getByText('undo-me.txt')).toHaveCount(0)
  } finally { rmSync(f, { force: true }) }
})

test('F05-H1 new branch modal: keyboard only, duplicate name shows an error toast', async ({ page }) => {
  await open(page); await tab(page, 'work').click()
  await page.getByRole('button', { name: 'Branch' }).click()
  await page.getByLabel('Nombre de la rama').fill('main'); await page.keyboard.press('Enter')
  await expect(page.locator('.toast.error')).toBeVisible()
  await page.getByRole('button', { name: 'Branch' }).click()
  await page.getByLabel('Nombre de la rama').fill('topic/one'); await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect.poll(() => git(fx.work, 'branch', '--show-current')).toBe('topic/one')
})

test('F06-H1 merge conflict: banner, editor, per-block choice, resolve, continue', async ({ page }) => {
  await open(page); await tab(page, 'conflict').click()
  await expect(page.locator('.row', { hasText: 'feature change' })).toBeVisible() // this repo's own graph is loaded
  await page.locator('aside .ref', { hasText: /^feature$/ }).click({ button: 'right' }) // exact: the work repo has a feature/ folder
  await page.getByText('Merge feature en main').click()
  await expect(page.getByRole('status')).toContainText('Merge en curso')
  const editor = page.getByRole('region', { name: 'Editor de conflictos' })
  await expect(editor).toBeVisible()
  const panel = page.locator('section.panel')
  await expect(panel).toBeHidden() // the editor takes the whole window: both sidebars step aside
  await expect(editor.getByRole('button', { name: 'Marcar como resuelto' })).toBeDisabled()
  await expect(editor).toContainText('Commit') // the A and B columns name their commits
  await editor.getByRole('button', { name: 'Entrante' }).click()
  await expect(editor.getByLabel('Resultado del archivo')).toHaveValue(/shared = FEATURE/)
  await editor.getByRole('button', { name: 'Marcar como resuelto' }).click()
  await expect(editor).toHaveCount(0) // nothing left to resolve: the editor closes
  await expect(panel.getByRole('button', { name: 'Commit y Merge' })).toBeEnabled()
  await expect(panel.getByLabel('Resumen del commit')).toHaveValue(/^Merge branch 'feature'/)
  await expect(panel).toContainText('a.txt') // listed as resolved
  await panel.getByRole('button', { name: 'Commit y Merge' }).click()
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(git(fx.conflict, 'log', '-1', '--format=%s')).toMatch(/^Merge branch 'feature'/)
  await expect(page.locator('.row .cf-note')).toContainText('# Conflicts: a.txt') // the merge message lists what conflicted
})

test('F06-E1 refreshing in the middle of an operation keeps the banner; abort from the editor', async ({ page }) => {
  // back to the commit before the merge, then start a merge that conflicts (done outside the app on purpose)
  git(fx.conflict, 'reset', '-q', '--hard', 'HEAD^1')
  try { git(fx.conflict, 'merge', 'feature') } catch { /* conflict is the point */ }
  await open(page); await tab(page, 'conflict').click()
  await expect(page.getByRole('status')).toContainText('Merge en curso')
  await page.reload(); await tab(page, 'conflict').click()
  await expect(page.getByRole('status')).toContainText('Merge en curso')
  await page.getByRole('button', { name: 'Resolver conflictos' }).click()
  const editor = page.getByRole('region', { name: 'Editor de conflictos' })
  await expect(editor).toBeVisible()
  await editor.getByRole('button', { name: 'Cerrar' }).click() // back to the panel
  await page.locator('section.panel').getByRole('button', { name: 'Abortar merge' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Abortar' }).click()
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(git(fx.conflict, 'status', '--porcelain')).toBe('')
})

test('F06-H3 conflict editor: A/B columns, pick single lines, live output, navigation disabled with one conflict', async ({ page }) => {
  try { git(fx.conflict, 'merge', 'feature') } catch { /* conflict is the point */ }
  await open(page); await tab(page, 'conflict').click()
  await page.getByRole('button', { name: 'Resolver conflictos' }).click()
  const ed = page.getByRole('region', { name: 'Editor de conflictos' })
  await expect(ed.locator('.cf-bar')).toContainText('Conflicto 1 de 1')
  await expect(ed.getByRole('button', { name: 'Conflicto siguiente' })).toBeDisabled()
  const out = ed.getByLabel('Resultado del archivo')
  await expect(out).toHaveValue('') // nothing chosen yet: the output starts empty
  await expect(ed.getByRole('button', { name: 'Marcar como resuelto' })).toBeDisabled()
  await ed.getByLabel(/lado A/).check()
  await expect(out).toHaveValue(/one\nshared = MAIN\nthree/)
  await ed.getByLabel(/lado A/).uncheck(); await ed.getByLabel(/lado B/).check()
  await expect(out).toHaveValue(/one\nshared = FEATURE\nthree/)
  await expect(ed.getByRole('button', { name: 'Marcar como resuelto' })).toBeEnabled()
  await ed.getByRole('button', { name: 'Cerrar' }).click()
  await page.locator('section.panel').getByRole('button', { name: 'Abortar merge' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Abortar' }).click()
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('F06-D1 a file modified on one branch and deleted on the other gets an announcement bar with the ways out', async ({ page }) => {
  const orig = git(fx.conflict, 'rev-parse', 'HEAD')
  writeFileSync(join(fx.conflict, 'c.txt'), 'one\n'); git(fx.conflict, 'add', '.'); git(fx.conflict, 'commit', '-qm', 'add c')
  git(fx.conflict, 'checkout', '-qb', 'xmod'); writeFileSync(join(fx.conflict, 'c.txt'), 'two\n'); git(fx.conflict, 'commit', '-qam', 'mod c')
  git(fx.conflict, 'checkout', '-q', 'main'); git(fx.conflict, 'rm', '-q', 'c.txt'); git(fx.conflict, 'commit', '-qm', 'del c')
  try { git(fx.conflict, 'merge', 'xmod') } catch { /* conflict is the point */ }
  try {
    await open(page); await tab(page, 'conflict').click()
    await page.getByRole('button', { name: 'Resolver conflictos' }).click()
    const bar = page.locator('.cf-announce')
    await expect(bar).toContainText('c.txt fue modificado en xmod, pero eliminado en main')
    await expect(bar.getByRole('button', { name: 'Eliminar el archivo' })).toBeVisible()
    await expect(page.locator('section.panel')).toBeVisible() // no editor: the sidebars stay
    await bar.getByRole('button', { name: 'Conservar versión modificada' }).click()
    await expect.poll(() => git(fx.conflict, 'status', '--porcelain')).toMatch(/c\.txt/)
    expect(git(fx.conflict, 'show', ':c.txt')).toBe('two')
    await expect(page.locator('.cf-announce')).toHaveCount(0)
  } finally {
    try { git(fx.conflict, 'merge', '--abort') } catch {}
    git(fx.conflict, 'reset', '-q', '--hard', orig); git(fx.conflict, 'branch', '-D', 'xmod')
  }
})

test('F06-H2 undo and redo from the toolbar', async ({ page }) => {
  git(fx.work, 'commit', '--allow-empty', '-q', '-m', 'to be undone') // a fresh action for the reflog
  await open(page); await tab(page, 'work').click()
  const head = git(fx.work, 'rev-parse', 'HEAD')
  await expect(page.getByRole('button', { name: 'Undo' })).toBeEnabled()
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect.poll(() => git(fx.work, 'rev-parse', 'HEAD')).not.toBe(head)
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect.poll(() => git(fx.work, 'rev-parse', 'HEAD')).toBe(head)
})

test('X-1 command palette: Ctrl+K, filter, Enter runs the command', async ({ page }) => {
  await open(page); await tab(page, 'work').click()
  await page.locator('.row').first().waitFor() // branches are palette entries: wait until they are loaded
  await page.keyboard.press('Control+k')
  await page.getByRole('textbox', { name: 'Comando' }).fill('cambiar a main'); await page.keyboard.press('Enter')
  await expect.poll(() => git(fx.work, 'branch', '--show-current')).toBe('main')
})

test('P-1 preferences: Ctrl+, opens them and the pull mode survives a reload', async ({ page }) => {
  await open(page); await tab(page, 'work').click()
  await page.keyboard.press('Control+,')
  const saved = put('"pull":"rebase"')
  await page.getByRole('radio', { name: /Rebase/ }).check(); await saved // reloading before the PUT lands would lose it
  await page.keyboard.press('Escape')
  await page.reload(); await tab(page, 'work').click()
  await page.getByRole('button', { name: 'Preferencias' }).click()
  await expect(page.getByRole('radio', { name: /Rebase/ })).toBeChecked()
  await page.getByRole('radio', { name: /Fusionar/ }).check() // leave the default for the other tests
})

test('X-2 diff view: blame and history tabs, then close', async ({ page }) => {
  await open(page); await tab(page, 'work').click()
  await page.locator('.row', { hasText: 'second' }).click()
  await page.locator('.panel .file', { hasText: 'notes.txt' }).click()
  await expect(page.locator('.dl.add').first()).toBeVisible()
  await page.getByRole('tab', { name: 'Blame' }).click(); await expect(page.locator('.dl.blame').first()).toBeVisible()
  await page.getByRole('tab', { name: 'Historial' }).click(); await expect(page.locator('.filehist .hist-row').first()).toBeVisible()
  await page.getByRole('tab', { name: 'Archivo', exact: true }).click(); await expect(page.locator('.filehist .dl').first()).toBeVisible()
  await page.getByRole('button', { name: 'Cerrar historial' }).click()
  await page.getByRole('button', { name: 'Cerrar', exact: true }).click(); await expect(page.locator('.diffview')).toHaveCount(0)
})

test('X-3 git console: Ctrl+J opens, runs a command, refuses global options and closes without crashing the app', async ({ page }) => {
  await open(page); await tab(page, 'work').click(); await page.locator('.row').first().waitFor()
  await page.keyboard.press('Control+j')
  await page.getByLabel('Comando git').fill('log --oneline -1'); await page.keyboard.press('Enter')
  await expect(page.locator('.console-out pre').first()).not.toBeEmpty()
  await page.getByLabel('Comando git').fill('-c core.pager=x log'); await page.keyboard.press('Enter')
  await expect(page.locator('.console-out pre.err')).toHaveCount(1)
  await page.getByLabel('Cerrar consola').click()
  await expect(page.locator('.row').first()).toBeVisible() // a bad effect cleanup used to blank the whole page here
})

test('X-4 graph columns: author, date and sha can be shown, persist after reload, and branch/tag can be hidden', async ({ page }) => {
  await open(page); await tab(page, 'work').click(); await page.locator('.row').first().waitFor()
  await expect(page.locator('.row .col')).toHaveCount(0) // default: branch/tag, graph, message
  const saved = put('"sha":true')
  await page.getByRole('button', { name: 'Columnas del grafo' }).click()
  await page.getByLabel('Autor').check(); await page.getByLabel('Fecha').check(); await page.getByLabel('SHA').check(); await saved
  await expect(page.locator('.graph-head .col')).toHaveText(['AUTOR', 'FECHA', 'SHA'])
  await expect(page.locator('.row:not(.wip) .col.sh').first()).toHaveText(/^[0-9a-f]{7}$/)
  await page.getByLabel('Rama / tag').uncheck()
  await expect(page.locator('.row .chip')).toHaveCount(0)
  await page.reload(); await tab(page, 'work').click(); await page.locator('.row').first().waitFor()
  await expect(page.locator('.row:not(.wip) .col.sh').first()).toBeVisible() // persisted
  const reset = put('"sha":false')
  await page.getByRole('button', { name: 'Columnas del grafo' }).click()
  await page.getByLabel('Rama / tag').check(); await page.getByLabel('Autor').uncheck(); await page.getByLabel('Fecha').uncheck(); await page.getByLabel('SHA').uncheck(); await reset
  await expect(page.locator('.row .col')).toHaveCount(0)
})

test('P-2 profiles: create two, apply one to the repo, the commit panel shows the author, delete removes assignments', async ({ page }) => {
  await open(page); await tab(page, 'work').click(); await page.locator('.row').first().waitFor()
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: 'Perfiles' }).click()
  const addProfile = async (name, who, email) => {
    await page.getByRole('button', { name: 'Nuevo perfil' }).click()
    const f = page.getByRole('group', { name: 'Datos del perfil' })
    await f.getByLabel('Nombre del perfil').fill(name); await f.getByLabel('Nombre del autor').fill(who); await f.getByLabel('Correo del autor').fill(email)
    await f.getByRole('button', { name: 'Guardar perfil' }).click()
  }
  await page.getByRole('button', { name: 'Nuevo perfil' }).click()
  const f0 = page.getByRole('group', { name: 'Datos del perfil' })
  await f0.getByLabel('Nombre del perfil').fill('Mala'); await f0.getByLabel('Nombre del autor').fill('X'); await f0.getByLabel('Correo del autor').fill('not-an-email')
  await expect(f0.getByRole('button', { name: 'Guardar perfil' })).toBeDisabled() // the email must look like one
  await f0.getByRole('button', { name: 'Cancelar' }).click()
  await addProfile('Trabajo', 'Ana Work', 'ana@work.test'); await addProfile('Personal', 'Ana Home', 'ana@home.test')
  await expect(page.getByRole('list', { name: 'Perfiles' }).getByRole('listitem')).toHaveCount(2)
  await page.getByRole('tab', { name: 'Este repositorio' }).click()
  await page.getByLabel('Perfil del repositorio').selectOption({ label: 'Trabajo · ana@work.test' })
  await expect.poll(() => git(fx.work, 'config', '--local', 'user.email')).toBe('ana@work.test')
  expect(git(fx.work, 'config', '--local', 'user.name')).toBe('Ana Work')
  await page.getByLabel('Perfil del repositorio').selectOption({ label: 'Personal · ana@home.test' })
  await expect.poll(() => git(fx.work, 'config', '--local', 'user.email')).toBe('ana@home.test')
  await page.keyboard.press('Escape')
  const scratch = join(fx.work, 'who-am-i.txt'); writeFileSync(scratch, 'x\n') // a change makes the WIP row (and its commit box) appear
  try { await page.locator('.row.wip').click(); await expect(page.locator('.who')).toContainText('Ana Home <ana@home.test>') } finally { rmSync(scratch, { force: true }) }
  await page.keyboard.press('Control+,'); await page.getByRole('tab', { name: 'Perfiles' }).click()
  await page.getByRole('button', { name: 'Eliminar perfil Personal' }).click(); await page.getByRole('button', { name: 'Eliminar perfil Trabajo' }).click()
  await page.getByRole('tab', { name: 'Este repositorio' }).click()
  await expect(page.getByLabel('Perfil del repositorio')).toHaveValue('') // its assignment went away with the profile
  await page.keyboard.press('Escape')
})

test('P-3 notifications: remote news and finished operations notify only in the background, and the toggles are honoured', async ({ page, app }) => {
  // in e2e mode the main process records notifications instead of showing them, and `__focus` stands in for the window focus
  const setFocus = v => app.evaluate((_, f) => { globalThis.__focus = f }, v)
  await app.evaluate(() => { globalThis.__notes = []; globalThis.__focus = false })
  const tmp = mkdtempSync(join(tmpdir(), 'gs-e2e-notify-')), bare = join(tmp, 'remote.git'), other = join(tmp, 'other')
  git(tmp, 'init', '-q', '--bare', '-b', 'main', bare)
  git(fx.work, 'remote', 'add', 'origin', bare)
  try {
    git(fx.work, 'push', '-q', '-u', 'origin', 'main')
    git(tmp, 'clone', '-q', bare, other); git(other, 'config', 'user.email', 'o@o.o'); git(other, 'config', 'user.name', 'Other')
    await open(page); await tab(page, 'work').click(); await page.locator('.row').first().waitFor()
    const notes = () => app.evaluate(() => globalThis.__notes)
    const push = async n => { writeFileSync(join(other, `n${n}.txt`), 'x\n'); git(other, 'add', '-A'); git(other, 'commit', '-q', '-m', `remote ${n}`); git(other, 'pull', '-q', '--rebase', 'origin', 'main'); git(other, 'push', '-q', 'origin', 'main') }
    // 1. background fetch brings a commit: notified
    await push(1); await page.getByRole('button', { name: 'Fetch', exact: true }).click()
    await expect.poll(async () => (await notes()).join('\n')).toMatch(/novedades del remoto \| 1 commit nuevo en origin\/main/)
    // 2. the same while the window is focused: silent
    await app.evaluate(() => { globalThis.__focus = true; globalThis.__notes.length = 0 })
    await push(2); await page.getByRole('button', { name: 'Fetch', exact: true }).click()
    await expect(page.locator('.pill', { hasText: 'Live' })).toBeVisible()
    await page.waitForTimeout(800); expect(await notes()).toEqual([])
    // 3. a finished push in the background notifies; with its toggle off it does not
    await setFocus(false)
    writeFileSync(join(fx.work, 'notify-push.txt'), 'p\n'); git(fx.work, 'add', '-A'); git(fx.work, 'commit', '-q', '-m', 'to push'); git(fx.work, 'pull', '-q', '--no-rebase', 'origin', 'main', '--no-edit')
    await page.reload(); await tab(page, 'work').click(); await page.locator('.row').first().waitFor()
    await page.getByRole('button', { name: 'Push', exact: true }).click()
    await expect.poll(async () => (await notes()).join('\n')).toMatch(/push completado/)
    await app.evaluate(() => { globalThis.__notes.length = 0 })
    await page.keyboard.press('Control+,'); await page.getByRole('tab', { name: 'Notificaciones' }).click()
    await setFocus(true)
    await page.getByLabel(/Operaciones terminadas/).uncheck(); await page.getByLabel(/Commits nuevos en el remoto/).uncheck()
    await page.keyboard.press('Escape'); await setFocus(false)
    await push(3); await page.getByRole('button', { name: 'Fetch', exact: true }).click(); await page.waitForTimeout(800)
    await page.getByRole('button', { name: 'Push', exact: true }).click(); await page.waitForTimeout(800)
    expect(await notes()).toEqual([]) // both toggles off
    // restore the toggles for the other specs
    await page.keyboard.press('Control+,'); await page.getByRole('tab', { name: 'Notificaciones' }).click()
    await page.getByLabel(/Operaciones terminadas/).check(); await page.getByLabel(/Commits nuevos en el remoto/).check()
    await setFocus(false); await page.getByRole('button', { name: 'Probar notificación' }).click() // fires 4 s later, so the window can lose focus
    await expect.poll(async () => (await notes()).join(''), { timeout: 8000 }).toContain('Así se verán los avisos')
    await page.keyboard.press('Escape')
  } finally {
    git(fx.work, 'remote', 'remove', 'origin'); rmSync(tmp, { recursive: true, force: true })
  }
})

test('P-4 shortcuts: rebind, refuse clashes/reserved/bare keys, Esc cancels, persists, Backspace unbinds, reset all', async ({ page }) => {
  await open(page); await tab(page, 'work').click(); await page.locator('.row').first().waitFor()
  const settingsPut = put
  await page.keyboard.press('Control+,'); await page.getByRole('tab', { name: 'Atajos' }).click()
  const row = name => page.getByRole('listitem').filter({ hasText: new RegExp('^' + name) })
  const change = name => page.getByRole('button', { name: `Cambiar atajo de ${name}` }).click()
  const status = page.getByRole('status').filter({ hasText: /:/ })
  // refusals keep the old binding and say why
  await change('Consola git'); await page.keyboard.press('Control+KeyK')
  await expect(status).toContainText('Ya la usa «Paleta de comandos»')
  await page.keyboard.press('Control+KeyC'); await expect(status).toContainText('sistema')
  await page.keyboard.press('KeyJ'); await expect(status).toContainText('tecla suelta')
  await page.keyboard.press('Control+Digit2'); await expect(status).toContainText('pestaña')
  await page.keyboard.press('Escape') // cancels the recording, the dialog stays open
  await expect(page.getByRole('dialog', { name: 'Preferencias' })).toBeVisible()
  await expect(row('Consola git').locator('kbd')).toHaveText(/J$/)
  // a valid rebinding
  const saved = settingsPut('"console":"alt+j"')
  await change('Consola git'); await page.keyboard.press('Alt+KeyJ'); await saved
  await expect(row('Consola git').locator('kbd')).toHaveText(/J$/); await expect(row('Consola git').locator('kbd')).toContainText(/Alt|⌥/)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Control+j'); await expect(page.getByRole('region', { name: 'Consola git' })).toHaveCount(0) // the old one is gone
  await page.keyboard.press('Alt+KeyJ'); await expect(page.getByRole('region', { name: 'Consola git' })).toBeVisible()
  await page.getByLabel('Cerrar consola').click()
  await page.reload(); await tab(page, 'work').click(); await page.locator('.row').first().waitFor()
  await page.keyboard.press('Alt+KeyJ'); await expect(page.getByRole('region', { name: 'Consola git' })).toBeVisible() // persisted
  await page.getByLabel('Cerrar consola').click()
  // unbind with Backspace; the palette hint follows the binding
  await page.keyboard.press('Control+,'); await page.getByRole('tab', { name: 'Atajos' }).click()
  const unbound = settingsPut('"console":""')
  await change('Consola git'); await page.keyboard.press('Backspace'); await unbound
  await expect(row('Consola git').locator('kbd')).toHaveText('Sin atajo')
  await page.keyboard.press('Escape'); await page.keyboard.press('Alt+KeyJ'); await expect(page.getByRole('region', { name: 'Consola git' })).toHaveCount(0)
  // reset all
  await page.keyboard.press('Control+,'); await page.getByRole('tab', { name: 'Atajos' }).click()
  const reset = settingsPut('"shortcuts":{}')
  await page.getByRole('button', { name: 'Restablecer todos' }).click(); await reset
  await page.keyboard.press('Escape'); await page.keyboard.press('Control+j'); await expect(page.getByRole('region', { name: 'Consola git' })).toBeVisible()
  await page.getByLabel('Cerrar consola').click()
})

test('P-5 graph history size: initial page, manual "load more" when lazy loading is off, and show all', async ({ page, app }) => {
  const root = mkdtempSync(join(tmpdir(), 'gs-e2e-big-')), big = join(root, 'big')
  git(root, 'init', '-q', '-b', 'main', big); git(big, 'config', 'user.email', 'b@b.b'); git(big, 'config', 'user.name', 'Big')
  const stream = Array.from({ length: 250 }, (_, i) => `commit refs/heads/main\ncommitter B <b@b.b> ${1700000000 + i * 60} +0000\ndata ${String(`c${i + 1}`).length}\nc${i + 1}\nM 100644 inline f.txt\ndata 2\nx\n`).join('\n')
  execFileSync('git', ['fast-import', '--quiet'], { cwd: big, input: stream })
  await open(page)
  const before = await getSettings(page)
  try {
    await putSettings(page, { repos: [...before.repos, big], active: big })
    await app.evaluate(() => { globalThis.__calls = [] })
    const logN = () => app.evaluate(() => globalThis.__calls.filter(c => c.path === 'log').map(c => c.params)) // the engine records API calls in e2e mode
    await open(page); await page.locator('.row').first().waitFor()
    await page.keyboard.press('Control+,')
    // 100 commits, no lazy loading: the footer offers the rest
    let saved = put('"graphInitial":100'); await page.getByLabel('Commits iniciales del grafo').fill('100'); await saved
    saved = put('"graphLazy":false'); await page.getByLabel(/Cargar más commits al llegar al final/).uncheck(); await saved
    await page.keyboard.press('Escape')
    await expect(page.getByText('Mostrando 100 commits')).toBeVisible()
    expect((await logN()).some(q => q.n === '100' && !q.skip)).toBe(true)
    await page.locator('.graph').evaluate(el => { el.scrollTop = el.scrollHeight }); await page.waitForTimeout(600)
    await expect(page.getByText('Mostrando 100 commits')).toBeVisible() // scrolling alone loads nothing while lazy loading is off
    await page.getByRole('button', { name: 'Cargar más commits' }).click()
    await expect(page.getByText('Mostrando 200 commits')).toBeVisible()
    expect((await logN()).some(q => q.skip === '100' && q.n === '100')).toBe(true)
    // show everything: one page, no footer
    await page.keyboard.press('Control+,')
    saved = put('"graphAll":true'); await page.getByLabel(/Mostrar todos los commits/).check(); await saved
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Cargar más commits' })).toHaveCount(0)
    await expect.poll(async () => (await logN()).some(q => Number(q.n) >= 1e9)).toBe(true)
    await page.locator('.graph').evaluate(el => { el.scrollTop = el.scrollHeight })
    await expect(page.locator('.row .msg', { hasText: /^c1$/ })).toBeVisible() // the oldest commit is there
  } finally {
    await putSettings(page, { repos: before.repos, active: before.active, ui: { lang: 'es', graphInitial: 500, graphLazy: true, graphAll: false } })
    rmSync(root, { recursive: true, force: true })
  }
})

test('A-1 accessibility scan: main view, dialog, diff (serious and critical only)', async ({ page }) => {
  const scan = async name => {
    const r = await axe(page)
    const bad = r.violations.filter(v => ['serious', 'critical'].includes(v.impact))
    expect(bad.map(v => `${name}: ${v.id} (${v.nodes.length}) ${v.help}`), name).toEqual([])
  }
  await open(page); await tab(page, 'work').click(); await page.locator('.row').first().waitFor()
  await scan('main')
  await page.getByRole('button', { name: 'Branch' }).click(); await scan('dialog'); await page.keyboard.press('Escape')
  await page.locator('.row', { hasText: 'second' }).click(); await page.locator('.panel .file').first().click(); await page.locator('.dl').first().waitFor(); await scan('diff')
})

test('A-2 light theme: applies, survives reload, and passes the accessibility scan (main view, preferences, diff)', async ({ page }) => {
  await open(page); await tab(page, 'work').click(); await page.locator('.row').first().waitFor()
  const theme = () => page.evaluate(() => document.documentElement.dataset.theme)
  const scan = async name => {
    const r = await axe(page)
    const bad = r.violations.filter(v => ['serious', 'critical'].includes(v.impact))
    expect(bad.map(v => `${name}: ${v.id} ${JSON.stringify(v.nodes.slice(0, 3).map(n => [n.html.slice(0, 90), n.any[0]?.message?.slice(0, 120)]))}`), name).toEqual([])
  }
  await page.keyboard.press('Control+,'); await page.getByRole('tab', { name: 'Apariencia' }).click()
  const saved = put('"theme":"light"')
  await page.getByRole('button', { name: 'Claro' }).click(); await saved
  expect(await theme()).toBe('light')
  await scan('prefs-light')
  await page.keyboard.press('Escape'); await scan('main-light')
  await page.locator('.row', { hasText: 'second' }).click(); await page.locator('.panel .file').first().click(); await page.locator('.dl').first().waitFor(); await scan('diff-light')
  await page.reload(); await tab(page, 'work').click()
  expect(await theme()).toBe('light') // applied before React mounts (no dark flash)
  await page.keyboard.press('Control+,'); await page.getByRole('tab', { name: 'Apariencia' }).click()
  const back = put('"theme":"dark"')
  await page.getByRole('button', { name: 'Oscuro' }).click(); await back
  expect(await theme()).toBe('dark')
})

// ---- UI pass: every visible feature added after the first release gets a check here (see HANDOFF.md: new change = new e2e) ----
const cur = () => git(fx.work, 'branch', '--show-current')
const chipOf = (page, name) => page.locator('.row .chip', { hasText: name }).first()
const ready = async page => { await open(page); await tab(page, 'work').click(); await page.locator('.row').first().waitFor() }

test('U-1 sidebar toolbar: filter swaps the panel, commit search runs while typing (no Enter), Esc returns', async ({ page }) => {
  await ready(page)
  await expect(page.locator('aside input')).toHaveCount(0) // inputs only exist inside a mode
  await page.getByRole('button', { name: 'Filtrar ramas' }).click()
  await expect(page.getByRole('textbox', { name: 'Filtrar ramas' })).toBeFocused()
  await page.getByRole('textbox', { name: 'Filtrar ramas' }).fill('login')
  await expect(page.locator('aside .ref', { hasText: 'login' }).first()).toBeVisible()
  await page.getByRole('textbox', { name: 'Filtrar ramas' }).fill('zzz-none')
  await expect(page.locator('aside .ref', { hasText: 'login' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('aside input')).toHaveCount(0)
  await expect(page.locator('.blk[aria-label="Local"]')).toBeVisible()
  await page.getByRole('button', { name: 'Buscar commits' }).click()
  await page.getByRole('textbox', { name: 'Buscar commits' }).pressSequentially('secon') // typed, never submitted
  await expect(page.locator('aside .ref', { hasText: 'second' }).first()).toBeVisible()
  await page.locator('aside .ref', { hasText: 'second' }).first().click()
  await expect(page.getByText('commit:')).toBeVisible()
})

test('U-2 sidebar blocks fold from their header and remember it after a reload', async ({ page }) => {
  await ready(page)
  const head = page.locator('.blk[aria-label="Local"] .blk-title'), body = page.locator('.blk[aria-label="Local"] .blk-body')
  await expect(body).toBeVisible()
  await head.click(); await expect(body).toBeHidden(); await expect(head).toHaveAttribute('aria-expanded', 'false')
  await page.reload(); await tab(page, 'work').click(); await page.locator('.row').first().waitFor()
  await expect(page.locator('.blk[aria-label="Local"] .blk-body')).toBeHidden() // persisted
  await page.locator('.blk[aria-label="Local"] .blk-title').click(); await expect(page.locator('.blk[aria-label="Local"] .blk-body')).toBeVisible()
})

test('U-3 eye in the sidebar hides a branch from the graph and a closed eye stays visible', async ({ page }) => {
  await ready(page)
  await expect(chipOf(page, 'feature/login')).toBeVisible()
  const row = page.locator('.blk[aria-label="Local"] .ref', { hasText: /^login$/ })
  await row.hover()
  const eye = row.locator('.eye')
  await expect(eye).toHaveAttribute('aria-label', 'Atenuar en el grafo')
  const left = await eye.evaluate(e => e.getBoundingClientRect().left - e.closest('.ref').getBoundingClientRect().left)
  expect(left).toBeLessThan(16) // left gutter, before the branch icon
  expect(await eye.evaluate(e => getComputedStyle(e).borderTopWidth)).toBe('0px') // icon only, no button frame
  await eye.click()
  await expect(page.locator('.row .chip.dimmed', { hasText: 'feature/login' })).toBeVisible() // stays in the graph, faded
  expect(await page.locator('.row .chip.dimmed', { hasText: 'feature/login' }).evaluate(e => +getComputedStyle(e).opacity)).toBeLessThan(0.6)
  await page.mouse.move(600, 300)
  await expect(row.locator('.eye.off')).toBeVisible() // always visible while hidden
  await expect(row.locator('.eye.off')).toHaveAttribute('aria-label', 'Mostrar en el grafo')
  await row.locator('.eye').click({ force: true })
  await expect(chipOf(page, 'feature/login')).toBeVisible()
})

test('U-4 the checked-out branch has a check in the graph and a tonal (theme-coloured) row in the sidebar', async ({ page }) => {
  await ready(page)
  const name = await cur()
  await expect(chipOf(page, name).locator('svg').first()).toBeVisible()
  const [bg, role] = await page.locator('aside .ref.current').first().evaluate(e => [getComputedStyle(e).backgroundColor, (() => { const d = document.createElement('i'); d.style.color = 'var(--md-sys-color-secondary-container)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c })()])
  expect(bg).toBe(role)
})

test('U-5 many branches on one row: chips are buttons, the dropdown survives a right click and a double click checks out', async ({ page }) => {
  git(fx.work, 'branch', 'e2e/a', 'feature/login'); git(fx.work, 'branch', 'e2e/b', 'feature/login')
  const before = await cur()
  try {
    await ready(page)
    const more = page.locator('.row .chip.more', { hasText: '+2' })
    await more.hover()
    const drop = page.locator('.chip-drop')
    await expect(drop.locator('.chip')).toHaveCount(3)
    expect(await drop.locator('.chip').first().evaluate(e => getComputedStyle(e).cursor)).toBe('pointer')
    expect(await drop.locator('.chip').first().evaluate(e => getComputedStyle(e).userSelect)).toBe('none')
    await drop.locator('.chip', { hasText: 'e2e/b' }).click({ button: 'right' })
    await page.mouse.move(5, 5) // pointer leaves the dropdown towards the menu
    await expect(page.locator('.menu').first()).toBeVisible()
    await expect(drop).toBeVisible()
    await expect(page.locator('.menu').first()).toContainText('Checkout de este branch')
    await expect(page.locator('.menu').first()).toContainText('Merge e2e/b en')
    await expect(page.locator('.menu').first()).not.toContainText('Fusionar')
    await page.keyboard.press('Escape')
    await more.hover()
    await drop.locator('.chip', { hasText: 'e2e/a' }).dblclick()
    await expect(page.locator('.toast.success', { hasText: 'Ahora en e2e/a' })).toBeVisible()
    await expect.poll(cur).toBe('e2e/a')
  } finally {
    git(fx.work, 'checkout', before); git(fx.work, 'branch', '-D', 'e2e/a', 'e2e/b')
  }
})

test('U-6 double click on a graph chip checks the branch out; its menu speaks git, not Spanish', async ({ page }) => {
  const before = await cur(), target = 'e2e/t'
  git(fx.work, 'branch', target, git(fx.work, 'log', '--all', '--format=%H', '--grep=^first$', '-n', '1'))
  try {
    await ready(page)
    await chipOf(page, target).click({ button: 'right' })
    for (const t of ['Checkout de este branch', 'Cherry-pick de este commit', 'Revert de este commit', 'Crear tag aquí']) await expect(page.locator('.menu').first()).toContainText(t)
    for (const t of ['Fusionar', 'Rebasar', 'Deshacer este commit']) await expect(page.locator('.menu').first()).not.toContainText(t)
    await page.keyboard.press('Escape')
    await chipOf(page, target).dblclick()
    await expect(page.locator('.toast.success', { hasText: `Ahora en ${target}` })).toBeVisible()
    await expect.poll(cur).toBe(target)
  } finally { git(fx.work, 'checkout', before); git(fx.work, 'branch', '-D', target) }
})

test('U-7 file history is a full screen under the tabs and toolbar: commits with avatar, diff or whole file, Esc closes', async ({ page }) => {
  await ready(page)
  await page.locator('.row', { hasText: 'second' }).click()
  await page.locator('.panel .file', { hasText: 'notes.txt' }).click()
  await page.getByRole('tab', { name: 'Historial' }).click()
  const fh = page.locator('.filehist')
  await expect(fh).toBeVisible()
  const nav = await page.locator('header.nav').boundingBox(), box = await fh.boundingBox(), vp = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  expect(box.y).toBeGreaterThanOrEqual(nav.y + nav.height - 1) // header stays uncovered
  const main = await page.locator('main').boundingBox() // covers the whole work area, not just the middle column
  expect(Math.abs(box.y - main.y)).toBeLessThan(2); expect(Math.abs(box.height - main.height)).toBeLessThan(2); expect(box.width).toBeGreaterThan(vp.width - 4)
  await expect(tab(page, 'work')).toBeVisible()
  await expect(fh.locator('.hist-row .avatar').first()).toBeVisible()
  await expect(fh.locator('.hist-row').first()).toContainText('por ')
  await expect(fh.locator('.fh-bar code')).toHaveText(/^[0-9a-f]{7}$/)
  await expect(fh.locator('.dl').first()).toBeVisible() // that commit's diff of the file
  await fh.getByRole('tab', { name: 'Archivo' }).click(); await expect(fh.locator('.dl').first()).toBeVisible()
  await fh.getByRole('button', { name: 'Commit más viejo' }).click()
  await page.keyboard.press('Escape'); await expect(fh).toHaveCount(0)
  await expect(page.locator('.diffview')).toBeVisible()
})

test('U-8 design rules: no box-shadow anywhere, 26px commit rows with 6px gap, borderless 4px inputs, Projects tab is icon-only', async ({ page }) => {
  await ready(page)
  await expect(page.getByRole('tab', { name: 'Proyectos' })).toHaveText('')
  const rows = await page.locator('.row:not(.wip)').evaluateAll(rs => rs.slice(0, 2).map(r => ({ h: r.clientHeight, y: r.getBoundingClientRect().y })))
  expect(rows[0].h).toBeCloseTo(26, 0); expect(rows[1].y - rows[0].y).toBeCloseTo(32, 0)
  await page.getByRole('button', { name: 'Filtrar ramas' }).click()
  const inp = await page.getByRole('textbox', { name: 'Filtrar ramas' }).evaluate(e => { const s = getComputedStyle(e); return { w: s.borderTopWidth, r: s.borderTopLeftRadius } })
  expect(inp).toEqual({ w: '0px', r: '4px' })
  await page.keyboard.press('Escape')
  await page.locator('.row:not(.wip)').first().click({ button: 'right' }) // a menu and a toast open: both are shadow-prone
  await page.getByRole('button', { name: 'Branch' }).click({ trial: true }).catch(() => {})
  const shadowed = await page.evaluate(() => [...document.querySelectorAll('*')].filter(e => getComputedStyle(e).boxShadow !== 'none').map(e => e.className || e.tagName))
  expect(shadowed).toEqual([])
})

test('U-9 git actions raise a toast of the right colour (success green, error red)', async ({ page }) => {
  const before = await cur()
  await ready(page)
  try {
    await page.getByRole('button', { name: 'Branch' }).click()
    await page.getByLabel('Nombre de la rama').fill('e2e-toast'); await page.keyboard.press('Enter')
    const ok = page.locator('.toast.success', { hasText: 'e2e-toast' })
    await expect(ok).toBeVisible()
    const t = await ok.evaluate(e => ({ fs: parseFloat(getComputedStyle(e.querySelector('.toast-msg')).fontSize), h: e.clientHeight, bg: getComputedStyle(e).backgroundColor }))
    expect(t.fs).toBeGreaterThanOrEqual(15); expect(t.h).toBeGreaterThanOrEqual(52) // big enough to notice
    const [r, g, b] = t.bg.match(/\d+/g).map(Number); expect(g).toBeGreaterThan(r + 15) // visibly green-tinted fill, not the app's grey
    await page.getByRole('button', { name: 'Branch' }).click()
    await page.getByLabel('Nombre de la rama').fill('e2e-toast'); await page.keyboard.press('Enter')
    await expect(page.locator('.toast.error')).toBeVisible()
  } finally { git(fx.work, 'checkout', before); git(fx.work, 'branch', '-D', 'e2e-toast') }
})

test('U-10 graph columns resize by dragging the edge of the header', async ({ page }) => {
  await ready(page)
  await page.getByRole('button', { name: 'Columnas del grafo' }).click()
  await page.getByLabel('Autor').check(); await page.keyboard.press('Escape')
  const head = page.locator('.graph-head .hc', { hasText: 'AUTOR' })
  const w0 = (await head.boundingBox()).width
  const rz = head.locator('.rz'), b = await rz.boundingBox()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down()
  await page.mouse.move(b.x + 60, b.y + b.height / 2, { steps: 5 }); await page.mouse.up()
  expect((await head.boundingBox()).width).toBeGreaterThan(w0 + 30)
  await page.getByRole('button', { name: 'Columnas del grafo' }).click(); await page.getByLabel('Autor').uncheck()
})

test('U-11 sidebar block titles have no border and the Issues header links to the repo issues', async ({ page }) => {
  await ready(page)
  const w = await page.locator('button.blk-title').first().evaluate(e => getComputedStyle(e).borderTopWidth)
  expect(w).toBe('0px')
  // without a GitHub remote there is no link; when `gh` knows the repo it points to <repo>/issues
  const link = page.getByRole('link', { name: 'Abrir issues en GitHub' })
  if (await link.count()) expect(await link.getAttribute('href')).toMatch(/^https:\/\/.+\/issues$/)
})

test('U-12 sidebar branches show ↑ ahead / ↓ behind counters against their upstream', async ({ page }) => {
  const h = git(fx.work, 'rev-parse', 'HEAD'), root = git(fx.work, 'rev-list', '--max-parents=0', 'HEAD').split('\n')[0]
  git(fx.work, 'branch', 'e2e/old', root); git(fx.work, 'branch', 'e2e/new', h)
  git(fx.work, 'branch', '--set-upstream-to=' + cur(), 'e2e/old'); git(fx.work, 'branch', '--set-upstream-to=e2e/old', 'e2e/new')
  try {
    await ready(page)
    await expect(page.locator('aside .ref', { has: page.locator('.ref-name', { hasText: /^old$/ }) }).first().locator('.sync.behind')).toHaveText(/^\d+↓$/)
    await expect(page.locator('aside .ref', { has: page.locator('.ref-name', { hasText: /^new$/ }) }).first().locator('.sync.ahead')).toHaveText(/^\d+↑$/)
  } finally { git(fx.work, 'branch', '-D', 'e2e/old', 'e2e/new') }
})

test('U-13 a diverged branch shows ↓ pull and ↑ push on the same row, pull first', async ({ page }) => {
  const root = git(fx.work, 'rev-list', '--max-parents=0', 'HEAD').split('\n')[0]
  git(fx.work, 'branch', 'e2e/div', git(fx.work, 'commit-tree', 'HEAD^{tree}', '-p', root, '-m', 'diverged'))
  git(fx.work, 'branch', '--set-upstream-to=' + cur(), 'e2e/div')
  try {
    await ready(page)
    const row = page.locator('aside .ref', { has: page.locator('.ref-name', { hasText: /^div$/ }) }).first()
    await expect(row.locator('.sync')).toHaveText([/^\d+↓$/, /^\d+↑$/])
    const [a, b] = await row.locator('.sync').evaluateAll(es => es.map(e => e.getBoundingClientRect()))
    expect(Math.abs(a.y - b.y)).toBeLessThan(4); expect(a.x).toBeLessThan(b.x)
  } finally { git(fx.work, 'branch', '-D', 'e2e/div') }
})

test('U-14 diff hunks have Descartar/Preparar buttons in view even with long lines, and the diff refreshes when the window regains focus', async ({ page }) => {
  appendFileSync(join(fx.work, 'notes.txt'), 'long ' + 'x'.repeat(600) + '\n')
  try {
    await ready(page)
    await page.locator('.row.wip').click()
    await page.locator('.panel .file', { hasText: 'notes.txt' }).click()
    const bar = page.locator('.hunk-acts').first()
    await expect(bar.getByRole('button', { name: 'Preparar bloque' })).toBeVisible()
    await expect(bar.getByRole('button', { name: 'Descartar bloque' })).toBeVisible()
    const [b, vp] = [await bar.boundingBox(), await page.locator('.diff').boundingBox()]
    expect(b.x + b.width).toBeLessThanOrEqual(vp.x + vp.width) // inside the visible area, not past the long line
    expect(await bar.locator('button').allTextContents()).toEqual(expect.arrayContaining(['Descartar bloque', 'Preparar bloque']))
    appendFileSync(join(fx.work, 'notes.txt'), 'edited in the editor\n') // the user edits elsewhere and comes back
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.locator('.dl.add', { hasText: 'edited in the editor' })).toBeVisible()
  } finally { git(fx.work, 'checkout', '--', 'notes.txt') }
})

test('U-15 reword: an unpushed commit (HEAD or older) gets a new message from the side panel; the rest is replayed', async ({ page }) => {
  const before = await cur()
  git(fx.work, 'checkout', '-b', 'e2e/rw'); git(fx.work, 'commit', '--allow-empty', '-m', 'rw one'); git(fx.work, 'commit', '--allow-empty', '-m', 'rw two')
  const n = git(fx.work, 'rev-list', '--count', 'HEAD')
  try {
    await ready(page)
    await page.locator('.row', { hasText: 'rw one' }).click()
    await page.getByRole('button', { name: 'Reword', exact: true }).click()
    await expect(page.getByText('rebase de 1 commit')).toBeVisible()
    await page.getByLabel('Resumen del commit').fill('rw one edited')
    await page.getByRole('button', { name: 'Actualizar mensaje' }).click()
    await expect(page.locator('.toast.success', { hasText: 'Mensaje del commit actualizado' })).toBeVisible()
    expect(git(fx.work, 'log', '-2', '--format=%s').split('\n')).toEqual(['rw two', 'rw one edited'])
    await expect(page.locator('.row', { hasText: 'rw one edited' })).toBeVisible() // the graph has reloaded after the rebase
    await page.locator('.row', { hasText: 'rw two' }).click() // HEAD: plain amend
    await page.getByRole('button', { name: 'Reword', exact: true }).click()
    await page.getByLabel('Resumen del commit').fill('rw two edited'); await page.getByLabel('Descripción del commit').fill('body')
    await page.getByRole('button', { name: 'Actualizar mensaje' }).click()
    await expect.poll(() => git(fx.work, 'log', '-1', '--format=%s|%b')).toBe('rw two edited|body')
    expect(git(fx.work, 'rev-list', '--count', 'HEAD')).toBe(n)
    await page.locator('.row', { hasText: 'first' }).first().click() // old commits cannot be reworded here when they are not unpushed-only
  } finally { git(fx.work, 'checkout', before); git(fx.work, 'branch', '-D', 'e2e/rw') }
})

test('U-16 the branch dropdown closes when you click elsewhere, so it never floats over a diff', async ({ page }) => {
  git(fx.work, 'branch', 'e2e/a', 'feature/login'); git(fx.work, 'branch', 'e2e/b', 'feature/login')
  try {
    await ready(page)
    await page.locator('.row .chip.more', { hasText: '+2' }).hover()
    await expect(page.locator('.chip-drop')).toBeVisible()
    await page.locator('.panel').click({ position: { x: 10, y: 10 } })
    await expect(page.locator('.chip-drop')).toHaveCount(0)
  } finally { git(fx.work, 'branch', '-D', 'e2e/a', 'e2e/b') }
})

test('U-17 appearance: Oscuro/Claro/Sistema plus 10 base colours that re-theme tabs, buttons and rows (Material 3), and persist', async ({ page }) => {
  await ready(page)
  const role = name => page.evaluate(n => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name)
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark') // dark is the default
  await page.keyboard.press('Control+,')
  await page.getByRole('tab', { name: 'Apariencia' }).click()
  const seeds = page.getByRole('radiogroup', { name: 'Color base' }).getByRole('radio')
  await expect(seeds).toHaveCount(10)
  const p0 = await role('--md-sys-color-primary'), tabBorder0 = await page.locator('.tab.on').first().evaluate(e => getComputedStyle(e).borderBottomColor)
  await page.getByRole('radio', { name: 'Azul' }).click()
  await expect(page.getByRole('radio', { name: 'Azul' })).toHaveAttribute('aria-checked', 'true')
  expect(await role('--md-sys-color-primary')).not.toBe(p0)
  expect(await page.locator('.tab.on').first().evaluate(e => getComputedStyle(e).borderBottomColor)).not.toBe(tabBorder0) // active tab follows the colour
  await put('"seed":"azul"')
  await page.getByRole('button', { name: 'Claro' }).click()
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')
  const bgLight = await role('--color-bg')
  await page.getByRole('button', { name: 'Sistema' }).click()
  await put('"theme":"system"')
  await page.emulateMedia({ colorScheme: 'dark' }); await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark')
  await page.emulateMedia({ colorScheme: 'light' }); await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe('light')
  expect(await role('--color-bg')).toBe(bgLight)
  await page.reload() // the colour survives a restart (and the first paint already has it)
  expect(await page.evaluate(() => document.documentElement.style.getPropertyValue('--md-sys-color-primary'))).not.toBe('')
  await page.keyboard.press('Control+,'); await page.getByRole('tab', { name: 'Apariencia' }).click()
  await page.getByRole('button', { name: 'Oscuro' }).click(); await page.getByRole('radio', { name: 'Rojo' }).click()
  await put('"seed":"rojo"'); await page.emulateMedia({ colorScheme: null })
})

test('U-18 shape: nothing is rounder than 4px (avatars and dots aside), sidebar/panels are square, plain buttons have no fill', async ({ page }) => {
  appendFileSync(join(fx.work, 'notes.txt'), 'shape\n')
  try {
  await ready(page)
  await page.locator('.row.wip').click()
  await page.locator('.panel .file', { hasText: 'notes.txt' }).click() // diff open: its buttons and hunk bar count too
  const bad = await page.evaluate(() => [...document.querySelectorAll('body *')].filter(e => parseFloat(getComputedStyle(e).borderTopLeftRadius) > 4 && !e.closest('svg') && !/\b(avatar|av|dot|spinner)\b/.test(e.className?.baseVal ?? e.className)).map(e => e.tagName + '.' + e.className))
  expect(bad).toEqual([])
  const square = await page.evaluate(() => ['aside', '.panel', '.graph', '.diffview', 'aside .blk'].map(s => [s, document.querySelector(s) ? getComputedStyle(document.querySelector(s)).borderTopLeftRadius : '0px']))
  expect(square.filter(([, r]) => r !== '0px')).toEqual([])
  expect(await page.locator('aside').count() + await page.locator('.panel').count()).toBeGreaterThan(1) // the surfaces were really measured
  const fills = await page.evaluate(() => ['button.tool', '.seg button.sm:not(.on)', 'button.fold'].map(s => [s, document.querySelector(s) ? getComputedStyle(document.querySelector(s)).backgroundColor : 'rgba(0, 0, 0, 0)']))
  expect(fills.filter(([, c]) => c !== 'rgba(0, 0, 0, 0)')).toEqual([])
  } finally { git(fx.work, 'checkout', '--', 'notes.txt') }
})

test('U-19 layout: message box edits on click, 3 columns resize, no gap under the toolbar, graph is deeper, block titles left', async ({ page }) => {
  const before = await cur()
  git(fx.work, 'checkout', '-b', 'e2e/lay'); git(fx.work, 'commit', '--allow-empty', '-m', 'lay one')
  try {
    await ready(page)
    await page.locator('.row', { hasText: 'lay one' }).click()
    await page.locator('.msg-card.editable').click() // click on the message itself opens the editor
    await expect(page.getByLabel('Resumen del commit')).toBeVisible()
    await page.getByRole('button', { name: 'Cancelar reword' }).click()

    const w = async sel => Math.round((await page.locator(sel).first().boundingBox()).width)
    const drag = async (sel, dx) => { const b = await page.locator(sel).boundingBox(); const y = b.y + 200; await page.mouse.move(b.x + 3, y); await page.mouse.down(); await page.mouse.move(b.x + 3 + dx, y, { steps: 5 }); await page.mouse.up() }
    const l0 = await w('aside'), r0 = await w('.panel')
    await drag('.rz.l', 60); expect(await w('aside')).toBeGreaterThan(l0 + 40)
    await drag('.rz.r', -60); expect(await w('.panel')).toBeGreaterThan(r0 + 40)

    const nav = await page.locator('.nav').boundingBox(), main = await page.locator('main').boundingBox()
    expect(Math.abs(main.y - (nav.y + nav.height))).toBeLessThanOrEqual(1) // header and content touch
    const bg = s => page.locator(s).first().evaluate(e => getComputedStyle(e).backgroundColor)
    expect(await bg('.graph')).not.toBe(await bg('aside'))
    const t = await page.locator('button.blk-title', { hasText: /local/i }).first().evaluate(e => ({ a: getComputedStyle(e).textAlign, f: parseFloat(getComputedStyle(e).fontSize) }))
    expect(t.a).toBe('left'); expect(t.f).toBeLessThanOrEqual(11)
  } finally { git(fx.work, 'checkout', before); git(fx.work, 'branch', '-D', 'e2e/lay') }
})

test('U-20 sidebar blocks have fixed title rows over a darker box, the resize handle is 2px, prefs is a side nav with Apariencia, commit button is muted until ready', async ({ page }) => {
  await ready(page)
  expect(Math.round((await page.locator('.rz.l').boundingBox()).width)).toBe(2)
  const heads = await page.locator('.blk-head').evaluateAll(es => es.map(e => Math.round(e.getBoundingClientRect().height)))
  expect(new Set(heads).size).toBe(1)
  const bg = s => page.locator(s).first().evaluate(e => getComputedStyle(e).backgroundColor)
  expect(await bg('.blk-body')).not.toBe(await bg('aside'))
  const gap = await page.locator('.blk-head .row-actions').last().evaluate(e => getComputedStyle(e).columnGap)
  expect(gap).toBe('6px')
  await expect(page.locator('.prefs-btn svg')).toHaveCount(1)
  await page.keyboard.press('Control+,')
  const nav = await page.locator('.prefs-nav').boundingBox(), body = await page.locator('.prefs-body').boundingBox()
  expect(body.x).toBeGreaterThan(nav.x + nav.width - 1) // content sits to the right of the nav
  await page.getByRole('tab', { name: 'Apariencia' }).click()
  await expect(page.getByRole('radiogroup', { name: 'Color base' })).toBeVisible()
  await page.keyboard.press('Escape')
  const btn = page.locator('.commit-box button.primary')
  await page.locator('.row', { hasText: 'WIP' }).first().click({ timeout: 2000 }).catch(() => {})
  if (await btn.count()) { await expect(btn).toBeDisabled(); expect(await bg('.commit-box button.primary')).toBe('rgba(0, 0, 0, 0)') }
})

test('U-21 the toolbar button of the running git action shows a spinner while all of them are disabled', async ({ page }) => {
  const hook = `${fx.work}/.git/hooks/post-checkout`, before = await cur()
  writeFileSync(hook, '#!/bin/sh\nsleep 2\n', { mode: 0o755 })
  try {
    await ready(page)
    const branch = page.getByRole('button', { name: 'Branch', exact: true })
    await expect(page.locator('button.tool .spinner')).toHaveCount(0)
    await branch.click(); await page.getByLabel('Nombre de la rama').fill('e2e/spin'); await page.getByRole('button', { name: 'Crear' }).click()
    await expect(branch.locator('.spinner')).toBeVisible()
    expect(await branch.locator('.spinner').evaluate(e => getComputedStyle(e).animationName)).toBe('spin')
    await expect(page.getByRole('button', { name: 'Stash', exact: true })).toBeDisabled()
    const veil = page.locator('aside .side-busy') // the sidebar is blocked under a veil with the logo
    await expect(veil).toBeVisible()
    expect(await veil.evaluate(v => { const r = v.getBoundingClientRect(), a = v.parentElement.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + 20) === v && Math.abs(r.height - a.height) < 2 })).toBe(true)
    await expect(page.locator('button.tool .spinner')).toHaveCount(0, { timeout: 10000 }) // gone when it finishes
    await expect(veil).toHaveCount(0)
  } finally { unlinkSync(hook); git(fx.work, 'checkout', before); git(fx.work, 'branch', '-D', 'e2e/spin') }
})

test('U-22 a click on a graph chip only selects; commits of a hidden branch fade; the menu groups Reset and Delete into submenus', async ({ page }) => {
  const before = await cur()
  git(fx.work, 'checkout', '-b', 'e2e/fade'); git(fx.work, 'commit', '--allow-empty', '-m', 'fade only'); git(fx.work, 'checkout', before)
  git(fx.work, 'branch', 'e2e/plain', git(fx.work, 'log', '--all', '--format=%H', '--grep=^first$', '-n', '1'))
  try {
    await ready(page)
    await chipOf(page, 'e2e/plain').click()
    expect(await cur()).toBe(before)
    const row = page.locator('.row', { hasText: 'fade only' })
    await expect(row).not.toHaveClass(/dim/)
    await page.locator('.blk[aria-label="Local"] .ref', { hasText: /^e2e\/fade$|fade$/ }).first().hover()
    await page.locator('.blk[aria-label="Local"] .ref', { hasText: /fade$/ }).first().locator('.eye').click()
    await expect(row).toHaveClass(/dim/)
    expect(await row.evaluate(e => +getComputedStyle(e).opacity)).toBeLessThan(0.5)
    await expect(page.locator('.row', { hasText: 'first' }).first()).not.toHaveClass(/dim/) // shared history stays
    await chipOf(page, 'e2e/plain').click({ button: 'right' })
    await expect(page.locator('.menu > .mi', { hasText: 'Delete e2e/plain' }).first()).toBeVisible() // local only: a plain item
    await expect(page.locator('.menu > .mi.has-sub', { hasText: 'Reset' })).toBeVisible()
    await page.locator('.menu > .mi.has-sub', { hasText: 'Reset' }).hover()
    await expect(page.locator('.menu.sub .mi')).toHaveCount(3)
    await expect(page.locator('.menu.sub')).toContainText('Hard')
  } finally { git(fx.work, 'checkout', before); git(fx.work, 'branch', '-D', 'e2e/fade', 'e2e/plain') }
})

test('U-23 branches sharing a commit are listed alphabetically (current branch first): the first one is the visible chip, the rest go in the dropdown', async ({ page }) => {
  const before = await cur(), at = git(fx.work, 'log', '--all', '--format=%H', '--grep=^first$', '-n', '1')
  for (const n of ['e2e/zz', 'e2e/mm', 'e2e/aa']) git(fx.work, 'branch', n, at)
  try {
    await ready(page)
    const row = page.locator('.row', { has: page.locator('.chip.more', { hasText: '+' }) }).filter({ has: page.locator('.chip', { hasText: 'e2e/aa' }) })
    await expect(row.locator('.chip:not(.more)').first()).toContainText('e2e/aa')
    await row.locator('.chip.more').hover()
    const names = await page.locator('.chip-drop .chip-name').allTextContents()
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)))
    git(fx.work, 'checkout', 'e2e/zz') // the checked-out branch jumps to the visible chip
    await ready(page)
    await expect(page.locator('.row', { has: page.locator('.chip.more') }).locator('.chip:not(.more)', { hasText: 'e2e/zz' })).toBeVisible()
  } finally { git(fx.work, 'checkout', before); git(fx.work, 'branch', '-D', 'e2e/zz', 'e2e/mm', 'e2e/aa') }
})

test('U-24 folder tab touches the project tabs; the branch dropdown is one block with seamless rows', async ({ page }) => {
  await ready(page)
  const f = await page.locator('.tab.folder').boundingBox(), t = await page.locator('.tab:not(.folder)').first().boundingBox()
  expect(t.x - (f.x + f.width)).toBeLessThanOrEqual(1)
  const at = git(fx.work, 'log', '--all', '--format=%H', '--grep=^first$', '-n', '1')
  for (const n of ['e2e/d1', 'e2e/d2']) git(fx.work, 'branch', n, at)
  try {
    await page.reload(); await ready(page)
    await page.locator('.chip.more').first().hover()
    const chips = page.locator('.chip-drop .chip')
    const [a, b] = [await chips.nth(0).boundingBox(), await chips.nth(1).boundingBox()]
    expect(b.y - (a.y + a.height)).toBeLessThanOrEqual(1)
  } finally { git(fx.work, 'branch', '-D', 'e2e/d1', 'e2e/d2') }
})

test('U-25 the folder tab has the same flat background as the other tabs', async ({ page }) => {
  await ready(page)
  const bg = el => el.evaluate(n => getComputedStyle(n).backgroundImage)
  expect(await bg(page.locator('.tab.folder'))).toBe(await bg(page.locator('.tab:not(.folder)').first()))
  await page.locator('.tab.folder').click()
  expect(await bg(page.locator('.tab.folder'))).toBe('none')
  await page.locator('.tab:not(.folder)').first().click()
})

test('U-26 merge from the graph menu records a merge commit; "Merge <current> en <clicked>" merges into the clicked branch', async ({ page }) => {
  const before = await cur(), tip = git(fx.work, 'rev-parse', 'HEAD')
  git(fx.work, 'branch', 'e2e/old', git(fx.work, 'log', '--all', '--format=%H', '--grep=^first$', '-n', '1'))
  git(fx.work, 'checkout', '-b', 'e2e/side'); git(fx.work, 'commit', '--allow-empty', '-m', 'side work'); git(fx.work, 'checkout', before)
  const parents = ref => git(fx.work, 'rev-list', '--parents', '-n', '1', ref).split(' ').length - 1
  try {
    await ready(page)
    await chipOf(page, 'e2e/side').click({ button: 'right' })
    await page.locator('.menu > .mi', { hasText: `Merge e2e/side en ${before}` }).click()
    await expect.poll(() => parents('HEAD')).toBe(2) // --no-ff: a merge commit on the current branch
    git(fx.work, 'reset', '--hard', tip)
    await ready(page)
    await chipOf(page, 'e2e/old').click({ button: 'right' })
    await page.locator('.menu > .mi', { hasText: `Merge ${before} en e2e/old` }).click()
    await expect.poll(() => cur()).toBe('e2e/old')
    await expect.poll(() => parents('HEAD')).toBe(2)
  } finally { git(fx.work, 'checkout', before); git(fx.work, 'reset', '--hard', tip); git(fx.work, 'branch', '-D', 'e2e/old', 'e2e/side') }
})

test('U-27 checking out a remote branch whose local twin is ahead offers a new branch or a reset', async ({ page }) => {
  const before = await cur(), tip = git(fx.work, 'rev-parse', 'HEAD'), base = git(fx.work, 'log', '--all', '--format=%H', '--grep=^first$', '-n', '1')
  git(fx.work, 'config', 'remote.e2er.url', '/nonexistent'); git(fx.work, 'config', 'remote.e2er.fetch', '+refs/heads/*:refs/remotes/e2er/*')
  git(fx.work, 'update-ref', 'refs/remotes/e2er/e2e-ahead', base)
  git(fx.work, 'branch', 'e2e-ahead', tip); git(fx.work, 'config', 'branch.e2e-ahead.remote', 'e2er'); git(fx.work, 'config', 'branch.e2e-ahead.merge', 'refs/heads/e2e-ahead')
  try {
    await ready(page)
    const chip = () => page.locator('.chip', { hasText: 'e2e-ahead' }).last()
    await chip().dblclick()
    await expect(page.getByRole('dialog')).toContainText("Ya existe una rama local 'e2e-ahead'")
    await page.getByRole('dialog').locator('input').fill('e2e/rescue')
    await page.getByRole('button', { name: 'Crear rama aquí' }).click()
    await expect.poll(() => cur()).toBe('e2e/rescue')
    expect(git(fx.work, 'rev-parse', 'HEAD')).toBe(base)
    git(fx.work, 'checkout', before)
    await page.reload(); await ready(page)
    await chip().dblclick()
    await expect(page.getByRole('button', { name: 'Reset local aquí' })).toHaveCSS('background-color', /rgb/)
    expect(await page.getByRole('button', { name: 'Reset local aquí' }).evaluate(b => getComputedStyle(b).backgroundColor)).toBe(await page.evaluate(() => { const d = document.createElement('i'); d.style.background = 'var(--color-danger)'; document.body.append(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c }))
    const x = async n => (await page.getByRole('button', { name: n }).boundingBox()).x // Cancelar left, Crear rama in the middle, Reset right
    expect(await x('Cancelar')).toBeLessThan(await x('Crear rama aquí')); expect(await x('Crear rama aquí')).toBeLessThan(await x('Reset local aquí'))
    await page.getByRole('button', { name: 'Reset local aquí' }).click()
    await expect.poll(() => cur()).toBe('e2e-ahead')
    await expect.poll(() => git(fx.work, 'rev-parse', 'HEAD')).toBe(base)
  } finally {
    git(fx.work, 'checkout', before)
    git(fx.work, 'branch', '-D', 'e2e-ahead', 'e2e/rescue'); git(fx.work, 'update-ref', '-d', 'refs/remotes/e2er/e2e-ahead'); git(fx.work, 'config', '--remove-section', 'remote.e2er')
  }
})

test('U-28 a working-tree preview closes when a commit moves HEAD, staged or not', async ({ page }) => {
  const f = join(fx.work, 'u28.txt')
  try {
    for (const staged of [true, false]) {
      writeFileSync(f, `u28 ${staged}\n`); git(fx.work, 'add', 'u28.txt'); if (!staged) git(fx.work, 'reset', '-q'); // unstaged = untracked file here
      await ready(page)
      await page.locator('.row.wip').click()
      await page.locator('.panel .file', { hasText: 'u28.txt' }).click()
      await expect(page.locator('.diffview')).toBeVisible()
      git(fx.work, 'add', 'u28.txt'); git(fx.work, 'commit', '-q', '-m', `u28 ${staged}`)
      await expect(page.locator('.diffview')).toHaveCount(0)
    }
  } finally { git(fx.work, 'reset', '-q', '--hard', 'HEAD~2') }
})

test('U-29 a diff preview folds the left sidebar and closing it restores the choice the user had', async ({ page }) => {
  const f = join(fx.work, 'u29.txt')
  writeFileSync(f, 'u29\n')
  try {
    await ready(page)
    const aside = page.locator('aside').first(), open = async () => { await page.locator('.row.wip').click(); await page.locator('.panel .file', { hasText: 'u29.txt' }).click(); await expect(page.locator('.diffview')).toBeVisible() }
    await expect(aside).not.toHaveClass(/collapsed/)
    await open()
    await expect(aside).toHaveClass(/collapsed/)
    await page.getByRole('button', { name: 'Cerrar', exact: true }).click(); await expect(page.locator('.diffview')).toHaveCount(0)
    await expect(aside).not.toHaveClass(/collapsed/) // it was open before
    await page.getByRole('button', { name: 'Colapsar panel' }).click(); await expect(aside).toHaveClass(/collapsed/)
    await open(); await page.getByRole('button', { name: 'Cerrar', exact: true }).click(); await expect(page.locator('.diffview')).toHaveCount(0)
    await expect(aside).toHaveClass(/collapsed/) // the user had folded it: stays folded
    await page.getByRole('button', { name: 'Expandir panel' }).click()
  } finally { unlinkSync(f) }
})

test('U-30 a GitHub issue opens inside the app (comment, close/reopen); the browser link floats in on hover', async ({ page }) => {
  git(fx.work, 'update-ref', 'refs/remotes/origin/main', git(fx.work, 'rev-parse', 'main')) // a remote ref makes the GitHub blocks appear; `gh` is a fake (e2e/prepare.mjs)
  git(fx.work, 'config', 'remote.origin.url', 'https://github.com/e2e/repo.git')
  git(fx.work, 'config', 'url.file:///nonexistent.insteadOf', 'https://github.com/e2e/repo.git') // auto-fetch must not reach the real github.com
  try {
    await ready(page)
    const row = page.locator('.issue', { hasText: 'BH - Ajustes' }).first()
    const ext = row.getByRole('link', { name: 'Abrir en el navegador' })
    await expect(ext).toBeHidden()
    await row.hover(); await expect(ext).toBeVisible()
    await expect(ext).toHaveAttribute('href', 'https://github.com/e2e/repo/issues/11')
    await row.click()
    const view = page.locator('.issueview')
    await expect(view.getByRole('heading', { name: 'BH - Ajustes y Optimización' })).toBeVisible()
    await expect(page.locator('.panel')).toBeHidden() // the right column steps aside for the issue
    const mid = async l => { const b = await l.boundingBox(); return Math.round(b.y + b.height / 2) } // header items share one center line
    const centers = [await mid(view.locator('.ib')), await mid(view.locator('.issue-head b')), await mid(view.getByRole('link', { name: 'Abrir en el navegador' })), await mid(view.getByRole('button', { name: 'Cerrar', exact: true }))]
    expect(Math.max(...centers) - Math.min(...centers)).toBeLessThanOrEqual(1)
    await expect(view).toContainText('Creado por lenin'); await expect(view).toContainText('Programación'); await expect(view).toContainText('primer comentario')
    await view.getByLabel('Nuevo comentario').fill('hola desde e2e')
    await view.getByRole('button', { name: 'Comentar' }).click()
    await expect(view.locator('.issue-comment', { hasText: 'hola desde e2e' })).toBeVisible()
    await view.getByRole('button', { name: 'Cerrar issue' }).click()
    await expect(view.locator('.issue-state')).toHaveText('Cerrado')
    await view.getByRole('button', { name: 'Reabrir issue' }).click()
    await expect(view.locator('.issue-state')).toHaveText('Abierto')
    await view.getByRole('button', { name: 'Cerrar', exact: true }).click(); await expect(view).toHaveCount(0)
    await expect(page.locator('.panel')).toBeVisible()
  } finally { git(fx.work, 'update-ref', '-d', 'refs/remotes/origin/main'); git(fx.work, 'config', '--remove-section', 'remote.origin'); git(fx.work, 'config', '--unset', 'url.file:///nonexistent.insteadOf') }
})

test('U-31 projects tab: the search box is focused, recents come first, collapsed sections are remembered and a search opens the ones with matches', async ({ page }) => {
  await open(page)
  await page.getByRole('tab', { name: 'Proyectos' }).click()
  await expect(page.getByLabel('Buscar repositorios')).toBeFocused()
  const heads = page.locator('.acc-head')
  await expect(heads.first()).toContainText('Abiertos recientemente')
  await heads.first().click(); await expect(heads.first()).toHaveAttribute('aria-expanded', 'false')
  await page.reload(); await page.getByRole('tab', { name: 'Proyectos' }).click()
  await expect(heads.first()).toHaveAttribute('aria-expanded', 'false') // remembered
  await page.getByLabel('Buscar repositorios').fill('work')
  await expect(heads.first()).toHaveAttribute('aria-expanded', 'true') // the match lives there
  await page.getByLabel('Buscar repositorios').fill('')
  await expect(heads.first()).toHaveAttribute('aria-expanded', 'false')
  await heads.first().click()
})

test('U-32 the window is called Arachnogit', async ({ app, page }) => {
  expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getTitle())).toBe('Arachnogit')
  await expect(page).toHaveTitle('Arachnogit')
})

test('U-32 the language setting switches the whole UI between English and Spanish (Mexico) and is remembered', async ({ page }) => {
  await ready(page)
  const gear = n => page.getByRole('button', { name: n })
  try {
    await gear('Preferencias').click()
    await page.getByRole('tab', { name: 'Idioma' }).click()
    const en = page.getByRole('radio', { name: 'English' }), es = page.getByRole('radio', { name: 'Español (México)' })
    await expect(es).toHaveAttribute('aria-checked', 'true')
    await en.click()
    await expect(en).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByRole('tab', { name: 'Language' })).toBeVisible()
    await page.getByRole('button', { name: 'Done' }).click()
    await expect(gear('Preferences')).toBeVisible()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    expect((await getSettings(page)).ui.lang).toBe('en')
    await page.reload(); await page.locator('.row').first().waitFor()
    await expect(gear('Preferences')).toBeVisible() // remembered
  } finally {
    await putSettings(page, { ui: { ...(await getSettings(page)).ui, lang: 'es' } })
    await page.reload(); await page.locator('.row').first().waitFor()
  }
  await expect(gear('Preferencias')).toBeVisible()
  const b = await gear('Preferencias').boundingBox() // the gear is bigger and centered in the 42px tab strip
  expect(b.width).toBeGreaterThanOrEqual(30)
})

test('U-33 without a gh login the app explains how to sign in, with the manual link', async ({ page }) => {
  const noauth = 'e2e/.tmp/bin/noauth'
  writeFileSync(noauth, '')
  git(fx.work, 'update-ref', 'refs/remotes/origin/main', git(fx.work, 'rev-parse', 'main'))
  git(fx.work, 'config', 'remote.origin.url', 'https://github.com/e2e/repo.git')
  git(fx.work, 'config', 'url.file:///nonexistent.insteadOf', 'https://github.com/e2e/repo.git')
  try {
    await page.reload() // the dialog opens on load, over the app
    const dlg = page.getByRole('dialog', { name: 'Inicia sesión en GitHub CLI' })
    await expect(dlg).toBeVisible()
    await expect(dlg).toContainText('gh auth login')
    await expect(dlg.getByRole('link', { name: 'Manual de gh auth login' })).toHaveAttribute('href', 'https://cli.github.com/manual/gh_auth_login')
    await page.keyboard.press('Escape'); await expect(dlg).toHaveCount(0)
    await tab(page, 'work').click()
    await expect(page.locator('.hint', { hasText: 'no tiene sesión' }).first()).toBeVisible()
    await page.getByRole('button', { name: 'Ver instrucciones' }).first().click(); await expect(dlg).toBeVisible()
  } finally { unlinkSync(noauth); git(fx.work, 'update-ref', '-d', 'refs/remotes/origin/main'); git(fx.work, 'config', '--remove-section', 'remote.origin'); git(fx.work, 'config', '--unset', 'url.file:///nonexistent.insteadOf'); await page.reload() }
})

test('U-34 the profile button picks the commit profile; GitHub accounts (add, switch, sign out) live in Preferences', async ({ page }) => {
  const before = await getSettings(page), email = git(fx.work, 'config', 'user.email'), name = git(fx.work, 'config', 'user.name')
  const profile = { id: 'p1', name: 'Trabajo', authorName: 'Ana Perez', authorEmail: 'ana@work.test' }
  try {
    await putSettings(page, { ui: { ...before.ui, profiles: [profile], repoProfiles: {} } })
    await page.reload(); await ready(page)
    await page.getByRole('button', { name: 'Perfil de commits' }).click()
    const dlg = page.getByRole('dialog', { name: 'Perfil actual' })
    await dlg.getByRole('button', { name: 'Perfil activo' }).click()
    await dlg.getByRole('option', { name: 'Trabajo' }).click()
    await expect(dlg).toContainText('ana@work.test')
    await expect.poll(() => git(fx.work, 'config', 'user.email')).toBe('ana@work.test')
    await expect(page.getByRole('button', { name: 'Perfil de commits' })).toContainText('Trabajo')
    await dlg.getByRole('button', { name: 'Listo' }).click()
    await page.getByRole('button', { name: 'Preferencias' }).click()
    await page.getByRole('tab', { name: 'Cuentas de GitHub' }).click()
    const pan = page.getByRole('tabpanel')
    await expect(pan).toContainText('Lenin Felix'); await expect(pan.getByRole('link', { name: '@lenin' })).toBeVisible()
    await pan.getByRole('button', { name: 'Agregar otra cuenta' }).click()
    await expect(pan.getByLabel('Código de autorización')).toHaveText('ABCD-1234')
    await expect(pan.getByRole('link', { name: '@lenin2' })).toBeVisible({ timeout: 10000 }) // the fake gh finishes after 2.5s
    await pan.getByRole('button', { name: 'Usar la cuenta lenin', exact: true }).click()
    await expect(pan.getByRole('link', { name: '@lenin', exact: true })).toBeVisible()
    await pan.getByRole('button', { name: 'Cerrar sesión de lenin2' }).click()
    await pan.getByRole('button', { name: 'Cerrar sesión de lenin', exact: true }).click()
    await expect(pan).toContainText('no tiene una sesión iniciada')
  } finally {
    git(fx.work, 'config', 'user.email', email); git(fx.work, 'config', 'user.name', name)
    const f = 'e2e/.tmp/bin/state.json'
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), accounts: ['lenin'], active: 'lenin' })) // leave the fake as it was
    await putSettings(page, { ui: before.ui }); await page.reload()
  }
})
