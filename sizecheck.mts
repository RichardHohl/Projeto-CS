import { parseDemo } from './src/parser/demo.js'
import { computeMatchStats } from './src/stats/compute.js'
import { compactSample } from './src/parser/positions.js'
const d = parseDemo('fixtures/ninjas-in-pyjamas-vs-vitality-m1-dust2.dem')
const m = computeMatchStats(d)
let samples = 0, bytes = 0
for (const r of m.rounds) {
  const pos = r.positions ?? []
  samples += pos.length
  bytes += JSON.stringify(pos).length
}
console.log(`rounds=${m.rounds.length} samples=${samples} jsonBytes=${bytes} (~${(bytes/1048576).toFixed(2)} MB)`)
