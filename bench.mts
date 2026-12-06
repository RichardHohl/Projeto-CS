import { parseDemo } from './src/parser/demo.js'
import { computeMatchStats } from './src/stats/compute.js'
const path = process.argv[2] ?? 'fixtures/furia-vs-natus-vincere-m1-ancient.dem'
const t0 = Date.now()
const d = parseDemo(path)
const t1 = Date.now()
const m = computeMatchStats(d)
const t2 = Date.now()
let samples = 0
for (const r of m.rounds) samples += r.positions?.length ?? 0
console.log(`RESULT parseMs=${t1-t0} computeMs=${t2-t1} rounds=${m.totalRounds} posSamples=${samples}`)
