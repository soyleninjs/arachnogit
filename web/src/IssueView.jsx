import { useEffect, useState } from 'react'
import { api } from './api.js'
import Icon from './Icons.jsx'
import { useUI } from './ui.jsx'
import { getLang, t } from './i18n.js'

const rtf = () => new Intl.RelativeTimeFormat(getLang() === 'es' ? 'es' : 'en', { numeric: 'auto' })
const ago = iso => {
  const s = (new Date(iso) - Date.now()) / 1000
  for (const [u, n] of [['year', 31536000], ['month', 2592000], ['day', 86400], ['hour', 3600], ['minute', 60]]) if (Math.abs(s) >= n) return rtf().format(Math.round(s / n), u)
  return t('hace un momento')
}
const slug = t => t.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)

// a GitHub issue inside the app (through the user's own `gh` login): read it, comment, close/reopen, branch from it
export default function IssueView({ repo, number, act, onClose }) {
  const { toast } = useUI()
  const [issue, setIssue] = useState(null)
  const [error, setError] = useState('')
  const [comment, setComment] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => api('GET', 'issue', { repo, number }).then(setIssue, e => setError(e.message.split('\n')[0]))
  useEffect(() => { load() }, [repo, number]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = e => e.key === 'Escape' && !/^(TEXTAREA|INPUT)$/.test(document.activeElement?.tagName) && onClose()
    addEventListener('keydown', key); return () => removeEventListener('keydown', key)
  }, [onClose])
  const run = async fn => { setBusy(true); try { await fn(); await load() } catch (e) { toast(e.message.split('\n')[0], 'error') } finally { setBusy(false) } }
  const send = () => comment.trim() && run(async () => { await api('POST', 'issue/comment', { repo, number, body: comment }); setComment('') })
  const toggle = () => run(() => api('POST', 'issue/state', { repo, number, close: issue.state === 'OPEN' }))

  if (!issue) return <section className="diffview issueview"><div className="issue-head"><b>GitHub Issue</b><button className="icon-btn" aria-label={t('Cerrar')} onClick={onClose}><Icon name="close" /></button></div><div className="hint">{error || t('Cargando…')}</div></section>
  const open = issue.state === 'OPEN'
  const who = a => a?.login || t('alguien')
  return (
    <section className="diffview issueview" aria-label={t('Issue #{n}', { n: issue.number })}>
      <div className="issue-head">
        <span className="ib"><Icon name="github" size={18} /></span><b>GitHub Issue</b><span className="grow" />
        <a className="icon-btn" href={issue.url} target="_blank" rel="noopener noreferrer" aria-label={t('Abrir en el navegador')} title={t('Abrir en el navegador')}><Icon name="external" /></a>
        <button className="icon-btn" aria-label={t('Cerrar')} onClick={onClose}><Icon name="close" /></button>
      </div>
      <div className="issue-scroll">
        <div className="issue-num">#{issue.number}</div>
        <h2 className="issue-title">{issue.title}</h2>
        <div className="issue-meta"><span className={'issue-state ' + (open ? 'open' : 'closed')}>{open ? t('Abierto') : t('Cerrado')}</span> {t('Creado por')} <b>{who(issue.author)}</b> {ago(issue.createdAt)}{!open && issue.closedAt && <> · {t('cerrado')} {ago(issue.closedAt)}</>}</div>
        <div className="issue-cols">
          <div className="issue-main">
            <h4>{t('Descripción')}</h4>
            <div className="issue-body">{issue.body?.trim() || <i>{t('Sin descripción')}</i>}</div>
            <h4>{t('Comentarios')} <span className="count">{issue.comments.length}</span></h4>
            {issue.comments.map((c, i) => (
              <div key={c.id || i} className="issue-comment">
                <div className="who"><b>{who(c.author)}</b> <span>{ago(c.createdAt)}</span></div>
                <div className="issue-body">{c.body}</div>
              </div>
            ))}
            <textarea aria-label={t('Nuevo comentario')} placeholder={t('Escribe un comentario')} value={comment} onChange={e => setComment(e.target.value)} />
            <div className="issue-actions">
              <button disabled={busy || !comment.trim()} onClick={send}>{t('Comentar')}</button>
            </div>
          </div>
          <div className="issue-side">
            <h4>{t('Estado')}</h4>
            <div className={'issue-status ' + (open ? 'open' : 'closed')}>{open ? t('Abierto') : t('Cerrado')}</div>
            <button disabled={busy} onClick={toggle}>{open ? t('Cerrar issue') : t('Reabrir issue')}</button>
            <h4>{t('Asignados')}</h4>
            {issue.assignees.length ? issue.assignees.map(a => <div key={a.login}>{a.name ? `${a.login} (${a.name})` : a.login}</div>) : <i>{t('Nadie')}</i>}
            <h4>{t('Etiquetas')}</h4>
            <div className="issue-labels">{issue.labels.length ? issue.labels.map(l => <span key={l.name} className="issue-label" style={l.color ? { borderColor: '#' + l.color } : undefined}>{l.name}</span>) : <i>{t('Ninguna')}</i>}</div>
            <h4>{t('Ramas')}</h4>
            <button onClick={() => act('branch', { name: `issue-${issue.number}-${slug(issue.title)}` }).then(ok => ok && onClose())}><Icon name="branch" size={13} /> {t('Crear rama para este issue')}</button>
          </div>
        </div>
      </div>
    </section>
  )
}
