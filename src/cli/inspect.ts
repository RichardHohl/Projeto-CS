#!/usr/bin/env tsx
/**
 * Phase 1 CLI: inspect a demo file.
 * Usage: npm run inspect -- <path-to-demo.dem>
 * Prints: map, score, round list, kills (who killed who, weapon, headshot, tick).
 */
import { parseDemo, demoExists } from '../parser/demo.js'
import { computeMatchStats } from '../stats/compute.js'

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
const match = computeMatchStats(demo)

console.log('=== DEMO INSPECT ===')
console.log(`File:     ${demo.path}`)
console.log(`Map:      ${match.mapName}`)
if (match.serverName) console.log(`Server:   ${match.serverName}`)
console.log(`Players:  ${demo.players.length}`)
for (const p of demo.players) {
  console.log(`  - ${p.name} (${p.steamid}) team=${p.teamNumber}`)
}

console.log(`\n=== SCORE: TeamA(T-start) ${match.scoreT} - ${match.scoreCT} TeamB(CT-start) (${match.totalRounds} rounds) ===`)
for (const r of match.rounds) {
  const reason = (demo.roundEnds.find((e) => e.roundNumber === r.roundNumber)?.reason as string) ?? ''
  console.log(
    `  Round ${String(r.roundNumber).padStart(2)}: side=${r.winner ?? '?'} team=${r.winnerTeam ?? '?'}${reason ? ` (${reason})` : ''}  ` +
    `(A ${r.tScoreAfter} - ${r.ctScoreAfter} B)`,
  )
}

console.log(`\n=== KILLS (${match.kills.length}) ===`)
for (const k of [...match.kills].sort((a, b) => a.tick - b.tick)) {
  const atk = k.attackerName ?? k.attackerSteamid ?? 'WORLD'
  const vic = k.victimName ?? k.victimSteamid ?? '?'
  const flags = [
    k.headshot ? 'HS' : '',
    k.isTeamkill ? 'TK' : '',
    k.isWorldKill ? 'world' : '',
    k.noscope ? 'noscope' : '',
    k.thrusmoke ? 'thrusmoke' : '',
    k.penetration ? 'pen' : '',
    k.revenge ? 'revenge' : '',
    k.dominated ? 'dominated' : '',
  ].filter(Boolean).join(',')
  console.log(
    `  r${String(k.roundNumber).padStart(2)} tick=${String(k.tick).padStart(6)}  ` +
    `${atk}  --[${k.weapon ?? '?'}${flags ? ` | ${flags}` : ''}]-->  ${vic}`,
  )
}
