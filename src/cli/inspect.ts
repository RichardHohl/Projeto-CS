#!/usr/bin/env tsx
/**
 * Phase 1 CLI: inspect a demo file.
 * Usage: npm run inspect -- <path-to-demo.dem>
 * Prints: map, score, round list, kills (who killed who, weapon, headshot, tick).
 */
import { parseDemo, demoExists } from '../parser/demo.js'

function argPath(): string {
  const p = process.argv[2] ?? process.env.DEMO_PATH
  if (!p) {
    console.error('Usage: npm run inspect -- <path-to-demo.dem>')
    process.exit(1)
  }
  if (!demoExists(p)) {
    console.error(`Demo file not found: ${p}`)
    process.exit(1)
  }
  return p
}

const demo = parseDemo(argPath())
const playDeaths = demo.deaths.filter((d) => !d.isWarmup && (d.roundNumber ?? 0) > 0)

console.log('=== DEMO INSPECT ===')
console.log(`File:     ${demo.path}`)
console.log(`Map:      ${demo.header.map_name ?? 'unknown'}`)
if (demo.header.server_name) console.log(`Server:   ${demo.header.server_name}`)
console.log(`Players:  ${demo.players.length}`)
for (const p of demo.players) {
  console.log(`  - ${p.name} (${p.steamid}) team=${p.teamNumber}`)
}

// Score comes from round winners inferred by alive state at round end
// (same logic as the stats engine, kept simple here).
const playRounds = new Set<number>()
for (const r of demo.roundStarts) if (!r.isWarmup && (r.roundNumber ?? 0) > 0) playRounds.add(r.roundNumber!)
for (const d of playDeaths) if (d.roundNumber != null) playRounds.add(d.roundNumber)
for (const k of demo.aliveAtRoundEnd.keys()) playRounds.add(k)

let scoreT = 0
let scoreCT = 0
const roundLines: string[] = []
for (const rn of [...playRounds].sort((a, b) => a - b)) {
  const alive = demo.aliveAtRoundEnd.get(rn) ?? []
  const tAlive = alive.some((r) => r.teamNum === 2 && r.isAlive)
  const ctAlive = alive.some((r) => r.teamNum === 3 && r.isAlive)
  let winner = '?'
  if (tAlive && !ctAlive) { winner = 'T'; scoreT++ }
  else if (ctAlive && !tAlive) { winner = 'CT'; scoreCT++ }
  roundLines.push(`  Round ${String(rn).padStart(2)}: winner=${winner}  (T ${scoreT} - ${scoreCT} CT)`)
}

console.log(`\n=== SCORE: T ${scoreT} - ${scoreCT} CT (${playRounds.size} rounds) ===`)
console.log(roundLines.join('\n'))

console.log(`\n=== KILLS (${playDeaths.length}) ===`)
for (const d of playDeaths.sort((a, b) => a.tick - b.tick)) {
  const atk = d.attackerName ?? d.attackerSteamid ?? 'WORLD'
  const vic = d.victimName ?? d.victimSteamid ?? '?'
  const flags = [
    d.headshot ? 'HS' : '',
    d.isWarmup ? 'warmup' : '',
    d.attackerTeamNum != null && d.attackerTeamNum === d.victimTeamNum ? 'TK' : '',
  ].filter(Boolean).join(',')
  console.log(
    `  r${String(d.roundNumber ?? '?').padStart(2)} tick=${String(d.tick).padStart(6)}  ` +
    `${atk}  --[${d.weapon ?? '?'}${flags ? ` | ${flags}` : ''}]-->  ${vic}`,
  )
}
