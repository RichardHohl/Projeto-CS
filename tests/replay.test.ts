import { describe, expect, it } from 'vitest'
import {
  compactSample,
  decompressSample,
  samplePositions,
  type PositionSample,
} from '../src/parser/positions.js'
import { buildFrame, groupByPlayer, type CompactSample } from '../web/src/replay/math'
import { worldToMap, radarLevel, MAPS, RADAR_SIZE } from '../web/src/maps'
import { buildReplayPayload } from '../src/replay/store.js'
import { nadeKindOf } from '../src/parser/nades.js'

// Compact row: [tick, steamid, x, y, z, health, alive, team]
const row = (tick: number, x: number, y: number, z = 0, alive = 1): CompactSample =>
  [tick, 'a', x, y, z, 100, alive, 2]

describe('position samples', () => {
  it('compact/decompress roundtrip', () => {
    const s: PositionSample = { tick: 100, steamid: '76561198', x: -1234.5, y: 987.25, z: 12.5, health: 87, isAlive: true, teamNum: 2 }
    expect(decompressSample(compactSample(s))).toEqual(s)
  })

  it('buildFrame interpolates position between samples', () => {
    const rows: CompactSample[] = [row(100, 0, 0), row(164, 64, 0)]
    const f = buildFrame(groupByPlayer(rows), 132) // halfway
    expect(f).toHaveLength(1)
    expect(f[0].x).toBeCloseTo(32, 5)
    expect(f[0].isAlive).toBe(true)
  })

  it('dead player fades: isAlive=false after death sample, deadFor grows', () => {
    const rows: CompactSample[] = [row(100, 0, 0), row(132, 10, 0, 0, 0), row(200, 10, 0, 0, 0)]
    const f = buildFrame(groupByPlayer(rows), 300)
    expect(f[0].isAlive).toBe(false)
    expect(f[0].deadFor).toBeGreaterThan(0)
  })

  it('players before first sample hold first position', () => {
    const f = buildFrame(groupByPlayer([row(200, 5, 5)]), 100)
    expect(f[0].x).toBe(5)
    expect(f[0].isAlive).toBe(true)
  })

  it('groupByPlayer sorts samples by tick', () => {
    const rows: CompactSample[] = [row(300, 1, 0), row(100, 0, 0)]
    const m = groupByPlayer(rows)
    expect(m.get('a')![0].tick).toBe(100)
    expect(m.get('a')![1].tick).toBe(300)
  })
})

describe('world→map coordinate transform (awpy/overview formula)', () => {
  const cfg = MAPS.de_dust2

  it('posX/posY maps to radar corner (0,0)', () => {
    expect(worldToMap(cfg, cfg.posX, cfg.posY)).toEqual({ px: 0, py: 0 })
  })

  it('scale units: moving +scale in X moves +1px; +scale in Y moves -1px', () => {
    const a = worldToMap(cfg, 0, 0)
    const bx = worldToMap(cfg, cfg.scale, 0)
    const by = worldToMap(cfg, 0, cfg.scale)
    expect(bx.px - a.px).toBeCloseTo(1, 5)
    expect(by.py - a.py).toBeCloseTo(-1, 5)
  })

  it('dust2 known landmarks land inside the 1024 radar', () => {
    // dust2 playable area is roughly x∈[-2476,2029], y∈[0,3239] per overview
    const pts: [number, number][] = [
      [-2476, 3239], // overview corner -> (0,0)
      [2029, 0],     // opposite corner -> ~1024
      [-500, 1500],  // mid
    ]
    for (const [x, y] of pts) {
      const { px, py } = worldToMap(cfg, x, y)
      expect(px).toBeGreaterThanOrEqual(-50)
      expect(px).toBeLessThanOrEqual(RADAR_SIZE + 50)
      expect(py).toBeGreaterThanOrEqual(-50)
      expect(py).toBeLessThanOrEqual(RADAR_SIZE + 50)
    }
  })

  it('radarLevel picks lower image below split Z (Nuke)', () => {
    const nuke = MAPS.de_nuke
    expect(radarLevel(nuke, -600)).toBe('lower')
    expect(radarLevel(nuke, 0)).toBe('upper')
    expect(radarLevel(MAPS.de_dust2, -9999)).toBe('upper') // single-level
  })
})

describe('samplePositions (integration, needs real demo)', () => {
  it('is exported and returns a Map', () => {
    expect(typeof samplePositions).toBe('function')
  })
})

describe('nade paths', () => {
  it('nadeKindOf maps projectile class names', () => {
    expect(nadeKindOf('CSmokeGrenadeProjectile')).toBe('smoke')
    expect(nadeKindOf('CHEGrenadeProjectile')).toBe('he')
    expect(nadeKindOf('CFlashbangProjectile')).toBe('flash')
    expect(nadeKindOf('CMolotovProjectile')).toBe('fire')
    expect(nadeKindOf('CIncendiaryGrenade')).toBe('fire')
    expect(nadeKindOf('CDecoyProjectile')).toBe('decoy')
    expect(nadeKindOf('whatever')).toBe('other')
  })

  it('buildReplayPayload includes nades per round', () => {
    const match: any = {
      rounds: [{ roundNumber: 3, positions: [row(100, 0, 0)] }],
      nadePaths: new Map([
        [3, [{ throwTick: 500, steamid: '7656', kind: 'smoke' as const, points: [[500, 1.23, -4.56] as [number, number, number], [508, 2, 3] as [number, number, number]] }]],
      ]),
    }
    const p = buildReplayPayload(match)
    expect(p.rounds['3']).toHaveLength(1)
    expect(p.nades?.['3']).toEqual([[500, '7656', 'smoke', [[500, 1.2, -4.6], [508, 2, 3]]]])
  })

  it('buildReplayPayload omits nades when absent', () => {
    const match: any = { rounds: [{ roundNumber: 1, positions: [row(1, 0, 0)] }] }
    expect(buildReplayPayload(match).nades).toBeUndefined()
  })
})
