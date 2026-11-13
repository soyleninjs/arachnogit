import GhAccounts from './GhAccounts.jsx'
import { useEffect, useRef, useState } from 'react'
import { Avatar, AVATARS } from './avatars.jsx'
import { api } from './api.js'
import Icon from './Icons.jsx'
import { SEEDS } from './theme.js'
import { LANGS, t } from './i18n.js'
import { useUI } from './ui.jsx'
import { notify } from './notify.js'
import { ACTIONS, eventCombo, format, problem, resolve, reverse } from './shortcuts.js'

const PULL = [['merge', 'Fusionar', 'git pull (puede crear un commit de merge)'], ['ff', 'Solo avance rápido', 'falla si las ramas divergieron, nunca crea merges'], ['rebase', 'Rebase', 'reaplica tus commits sobre lo traído']]
const TABS = [['general', 'General'], ['apariencia', 'Apariencia'], ['idioma', 'Idioma'], ['perfiles', 'Perfiles'], ['github', 'Cuentas de GitHub'], ['avisos', 'Notificaciones'], ['repo', 'Este repositorio'], ['atajos', 'Atajos']]
const NOTIFY = [['fetch', 'Commits nuevos en el remoto', 'tras un fetch (manual o automático)'], ['ops', 'Operaciones terminadas', 'push, pull, merge, rebase, cherry-pick, gitflow'], ['conflicts', 'Conflictos detectados', 'una operación se detuvo y necesita tu ayuda']]

// what a profile writes into a repo's own .git/config
export const profileConfig = p => ({ name: p.authorName, email: p.authorEmail })
const BLANK = { id: '', name: '', authorName: '', authorEmail: '', avatar: '', gravatarUrl: '' }

function Appearance({ prefs, onChange }) {
  return (
    <>
      <fieldset>
        <legend>{t('Apariencia')}</legend>
        <div className="seg" role="group" aria-label={t('Tema')}>
          {[['dark', 'Oscuro'], ['light', 'Claro'], ['system', 'Sistema']].map(([v, l]) => (
            <button key={v} type="button" className={'sm' + (prefs.theme === v ? ' on' : '')} aria-pressed={prefs.theme === v} onClick={() => onChange({ theme: v })}>{t(l)}</button>
          ))}
        </div>
        <div className="seeds" role="radiogroup" aria-label={t('Color base')}>
          {SEEDS.map(c => (
            <button key={c.id} type="button" role="radio" aria-checked={prefs.seed === c.id} aria-label={c.name} title={c.name} className={'seed' + (prefs.seed === c.id ? ' on' : '')} style={{ '--seed': c.hex }} onClick={() => onChange({ seed: c.id })}>{prefs.seed === c.id && <Icon name="check" size={16} />}</button>
          ))}
        </div>
      </fieldset>
    </>
  )
}

function Language({ prefs, onChange }) {
  return (
    <fieldset>
      <legend>{t('Idioma')}</legend>
      <div className="langs" role="radiogroup" aria-label={t('Idioma')}>
        {LANGS.map(([v, l]) => <button key={v} type="button" role="radio" aria-checked={prefs.lang === v} lang={v} className={'lang-block' + (prefs.lang === v ? ' on' : '')} onClick={() => onChange({ lang: v })}>{l}</button>)}
      </div>
    </fieldset>
  )
}

function General({ prefs, onChange }) {
  return (
    <>
      <fieldset>
        <legend>{t('El botón Pull y ⇧⌘L hacen')}</legend>
        {PULL.map(([v, l, d]) => (
          <label key={v} className="opt">
            <input type="radio" name="pull" checked={prefs.pull === v} onChange={() => onChange({ pull: v })} />
            <span>{t(l)} <span className="dim">{t(d)}</span></span>
          </label>
        ))}
      </fieldset>
      <label className="opt">
        <input type="checkbox" checked={prefs.autoFetch} onChange={e => onChange({ autoFetch: e.target.checked })} />
        <span>{t('Fetch automático al abrir un repo o volver a la ventana')}</span>
      </label>
      <label className="opt">
        <input type="checkbox" checked={prefs.autoPrune} onChange={e => onChange({ autoPrune: e.target.checked })} />
        <span>{t('Auto-prune al hacer fetch')} <span className="dim">{t('(quita las ramas remotas que ya no existen)')}</span></span>
      </label>
      <label className="opt"><span>{t('Herramienta de diff externa (comando; vacío = opendiff en macOS)')}</span>
        <input aria-label={t('Herramienta de diff')} placeholder="code --diff" value={prefs.diffTool} onChange={e => onChange({ diffTool: e.target.value.replace(/[\n\r]/g, '') })} /></label>
      <fieldset>
        <legend>{t('Grafo: historial')}</legend>
        <label className="opt"><span>{t('Commits cargados al abrir un repo')} <span className="dim">{t('(100–50 000; también el tamaño de cada carga)')}</span></span>
          <input type="number" min="100" max="50000" step="100" aria-label={t('Commits iniciales del grafo')} disabled={prefs.graphAll} value={prefs.graphInitial}
            onChange={e => onChange({ graphInitial: Math.min(50000, Math.max(100, parseInt(e.target.value, 10) || 500)) })} /></label>
        <label className="opt">
          <input type="checkbox" checked={prefs.graphLazy} disabled={prefs.graphAll} onChange={e => onChange({ graphLazy: e.target.checked })} />
          <span>{t('Cargar más commits al llegar al final del grafo')} <span className="dim">{t('(si no, aparece el botón «Cargar más commits»)')}</span></span>
        </label>
        <label className="opt">
          <input type="checkbox" checked={prefs.graphAll} onChange={e => onChange({ graphAll: e.target.checked })} />
          <span>{t('Mostrar todos los commits')} <span className="dim">{t('(puede ser lento y gastar memoria en repos con cientos de miles)')}</span></span>
        </label>
      </fieldset>
      <label className="opt">
        <input type="checkbox" checked={prefs.avatars} onChange={e => onChange({ avatars: e.target.checked })} />
        <span>{t('Mostrar fotos de autor')} <span className="dim">{t('(pide cada imagen a Gravatar o GitHub con un hash del correo; apagado = solo iniciales)')}</span></span>
      </label>
      <label className="opt">
        <input type="checkbox" checked={prefs.tray} onChange={e => onChange({ tray: e.target.checked })} />
        <span>{t('Icono en la bandeja del sistema')} <span className="dim">{t('(cerrar la ventana deja la app corriendo ahí)')}</span></span>
      </label>
      <label className="opt">
        <input type="checkbox" checked={prefs.login} onChange={e => onChange({ login: e.target.checked })} />
        <span>{t('Abrir al iniciar sesión')}</span>
      </label>
      <label className="opt"><span>{t('Fetch periódico (minutos, 0 = apagado)')}</span>
        <input type="number" min="0" max="60" aria-label={t('Minutos entre fetch')} value={prefs.fetchMin} onChange={e => onChange({ fetchMin: Math.min(60, Math.max(0, parseInt(e.target.value, 10) || 0)) })} /></label>
      <label className="opt"><span>{t('Nombre de rama por defecto al inicializar')}</span>
        <input aria-label={t('Rama por defecto')} value={prefs.defaultBranch} onChange={e => onChange({ defaultBranch: e.target.value.replace(/[^\w./-]/g, '') || 'main' })} /></label>
      <label className="opt"><span>{t('Editor externo para conflictos (comando; vacío = predeterminado del sistema)')}</span>
        <input aria-label={t('Editor externo')} placeholder="code" value={prefs.editorCmd} onChange={e => onChange({ editorCmd: e.target.value.replace(/[\n\r]/g, '') })} /></label>
      <label className="opt">
        <input type="checkbox" checked={prefs.shell} onChange={e => onChange({ shell: e.target.checked })} />
        <span>{t('Permitir comandos de shell en la consola')} <span className="dim">{t('(ejecuta cualquier comando como tú)')}</span></span>
      </label>
    </>
  )
}

// several author identities (icon, name, email, SSH key, signing); one can be the default for new repos and each repo can pick its own
function Profiles({ prefs, onChange }) {
  const [edit, setEdit] = useState(null)
  const set = patch => setEdit(e => ({ ...e, ...patch }))
  const valid = edit && edit.name.trim() && edit.authorName.trim() && /^\S+@\S+$/.test(edit.authorEmail.trim())
  useEffect(() => { // Esc closes the form, not Preferences behind it
    if (!edit) return
    const k = e => { if (e.key === 'Escape') { e.stopPropagation(); setEdit(null) } }
    addEventListener('keydown', k, true)
    return () => removeEventListener('keydown', k, true)
  }, [!edit])
  const save = () => {
    const p = { ...edit, avatar: edit.avatar || AVATARS[0][0], gravatarUrl: grav || edit.gravatarUrl || '', name: edit.name.trim(), authorName: edit.authorName.trim(), authorEmail: edit.authorEmail.trim() }
    const id0 = Date.now().toString(36)
    if (!p.id) onChange({ profiles: [...prefs.profiles, { ...p, id: id0 }], ...(prefs.profiles.length ? {} : { defaultProfile: id0 }) })
    else onChange({ profiles: prefs.profiles.map(x => (x.id === p.id ? p : x)) })
    setEdit(null)
  }
  const remove = id => onChange({
    profiles: prefs.profiles.filter(p => p.id !== id),
    ...(prefs.defaultProfile === id ? { defaultProfile: prefs.profiles.find(p => p.id !== id)?.id || '' } : {}),
    repoProfiles: Object.fromEntries(Object.entries(prefs.repoProfiles).filter(([, v]) => v !== id)),
  })
  const strip = useRef(null)
  const [grav, setGrav] = useState('') // Gravatar of the email being typed
  const email = edit?.authorEmail.trim() || ''
  useEffect(() => {
    if (!/^\S+@\S+$/.test(email)) { setGrav(''); return }
    let live = true
    api('GET', 'avatar', { email }).then(r => live && setGrav(r.url || ''), () => live && setGrav(''))
    return () => { live = false }
  }, [email])
  return (
    <>
      <div className="prof-head">
        <p className="dim">{t('Cada perfil guarda quién firma tus commits. Cambia de perfil cuando quieras desde el botón de arriba a la derecha.')}</p>
        <button type="button" className="primary" onClick={() => setEdit({ ...BLANK })}>+ {t('Nuevo perfil')}</button>
      </div>
      <div className="prof-table" role="list" aria-label={t('Perfiles')}>
        <div className="prof-row head" aria-hidden="true"><span>{t('Perfil')}</span><span>{t('Autor')}</span><span>{t('Correo')}</span><span /></div>
        {prefs.profiles.map(p => (
          <div className={'prof-row' + (prefs.defaultProfile === p.id ? ' def' : '')} role="listitem" key={p.id}>
            <span className="prof-name"><Avatar id={p.avatar} src={p.gravatarUrl} size={30} /><b>{p.name}</b></span>
            <span className="dim">{p.authorName}</span>
            <span className="dim">{p.authorEmail}</span>
            <span className="row-actions">
              <button type="button" className={'star' + (prefs.defaultProfile === p.id ? ' on' : '')} aria-pressed={prefs.defaultProfile === p.id} aria-label={t('Perfil principal: {name}', { name: p.name })} title={t('Perfil principal')} onClick={() => onChange({ defaultProfile: p.id })}>{prefs.defaultProfile === p.id ? '★' : '☆'}</button>
              <button type="button" className="sm" aria-label={t('Editar perfil {name}', { name: p.name })} onClick={() => setEdit({ ...BLANK, ...p })}>{t('Editar')}</button>
              <button type="button" className="sm" aria-label={t('Eliminar perfil {name}', { name: p.name })} onClick={() => remove(p.id)}>{t('Eliminar')}</button>
            </span>
          </div>
        ))}
        {!prefs.profiles.length && <div className="hint">{t('Sin perfiles todavía.')}</div>}
      </div>
      {edit && (
        <div className="overlay" onMouseDown={e => e.target === e.currentTarget && setEdit(null)}>
          <div className="modal prof-modal" role="dialog" aria-modal="true" aria-label={edit.id ? t('Editar perfil') : t('Agregar perfil')}>
            <h3>{edit.id ? t('Editar perfil') : t('Agregar perfil')}</h3>
            <div className="prof-form" role="group" aria-label={t('Datos del perfil')}>
              <span className="dim">{t('Elige un icono')}</span>
              <div className="av-pick">
                <button type="button" className="sm" aria-label={t('Anterior')} onClick={() => strip.current.scrollBy({ left: -200, behavior: 'smooth' })}>‹</button>
                <div className="av-strip" ref={strip} role="radiogroup" aria-label={t('Icono del perfil')}>
                  {grav && <button type="button" role="radio" aria-checked={edit.avatar === 'gravatar'} aria-label="Gravatar" title="Gravatar" className={'av-opt' + (edit.avatar === 'gravatar' ? ' on' : '')} onClick={() => set({ avatar: 'gravatar' })}><Avatar id="gravatar" src={grav} size={56} /></button>}
                  {AVATARS.map(([id, , label]) => (
                    <button type="button" key={id} role="radio" aria-checked={(edit.avatar || AVATARS[0][0]) === id} aria-label={t(label)} title={t(label)} className={'av-opt' + ((edit.avatar || AVATARS[0][0]) === id ? ' on' : '')} onClick={() => set({ avatar: id })}><Avatar id={id} size={56} /></button>
                  ))}
                </div>
                <button type="button" className="sm" aria-label={t('Siguiente')} onClick={() => strip.current.scrollBy({ left: 200, behavior: 'smooth' })}>›</button>
              </div>
              <label>{t('Nombre del perfil')}<input value={edit.name} placeholder={t('Trabajo, Personal…')} onChange={e => set({ name: e.target.value })} /></label>
              <label>{t('Nombre del autor')}<input value={edit.authorName} onChange={e => set({ authorName: e.target.value })} /></label>
              <label>{t('Correo del autor')}<input value={edit.authorEmail} onChange={e => set({ authorEmail: e.target.value })} /></label>
              <div className="modal-actions"><button type="button" onClick={() => setEdit(null)}>{t('Cancelar')}</button><button type="button" className="primary" disabled={!valid} onClick={save}>{t('Guardar perfil')}</button></div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

function Notifications({ prefs, onChange }) {
  const { toast } = useUI()
  return (
    <>
      <p className="dim">{t('Los avisos solo salen con la ventana en segundo plano; en primer plano ya ves los mensajes dentro de la app.')}</p>
      {NOTIFY.map(([k, l, d]) => (
        <label key={k} className="opt">
          <input type="checkbox" checked={!!prefs.notify[k]} onChange={e => onChange({ notify: { ...prefs.notify, [k]: e.target.checked } })} />
          <span>{t(l)} <span className="dim">{t(d)}</span></span>
        </label>
      ))}
      <div className="modal-actions">
        <button type="button" onClick={() => { toast(t('Cambia a otra app: el aviso saldrá en 4 segundos'), 'info'); setTimeout(() => notify('Arachnogit', t('Así se verán los avisos.')), 4000) }}>{t('Probar notificación')}</button>
      </div>
    </>
  )
}

// problem() text is Spanish and test-pinned (no i18n import there), so it is translated here
const tWhy = why => { const m = why.match(/^Ya la usa «(.*)»$/); return m ? t('Ya la usa «{label}»', { label: t(m[1]) }) : t(why) }

// every shortcut can be rebound: press "Cambiar", then the new combination (Esc cancels, Backspace removes it)
function Shortcuts({ prefs, onChange }) {
  const [capturing, setCapturing] = useState(null) // action id waiting for a key press
  const [msg, setMsg] = useState('')
  const bindings = resolve(prefs.shortcuts)
  const set = (id, combo) => {
    const def = ACTIONS.find(a => a.id === id).def, next = { ...prefs.shortcuts }
    if (combo === def) delete next[id]; else next[id] = combo
    onChange({ shortcuts: next })
  }
  useEffect(() => {
    if (!capturing) return
    const k = e => { // capture phase + stopImmediatePropagation: the app's own shortcuts must not fire while recording
      e.preventDefault(); e.stopImmediatePropagation()
      if (e.key === 'Escape') { setCapturing(null); setMsg(''); return }
      if ((e.key === 'Backspace' || e.key === 'Delete') && !e.metaKey && !e.ctrlKey && !e.altKey) { set(capturing, ''); setCapturing(null); setMsg(''); return }
      const combo = eventCombo(e)
      if (!combo) return // still holding modifiers
      const why = problem(combo, capturing, reverse(bindings))
      if (why) { setMsg(`${format(combo)}: ${tWhy(why)}`); return }
      set(capturing, combo); setCapturing(null); setMsg('')
    }
    addEventListener('keydown', k, true)
    return () => removeEventListener('keydown', k, true)
  }, [capturing, prefs.shortcuts])
  const changed = Object.keys(prefs.shortcuts).length
  return (
    <>
      <p className="dim">{t('Pulsa «Cambiar» y luego la combinación nueva. Hace falta ⌘/Ctrl o Alt; Esc cancela y Retroceso quita el atajo.')}</p>
      <div className="sc-list" role="list" aria-label={t('Atajos de teclado')}>
        {ACTIONS.map(a => (
          <div className="sc-row" role="listitem" key={a.id}>
            <span>{t(a.label)}</span>
            <kbd aria-label={t('Atajo de {label}', { label: t(a.label) })}>{capturing === a.id ? t('Pulsa la combinación…') : t(format(bindings[a.id]))}</kbd>
            <span className="row-actions">
              <button type="button" className="sm" aria-label={t('Cambiar atajo de {label}', { label: t(a.label) })} onClick={() => { setMsg(''); setCapturing(capturing === a.id ? null : a.id) }}>{capturing === a.id ? t('Cancelar') : t('Cambiar')}</button>
              {bindings[a.id] !== a.def && <button type="button" className="sm" aria-label={t('Restablecer atajo de {label}', { label: t(a.label) })} onClick={() => { set(a.id, a.def); setMsg('') }}>{t('Restablecer')}</button>}
            </span>
          </div>
        ))}
        <div className="sc-row fixed" role="listitem"><span>{t('Cambiar de pestaña')}</span><kbd>{format('mod+1')} … {format('mod+9')}</kbd><span className="dim">{t('fijo')}</span></div>
      </div>
      {msg && <div className="hint" role="status">{msg}</div>}
      {changed > 0 && <div className="modal-actions"><button type="button" onClick={() => { onChange({ shortcuts: {} }); setMsg(''); setCapturing(null) }}>{t('Restablecer todos')}</button></div>}
    </>
  )
}

// profile picker + the repo's own identity, written to its .git/config
function ThisRepo({ repo, prefs, onChange, onIdentity }) {
  const { toast } = useUI()
  const [c, setC] = useState(null)
  const [orig, setOrig] = useState(null) // what the form was loaded with: only fields that differ are written back
  const [n, setN] = useState(0) // reload the form after a profile was applied
  useEffect(() => { if (repo) api('GET', 'repo/config', { repo }).then(x => { setC(x); setOrig(x) }, e => toast(e.message, 'error')) }, [repo, n])
  if (!repo) return <div className="hint">{t('Abre un repositorio para configurarlo.')}</div>
  if (!c) return null
  const set = patch => setC({ ...c, ...patch })
  const write = (cfg, msg) => api('POST', 'repo/config', { repo, ...cfg }).then(() => { toast(msg, 'success'); onIdentity?.(); setN(v => v + 1) }, e => toast(e.message, 'error'))
  const pick = id => {
    onChange({ repoProfiles: { ...prefs.repoProfiles, [repo]: id } })
    const p = prefs.profiles.find(x => x.id === id)
    if (p) write(profileConfig(p), t('Perfil "{name}" aplicado a este repositorio', { name: p.name }))
  }
  return (
    <>
      <label className="opt"><span>{t('Perfil de este repositorio')} <span className="dim">({repo.split('/').pop()})</span></span>
        <select aria-label={t('Perfil del repositorio')} value={prefs.repoProfiles[repo] || ''} onChange={e => pick(e.target.value)}>
          <option value="">{t('Ninguno (configuración manual)')}</option>
          {prefs.profiles.map(p => <option key={p.id} value={p.id}>{p.name} · {p.authorEmail}</option>)}
        </select></label>
      <label>{t('Nombre del autor')}<input value={c.name} onChange={e => set({ name: e.target.value })} /></label>
      <label>{t('Correo del autor')}<input value={c.email} onChange={e => set({ email: e.target.value })} /></label>
      <div className="modal-actions"><button type="button" onClick={() => { const changed = Object.fromEntries(['name', 'email'].filter(k => c[k] !== orig[k]).map(k => [k, c[k]])); if (!Object.keys(changed).length) return toast(t('Nada que guardar')); write(changed, t('Guardado en este repositorio')) }}>{t('Guardar en este repo')}</button></div>
    </>
  )
}

export default function Preferences({ tab0 = 'general', repo, prefs, onChange, onClose, onIdentity }) {
  const [tab, setTab] = useState(tab0)
  useEffect(() => {
    const k = e => e.key === 'Escape' && onClose()
    addEventListener('keydown', k)
    return () => removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="modal prefs" role="dialog" aria-modal="true" aria-labelledby="pf-title">
        <h3 id="pf-title">{t('Preferencias')}</h3>
        <div className="prefs-layout">
        <div className="prefs-nav" role="tablist" aria-label={t('Secciones')} aria-orientation="vertical">
          {TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t(l)}</button>)}
        </div>
        <div role="tabpanel" aria-label={t(TABS.find(([k]) => k === tab)[1])} className="prefs-body">
          {tab === 'general' && <General prefs={prefs} onChange={onChange} />}
          {tab === 'apariencia' && <Appearance prefs={prefs} onChange={onChange} />}
          {tab === 'idioma' && <Language prefs={prefs} onChange={onChange} />}
          {tab === 'perfiles' && <Profiles prefs={prefs} onChange={onChange} />}
          {tab === 'github' && <GhAccounts />}
          {tab === 'avisos' && <Notifications prefs={prefs} onChange={onChange} />}
          {tab === 'repo' && <ThisRepo repo={repo} prefs={prefs} onChange={onChange} onIdentity={onIdentity} />}
          {tab === 'atajos' && <Shortcuts prefs={prefs} onChange={onChange} />}
        </div>
        </div>
        <div className="modal-actions"><button type="button" className="primary" onClick={onClose}>{t('Listo')}</button></div>
      </div>
    </div>
  )
}
