// lane colors double as branch colors; the first ones are the design system's accents
export const COLORS = ['#e3242b', '#4f86ff', '#4ebe96', '#ffa16c', '#b6d6ff', '#d6fe51', '#b79cff', '#4db6ac', '#f06292', '#a1887f']

// commits: topo-ordered [{sha, parents}]. Returns one row per commit:
// {lane, color, incoming:[{from,to,color}]} where incoming are the segments drawn
// from the previous row's centre to this row's centre.
export function layout(commits) {
  let lanes = [] // active lanes: {sha: awaited commit, color, origin?: lane that spawned it last row}
  let next = 0
  const newColor = () => COLORS[next++ % COLORS.length]
  return commits.map(c => {
    const converging = lanes.flatMap((l, i) => (l?.sha === c.sha ? [i] : []))
    let lane = converging[0]
    let color
    if (lane === undefined) {
      lane = lanes.findIndex(l => !l)
      if (lane < 0) lane = lanes.length
      color = newColor() // branch tip: new branch, new color
    } else color = lanes[lane].color

    const incoming = lanes.flatMap((l, i) =>
      l ? [{ from: l.origin ?? i, to: l.sha === c.sha ? lane : i, color: l.color }] : [])

    const after = lanes.map(l => l && { sha: l.sha, color: l.color })
    converging.forEach(i => (after[i] = null))
    after[lane] = null
    c.parents.forEach((p, k) => {
      let slot = lane
      if (k > 0) { // extra parent of a merge: opens a new lane with its own color
        slot = after.findIndex((l, i) => !l && i !== lane)
        if (slot < 0) slot = Math.max(after.length, lane + 1)
      }
      after[slot] = { sha: p, color: k ? newColor() : color, origin: k ? lane : undefined }
    })
    while (after.length && !after[after.length - 1]) after.pop()
    lanes = after
    return { lane, color, incoming }
  })
}
