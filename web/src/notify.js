// Desktop notifications go through the main process (Electron). They only fire while the window is in the background: in front,
// the toasts already say it. Clicking one brings the window forward and opens the repo.
export const notify = (title, body, repo) => window.arachnogit.notify(title, body, repo)
