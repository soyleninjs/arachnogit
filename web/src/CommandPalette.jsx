import { useEffect, useMemo, useRef, useState } from 'react'
import { t } from './i18n.js'

// items: [{ label, hint?, run }]. Every word typed must appear in the label.
export default function CommandPalette({ items, onClose }) {
  const [q, setQ] = useState('')
  const [i, setI] = useState(0)
  const list = useRef()
  const match = text => {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean)
    return items.filter(it => words.every(w => it.label.toLowerCase().includes(w))).slice(0, 50)
  }
  const shown = useMemo(() => match(q), [q, items]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => setI(0), [q])
  useEffect(() => { list.current?.children[i]?.scrollIntoView({ block: 'nearest' }) }, [i])

  const key = e => {
    if (e.key === 'Escape') onClose()
    else if (e.key === 'ArrowDown') { e.preventDefault(); setI(n => Math.min(n + 1, shown.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setI(n => Math.max(n - 1, 0)) }
    else if (e.key === 'Enter') { // matched against what is typed right now, not the last render: Enter can arrive before React re-renders
      const v = e.currentTarget.value
      const pick = match(v)[v === q ? i : 0] // typed text not rendered yet: the selection index is stale too, take the first hit
      if (pick) { onClose(); pick.run() }
    }
  }
  return (
    <div className="overlay top" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal palette" role="dialog" aria-modal="true" aria-label={t('Paleta de comandos')}>
        <input autoFocus placeholder={t('Escribe un comando o el nombre de una rama…')} aria-label={t('Comando')} value={q} onChange={e => setQ(e.target.value)} onKeyDown={key} />
        <div className="palette-list" role="listbox" ref={list}>
          {shown.map((it, n) => (
            <div key={it.label} role="option" aria-selected={n === i} className={'palette-row' + (n === i ? ' sel' : '')}
              onMouseEnter={() => setI(n)} onClick={() => { onClose(); it.run() }}>
              <span>{it.label}</span>{it.hint && <span className="dim">{it.hint}</span>}
            </div>
          ))}
          {!shown.length && <div className="hint">{t('Sin coincidencias')}</div>}
        </div>
      </div>
    </div>
  )
}
