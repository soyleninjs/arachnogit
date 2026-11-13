// the discard routine lives in core.js but ops.js (redo) needs to call it: a tiny shared slot instead of a circular import
export const discardHook = { now: null }
