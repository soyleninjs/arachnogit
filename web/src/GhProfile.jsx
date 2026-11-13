import { useEffect, useState } from 'react'
import { api } from './api.js'
import { t } from './i18n.js'
import { Avatar } from './avatars.jsx'
import Icon from './Icons.jsx'

// Popover under the profile button: pick the profile this repository commits with and see its commit signature. GitHub accounts live in Preferences.
export default function GhProfile({ profiles, repo, current, onPick, onManage, onClose }) {
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const k = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); open ? setOpen(false) : onClose() } }
    window.addEventListener('keydown', k, true)
    return () => window.removeEventListener('keydown', k, true)
  }, [onClose, open])
  const p = profiles.find(x => x.id === current)
  const [grav, setGrav] = useState('')
  useEffect(() => { setGrav(''); if (p?.authorEmail) api('GET', 'avatar', { email: p.authorEmail }).then(r => setGrav(r.url || ''), () => {}) }, [p?.authorEmail])
  const pick = async id => { setBusy(true); try { await onPick(id) } finally { setBusy(false) } }
  return (
    <div className="overlay pop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal ghprofile" role="dialog" aria-modal="true" aria-labelledby="ghp-title">
        <h3 id="ghp-title">{t('Perfil actual')}</h3>
        {!repo ? <p className="dim">{t('Abre un repositorio para elegir con qué perfil haces commits.')}</p> : profiles.length ? (
          <div className="ghp-pick">
            <button type="button" className="ghp-trigger" aria-label={t('Perfil activo')} aria-haspopup="listbox" aria-expanded={open} disabled={busy} onClick={() => setOpen(o => !o)}>
              <Avatar id={p?.avatar} src={p?.gravatarUrl} size={28} /><span>{p?.name || t('Sin perfil')}</span><Icon name="down" size={16} />
            </button>
            {open && (
              <div className="ghp-list" role="listbox" aria-label={t('Perfiles')}>
                {profiles.map(x => (
                  <button type="button" key={x.id} role="option" aria-selected={x.id === current} className={x.id === current ? 'on' : ''} onClick={() => { setOpen(false); pick(x.id) }}>
                    <Avatar id={x.avatar} src={x.gravatarUrl} size={28} /><span>{x.name}</span>{x.id === current && <span className="ghp-check">✓</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : <p className="dim">{t('Sin perfiles todavía.')}</p>}
        {p && (
          <div className="ghp-sig">
            <h4>{t('Firma de commits')}</h4>
            <Avatar id="gravatar" src={grav || p.gravatarUrl} size={44} />
            <div className="ghp-who"><b>{p.authorName}</b><span className="dim">{p.authorEmail}</span></div>
          </div>
        )}
        <div className="modal-actions">
          <button type="button" onClick={onManage}>{t('Administrar perfiles')}</button>
          <button type="button" className="primary" onClick={onClose}>{t('Listo')}</button>
        </div>
      </div>
    </div>
  )
}
