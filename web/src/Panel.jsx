import { useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import Icon from './Icons.jsx'
import { t } from './i18n.js'
import { useUI } from './ui.jsx'
import { opLabel } from './Conflicts.jsx'

const KIND = { M: ['pencil', 'mod'], A: ['plus', 'add'], '?': ['plus', 'add'], D: ['minus', 'del'], R: ['arrow', 'ren'], C: ['plus', 'add'] }
const byDir = list => { // files grouped by folder, folders sorted
  const m = new Map()
  for (const c of list) { const p = c.path ?? c, d = p.slice(0, Math.max(p.lastIndexOf('/'), 0)); if (!m.has(d)) m.set(d, []); m.get(d).push(c) }
  return [...m].sort(([a], [b]) => a.localeCompare(b))
}
const Dir = ({ d }) => d && <div className="dirhead"><Icon name="folder" size={12} />{d}</div>
const LABEL = { M: 'modified', A: 'added', '?': 'added', D: 'deleted', R: 'renamed', C: 'copied' }

function Path({ path, nameOnly }) {
  const i = nameOnly ? -1 : path.lastIndexOf('/')
  // the folder shrinks first (with an ellipsis); the file name is what you came to read
  return <span className="path" title={path}>{i >= 0 && <span className="dir">{path.slice(0, i + 1)}</span>}<span className="name">{path.slice(path.lastIndexOf('/') + 1)}</span></span>
}

function File({ status, path, onOpen, action, extra, nameOnly }) {
  const [icon, kind] = KIND[status] || KIND.M
  return (
    <div className="file" tabIndex={0} onClick={onOpen} onKeyDown={e => e.key === 'Enter' && e.target === e.currentTarget && onOpen()}>
      <i className={'fi ' + kind}><Icon name={icon} size={14} /></i>
      <Path path={path} nameOnly={nameOnly} />
      {extra && <button className="pillbtn outline red" aria-label={extra.label} title={extra.label} onClick={e => { e.stopPropagation(); extra.run() }}><Icon name="trash" size={12} /></button>}
      {action && <button className={'pillbtn ' + action.tone} onClick={e => { e.stopPropagation(); action.run() }}>{action.label}</button>}
    </div>
  )
}

function CommitView({ repo, sha, rewordFor, onReword, busy, onOpenDiff, pending, onWip }) {
  const [info, setInfo] = useState(null)
  const [edit, setEdit] = useState(null) // {summary, description} while the message is being reworded
  const [all, setAll] = useState(null) // every file of the commit, loaded on demand
  const [tree, setTree] = useState(false)
  useEffect(() => {
    let live = true
    setInfo(null); setAll(null); setEdit(null)
    api('GET', 'commitinfo', { repo, sha }).then(i => live && setInfo(i), () => {})
    return () => { live = false }
  }, [repo, sha])
  const startEdit = () => setEdit({ summary: info.subject, description: info.description })
  useEffect(() => { if (info && rewordFor === info.sha && info.unpushed) startEdit() }, [info, rewordFor]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!info) return <div className="hint">{t('Cargando…')}</div>

  const shown = all ? all.map(path => ({ path })) : info.files
  const counts = {}
  info.files.forEach(f => { const k = LABEL[f.status] || 'modified'; counts[k] = (counts[k] || 0) + 1 })
  return (
    <>
      {pending > 0 && ( // looking at an old commit while the working directory has changes: one click takes you back to them
        <div className="announce" role="status">
          <span>{pending} file change{pending === 1 ? '' : 's'} in working directory</span>
          <button type="button" onClick={onWip}>{t('Ver cambios')}</button>
        </div>
      )}
      <div className="commit-head"><span>commit:</span> <code>{info.sha.slice(0, 6)}</code>
        {info.unpushed && !edit && <button type="button" className="sm" onClick={startEdit} title={t('Editar el mensaje de este commit (aún no está en el remoto)')}><Icon name="pencil" size={12} /> Reword</button>}
      </div>
      {edit ? (
        <>
          <div className="msg-card reword">
            <input aria-label={t('Resumen del commit')} value={edit.summary} autoFocus onChange={e => setEdit({ ...edit, summary: e.target.value })} />
            <textarea aria-label={t('Descripción del commit')} placeholder={t('Descripción')} value={edit.description} onChange={e => setEdit({ ...edit, description: e.target.value })} />
          </div>
          {info.after > 0 && <p className="reword-note">{t(info.after === 1 ? 'Cambiar el mensaje de este commit hará un rebase de {n} commit.' : 'Cambiar el mensaje de este commit hará un rebase de {n} commits.', { n: info.after })}</p>}
          <div className="reword-acts">
            <button type="button" className="pillbtn green" disabled={busy || !edit.summary.trim()} onClick={() => onReword(info.sha, edit.summary.trim() + (edit.description.trim() ? '\n\n' + edit.description.trim() : ''))}>{t('Actualizar mensaje')}</button>
            <button type="button" className="pillbtn outline red" onClick={() => setEdit(null)}>{t('Cancelar reword')}</button>
          </div>
        </>
      ) : (
        <div className={'msg-card' + (info.unpushed ? ' editable' : '')} {...(info.unpushed ? { role: 'button', tabIndex: 0, title: t('Clic para editar el mensaje'), onClick: startEdit, onKeyDown: e => e.key === 'Enter' && startEdit() } : {})}>
          <b>{info.subject}</b>
          {info.description && <p>{info.description}</p>}
        </div>
      )}
      <div className="author">
        <span className="avatar">{info.author[0]?.toUpperCase()}{info.avatar && <img src={info.avatar} alt="" onError={e => { e.currentTarget.style.display = 'none' }} />}</span>
        <div>
          <div className="name">{info.author}</div>
          <div className="dim">authored {new Date(info.time * 1000).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' })}</div>
        </div>
        {info.parents[0] && <div className="parent dim">parent: <code>{info.parents[0].slice(0, 6)}</code></div>}
      </div>
      <div className="summary">{Object.entries(counts).map(([k, n]) => <span key={k}>{n} {k}</span>)}</div>
      <div className="seg" role="group" aria-label={t('Archivos del commit')}>
        <button className={'sm' + (!all ? ' on' : '')} onClick={() => setAll(null)}>{t('Cambiados')}</button>
        <button className={'sm' + (all ? ' on' : '')} onClick={() => api('GET', 'ls', { repo, sha }).then(setAll, () => {})}>{t('Todos')}</button>
        <button className={'sm' + (tree ? ' on' : '')} aria-pressed={tree} onClick={() => setTree(v => !v)}>{t('Árbol')}</button>
      </div>
      <div className="files box">
        {(tree ? byDir(shown) : [['', shown]]).map(([d, fs]) => (
          <div key={d}><Dir d={tree && d} />{fs.map(f => <File key={f.path} status={f.status || 'M'} path={f.path} nameOnly={tree} onOpen={() => onOpenDiff({ title: f.path, sha, file: f.path, ...(all ? { mode: 'blame' } : {}) })} />)}</div>
        ))}
      </div>
    </>
  )
}

export default function Panel({ op, onOpContinue, onOpAbort, identity, repo, branch, changes, selected, act, busy, onOpenDiff, onOpenConflicts, onWip, rewordFor, onReword }) {
  const { confirm } = useUI()
  const [summary, setSummary] = useState('')
  const [description, setDescription] = useState('')
  const [amend, setAmend] = useState(false)
  const [tree, setTree] = useState(false) // changed files grouped by folder
  const [pushAfter, setPushAfter] = useState(false)
  const [open, setOpen] = useState({ unstaged: true, staged: true }) // each list can be folded
  // merge / rebase in progress: the panel shows the files to resolve, the resolved ones and the message of the merge commit
  const [info, setInfo] = useState({ message: '', resolved: [] })
  const [opSum, setOpSum] = useState(''), [opDesc, setOpDesc] = useState('')
  const typed = useRef(false)
  useEffect(() => { typed.current = false }, [op?.op, repo])
  useEffect(() => {
    if (!op?.op) return
    let live = true
    api('GET', 'op/info', { repo }).then(i => {
      if (!live) return
      setInfo(i)
      if (!typed.current) { const [first, ...rest] = i.message.split('\n'); setOpSum(first || ''); setOpDesc(rest.join('\n').trim()) }
    }, () => {})
    return () => { live = false }
  }, [op?.op, op?.conflicts, repo])

  // amending starts from the last commit's message
  const toggleAmend = async on => {
    setAmend(on)
    if (!on) { setSummary(''); setDescription(''); return }
    try {
      const head = await api('GET', 'commitinfo', { repo, sha: 'HEAD' })
      setSummary(head.subject); setDescription(head.description)
    } catch { setAmend(false) }
  }
  const discard = async paths => {
    if (await confirm(t('Descartar cambios'), t('Se perderán los cambios sin guardar de {what}. No se puede deshacer.', { what: paths.length === 1 ? paths[0] : t('{n} archivos', { n: paths.length }) }), { ok: t('Descartar'), danger: true })) act('discard', { files: paths })
  }

  if (selected !== 'wip') return <section className="panel"><CommitView repo={repo} sha={selected} rewordFor={rewordFor} onReword={onReword} busy={busy} onOpenDiff={onOpenDiff} pending={changes.length} onWip={onWip} /></section>

  // unmerged paths (both sides touched) are neither staged nor unstaged: they get their own list
  const isConflict = c => ['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'].includes(c.x + c.y)
  const conflicted = changes.filter(isConflict)
  const unstaged = changes.filter(c => !isConflict(c) && c.y !== ' ')
  const staged = changes.filter(c => !isConflict(c) && c.x !== ' ' && c.x !== '?')
  const canCommit = (staged.length || amend) && summary.trim() && !busy
  const commit = () => act('commit', { message: summary.trim(), description, amend }).then(ok => { if (ok) { setSummary(''); setDescription(''); setAmend(false); if (pushAfter) act('push') } })

  if (op?.op) {
    const left = op.conflicts, merge = op.op === 'merge'
    const message = opSum.trim() + (opDesc.trim() ? '\n\n' + opDesc.trim() : '')
    const files = (title, list, status, open) => (
      <div className="group">
        <div className="group-head"><span>{title} <span className="count">({list.length})</span></span></div>
        <div className="files box">
          {list.map(p => <File key={p} status={status} path={p} onOpen={() => open(p)} />)}
          {!list.length && <div className="hint">{t('Sin archivos')}</div>}
        </div>
      </div>
    )
    return (
      <section className="panel wd opmode">
        <div className="wd-head"><Icon name="alert" size={14} /> {opLabel(op)} <span className="pill outline-green">{branch}</span></div>
        <div className="wd-lists">
          {files(t('Archivos con conflictos'), conflicted.map(c => c.path), 'D', p => onOpenConflicts(p))}
          {files(t('Archivos resueltos'), info.resolved, 'M', p => onOpenDiff({ title: p, file: p, staged: true }))}
        </div>
        <div className="commit-box">
          {merge && (
            <div className="msgbox">
              <div className="field">
                <input placeholder={t('Resumen del commit')} aria-label={t('Resumen del commit')} value={opSum} onChange={e => { typed.current = true; setOpSum(e.target.value) }} />
                <span className={'counter' + (opSum.length > 72 ? ' over' : '')}>{72 - opSum.length}</span>
              </div>
              <textarea placeholder={t('Descripción')} aria-label={t('Descripción')} value={opDesc} onChange={e => { typed.current = true; setOpDesc(e.target.value) }} />
            </div>
          )}
          <div className="op-actions">
            <button className={'primary' + (!left ? ' ready' : '')} disabled={left > 0 || busy || (merge && !opSum.trim())} onClick={() => onOpContinue(merge && message !== info.message ? message : undefined)}>
              <Icon name="commit" size={16} />{merge ? t('Commit y Merge') : t('Continuar')}
            </button>
            <button className="abort" disabled={busy} onClick={onOpAbort}>{merge ? t('Abortar merge') : t('Abortar')}</button>
          </div>
          {left > 0 && <div className="hint">{t('Resuelve los {n} archivo(s) con conflictos para continuar.', { n: left })}</div>}
        </div>
      </section>
    )
  }

  const section = (title, list, stagedList) => {
    const key = stagedList ? 'staged' : 'unstaged', isOpen = open[key]
    return (
    <div className={'group' + (isOpen ? '' : ' folded')}>
      <div className="group-head">
        <button type="button" className="fold" aria-expanded={isOpen} onClick={() => setOpen(o => ({ ...o, [key]: !o[key] }))}>
          <Icon name="chevron" size={12} />{t(title)} <span className="count">({list.length})</span>
        </button>
        <button className={'pillbtn outline ' + (stagedList ? 'red' : 'green')} disabled={!list.length || busy}
          onClick={() => act(stagedList ? 'unstage' : 'stage', { files: list.map(c => c.path) })}>
          {t(stagedList ? 'Quitar todo' : 'Preparar todo')}
        </button>
      </div>
      {isOpen && <div className="files box">
        {(tree ? byDir(list) : [['', list]]).map(([d, cs]) => (
          <div key={d}><Dir d={tree && d} />{cs.map(c => {
            const untracked = c.x === '?'
            return (
              <File key={c.path} status={stagedList ? c.x : untracked ? '?' : c.y} path={c.path} nameOnly={tree}
                onOpen={() => onOpenDiff({ title: c.path, file: c.path, staged: stagedList, untracked })}
                extra={stagedList ? null : { label: t('Descartar cambios'), run: () => discard([c.path]) }}
                action={{ tone: stagedList ? 'red' : 'green', label: t(stagedList ? 'Quitar' : 'Preparar'), run: () => act(stagedList ? 'unstage' : 'stage', { files: [c.path] }) }} />
            )
          })}</div>
        ))}
        {!list.length && <div className="hint">{t('Sin archivos')}</div>}
      </div>}
    </div>
    )
  }

  return (
    <section className="panel wd">
      <div className="wd-head">{t(changes.length === 1 ? '{n} cambio en' : '{n} cambios en', { n: changes.length })} <span className="pill outline-green">{branch}</span>
        <span className="seg" role="group" aria-label={t('Vista de archivos')}><button className={'sm' + (!tree ? ' on' : '')} onClick={() => setTree(false)}>{t('Ruta')}</button><button className={'sm' + (tree ? ' on' : '')} onClick={() => setTree(true)}>{t('Árbol')}</button></span></div>
      <div className="wd-lists">
        {section(t('Sin preparar'), unstaged, false)}
        {section(t('Preparados'), staged, true)}
      </div>
      <div className="commit-box">
        <label className="check"><input type="checkbox" checked={amend} onChange={e => toggleAmend(e.target.checked)} /> {t('Corregir el último commit')}</label>
        <div className="who dim" title={t('El autor sale de la configuración de este repositorio (Preferencias > Perfiles)')}>{identity?.name || identity?.email ? t('Confirmarás como {who}', { who: `${identity.name || '?'} <${identity.email || '?'}>` }) : t('Sin autor en este repo: se usa la identidad global de git')}</div>
        <div className="msgbox">
          <div className="field">
            <input placeholder={t('Resumen del commit')} aria-label={t('Resumen del commit')} value={summary} onChange={e => setSummary(e.target.value)} />
            <span className={'counter' + (summary.length > 72 ? ' over' : '')}>{72 - summary.length}</span>
          </div>
          <textarea placeholder={t('Descripción')} aria-label={t('Descripción')} value={description} onChange={e => setDescription(e.target.value)} />
        </div>
        <label className="check"><input type="checkbox" checked={pushAfter} onChange={e => setPushAfter(e.target.checked)} /> {t('Subir después de confirmar')}</label>
        <button className={'primary' + (canCommit ? ' ready' : '')} disabled={!canCommit} onClick={commit}>
          <Icon name="commit" size={16} />
          {amend && summary.trim() ? t('Corregir último commit') : !staged.length ? t('Prepara cambios para confirmar') : !summary.trim() ? t('Escribe un resumen para confirmar') : t(staged.length === 1 ? 'Confirmar {n} archivo' : 'Confirmar {n} archivos', { n: staged.length })}
        </button>
      </div>
    </section>
  )
}
