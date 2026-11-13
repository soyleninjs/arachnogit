import { useEffect, useRef, useState } from 'react'
import { api } from './api.js'
import { t } from './i18n.js'

// A git-only console: each line runs as `git <line>` in the repo (no shell), output kept in memory.
export default function Console({ repo, shellOk, onRan, onClose }) {
  const [log, setLog] = useState([]) // [{cmd, out, failed}]
  const [line, setLine] = useState('')
  const [busy, setBusy] = useState(false)
  const [shell, setShell] = useState(false)
  const end = useRef()
  useEffect(() => { end.current?.scrollIntoView?.({ block: 'end' }) }, [log]) // braces: an effect must not return scrollIntoView's value
  const run = async e => {
    e.preventDefault()
    const cmd = line.trim()
    if (!cmd || busy) return
    setLine(''); setBusy(true)
    try {
      const r = await api('POST', 'console', { repo, cmd, shell })
      setLog(l => [...l, { cmd, shell, ...r }])
    } catch (err) { setLog(l => [...l, { cmd, out: err.message, failed: true }]) }
    setBusy(false); onRan?.()
  }
  return (
    <div className="console" role="region" aria-label={t('Consola git')}>
      <div className="console-head"><b>{t('Consola git')}</b><span className="dim">{shell ? 'shell' : t('git <comando>')} {t('en {repo}', { repo: repo.split('/').pop() })}</span>{shellOk && <label className="check"><input type="checkbox" checked={shell} onChange={e => setShell(e.target.checked)} /> Shell</label>}<button className="sm" onClick={onClose} aria-label={t('Cerrar consola')}>×</button></div>
      <div className="console-out">
        {log.map((r, i) => <div key={i}><div className="cmd">$ {r.shell ? '' : 'git '}{r.cmd}</div><pre className={r.failed ? 'err' : ''}>{r.out}</pre></div>)}
        <div ref={end} />
      </div>
      <form onSubmit={run}><span>{shell ? '$' : '$ git'}</span><input autoFocus aria-label={t('Comando git')} value={line} onChange={e => setLine(e.target.value)} placeholder="status, log --oneline -5…" disabled={busy} /></form>
    </div>
  )
}
