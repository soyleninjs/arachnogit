// Undo/redo for things the reflog cannot see: staging, unstaging and discarding. Every such action leaves an entry in
// .git/arachnogit-journal.json. An entry only applies while HEAD is where it was when the action happened, so a commit made
// since is undone first (by the reflog undo) and the older entries wait their turn.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { git, gitIn, inside } from './git.js'
import { gitDir } from './opstate.js'

const ZERO = '0'.repeat(40)
const KEEP = 20 // entries kept
const file = async repo => join(await gitDir(repo), 'arachnogit-journal.json')
export const head = repo => git(repo, ['rev-parse', 'HEAD']).then(s => s.trim()).catch(() => null)
// The journal sits in .git, which can come from anywhere (an unzipped repo): only well-formed entries are accepted, and a trash
// stamp must be digits so it can never point outside .git/arachnogit-trash.
const strs = a => Array.isArray(a) && a.every(x => typeof x === 'string')
const entry = e => e && typeof e === 'object' && (e.head === null || typeof e.head === 'string') && typeof e.label === 'string' && strs(e.paths)
  && (e.kind === 'index' ? strs(e.before) && strs(e.after)
    : e.kind === 'discard' && /^\d{1,20}$/.test(String(e.stamp)) && strs(e.missing) && e.after && typeof e.after === 'object' && !Array.isArray(e.after))
export async function read(repo) {
  try {
    const j = JSON.parse(readFileSync(await file(repo), 'utf8'))
    return { undo: (Array.isArray(j.undo) ? j.undo : []).filter(entry), redo: (Array.isArray(j.redo) ? j.redo : []).filter(entry) }
  } catch { return { undo: [], redo: [] } }
}
const save = async (repo, j) => writeFileSync(await file(repo), JSON.stringify({ undo: j.undo.slice(-KEEP), redo: j.redo }))
async function push(repo, e) { // a new action invalidates every redo, the journal's and the reflog undo's
  const j = await read(repo); j.undo.push(e); j.redo = []; await save(repo, j)
  rmSync(join(await gitDir(repo), 'arachnogit-redo.json'), { force: true })
}

// ---- index snapshots (`ls-files -s` lines for the given paths)
const ls = async (repo, paths) => (await git(repo, ['--literal-pathspecs', 'ls-files', '-s', '-z', '--', ...paths])).split('\0').filter(Boolean)
const pathOf = l => l.slice(l.indexOf('\t') + 1)
async function setIndex(repo, lines, paths) { // put every listed path back as in the snapshot; paths absent from it leave the index
  const have = new Map(lines.map(l => [pathOf(l), l.split(' ').slice(0, 2).join(' ')]))
  await gitIn(repo, ['update-index', '-z', '--index-info'], paths.map(p => (have.has(p) ? `${have.get(p)}\t${p}` : `0 ${ZERO}\t${p}`) + '\0').join(''))
}

// run an index-only action (add / restore --staged / apply --cached) and remember how to reverse it
export async function indexAction(repo, label, paths, fn) {
  const h = await head(repo), before = await ls(repo, paths)
  const r = await fn()
  const after = await ls(repo, paths)
  if (before.join('\0') !== after.join('\0')) await push(repo, { kind: 'index', label, head: h, before, after, paths: [...new Set([...before, ...after].map(pathOf))] })
  return r
}

// ---- discards: the files are copied to .git/arachnogit-trash/<stamp>/ before they are lost
const trashRoot = async repo => join(await gitDir(repo), 'arachnogit-trash')
export async function backup(repo, list) {
  const root = await trashRoot(repo), stamp = String(Date.now()), missing = []
  for (const p of list) {
    const src = inside(repo, p)
    if (existsSync(src) && statSync(src).isFile()) { mkdirSync(dirname(join(root, stamp, p)), { recursive: true }); copyFileSync(src, join(root, stamp, p)) } else missing.push(p)
  }
  if (existsSync(root)) readdirSync(root, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort().slice(0, -5).forEach(d => rmSync(join(root, d), { recursive: true, force: true }))
  return { stamp, missing }
}
const walk = (d, rel = '') => readdirSync(join(d, rel), { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(d, join(rel, e.name)) : [join(rel, e.name)]))
export async function restoreLatest(repo) { // the palette's "recuperar el último descarte"
  const root = await trashRoot(repo), last = existsSync(root) ? readdirSync(root).sort().pop() : null
  if (!last) throw new Error('No hay ningún descarte que recuperar')
  const restored = walk(join(root, last))
  for (const p of restored) { const dst = inside(repo, p); mkdirSync(dirname(dst), { recursive: true }); copyFileSync(join(root, last, p), dst) }
  rmSync(join(root, last), { recursive: true, force: true })
  return restored
}
const hashes = async (repo, paths) => Object.fromEntries(await Promise.all(paths.map(async p => [p, existsSync(inside(repo, p)) ? (await git(repo, ['hash-object', '--', p])).trim() : null])))

// tracked files go back to the index, untracked ones are deleted; `restoreFn` is the actual git work
export async function discardAction(repo, label, paths, restoreFn, { redoable = true } = {}) {
  const h = await head(repo), { stamp, missing } = await backup(repo, paths)
  await restoreFn()
  await push(repo, { kind: 'discard', label, head: h, paths, stamp, missing, after: await hashes(repo, paths), redoable })
}

// ---- undo / redo of the newest journal entry that still applies to the current HEAD.
// Entries recorded at another HEAD are dropped for good: once a commit, checkout or reset moved HEAD, undoing an older staging
// or discard would act on a tree it no longer describes (and could resurface after the move is undone).
export async function peek(repo) {
  const j = await read(repo), h = await head(repo)
  const undo = j.undo.filter(e => e.head === h), redo = j.redo.filter(e => e.head === h)
  if (undo.length !== j.undo.length || redo.length !== j.redo.length) await save(repo, { undo, redo })
  return { undo: undo.at(-1) ?? null, redo: redo.at(-1) ?? null }
}

export async function undo(repo) {
  const j = await read(repo), e = j.undo.at(-1)
  if (!e) return false
  if (e.kind === 'index') await setIndex(repo, e.before, e.paths)
  else {
    const dir = join(await trashRoot(repo), e.stamp)
    const backed = existsSync(dir) // nothing is copied when every discarded file was a deletion
    if (!backed && e.missing.length < e.paths.length) throw new Error('Ese descarte ya se recuperó')
    const now = await hashes(repo, e.paths)
    if (e.paths.some(p => now[p] !== e.after[p])) throw new Error('Los archivos cambiaron después del descarte: deshacerlo sobrescribiría esos cambios')
    for (const p of backed ? walk(dir) : []) { const dst = inside(repo, p); mkdirSync(dirname(dst), { recursive: true }); copyFileSync(join(dir, p), dst) }
    for (const p of e.missing) rmSync(inside(repo, p), { force: true })
    rmSync(dir, { recursive: true, force: true })
  }
  j.undo.pop(); if (e.kind === 'index' || e.redoable) j.redo.push(e)
  await save(repo, j)
  return true
}

export async function redo(repo, discardNow) {
  const j = await read(repo), e = j.redo.at(-1)
  if (!e) return false
  if (e.kind === 'index') await setIndex(repo, e.after, e.paths)
  else { // discard again (edits made since are backed up first, like any discard)
    const { stamp, missing } = await backup(repo, e.paths)
    await discardNow(e.paths)
    Object.assign(e, { stamp, missing, after: await hashes(repo, e.paths) })
  }
  j.redo.pop(); j.undo.push(e)
  await save(repo, j)
  return true
}
