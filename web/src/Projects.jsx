import { useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import Icon from './Icons.jsx'
import { usePersist } from './usePersist.js'
import { t } from './i18n.js'

// One accordion: a workspace folder (its child repos) or the recently opened repos (workspace = null).
function Section({ workspace, recent, q, open: stored, onToggle, onOpen, onRemove }) {
  const [list, setList] = useState(null) // null = scanning
  const [tick, setTick] = useState(0)
  const key = workspace ?? recent.join('\n')

  useEffect(() => { // repos change on disk while the app is open: rescan when the window regains focus
    const f = () => setTick(t => t + 1)
    addEventListener('focus', f)
    return () => removeEventListener('focus', f)
  }, [])
  useEffect(() => {
    let live = true
    setList(l => (tick ? l : null)) // a new folder shows the loader; a focus rescan keeps the list
    api('GET', 'repos/scan', workspace ? { path: workspace } : { paths: recent.join('\n') })
      .then(r => live && setList(workspace ? r : recent.map(p => r.find(x => x.path === p)).filter(Boolean)))
      .catch(() => live && setList([]))
    return () => { live = false }
  }, [key, tick])

  const shown = (list ?? []).filter(r => r.name.toLowerCase().includes(q))
  const open = q ? shown.length > 0 : stored // searching opens every section that holds a match; clearing the search restores the saved state
  const title = workspace ? workspace.split('/').filter(Boolean).pop() : t('Abiertos recientemente')
  return (
    <div className="acc">
      <div className="acc-row">
        <button className="acc-head" aria-expanded={open} onClick={onToggle} title={workspace ?? ''}>
          <span className="chev"><Icon name="chevron" size={14} /></span>
          {workspace && <Icon name="folder" size={14} />}
          {title}
          {workspace && <span className="path">{workspace}</span>}
          {list ? <span className="count">{shown.length}</span> : <span className="spinner" role="status" aria-label={t('Buscando repositorios')} />}
        </button>
        {onRemove && <button className="rm" aria-label={t('Quitar {title}', { title })} title={t('Quitar espacio de trabajo')} onClick={onRemove}>×</button>}
      </div>
      {open && (
        <div className="proj-list">
          {!list && <div className="hint">{t('Buscando repositorios…')}</div>}
          {shown.map(r => (
            <div key={r.path} className="proj-row" tabIndex={0} title={r.path}
              onClick={() => onOpen(r.path)} onKeyDown={e => e.key === 'Enter' && onOpen(r.path)}>
              <Icon name="branch" size={14} />
              <span>{r.name}</span>
              {r.branch && <span className="pill">{r.branch}</span>}
              <span className="path">{r.path}</span>
              {r.web
                ? <a className="ext" href={r.web} target="_blank" rel="noopener noreferrer" aria-label={t('Abrir {name} en el navegador', { name: r.name })} title={r.web}
                    onClick={e => e.stopPropagation()}><Icon name="external" size={14} /></a>
                : <span className="ext-slot" />}
            </div>
          ))}
          {list && !shown.length && <div className="hint">{t(list.length ? 'Sin coincidencias.' : workspace ? 'No hay repositorios en esta carpeta.' : 'Aún no has abierto repositorios.')}</div>}
        </div>
      )}
    </div>
  )
}

// Repo manager: every workspace folder is an accordion with its repos, plus the recent ones.
export default function Projects({ workspaces, recent, onOpen, onBrowse, onClone, onInit, onRemoveWorkspace }) {
  const [q, setQ] = useState('')
  const [folded, setFolded] = usePersist('gs-proj-folded', {}) // accordions the user collapsed, by workspace path (or 'recent')
  const search = useRef()
  useEffect(() => { search.current?.focus() }, []) // landing on the tab is for searching
  const f = q.trim().toLowerCase()
  const sec = k => ({ open: !folded[k], onToggle: () => setFolded(x => ({ ...x, [k]: !x[k] })) })
  return (
    <section className="projects" aria-label={t('Proyectos')}>
      <div className="bar">
        <button className="solid" onClick={onBrowse}><Icon name="folder" size={14} /> Browse</button>
        <button className="ghost" onClick={onClone}>Clone</button>
        <button className="ghost" onClick={onInit}>Init</button>
      </div>
      <input ref={search} aria-label={t('Buscar repositorios')} placeholder={t('Buscar repositorios')} value={q} onChange={e => setQ(e.target.value)} />
      <Section recent={recent.slice(0, 5)} q={f} {...sec('recent')} onOpen={onOpen} />
      {workspaces.map(w => <Section key={w} workspace={w} q={f} {...sec(w)} onOpen={onOpen} onRemove={() => onRemoveWorkspace(w)} />)}
    </section>
  )
}
