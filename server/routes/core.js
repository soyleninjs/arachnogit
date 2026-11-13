import { mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { F, LIT, expand, files, gh, git, gitEnv, inside, pathArg, run, safe, webUrl } from '../git.js'
import { stopOnConflict } from '../opstate.js'
import { readSettings } from '../settings.js'
import { discardAction, indexAction, restoreLatest } from '../journal.js'
import { discardHook } from './discardHook.js'

// avatar for a commit author: GitHub's own for noreply addresses, Gravatar otherwise (identicon when the author has no picture; the client falls back to initials offline)
export const avatar = email => {
  const e = (email || '').trim().toLowerCase()
  const gh = /^(?:\d+\+)?([A-Za-z0-9-]+)@users\.noreply\.github\.com$/.exec(e)
  return gh ? `https://github.com/${gh[1]}.png?size=48` : e ? `https://www.gravatar.com/avatar/${createHash('md5').update(e).digest('hex')}?s=64&d=identicon` : ''
}

// graph, status, staging, commit, branches, remotes, tags, stash, clone: the everyday git surface
export default function core(route) {
  // revs (newline separated refs) limits the graph to those branches (solo/hide); firstParent hides merged-in side branches
  route('get', 'log', async (repo, { skip = 0, n = 500, revs, firstParent }) => {
    const list = revs ? String(revs).split('\n').filter(Boolean).map(safe) : null
    const out = await git(repo, [
      'log', ...(list ? list : ['--exclude=refs/stash', '--all']), ...(firstParent ? ['--first-parent'] : []), '--topo-order',
      `--skip=${+skip}`, '-n', `${+n}`,
      `--format=%H${F}%P${F}%an${F}%at${F}%s${F}%D${F}%ae`,
    ]).catch(async e => {
      // a repo with no commits makes `log --all` fail; any other failure is real (locale-independent check)
      const refs = await git(repo, ['for-each-ref', '--count=1']).catch(() => 'x')
      return refs.trim() ? Promise.reject(e) : ''
    })
    const rows = out.split('\n').filter(Boolean).map(l => {
      const [sha, parents, author, time, subject, refs, email] = l.split(F)
      const all = parents ? parents.split(' ') : []
      return { sha, parents: all.slice(0, firstParent ? 1 : undefined), author, avatar: avatar(email), time: +time, subject, refs: refs ? refs.split(', ') : [], ...(all.length > 1 && { merge: true }) }
    })
    // merges whose message lists the files that conflicted (git writes "# Conflicts:" into MERGE_MSG): shown as a note in the graph
    const merges = rows.filter(r => r.merge)
    if (merges.length) {
      const out = await git(repo, ['show', '-s', `--format=%H${F}%b%x1e`, ...merges.map(m => m.sha)]).catch(() => '')
      const byRow = new Map(merges.map(m => [m.sha, m]))
      for (const rec of out.split('\x1e')) {
        const [sha, body = ''] = rec.replace(/^\n/, '').split(F), row = byRow.get(sha)
        const lines = body.split('\n'), at = lines.findIndex(l => /^#?\s*Conflicts:\s*$/.test(l))
        if (!row || at < 0) continue
        const files = []
        for (const l of lines.slice(at + 1)) { const m = /^#?\s+(\S.*)$/.exec(l); if (!m) break; files.push(m[1].trim()) }
        if (files.length) row.conflicts = files
      }
    }
    if (list || firstParent) return rows // filtered views stay plain
    // ghosts: commits only a remote has (not reachable from any local branch, tag or HEAD) are drawn hollow
    const ghosts = new Set((await git(repo, ['rev-list', '--remotes', '--not', '--branches', '--tags', 'HEAD']).catch(() => '')).split('\n').filter(Boolean))
    if (ghosts.size) rows.forEach(r => { if (ghosts.has(r.sha)) r.ghost = true })
    // stashes: a dashed node right above the commit they were made on (first page only, and only when that commit is loaded)
    if (+skip === 0) {
      const st = (await git(repo, ['stash', 'list', `--format=%H${F}%P${F}%at${F}%gs`]).catch(() => '')).split('\n').filter(Boolean)
      st.forEach((l, index) => {
        const [sha, parents, time, subject] = l.split(F), base = parents.split(' ')[0]
        const at = rows.findIndex(r => r.sha === base)
        if (at >= 0) rows.splice(at, 0, { sha, parents: [base], author: '', avatar: '', time: +time, subject, refs: [], stash: true, stashIndex: index })
      })
    }
    return rows
  })

  route('get', 'refs', async repo => {
    const out = await git(repo, ['for-each-ref', `--format=%(refname)${F}%(objectname)${F}%(HEAD)${F}%(committerdate:unix)${F}%(upstream:track,nobracket)`, 'refs/heads', 'refs/remotes', 'refs/tags'])
    return out.split('\n').filter(Boolean).map(l => {
      const [name, sha, head, time, track = ''] = l.split(F)
      const [, kind, ...rest] = name.split('/')
      return { kind: { heads: 'local', remotes: 'remote', tags: 'tag' }[kind], name: rest.join('/'), sha, current: head === '*', time: +time || 0, ahead: +(/ahead (\d+)/.exec(track)?.[1] ?? 0), behind: +(/behind (\d+)/.exec(track)?.[1] ?? 0) }
    }).filter(r => r.name !== 'HEAD' && !r.name.endsWith('/HEAD'))
  })

  route('get', 'status', async repo => {
    const parts = (await git(repo, ['status', '--porcelain=v1', '-b', '-z', '--untracked-files=all'])).split('\0').filter(Boolean)
    const branch = parts.shift().slice(3)
    const changes = []
    for (let i = 0; i < parts.length; i++) {
      const x = parts[i][0], y = parts[i][1], path = parts[i].slice(3)
      if (x === 'R' || x === 'C') i++ // skip the origin path entry
      changes.push({ path, x, y })
    }
    return { branch, changes }
  })

  // GitHub issues through the user's own `gh` login (no tokens handled here)
  route('get', 'issues', async repo => {
    const list = extra => gh(repo, ['issue', 'list', '--state', 'open', '--limit', '50', '--json', 'number,title,url', ...extra]).then(JSON.parse)
    const [all, mine, origin] = await Promise.all([list([]), list(['--assignee', '@me']), git(repo, ['config', '--get', 'remote.origin.url']).catch(() => '')])
    return { all, mine, url: webUrl(origin.trim()) }
  })

  // file diff: working tree, index (staged), a commit (against its first parent) or an untracked file
  route('get', 'diff', async (repo, { file, staged, sha, untracked, ws }) => {
    if (untracked === 'true') {
      // --no-index exits 1 when files differ, which is the normal case here
      const out = await run('git', ['diff', '--no-index', '--', '/dev/null', inside(repo, pathArg(file))], { cwd: repo, env: gitEnv() }).then(r => r.stdout, e => e.stdout ?? Promise.reject(e))
      return { diff: out }
    }
    const args = sha
      ? [LIT, 'show', '--format=', '-m', '--first-parent', ...(ws === 'true' ? ['-w'] : []), safe(sha), '--', pathArg(file)]
      : [LIT, 'diff', ...(ws === 'true' ? ['-w'] : []), ...(staged === 'true' ? ['--cached'] : []), '--', pathArg(file)]
    return { diff: await git(repo, args) }
  })

  route('get', 'commitinfo', async (repo, { sha }) => {
    const head = await git(repo, ['show', '-s', `--format=%H${F}%P${F}%an${F}%ae${F}%at${F}%B`, safe(sha)])
    const [full, parents, author, email, time, ...body] = head.split(F)
    const raw = await git(repo, ['diff-tree', '--no-commit-id', '--name-status', '-r', '-M', '-z', '-m', '--first-parent', '--root', full])
    const t = raw.split('\0').filter(Boolean), changes = []
    for (let i = 0; i < t.length; i++) {
      const status = t[i][0]
      if (status === 'R' || status === 'C') { changes.push({ status, old: t[i + 1], path: t[i + 2] }); i += 2 } else { changes.push({ status, path: t[i + 1] }); i += 1 }
    }
    const [subject, ...rest] = body.join(F).trim().split('\n')
    // a commit can be reworded while it is on HEAD's branch and no remote branch has it yet
    const onHead = await git(repo, ['merge-base', '--is-ancestor', full, 'HEAD']).then(() => true, () => false)
    const unpushed = onHead && !(await git(repo, ['branch', '-r', '--contains', full]).catch(() => '')).trim()
    const after = unpushed ? +(await git(repo, ['rev-list', '--count', `${full}..HEAD`])).trim() : 0
    return { sha: full, unpushed, after, parents: parents ? parents.split(' ') : [], author, email, avatar: avatar(email), time: +time, subject, description: rest.join('\n').trim(), files: changes }
  })

  const nameOf = l => (l.length === 1 ? l[0] : `${l.length} archivos`)
  route('post', 'stage', async (repo, { files: f }) => {
    const list = files(f)
    await indexAction(repo, `Preparar ${nameOf(list)}`, list, () => git(repo, [LIT, 'add', '--', ...list]))
    return {}
  })
  route('post', 'unstage', async (repo, { files: f }) => {
    const list = files(f)
    // `restore --staged` needs HEAD; before the first commit the index entry is just removed
    const hasHead = await git(repo, ['rev-parse', '--verify', '-q', 'HEAD']).then(() => true, () => false)
    await indexAction(repo, `Quitar ${nameOf(list)} de preparados`, list, () => git(repo, hasHead ? [LIT, 'restore', '--staged', '--', ...list] : [LIT, 'rm', '--cached', '-r', '-q', '--', ...list]))
    return {}
  })

  // throw away working-tree changes: tracked files go back to the index, untracked files are deleted.
  // The files are backed up first (journal.js), which is what lets Undo bring them back.
  const discardNow = async (repo, list) => {
    const st = (await git(repo, [LIT, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--', ...list])).split('\0').filter(Boolean)
    const untracked = st.filter(l => l.startsWith('??')).map(l => l.slice(3))
    const tracked = list.filter(p => !untracked.includes(p))
    if (tracked.length) await git(repo, [LIT, 'restore', '--', ...tracked])
    if (untracked.length) await git(repo, [LIT, 'clean', '-f', '-q', '--', ...untracked])
  }
  discardHook.now = discardNow
  route('post', 'discard', async (repo, { files: f }) => {
    const list = files(f)
    await discardAction(repo, `Descartar cambios de ${nameOf(list)}`, list, () => discardNow(repo, list))
    return {}
  })

  route('post', 'discard/undo', async repo => ({ restored: await restoreLatest(repo) }))

  route('post', 'commit', async (repo, { message, description, amend }) => {
    const desc = description?.trim() ? ['-m', description] : []
    // the message is the value of -m, so a leading dash ("- fix typo") is just text
    const msg = m => { if (typeof m !== 'string' || !m.trim()) throw new Error('invalid message'); return m }
    if (amend) await git(repo, ['commit', '--amend', ...(message?.trim() ? ['-m', msg(message), ...desc] : ['--no-edit'])])
    else await git(repo, ['commit', '-m', msg(message), ...desc])
    return {}
  })

  // a remote branch whose local twin exists is switched to and pulled; only a missing one is created (tracking)
  route('post', 'checkout', async (repo, { ref, track, detach }) => {
    if (detach) { await git(repo, ['switch', '--detach', safe(ref)]); return {} } // a commit or tag, not a branch
    const [remote, ...rest] = safe(ref).split('/'), name = rest.join('/')
    if (track && name && await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).then(() => true, () => false)) {
      await git(repo, ['switch', name])
      return stopOnConflict(repo, async () => { await git(repo, ['pull', remote, name]); return {} })
    }
    await git(repo, ['switch', ...(track ? ['--track'] : []), safe(ref)])
    return {}
  })
  route('post', 'branch', async (repo, { name, from }) => (await git(repo, ['switch', '-c', safe(name), ...(from ? [safe(from)] : [])]), {}))
  // a plain merge always records a merge commit (--no-ff); ff:true is the explicit fast-forward
  route('post', 'merge', (repo, { ref, ff }) => stopOnConflict(repo, () => git(repo, ['merge', ...(ff ? ['--ff-only'] : ['--no-ff', '--no-edit']), safe(ref)])))
  route('post', 'rebase', (repo, { ref }) => stopOnConflict(repo, () => git(repo, ['rebase', safe(ref)])))
  route('post', 'cherrypick', (repo, { sha }) => stopOnConflict(repo, () => git(repo, ['cherry-pick', safe(sha)])))
  route('post', 'revert', (repo, { sha }) => stopOnConflict(repo, () => git(repo, ['revert', '--no-edit', safe(sha)])))
  route('post', 'reset', async (repo, { sha, mode }) => {
    if (!['soft', 'mixed', 'hard'].includes(mode)) throw new Error('invalid mode')
    await git(repo, ['reset', `--${mode}`, safe(sha)])
    return {}
  })
  route('post', 'rename', async (repo, { from, to }) => (await git(repo, ['branch', '-m', safe(from), safe(to)]), {}))
  route('post', 'delbranch', async (repo, { name, force }) => (await git(repo, ['branch', force ? '-D' : '-d', safe(name)]), {}))
  route('post', 'delremote', async (repo, { remote, name }) => (await git(repo, ['push', safe(remote), '--delete', safe(name)]), {}))
  route('post', 'tag', async (repo, { name, sha, message }) => (await git(repo, ['tag', ...(message ? ['-a', '-m', message] : []), safe(name), safe(sha)]), {}))
  route('post', 'deltag', async (repo, { name }) => (await git(repo, ['tag', '-d', safe(name)]), {}))
  // returns what the remote moved: [{ref, count (new commits), isNew}] so the app can notify about it. Auto-prune is a preference (on by default).
  route('post', 'fetch', async repo => {
    const snap = async () => new Map((await git(repo, ['for-each-ref', '--format=%(refname) %(objectname)', 'refs/remotes']).catch(() => '')).split('\n').filter(Boolean)
      .map(l => l.split(' ')).filter(([ref]) => !ref.endsWith('/HEAD')).map(([ref, sha]) => [ref.replace('refs/remotes/', ''), sha]))
    const before = await snap()
    await git(repo, ['fetch', '--all', ...(readSettings().ui?.autoPrune === false ? [] : ['--prune'])])
    const updates = []
    for (const [ref, sha] of await snap()) {
      const old = before.get(ref)
      if (old === sha) continue
      updates.push({ ref, isNew: !old, count: old ? +(await git(repo, ['rev-list', '--count', `${old}..${sha}`]).catch(() => '0')).trim() : 0 })
    }
    return { updates }
  })
  route('post', 'pull', (repo, { ff, rebase }) => stopOnConflict(repo, () => git(repo, ['pull', ...(ff ? ['--ff-only'] : rebase ? ['--rebase'] : [])])))
  route('post', 'push', async (repo, { upstream }) => {
    // first push of a new branch has no upstream yet
    if (upstream) await git(repo, ['push', '-u', 'origin', 'HEAD'])
    else {
      // an upstream is configured (even if its tracking ref was never fetched): plain push, a rejection is reported as is.
      // Only a branch with no upstream yet gets `-u origin HEAD`.
      const branch = (await git(repo, ['symbolic-ref', '--short', '-q', 'HEAD']).catch(() => '')).trim()
      const hasUpstream = branch && await git(repo, ['config', '--get', `branch.${branch}.remote`]).then(() => true, () => false)
      await git(repo, hasUpstream ? ['push'] : ['push', '-u', 'origin', 'HEAD'])
    }
    return {}
  })
  route('post', 'stash', async repo => (await git(repo, ['stash', 'push', '--include-untracked']), {}))
  route('post', 'stashpop', repo => stopOnConflict(repo, () => git(repo, ['stash', 'pop'])))

  route('post', 'clone', async (_, { url, dir }) => {
    const target = expand(dir)
    await run('git', ['clone', '--', safe(url), target], { env: gitEnv() })
    return { path: target }
  }, { needsRepo: false })

  route('post', 'init', async (_, { path, branch }) => {
    const target = expand(path)
    if (!target || typeof target !== 'string') throw new Error('invalid path')
    mkdirSync(target, { recursive: true })
    await git(target, ['init', '-b', /^[\w./-]+$/.test(branch || '') && !branch.startsWith('-') ? branch : 'main'])
    return { path: target }
  }, { needsRepo: false })
}
