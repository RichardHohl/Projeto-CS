import { describe, it, expect } from 'vitest'
import { computeMatchStats } from '../src/stats/compute.js'
import type { ParsedDemo } from '../src/parser/demo.js'

/**
 * Synthetic 4-player demo for Phase 4A stats.
 *
 * Players: Alice(111,T) Bob(222,CT) Carol(333,T) Dave(444,CT)
 *
 * Round 1 (T wins):
 *   t1100 Dave kills Carol        -> Carol dies; teammate Alice kills Dave at
 *                                  t1150 (within 5s) => Carol's death TRADED
 *   t1150 Alice kills Dave        -> also Alice's 1st kill
 *   t1200 Alice kills Bob         -> Alice 2nd kill same round = 2K multikill;
 *                                  Bob's death has assister Dave on SAME team
 *                                  (CT) => must NOT count as assist
 *   alive end r1: Alice alive (T), rest dead -> T wins, Alice clutch won
 *
 * Round 2 (CT wins):
 *   t2100 Bob kills Alice
 *   t2200 Bob kills Carol         -> Bob 2K multikill; assister Dave (CT,
 *                                  enemy of Carol) => Dave assist + flash
 *   alive end r2: Bob+Dave alive (CT), T all dead -> CT wins; Carol is the
 *   last T death with 0 T survivors => Carol clutch LOST
 */
function makeDemo(): ParsedDemo {
  return {
    path: 'synthetic4a.dem',
    header: { map_name: 'de_test' },
    players: [
      { steamid: '111', name: 'Alice', teamNumber: 2 },
      { steamid: '222', name: 'Bob', teamNumber: 3 },
      { steamid: '333', name: 'Carol', teamNumber: 2 },
      { steamid: '444', name: 'Dave', teamNumber: 3 },
    ],
    roundStarts: [1, 2].map((n) => ({ tick: n * 1000, roundNumber: n, isWarmup: false })),
    roundEnds: [1, 2].map((n) => ({ tick: n * 1000 + 500, roundNumber: n, isWarmup: false })),
    deaths: [
      {
        tick: 1100, roundNumber: 1, isWarmup: false,
        attackerSteamid: '444', attackerName: 'Dave', attackerTeamNum: 3,
        victimSteamid: '333', victimName: 'Carol', victimTeamNum: 2,
        weapon: 'AK-47', headshot: false,
      },
      {
        tick: 1150, roundNumber: 1, isWarmup: false,
        attackerSteamid: '111', attackerName: 'Alice', attackerTeamNum: 2,
        victimSteamid: '444', victimName: 'Dave', victimTeamNum: 3,
        weapon: 'AK-47', headshot: false,
      },
      {
        tick: 1200, roundNumber: 1, isWarmup: false,
        attackerSteamid: '111', attackerName: 'Alice', attackerTeamNum: 2,
        victimSteamid: '222', victimName: 'Bob', victimTeamNum: 3,
        // Same-team assister (Dave is CT like Bob) -> must be ignored
        assisterSteamid: '444', assisterName: 'Dave', assisterTeamNum: 3,
        assistedFlash: false,
        weapon: 'AK-47', headshot: false,
      },
      {
        tick: 2100, roundNumber: 2, isWarmup: false,
        attackerSteamid: '222', attackerName: 'Bob', attackerTeamNum: 3,
        victimSteamid: '111', victimName: 'Alice', victimTeamNum: 2,
        weapon: 'AK-47', headshot: false,
      },
      {
        tick: 2200, roundNumber: 2, isWarmup: false,
        attackerSteamid: '222', attackerName: 'Bob', attackerTeamNum: 3,
        victimSteamid: '333', victimName: 'Carol', victimTeamNum: 2,
        assisterSteamid: '444', assisterName: 'Dave', assisterTeamNum: 3,
        assistedFlash: true,
        weapon: 'AK-47', headshot: false,
      },
    ],
    hurts: [
      // Alice deals HE damage to Bob in r1 -> utility damage
      { tick: 1050, roundNumber: 1, isWarmup: false, attackerSteamid: '111', attackerTeamNum: 2, victimSteamid: '222', victimTeamNum: 3, damage: 40, weapon: 'hegrenade' },
      // Bob deals rifle damage to Alice in r2 -> NOT utility
      { tick: 2150, roundNumber: 2, isWarmup: false, attackerSteamid: '222', attackerTeamNum: 3, victimSteamid: '111', victimTeamNum: 2, damage: 50, weapon: 'AK-47' },
    ],
    grenadeThrows: [],
    aliveAtRoundEnd: new Map([
      [1, [
        { steamid: '111', teamNum: 2, isAlive: true },
        { steamid: '333', teamNum: 2, isAlive: false },
        { steamid: '222', teamNum: 3, isAlive: false },
        { steamid: '444', teamNum: 3, isAlive: false },
      ]],
      [2, [
        { steamid: '111', teamNum: 2, isAlive: false },
        { steamid: '333', teamNum: 2, isAlive: false },
        { steamid: '222', teamNum: 3, isAlive: true },
        { steamid: '444', teamNum: 3, isAlive: true },
      ]],
    ]),
    bombEvents: [],
    positions: new Map(),
    nadePaths: new Map(),
  }
}

describe('phase 4a stats', () => {
  const match = computeMatchStats(makeDemo())
  const byId = (id: string) => match.players.find((p) => p.steamid === id)!
  const alice = byId('111')
  const bob = byId('222')
  const carol = byId('333')
  const dave = byId('444')

  it('counts only enemy assists (same-team assister ignored)', () => {
    expect(carol.assists).toBe(0)
    expect(dave.assists).toBe(1) // flash assist on Carol's r2 death
    expect(dave.flashAssists).toBe(1)
    expect(alice.assists).toBe(0)
    expect(bob.assists).toBe(0) // Dave's assist on Bob's death was same-team
  })

  it('computes KAST (kill / assist / survive / traded)', () => {
    // Alice: r1 kill+survive, r2 nothing -> 1/2 = 50%
    expect(alice.kastPercent).toBe(50)
    // Carol: r1 traded death + r2 nothing -> 50%
    expect(carol.kastPercent).toBe(50)
    // Bob: r1 died untraded, r2 2 kills+survive -> 50%
    expect(bob.kastPercent).toBe(50)
    // Dave: r1 traded death (Bob killed Alice 50 ticks after Dave died),
    //      r2 assist+survive -> 100%
    expect(dave.kastPercent).toBe(100)
  })

  it('counts multikills (exactly 2 kills in a round)', () => {
    expect(alice.multiKills2).toBe(1)
    expect(alice.multiKills3).toBe(0)
    expect(bob.multiKills2).toBe(1)
    expect(carol.multiKills2).toBe(0)
    expect(dave.aces).toBe(0)
  })

  it('counts clutch lost (last death of losing team, no survivors)', () => {
    // r2 CT wins; Carol was last T death and T had 0 survivors -> clutch lost
    expect(carol.clutchLost).toBe(1)
    expect(alice.clutchLost).toBe(0) // died earlier in r2
    // r1 T wins; last CT death was Bob but Dave died AFTER Bob? order:
    // Dave t1150, Bob t1200 -> Bob is last CT death, CT 0 survivors -> Bob clutch lost
    expect(bob.clutchLost).toBe(1)
  })

  it('counts clutch won separately', () => {
    expect(alice.clutches).toBe(1) // sole T alive at end of r1
    expect(dave.clutches).toBe(0) // 2 CT alive at end of r2
  })

  it('computes utility damage (grenade damage only, enemy only)', () => {
    expect(alice.utilityDamage).toBe(40) // HE on Bob r1
    expect(bob.utilityDamage).toBe(0) // rifle damage doesn't count
    expect(carol.utilityDamage).toBe(0)
  })

  it('computes rating as a positive approximation', () => {
    // Spot-check the formula wiring: Alice KPR=1.0 DPR=0.5 APR=0 KAST=50%
    // ADR=20 -> rating ≈ 1.09 (hand-computed from the documented formula).
    expect(alice.rating).toBeCloseTo(1.09, 2)
    // Dave contributed every round (KAST 100%) -> clearly above Carol (0)
    expect(dave.rating).toBeGreaterThan(carol.rating)
  })
})
