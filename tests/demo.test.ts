import { describe, it, expect } from 'vitest'
import { existsSync, readdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDemo } from '../src/parser/demo.js'
import { computeMatchStats } from '../src/stats/compute.js'
import type { MatchAnalysis } from '../src/stats/types.js'

/**
 * Integration tests against real demos in /fixtures (or DEMO_PATH).
 * Activate automatically once .dem files are present; skipped otherwise.
 */
function findFixtures(): string[] {
  if (process.env.DEMO_PATH && existsSync(process.env.DEMO_PATH)) return [process.env.DEMO_PATH]
  const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'fixtures')
  if (!existsSync(dir)) return []
  return readdirSync(dir)
    .filter((f) => f.toLowerCase().endsWith('.dem'))
    .map((f) => join(dir, f))
}

const fixtures = findFixtures()
if (fixtures.length === 0) {
  console.warn('[tests] No .dem file found in fixtures/ — integration tests skipped. Add one to enable them.')
}

for (const fixture of fixtures) {
  // Only parse when running this suite (skipped suites must not touch files).
  const match: MatchAnalysis | null = existsSync(fixture)
    ? computeMatchStats(parseDemo(fixture))
    : null
  const name = fixture.split('/').pop()

  describe.skipIf(!match)(`demo parsing (fixture: ${name})`, () => {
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
      // scoreT/scoreCT are TEAM-of-record scores ('A' started T, 'B' started CT),
      // while rounds[].winner is the winning SIDE — they differ when sides swap.
      const aWins = m().rounds.filter((r) => r.winnerTeam === 'A').length
      const bWins = m().rounds.filter((r) => r.winnerTeam === 'B').length
      const unknown = m().rounds.filter((r) => r.winnerTeam == null).length
      expect(aWins).toBe(m().scoreT)
      expect(bWins).toBe(m().scoreCT)
      // MVP: winner inference should resolve nearly every round.
      expect(unknown).toBeLessThanOrEqual(Math.ceil(m().totalRounds * 0.1))
    })
  })
}
