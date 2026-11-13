import { useCallback, useEffect, useRef, useState, useMemo } from 'react'
import { api } from './api.js'
import { applyTheme, DEFAULT_SEED, SEEDS } from './theme.js'
import Graph from './Graph.jsx'
import ContextMenu from './ContextMenu.jsx'
import Sidebar from './Sidebar.jsx'
import Panel from './Panel.jsx'
import IssueView from './IssueView.jsx'
import DiffView from './Diff.jsx'
import Icon from './Icons.jsx'
import Projects from './Projects.jsx'
import { getLang, setLang, t } from './i18n.js'
import Conflicts, { OP, opLabel } from './Conflicts.jsx'
import CommandPalette from './CommandPalette.jsx'
import RebaseEditor from './RebaseEditor.jsx'
import GhSetup from './GhSetup.jsx'
import GhProfile from './GhProfile.jsx'
import { Avatar } from './avatars.jsx'
import Preferences, { profileConfig } from './Preferences.jsx'
import { notify } from './notify.js'
import { ACTIONS, TAB_COMBO, eventCombo, format, resolve, reverse, sanitize } from './shortcuts.js'
import Console from './Console.jsx'
import { useUI } from './ui.jsx'

const legacy = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } } // pre-settings.json storage, migrated once
const name = p => p.split('/').filter(Boolean).pop()
const OP_DONE = { push: 'push completado', pull: 'pull completado', merge: 'merge completado', rebase: 'rebase completado', 'rebase/interactive': 'rebase interactivo completado', cherrypick: 'cherry-pick completado', gitflow: 'gitflow completado', 'patch/apply': 'parche aplicado' }

// in-app toast after each git action: [kind, text] (fetch looks at what actually came in)
const DONE = {
  fetch: (b, r) => { const n = (r.updates || []).reduce((a, u) => a + u.count, 0), fresh = (r.updates || []).filter(u => u.isNew).length; return n || fresh ? ['success', 'Fetch: ' + t(n === 1 ? '{n} commit nuevo' : '{n} commits nuevos', { n }) + (fresh ? ', ' + t(fresh === 1 ? '{n} rama nueva' : '{n} ramas nuevas', { n: fresh }) : '')] : ['info', t('Fetch: todo está al día')] },
  pull: () => ['success', t('Pull completado')], push: () => ['success', t('Push completado')],
  commit: b => ['success', b.amend ? 'Commit corregido' : 'Commit creado'],
  stage: () => ['success', t('Archivos preparados')], unstage: () => ['info', t('Archivos quitados de preparados')],
  discard: () => ['warning', t('Cambios descartados (puedes recuperarlos con Undo)')], 'discard/undo': () => ['success', t('Descarte recuperado')],
  checkout: b => ['success', t('Ahora en {ref}', { ref: b.ref })], branch: b => ['success', t('Rama {name} creada', { name: b.name })],
  delbranch: b => ['warning', t('Rama {name} eliminada', { name: b.name })], delremote: b => ['warning', t('Rama remota {name} eliminada', { name: b.name })], rename: b => ['success', t('Rama renombrada a {to}', { to: b.to })],
  merge: b => ['success', t('Merge de {ref} completado', { ref: b.ref })], rebase: b => ['success', t('Rebase sobre {ref} completado', { ref: b.ref })], 'rebase/interactive': () => ['success', t('Rebase interactivo completado')],
  reword: () => ['success', t('Mensaje del commit actualizado')], cherrypick: () => ['success', t('Cherry-pick aplicado')], revert: () => ['success', t('Commit revertido')], reset: b => ['warning', t('Reset ({mode}) completado', { mode: b.mode })],
  tag: b => ['success', t('Tag {name} creado', { name: b.name })], deltag: () => ['warning', t('Tag eliminado')], 'tag/push': b => ['success', t('Tag {name} subido', { name: b.name })], 'tag/delete-remote': () => ['warning', t('Tag eliminado del remoto')],
  stash: () => ['success', t('Cambios guardados en el stash')], stashpop: () => ['success', t('Stash recuperado')], 'stash/apply': () => ['success', t('Stash aplicado')], 'stash/pop': () => ['success', t('Stash recuperado')], 'stash/drop': () => ['warning', t('Stash eliminado')],
  undo: () => ['info', t('Acción deshecha')], redo: () => ['info', t('Acción rehecha')],
  'worktree/add': () => ['success', t('Worktree creado')], 'worktree/remove': () => ['warning', t('Worktree eliminado')], 'submodule/update': () => ['success', t('Submódulos actualizados')],
  'patch/apply': () => ['success', t('Parche aplicado')], gitflow: () => ['success', t('Gitflow completado')],
}

export default function App() {
  const { toast, ask, confirm, choose } = useUI()
  const [ready, setReady] = useState(false) // settings.json loaded
  const [repos, setRepos] = useState([])
  const [active, setActive] = useState(null)
  const [view, setView] = useState('projects') // 'projects' (repo manager) | 'repo'
  const [workspaces, setWorkspaces] = useState([]) // folders whose child repos the manager lists, one accordion each
  const [recent, setRecent] = useState([])
  const [op, setOp] = useState({ op: null, step: 0, total: 0, conflicts: 0 }) // merge/rebase/cherry-pick in progress
  const [undo, setUndo] = useState({ undo: null, redo: null })
  const [stashes, setStashes] = useState(0) // stash entries, to enable Pop
  const [web, setWeb] = useState(null) // GitHub page of the active repo (null when it is not hosted there)
  const [palette, setPalette] = useState(false)
  const [prefs, setPrefs] = useState({ lang: getLang(), pull: 'merge', autoFetch: true, fetchMin: 0, defaultBranch: 'main', shell: false, editorCmd: '', diffTool: '', autoPrune: true, theme: 'dark', seed: DEFAULT_SEED, graphCols: { refs: true, author: false, date: false, sha: false }, profiles: [], defaultProfile: '', repoProfiles: {}, notify: { fetch: true, ops: true, conflicts: true }, shortcuts: {}, graphInitial: 500, graphLazy: true, graphAll: false, avatars: true, tray: false, login: false }) // persisted in settings.ui
  const [identity, setIdentity] = useState(null) // author the next commit is made as (from the repo's config)
  const [identityKey, setIdentityKey] = useState(0)
  const [showPrefs, setShowPrefs] = useState(false)
  const [prefsTab, setPrefsTab] = useState('general')
  const [ghCode, setGhCode] = useState(null) // GH_MISSING | GH_NOAUTH: the gh install/login dialog
  const ghShown = useRef(new Set())
  const [showGh, setShowGh] = useState(false)
  const activeProfile = prefs.profiles.find(p => p.id === prefs.repoProfiles[active])
  const pickProfile = id => guard(async () => {
    const p = prefs.profiles.find(x => x.id === id)
    if (!p || !active) return
    await api('POST', 'repo/config', { repo: active, ...profileConfig(p) })
    setPref({ repoProfiles: { ...prefs.repoProfiles, [active]: id } }); setIdentityKey(k => k + 1)
    toast(t('Perfil "{name}" aplicado a este repositorio', { name: p.name }), 'success')
  })
  useEffect(() => {
    const on = ({ detail: { code, force } }) => { if (force || !ghShown.current.has(code)) { ghShown.current.add(code); setGhCode(code) } }
    window.addEventListener('gh-setup', on)
    return () => window.removeEventListener('gh-setup', on)
  }, [])
  const [showConsole, setShowConsole] = useState(false)
  const [firstParent, setFirstParent] = useState(false) // graph follows only the first parent of merges
  const [hidden, setHidden] = useState(() => new Set()) // refs (full names) left out of the graph
  const [solo, setSolo] = useState(null) // full ref name: graph shows only that branch
  const [rewordFor, setRewordFor] = useState(null) // sha whose message the side panel opens for editing

  // widths of the side columns, dragged from the handles between columns; remembered per machine
  const [cols, setCols] = useState(() => { try { return { l: 240, r: 380, ...JSON.parse(localStorage.getItem('gs-cols')) } } catch { return { l: 240, r: 380 } } })
  const dragCol = (e, side) => {
    e.preventDefault()
    const x0 = e.clientX, w0 = cols[side], [lo, hi] = side === 'l' ? [180, 520] : [280, 700]
    let w = w0
    const move = ev => { w = Math.min(hi, Math.max(lo, w0 + (side === 'l' ? ev.clientX - x0 : x0 - ev.clientX))); setCols(c => ({ ...c, [side]: w })) }
    const up = () => {
      removeEventListener('pointermove', move); removeEventListener('pointerup', up); document.body.classList.remove('resizing')
      try { localStorage.setItem('gs-cols', JSON.stringify({ ...cols, [side]: w })) } catch {}
    }
    document.body.classList.add('resizing')
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  }
  const [rebase, setRebase] = useState(null) // base ref of the interactive rebase being edited
  const [showConflicts, setShowConflicts] = useState(false)
  const [cfAnnounce, setCfAnnounce] = useState(null) // modify/delete conflict: message + actions shown as a bar above the graph
  const [conflictFile, setConflictFile] = useState(null) // path open in the conflict editor (null = the first pending one)
  const [commits, setCommits] = useState([])
  const [refs, setRefs] = useState([])
  const [status, setStatus] = useState({ branch: '', changes: [] })
  const [selected, setSelected] = useState('wip')
  const [issueNo, setIssueNo] = useState(null) // GitHub issue open over the graph
  const [diffView, setDiffView] = useState(null) // {title, text} shown over the graph
  const [busy, setBusy] = useState(false)
  const [doing, setDoing] = useState(null) // git action running now: its toolbar button shows a spinner
  const [menu, setMenu] = useState(null)
  const [live, setLive] = useState(false) // watch stream connected
  const [syncing, setSyncing] = useState(false) // background fetch running
  const [reveal, setReveal] = useState(null) // {sha, n}: ask the graph to scroll a commit into view
  const fetching = useRef(new Set()) // repos with a background fetch in flight
  const full = useRef(false) // all history already loaded
  const loaded = useRef(0) // commits currently loaded, so a refresh doesn't drop scrolled pages

  // repos and the active tab live in settings.json (read by the main process)
  useEffect(() => {
    api('GET', 'settings').then(s => {
      const old = legacy('repos', [])
      const list = s.repos.length ? s.repos : old
      setWorkspaces(s.workspaces); setRecent(s.recent)
      setLang(s.ui?.lang); setPrefs({ lang: getLang(), pull: ['merge', 'ff', 'rebase'].includes(s.ui?.pull) ? s.ui.pull : 'merge', autoFetch: s.ui?.autoFetch !== false, fetchMin: Number.isInteger(s.ui?.fetchMin) ? s.ui.fetchMin : 0, defaultBranch: s.ui?.defaultBranch || 'main', shell: s.ui?.shell === true, editorCmd: typeof s.ui?.editorCmd === 'string' ? s.ui.editorCmd : '', diffTool: typeof s.ui?.diffTool === 'string' ? s.ui.diffTool : '', autoPrune: s.ui?.autoPrune !== false, theme: ['dark', 'light', 'system'].includes(s.ui?.theme) ? s.ui.theme : 'dark', seed: SEEDS.some(x => x.id === s.ui?.seed) ? s.ui.seed : DEFAULT_SEED, graphCols: { refs: s.ui?.graphCols?.refs !== false, author: s.ui?.graphCols?.author === true, date: s.ui?.graphCols?.date === true, sha: s.ui?.graphCols?.sha === true },
        profiles: (Array.isArray(s.ui?.profiles) ? s.ui.profiles : []).filter(p => p && typeof p.id === 'string' && typeof p.name === 'string').map(p => ({ id: p.id, name: p.name, authorName: String(p.authorName || ''), authorEmail: String(p.authorEmail || ''), avatar: String(p.avatar || ''), gravatarUrl: /^https:\/\/(www\.gravatar\.com|github\.com)\//.test(p.gravatarUrl) ? p.gravatarUrl : '' })),
        defaultProfile: typeof s.ui?.defaultProfile === 'string' ? s.ui.defaultProfile : '',
        repoProfiles: s.ui?.repoProfiles && typeof s.ui.repoProfiles === 'object' && !Array.isArray(s.ui.repoProfiles) ? s.ui.repoProfiles : {},
        notify: { fetch: s.ui?.notify?.fetch !== false, ops: s.ui?.notify?.ops !== false, conflicts: s.ui?.notify?.conflicts !== false }, shortcuts: sanitize(s.ui?.shortcuts), graphInitial: Number.isInteger(s.ui?.graphInitial) && s.ui.graphInitial >= 100 && s.ui.graphInitial <= 50000 ? s.ui.graphInitial : 500, graphLazy: s.ui?.graphLazy !== false, graphAll: s.ui?.graphAll === true, avatars: s.ui?.avatars !== false, tray: s.ui?.tray === true, login: s.ui?.login === true })
      setRepos(list); setView(list.length ? 'repo' : 'projects'); setActive(s.repos.length ? s.active ?? list[0] : legacy('active', null) ?? list[0])
      setReady(true)
    }).catch(e => { toast(e.message, 'error'); setReady(true) })
  }, [])
  useEffect(() => { if (ready) api('PUT', 'settings', { repos, active: active ?? null, workspaces, recent }).catch(() => {}) }, [repos, active, workspaces, recent, ready])

  const guard = async fn => {
    setBusy(true)
    try { return await fn() } catch (e) { toast(e.message, 'error') } finally { setBusy(false) }
  }

  const full_ = r => (r.kind === 'local' ? 'refs/heads/' : r.kind === 'remote' ? 'refs/remotes/' : 'refs/tags/') + r.name
  const revs = solo ? [solo] : null
  const revsKey = revs ? revs.join('\n') : ''
  const logQ = { ...(firstParent ? { firstParent: 1 } : {}), ...(revsKey ? { revs: revsKey } : {}) }
  const logKey = JSON.stringify(logQ)
  useEffect(() => { setHidden(new Set()); setSolo(null); setRefs([]); setStatus({ branch: '', changes: [] }) }, [active]) // never show (or act on) the previous repo's branches while the new one loads

  const initial = prefs.graphAll ? 1e9 : prefs.graphInitial // commits per page; "show all" is one page with everything
  const [hasMore, setHasMore] = useState(false) // older history exists beyond what is loaded
  const reloadRef = useRef(() => {})
  const reloadSeq = useRef(0) // only the newest reload may write state: a slower, older one (other settings, other repo) is dropped
  const reload = useCallback(async () => {
    if (!active) return
    const mine = ++reloadSeq.current
    try {
      const [c, r, s, o, u, st] = await Promise.all([
        api('GET', 'log', { repo: active, n: Math.max(initial, loaded.current), ...JSON.parse(logKey) }), api('GET', 'refs', { repo: active }), api('GET', 'status', { repo: active }),
        api('GET', 'op/state', { repo: active }), api('GET', 'undo/state', { repo: active }), api('GET', 'stashes', { repo: active }).catch(() => [])])
      if (mine !== reloadSeq.current) return
      full.current = c.filter(x => !x.stash).length < Math.max(initial, loaded.current); setHasMore(!full.current) // stash rows are not history
      loaded.current = c.filter(x => !x.stash).length // stash rows are not history: counting them would grow the page size on every reload
      setCommits(c); setRefs(r); setStatus(s); setOp(o); setUndo(u); setStashes(st.length)
      if (!o.op) { setShowConflicts(false); setConflictFile(null) }
    } catch (e) { toast(e.message, 'error') }
  }, [active, toast, logKey, initial])

  useEffect(() => { reloadRef.current = reload }, [reload])
  useEffect(() => { loaded.current = 0; setCommits([]); setSelected('wip'); setDiffView(null); setIssueNo(null); setShowConflicts(false); reload() }, [reload])
  useEffect(() => { // live updates: the server pushes an event whenever the repo changes on disk
    if (!active) return
    setLive(true)
    const stop = window.arachnogit.watch(active, reload)
    return () => { stop(); setLive(false) }
  }, [active, reload])

  // a command that stops on conflicts is progress, not failure: open the conflict editor
  const act = (path, body = {}) => guard(async () => {
    setDoing(path)
    try {
      const r = await api('POST', path, { repo: active, ...body })
      if (r.stopped) {
        toast(t('Conflictos: {n} archivo(s). Resuélvelos y continúa.', { n: r.conflicts }), 'warning'); setShowConflicts(true)
        if (prefs.notify.conflicts) notify(`${name(active)}: ${t('conflictos')}`, t('{n} archivo(s) necesitan tu ayuda para continuar.', { n: r.conflicts }), active)
      } else {
        if (path === 'fetch') notifyFetch(active, r.updates)
        const d = DONE[path]?.(body, r); if (d) toast(d[1], d[0])
        if (OP_DONE[path] && prefs.notify.ops && path !== 'fetch') notify(`${name(active)}: ${t(OP_DONE[path])}`, t('La operación terminó.'), active)
      }
      return true
    } finally { setDoing(null); await reload() } // also after a failure: the operation may have left the repo half-way
  })

  useEffect(() => { // Material 3 theme: mode (dark | light | system, live with the OS) + seed colour
    applyTheme(prefs.theme, prefs.seed)
    if (prefs.theme !== 'system') return
    const mq = matchMedia('(prefers-color-scheme: light)'), f = () => applyTheme(prefs.theme, prefs.seed)
    mq.addEventListener('change', f)
    return () => mq.removeEventListener('change', f)
  }, [prefs.theme, prefs.seed])
  useEffect(() => { // who the next commit is attributed to
    if (!active) { setIdentity(null); return }
    let live = true
    api('GET', 'repo/config', { repo: active }).then(c => live && setIdentity({ name: c.name, email: c.email }), () => live && setIdentity(null))
    return () => { live = false }
  }, [active, identityKey])
  useEffect(() => { // the header shows a GitHub link when origin lives there
    setWeb(null)
    if (!active) return
    let live = true
    api('GET', 'repos/scan', { paths: active }).then(r => live && setWeb(/^https:\/\/github\.com\//.test(r[0]?.web) ? r[0].web : null), () => {})
    return () => { live = false }
  }, [active])
  // a new repo (clone / init) gets the default profile, when there is one
  const applyDefaultProfile = async path => {
    const p = prefs.profiles.find(x => x.id === prefs.defaultProfile)
    if (!p) return
    try { await api('POST', 'repo/config', { repo: path, ...profileConfig(p) }); setPref({ repoProfiles: { ...prefs.repoProfiles, [path]: p.id } }); setIdentityKey(k => k + 1) } catch { /* the repo is usable without it */ }
  }
  // the default profile covers every repo that has none yet, unless the repo already has its own author set
  useEffect(() => {
    if (!active || prefs.repoProfiles[active] || !prefs.profiles.some(x => x.id === prefs.defaultProfile)) return
    let live = true
    api('GET', 'repo/config', { repo: active }).then(c => { if (live && !c.local.email) applyDefaultProfile(active) }, () => {})
    return () => { live = false }
  }, [active, prefs.defaultProfile, prefs.profiles.length])
  // finishing or cancelling the merge / rebase / cherry-pick from the right panel
  const opContinue = async message => {
    try {
      const r = await api('POST', 'op/continue', { repo: active, ...(message ? { message } : {}) })
      toast(t(r.stopped ? 'Siguiente paso con conflictos' : 'Operación completada'), r.stopped ? 'info' : 'success')
      if (!r.stopped) { setShowConflicts(false); setConflictFile(null) }
      await reload()
    } catch (e) { toast(e.message, 'error') }
  }
  const opAbort = async () => {
    if (!(await confirm(t('Abortar operación'), t('Se cancelará {op} y el repositorio volverá al estado anterior.', { op: OP[op.op] || op.op }), { ok: t('Abortar'), danger: true }))) return
    try { await api('POST', 'op/abort', { repo: active }); toast(t('Operación abortada')); setShowConflicts(false); setConflictFile(null); await reload() } catch (e) { toast(e.message, 'error') }
  }
  const setPref = patch => { if (patch.lang) setLang(patch.lang); const n = { ...prefs, ...patch }; setPrefs(n); api('PUT', 'settings', { ui: n }).catch(e => toast(e.message, 'error')) }
  const pull = () => act('pull', prefs.pull === 'ff' ? { ff: true } : prefs.pull === 'rebase' ? { rebase: true } : {})

  const more = (manual = false) => { // scrolling to the end loads the next page (when lazy loading is on); the "load more" button always does
    if (full.current || busy || (!manual && !prefs.graphLazy)) return
    full.current = true // avoid duplicate requests until this one lands
    api('GET', 'log', { repo: active, skip: commits.filter(c => !c.stash).length, n: initial, ...logQ }).then(c => {
      full.current = c.length < initial; setHasMore(!full.current)
      loaded.current += c.length
      setCommits(prev => [...prev, ...c])
    }).catch(e => { full.current = false; toast(e.message, 'error') })
  }

  const select = sha => { setSelected(sha); setDiffView(null) }
  const selectAndReveal = sha => { select(sha); setReveal({ sha, n: Date.now() }) }

  // "3 commits nuevos en origin/main" while the window is in the background (Preferencias > Notificaciones)
  const notifyFetch = (repo, updates = []) => {
    if (!prefs.notify.fetch || !updates.length) return
    const total = updates.reduce((n, u) => n + u.count, 0), fresh = updates.filter(u => u.isNew)
    const parts = [total ? t(total === 1 ? '{n} commit nuevo en {refs}' : '{n} commits nuevos en {refs}', { n: total, refs: updates.filter(u => u.count).map(u => u.ref).slice(0, 2).join(', ') }) : '', fresh.length ? t(fresh.length > 1 ? 'ramas nuevas: {refs}' : 'rama nueva: {refs}', { refs: fresh.map(u => u.ref).slice(0, 2).join(', ') }) : ''].filter(Boolean)
    if (parts.length) notify(`${name(repo)}: ${t('novedades del remoto')}`, parts.join(' · '), repo)
  }
  // fetch quietly whenever a repo is opened, its tab is shown or the window regains focus; no remote or no network is not an error here
  const autoFetch = useCallback(async () => {
    const repo = active
    if (!prefs.autoFetch || !repo || view !== 'repo' || fetching.current.has(repo)) return
    fetching.current.add(repo); setSyncing(true)
    try { notifyFetch(repo, (await api('POST', 'fetch', { repo })).updates) } catch { /* silent */ }
    fetching.current.delete(repo); setSyncing(fetching.current.size > 0)
    reloadRef.current()
  }, [active, view, reload, prefs.autoFetch])
  useEffect(() => { autoFetch() }, [active, view]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { // periodic background fetch (Preferences: minutes, 0 = off)
    if (!prefs.fetchMin) return
    const id = setInterval(autoFetch, prefs.fetchMin * 60000)
    return () => clearInterval(id)
  }, [autoFetch, prefs.fetchMin])
  useEffect(() => {
    const f = () => document.visibilityState === 'visible' && autoFetch()
    addEventListener('focus', f); document.addEventListener('visibilitychange', f)
    return () => { removeEventListener('focus', f); document.removeEventListener('visibilitychange', f) }
  }, [autoFetch])
  // back from the editor: re-read the open working-tree diff so its hunks match the file on disk
  const dvRef = useRef(null); dvRef.current = diffView
  useEffect(() => {
    const f = () => {
      const d = dvRef.current
      if (document.visibilityState !== 'visible' || !d || d.ctx.sha || d.ctx.repo !== active) return
      reloadRef.current()
      api('GET', 'diff', { repo: active, ...d.ctx }).then(r => setDiffView(v => (v && v.title === d.title ? { ...v, text: r.diff } : v)), () => {})
    }
    addEventListener('focus', f)
    return () => removeEventListener('focus', f)
  }, [active])
  const openDiff = ({ title, ...q }) =>
    guard(async () => setDiffView({ title, ctx: { repo: active, ...q }, text: (await api('GET', 'diff', { repo: active, ...q })).diff }))
  // stage/unstage one hunk, then show the file's diff again so the remaining hunks are current
  // re-read the status and the open file's diff (after saving it from the editor)
  const refreshDiff = () => guard(async () => {
    await reload()
    const { title, ctx } = diffView
    setDiffView({ title, ctx, text: (await api('GET', 'diff', { repo: active, ...ctx })).diff })
  })
  const refetchDiff = extra => guard(async () => {
    const { title, ctx } = diffView
    const c = { ...ctx, ...extra }
    setDiffView({ title, ctx: c, text: (await api('GET', 'diff', { repo: active, ...c })).diff })
  })
  const stageFile = () => act(diffView.ctx.staged ? 'unstage' : 'stage', { files: [diffView.ctx.file] }).then(ok => ok && setDiffView(null))
  const stageHunk = (patch, reverse, worktree) => guard(async () => {
    await api('POST', 'stage/hunk', { repo: active, patch, reverse, worktree })
    await reload()
    const { title, ctx } = diffView
    const { diff } = await api('GET', 'diff', { repo: active, file: ctx.file, staged: ctx.staged })
    setDiffView({ title, ctx, text: diff })
  })

  const open = p => { setRepos(r => (r.includes(p) ? r : [...r, p])); setRecent(r => [p, ...r.filter(x => x !== p)].slice(0, 30)); setActive(p); setView('repo') }
  const addRepo = async () => { const p = await window.arachnogit.pickFolder(active ? active.split('/').slice(0, -1).join('/') || '/' : undefined); if (p) openFolder(p) }
  // a folder from the OS dialog, the Dock icon, the command line, a notification click or a drop on the window
  const openFolder = p => guard(async () => {
    const d = await api('GET', 'fs/list', { path: p })
    if (d.isRepo) return pickRepo(p)
    if (d.entries.some(e => e.isRepo)) return pickRepo(p, 'workspace')
    if (await confirm(t('No es un repositorio'), t('{p} no contiene repositorios. ¿Inicializar uno aquí?', { p }), { ok: t('Inicializar') })) pickRepo(p, 'init')
  })
  const pickRepo = (path, mode) => guard(async () => {
    if (mode === 'workspace') { setWorkspaces(w => (w.includes(path) ? w : [...w, path])); return }
    if (mode === 'init') { await api('POST', 'init', { path, branch: prefs.defaultBranch }); await applyDefaultProfile(path); toast(t('Repositorio inicializado'), 'success') }
    await api('GET', 'status', { repo: path }) // validates it is a repo
    open(path)
  })
  const cloneRepo = () => guard(async () => {
    const url = (await ask(t('Clonar repositorio'), [{ name: 'url', label: t('URL del repositorio') }], t('Siguiente')))?.url
    if (!url) return
    const f = await ask(t('Clonar repositorio'), [{ name: 'dir', label: t('Carpeta destino'), value: `~/${url.split('/').pop().replace(/\.git$/, '')}` }], t('Clonar'))
    if (!f) return
    toast(t('Clonando…'))
    const cloned = (await api('POST', 'clone', { url, dir: f.dir })).path
    await applyDefaultProfile(cloned)
    open(cloned)
    toast(t('Repositorio clonado'), 'success')
    if (prefs.notify.ops) notify(`${name(cloned)}: ${t('clonado')}`, t('El repositorio está listo.'))
  })
  const initRepo = () => guard(async () => {
    const f = await ask(t('Inicializar repositorio'), [{ name: 'dir', label: t('Carpeta (se crea si no existe)'), value: '~/' }], t('Inicializar'))
    if (!f?.dir) return
    await api('POST', 'init', { path: f.dir, branch: prefs.defaultBranch }); toast(t('Repositorio inicializado'), 'success')
    const made = (await api('GET', 'fs/list', { path: f.dir })).path
    await applyDefaultProfile(made)
    open(made)
  })
  const closeRepo = p => {
    const rest = repos.filter(r => r !== p)
    setRepos(rest); if (active === p) { setActive(rest[0]); if (!rest.length) setView('projects') }
  }

  const head = refs.find(r => r.kind === 'local' && r.current)?.sha
  const dim = useMemo(() => {
    if (!hidden.size) return null
    const by = new Map(commits.map(c => [c.sha, c])), reach = tips => {
      const seen = new Set(), st = [...tips]
      while (st.length) { const c = by.get(st.pop()); if (c && !seen.has(c.sha)) { seen.add(c.sha); st.push(...c.parents) } }
      return seen
    }
    const shown = reach(refs.filter(r => !hidden.has(full_(r))).map(r => r.sha).concat(head ?? []))
    const out = reach(refs.filter(r => hidden.has(full_(r))).map(r => r.sha))
    shown.forEach(x => out.delete(x))
    return out
  }, [commits, refs, hidden, head]) // eslint-disable-line react-hooks/exhaustive-deps
  const cur = refs.find(r => r.kind === 'local' && r.current)?.name
  const menuItems = r => {
    const isTag = r.kind === 'tag', isCur = r.kind === 'local' && r.name === cur, isCommit = r.kind === 'commit'
    const remote = r.kind === 'remote' ? r.name.split('/') : null
    const items = []
    const add = (label, run, o) => items.push({ label, run, ...o })
    const sep = () => items.push({ sep: true })
    if (isCur) {
      add('Pull (fast-forward only)', () => act('pull', { ff: true }))
      add('Push', () => act('push'))
      add(t('Push y set upstream a origin'), () => act('push', { upstream: true }))
      sep()
    }
    if (cur && !isTag && !isCur) {
      add(t('Fast-forward {cur} hasta {ref}', { cur, ref: r.name }), () => act('merge', { ref: r.name, ff: true }))
      if (r.kind === 'local') add(t('Merge {a} en {b}', { a: cur, b: r.name }), async () => { const from = cur; if (await act('checkout', { ref: r.name })) act('merge', { ref: from }) }) // moves to the clicked branch, then merges the one we were on
      add(t('Merge {a} en {b}', { a: r.name, b: cur }), () => act('merge', { ref: r.name }))
      add(t('Rebase {a} sobre {b}', { a: cur, b: r.name }), () => act('rebase', { ref: r.name }))
      add(t('Rebase interactivo sobre {ref}…', { ref: r.name }), () => setRebase(r.name))
      sep()
    }
    if (!isTag && !isCur) { add(isCommit ? t('Checkout de este commit (detached HEAD)') : t('Checkout de este branch'), () => isCommit ? act('checkout', { ref: r.name, detach: true }) : checkoutRef(r)); sep() }
    add(t('Crear branch aquí'), async () => { const f = await ask(t('Nueva rama'), [{ name: 'name', label: t('Nombre de la rama') }], t('Crear')); if (f) act('branch', { name: f.name, from: r.sha }) })
    if (r.kind === 'local' && !isCur) add(`Delete ${r.name} (force)`, async () => await confirm(t('Eliminar rama sin fusionar'), t('Se eliminará {name} aunque tenga commits sin fusionar.', { name: r.name }), { ok: t('Eliminar'), danger: true }) && act('delbranch', { name: r.name, force: true }), { danger: true })
    add(t('Cherry-pick de este commit'), () => act('cherrypick', { sha: r.sha }))
    if (cur) items.push({ label: t('Reset {cur} a este commit', { cur }), items: ['soft', 'mixed', 'hard'].map(mode => ({
      label: { soft: t('Soft - conservar todos los cambios'), mixed: t('Mixed - conservar archivos, resetear el índice'), hard: t('Hard - descartar todos los cambios') }[mode], danger: mode === 'hard',
      run: async () => { if (mode !== 'hard' || await confirm('Reset --hard', t('{cur} volverá a este commit y se pierden los cambios sin commitear.', { cur }), { ok: 'Reset hard', danger: true })) act('reset', { sha: r.sha, mode }) } })) })
    add(t('Revert de este commit'), () => act('revert', { sha: r.sha }))
    if (isCommit) add(t('Reword (editar el mensaje)…'), () => { select(r.sha); setRewordFor(r.sha) })
    sep()
    if (r.kind === 'local') {
      add(`Rename ${r.name}`, async () => { const f = await ask(t('Renombrar rama'), [{ name: 'to', label: t('Nuevo nombre'), value: r.name }], t('Renombrar')); if (f && f.to !== r.name) act('rename', { from: r.name, to: f.to }) })
    }
    if (r.kind === 'local' || remote) {
      const base = remote ? remote.slice(1).join('/') : r.name
      const loc = refs.find(x => x.kind === 'local' && x.name === base), rem = remote ? r : refs.find(x => x.kind === 'remote' && x.name.split('/').slice(1).join('/') === base)
      const delLocal = async () => await confirm(t('Eliminar rama'), t('Se eliminará la rama local {base}.', { base }), { ok: t('Eliminar'), danger: true }) && act('delbranch', { name: base })
      const delRemote = async () => await confirm(t('Eliminar rama remota'), t('Se eliminará {name} del remoto.', { name: rem.name }), { ok: t('Eliminar'), danger: true }) && act('delremote', { remote: rem.name.split('/')[0], name: base })
      const delBoth = async () => await confirm(t('Eliminar rama local y remota'), t('Se eliminarán {a} y {b}.', { a: base, b: rem.name }), { ok: t('Eliminar'), danger: true }) && await act('delbranch', { name: base }) && act('delremote', { remote: rem.name.split('/')[0], name: base })
      const canLocal = loc && !(loc.name === cur)
      if (canLocal && rem) items.push({ label: `Delete ${base}`, danger: true, items: [{ label: t('Borrar rama local'), run: delLocal }, { label: t('Borrar {name}', { name: rem.name }), run: delRemote }, { label: t('Borrar ambas'), run: delBoth }] })
      else if (canLocal) items.push({ label: `Delete ${base}`, danger: true, run: delLocal })
      else if (rem) items.push({ label: `Delete ${rem.name}`, danger: true, run: delRemote })
    }
    if (isTag) {
      add(t('Push del tag {name}', { name: r.name }), () => act('tag/push', { name: r.name }))
      add(t('Delete del tag {name} en el remoto', { name: r.name }), async () => await confirm(t('Eliminar tag remoto'), t('Se eliminará {name} de origin.', { name: r.name }), { ok: t('Eliminar'), danger: true }) && act('tag/delete-remote', { name: r.name }), { danger: true })
    }
    if (r.kind === 'local' && !isCur) add(t('Abrir un pull request desde {name}', { name: r.name }), async () => {
      const f = await ask(t('Nuevo pull request'), [{ name: 'title', label: t('Título ({name} → rama base)', { name: r.name }) }, { name: 'body', label: t('Descripción'), multiline: true }], t('Crear'))
      if (f) guard(async () => { const { url } = await api('POST', 'pr/create', { repo: active, title: f.title, body: f.body, head: r.name }); toast(t('PR creado: {url}', { url }), 'success') })
    })
    if (isTag) add(t('Delete del tag {name}', { name: r.name }), async () => await confirm(t('Eliminar tag'), t('Se eliminará el tag {name}.', { name: r.name }), { ok: t('Eliminar'), danger: true }) && act('deltag', { name: r.name }), { danger: true })
    sep()
    const copy = text => navigator.clipboard.writeText(text).then(() => toast(t('Copiado')), () => toast(t('No se pudo copiar'), 'error'))
    if (!isCommit) {
      add(t('Mostrar solo este branch'), () => { setHidden(new Set()); setSolo(full_(r)) })
      add(t('Atenuar en el grafo'), () => toggleHide(r))
      add(t('Copiar nombre'), () => copy(r.name))
    }
    if (isCommit) add(t('Crear worktree desde este commit…'), async () => { const f = await ask(t('Nuevo worktree'), [{ name: 'path', label: t('Carpeta (se crea)'), value: `${active}-wt` }], t('Crear')); if (f) act('worktree/add', { path: f.path, branch: r.sha }) })
    add(t('Copiar patch del commit'), () => api('GET', 'patch', { repo: active, sha: r.sha }).then(d => copy(d.patch), e => toast(e.message, 'error')))
    add(t('Copiar sha del commit'), () => copy(r.sha))
    sep()
    add(t('Crear tag aquí'), async () => { const f = await ask(t('Nuevo tag'), [{ name: 'name', label: t('Nombre del tag') }], t('Crear')); if (f) act('tag', { name: f.name, sha: r.sha }) })
    add(t('Crear tag con mensaje aquí'), async () => {
      const f = await ask(t('Nuevo tag anotado'), [{ name: 'name', label: t('Nombre del tag') }, { name: 'message', label: t('Mensaje'), multiline: true }], t('Crear'))
      if (f) act('tag', { name: f.name, sha: r.sha, message: f.message })
    })
    return items
  }
  // dragging a branch onto another offers merge / rebase (checking out the branch that must move first)
  const dropRef = (src, dst, x, y) => {
    const items = [{ label: t('Merge {a} en {b}', { a: src.name, b: dst.name }), run: async () => { if (dst.kind === 'local' && dst.name === cur || await act('checkout', { ref: dst.name, track: dst.kind === 'remote' })) act('merge', { ref: src.name }) } }]
    if (src.kind === 'local') items.push({ label: t('Rebase {a} sobre {b}', { a: src.name, b: dst.name }), run: async () => { if (src.name === cur || await act('checkout', { ref: src.name })) act('rebase', { ref: dst.name }) } })
    setMenu({ x, y, items })
  }
  const openMenu = (r, x, y) => setMenu({ x, y, items: menuItems(r) })
  const commitMenu = (c, x, y) => setMenu({ x, y, items: c.stash
    ? [{ label: t('Apply de este stash'), run: () => act('stash/apply', { index: c.stashIndex }) }, { label: t('Recuperar este stash (pop)'), run: () => act('stash/pop', { index: c.stashIndex }) },
      { sep: true }, { label: t('Drop de este stash'), danger: true, run: async () => await confirm(t('Eliminar stash'), t('Se eliminará este stash definitivamente.'), { ok: t('Eliminar'), danger: true }) && act('stash/drop', { index: c.stashIndex }) }]
    : menuItems({ kind: 'commit', name: c.sha.slice(0, 7), sha: c.sha }) })
  // checking out a remote branch whose local twin has commits the remote lacks: offer a new branch there or a reset of the twin
  // a commit (or checkout) moves HEAD: a working-tree preview, staged or not, no longer describes anything
  useEffect(() => setDiffView(v => v && !v.ctx.sha ? null : v), [head])
  const checkoutRef = async r => {
    if (r.kind === 'tag') return
    const name = r.kind === 'remote' ? r.name.split('/').slice(1).join('/') : ''
    const twin = name && refs.find(l => l.kind === 'local' && l.name === name && l.sha !== r.sha && l.ahead > 0)
    if (!twin) return act('checkout', { ref: r.name, track: r.kind === 'remote' })
    const f = await choose(t("Ya existe una rama local '{name}'", { name }), t('{name} tiene {n} commit(s) que {ref} no tiene. Crea una rama nueva en ese punto o resetea {name} hasta {ref}.', { name, n: twin.ahead, ref: r.name }), [{ name: 'name', label: t('Nombre de la nueva rama') }], t('Crear rama aquí'), t('Reset local aquí'))
    if (!f) return
    if (f.alt) { if (await act('checkout', { ref: name })) act('reset', { sha: r.sha, mode: 'hard' }) } else act('branch', { name: f.name, from: r.sha })
  }
  // hiding a branch hides its local and remote twin too
  const toggleHide = r => setHidden(h => {
    const base = x => x.kind === 'remote' ? x.name.replace(/^[^/]+\//, '') : x.name
    const group = refs.filter(x => x.kind !== 'tag' && base(x) === base(r))
    const n = new Set(h), on = n.has(full_(r))
    group.forEach(x => on ? n.delete(full_(x)) : n.add(full_(x)))
    return n
  })
  const closeMenu = useCallback(() => setMenu(null), [])
  const newBranch = async () => { const f = await ask(t('Nueva rama'), [{ name: 'name', label: t('Nombre de la rama') }], t('Crear')); if (f) act('branch', { name: f.name }) }
  const detached = status.branch.startsWith('HEAD (no branch)')
  // keyboard shortcuts come from shortcuts.js (defaults + the user's overrides). Kept in a ref so the listener is bound once.
  const bindings = resolve(prefs.shortcuts)
  const hint = id => t(format(bindings[id]))
  const run = {
    palette: () => setPalette(p => !p), prefs: () => setShowPrefs(true), open: addRepo,
    fetch: () => act('fetch'), pull, push: () => act('push'), branch: newBranch, console: () => setShowConsole(v => !v),
    undo: () => undo.undo && act('undo'), redo: () => undo.redo && act('redo'),
  }
  const keysRef = useRef(); keysRef.current = { run, byCombo: reverse(bindings), repos, repoReady: !!active && view === 'repo' }
  useEffect(() => {
    const k = e => {
      const combo = eventCombo(e)
      if (!combo) return
      const { run, byCombo, repos, repoReady } = keysRef.current
      if (TAB_COMBO.test(combo)) { const p = repos[+combo.slice(-1) - 1]; if (p) { e.preventDefault(); setActive(p); setView('repo') } return }
      const id = byCombo[combo], a = ACTIONS.find(x => x.id === id)
      if (!a || (a.repo && !repoReady)) return
      if (a.text && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return // text editing keeps its own undo
      e.preventDefault(); run[id]()
    }
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [])
  // native side: menu clicks run the same action as the shortcut; folders arrive from the Dock, the command line, notifications or a drop
  const openRef = useRef(); openRef.current = openFolder
  useEffect(() => {
    const offMenu = window.arachnogit.onMenu(id => { const { run, repoReady } = keysRef.current; const a = ACTIONS.find(x => x.id === id); if (run[id] && !(a?.repo && !repoReady)) run[id]() })
    const offOpen = window.arachnogit.onOpenPath(p => openRef.current(p))
    const over = e => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() }
    const drop = e => { const f = e.dataTransfer?.files[0]; if (!f) return; e.preventDefault(); const p = window.arachnogit.pathForFile(f); if (p) openRef.current(p.replaceAll('\\', '/')) }
    addEventListener('dragover', over); addEventListener('drop', drop)
    return () => { offMenu(); offOpen(); removeEventListener('dragover', over); removeEventListener('drop', drop) }
  }, [])
  useEffect(() => { window.arachnogit.setBadge(op.conflicts || 0) }, [op.conflicts]) // Dock badge: files waiting for you
  const commands = active ? [
    { label: 'Fetch', hint: hint('fetch') + ' · ' + t('todos los remotos'), run: () => act('fetch') },
    { label: 'Pull', hint: hint('pull') + ' · ' + t('rama actual'), run: pull },
    { label: t('Pull (avance rápido)'), hint: t('solo fast-forward'), run: () => act('pull', { ff: true }) },
    { label: 'Pull (rebase)', hint: t('reaplica tus commits'), run: () => act('pull', { rebase: true }) },
    { label: 'Push', hint: hint('push') + ' · ' + t('rama actual'), run: () => act('push') },
    { label: t('Nueva rama…'), hint: hint('branch'), run: newBranch },
    { label: t('Consola git'), hint: hint('console'), run: () => setShowConsole(true) },
    { label: t('Aplicar parche…'), hint: t('pega un .patch'), run: async () => { const f = await ask(t('Aplicar parche'), [{ name: 'patch', label: t('Contenido del parche'), multiline: true }], t('Aplicar')); if (f) act('patch/apply', { patch: f.patch }) } },
    { label: t('Recuperar el último descarte'), hint: t('archivos descartados'), run: () => act('discard/undo') },
    { label: t('Graph: ocultar ramas ya fusionadas'), run: () => guard(async () => { const m = await api('GET', 'merged', { repo: active }); setSolo(null); setHidden(new Set(m.filter(n => n !== cur).map(n => 'refs/heads/' + n))) }) },
    { label: t('Gitflow: inicializar (crear develop)'), run: () => act('gitflow', { action: 'init' }) },
    ...['feature', 'release', 'hotfix'].map(kind => ({ label: t('Gitflow: iniciar {kind}…', { kind }), run: async () => { const f = await ask(t('Gitflow: {kind}', { kind }), [{ name: 'name', label: t('Nombre') }], t('Iniciar')); if (f) act('gitflow', { action: 'start', kind, name: f.name }) } })),
    ...(/^(feature|release|hotfix)\//.test(cur || '') ? [{ label: t('Gitflow: terminar {cur}', { cur }), run: () => act('gitflow', { action: 'finish', kind: cur.split('/')[0], name: cur.split('/').slice(1).join('/') }) }] : []),
    { label: t('Graph: alternar first-parent'), run: () => setFirstParent(v => !v) },
    ...(revs || hidden.size ? [{ label: t('Graph: mostrar todas las ramas'), run: () => { setHidden(new Set()); setSolo(null) } }] : []),
    { label: 'Stash', hint: t('guardar cambios'), run: () => act('stash') },
    { label: t('Recuperar el último stash'), run: () => act('stashpop') },
    ...(undo.undo ? [{ label: t('Deshacer'), hint: undo.undo, run: () => act('undo') }] : []),
    ...(undo.redo ? [{ label: t('Rehacer'), run: () => act('redo') }] : []),
    ...(op.op ? [{ label: t('Resolver conflictos'), hint: opLabel(op), run: () => setShowConflicts(true) }] : []),
    ...refs.filter(r => r.kind !== 'tag' && !r.current).map(r => ({ label: t('Cambiar a {name}', { name: r.name }), hint: r.kind === 'remote' ? t('remota') : 'local', run: () => act('checkout', { ref: r.name, track: r.kind === 'remote' }) })),
  ] : []
  commands.push({ label: t('Preferencias…'), hint: hint('prefs'), run: () => setShowPrefs(true) }, { label: t('Abrir repositorio…'), run: addRepo }, { label: t('Clonar repositorio…'), run: cloneRepo },
    ...repos.filter(p => p !== active).map(p => ({ label: t('Ir a {name}', { name: name(p) }), hint: p, run: () => setActive(p) })))
  const spin = (path, icon) => (doing === path || (path === 'fetch' && syncing && !doing) ? <i className="spinner" role="progressbar" aria-label={t('En curso')} /> : <Icon name={icon} />)
  const working = busy || syncing // git is running: remote actions wait
  if (!ready) return null
  return (
    <div className={'app' + (view === 'projects' || !active ? ' on-projects' : '')}>
      <div className="chrome">
        <div className="brand">
          <img className="logo" src="/mark.svg" alt="" width="22" height="22" />
          Arachnogit
        </div>
        <div className="tabbar" role="tablist" aria-label={t('Repositorios abiertos')}>
          <div role="tab" aria-selected={view === 'projects'} aria-label={t('Proyectos')} className={'tab folder' + (view === 'projects' ? ' on' : '')} onClick={() => setView('projects')} title={t('Proyectos')}><Icon name="folder" size={15} /></div>
          {repos.map(p => (
            <div key={p} role="tab" aria-selected={view === 'repo' && p === active} className={'tab' + (view === 'repo' && p === active ? ' on' : '')} onClick={() => { setActive(p); setView('repo') }} title={p}
              draggable onDragStart={e => e.dataTransfer.setData('text/gs-tab', p)}
              onDragOver={e => e.dataTransfer.types.includes('text/gs-tab') && e.preventDefault()}
              onDrop={e => { const src = e.dataTransfer.getData('text/gs-tab'); if (src && src !== p) setRepos(r => { const o = r.filter(x => x !== src); o.splice(o.indexOf(p) + (r.indexOf(src) < r.indexOf(p) ? 1 : 0), 0, src); return o }) }}>
              {name(p)} <b onClick={e => { e.stopPropagation(); closeRepo(p) }}>×</b>
            </div>
          ))}
        </div>
        <button className="tool prefs-btn" aria-label={t('Preferencias')} title={t('Preferencias ({key})', { key: hint('prefs') })} onClick={() => setShowPrefs(true)}><Icon name="gear" size={19} /></button>
        <button className="tool ghuser-btn" aria-label={t('Perfil de commits')} title={t('Perfil de commits')} onClick={() => setShowGh(true)}>
          <Avatar id={activeProfile?.avatar} src={activeProfile?.gravatarUrl} size={24} />
          <span className="ghuser-name">{activeProfile?.name || t('Sin perfil')}</span>
          <Icon name="down" size={14} />
        </button>
      </div>
      {active && view === 'repo' && (
        <header className="nav">
          {web && <a className="gh-link" href={web} target="_blank" rel="noopener noreferrer" aria-label={t('Abrir el repositorio en GitHub')} title={web}><Icon name="github" size={20} /></a>}
          <div className="toolbar">
            <div className="tgroup" role="group" aria-label={t('Historial')}>
              <button className="tool" disabled={busy || !undo.undo} title={undo.undo ? t('Deshacer: {x}', { x: undo.undo }) : t('Nada que deshacer')} onClick={() => act('undo')}>{spin('undo', 'undo')}Undo</button>
              <button className="tool" disabled={busy || !undo.redo} title={undo.redo ? t('Rehacer: {x}', { x: undo.redo }) : t('Nada que rehacer')} onClick={() => act('redo')}>{spin('redo', 'redo')}Redo</button>
            </div>
            <div className="tgroup" role="group" aria-label={t('Remoto')}>
              <button className="tool" disabled={working} title={t('Traer cambios de todos los remotos')} onClick={() => act('fetch')}>{spin('fetch', 'fetch')}Fetch</button>
              <button className="tool" disabled={working || detached} title={t('Traer e integrar la rama actual')} onClick={pull}>{spin('pull', 'pull')}Pull</button>
              <button className="tool caret" disabled={working || detached} aria-label={t('Opciones de pull')} title={t('Opciones de pull')} onClick={e => { const r = e.currentTarget.getBoundingClientRect(); setMenu({ x: r.left, y: r.bottom + 4, items: [{ label: t('Fetch (todos los remotos)'), run: () => act('fetch') }, { label: 'Pull (merge)', run: () => act('pull') }, { label: 'Pull (fast-forward only)', run: () => act('pull', { ff: true }) }, { label: 'Pull (rebase)', run: () => act('pull', { rebase: true }) }] }) }}><Icon name="down" size={12} /></button>
              <button className="tool" disabled={working || detached} title={t('Subir la rama actual')} onClick={() => act('push')}>{spin('push', 'push')}Push</button>
            </div>
            <div className="tgroup" role="group" aria-label={t('Grafo')}>
              <button className="tool" aria-pressed={firstParent} title={t('Seguir solo el primer padre de los merges')} onClick={() => setFirstParent(v => !v)}><Icon name="branch" />{firstParent ? 'First-parent ✓' : 'First-parent'}</button>
              {(revs || hidden.size > 0) && <button className="tool" title={t('Volver a mostrar todas las ramas')} onClick={() => { setHidden(new Set()); setSolo(null) }}><Icon name="check" />{t('Mostrar todo')}</button>}
            </div>
            <div className="tgroup" role="group" aria-label="Local">
              <button className="tool" disabled={busy} title={t('Crear una rama')} onClick={newBranch}>{spin('branch', 'branch')}Branch</button>
              <button className="tool" disabled={busy || !status.changes.length} title={status.changes.length ? t('Guardar cambios en el stash') : t('No hay cambios que guardar')} onClick={() => act('stash')}>{spin('stash', 'stash')}Stash</button>
              <button className="tool" disabled={busy || !stashes} title={stashes ? t('Recuperar el último stash') : t('No hay stashes')} onClick={() => act('stashpop')}>{spin('stashpop', 'pop')}Pop</button>
            </div>
          </div>
        </header>
      )}
      {detached && !op.op && active && view === 'repo' && (
        <div className="opbar" role="status">
          <Icon name="alert" size={16} />
          <span>{t('HEAD desacoplado: los commits nuevos no pertenecen a ninguna rama.')}</span>
          <button onClick={newBranch}>{t('Crear rama aquí')}</button>
        </div>
      )}
      {cfAnnounce && op.op && active && view === 'repo' && (
        <div className="announce cf-announce" role="status">
          <span>{cfAnnounce.message}</span>
          <span className="acts">{cfAnnounce.actions.map(a => <button key={a.label} className={a.tone} onClick={a.run}>{a.label}</button>)}</span>
        </div>
      )}
      {op.op && !cfAnnounce && active && view === 'repo' && (
        <div className="opbar" role="status">
          <Icon name="alert" size={16} />
          <span>{opLabel(op)}: {op.conflicts ? t('{n} archivo(s) con conflictos', { n: op.conflicts }) : t('sin conflictos pendientes')}</span>
          <button onClick={() => (op.conflicts ? setShowConflicts(true) : opContinue())}>{op.conflicts ? t('Resolver conflictos') : t('Continuar')}</button>
        </div>
      )}
      {view === 'projects' || !active ? <Projects workspaces={workspaces} recent={recent} onOpen={open} onBrowse={addRepo} onClone={cloneRepo} onInit={initRepo} onRemoveWorkspace={p => setWorkspaces(w => w.filter(x => x !== p))} /> : (
        <main className={[issueNo && 'issue-open', showConflicts && op.op && !cfAnnounce && 'cf-full'].filter(Boolean).join(' ') || undefined} style={{ '--lw': cols.l + 'px', '--rw': cols.r + 'px' }}>
            <Sidebar repo={active} refs={refs} onSelect={selectAndReveal} onMenu={openMenu} act={act} onOpenRepo={open} onDropRef={dropRef}
              onCheckout={checkoutRef} hidden={hidden} onToggleHide={toggleHide} preview={!!diffView} onIssue={setIssueNo} busy={busy} />

          <div className="center">
            <Graph key={active} avatars={prefs.avatars} cols={prefs.graphCols} onCols={c => setPref({ graphCols: c })} commits={commits} refs={refs} onRefMenu={openMenu} onCheckout={checkoutRef} isHidden={r => hidden.has(full_(r))} dim={dim} onCommitMenu={commitMenu} head={head} wip={status.changes.length} selected={selected} onSelect={select} reveal={reveal} onNearEnd={() => more()} hasMore={hasMore} onMore={() => more(true)} loadedCount={commits.filter(c => !c.stash).length} />
            {issueNo && <IssueView key={active + issueNo} repo={active} number={issueNo} act={act} onClose={() => setIssueNo(null)} />}
            {diffView && <DiffView {...diffView} onClose={() => setDiffView(null)} onSelectCommit={select} onHunk={stageHunk} onSaved={refreshDiff} onRefetch={refetchDiff} onFile={stageFile} />}
            {showConflicts && op.op && <Conflicts repo={active} state={op} file={conflictFile} onAnnounce={setCfAnnounce} onSelect={setConflictFile} onChanged={reload} onClose={() => { setShowConflicts(false); setConflictFile(null) }} />}
          </div>
          <div className="rz l" role="separator" aria-orientation="vertical" aria-label={t('Ancho del sidebar izquierdo')} onPointerDown={e => dragCol(e, 'l')} />
          <div className="rz r" role="separator" aria-orientation="vertical" aria-label={t('Ancho del panel derecho')} onPointerDown={e => dragCol(e, 'r')} />
          <Panel key={active} op={op} onOpenConflicts={p => { setConflictFile(p); setShowConflicts(true) }} onOpContinue={opContinue} onOpAbort={opAbort} identity={identity} repo={active} branch={status.branch.split('...')[0]} changes={status.changes} selected={selected} act={act} busy={busy} rewordFor={rewordFor} onReword={(sha, message) => act('reword', { sha, message }).then(ok => { if (ok) { setRewordFor(null); select('wip') } })} onOpenDiff={openDiff} onWip={() => select('wip')} />
        </main>
      )}
      {active && view === 'repo' && (
        <footer className="statusbar">
          <span className={'pill ' + (live ? 'live' : 'off')} title={live ? t('Actualizando en tiempo real') : t('Sin conexión con el servidor')}><i className="dot" />{syncing ? 'Fetching…' : live ? 'Live' : 'Offline'}</span>
          <span className="dim" title={active}>{active}</span>
          <span className="sp" />
          {status.branch.includes('...') && <span className="dim">{status.branch.split('...')[1]}</span>}
          <span className="dim">{commits.filter(c => !c.stash).length} commits</span>
        </footer>
      )}
      {menu && <ContextMenu {...menu} onClose={closeMenu} />}
      {showConsole && active && <Console repo={active} shellOk={prefs.shell} onRan={reload} onClose={() => setShowConsole(false)} />}
      {showPrefs && <Preferences tab0={prefsTab} repo={active} prefs={prefs} onChange={setPref} onIdentity={() => setIdentityKey(k => k + 1)} onClose={() => { setShowPrefs(false); setPrefsTab('general') }} />}
      {showGh && <GhProfile profiles={prefs.profiles} repo={active} current={prefs.repoProfiles[active]} onPick={pickProfile} onManage={() => { setShowGh(false); setPrefsTab('perfiles'); setShowPrefs(true) }} onClose={() => setShowGh(false)} />}
      {ghCode && <GhSetup code={ghCode} onClose={() => setGhCode(null)} />}
      {rebase && <RebaseEditor repo={active} base={rebase} onClose={() => setRebase(null)} onRun={(base, todo) => { setRebase(null); act('rebase/interactive', { base, todo }) }} />}
      {palette && <CommandPalette items={commands} onClose={() => setPalette(false)} />}
    </div>
  )
}
