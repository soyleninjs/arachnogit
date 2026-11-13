import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { F, LIT, gh, git, gitBuf, gitEnv, gitIn, inside, pathArg, run, safe } from '../git.js'
import { readSettings } from '../settings.js'
import { discardAction, indexAction } from '../journal.js'
import { stopOnConflict } from '../opstate.js'
import { avatar } from './core.js'

// input checks for the routes below (the UI is trusted, but the API is reachable by anything holding the cookie)
const text = (v, name, max = 2000) => {
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw new Error(`invalid ${name}`)
  return v
}
const index = v => { if (!/^\d{1,4}$/.test(String(v))) throw new Error('invalid stash index'); return String(+v) }

const commitRow = l => { const [sha, author, time, subject] = l.split(F); return { sha, author, time: +time, subject } }
const ROW = `--format=%H${F}%an${F}%at${F}%s`

// blame, file history, search, stash list, remote tags, hunk staging, pull requests, worktrees, submodules
export default function extra(route) {
  route('get', 'blame', async (repo, { file, sha }) => {
    const out = await git(repo, [LIT, 'blame', '--line-porcelain', ...(sha ? [safe(sha)] : []), '--', pathArg(file)])
    const rows = [], meta = {}
    let cur = null
    for (const l of out.split('\n')) {
      if (l.startsWith('\t')) { rows.push({ ...cur, text: l.slice(1) }); continue }
      const h = /^([0-9a-f]{40}) \d+ (\d+)/.exec(l)
      if (h) { cur = { sha: h[1], line: +h[2] }; Object.assign(cur, meta[h[1]] || {}); continue }
      if (!cur) continue
      if (l.startsWith('author ')) { cur.author = l.slice(7); (meta[cur.sha] ||= {}).author = cur.author }
      else if (l.startsWith('author-time ')) { cur.time = +l.slice(12); meta[cur.sha].time = cur.time }
      else if (l.startsWith('summary ')) { cur.summary = l.slice(8); meta[cur.sha].summary = cur.summary }
      if (rows.length >= 5000) break
    }
    return { rows, truncated: rows.length >= 5000 }
  })

  // file history with author email (for the avatar) and the diffstat of this file in each commit
  route('get', 'history', async (repo, { file }) =>
    (await git(repo, [LIT, 'log', '--follow', '-n', '100', `--format=%H${F}%an${F}%at${F}%s${F}%ae`, '--', pathArg(file)])).split('\n').filter(Boolean).map(l => {
      const [sha, author, time, subject, email] = l.split(F)
      return { sha, author, time: +time, subject, avatar: avatar(email) }
    }))

  // the file as it was in a commit
  route('get', 'blob', async (repo, { sha, file }) => {
    const buf = await gitBuf(repo, ['show', `${safe(sha)}:${pathArg(file)}`]).catch(() => null)
    if (!buf) return { content: '', missing: true }
    if (buf.length > 1024 * 1024) throw new Error('El archivo pesa más de 1 MB')
    if (buf.includes(0)) throw new Error('Es un archivo binario')
    return { content: buf.toString('utf8') }
  })

  // by sha prefix, message and author; merged, newest first
  route('get', 'search', async (repo, { q }) => {
    const term = text(q, 'query', 200).trim()
    const found = new Map()
    const add = out => out.split('\n').filter(Boolean).forEach(l => { const r = commitRow(l); found.set(r.sha, r) })
    const log = (...a) => git(repo, ['log', '--all', '-i', '-F', '-n', '50', ROW, ...a]).catch(() => '')
    add(await log(`--grep=${term}`))
    add(await log(`--author=${term}`))
    if (/^[0-9a-f]{4,40}$/i.test(term)) add(await git(repo, ['log', '-n', '1', ROW, `${term}^{commit}`]).catch(() => ''))
    return [...found.values()].sort((a, b) => b.time - a.time).slice(0, 50)
  })

  route('get', 'stashes', async repo =>
    (await git(repo, ['stash', 'list', `--format=%gd${F}%gs${F}%at`])).split('\n').filter(Boolean).map((l, i) => {
      const [ref, message, time] = l.split(F); return { index: i, ref, message, time: +time }
    }))
  route('post', 'stash/apply', (repo, { index: i }) => stopOnConflict(repo, () => git(repo, ['stash', 'apply', `stash@{${index(i)}}`])))
  route('post', 'stash/pop', (repo, { index: i }) => stopOnConflict(repo, () => git(repo, ['stash', 'pop', `stash@{${index(i)}}`])))
  route('post', 'stash/drop', async (repo, { index: i }) => (await git(repo, ['stash', 'drop', `stash@{${index(i)}}`]), {}))

  route('post', 'tag/push', async (repo, { name, remote = 'origin' }) => (await git(repo, ['push', safe(remote), `refs/tags/${safe(name)}`]), {}))
  route('post', 'tag/delete-remote', async (repo, { name, remote = 'origin' }) => (await git(repo, ['push', safe(remote), '--delete', `refs/tags/${safe(name)}`]), {}))

  // stage or unstage one hunk: the UI sends a one-hunk patch, git applies it to the index only
  // worktree: apply to the working tree instead (reverse + worktree = discard that hunk)
  route('post', 'stage/hunk', async (repo, { patch, reverse, worktree }) => {
    text(patch, 'patch', 1024 * 1024)
    if (!patch.startsWith('diff --git ')) throw new Error('invalid patch')
    const apply = () => gitIn(repo, ['apply', ...(worktree ? [] : ['--cached']), '--recount', '--whitespace=nowarn', ...(reverse ? ['-R'] : []), '-'], patch)
    const file = /^diff --git a\/(.+?) b\/(.+)$/m.exec(patch)?.[2]
    if (!file || file.startsWith('"')) await apply() // quoted (unusual) path: applied, but not undoable
    else if (worktree) await discardAction(repo, `Descartar un bloque de ${file}`, [file], apply, { redoable: false })
    else await indexAction(repo, `${reverse ? 'Quitar' : 'Preparar'} cambios de ${file}`, [file], apply)
    return {}
  })

  // edit a working-tree file inside the app (text only, 1 MB cap, path must stay inside the repo)
  route('get', 'file', async (repo, { path }) => {
    const abs = inside(repo, pathArg(path))
    if (!existsSync(abs) || !statSync(abs).isFile()) return { content: '', missing: true }
    if (statSync(abs).size > 1024 * 1024) throw new Error('El archivo pesa más de 1 MB')
    const buf = readFileSync(abs)
    if (buf.includes(0)) throw new Error('Es un archivo binario')
    return { content: buf.toString('utf8') }
  })
  route('post', 'file', async (repo, { path, content }) => {
    if (typeof content !== 'string' || content.length > 1024 * 1024) throw new Error('invalid content')
    writeFileSync(inside(repo, pathArg(path)), content)
    return {}
  })

  // Spawn a user-configured command (e.g. "code --diff") without a shell and detached, so the app never waits for it to close.
  // A missing command is reported at once; `fallback` is the OS default used when the preference is empty.
  const launch = (cmd, fallback, args) => new Promise((ok, fail) => {
    const [bin, ...pre] = String(cmd || '').trim() ? String(cmd).trim().split(/\s+/) : fallback
    if (!bin) return fail(new Error('Configura la herramienta en Preferencias'))
    const c = spawn(bin, [...pre, ...args], { detached: true, stdio: 'ignore', env: gitEnv() })
    c.once('error', e => fail(new Error(`No se pudo abrir "${bin}": ${e.code === 'ENOENT' ? 'no existe ese comando' : e.message}`)))
    c.once('spawn', () => { c.unref(); ok() })
  })
  const OPEN = process.platform === 'darwin' ? ['open', '-t'] : process.platform === 'win32' ? [] : ['xdg-open'] // Windows: no `start` (it would run .bat/.exe from a repo); set the editor in Preferencias

  // open a repo file in the user's editor (Preferencias: ui.editorCmd, e.g. "code"; empty = OS default)
  route('post', 'open-external', async (repo, { path }) => {
    await launch(readSettings().ui?.editorCmd, OPEN, [inside(repo, pathArg(path))])
    return {}
  })

  // external diff tool (Preferencias: ui.diffTool, e.g. "code --diff"; empty = opendiff on macOS): both sides are written to
  // temp files and the tool gets `<before> <after>`. A side that does not exist (new / deleted file) is an empty file.
  route('post', 'open-difftool', async (repo, { path, sha, staged }) => {
    const rel = pathArg(path), abs = inside(repo, rel)
    const tmp = tmpdir()
    for (const d of readdirSync(tmp)) if (d.startsWith('arachnogit-diff-') && Date.now() - statSync(join(tmp, d)).mtimeMs > 864e5) rmSync(join(tmp, d), { recursive: true, force: true })
    const dir = mkdtempSync(join(tmp, 'arachnogit-diff-')), name = basename(rel)
    const side = async spec => (await gitBuf(repo, ['show', spec]).catch(() => Buffer.alloc(0)))
    const write = async (suffix, spec) => { const f = join(dir, `${name}.${suffix}`); writeFileSync(f, await side(spec)); return f }
    let left, right
    if (sha) { left = await write('before', `${safe(sha)}^:${rel}`); right = await write('after', `${safe(sha)}:${rel}`) }
    else if (staged === true || staged === 'true') { left = await write('HEAD', `HEAD:${rel}`); right = await write('staged', `:${rel}`) }
    else { left = await write('index', `:${rel}`); right = abs }
    await launch(readSettings().ui?.diffTool, process.platform === 'darwin' ? ['opendiff'] : [], [left, right])
    return {}
  })

  // local branches already merged into HEAD (candidates to hide or delete)
  route('get', 'merged', async repo =>
    (await git(repo, ['branch', '--merged', 'HEAD', '--format=%(refname:short)'])).split('\n').filter(Boolean))

  // Gitflow with plain git (no git-flow plugin): main/master + develop, feature/*, release/*, hotfix/*
  route('post', 'gitflow', async (repo, { action, kind, name }) => {
    const exists = b => git(repo, ['rev-parse', '--verify', '-q', `refs/heads/${b}`]).then(() => true, () => false)
    const main = (await exists('main')) ? 'main' : 'master', dev = 'develop'
    if (action === 'init') { if (!(await exists(dev))) await git(repo, ['branch', dev, main]); return {} }
    if (!['feature', 'release', 'hotfix'].includes(kind) || !/^[\w.\-]+$/.test(name || '') || name.startsWith('-')) throw new Error('invalid gitflow request')
    const branch = `${kind}/${name}`
    if (!(await exists(dev))) throw new Error('Falta la rama develop: usa "Gitflow: inicializar"')
    if (action === 'start') { await git(repo, ['switch', '-c', branch, kind === 'hotfix' ? main : dev]); return {} }
    if (action !== 'finish') throw new Error('invalid gitflow action')
    if (!(await exists(branch))) throw new Error(`No existe la rama ${branch}`)
    const into = (target, extra = []) => git(repo, ['switch', target]).then(() => git(repo, ['merge', '--no-ff', ...extra, branch]))
    const steps = kind === 'feature' ? [[dev]] : [[main], [dev]]
    for (const [t] of steps) {
      const r = await stopOnConflict(repo, () => into(t))
      if (r.stopped) return { ...r, note: `Resuelve los conflictos al fusionar en ${t}; después repite "terminar" para completar el flujo.` }
    }
    if (kind !== 'feature') await git(repo, ['tag', name, main]).catch(() => {})
    await git(repo, ['branch', '-d', branch])
    return {}
  })

  // every file of a commit, not only the changed ones
  route('get', 'ls', async (repo, { sha }) => (await git(repo, ['ls-tree', '-r', '--name-only', '-z', safe(sha)])).split('\0').filter(Boolean))

  // per-repo identity and signing, stored in the repo's own .git/config (never global)
  const CFG = { name: 'user.name', email: 'user.email', signingKey: 'user.signingkey', sshKey: 'core.sshCommand' }
  const cfg = (repo, k, local) => git(repo, ['config', ...(local ? ['--local'] : []), '--get', k]).then(s => s.trim()).catch(() => '')
  route('get', 'repo/config', async repo => {
    const o = { local: {} }
    for (const [k, key] of Object.entries(CFG)) { o[k] = await cfg(repo, key); o.local[k] = await cfg(repo, key, true) }
    o.sshKey = /^ssh -i '?([^' ]+)'? /.exec(o.sshKey)?.[1] ?? ''
    o.sign = (await cfg(repo, 'commit.gpgsign')) === 'true'
    return o
  })
  route('post', 'repo/config', async (repo, body) => {
    const set = (key, v) => { if (/[\n\0]/.test(v)) throw new Error('invalid value'); return v.trim() ? git(repo, ['config', '--local', key, v.trim()]) : git(repo, ['config', '--local', '--unset-all', key]).catch(() => {}) }
    for (const k of ['name', 'email', 'signingKey']) if (typeof body[k] === 'string') await set(CFG[k], body[k])
    if (typeof body.sshKey === 'string') await set(CFG.sshKey, body.sshKey.trim() ? `ssh -i '${body.sshKey.trim().replaceAll("'", '')}' -o IdentitiesOnly=yes` : '')
    if (typeof body.sign === 'boolean') {
      await git(repo, ['config', '--local', 'commit.gpgsign', String(body.sign)])
      const key = await cfg(repo, 'user.signingkey', true)
      if (key && (key.startsWith('ssh-') || key.endsWith('.pub'))) await git(repo, ['config', '--local', 'gpg.format', 'ssh'])
    }
    return {}
  })

  // a commit as a patch (clipboard / file) and applying one to the working tree
  route('get', 'patch', async (repo, { sha }) => ({ patch: await git(repo, ['format-patch', '-1', '--stdout', safe(sha)]) }))
  route('post', 'patch/apply', async (repo, { patch }) => {
    text(patch, 'patch', 4 * 1024 * 1024)
    await gitIn(repo, ['apply', '--whitespace=nowarn', '-'], patch.endsWith('\n') ? patch : patch + '\n')
    return {}
  })

  // a git-only console: `git <args>` without a shell, output capped. Global options (-c, --exec-path...) are refused.
  // With `shell` the line goes to the user's shell instead, but only when Preferences enabled it (settings.ui.shell).
  const words = line => [...line.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(m => m[1] ?? m[2] ?? m[3])
  route('post', 'console', async (repo, { cmd, shell }) => {
    if (shell) {
      if (readSettings().ui?.shell !== true) throw new Error('Activa "Permitir comandos de shell" en Preferencias')
      const [bin, args] = process.platform === 'win32' ? ['cmd', ['/c', text(cmd, 'command', 2000)]] : [process.env.SHELL || '/bin/sh', ['-c', text(cmd, 'command', 2000)]]
      try {
        const r = await run(bin, args, { cwd: repo, env: gitEnv(), maxBuffer: 1024 * 1024, timeout: 60000 })
        return { out: r.stdout + r.stderr }
      } catch (e) { return { out: (e.stdout || '') + (e.stderr || e.message), failed: true } }
    }
    const args = words(text(cmd, 'command', 2000).replace(/^\s*git\s+/, ''))
    if (!args.length || args[0].startsWith('-')) throw new Error('Escribe un subcomando de git (por ejemplo: status, log --oneline)')
    try {
      const r = await run('git', args, { cwd: repo, env: gitEnv(), maxBuffer: 1024 * 1024, timeout: 60000 })
      return { out: r.stdout + r.stderr }
    } catch (e) { return { out: (e.stdout || '') + (e.stderr || e.message), failed: true } }
  })

  route('get', 'runs', async repo =>
    JSON.parse(await gh(repo, ['run', 'list', '--limit', '15', '--json', 'databaseId,displayTitle,status,conclusion,workflowName,headBranch,url'])))

  // one issue in full (body, comments, labels, assignees) and the two things the app does to it
  const issueNo = v => { if (!/^\d{1,7}$/.test(String(v))) throw new Error('invalid issue number'); return String(+v) }
  route('get', 'issue', async (repo, { number }) =>
    JSON.parse(await gh(repo, ['issue', 'view', issueNo(number), '--json', 'number,title,state,body,author,createdAt,closedAt,url,labels,assignees,comments'])))
  route('post', 'issue/comment', async (repo, { number, body }) => (await gh(repo, ['issue', 'comment', issueNo(number), `--body=${text(body, 'comment', 65000)}`]), {}))
  route('post', 'issue/state', async (repo, { number, close }) => (await gh(repo, ['issue', close ? 'close' : 'reopen', issueNo(number)]), {}))

  route('get', 'prs', async repo =>
    JSON.parse(await gh(repo, ['pr', 'list', '--state', 'open', '--limit', '30', '--json', 'number,title,url,headRefName,isDraft,author'])))
  route('post', 'pr/create', async (repo, { title, body = '', base, head }) => {
    const url = (await gh(repo, ['pr', 'create', '--title', text(title, 'title', 300), '--body', String(body).slice(0, 20000), ...(base ? ['--base', safe(base)] : []), ...(head ? ['--head', safe(head)] : [])])).trim()
    return { url }
  })

  route('get', 'worktrees', async repo => {
    const out = await git(repo, ['worktree', 'list', '--porcelain'])
    return out.split('\n\n').filter(Boolean).map(b => {
      const o = {}
      for (const l of b.split('\n')) { const [k, ...v] = l.split(' '); o[k] = v.join(' ') || true }
      return { path: o.worktree, head: o.HEAD, branch: o.branch?.replace('refs/heads/', '') ?? null, bare: !!o.bare, detached: !!o.detached }
    })
  })
  route('post', 'worktree/add', async (repo, { path, branch, create }) => {
    text(path, 'path', 1000)
    await git(repo, ['worktree', 'add', ...(create ? ['-b', safe(create)] : []), path, ...(branch && !create ? [safe(branch)] : [])])
    return {}
  })
  route('post', 'worktree/remove', async (repo, { path }) => (await git(repo, ['worktree', 'remove', text(path, 'path', 1000)]), {}))

  route('get', 'submodules', async repo => {
    const out = await git(repo, ['submodule', 'status', '--recursive']).catch(() => '')
    return out.split('\n').filter(Boolean).map(l => {
      const m = /^([ +\-U])([0-9a-f]+) (.+?)(?: \((.*)\))?$/.exec(l)
      return m ? { state: { ' ': 'ok', '+': 'modified', '-': 'uninitialised', U: 'conflict' }[m[1]], sha: m[2], path: m[3], describe: m[4] ?? null } : null
    }).filter(Boolean)
  })
  route('post', 'submodule/update', async repo => (await git(repo, ['submodule', 'update', '--init', '--recursive']), {}))
}
