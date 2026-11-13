import { existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { F, LIT, fwd, git, gitBuf, gitEnv, inside, pathArg, run, safe } from '../git.js'
import { gitDir, opState, stopOnConflict } from '../opstate.js'
import * as journal from '../journal.js'
import { discardHook } from './discardHook.js'

const CMD = { merge: ['merge'], rebase: ['rebase'], 'cherry-pick': ['cherry-pick'], revert: ['revert'] }

// split a file with conflict markers into plain text and conflict blocks
export function parseMarkers(text) {
  const lines = text.split(/(?<=\n)/), segs = []
  let buf = '', cur = null, side = null
  const flush = () => { if (buf) segs.push({ type: 'text', text: buf }); buf = '' }
  for (const l of lines) {
    if (!cur && l.startsWith('<<<<<<< ')) { flush(); cur = { type: 'conflict', ours: '', theirs: '', base: null, ourLabel: l.slice(8).trim(), theirLabel: '' }; side = 'ours' }
    else if (cur && side === 'ours' && l.startsWith('||||||| ')) { cur.base = ''; side = 'base' }
    else if (cur && (side === 'ours' || side === 'base') && l.startsWith('=======')) side = 'theirs'
    else if (cur && side === 'theirs' && l.startsWith('>>>>>>> ')) { cur.theirLabel = l.slice(8).trim(); segs.push(cur); cur = null; side = null }
    else if (cur) cur[side] += l
    else buf += l
  }
  if (cur) { buf = '<<<<<<<' + cur.ours + cur.theirs; } // truncated markers: keep text as is
  flush()
  return segs
}

// reflog-based undo/redo. Redo needs memory, kept inside .git so it survives restarts.
const redoFile = async repo => join(await gitDir(repo), 'arachnogit-redo.json')
const readRedo = async repo => { try { return JSON.parse(readFileSync(await redoFile(repo), 'utf8')) } catch { return null } }
const clearRedo = async repo => { try { unlinkSync(await redoFile(repo)) } catch {} }
const head = repo => git(repo, ['rev-parse', 'HEAD']).then(s => s.trim()).catch(() => null)

async function reflog(repo) {
  const out = await git(repo, ['reflog', 'HEAD', '-n', '60', `--format=%H${F}%gs`]).catch(() => '')
  return out.split('\n').filter(Boolean).map(l => { const [sha, msg] = l.split(F); return { sha, msg } })
}

// Undo and redo write reflog entries of their own, tagged through GIT_REFLOG_ACTION. They are folded away before looking for the
// next thing to undo: otherwise a second Undo would target the commit the first one just undid and behave like Redo.
const UNDO = 'arachnogit-undo', REDO = 'arachnogit-redo'
const gitAs = (repo, action, args) => run('git', args, { cwd: repo, env: { ...gitEnv(), GIT_REFLOG_ACTION: action }, maxBuffer: 256 * 1024 * 1024 })
export function effective(log) { // newest first in, newest first out
  const eff = [], undone = []
  for (const e of [...log].reverse()) {
    if (e.msg.startsWith(UNDO)) { const x = eff.pop(); if (x) undone.push(x) }
    else if (e.msg.startsWith(REDO)) { const x = undone.pop(); if (x) eff.push(x) }
    else { eff.push(e); undone.length = 0 }
  }
  return eff.reverse()
}

// where undo would go: the HEAD before the last action (a finished rebase is undone as one step)
function undoTarget(log) {
  if (log.length < 2) return null
  const m = /^checkout: moving from (.+) to (.+)$/.exec(log[0].msg)
  if (m) return { kind: 'checkout', from: m[1], to: m[2], label: log[0].msg }
  let i = 1
  if (log[0].msg.startsWith('rebase (finish)')) {
    const start = log.findIndex(e => e.msg.startsWith('rebase (start)'))
    if (start > 0 && log[start + 1]) i = start + 1
  }
  return log[i] ? { kind: 'reset', sha: log[i].sha, label: log[0].msg } : null
}

const ACTIONS = ['pick', 'reword', 'squash', 'fixup', 'drop']
const q = p => `'${fwd(p).replaceAll("'", "'\\''")}'` // shell-quote a path for GIT_SEQUENCE_EDITOR / exec lines

export default function ops(route) {
  // commits a rebase of HEAD onto `base` would replay, oldest first
  route('get', 'rebase/plan', async (repo, { base }) =>
    (await git(repo, ['log', '--reverse', '--no-merges', `--format=%H${F}%s`, `${safe(base)}..HEAD`])).split('\n').filter(Boolean)
      .map(l => { const [sha, subject] = l.split(F); return { sha, subject } }))

  // todo: [{action, sha, message?}] oldest first. The todo and reword messages are written into .git and fed to git
  // through GIT_SEQUENCE_EDITOR; reword becomes `pick` + `exec git commit --amend -F file`, so no editor ever opens.
  const interactive = async (repo, base, todo) => {
    if (!Array.isArray(todo) || !todo.length) throw new Error('no commits')
    if ((await opState(repo)).op) throw new Error('Ya hay una operación en curso')
    const dir = join(await gitDir(repo), 'arachnogit-rebase')
    rmSync(dir, { recursive: true, force: true }); mkdirSync(dir)
    const lines = todo.flatMap((t, i) => {
      if (!ACTIONS.includes(t.action) || !/^[0-9a-f]{7,40}$/i.test(t.sha)) throw new Error('invalid todo')
      if (t.action !== 'reword') return [`${t.action} ${t.sha}`]
      if (!String(t.message ?? '').trim()) throw new Error('El mensaje no puede quedar vacío')
      const f = join(dir, `msg${i}`); writeFileSync(f, t.message)
      return [`pick ${t.sha}`, `exec git commit --amend --allow-empty -q -F ${q(f)}`]
    })
    writeFileSync(join(dir, 'todo'), lines.join('\n') + '\n')
    return stopOnConflict(repo, () => run('git', ['rebase', '-i', '--autostash', safe(base)], { cwd: repo, env: { ...gitEnv(), GIT_SEQUENCE_EDITOR: `cp ${q(join(dir, 'todo'))}` } }))
  }
  route('post', 'rebase/interactive', (repo, { base, todo }) => interactive(repo, base, todo))

  // new message for a commit that is not on any remote: --amend for HEAD, otherwise a rebase that rewords just that one
  route('post', 'reword', async (repo, { sha, message }) => {
    if (typeof message !== 'string' || !message.trim()) throw new Error('El mensaje no puede quedar vacío')
    const full = (await git(repo, ['rev-parse', '--verify', `${safe(sha)}^{commit}`])).trim()
    if ((await git(repo, ['branch', '-r', '--contains', full])).trim()) throw new Error('Ese commit ya está en el remoto: reescribirlo obligaría a hacer push --force')
    if (full === (await git(repo, ['rev-parse', 'HEAD'])).trim()) { await git(repo, ['commit', '--amend', '--only', '--allow-empty', '-m', message]); return {} }
    if ((await git(repo, ['rev-list', '--merges', `${full}..HEAD`])).trim()) throw new Error('Hay un merge después de ese commit: usa el rebase interactivo')
    const parent = await git(repo, ['rev-parse', '--verify', `${full}^`]).then(s => s.trim(), () => null)
    if (!parent) throw new Error('El primer commit del repositorio no se puede reescribir así')
    const rest = (await git(repo, ['rev-list', '--reverse', `${full}..HEAD`])).split('\n').filter(Boolean)
    return interactive(repo, parent, [{ action: 'reword', sha: full, message }, ...rest.map(sha => ({ action: 'pick', sha }))])
  })

  route('get', 'op/state', repo => opState(repo))

  route('get', 'conflicts', async repo => {
    const out = (await git(repo, ['ls-files', '-u', '-z'])).split('\0').filter(Boolean)
    const byPath = new Map()
    for (const e of out) {
      const [meta, path] = e.split('\t'), stage = +meta.split(' ')[2]
      byPath.set(path, [...(byPath.get(path) || []), stage])
    }
    return [...byPath].map(([path, stages]) => ({
      path,
      kind: !stages.includes(2) ? 'deleted-by-us' : !stages.includes(3) ? 'deleted-by-them' : !stages.includes(1) ? 'both-added' : 'both-modified',
    }))
  })

  // the two commits being combined: HEAD (A) and the incoming one (B), with a branch name when one points at it
  const sideHeads = async repo => {
    const one = async ref => {
      const sha = await git(repo, ['rev-parse', '--short', '-q', '--verify', ref]).then(x => x.trim(), () => '')
      if (!sha) return null
      const name = ref === 'HEAD' ? await git(repo, ['branch', '--show-current']).then(x => x.trim(), () => '') : ''
      const near = name || await git(repo, ['name-rev', '--name-only', '--no-undefined', '--refs=refs/heads/*', '--refs=refs/remotes/*', sha]).then(x => x.trim().replace(/^remotes\//, '').replace(/[~^].*$/, ''), () => '')
      return { sha, name: near }
    }
    const incoming = (await Promise.all(['MERGE_HEAD', 'REBASE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD'].map(one))).find(Boolean)
    return [await one('HEAD'), incoming]
  }

  route('get', 'conflict', async (repo, { path }) => {
    const abs = inside(repo, pathArg(path))
    const stages = (await git(repo, [LIT, 'ls-files', '-u', '-z', '--', path])).split('\0').filter(Boolean).map(e => +e.split('\t')[0].split(' ')[2])
    const st = await opState(repo)
    const labels = st.op === 'rebase' ? ['Base (rama destino)', 'Tu commit'] : ['Actual (HEAD)', 'Entrante']
    const has = n => stages.includes(n)
    let buf = null
    try { buf = existsSync(abs) ? readFileSync(abs) : null } catch {}
    const binary = buf ? buf.includes(0) : (await gitBuf(repo, ['show', `:${has(2) ? 2 : 3}:${path}`]).then(b => b.includes(0), () => false))
    return {
      path, op: st.op, binary, labels, heads: await sideHeads(repo),
      canOurs: has(2), canTheirs: has(3), canBase: has(1), // a side that deleted the file cannot be "kept"
      segments: buf && !binary ? parseMarkers(buf.toString('utf8')) : [],
    }
  })

  route('post', 'conflict/resolve', async (repo, { path, content, choose }) => {
    pathArg(path)
    if (typeof content === 'string') {
      writeFileSync(inside(repo, path), content)
      await git(repo, ['add', '--', path])
    } else if (choose === 'ours' || choose === 'theirs') {
      await git(repo, ['checkout', `--${choose}`, '--', path])
      await git(repo, ['add', '--', path])
    } else if (choose === 'base') { // the common ancestor's version
      const abs = inside(repo, path)
      mkdirSync(dirname(abs), { recursive: true })
      writeFileSync(abs, await gitBuf(repo, ['show', `:1:${path}`]))
      await git(repo, ['add', '--', path])
    } else if (choose === 'delete') {
      await git(repo, ['rm', '-q', '--', path])
    } else throw new Error('nothing to resolve with')
    return opState(repo)
  })

  // the merge message git prepared (without its # comment lines) and the files that conflicted and are resolved by now
  route('get', 'op/info', async repo => {
    let raw = ''
    try { raw = readFileSync(join(await gitDir(repo), 'MERGE_MSG'), 'utf8') } catch {}
    const lines = raw.split('\n'), conflicted = []
    let inList = false
    for (const l of lines) { if (/^#\s*Conflicts:/.test(l)) inList = true; else if (inList && /^#\t/.test(l)) conflicted.push(l.slice(2).trim()) }
    const pending = new Set((await git(repo, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean))
    return { message: lines.filter(l => !l.startsWith('#')).join('\n').trim(), resolved: conflicted.filter(p => !pending.has(p)) }
  })

  route('post', 'op/continue', async (repo, { message }) => {
    const st = await opState(repo)
    if (!st.op) throw new Error('No hay ninguna operación en curso')
    if (st.conflicts) throw new Error(`Aún quedan ${st.conflicts} archivo(s) con conflictos`)
    const r = await stopOnConflict(repo, () => st.op === 'merge' ? git(repo, ['commit', ...(typeof message === 'string' && message.trim() ? ['-m', message.trim()] : ['--no-edit'])]) : git(repo, [...CMD[st.op], '--continue']))
    return { ...r, state: await opState(repo) }
  })

  route('post', 'op/abort', async repo => {
    const st = await opState(repo)
    if (!st.op) throw new Error('No hay ninguna operación en curso')
    await git(repo, [...CMD[st.op], '--abort'])
    return {}
  })

  route('get', 'reflog', async repo => (await reflog(repo)).slice(0, 30))

  route('get', 'undo/state', async repo => {
    const st = await opState(repo)
    if (st.op) return { undo: null, redo: null }
    const j = await journal.peek(repo) // stage / unstage / discard first, while HEAD has not moved since
    const t = undoTarget(effective(await reflog(repo)))
    const r = await readRedo(repo)
    const redoOk = r && r.expectHead === await head(repo)
    return { undo: j.undo ? j.undo.label : t ? t.label : null, redo: j.redo ? j.redo.label : redoOk ? r.label : null }
  })

  route('post', 'undo', async repo => {
    if ((await opState(repo)).op) throw new Error('Termina o aborta la operación en curso primero')
    if ((await journal.peek(repo)).undo) { await journal.undo(repo); return {} }
    const t = undoTarget(effective(await reflog(repo)))
    if (!t) throw new Error('No hay nada que deshacer')
    const before = await head(repo)
    if (t.kind === 'checkout') await gitAs(repo, UNDO, /^[0-9a-f]{7,40}$/.test(t.from) ? ['switch', '--detach', t.from] : ['switch', t.from])
    else await gitAs(repo, UNDO, ['reset', '--keep', t.sha]) // --keep refuses instead of losing local edits
    const after = await head(repo)
    writeFileSync(await redoFile(repo), JSON.stringify(t.kind === 'checkout'
      ? { kind: 'checkout', ref: t.to, expectHead: after, label: t.label }
      : { kind: 'reset', sha: before, expectHead: after, label: t.label }))
    return {}
  })

  route('post', 'redo', async repo => {
    if ((await journal.peek(repo)).redo) { await journal.redo(repo, paths => discardHook.now(repo, paths)); return {} }
    const r = await readRedo(repo)
    if (!r || r.expectHead !== await head(repo)) { await clearRedo(repo); throw new Error('No hay nada que rehacer') }
    if (r.kind === 'checkout') await gitAs(repo, REDO, ['switch', safe(r.ref)])
    else await gitAs(repo, REDO, ['reset', '--keep', safe(r.sha)])
    await clearRedo(repo)
    return {}
  })
}
