import { useState } from 'react'

// useState that survives restarts (localStorage; a blocked storage just means no memory)
export function usePersist(key, init) {
  const [v, set] = useState(() => { try { return JSON.parse(localStorage.getItem(key)) ?? init } catch { return init } })
  return [v, x => set(p => { const n = typeof x === 'function' ? x(p) : x; try { localStorage.setItem(key, JSON.stringify(n)) } catch { /* private mode */ } return n })]
}
