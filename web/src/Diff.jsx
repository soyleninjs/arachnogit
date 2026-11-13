import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { api } from './api.js'
import hljs from 'highlight.js/lib/core'
import javascript from 'highlight.js/lib/languages/javascript'
import typescript from 'highlight.js/lib/languages/typescript'
import css from 'highlight.js/lib/languages/css'
import scss from 'highlight.js/lib/languages/scss'
import xml from 'highlight.js/lib/languages/xml'
import json from 'highlight.js/lib/languages/json'
import markdown from 'highlight.js/lib/languages/markdown'
import bash from 'highlight.js/lib/languages/bash'
import python from 'highlight.js/lib/languages/python'
import yaml from 'highlight.js/lib/languages/yaml'
import php from 'highlight.js/lib/languages/php'
import Icon from './Icons.jsx'
import { t, getLang } from './i18n.js'
import { useUI } from './ui.jsx'

Object.entries({ javascript, typescript, css, scss, xml, json, markdown, bash, python, yaml, php }).forEach(([n, l]) => hljs.registerLanguage(n, l))

export const BY_EXT = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
  css: 'css', scss: 'scss', json: 'json', md: 'markdown', sh: 'bash', zsh: 'bash', py: 'python', yml: 'yaml', yaml: 'yaml', php: 'php',
  html: 'xml', htm: 'xml', xml: 'xml', svg: 'xml', vue: 'xml', liquid: 'xml', // liquid is HTML plus tags: closest registered grammar
}
const MAX_LINES = 3000   // shortcut: very large diffs are cut, raise or virtualize if that hurts
const MAX_HIGHLIGHT = 1500 // chars per line; minified bundles would freeze the tab

function parse(text) {
  const hunks = [], fileHeader = []
  let h = null, o = 0, n = 0, binary = false, count = 0
  for (const l of text.split('\n')) {
    const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@ ?(.*)/.exec(l)
    if (m) { h = { head: l, ctx: m[3], lines: [], raw: [l] }; hunks.push(h); o = +m[1]; n = +m[2]; continue }
    if (!h) { if (l) fileHeader.push(l); if (/^Binary files .* differ/.test(l)) binary = true; continue }
    if (/^Binary files .* differ/.test(l)) binary = true
    if (count >= MAX_LINES) continue
    if (l !== '' || h.raw.length) h.raw.push(l)
    const c = l[0]
    if (c === '+') h.lines.push({ t: 'add', n: n++, s: l.slice(1) })
    else if (c === '-') h.lines.push({ t: 'del', o: o++, s: l.slice(1) })
    else if (c === ' ') h.lines.push({ t: 'ctx', o: o++, n: n++, s: l.slice(1) })
    else if (c === '\\') h.lines.push({ t: 'meta', s: l })
    else continue
    count++
  }
  hunks.forEach(x => { while (x.raw.length && x.raw[x.raw.length - 1] === '') x.raw.pop() }) // trailing blank from the final newline
  return { hunks, fileHeader, binary, cut: count >= MAX_LINES }
}

// one-hunk patch keeping only the picked +/- lines. Unpicked changes stay as they are: when staging, an unpicked
// '+' is dropped and an unpicked '-' becomes context; when unstaging (reverse) it is the other way round.
function partial(h, picked, reverse) {
  const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(h.head)
  const out = []
  let o = 0, n = 0, kept = false
  h.lines.forEach((l, j) => {
    if (l.t === 'meta') { if (kept) out.push(l.s); return } // "\ No newline" belongs to the line before it
    const c = l.t === 'ctx' ? ' ' : l.t === 'add' ? (picked(j) ? '+' : reverse ? ' ' : null) : (picked(j) ? '-' : reverse ? null : ' ')
    kept = c !== null
    if (!kept) return
    out.push(c + l.s)
    if (c !== '+') o++
    if (c !== '-') n++
  })
  return `@@ -${m[1]},${o} +${m[2]},${n} @@\n` + out.join('\n')
}

// side-by-side rows: a run of '-' lines is paired with the '+' lines that follow it
function pairs(lines) {
  const rows = []
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (l.t === 'ctx') rows.push([l, l])
    else if (l.t === 'del') {
      const d = [], a = []
      while (lines[i]?.t === 'del') d.push(lines[i++])
      while (lines[i]?.t === 'add') a.push(lines[i++])
      i--
      for (let k = 0; k < Math.max(d.length, a.length); k++) rows.push([d[k] ?? null, a[k] ?? null])
    } else if (l.t === 'add') rows.push([null, l])
  }
  return rows
}

export function Code({ s, lang }) {
  if (!lang || s.length > MAX_HIGHLIGHT) return <>{s || ' '}</>
  return <span dangerouslySetInnerHTML={{ __html: hljs.highlight(s || ' ', { language: lang, ignoreIllegals: true }).value }} />
}

const loc = () => (getLang() === 'es' ? 'es-MX' : 'en-US')
const ago = ts => new Date(ts * 1000).toLocaleDateString(loc(), { dateStyle: 'medium' })

function Blame({ ctx, lang, onSelectCommit }) {
  const [data, setData] = useState(null)
  useEffect(() => {
    let live = true
    api('GET', 'blame', { repo: ctx.repo, file: ctx.file, ...(ctx.sha ? { sha: ctx.sha } : {}) }).then(d => live && setData(d), e => live && setData({ error: e.message }))
    return () => { live = false }
  }, [ctx.repo, ctx.file, ctx.sha])
  if (!data) return <div className="hint">{t('Cargando…')}</div>
  if (data.error) return <div className="hint">{data.error}</div>
  return (
    <div className="diff-body">
      {data.rows.map((r, i) => {
        const first = i === 0 || data.rows[i - 1].sha !== r.sha
        return (
          <div key={i} className={'dl blame' + (first ? ' first' : '')}>
            <span className="who" title={r.summary}>{first && <><button className="sm" onClick={() => onSelectCommit(r.sha)}>{r.sha.slice(0, 7)}</button> {r.author} · {ago(r.time)}</>}</span>
            <span className="no">{r.line}</span>
            <span className="code"><Code s={r.text} lang={lang} /></span>
          </div>
        )
      })}
      {data.truncated && <div className="hint">{t('Mostrando las primeras 5000 líneas.')}</div>}
    </div>
  )
}

// plain text editor for a working-tree file; Cmd/Ctrl+S saves
function Editor({ ctx, onSaved }) {
  const { toast } = useUI()
  const [text, setText] = useState(null)
  const [orig, setOrig] = useState('')
  useEffect(() => {
    let live = true
    setText(null)
    api('GET', 'file', { repo: ctx.repo, path: ctx.file }).then(d => { if (live) { setText(d.content); setOrig(d.content) } }, e => toast(e.message, 'error'))
    return () => { live = false }
  }, [ctx.repo, ctx.file])
  if (text === null) return <div className="hint">{t('Cargando…')}</div>
  const dirty = text !== orig
  const save = () => api('POST', 'file', { repo: ctx.repo, path: ctx.file, content: text }).then(() => { setOrig(text); toast(t('Archivo guardado'), 'success'); onSaved?.() }, e => toast(e.message, 'error'))
  return (
    <div className="editor">
      <div className="editor-bar"><button className="pillbtn green" disabled={!dirty} onClick={save}>{t('Guardar')}</button><span className="dim">{t(dirty ? 'Cambios sin guardar' : 'Sin cambios')} · ⌘S</span></div>
      <textarea aria-label={t('Contenido del archivo')} spellCheck="false" value={text} onChange={e => setText(e.target.value)}
        onKeyDown={e => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); if (dirty) save() } }} />
    </div>
  )
}

const rel = ts => {
  const d = (Date.now() / 1000 - ts) / 86400
  if (d < 1) return t('hoy')
  if (d < 2) return t('hace un día')
  if (d < 30) return t('hace {n} días', { n: Math.floor(d) })
  return ago(ts)
}

const Face = ({ name, src }) => <span className="avatar">{(name || '?')[0].toUpperCase()}{src && <img src={src} alt="" onError={e => { e.currentTarget.style.display = 'none' }} />}</span>

function FileAt({ ctx, sha, lang }) {
  const [d, setD] = useState(null)
  useEffect(() => {
    let live = true
    setD(null)
    api('GET', 'blob', { repo: ctx.repo, sha, file: ctx.file }).then(r => live && setD(r), e => live && setD({ error: e.message }))
    return () => { live = false }
  }, [ctx.repo, ctx.file, sha])
  if (!d) return <div className="hint">{t('Cargando…')}</div>
  if (d.error) return <div className="hint">{d.error}</div>
  if (d.missing) return <div className="hint">{t('El archivo no existe en este commit.')}</div>
  return (
    <div className="diff-body">
      {d.content.split('\n').slice(0, MAX_LINES).map((l, i) => (
        <div key={i} className="dl"><span className="no">{i + 1}</span><span className="code"><Code s={l} lang={lang} /></span></div>
      ))}
    </div>
  )
}

// full-screen file history: commits on the left, that commit's change to the file (or the whole file) on the right
function History({ ctx, title, lang, onSelectCommit, onClose }) {
  const [rows, setRows] = useState(null)
  const [sha, setSha] = useState(null)
  const [view, setView] = useState('diff')
  const [diff, setDiff] = useState(null)
  useEffect(() => {
    let live = true
    api('GET', 'history', { repo: ctx.repo, file: ctx.file }).then(r => { if (live) { setRows(r); setSha(r[0]?.sha ?? null) } }, () => live && setRows([]))
    return () => { live = false }
  }, [ctx.repo, ctx.file])
  useEffect(() => {
    if (!sha) return
    let live = true
    setDiff(null)
    api('GET', 'diff', { repo: ctx.repo, file: ctx.file, sha }).then(r => live && setDiff(r.diff), () => live && setDiff(''))
    return () => { live = false }
  }, [ctx.repo, ctx.file, sha])
  useEffect(() => {
    const k = e => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [onClose])
  const cur = rows?.find(r => r.sha === sha)
  const step = d => { const i = rows.findIndex(r => r.sha === sha); rows[i + d] && setSha(rows[i + d].sha) }
  return createPortal( // into <main>: covers everything under the tabs and the toolbar, which stay visible
    <div className="filehist" role="dialog" aria-label={t('Historial del archivo')}>
      <div className="fh-head">
        <b>{t('Historial del archivo:')}</b> <span className="path">{title}</span>
        <button className="sm close" aria-label={t('Cerrar historial')} title={t('Cerrar (Esc)')} onClick={onClose}><Icon name="close" size={16} /></button>
      </div>
      {!rows ? <div className="hint">{t('Cargando…')}</div> : !rows.length ? <div className="hint">{t('Sin historial para este archivo.')}</div> : (
        <div className="fh-body">
          <div className="fh-list" role="listbox" aria-label={t('Commits del archivo')}>
            {rows.map(r => (
              <div key={r.sha} className={'hist-row' + (r.sha === sha ? ' on' : '')} role="option" aria-selected={r.sha === sha} tabIndex={0}
                onClick={() => setSha(r.sha)} onDoubleClick={() => { onSelectCommit(r.sha); onClose() }} onKeyDown={e => e.key === 'Enter' && setSha(r.sha)}>
                <Face name={r.author} src={r.avatar} />
                <div className="hr-text"><b>{r.subject}</b><span className="dim">{t('{when} por {author}', { when: rel(r.time), author: r.author })}</span></div>
                <code>{r.sha.slice(0, 7)}</code>
              </div>
            ))}
          </div>
          <div className="fh-detail">
            <div className="fh-bar">
              {cur && <><Face name={cur.author} src={cur.avatar} /><div className="hr-text"><b>{cur.subject}</b><span className="dim">{cur.author} · {new Date(cur.time * 1000).toLocaleString(loc(), { dateStyle: 'medium', timeStyle: 'short' })} · <code>{cur.sha.slice(0, 7)}</code></span></div></>}
              <span className="seg" role="tablist" aria-label={t('Vista')}>
                <button role="tab" aria-selected={view === 'file'} className={'sm' + (view === 'file' ? ' on' : '')} onClick={() => setView('file')}>{t('Archivo')}</button>
                <button role="tab" aria-selected={view === 'diff'} className={'sm' + (view === 'diff' ? ' on' : '')} onClick={() => setView('diff')}>Diff</button>
              </span>
              <button className="sm" aria-label={t('Commit más nuevo')} onClick={() => step(-1)}>↑</button>
              <button className="sm" aria-label={t('Commit más viejo')} onClick={() => step(1)}>↓</button>
              <button className="sm" title={t('Ver el commit en el grafo')} onClick={() => { onSelectCommit(sha); onClose() }}>{t('Ver en el grafo')}</button>
            </div>
            <div className="fh-view">
              {view === 'file' ? <FileAt ctx={ctx} sha={sha} lang={lang} />
                : diff === null ? <div className="hint">{t('Cargando…')}</div>
                : <DiffView embedded title={title} text={diff} ctx={{ repo: ctx.repo, file: ctx.file, sha }} />}
            </div>
          </div>
        </div>
      )}
    </div>,
    document.querySelector('main') || document.body
  )
}

// ctx: { repo, file, sha?, staged?, untracked? } tells which diff this is, so blame/history/hunk actions know the file
export default function DiffView({ embedded, title, text, ctx, onClose, onSelectCommit, onHunk, onSaved, onRefetch, onFile }) {
  const { confirm, toast } = useUI()
  const [mode, setMode] = useState(ctx?.mode || 'diff')
  const [split, setSplit] = useState(false)
  const [sel, setSel] = useState(() => new Set()) // picked lines, keyed "hunk:line"
  useEffect(() => setMode(ctx?.mode || 'diff'), [title])
  useEffect(() => setSel(new Set()), [text])
  const lang = BY_EXT[title.split('.').pop().toLowerCase()]
  const { hunks, fileHeader, binary, cut } = useMemo(() => parse(text), [text])
  const added = hunks.reduce((a, h) => a + h.lines.filter(l => l.t === 'add').length, 0)
  const removed = hunks.reduce((a, h) => a + h.lines.filter(l => l.t === 'del').length, 0)
  const i = title.lastIndexOf('/')
  const canHunk = ctx && !ctx.sha && !ctx.untracked && onHunk && ctx.ws !== 'true' // a -w diff does not apply back as a patch
  const canRevert = canHunk && !ctx.staged
  const canTabs = ctx && !ctx.untracked
  const canEdit = ctx && !ctx.sha
  const jump = d => { // previous / next hunk
    const hs = [...document.querySelectorAll('.diff .hunk-block')]
    const top = document.querySelector('.diff').getBoundingClientRect().top
    const at = hs.findIndex(h => h.getBoundingClientRect().top - top > 8)
    hs[Math.max(0, Math.min(hs.length - 1, (at < 0 ? hs.length : at) + (d > 0 ? 0 : -2)))]?.scrollIntoView({ block: 'start' })
  }
  const toggle = key => setSel(s => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n })
  const patch = h => fileHeader.join('\n') + '\n' + h.raw.join('\n') + '\n'

  if (mode === 'history' && !embedded) return <History ctx={ctx} title={title} lang={lang} onSelectCommit={onSelectCommit} onClose={() => setMode('diff')} />

  return (
    <div className={'diffview' + (embedded ? ' embedded' : '')}>
      {!embedded && <div className="diffview-head">
        <div className="dh-row">
        <i className="fi mod"><Icon name="pencil" size={16} /></i>
        <span className="path">{i >= 0 && <span className="dir">{title.slice(0, i + 1)}</span>}{title.slice(i + 1)}</span>
        <span className="stat"><b className="plus">+{added}</b> <b className="minus">−{removed}</b></span>
        {lang && <span className="lang">{lang}</span>}
          <button className="sm close" aria-label={t('Cerrar')} title={t('Cerrar')} onClick={onClose}><Icon name="close" size={16} /></button>
        </div>
        <div className="dh-row dh-tools">
        {(canTabs || canEdit) && (
          <span className="seg" role="tablist" aria-label={t('Vista del archivo')}>
            {[['diff', 'Diff'], ...(canTabs ? [['blame', 'Blame'], ['history', t('Historial')]] : []), ...(canEdit ? [['edit', t('Editar')]] : [])].map(([k, l]) => (
              <button key={k} role="tab" aria-selected={mode === k} className={'sm' + (mode === k ? ' on' : '')} onClick={() => setMode(k)}>{l}</button>
            ))}
          </span>
        )}
        {mode === 'diff' && <>
          <button className={'sm' + (split ? ' on' : '')} aria-pressed={split} onClick={() => setSplit(v => !v)}>{t('Dividido')}</button>
          <button className={'sm' + (ctx?.ws === 'true' ? ' on' : '')} aria-pressed={ctx?.ws === 'true'} title={t('Ignorar cambios de espacios en blanco')} onClick={() => onRefetch?.({ ws: ctx?.ws === 'true' ? undefined : 'true' })}>{t('Sin espacios')}</button>
          <button className="sm" aria-label={t('Bloque anterior')} onClick={() => jump(-1)}>↑</button><button className="sm" aria-label={t('Bloque siguiente')} onClick={() => jump(1)}>↓</button>
        </>}
        {ctx && !binary && <button className="sm" title={t('Abrir en la herramienta de diff externa (Preferencias)')} onClick={() => api('POST', 'open-difftool', { repo: ctx.repo, path: ctx.file, sha: ctx.sha, staged: !!ctx.staged }).catch(e => toast(e.message, 'error'))}>{t('Diff externo')}</button>}
        {canHunk && onFile && <button className={'pillbtn ' + (ctx.staged ? 'red' : 'green')} onClick={onFile}>{t(ctx.staged ? 'Quitar archivo' : 'Preparar archivo')}</button>}
        </div>
      </div>}
      <div className="diff">
        {mode === 'blame' && <Blame ctx={ctx} lang={lang} onSelectCommit={onSelectCommit} />}
        {mode === 'edit' && <Editor ctx={ctx} onSaved={onSaved} />}
        {mode === 'diff' && (
          <div className="diff-body">
            {!hunks.length && <div className="hint">{t(binary ? 'Archivo binario: no hay diff de texto.' : 'Sin cambios de contenido (archivo vacío o solo permisos).')}</div>}
            {hunks.map((h, k) => (
              <div className="hunk-block" key={k}>
                <div className="hunk"><span>{h.head.slice(0, h.head.indexOf('@@', 2) + 2)}</span> {h.ctx}
                  {canHunk && (() => {
                    const n = h.lines.filter((l, j) => sel.has(k + ':' + j)).length
                    return <span className="hunk-acts">
                      {canRevert && <button className="pillbtn outline red" onClick={async () => await confirm(t('Descartar bloque'), t('Se perderán estos cambios sin guardar. No se puede deshacer.'), { ok: t('Descartar'), danger: true }) && onHunk(patch(h), true, true)}>{t('Descartar bloque')}</button>}
                      {n > 0 && <button className={'pillbtn ' + (ctx.staged ? 'red' : 'green')} onClick={() => onHunk(fileHeader.join('\n') + '\n' + partial(h, j => sel.has(k + ':' + j), !!ctx.staged) + '\n', !!ctx.staged)}>{t(ctx.staged ? (n === 1 ? 'Quitar {n} línea' : 'Quitar {n} líneas') : (n === 1 ? 'Preparar {n} línea' : 'Preparar {n} líneas'), { n })}</button>}
                      <button className={'pillbtn ' + (ctx.staged ? 'red' : 'green')} onClick={() => onHunk(patch(h), !!ctx.staged)}>{t(ctx.staged ? 'Quitar bloque' : 'Preparar bloque')}</button>
                    </span>
                  })()}
                </div>
                {split ? pairs(h.lines).map(([a, b], j) => (
                  <div key={j} className="sp">
                    {[[a, 'del'], [b, 'add']].map(([l, side], c) => (
                      <div key={c} className={'cell ' + (l ? (l.t === 'ctx' ? 'ctx' : side) : 'empty')}>
                        <span className="no">{l ? (c ? l.n : l.o) ?? '' : ''}</span>
                        <span className="code">{l ? <Code s={l.s} lang={lang} /> : ' '}</span>
                      </div>
                    ))}
                  </div>
                )) : h.lines.map((l, j) => (
                  <div key={j} className={'dl ' + l.t}>
                    <span className="no">{l.o ?? ''}</span>
                    <span className="no">{l.n ?? ''}</span>
                    <span className="mk">{canHunk && (l.t === 'add' || l.t === 'del')
                      ? <input type="checkbox" aria-label={t('Elegir línea {n}', { n: l.n ?? l.o })} checked={sel.has(k + ':' + j)} onChange={() => toggle(k + ':' + j)} />
                      : l.t === 'add' ? '+' : l.t === 'del' ? '−' : ''}</span>
                    <span className="code">{l.t === 'meta' ? l.s : <Code s={l.s} lang={lang} />}</span>
                  </div>
                ))}
              </div>
            ))}
            {cut && <div className="hint">{t('Diff recortado a {n} líneas.', { n: MAX_LINES })}</div>}
          </div>
        )}
      </div>
    </div>
  )
}
