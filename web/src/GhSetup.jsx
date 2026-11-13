import { useEffect } from 'react'
import { t } from './i18n.js'

// Shown when `gh` is not installed (GH_MISSING) or has no login (GH_NOAUTH).
const INFO = {
  GH_MISSING: { title: 'Instala GitHub CLI', url: 'https://github.com/cli/cli#installation', link: 'Manual de instalación' },
  GH_NOAUTH: { title: 'Inicia sesión en GitHub CLI', url: 'https://cli.github.com/manual/gh_auth_login', link: 'Manual de gh auth login' },
}

export default function GhSetup({ code, onClose }) {
  const i = INFO[code]
  useEffect(() => {
    const k = e => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="gh-title">
        <h3 id="gh-title">{t(i.title)}</h3>
        {code === 'GH_MISSING'
          ? <p>{t('Arachnogit usa GitHub CLI (gh) para los issues, pull requests y Actions de tus repositorios. Instálalo y vuelve a abrir la app.')}</p>
          : <><p>{t('GitHub CLI está instalado pero no tiene una sesión iniciada. Ejecuta este comando en una terminal y sigue los pasos:')}</p><p><code>gh auth login</code></p></>}
        <p><a href={i.url} target="_blank" rel="noopener noreferrer">{t(i.link)}</a> <span className="dim">{i.url}</span></p>
        <div className="modal-actions"><button type="button" className="primary" onClick={onClose}>{t('Entendido')}</button></div>
      </div>
    </div>
  )
}
