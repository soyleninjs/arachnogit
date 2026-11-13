// Every call goes to the git engine in the main process over IPC (see electron/main.js); errors come back as { error }.
// `gh` (GitHub CLI) is the user's own install: when it is missing or logged out the server answers with a code and the app opens GhSetup.
export const GH_TEXT = {
  GH_MISSING: 'Falta GitHub CLI (gh). Instálalo para usar issues, pull requests y Actions.',
  GH_NOAUTH: 'GitHub CLI no tiene sesión. Ejecuta gh auth login.',
}
export const ghSetup = (code, force) => window.dispatchEvent(new CustomEvent('gh-setup', { detail: { code, force } }))

export async function api(method, path, params = {}) {
  const r = await window.arachnogit.invoke(method, path, params)
  if (r.error) {
    const code = r.error.trim()
    if (GH_TEXT[code]) { ghSetup(code); throw new Error(GH_TEXT[code]) }
    throw new Error(r.error)
  }
  return r.data
}
