import { useEffect, useState } from 'react'
import { api, GH_TEXT, ghSetup } from './api.js'
import Icon from './Icons.jsx'
import { t } from './i18n.js'
import { usePersist } from './usePersist.js'
import ContextMenu from './ContextMenu.jsx'
import { useUI } from './ui.jsx'

// refs → nested folders by "/" ("feature/login" → feature ▸ login)
function buildTree(refs) {
  const root = { children: new Map() }
  for (const r of refs) {
    let n = root
    const parts = r.path.split('/')
    parts.forEach((p, i) => {
      if (!n.children.has(p)) n.children.set(p, { name: p, key: parts.slice(0, i + 1).join('/'), children: new Map() })
      n = n.children.get(p)
    })
    n.ref = r
  }
  return root
}

const base = p => p.split('/').filter(Boolean).pop()

// what you picked in this panel survives repo switches, reloads and restarts (per machine, not per repo)

// [id, title, icon]: every block is its own container; the right-click menu on a title chooses which ones show
const BLOCKS = [
  ['local', 'Local', 'laptop'], ['remote', 'Remote', 'cloud'], ['worktrees', 'Worktrees', 'branch'], ['prs', 'Pull requests', 'pr'],
  ['issues', 'Issues de GitHub', 'issue'], ['actions', 'GitHub Actions', 'play'], ['tags', 'Tags', 'tag'], ['stashes', 'Stashes', 'stash'], ['submodules', 'Submódulos', 'folder'],
]

export default function Sidebar({ repo, refs, onCheckout, onMenu, onSelect, act, onOpenRepo, onDropRef, hidden, onToggleHide, preview, onIssue, busy }) {
  const { confirm, toast, ask } = useUI()
  const [filter, setFilter] = useState('')
  const [recent, setRecent] = useState(false) // branches sorted by last commit instead of A-Z
  const [query, setQuery] = useState('')
  const [found, setFound] = useState(null) // commit search results
  const [extra, setExtra] = useState({ stashes: [], worktrees: [], submodules: [] })
  const [prs, setPrs] = useState({ loading: true })
  const [closed, setClosed] = useState(() => new Set()) // collapsed folders, keyed "local:feature"
  const [issues, setIssues] = useState({ loading: true })
  const [runs, setRuns] = useState({ loading: true })
  const [stored, setCollapsed] = usePersist('gs-side-collapsed', false)
  // a diff preview folds the sidebar as if the user had; the stored choice is untouched, so closing the preview restores it
  const [peek, setPeek] = useState(false) // user expanded it during the preview
  useEffect(() => { if (!preview) setPeek(false) }, [preview])
  const collapsed = stored || (preview && !peek)
  const toggleSide = () => preview && !stored ? setPeek(v => !v) : setCollapsed(v => !v)
  const [shown, setShown] = usePersist('gs-side-blocks', ['local', 'remote', 'issues'])
  const [fold, setFold] = usePersist('gs-side-fold', {}) // collapsed blocks
  const [acc, setAcc] = usePersist('gs-side-acc', { abiertos: true, asignados: false }) // issue accordions
  const [bm, setBm] = useState(null) // block-picker menu position
  const [mode, setMode] = useState(null) // 'branches' | 'commits': the whole panel becomes that search and its results
  const on = id => shown.includes(id)

  const loadIssues = () => {
    setIssues(s => (s.all ? s : { loading: true })) // keep the list while it refreshes
    api('GET', 'issues', { repo }).then(setIssues, e => setIssues({ error: e.message }))
  }
  useEffect(() => { if (on('issues')) loadIssues() }, [repo, on('issues')]) // eslint-disable-line react-hooks/exhaustive-deps
  // local lists refresh with the repo (refs changes on every reload, which is what we want)
  useEffect(() => {
    let live = true
    Promise.all(['stashes', 'worktrees', 'submodules'].map(k => api('GET', k, { repo }).catch(() => [])))
      .then(([stashes, worktrees, submodules]) => live && setExtra({ stashes, worktrees, submodules }))
    return () => { live = false }
  }, [repo, refs])
  useEffect(() => { if (!on('actions')) return; setRuns({ loading: true }); api('GET', 'runs', { repo }).then(d => setRuns({ list: d }), e => setRuns({ error: e.message })) }, [repo, on('actions')]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!on('prs')) return; setPrs({ loading: true }); api('GET', 'prs', { repo }).then(d => setPrs({ list: d }), e => setPrs({ error: e.message })) }, [repo, on('prs')]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { // commit search runs as you type
    const t = query.trim()
    if (mode !== 'commits' || t.length < 2) { setFound(null); return }
    let live = true
    const id = setTimeout(() => api('GET', 'search', { repo, q: t }).then(r => live && setFound(r), e => live && toast(e.message, 'error')), 250)
    return () => { live = false; clearTimeout(id) }
  }, [query, mode, repo]) // eslint-disable-line react-hooks/exhaustive-deps
  const pickMode = m => { setCollapsed(false); setFilter(''); setQuery(''); setFound(null); setMode(x => (x === m ? null : m)) }

  const stripRemote = n => n.split('/').slice(1).join('/')
  const local = new Set(refs.filter(r => r.kind === 'local').map(r => r.name))
  const remote = new Set(refs.filter(r => r.kind === 'remote').map(r => stripRemote(r.name)))
  const q = filter.toLowerCase()
  const pick = kind => refs.filter(r => r.kind === kind && r.name.toLowerCase().includes(q)).sort((a, b) => (recent ? b.time - a.time : 0)).map(r => ({ ...r, path: r.name }))

  const toggle = key => setClosed(s => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n })

  // branches and folders share one indent step and one icon slot, so names line up at every depth
  const renderNode = (n, kind, depth) =>
    [...n.children.values()].map(c => {
      const pad = { paddingLeft: 26 + depth * 14 }
      if (c.ref && !c.children.size) {
        const r = c.ref
        const branch = kind === 'remote' ? stripRemote(r.name) : r.name
        return (
          <div key={c.key} className={'ref' + (r.current ? ' current' : '')} style={pad}
            title={t('doble click: checkout · click derecho: menú')}
            onClick={() => onSelect(r.sha)}
            draggable={r.kind !== 'tag'}
            onDragStart={e => e.dataTransfer.setData('text/arachnogit-ref', JSON.stringify({ name: r.name, kind: r.kind }))}
            onDragOver={e => e.dataTransfer.types.includes('text/arachnogit-ref') && e.preventDefault()}
            onDrop={e => { e.preventDefault(); const src = JSON.parse(e.dataTransfer.getData('text/arachnogit-ref') || 'null'); if (src && src.name !== r.name) onDropRef(src, r, e.clientX, e.clientY) }}
            onDoubleClick={() => onCheckout(r)}
            onContextMenu={e => { e.preventDefault(); onMenu(r, e.clientX, e.clientY) }}>
            {r.kind !== 'tag' && (() => { const off = hidden?.has((r.kind === 'local' ? 'refs/heads/' : 'refs/remotes/') + r.name); return (
                <button type="button" className={'eye' + (off ? ' off' : '')} aria-label={t(off ? 'Mostrar en el grafo' : 'Atenuar en el grafo')} title={t(off ? 'Mostrar en el grafo' : 'Atenuar en el grafo')}
                  onClick={e => { e.stopPropagation(); onToggleHide(r) }} onDoubleClick={e => e.stopPropagation()}><Icon name={off ? 'eyeoff' : 'eye'} size={13} /></button>
              ) })()}
            <span className="ref-name"><span className="ic"><Icon name={r.current ? 'check' : r.kind === 'tag' ? 'tag' : 'branch'} size={13} /></span>{c.name}</span>
            <span className="where">
              {r.behind > 0 && <span className="sync behind" title={t('{n} por pull', { n: r.behind })}>{r.behind}↓</span>}
              {r.ahead > 0 && <span className="sync ahead" title={t('{n} por push', { n: r.ahead })}>{r.ahead}↑</span>}
              {(kind === 'local' || local.has(branch)) && <Icon name="laptop" size={13} />}
              {(kind === 'remote' || remote.has(branch)) && <Icon name="cloud" size={13} />}
            </span>
          </div>
        )
      }
      const key = kind + ':' + c.key, open = !closed.has(key)
      return (
        <div key={key}>
          <div className="ref folder" style={pad} onClick={() => toggle(key)}>
            <span className="ref-name"><span className="ic fold"><Icon name="folder" size={13} /><Icon name={open ? 'down' : 'right'} size={13} /></span>{c.name}</span>
          </div>
          {open && renderNode(c, kind, depth + 1)}
        </div>
      )
    })

  const link = (key, href, title, num, text) => <a key={key} className="issue" href={href} target="_blank" rel="noopener noreferrer" title={title}><span className="num">{num}</span> {text}</a>
  const list = (k, title, items) => (
    <details open={!!acc[k]} onToggle={e => { const o = e.currentTarget.open; setAcc(a => (!!a[k] === o ? a : { ...a, [k]: o })) }}>
      <summary>{title} <span className="count">{items.length}</span></summary>
      {items.map(i => (
        <div key={i.number} className="issue" role="button" tabIndex={0} title={i.title} onClick={() => onIssue(i.number)} onKeyDown={e => e.key === 'Enter' && onIssue(i.number)}>
          <span className="num">#{i.number}</span> {i.title}
          <a className="issue-ext" href={i.url} target="_blank" rel="noopener noreferrer" aria-label={t('Abrir en el navegador')} title={t('Abrir en el navegador')} onClick={e => e.stopPropagation()}><Icon name="external" size={12} /></a>
        </div>
      ))}
    </details>
  )
  const state = (s, items) => {
    if (s.loading && !items) return <div className="hint">{t('Cargando…')}</div>
    if (!s.error) return null
    const code = Object.keys(GH_TEXT).find(k => GH_TEXT[k] === s.error)
    return <div className="hint">{t(s.error.split('\n')[0])}{code && <> <button className="sm" onClick={() => ghSetup(code, true)}>{t('Ver instrucciones')}</button></>}</div>
  }

  // id → { count shown next to the title, buttons beside it, body }
  const refsBlock = (kind, withSort) => ({
    count: pick(kind).length,
    actions: withSort && <button className="sm" aria-pressed={recent} title={t('Ordenar ramas por actividad reciente')} onClick={() => setRecent(v => !v)}>{recent ? t('Recientes') : 'A–Z'}</button>,
    body: renderNode(buildTree(pick(kind)), kind, 0),
  })
  const blocks = {
    local: refsBlock('local', true),
    remote: refsBlock('remote'),
    tags: refsBlock('tag'),
    stashes: {
      count: extra.stashes.length,
      body: extra.stashes.map(st => (
        <div key={st.index} className="ref stash" title={st.message}>
          <span className="ref-name">{st.message.replace(/^(WIP on|On) /, '')}</span>
          <span className="row-actions">
            <button className="sm" onClick={() => act('stash/apply', { index: st.index })}>Apply</button>
            <button className="sm" onClick={() => act('stash/pop', { index: st.index })}>Pop</button>
            <button className="sm" onClick={async () => await confirm(t('Eliminar stash'), t('Se eliminará este stash definitivamente.'), { ok: t('Eliminar'), danger: true }) && act('stash/drop', { index: st.index })}>Drop</button>
          </span>
        </div>
      )),
    },
    worktrees: {
      count: extra.worktrees.length,
      actions: <button className="sm" aria-label={t('Nuevo worktree')} title={t('Nuevo worktree')} onClick={async () => {
        const f = await ask(t('Nuevo worktree'), [{ name: 'path', label: t('Carpeta (se crea)'), value: `${repo}-wt` }, { name: 'create', label: t('Nombre de la rama nueva') }], t('Crear'))
        if (f) act('worktree/add', { path: f.path, create: f.create })
      }}>+</button>,
      body: extra.worktrees.length > 1 && extra.worktrees.map(w => (
        <div key={w.path} className="ref" title={w.path} onClick={() => w.path !== repo && onOpenRepo(w.path)}>
          <span className="ref-name"><span className="ic"><Icon name="branch" size={13} /></span>{w.branch ?? (w.detached ? t('HEAD desacoplado') : base(w.path))}</span>
          <span className="row-actions"><span className="where">{base(w.path)}</span>
            {w.path !== extra.worktrees[0].path && <button className="sm" aria-label={t('Quitar worktree {name}', { name: base(w.path) })} onClick={async e => { e.stopPropagation(); if (await confirm(t('Quitar worktree'), t('Se eliminará la carpeta {path}.', { path: w.path }), { ok: t('Quitar'), danger: true })) act('worktree/remove', { path: w.path }) }}>{t('Quitar')}</button>}
          </span>
        </div>
      )),
    },
    submodules: {
      count: extra.submodules.length,
      actions: <button className="sm" onClick={() => act('submodule/update')}>{t('Actualizar')}</button>,
      body: extra.submodules.map(m => (
        <div key={m.path} className="ref" title={`${m.path} (${m.state})`} onClick={() => m.state !== 'uninitialised' && onOpenRepo(`${repo}/${m.path}`)}>
          <span className="ref-name"><span className="ic"><Icon name="folder" size={13} /></span>{m.path}</span><span className="where">{m.state}</span>
        </div>
      )),
    },
    issues: {
      count: issues.all?.length,
      actions: <>{issues.url && <a className="issues-link" href={issues.url + '/issues'} target="_blank" rel="noopener noreferrer" aria-label={t('Abrir issues en GitHub')} title={t('Abrir issues en GitHub')}><Icon name="external" size={13} /></a>}<button className="sm" onClick={loadIssues} title={t('Recargar issues')}>↻</button></>,
      body: state(issues, issues.all) ?? <>{list('abiertos', t('Abiertos'), issues.all ?? [])}{list('asignados', t('Asignados a mí'), issues.mine ?? [])}</>,
    },
    prs: {
      count: prs.list?.length,
      body: state(prs, prs.list) ?? (prs.list.length ? prs.list.map(p => link(p.number, p.url, `${p.title} (${p.headRefName})`, '#' + p.number, p.title)) : <div className="hint">{t('Sin pull requests abiertos')}</div>),
    },
    actions: {
      count: runs.list?.length,
      body: state(runs, runs.list) ?? (runs.list.length ? runs.list.map(r => link(r.databaseId, r.url, `${r.workflowName} · ${r.headBranch}`, r.status !== 'completed' ? '…' : r.conclusion === 'success' ? '✓' : '✗', r.displayTitle)) : <div className="hint">{t('Sin ejecuciones')}</div>),
    },
  }

  const blockMenu = e => {
    e.preventDefault(); e.stopPropagation()
    setBm({
      x: e.clientX, y: e.clientY,
      items: BLOCKS.map(([id, title]) => ({
        label: <span className="mi-check"><span className="ic">{on(id) && <Icon name="check" size={12} />}</span>{t(title)}</span>,
        run: () => id !== 'local' && setShown(s => (s.includes(id) ? s.filter(x => x !== id) : [...s, id])), // Local is always there
      })),
    })
  }
  const hasRemote = refs.some(r => r.kind === 'remote') // no remote yet: nothing to show for it, nor for its GitHub blocks
  const visible = BLOCKS.filter(([id]) => (on(id) || id === 'local') && (hasRemote || !['remote', 'issues', 'prs', 'actions'].includes(id)))

  return (
    <aside className={collapsed ? 'collapsed' : undefined} onContextMenu={collapsed ? blockMenu : undefined}>
      <div className="side-tools">
        <button className={'side-tool' + (mode === 'branches' ? ' on' : '')} aria-pressed={mode === 'branches'} aria-label={t('Filtrar ramas')} title={t('Filtrar ramas')} onClick={() => pickMode('branches')}><Icon name="filter" size={15} /></button>
        <button className={'side-tool' + (mode === 'commits' ? ' on' : '')} aria-pressed={mode === 'commits'} aria-label={t('Buscar commits')} title={t('Buscar commits')} onClick={() => pickMode('commits')}><Icon name="search" size={15} /></button>
        <button className="side-tool end" aria-label={t(collapsed ? 'Expandir panel' : 'Colapsar panel')} title={t(collapsed ? 'Expandir panel' : 'Colapsar panel')} aria-expanded={!collapsed} onClick={toggleSide}><Icon name="sidebar" size={15} /></button>
      </div>
      {collapsed ? visible.map(([id, title, icon]) => (
        <button key={id} className="rail-btn" title={t(title)} aria-label={t(title)} onClick={() => setCollapsed(false)}>
          <Icon name={icon} size={16} />{blocks[id].count != null && <span>{blocks[id].count}</span>}
        </button>
      )) : mode === 'branches' ? <>
        <input autoFocus placeholder={t('Filtrar ramas…')} aria-label={t('Filtrar ramas')} value={filter} onChange={e => setFilter(e.target.value)} onKeyDown={e => e.key === 'Escape' && pickMode('branches')} />
        <section className="blk" aria-label={t('Resultados')}>
          <div className="blk-head"><span>{t('Resultados')}</span></div>
          <div className="blk-body">
            {['local', 'remote', 'tag'].map(k => pick(k).length > 0 && <div key={k}><div className="sub-head">{{ local: 'Local', remote: 'Remote', tag: 'Tags' }[k]}</div>{renderNode(buildTree(pick(k)), k, 0)}</div>)}
            {!['local', 'remote', 'tag'].some(k => pick(k).length) && <div className="hint">{t('Sin coincidencias')}</div>}
          </div>
        </section>
      </> : mode === 'commits' ? <>
        <input autoFocus placeholder={t('Buscar commits…')} aria-label={t('Buscar commits')} value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === 'Escape' && pickMode('commits')} />
        <section className="blk" aria-label={t('Resultados')}>
          <div className="blk-head"><span>{t('Resultados')}</span><span className="count">{found?.length}</span></div>
          <div className="blk-body">
            {found?.map(c => <div key={c.sha} className="ref" tabIndex={0} onClick={() => onSelect(c.sha)} onKeyDown={e => e.key === 'Enter' && onSelect(c.sha)}><span className="ref-name"><code>{c.sha.slice(0, 7)}</code> {c.subject}</span></div>)}
            {found && !found.length && <div className="hint">{t('Sin resultados')}</div>}
            {!found && <div className="hint">{t(query.trim().length < 2 ? 'Escribe al menos 2 caracteres' : 'Buscando…')}</div>}
          </div>
        </section>
      </> : <>
        {visible.map(([id, title]) => {
          const b = blocks[id]
          return (
            <section key={id} className={'blk' + (fold[id] ? ' folded' : '')} aria-label={t(title)}>
              <div className="blk-head" onContextMenu={blockMenu} onClick={() => setFold(f => ({ ...f, [id]: !f[id] }))}><button type="button" className="blk-title" aria-expanded={!fold[id]}><Icon name={fold[id] ? 'right' : 'down'} size={12} />{t(title)}</button><span className="row-actions" onClick={e => e.stopPropagation()}>{b.count != null && <span className="count">{b.count}</span>}{b.actions}</span></div>
              <div className="blk-body">{b.body}</div>
            </section>
          )
        })}
      </>}
      {bm && <ContextMenu {...bm} onClose={() => setBm(null)} />}
      {busy && <div className="side-busy" role="status" aria-label={t('Ejecutando git')}><img src="/mark.svg" alt="" width="44" height="44" /></div>}
    </aside>
  )
}
