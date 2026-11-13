import { useEffect, useLayoutEffect, useRef, useState } from 'react'

// items: [{label, run, danger?} | {label, items: [...]} (submenu on hover) | {sep: true}]
function Sub({ it, onClose }) {
  const [at, setAt] = useState(null)
  const sub = useRef()
  useLayoutEffect(() => { // open to the right of the row, or to the left when it would leave the window
    if (!at || !sub.current) return
    const r = sub.current.getBoundingClientRect()
    if (at.right + r.width > innerWidth - 8) sub.current.style.left = Math.max(8, at.left - r.width) + 'px'
    if (r.bottom > innerHeight - 8) sub.current.style.top = Math.max(8, innerHeight - r.height - 8) + 'px'
  }, [at])
  return (
    <div className={'mi has-sub' + (it.danger ? ' danger' : '')} aria-haspopup="menu" aria-expanded={!!at}
      onMouseEnter={e => setAt(e.currentTarget.getBoundingClientRect())} onMouseLeave={() => setAt(null)}>
      {it.label}<span className="mi-arrow" aria-hidden>›</span>
      {at && <div className="menu sub" role="menu" ref={sub} style={{ left: at.right - 4, top: at.top - 4 }}>
        {it.items.map((s, i) => <div key={i} role="menuitem" className={'mi' + (s.danger ? ' danger' : '')} onClick={e => { e.stopPropagation(); onClose(); s.run() }}>{s.label}</div>)}
      </div>}
    </div>
  )
}

export default function ContextMenu({ x, y, items, onClose }) {
  const box = useRef()

  useLayoutEffect(() => { // keep the menu inside the viewport
    const r = box.current.getBoundingClientRect()
    box.current.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px'
    box.current.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px'
  }, [x, y])

  useEffect(() => {
    // pointerdown (not contextmenu) so the event that opened the menu can't close it
    const out = e => !box.current.contains(e.target) && onClose()
    const key = e => e.key === 'Escape' && onClose()
    addEventListener('pointerdown', out)
    addEventListener('keydown', key)
    addEventListener('blur', onClose)
    addEventListener('resize', onClose)
    return () => {
      removeEventListener('pointerdown', out)
      removeEventListener('keydown', key)
      removeEventListener('blur', onClose)
      removeEventListener('resize', onClose)
    }
  }, [onClose])

  return (
    <div className="menu" ref={box} style={{ left: x, top: y }} onContextMenu={e => e.preventDefault()}>
      {items.map((it, i) =>
        it.sep ? <hr key={i} /> : it.items ? <Sub key={i} it={it} onClose={onClose} /> : (
          <div key={i} className={'mi' + (it.danger ? ' danger' : '')} onClick={() => { onClose(); it.run() }}>{it.label}</div>
        ))}
    </div>
  )
}
