// Performance budget: builds a repo with N commits (default 100k, ~15% merges across 20 branches) with git fast-import,
// then times what the app does on open: the first log page, the whole log, and the graph layout over it.
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { layout } from '../web/src/graph/layout.js'

const N = +process.argv[2] || 100000
const dir = mkdtempSync(join(tmpdir(), 'gs-bench-'))
const git = (...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', maxBuffer: 1 << 30 })
git('init', '-q', '-b', 'main')
let s = '', t = 1700000000
const heads = Array.from({ length: 20 }, (_, i) => `refs/heads/b${i}`)
const last = {}
for (let i = 1; i <= N; i++) {
  const b = heads[i % 20]
  const merge = i % 7 === 0 && last[heads[(i + 3) % 20]]
  s += `commit ${b}\nmark :${i}\ncommitter T <t@t.t> ${t += 60} +0000\ndata 8\nc${String(i).padStart(6, '0')}\n`
  if (last[b]) s += `from :${last[b]}\n`
  if (merge) s += `merge :${last[heads[(i + 3) % 20]]}\n`
  s += `M 100644 inline f.txt\ndata 7\nv${String(i).padStart(6, '0')}\n\n`
  last[b] = i
}
const t0 = performance.now()
spawnSync('git', ['fast-import', '--quiet'], { cwd: dir, input: s, maxBuffer: 1 << 30 })
console.log(`repo with ${N} commits built in ${((performance.now() - t0) / 1000).toFixed(1)}s at ${dir}`)

const F = '\x1f'
const log = (...a) => git('log', '--all', '--topo-order', `--format=%H${F}%P${F}%an${F}%at${F}%s${F}%D${F}%ae`, ...a)
const parse = out => out.split('\n').filter(Boolean).map(l => { const [sha, p] = l.split(F); return { sha, parents: p ? p.split(' ') : [] } })
let m = performance.now(); const first = parse(log('-n', '500')); const tFirst = performance.now() - m
m = performance.now(); const everything = parse(log()); const tAll = performance.now() - m
m = performance.now(); layout(everything); const tLayout = performance.now() - m
console.log(`first page (500): ${tFirst.toFixed(0)} ms | whole log (${everything.length}): ${tAll.toFixed(0)} ms | layout of all: ${tLayout.toFixed(0)} ms | heap: ${(process.memoryUsage().heapUsed / 1048576).toFixed(0)} MB`)
