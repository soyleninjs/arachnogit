import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { t } from './i18n.js'

// GitHub accounts behind `gh` (access to repos, issues, PRs): switch, sign out, add another (gh prints a code, the browser opens on its own).
export default function GhAccounts() {
  const [info, setInfo] = useState({})
  const [flow, setFlow] = useState(null) // { code, url } while gh waits for the browser
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  const load = useCallback(() => api('GET', 'gh/user').then(setInfo, () => setInfo({})), [])
  useEffect(() => {
    alive.current = true; load()
    return () => { alive.current = false; api('POST', 'gh/login/cancel').catch(() => {}) }
  }, [load])

  const act = async fn => { setErr(''); setBusy(true); try { await fn(); await load() } catch (e) { setErr(e.message.split('\n')[0]) } finally { alive.current && setBusy(false) } }
  const login = () => act(async () => {
    const f = await api('POST', 'gh/login/start')
    setFlow(f); window.open(f.url, '_blank') // the app opens the GitHub page itself (electron hands https links to the browser)
    for (;;) {
      await new Promise(r => setTimeout(r, 2000))
      if (!alive.current) return
      const p = await api('GET', 'gh/login/poll')
      if (p.status === 'done') { setFlow(null); return }
      if (p.status === 'error') { setFlow(null); throw new Error(p.error || t('No se pudo iniciar sesión')) }
    }
  })
  const u = info.user, accounts = info.accounts || []
  return (
    <div className="ghacc">
      <div className="prof-head">
        <p className="dim">{t('Las cuentas con las que accedes a repositorios, issues y pull requests. La cuenta activa es la que usa la app.')}</p>
        <button type="button" className="primary" disabled={busy} onClick={login}>+ {u ? t('Agregar otra cuenta') : t('Iniciar sesión')}</button>
      </div>
      {!u && !accounts.length && <p>{t('GitHub CLI no tiene una sesión iniciada.')}</p>}
      <div className="ghacc-list" role="list" aria-label={t('Cuentas de gh')}>
        {accounts.map(a => {
          const me = a.active && u?.login === a.login ? u : null
          return (
            <div key={a.login} className={'ghacc-row' + (a.active ? ' on' : '')} role="listitem">
              <span className="avatar">{a.login[0].toUpperCase()}<img src={me?.avatar || `https://github.com/${a.login}.png?size=80`} alt="" onError={e => { e.currentTarget.style.display = 'none' }} /></span>
              <div className="ghacc-who">
                <b>{me?.name || a.login}</b>
                <a href={`https://github.com/${a.login}`} target="_blank" rel="noopener noreferrer">@{a.login}</a>
              </div>
              {a.active ? <span className="pill">{t('activa')}</span> : <button type="button" className="sm" disabled={busy} aria-label={t('Usar la cuenta {login}', { login: a.login })} onClick={() => act(() => api('POST', 'gh/switch', { login: a.login }))}>{t('Usar esta')}</button>}
              <button type="button" className="sm" disabled={busy} aria-label={t('Cerrar sesión de {login}', { login: a.login })} onClick={() => act(() => api('POST', 'gh/logout', { login: a.login }))}>{t('Cerrar sesión')}</button>
            </div>
          )
        })}
      </div>
      {flow && <div className="device"><p>{t('Escribe este código en {url}:', { url: flow.url })}</p><code className="code" aria-label={t('Código de autorización')}>{flow.code}</code><p className="dim">{t('Esperando la autorización en el navegador…')}</p></div>}
      {err && <p role="alert" className="error">{err}</p>}
    </div>
  )
}
