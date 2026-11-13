// UI text lives in the source as Spanish (Mexico); the English table maps each Spanish string to its translation.
// t('Texto {n}', { n }) returns the string for the current language ({x} are placeholders); a missing English entry falls back to the Spanish.
const dict = Object.assign({}, ...Object.values(import.meta.glob('./lang/en/*.js', { eager: true })).map(m => m.default))

export const LANGS = [['en', 'English'], ['es', 'Español (México)']]
const norm = l => (l === 'es' ? 'es' : 'en')
let lang = 'en'
try { lang = norm(localStorage.getItem('gs-lang')) } catch { /* private mode */ }

export const getLang = () => lang
export function setLang(l) {
  lang = norm(l)
  try { localStorage.setItem('gs-lang', lang) } catch { /* private mode */ }
  document.documentElement.lang = lang === 'es' ? 'es-MX' : 'en'
}
export const t = (s, v) => {
  const out = lang === 'en' ? dict[s] ?? s : s
  return v ? out.replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '') : out
}
