import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from './api.js'
import Icon from './Icons.jsx'
import { t } from './i18n.js'
import { useUI } from './ui.jsx'
import { BY_EXT, Code } from './Diff.jsx'

export const OP = { merge: 'Merge', rebase: 'Rebase', 'cherry-pick': 'Cherry-pick', revert: 'Revert' }
const KIND = { 'both-modified': 'modificado en ambos lados', 'both-added': 'añadido en ambos lados', 'deleted-by-us': 'eliminado en la versión actual', 'deleted-by-them': 'eliminado en la versión entrante' }
export const opLabel = s => s.op === 'rebase' && s.total ? t('{op} en curso (paso {step} de {total})', { op: OP[s.op] || s.op, step: s.step, total: s.total }) : t('{op} en curso', { op: OP[s.op] || s.op })

const lines = s => s.split(/(?<=\n)/).filter(l => l !== '')
// Result text. A conflict nobody touched keeps its markers; a touched one takes the picked A lines, then the picked B lines.
const compose = (segs, pick) => segs.map((s, i) => {
  if (s.type === 'text') return s.text
  const p = pick[i]
  if (!p) return `<<<<<<< ${s.ourLabel}\n${s.ours}=======\n${s.theirs}>>>>>>> ${s.theirLabel}\n`
  return lines(s.ours).filter((_, n) => p.a.has(n)).join('') + lines(s.theirs).filter((_, n) => p.b.has(n)).join('')
}).join('')

const CTX = 200 // unchanged lines kept next to a conflict; longer runs collapse
function Context({ text, a0, b0, lang }) {
  const ls = lines(text)
  const row = (l, k, n) => <div className="cf-row" key={k}>{[a0, b0].map((o, c) => <div className="cf-ln ctx" key={c}><span className="no">{o + n}</span><span className="code"><Code s={l.replace(/\n$/, '')} lang={lang} /></span></div>)}</div>
  if (ls.length <= CTX * 2 + 2) return ls.map((l, n) => row(l, n, n))
  return <>
    {ls.slice(0, CTX).map((l, n) => row(l, n, n))}
    <div className="cf-row fold"><div>{t('⋯ {n} líneas sin cambios', { n: ls.length - CTX * 2 })}</div><div /></div>
    {ls.slice(-CTX).map((l, n) => row(l, 'e' + n, ls.length - CTX + n))}
  </>
}

const Head = ({ path, n, onClose, children }) => (
  <div className="cf-head">
    <i className="fi del"><Icon name="alert" size={15} /></i>
    <span className="path">{path}{n != null && <span className="dim"> ({t(n === 1 ? '{n} conflicto' : '{n} conflictos', { n })})</span>}</span>
    {children}
    <button className="ghost" aria-label={t('Cerrar')} title={t('Cerrar')} onClick={onClose}>✕</button>
  </div>
)

function FileEditor({ repo, file, onResolved, onClose }) {
  const { toast } = useUI()
  const [data, setData] = useState(null)
  const [pick, setPick] = useState({}) // segment index -> {a:Set, b:Set} of picked line numbers; absent = untouched
  const [manual, setManual] = useState(null) // text typed by hand; wins until a line is picked again
  const [curIdx, setCurIdx] = useState(0)
  const blocks = useRef([]), gut = useRef(null)
  const load = useCallback(() => {
    setData(null); setPick({}); setManual(null); setCurIdx(0)
    return api('GET', 'conflict', { repo, path: file.path }).then(setData, e => toast(e.message, 'error'))
  }, [repo, file.path])
  useEffect(() => { load() }, [load])

  const lang = BY_EXT[file.path.split('.').pop().toLowerCase()]
  const segs = data?.segments || []
  const conflicts = useMemo(() => segs.map((s, i) => [s, i]).filter(([s]) => s.type === 'conflict'), [data])
  const touched = manual != null || Object.keys(pick).length > 0 // nothing chosen yet: the output starts empty
  const result = manual ?? (data && touched ? compose(segs, pick) : '')
  const unresolved = !touched || /^<{7} /m.test(result) || /^={7}$/m.test(result)
  const resolve = body => api('POST', 'conflict/resolve', { repo, path: file.path, ...body }).then(onResolved, e => toast(e.message, 'error'))
  const sides = s => [new Set(lines(s.ours).keys()), new Set(lines(s.theirs).keys())]
  const choose = (i, v) => { const [a, b] = sides(segs[i]); setManual(null); setPick(p => ({ ...p, [i]: { a: v === 'theirs' ? new Set() : a, b: v === 'ours' ? new Set() : b } })) }
  const toggle = (i, side, n) => {
    setManual(null)
    setPick(p => { const c = p[i] || { a: new Set(), b: new Set() }, set = new Set(c[side]); set.has(n) ? set.delete(n) : set.add(n); return { ...p, [i]: { ...c, [side]: set } } })
  }
  const allPicked = side => conflicts.length > 0 && conflicts.every(([s, i]) => { const p = pick[i], mine = side === 'a' ? s.ours : s.theirs, other = side === 'a' ? 'b' : 'a'; return p && p[side].size === lines(mine).length && !p[other].size })
  const pickAll = side => { setManual(null); setPick(allPicked(side) ? {} : Object.fromEntries(conflicts.map(([s, i]) => { const [a, b] = sides(s); return [i, { a: side === 'a' ? a : new Set(), b: side === 'b' ? b : new Set() }] }))) }
  const go = d => { const n = Math.max(0, Math.min(conflicts.length - 1, curIdx + d)); setCurIdx(n); blocks.current[n]?.scrollIntoView({ block: 'center', behavior: 'smooth' }) }
  const external = () => api('POST', 'open-external', { repo, path: file.path }).then(() => toast(t('Abierto en el editor externo. Guarda allí y pulsa "Recargar".')), e => toast(e.message, 'error'))

  if (!data) return <div className="hint">{t('Cargando…')}</div>
  if (data.binary || !data.segments.length) {
    return (
      <div className="cf-simple">
        <Head path={file.path} onClose={onClose} />
        <p>{file.path}: {t(KIND[file.kind])}{data.binary ? t(' (archivo binario)') : ''}. {t('Elige qué versión conservar.')}</p>
        <div className="cf-actions">
          <button disabled={!data.canOurs} onClick={() => resolve({ choose: 'ours' })}>{t('Conservar {label}', { label: data.labels[0] })}</button>
          <button disabled={!data.canTheirs} onClick={() => resolve({ choose: 'theirs' })}>{t('Conservar {label}', { label: data.labels[1] })}</button>
          {(!data.canOurs || !data.canTheirs) && <button onClick={() => resolve({ choose: 'delete' })}>{t('Eliminar archivo')}</button>}
        </div>
      </div>
    )
  }
  let a0 = 1, b0 = 1, n = -1 // running line numbers of the A and B columns
  return (
    <div className="cf-gk">
      <Head path={file.path} n={conflicts.length} onClose={onClose}>
        <button className="sm" disabled={!touched} onClick={() => { setPick({}); setManual(null) }}>{t('Restablecer')}</button>
        <button className="sm" onClick={external} title={t('Abre el archivo en el editor configurado en Preferencias')}>{t('Abrir en editor externo')}</button>
        <button className="sm" onClick={load} title={t('Vuelve a leer el archivo del disco')}>{t('Recargar')}</button>
        <button className="pillbtn outline green" disabled={unresolved} onClick={() => resolve({ content: result })}>{t('Marcar como resuelto')}</button>
      </Head>
      <div className="cf-row cf-heads">
        {['a', 'b'].map((side, k) => {
          const h = data.heads?.[k]
          return (
            <div className={'cf-colhead ' + side} key={side}>
              <button type="button" role="checkbox" className="cf-pm" aria-checked={allPicked(side)} aria-label={t('Elegir todo de {side}', { side: side.toUpperCase() })} onClick={() => pickAll(side)}><Icon name={allPicked(side) ? 'minus' : 'plus'} size={13} /></button>
              <b className="letter">{side.toUpperCase()}</b>
              <span>{h?.sha ? t('Commit {sha} en {name}', { sha: h.sha, name: h.name || data.labels[k] }) : data.labels[k]}</span>
            </div>
          )
        })}
      </div>
      <div className="cf-scroll">
        {segs.map((s, i) => {
          if (s.type === 'text') { const el = <Context key={i} text={s.text} a0={a0} b0={b0} lang={lang} />; const k = lines(s.text).length; a0 += k; b0 += k; return el }
          n++
          const my = n, p = pick[i], la = lines(s.ours), lb = lines(s.theirs)
          const block = (
            <div className={'cf-block' + (curIdx === my ? ' cur' : '')} key={i} ref={el => { blocks.current[my] = el }}>
              <div className="cf-title">{t('Conflicto {n} de {total}', { n: my + 1, total: conflicts.length })}
                <span className="cf-actions">
                  {[['ours', data.labels[0]], ['theirs', data.labels[1]], ['both', t('Ambos')]].map(([v, l]) => (
                    <button key={v} className="sm" onClick={() => choose(i, v)}>{l}</button>
                  ))}
                </span>
              </div>
              <div className="cf-row">
                {[['a', la, a0], ['b', lb, b0]].map(([side, ls, o]) => (
                  <div className={'cf-side ' + side} key={side}>
                    {ls.map((l, k) => (
                      <div className={'cf-ln pick' + (p?.[side].has(k) ? ' on' : '')} key={k} onClick={() => toggle(i, side, k)}>
                        <button type="button" role="checkbox" className="cf-pm" aria-checked={!!p?.[side].has(k)} aria-label={t('Incluir línea {n} del lado {side}', { n: o + k, side: side.toUpperCase() })}><Icon name={p?.[side].has(k) ? 'minus' : 'plus'} size={12} /></button>
                        <span className="no">{o + k}</span><span className="code"><Code s={l.replace(/\n$/, '')} lang={lang} /></span>
                      </div>
                    ))}
                    {!ls.length && <div className="cf-ln empty"><span className="code dim">{t('(sin líneas)')}</span></div>}
                  </div>
                ))}
              </div>
              {s.base != null && <details className="cf-base"><summary>{t('Ver base común')}</summary><pre>{s.base || ' '}</pre></details>}
            </div>
          )
          a0 += la.length; b0 += lb.length
          return block
        })}
      </div>
      <div className="cf-result">
        <div className="cf-bar">
          <b>{t('Resultado')}</b>
          <span className="cf-gap" />
          <span>{conflicts.length ? t('Conflicto {n} de {total}', { n: curIdx + 1, total: conflicts.length }) : t('Sin conflictos en el archivo')}</span>
          <button className="sm" aria-label={t('Conflicto anterior')} disabled={curIdx <= 0} onClick={() => go(-1)}>↑</button>
          <button className="sm" aria-label={t('Conflicto siguiente')} disabled={curIdx >= conflicts.length - 1} onClick={() => go(1)}>↓</button>
        </div>
        <div className="cf-out">
          <pre className="cf-gut" ref={gut} aria-hidden="true">{Array.from({ length: result ? result.split('\n').length : 1 }, (_, n) => n + 1).join('\n')}</pre>
          <textarea aria-label={t('Resultado del archivo')} spellCheck="false" wrap="off" value={result} onScroll={e => { gut.current.scrollTop = e.target.scrollTop }} onChange={e => setManual(e.target.value)} />
        </div>
        {unresolved && touched && <div className="hint">{t('Aún quedan conflictos sin resolver: elige líneas o un lado en cada bloque.')}</div>}
      </div>
    </div>
  )
}

export default function Conflicts({ repo, state, file, onSelect, onClose, onChanged, onAnnounce }) {
  const { toast } = useUI()
  const [list, setList] = useState(null)
  // follow the selected file; with none (or one that is already resolved) fall to the first pending one, with none left close
  useEffect(() => {
    let live = true
    api('GET', 'conflicts', { repo }).then(l => {
      if (!live) return
      setList(l)
      const f = l.find(x => x.path === file) || l[0]
      if (!f) onClose(); else if (f.path !== file) onSelect(f.path)
    }, e => toast(e.message, 'error'))
    return () => { live = false }
  }, [repo, file, state.conflicts])
  const cur = list?.find(f => f.path === file)
  const resolved = async () => { await onChanged(); const l = await api('GET', 'conflicts', { repo }); if (l[0]) onSelect(l[0].path); else onClose() }
  // modified on one branch, deleted on the other: no editor, an announcement bar above the graph offers the ways out
  const del = cur?.kind === 'deleted-by-us' || cur?.kind === 'deleted-by-them'
  useEffect(() => {
    if (!del) return
    let live = true
    const go = body => api('POST', 'conflict/resolve', { repo, path: cur.path, ...body }).then(resolved, e => toast(e.message, 'error'))
    api('GET', 'conflict', { repo, path: cur.path }).then(d => {
      if (!live) return
      const [a, b] = [0, 1].map(k => d.heads?.[k]?.name || d.labels[k]), us = cur.kind === 'deleted-by-us'
      onAnnounce({
        message: t('{path} fue modificado en {mod}, pero eliminado en {gone}.', { path: cur.path, mod: us ? b : a, gone: us ? a : b }),
        actions: [
          { label: t('Conservar versión modificada'), tone: 'warn', run: () => go({ choose: us ? 'theirs' : 'ours' }) },
          { label: t('Eliminar el archivo'), tone: 'red', run: () => go({ choose: 'delete' }) },
          ...(d.canBase ? [{ label: t('Conservar versión base'), tone: 'blue', run: () => go({ choose: 'base' }) }] : []),
          { label: t('Cancelar'), tone: '', run: onClose },
        ],
      })
    }, e => toast(e.message, 'error'))
    return () => { live = false; onAnnounce(null) }
  }, [cur?.path, del])
  if (del) return null
  return (
    <div className="diffview conflicts" role="region" aria-label={t('Editor de conflictos')}>
      <div className="cf-main">{cur ? <FileEditor key={cur.path} repo={repo} file={cur} onResolved={resolved} onClose={onClose} /> : <div className="hint">{t('Cargando…')}</div>}</div>
    </div>
  )
}
