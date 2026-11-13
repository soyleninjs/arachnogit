import { useEffect, useState } from 'react'
import { api } from './api.js'
import { t } from './i18n.js'

const ACTIONS = [['pick', 'Mantener'], ['reword', 'Renombrar'], ['squash', 'Unir al anterior'], ['fixup', 'Unir sin mensaje'], ['drop', 'Descartar']]

// Edit the plan of an interactive rebase: per commit an action, and up/down to reorder. Newest commit on top, like the graph.
export default function RebaseEditor({ repo, base, onRun, onClose }) {
  const [rows, setRows] = useState(null) // newest first
  const [err, setErr] = useState('')
  useEffect(() => {
    api('GET', 'rebase/plan', { repo, base }).then(p => setRows(p.reverse().map(c => ({ ...c, action: 'pick', message: c.subject })))).catch(e => setErr(e.message))
  }, [repo, base])
  useEffect(() => {
    const k = e => e.key === 'Escape' && onClose()
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onClose])

  const set = (i, patch) => setRows(r => r.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const move = (i, d) => setRows(r => { const n = [...r]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n })
  const todo = rows && [...rows].reverse().map(({ action, sha, message }) => ({ action, sha, message }))
  const oldestKept = todo?.find(t => t.action !== 'drop')
  const valid = todo && todo.some(t => t.action !== 'drop') && !['squash', 'fixup'].includes(oldestKept.action) && todo.every(t => t.action !== 'reword' || t.message.trim())
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal rebase" role="dialog" aria-modal="true" aria-labelledby="rb-title">
        <h3 id="rb-title">{t('Rebase interactivo')}</h3>
        <p>{t('Sobre {base}. Arriba el commit más nuevo; los cambios se aplican de abajo hacia arriba.', { base })}</p>
        {err && <p role="alert">{err}</p>}
        {rows && !rows.length && <p>{t('No hay commits propios sobre {base}.', { base })}</p>}
        <div className="rb-list">
          {rows?.map((r, i) => (
            <div key={r.sha} className={'rb-row' + (r.action === 'drop' ? ' drop' : '')}>
              <select aria-label={t('Acción para {subject}', { subject: r.subject })} value={r.action} onChange={e => set(i, { action: e.target.value })}>
                {ACTIONS.map(([v, l]) => <option key={v} value={v}>{t(l)}</option>)}
              </select>
              <code>{r.sha.slice(0, 7)}</code>
              {r.action === 'reword'
                ? <input aria-label={t('Nuevo mensaje')} value={r.message} onChange={e => set(i, { message: e.target.value })} />
                : <span className="rb-subj">{r.subject}</span>}
              <button type="button" aria-label={t('Subir')} disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
              <button type="button" aria-label={t('Bajar')} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>↓</button>
            </div>
          ))}
        </div>
        {valid === false && rows?.length > 0 && <p className="dim">{t('El commit más antiguo no puede unirse a otro, y debe quedar al menos uno.')}</p>}
        <div className="modal-actions">
          <button type="button" onClick={onClose}>{t('Cancelar')}</button>
          <button type="button" className="primary" disabled={!valid} onClick={() => onRun(base, todo)}>{t('Aplicar')}</button>
        </div>
      </div>
    </div>
  )
}
