import { useEffect, useMemo, useRef, useState } from 'react'
import { COLORS, layout } from './graph/layout.js'
import Icon from './Icons.jsx'
import { t, getLang } from './i18n.js'

const ROW = 32 // 26px row + 3px transparent border top and bottom = 6px between rows
const LANE_W = 28
const AV = 20 // author photo diameter
const KEYS = ['refs', 'graph', 'msg', 'author', 'date', 'sha'] // columns, in their default order
const MIN = { refs: 80, author: 60, date: 80, sha: 50 }
const DEF_W = { refs: 230, author: 110, date: 112, sha: 64 }
const LAYOUT = 'gs-graph-layout' // column order + widths, per machine
const loadLayout = () => {
  try {
    const l = JSON.parse(localStorage.getItem(LAYOUT))
    if (Array.isArray(l?.order) && l.order.length === KEYS.length && KEYS.every(k => l.order.includes(k))) return { order: l.order, w: l.w && typeof l.w === 'object' ? l.w : {} }
  } catch { /* first run or private mode */ }
  return { order: KEYS, w: {} }
}

const refName = r => r.replace('HEAD -> ', '').replace('tag: ', '')
const isTagLabel = r => r.startsWith('tag: ')

const noAvatar = new Set() // urls that failed to load: don't ask again when a row remounts

// deterministic colour + initials for authors without a picture, so every node still carries a face
const hue = s => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) % 360; return h }
const initials = n => (n || '?').split(/[\s._-]+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('') || '?'

// "hace 8 h", "ayer", "hace 5 días"... and the bucket it belongs to (a separator is drawn when the bucket changes)
function age(ts, now) {
  const s = Math.max(0, now / 1000 - ts), h = s / 3600, d = h / 24
  if (h < 1) return [t('hace menos de 1 h'), 'm']
  if (h < 24) return [t('hace {n} h', { n: Math.floor(h) }), 'h' + Math.floor(h)]
  if (d < 2) return [t('ayer'), 'd1']
  if (d < 30) return [t('hace {n} días', { n: Math.floor(d) }), 'd' + Math.floor(d)]
  if (d < 365) return [t(Math.floor(d / 30) === 1 ? 'hace {n} mes' : 'hace {n} meses', { n: Math.floor(d / 30) }), 'M' + Math.floor(d / 30)]
  return [t(Math.floor(d / 365) === 1 ? 'hace {n} año' : 'hace {n} años', { n: Math.floor(d / 365) }), 'y' + Math.floor(d / 365)]
}

export const DEFAULT_COLS = { refs: true, author: false, date: false, sha: false }
const COLS = [['refs', 'Rama / tag'], ['author', 'Autor'], ['date', 'Fecha'], ['sha', 'SHA']]
const loc = () => (getLang() === 'es' ? 'es-MX' : 'en-US')
const fmtDate = ts => new Date(ts * 1000).toLocaleString(loc(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false })

export default function Graph({ avatars = true, hasMore, onMore, loadedCount, cols = DEFAULT_COLS, onCols, commits, refs, onRefMenu, onCheckout, isHidden, dim, onCommitMenu, wip, selected, onSelect, onNearEnd, head, reveal }) {
  const box = useRef()
  const [scroll, setScroll] = useState(0)
  const [height, setHeight] = useState(800)
  const [colsOpen, setColsOpen] = useState(false)
  const [pinned, setPinned] = useState(false) // right-click on a dropdown chip: keep the dropdown open under the menu
  const [drop, setDrop] = useState(null) // {chips, color, x, y}: every branch of a row, floating over it
  const [lay, setLay] = useState(loadLayout)
  const layRef = useRef(lay); layRef.current = lay
  const persist = () => { try { localStorage.setItem(LAYOUT, JSON.stringify(layRef.current)) } catch { /* private mode */ } }
  const ord = k => ({ order: lay.order.indexOf(k) }) // flex order: header and rows share it, so columns can be rearranged
  const [, bump] = useState(0) // re-render a row once its avatar failed to load
  const now = Date.now()
  useEffect(() => { // a pinned dropdown closes on the next left click or Esc, not when the pointer goes to the context menu
    if (!pinned) return
    const off = () => { setPinned(false); setDrop(null) }
    const k = e => e.key === 'Escape' && off()
    const m = e => e.button === 0 && off()
    window.addEventListener('mousedown', m); window.addEventListener('keydown', k)
    return () => { window.removeEventListener('mousedown', m); window.removeEventListener('keydown', k) }
  }, [pinned])
  useEffect(() => { // a click anywhere else (a file in the side panel, say) also dismisses an open dropdown
    if (!drop) return
    const m = e => e.button === 0 && !e.target.closest?.('.chip-drop') && setDrop(null)
    window.addEventListener('mousedown', m)
    return () => window.removeEventListener('mousedown', m)
  }, [drop])
  useEffect(() => { // viewport size drives which rows are rendered
    const ro = new ResizeObserver(() => box.current && setHeight(box.current.clientHeight)) // a callback queued before unmount finds no element
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  const rows = useMemo(() => layout(commits), [commits])
  const maxLane = Math.max(0, ...rows.map(r => Math.max(r.lane, ...r.incoming.flatMap(s => [s.from, s.to]))))
  // graph column: widest = the longest trail of lanes, narrowest = one avatar. Narrowing it squeezes the lanes together, never clips an avatar.
  const GMIN = AV + 16, GMAX = GMIN + maxLane * LANE_W
  const W = k => Math.max(MIN[k], lay.w[k] ?? DEF_W[k])
  const GW = Math.min(GMAX, Math.max(GMIN, lay.w.graph ?? GMAX))
  const step = maxLane ? Math.min(LANE_W, (GW - GMIN) / maxLane) : 0
  const px = lane => GMIN / 2 + lane * step
  const move = (src, dst) => { // drop on a header: the column lands on that side of the target
    const o = lay.order.filter(k => k !== src), right = lay.order.indexOf(src) < lay.order.indexOf(dst)
    o.splice(o.indexOf(dst) + (right ? 1 : 0), 0, src)
    setLay(l => ({ ...l, order: o })); layRef.current = { ...layRef.current, order: o }; persist()
  }
  const resize = (e, k) => {
    e.preventDefault(); e.stopPropagation()
    const x0 = e.clientX, w0 = k === 'graph' ? GW : W(k), lo = k === 'graph' ? GMIN : MIN[k], hi = k === 'graph' ? GMAX : Infinity
    const mv = ev => setLay(l => { const n = { ...l, w: { ...l.w, [k]: Math.min(hi, Math.max(lo, w0 + ev.clientX - x0)) } }; layRef.current = n; return n })
    const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); persist() }
    addEventListener('pointermove', mv); addEventListener('pointerup', up)
  }
  const hcell = (k, label, cls = '') => (
    <span key={k} className={'hc ' + cls} draggable style={{ ...ord(k), ...(k !== 'msg' && { width: k === 'graph' ? GW : W(k) }) }}
      onDragStart={e => e.dataTransfer.setData('text/gs-col', k)}
      onDragOver={e => e.dataTransfer.types.includes('text/gs-col') && e.preventDefault()}
      onDrop={e => { const src = e.dataTransfer.getData('text/gs-col'); if (src && src !== k) move(src, k) }}>
      {t(label)}{k !== 'msg' && <i className="rz" title={t('Arrastra para cambiar el ancho')} onMouseDown={e => e.preventDefault()} onPointerDown={e => resize(e, k)} />}
    </span>
  )
  const items = wip ? [{ wip: true }, ...commits] : commits
  const offset = wip ? 1 : 0
  // clamp: a stale scroll offset (history got shorter) must not push the window past the end
  const top = Math.min(scroll, Math.max(0, items.length * ROW - height))
  const first = Math.max(0, Math.floor(top / ROW) - 5)
  const last = Math.min(items.length, Math.ceil((top + height) / ROW) + 5)

  useEffect(() => { // a branch picked in the sidebar: center its commit
    const i = reveal ? commits.findIndex(c => c.sha === reveal.sha) : -1
    if (i >= 0) box.current.scrollTo({ top: (i + offset) * ROW - box.current.clientHeight / 2, behavior: 'smooth' })
  }, [reveal]) // eslint-disable-line react-hooks/exhaustive-deps

  const findRef = l => refs.find(r => r.name === refName(l) && (r.kind === 'tag') === isTagLabel(l))

  // one chip per branch name: local + origin/<name> merge into a single chip with both icons
  const chipsFor = labels => {
    const m = new Map()
    for (const l of labels) {
      const ref = findRef(l)
      if (!ref) continue
      const tag = ref.kind === 'tag'
      const name = ref.kind === 'remote' ? ref.name.split('/').slice(1).join('/') : ref.name
      const key = (tag ? 't:' : 'b:') + name
      const g = m.get(key) || { key, name, tag, local: false, remote: false, ref }
      if (ref.kind === 'local') { g.local = true; g.ref = ref } else if (ref.kind === 'remote') g.remote = true
      m.set(key, g)
    }
    return [...m.values()].sort((a, b) => !!b.ref.current - !!a.ref.current || a.name.localeCompare(b.name)) // current branch first, then alphabetical: the first one is the chip shown before opening the +N dropdown
  }

  const go = g => !g.tag && !g.ref.current && onCheckout?.(g.ref)
  const chip = (g, color, single) => (
    <i key={g.key} className={'chip' + (isHidden?.(g.ref) ? ' dimmed' : '')} title={g.ref.current ? t('Branch actual') : g.tag ? undefined : t('Doble click: checkout')} style={{ background: color, ...(color === COLORS[0] && { color: '#fff' }) }} /* dark ink on red is 4.33:1, below AA */
      onDoubleClick={e => { e.stopPropagation(); go(g) }}
      onContextMenu={e => { e.preventDefault(); e.stopPropagation(); if (single) setPinned(true); onRefMenu(g.ref, e.clientX, e.clientY) }}>
      {g.ref.current && <Icon name="check" size={11} />}
      <span className="chip-name">{g.name}</span>
      {g.tag ? <Icon name="tag" size={11} /> : <>{g.local && <Icon name="laptop" size={11} />}{g.remote && <Icon name="cloud" size={11} />}</>}
    </i>
  )

  const onScroll = e => {
    setScroll(e.target.scrollTop); setDrop(null)
    if (e.target.scrollTop + e.target.clientHeight > e.target.scrollHeight - 800) onNearEnd()
  }

  return (
    <div className="graph" ref={box} onScroll={onScroll}>
      <div className="graph-head">
        {cols.refs && hcell('refs', 'BRANCH / TAG')}
        {hcell('graph', 'GRAPH')}
        {hcell('msg', 'COMMIT MESSAGE', 'hmsg')}
        {cols.author && hcell('author', 'AUTOR', 'col au')}{cols.date && hcell('date', 'FECHA', 'col dt')}{cols.sha && hcell('sha', 'SHA', 'col sh')}
        <button className="sm gear" aria-label={t('Columnas del grafo')} aria-expanded={colsOpen} title={t('Columnas')} onClick={() => setColsOpen(v => !v)}><Icon name="gear" size={13} /></button>
        {colsOpen && (
          <div className="cols-menu" role="group" aria-label={t('Columnas')} onMouseLeave={() => setColsOpen(false)}>
            {COLS.map(([k, l]) => <label key={k}><input type="checkbox" checked={!!cols[k]} onChange={e => onCols?.({ ...cols, [k]: e.target.checked })} /> {t(l)}</label>)}
            <div className="dim">{t('Gráfico y mensaje siempre visibles')}</div>
          </div>
        )}
      </div>
      <div style={{ height: items.length * ROW + (hasMore ? 44 : 0), position: 'relative' }}>
        {hasMore && <div className="graph-more" style={{ top: items.length * ROW }}><span className="dim">{t('Mostrando {n} commits', { n: loadedCount })}</span><button type="button" className="sm" onClick={onMore}>{t('Cargar más commits')}</button></div>}
        {items.slice(first, last).map((it, k) => {
          const i = first + k
          if (it.wip) {
            return (
              <div key="wip" className={'row wip' + (selected === 'wip' ? ' sel' : '')} style={{ top: i * ROW }} onClick={() => onSelect('wip')}>
                {cols.refs && <span style={{ width: W('refs'), ...ord('refs') }} />}
                <span className="gcell" style={{ width: GW, ...ord('graph') }}>
                  <svg width={GW} height={ROW}><circle cx={px(rows[0]?.lane ?? 0)} cy={ROW / 2} r="6" fill="none" stroke="#abafb4" strokeDasharray="3 2" /></svg>
                </span>
                <span className="msg" style={ord('msg')}>// WIP <b>✎ {wip}</b></span>
              </div>
            )
          }
          const c = it, r = rows[i - offset]
          const chips = chipsFor(c.refs)
          const prev = items[i - 1]
          const [when, bucket] = age(c.time, now)
          const sep = prev && !prev.wip && age(prev.time, now)[1] !== bucket // time separator above this row
          return (
            <div key={c.sha} className={'row' + (selected === c.sha ? ' sel' : '') + (c.ghost ? ' ghost' : '') + (dim?.has(c.sha) ? ' dim' : '') + (c.stash ? ' stash' : '') + (sep ? ' tsep' : '')} data-when={sep ? when : undefined} style={{ top: i * ROW, '--rc': r.color }} onClick={() => onSelect(c.sha)} onContextMenu={e => { e.preventDefault(); onCommitMenu?.(c, e.clientX, e.clientY) }}>
              {cols.refs && <span className="labels" style={{ width: W('refs'), ...ord('refs') }}
                onMouseEnter={chips.length > 1 ? e => { const b = e.currentTarget.getBoundingClientRect(); setDrop({ chips, color: r.color, x: b.left, y: b.top, h: b.height }) } : undefined}>
                {chips.slice(0, 1).map(g => chip(g, r.color))}
                {chips.length > 1 && <i className="chip more">+{chips.length - 1}</i>}
              </span>}
              <span className="gcell" style={{ width: GW, '--x': px(r.lane) + 'px', ...ord('graph') }}>
              <svg width={GW} height={ROW}>
                {r.incoming.map((s, j) => {
                  const x1 = px(s.from), x2 = px(s.to), y1 = -ROW / 2, y2 = ROW / 2
                  return <path key={j} fill="none" stroke={s.color} strokeWidth="2"
                    d={x1 === x2 ? `M${x1} ${y1}V${y2}` : `M${x1} ${y1}C${x1} 0 ${x2} 0 ${x2} ${y2}`} />
                })}
                <circle cx={px(r.lane)} cy={ROW / 2} r="6" style={{ fill: 'var(--color-surface)' }} stroke={r.color} strokeWidth={c.ghost || c.stash ? 2 : 3} strokeDasharray={c.ghost || c.stash ? '3 2' : undefined} />
                {c.sha === head && <circle cx={px(r.lane)} cy={ROW / 2} r="2.5" fill={r.color} />}
              </svg>
              {c.stash ? <span className="av fb stashav" style={{ left: px(r.lane) - AV / 2, borderColor: r.color }} title="Stash"><Icon name="stash" size={11} /></span>
                : avatars && c.avatar && !noAvatar.has(c.avatar)
                  ? <img className="av" src={c.avatar} alt="" loading="lazy" title={c.author} style={{ left: px(r.lane) - AV / 2, borderColor: r.color }}
                      onError={() => { noAvatar.add(c.avatar); bump(n => n + 1) }} />
                  : <span className="av fb" title={c.author} style={{ left: px(r.lane) - AV / 2, borderColor: r.color, background: `hsl(${hue(c.author || '')} 45% 32%)` }}>{initials(c.author)}</span>}
              </span>
              <span className="msg" style={ord('msg')}>{c.subject}{c.conflicts && <span className="cf-note" title={t('Conflictos resueltos en:') + '\n' + c.conflicts.join('\n')}># Conflicts: {c.conflicts.join(', ')}</span>}</span>
              {cols.author && <span className="col au" style={{ width: W('author'), ...ord('author') }} title={c.author}>{c.author}</span>}
              {cols.date && <span className="col dt" style={{ width: W('date'), ...ord('date') }} title={new Date(c.time * 1000).toLocaleString(loc())}>{c.stash ? '' : fmtDate(c.time)}</span>}
              {cols.sha && <code className="col sh" style={{ width: W('sha'), ...ord('sha') }}>{c.stash ? '' : c.sha.slice(0, 7)}</code>}
            </div>
          )
        })}
      </div>
      {drop && (
        <div className="chip-drop" style={{ left: drop.x, top: drop.y, minHeight: drop.h, minWidth: W('refs') }} onMouseLeave={() => !pinned && setDrop(null)}>
          {drop.chips.map(g => chip(g, drop.color, true))}
        </div>
      )}
    </div>
  )
}
