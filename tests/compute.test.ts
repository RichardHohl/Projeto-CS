import { describe, it, expect } from 'vitest'
import { computeMatchStats } from '../src/stats/compute.js'
import type { ParsedDemo } from '../src/parser/demo.js'

/**
 * Synthetic demo data: 3 rounds, 2 players (A=T, B=CT).
 * Round 1: A kills B (AK, headshot) -> T wins
 * Round 2: B kills A (USP) -> CT wins; A dies to world in round 3
 * Round 3: A kills B (knife) then B kills A -> CT wins? winner set via alive rows.
 */
function makeDemo(): ParsedDemo {
  return {
    path: 'synthetic.dem',
    header: { map_name: 'de_test' },
    players: [
      { steamid: '111', name: 'Alice', teamNumber: 2 },
      { steamid: '222', name: 'Bob', teamNumber: 3 },
    ],
    roundStarts: [1, 2, 3].map((n) => ({ tick: n * 1000, roundNumber: n, isWarmup: false })),
    roundEnds: [1, 2, 3].map((n) => ({ tick: n * 1000 + 500, roundNumber: n, isWarmup: false })),
    deaths: [
      // round 1: Alice kills Bob, headshot, AK-47
      {
        tick: 1100, roundNumber: 1, isWarmup: false,
        attackerSteamid: '111', attackerName: 'Alice', attackerTeamNum: 2,
        victimSteamid: '222', victimName: 'Bob', victimTeamNum: 3,
        weapon: 'AK-47', headshot: true,
      },
      // round 2: Bob kills Alice, USP-S
      {
        tick: 2100, roundNumber: 2, isWarmup: false,
        attackerSteamid: '222', attackerName: 'Bob', attackerTeamNum: 3,
        victimSteamid: '111', victimName: 'Alice', victimTeamNum: 2,
        weapon: 'USP-S', headshot: false,
      },
      // round 3: Alice kills Bob (knife), Bob kills Alice (AWP headshot)
      {
        tick: 3100, roundNumber: 3, isWarmup: false,
        attackerSteamid: '111', attackerName: 'Alice', attackerTeamNum: 2,
        victimSteamid: '222', victimName: 'Bob', victimTeamNum: 3,
        weapon: 'Knife', headshot: false,
      },
      {
        tick: 3200, roundNumber: 3, isWarmup: false,
        attackerSteamid: '222', attackerName: 'Bob', attackerTeamNum: 3,
        victimSteamid: '111', victimName: 'Alice', victimTeamNum: 2,
        weapon: 'AWP', headshot: true,
      },
      // warmup kill must be ignored
      {
        tick: 100, roundNumber: 0, isWarmup: true,
        attackerSteamid: '111', victimSteamid: '222', weapon: 'AK-47', headshot: true,
      },
    ],
    hurts: [
      // Alice deals 100 dmg in r1, 50 in r3 -> ADR = 150/3 = 50
      { tick: 1050, roundNumber: 1, isWarmup: false, attackerSteamid: '111', victimSteamid: '222', damage: 100, weapon: 'AK-47' },
      { tick: 3050, roundNumber: 3, isWarmup: false, attackerSteamid: '111', victimSteamid: '222', damage: 50, weapon: 'Knife' },
      // Bob deals 78 in r2 -> ADR = 26
      { tick: 2050, roundNumber: 2, isWarmup: false, attackerSteamid: '222', victimSteamid: '111', damage: 78, weapon: 'USP-S' },
    ],
    grenadeThrows: [
      { steamid: '111', name: 'Alice', grenadeType: 'SmokeGrenade', tick: 900 },
      { steamid: '222', name: 'Bob', grenadeType: 'HEGrenade', tick: 1900 },
      { steamid: '222', name: 'Bob', grenadeType: 'HEGrenade', tick: 1901 }, // same entity dup? entity dedup happens earlier; count anyway? -> we count each entry
    ],
    // alive at round end: r1 T alive (Alice), r2 CT alive (Bob), r3 CT alive (Bob)
    aliveAtRoundEnd: new Map([
      [1, [
        { steamid: '111', teamNum: 2, isAlive: true },
        { steamid: '222', teamNum: 3, isAlive: false },
      ]],
      [2, [
        { steamid: '111', teamNum: 2, isAlive: false },
        { steamid: '222', teamNum: 3, isAlive: true },
      ]],
      [3, [
        { steamid: '111', teamNum: 2, isAlive: false },
        { steamid: '222', teamNum: 3, isAlive: true },
      ]],
    ]),
    bombEvents: [],
    positions: new Map(),
    nadePaths: new Map(),
  }
}

describe('computeMatchStats', () => {
  const match = computeMatchStats(makeDemo())
  const alice = match.players.find((p) => p.steamid === '111')!
  const bob = match.players.find((p) => p.steamid === '222')!

  it('computes map, score and round count', () => {
    expect(match.mapName).toBe('de_test')
    expect(match.totalRounds).toBe(3)
    expect(match.scoreT).toBe(1)
    expect(match.scoreCT).toBe(2)
  })

  it('computes kills and deaths per player', () => {
    expect(alice.kills).toBe(2)
    expect(alice.deaths).toBe(2)
    expect(bob.kills).toBe(2)
    expect(bob.deaths).toBe(2)
  })

  it('computes K/D', () => {
    expect(alice.kd).toBe(1)
    expect(bob.kd).toBe(1)
  })

  it('computes ADR from player_hurt damage', () => {
    expect(alice.adr).toBe(50) // 150 dmg / 3 rounds
    expect(bob.adr).toBe(26) // 78 / 3
  })

  it('computes headshot percentage', () => {
    expect(alice.headshotPercent).toBe(50) // 1 HS (AK) of 2 kills
    expect(bob.headshotPercent).toBe(50) // 1 HS (AWP) of 2 kills
  })

  it('counts opening duels (first enemy kill per round)', () => {
    // r1: Alice>Bob -> Alice +1W, Bob +1L
    // r2: Bob>Alice -> Bob +1W, Alice +1L
    // r3: first kill Alice>Bob -> Alice +1W, Bob +1L (second kill ignored)
    expect(alice.openingDuelsWon).toBe(2)
    expect(alice.openingDuelsLost).toBe(1)
    expect(alice.openingDuelWinPercent).toBeCloseTo(66.7, 1)
    expect(bob.openingDuelsWon).toBe(1)
    expect(bob.openingDuelsLost).toBe(2)
  })

  it('computes kills per round', () => {
    expect(alice.killsPerRound).toBeCloseTo(0.67, 2)
    expect(bob.killsPerRound).toBeCloseTo(0.67, 2)
  })

  it('counts clutches (sole survivor of winning team at round end)', () => {
    // r1: T wins, Alice sole alive T -> Alice clutch
    // r2: CT wins, Bob sole alive CT -> Bob clutch
    // r3: CT wins, Bob sole alive CT -> Bob clutch
    expect(alice.clutches).toBe(1)
    expect(bob.clutches).toBe(2)
  })

  it('ignores warmup kills', () => {
    expect(match.kills).toHaveLength(4)
  })

  it('flags headshots and weapons on kill records', () => {
    const hsKill = match.kills.find((k) => k.weapon === 'AWP')!
    expect(hsKill.headshot).toBe(true)
    expect(hsKill.attackerSteamid).toBe('222')
    expect(hsKill.victimSteamid).toBe('111')
  })
})
