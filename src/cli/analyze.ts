#!/usr/bin/env tsx
/**
 * Phase 2 CLI: compute per-player stats for a demo and optionally save to Supabase.
 * Usage: npm run analyze -- <path-to-demo.dem> [--save]
 */
import { config } from 'dotenv'
config()

import { parseDemo, demoExists } from '../parser/demo.js'
import { computeMatchStats } from '../stats/compute.js'
import { saveMatch } from '../db/save.js'

const args = process.argv.slice(2)
const demoPath = args.find((a) => !a.startsWith('--')) ?? process.env.DEMO_PATH
const shouldSave = args.includes('--save')

if (!demoPath) {
  console.error('Usage: npm run analyze -- <path-to-demo.dem> [--save]')
  process.exit(1)
}
if (!demoExists(demoPath)) {
  console.error(`Demo file not found: ${demoPath}`)
  process.exit(1)
}

console.log(`Parsing ${demoPath} ...`)
const demo = parseDemo(demoPath)
const match = computeMatchStats(demo)

console.log(`\n=== ${match.mapName} — TeamA(T-start) ${match.scoreT} x ${match.scoreCT} TeamB(CT-start) — ${match.totalRounds} rounds ===\n`)
console.log(
  'Player'.padEnd(20) +
  'K'.padStart(4) + 'D'.padStart(4) + 'K/D'.padStart(7) +
  'ADR'.padStart(7) + 'HS%'.padStart(7) +
  'OD W/L'.padStart(10) + 'OD%'.padStart(7) +
  'K/R'.padStart(7) + 'CLU'.padStart(5) + 'NADES'.padStart(7),
)
for (const p of match.players) {
  console.log(
    p.name.slice(0, 19).padEnd(20) +
    String(p.kills).padStart(4) +
    String(p.deaths).padStart(4) +
    p.kd.toFixed(2).padStart(7) +
    p.adr.toFixed(1).padStart(7) +
    p.headshotPercent.toFixed(1).padStart(7) +
    `${p.openingDuelsWon}/${p.openingDuelsLost}`.padStart(10) +
    p.openingDuelWinPercent.toFixed(1).padStart(7) +
    p.killsPerRound.toFixed(2).padStart(7) +
    String(p.clutches).padStart(5) +
    String(p.grenadesThrown).padStart(7),
  )
}

if (shouldSave) {
  console.log('\nSaving to Supabase ...')
  const id = await saveMatch(match, demo.path)
  console.log(`Saved match ${id}`)
} else {
  console.log('\n(Dry run — pass --save to write to Supabase)')
}
