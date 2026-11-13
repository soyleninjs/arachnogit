import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { t as tr } from './i18n.js'

const UI = createContext()
export const useUI = () => useContext(UI)

const MAX_TOASTS = 5

function Toast({ t, onClose }) {
  const [hover, setHover] = useState(false)
  useEffect(() => { // timer only runs while the pointer is away; leaving restarts it
    if (hover) return
    const id = setTimeout(onClose, t.kind === 'error' ? 8000 : 4000)
    return () => clearTimeout(id)
  }, [hover])
  return (
    <div className={'toast ' + t.kind} onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <span className="toast-msg">{t.msg}</span>
      <button className="toast-x" onClick={onClose} aria-label={tr('Cerrar')}>×</button>
    </div>
  )
}

function Modal({ dialog, onDone }) {
  const [values, setValues] = useState(() => Object.fromEntries((dialog.fields || []).map(f => [f.name, f.value ?? ''])))
  const first = useRef()
  useEffect(() => { first.current?.focus(); first.current?.select?.() }, [])
  useEffect(() => {
    const key = e => e.key === 'Escape' && onDone(null)
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [onDone])

  const fields = dialog.fields || []
  const valid = fields.every(f => values[f.name].trim())
  const submit = e => {
    e.preventDefault()
    if (valid) onDone(fields.length ? Object.fromEntries(fields.map(f => [f.name, values[f.name].trim()])) : true)
  }
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onDone(null)}>
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby="dlg-title" onSubmit={submit}>
        <h3 id="dlg-title">{tr(dialog.title)}</h3>
        {dialog.message && <p>{tr(dialog.message)}</p>}
        {fields.map((f, i) => (
          <label key={f.name}>
            {tr(f.label)}
            {f.multiline
              ? <textarea ref={i ? undefined : first} value={values[f.name]} onChange={e => setValues({ ...values, [f.name]: e.target.value })} />
              : <input ref={i ? undefined : first} value={values[f.name]} onChange={e => setValues({ ...values, [f.name]: e.target.value })} />}
          </label>
        ))}
        <div className={'modal-actions' + (dialog.alt ? ' split' : '')}>
          <button type="button" onClick={() => onDone(null)}>{tr('Cancelar')}</button>
          {dialog.alt && <button type="button" className="danger" onClick={() => onDone({ alt: true })}>{tr(dialog.alt)}</button>}
          <button type="submit" className={'primary' + (dialog.danger ? ' danger' : '')} disabled={!valid} autoFocus={!fields.length}>{tr(dialog.ok || 'Aceptar')}</button>
        </div>
      </form>
    </div>
  )
}

export function UIProvider({ children }) {
  const [toasts, setToasts] = useState([])
  const [dialog, setDialog] = useState(null)
  const id = useRef(0)
  const resolver = useRef()

  const toast = useCallback((msg, kind = 'info') =>
    setToasts(t => [...t, { id: ++id.current, msg, kind }].slice(-MAX_TOASTS)), [])
  const close = useCallback(i => setToasts(t => t.filter(x => x.id !== i)), [])

  // both resolve with null/false on cancel, so callers can just `if (!r) return`
  const open = useCallback(d => new Promise(res => { resolver.current = res; setDialog(d) }), [])
  const done = useCallback(v => { setDialog(null); resolver.current?.(v) }, [])
  const ask = useCallback((title, fields, ok) => open({ title, fields, ok }), [open])
  // like ask, plus a second action (no field required) that resolves { alt: true }
  const choose = useCallback((title, message, fields, ok, alt) => open({ title, message, fields, ok, alt }), [open])
  const confirm = useCallback((title, message, { ok = 'Confirmar', danger = false } = {}) =>
    open({ title, message, ok, danger }).then(Boolean), [open])

  return (
    <UI.Provider value={{ toast, ask, confirm, choose }}>
      {children}
      {dialog && <Modal dialog={dialog} onDone={done} />}
      <div className="toasts">
        {toasts.map(t => <Toast key={t.id} t={t} onClose={() => close(t.id)} />)}
      </div>
    </UI.Provider>
  )
}
