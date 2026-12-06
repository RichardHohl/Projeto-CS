import { describe, it, expect } from 'vitest'
import { existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDemo } from '../src/parser/demo.js'
import { computeMatchStats } from '../src/stats/compute.js'
import type { MatchAnalysis } from '../src/stats/types.js'

/**
 * Integration tests against the real demo in /fixtures.
 * These activate automatically once you drop a .dem file into fixtures/
 * (or set DEMO_PATH). Until then they are skipped.
 */
function findFixture(): string | null {
  if (process.env.DEMO_PATH && existsSync(process.env.DEMO_PATH)) return process.env.DEMO_PATH
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')
  if (!existsSync(dir)) return null
  const file = readdirSync(dir).find((f) => f.toLowerCase().endsWith('.dem'))
  return file ? join(dir, file) : null
}

const fixture = findFixture()
if (!fixture) {
  console.warn('[tests] No .dem file found in fixtures/ — integration tests skipped. Add one to enable them.')
}

// Only parse when a fixture exists (skipped suites must not touch the file).
const match: MatchAnalysis | null = fixture ? computeMatchStats(parseDemo(fixture)) : null

describe.skipIf(!match)('demo parsing (fixture)', () => {
  const m = () => match!

  it('reads the map name from the header', () => {
    expect(m().mapName).toBeTruthy()
    expect(m().mapName).not.toBe('unknown')
  })

  it('finds a plausible roster', () => {
    expect(m().players.length).toBeGreaterThanOrEqual(2)
  })

  it('counts a plausible number of rounds', () => {
    expect(m().totalRounds).toBeGreaterThanOrEqual(1)
    expect(m().rounds.length).toBe(m().totalRounds)
  })

  it('has kills consistent with deaths', () => {
    const totalKills = m().players.reduce((a, p) => a + p.kills, 0)
    const totalDeaths = m().players.reduce((a, p) => a + p.deaths, 0)
    // Kills may differ from deaths due to teamkills/world kills; allow drift.
    expect(Math.abs(totalKills - totalDeaths)).toBeLessThanOrEqual(totalDeaths * 0.2 + 2)
  })

  it('computes finite stats for every player', () => {
    for (const p of m().players) {
      expect(Number.isFinite(p.kd)).toBe(true)
      expect(Number.isFinite(p.adr)).toBe(true)
      expect(p.headshotPercent).toBeGreaterThanOrEqual(0)
      expect(p.headshotPercent).toBeLessThanOrEqual(100)
      expect(p.killsPerRound).toBeGreaterThanOrEqual(0)
    }
  })

  it('round winners are consistent with the final score', () => {
    const tWins = m().rounds.filter((r) => r.winner === 'T').length
    const ctWins = m().rounds.filter((r) => r.winner === 'CT').length
    const unknown = m().rounds.filter((r) => r.winner == null).length
    expect(tWins).toBe(m().scoreT)
    expect(ctWins).toBe(m().scoreCT)
    // MVP: winner inference should resolve nearly every round.
    expect(unknown).toBeLessThanOrEqual(Math.ceil(m().totalRounds * 0.1))
  })
})
