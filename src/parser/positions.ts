import { parseTicks } from '@laihoe/demoparser2'
import type { Row } from './demo.js'

/** One player position sample. Stored compactly in rounds.positions. */
export interface PositionSample {
  tick: number
  steamid: string
  x: number
  y: number
  z: number // altitude — picks radar level on multi-level maps (Nuke)
  health: number
  isAlive: boolean
  teamNum: number // 2 = T, 3 = CT (current side)
  yaw?: number // view direction in degrees (optional — old replays lack it)
}

/** Compact DB format: [tick, steamid, x, y, z, health, alive(0/1), teamNum, yaw?] */
export type CompactSample = [number, string, number, number, number, number, number, number, number?]

export function compactSample(s: PositionSample): CompactSample {
  const base: CompactSample = [s.tick, s.steamid, s.x, s.y, s.z, s.health, s.isAlive ? 1 : 0, s.teamNum]
  if (s.yaw != null) base.push(Math.round(s.yaw))
  return base
}

export function decompressSample(c: CompactSample): PositionSample {
  return {
    tick: c[0],
    steamid: c[1],
    x: c[2],
    y: c[3],
    z: c[4],
    health: c[5],
    isAlive: c[6] === 1,
    teamNum: c[7],
    yaw: c[8],
  }
}

const PROPS = ['X', 'Y', 'Z', 'health', 'is_alive', 'team_num', 'CCSPlayerPawn.m_angEyeAngles']

/**
 * Sample every player's position ~`rate` times per second during each
 * round. One parseTicks call covers ALL wanted ticks in a single file
 * scan. Returns roundNumber -> samples sorted by tick.
 *
 * CS2 runs at 64 ticks/sec; rate=4 -> sample every 16 ticks.
 */
export function samplePositions(
  path: string,
  roundStarts: Row[],
  roundEnds: Row[],
  ratePerSecond = 4,
): Map<number, PositionSample[]> {
  const result = new Map<number, PositionSample[]>()

  // Round windows: [startTick, endTick). Prefer the round_end event tick;
  // fall back to the next round_start - 1.
  const starts = roundStarts
    .filter((r) => !r.isWarmup && r.roundNumber != null && r.roundNumber > 0)
    .sort((a, b) => a.tick - b.tick)
  if (starts.length === 0) return result

  const endByRound = new Map<number, number>()
  for (const e of roundEnds) {
    if (e.roundNumber != null && e.tick != null) endByRound.set(e.roundNumber, e.tick)
  }

  const interval = Math.max(1, Math.round(64 / ratePerSecond))
  const tickToRound = new Map<number, number>()
  const wantedTicks: number[] = []

  for (let i = 0; i < starts.length; i++) {
    const s = starts[i]
    const rn = s.roundNumber!
    const end =
      endByRound.get(rn) ??
      (starts[i + 1]?.tick ?? s.tick + 120 * 64) - 1
    for (let t = s.tick; t <= end; t += interval) {
      tickToRound.set(t, rn)
      wantedTicks.push(t)
    }
  }
  if (wantedTicks.length === 0) return result

  let rows: Row[] = []
  try {
    rows = parseTicks(path, PROPS, wantedTicks) as Row[]
  } catch {
    return result
  }

  for (const row of rows) {
    const tick = Number(row.tick)
    const rn = tickToRound.get(tick)
    if (rn == null) continue
    const sample: PositionSample = {
      tick,
      steamid: String(row.steamid ?? ''),
      x: Number(row.X ?? 0),
      y: Number(row.Y ?? 0),
      z: Number(row.Z ?? 0),
      health: Number(row.health ?? 0),
      isAlive: row.is_alive === true || row.is_alive === 1,
      teamNum: Number(row.team_num ?? 0),
      yaw: Array.isArray(row['CCSPlayerPawn.m_angEyeAngles'])
        ? Number(row['CCSPlayerPawn.m_angEyeAngles'][1])
        : undefined,
    }
    const arr = result.get(rn) ?? []
    arr.push(sample)
    result.set(rn, arr)
  }

  for (const arr of result.values()) arr.sort((a, b) => a.tick - b.tick)
  return result
}
