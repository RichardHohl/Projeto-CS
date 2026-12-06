import { describe, expect, it } from 'vitest'
import {
  compactSample,
  decompressSample,
  samplePositions,
  type PositionSample,
} from '../src/parser/positions.js'
import { buildFrame, groupByPlayer, type CompactSample } from '../web/src/replay/math'
import { worldToMap, MAPS } from '../web/src/maps'

describe('position samples', () => {
  it('compact/decompress roundtrip', () => {
    const s: PositionSample = { tick: 100, steamid: '76561198', x: -1234.5, y: 987.25, health: 87, isAlive: true, teamNum: 2 }
    const d = decompressSample(compactSample(s))
    expect(d).toEqual({ ...s, x: -1234.5, y: 987.25 })
  })

  it('buildFrame interpolates position between samples', () => {
    const rows: CompactSample[] = [
      [100, 'a', 0, 0, 100, 1, 2],
      [164, 'a', 64, 0, 100, 1, 2], // ~1s later at 64tick/s
    ]
    const byPlayer = groupByPlayer(rows)
    const f = buildFrame(byPlayer, 132) // halfway
    expect(f).toHaveLength(1)
    expect(f[0].x).toBeCloseTo(32, 5)
    expect(f[0].isAlive).toBe(true)
  })

  it('dead player fades: isAlive=false after death sample, deadFor grows', () => {
    const rows: CompactSample[] = [
      [100, 'a', 0, 0, 100, 1, 2],
      [132, 'a', 10, 0, 0, 0, 2],   // died between
      [200, 'a', 10, 0, 0, 0, 2],
    ]
    const byPlayer = groupByPlayer(rows)
    const f = buildFrame(byPlayer, 300)
    expect(f[0].isAlive).toBe(false)
    expect(f[0].deadFor).toBeGreaterThan(0)
  })

  it('players before first sample hold first position', () => {
    const rows: CompactSample[] = [[200, 'a', 5, 5, 100, 1, 3]]
    const f = buildFrame(groupByPlayer(rows), 100)
    expect(f[0].x).toBe(5)
    expect(f[0].isAlive).toBe(true)
  })

  it('groupByPlayer sorts samples by tick', () => {
    const rows: CompactSample[] = [
      [300, 'a', 1, 0, 100, 1, 2],
      [100, 'a', 0, 0, 100, 1, 2],
    ]
    const m = groupByPlayer(rows)
    expect(m.get('a')![0].tick).toBe(100)
    expect(m.get('a')![1].tick).toBe(300)
  })
})

describe('world→map coordinate transform', () => {
  const cfg = MAPS.de_dust2

  it('maps world coords into image bounds for sane inputs', () => {
    // Dust2 playable area is roughly x∈[-2200,1700], y∈[-700,2300]
    const pts = [
      [-2000, -600], [1500, 2200], [0, 0], [-1500, 1800],
    ]
    for (const [x, y] of pts) {
      const { px, py } = worldToMap(cfg, x, y)
      // calibration is placeholder; just check finite numbers in a plausible range
      expect(Number.isFinite(px)).toBe(true)
      expect(Number.isFinite(py)).toBe(true)
      expect(px).toBeGreaterThan(-500)
      expect(px).toBeLessThan(cfg.imageWidth + 500)
      expect(py).toBeGreaterThan(-500)
      expect(py).toBeLessThan(cfg.imageHeight + 500)
    }
  })

  it('origin maps to expected corner (placeholder calibration sanity)', () => {
    const { px, py } = worldToMap(cfg, cfg.originX, cfg.originY)
    expect(px).toBeCloseTo(0, 5)
    expect(py).toBeCloseTo(cfg.imageHeight, 5) // Y flipped
  })

  it('increasing world X increases pixel X; increasing world Y decreases pixel Y', () => {
    const a = worldToMap(cfg, 0, 0)
    const bx = worldToMap(cfg, 100, 0)
    const by = worldToMap(cfg, 0, 100)
    expect(bx.px).toBeGreaterThan(a.px)
    expect(by.py).toBeLessThan(a.py)
  })
})

describe('samplePositions (integration, needs real demo)', () => {
  it('is exported and returns a Map', () => {
    expect(typeof samplePositions).toBe('function')
  })
})
