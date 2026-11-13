import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { git } from './git.js'

export const gitDir = repo => git(repo, ['rev-parse', '--absolute-git-dir']).then(s => s.trim())

const num = f => { try { return +readFileSync(f, 'utf8').trim() } catch { return 0 } }

// Which merge/rebase/cherry-pick/revert is stopped, derived from .git only (survives restarts)
export async function opState(repo) {
  const d = await gitDir(repo)
  let op = null, step = 0, total = 0
  if (existsSync(join(d, 'rebase-merge')) || existsSync(join(d, 'rebase-apply'))) {
    op = 'rebase'
    const m = existsSync(join(d, 'rebase-merge')) ? join(d, 'rebase-merge') : join(d, 'rebase-apply')
    step = num(join(m, 'msgnum')) || num(join(m, 'next')); total = num(join(m, 'end')) || num(join(m, 'last'))
  } else if (existsSync(join(d, 'MERGE_HEAD'))) op = 'merge'
  else if (existsSync(join(d, 'CHERRY_PICK_HEAD'))) op = 'cherry-pick'
  else if (existsSync(join(d, 'REVERT_HEAD'))) op = 'revert'
  const unmerged = (await git(repo, ['diff', '--name-only', '--diff-filter=U', '-z'])).split('\0').filter(Boolean)
  return { op, step, total, conflicts: unmerged.length }
}

// A command that stops on conflicts exits non-zero but that is progress, not failure:
// report it as `stopped` so the UI opens the conflict editor instead of showing an error.
export async function stopOnConflict(repo, fn) {
  try { await fn(); return {} } catch (e) {
    const s = await opState(repo).catch(() => ({ op: null, conflicts: 0 }))
    if (s.op && s.conflicts > 0) return { stopped: true, op: s.op, conflicts: s.conflicts }
    throw e
  }
}
