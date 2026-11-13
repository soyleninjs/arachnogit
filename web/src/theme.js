// Material Design 3 colour: a seed colour becomes the M3 tonal palettes, and the roles are written as CSS variables.
// --md-sys-color-* are the M3 roles; the app's older --color-* tokens are pointed at them so every rule follows the theme.
import { argbFromHex, hexFromArgb, themeFromSourceColor } from '@material/material-color-utilities'

export const SEEDS = [
  { id: 'rojo', name: 'Rojo', hex: '#c94b52' }, { id: 'naranja', name: 'Naranja', hex: '#c8702f' },
  { id: 'ambar', name: 'Ámbar', hex: '#b58a1b' }, { id: 'verde', name: 'Verde', hex: '#4f8f5b' },
  { id: 'teal', name: 'Teal', hex: '#2f8f8b' }, { id: 'cian', name: 'Cian', hex: '#2c84a8' },
  { id: 'azul', name: 'Azul', hex: '#4a6fd0' }, { id: 'indigo', name: 'Índigo', hex: '#6556c9' },
  { id: 'violeta', name: 'Violeta', hex: '#9150b5' }, { id: 'rosa', name: 'Rosa', hex: '#bc4b83' },
]
export const DEFAULT_SEED = 'rojo'

const kebab = s => s.replace(/[A-Z]/g, c => '-' + c.toLowerCase())
// surface containers are not in the library's Scheme: M3 defines them as neutral tones (dark / light)
const CONTAINERS = { Lowest: [4, 100], Low: [10, 96], '': [12, 94], High: [17, 92], Highest: [22, 90] }
const mix = (a, b, pct) => `color-mix(in srgb, ${a} ${pct}%, ${b})`

function vars(theme, dark) {
  const s = theme.schemes[dark ? 'dark' : 'light'].toJSON(), neutral = theme.palettes.neutral
  const c = Object.fromEntries(Object.entries(s).map(([k, v]) => [k, hexFromArgb(v)]))
  for (const [n, t] of Object.entries(CONTAINERS)) c['surfaceContainer' + n] = hexFromArgb(neutral.tone(t[dark ? 0 : 1]))
  c.surface = hexFromArgb(neutral.tone(dark ? 6 : 98))
  const o = {}
  for (const [k, v] of Object.entries(c)) o['--md-sys-color-' + kebab(k)] = v
  const ok = dark ? { success: '#7bd9a8', onSuccess: '#003822', warning: '#ffb77c', web: '#9bb8ff' } : { success: '#1b6b45', onSuccess: '#ffffff', warning: '#8c4a00', web: '#1a4fc4' }
  return {
    ...o,
    '--color-chrome': c.surfaceContainerLowest, '--color-toolbar': c.surfaceContainerLow, '--color-bg': c.surface,
    '--color-surface': c.surfaceContainer, '--color-surface-2': c.surfaceContainerHigh,
    '--color-border': c.outlineVariant, '--color-border-input': c.outline,
    '--color-text': c.onSurface, '--color-text-muted': c.onSurfaceVariant, '--color-text-soft': c.onSurface, '--color-text-faint': c.onSurfaceVariant,
    '--color-accent': c.primary, '--color-on-accent': c.onPrimary,
    '--color-success': ok.success, '--color-on-success': ok.onSuccess, '--color-warning': ok.warning, '--color-web': ok.web,
    '--color-danger': c.error, '--color-on-danger': c.onError, '--color-danger-text': c.error, '--color-red-deep': c.primaryContainer,
    '--color-overlay': c.scrim + 'a6',
    '--smoke': c.outline, '--pale': c.onSurface, '--soft-danger': c.error, '--hover': mix(c.onSurface, 'transparent', 8),
    '--add-gutter': mix(ok.success, c.surfaceContainer, 22), '--del-gutter': mix(c.error, c.surfaceContainer, 22),
    '--panel-deep': dark ? c.surfaceContainerLowest : c.surfaceContainerHighest, '--panel-sidebar': c.surfaceContainerLow, '--panel-detail': c.surfaceContainer, '--line': c.outlineVariant, '--head': c.surfaceContainerHigh,
    '--shadow-halo': 'none', '--shadow-glow': 'none', '--shadow-line': 'none',
  }
}

export const seedHex = id => (SEEDS.find(x => x.id === id) || SEEDS[0]).hex
export const isDark = mode => mode === 'dark' || (mode === 'system' && !matchMedia('(prefers-color-scheme: light)').matches)

// paint the page and keep both variants in localStorage so public/theme-init.js can paint the next start before React loads
export function applyTheme(mode, seed) {
  const theme = themeFromSourceColor(argbFromHex(seedHex(seed)))
  const both = { light: vars(theme, false), dark: vars(theme, true) }
  try { localStorage.setItem('gs-theme', mode); localStorage.setItem('gs-seed', seed); localStorage.setItem('gs-theme-vars', JSON.stringify(both)) } catch { /* private mode */ }
  paint(both, isDark(mode))
}
function paint(both, dark) {
  const root = document.documentElement
  root.dataset.theme = dark ? 'dark' : 'light'; root.style.colorScheme = dark ? 'dark' : 'light'
  for (const [k, v] of Object.entries(both[dark ? 'dark' : 'light'])) root.style.setProperty(k, v)
}
