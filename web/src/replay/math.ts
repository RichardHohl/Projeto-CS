/**
 * Pure replay math — kept JSX-free so it can be unit-tested from the
 * root vitest suite.
 */

export interface Sample {
  tick: number
  steamid: string
  x: number
  y: number
  z: number
  health: number
  isAlive: boolean
  teamNum: number
  yaw?: number
}

/** Compact DB row: [tick, steamid, x, y, z, health, alive, team, yaw?] */
export type CompactSample = [number, string, number, number, number, number, number, number, number?]

export function decompress(c: CompactSample): Sample {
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

export interface FramePlayer {
  steamid: string
  x: number
  y: number
  z: number
  health: number
  isAlive: boolean
  teamNum: number
  yaw?: number
  /** ticks since this player died (for fade-out); -1 if alive */
  deadFor: number
}

/**
 * Build the interpolated player frame at `tick`.
 * `byPlayer` maps steamid -> samples sorted by tick for this round.
 * A player counts as dead once a sample reports is_alive=false; they keep
 * their last position and fade out over `fadeTicks`.
 */
export function buildFrame(
  byPlayer: Map<string, Sample[]>,
  tick: number,
  fadeTicks = 64 * 4, // ~4s
): FramePlayer[] {
  const out: FramePlayer[] = []
  for (const [steamid, samples] of byPlayer) {
    if (samples.length === 0) continue
    // binary search for surrounding samples
    let lo = 0
    let hi = samples.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (samples[mid].tick < tick) lo = mid + 1
      else hi = mid
    }
    // samples[lo] is first with tick >= target
    const next = samples[lo]
    const prev = lo > 0 ? samples[lo - 1] : undefined

    let x: number, y: number, z: number, health: number, isAlive: boolean, teamNum: number, yaw: number | undefined, deadFor: number
    const yawOf = (s?: Sample) => s?.yaw
    if (!prev) {
      // before first sample — hold first
      x = next.x; y = next.y; z = next.z; health = next.health; isAlive = next.isAlive; teamNum = next.teamNum; yaw = yawOf(next)
      deadFor = next.isAlive ? -1 : Math.max(0, tick - next.tick)
    } else if (next.tick === tick || !next) {
      x = prev.x; y = prev.y; z = prev.z; health = prev.health; isAlive = prev.isAlive; teamNum = prev.teamNum; yaw = yawOf(prev)
      deadFor = prev.isAlive ? -1 : Math.max(0, tick - prev.tick)
    } else {
      // interpolate prev -> next
      const span = next.tick - prev.tick
      const f = span > 0 ? (tick - prev.tick) / span : 0
      x = prev.x + (next.x - prev.x) * f
      y = prev.y + (next.y - prev.y) * f
      z = prev.z + (next.z - prev.z) * f
      health = prev.health // hp steps are fine un-interpolated
      isAlive = next.isAlive // alive state follows the LATER sample
      teamNum = next.teamNum
      // interpolate yaw along the shortest arc (handles ±180 wrap)
      if (prev.yaw != null && next.yaw != null) {
        const d = ((next.yaw - prev.yaw + 540) % 360) - 180
        yaw = prev.yaw + d * f
      } else {
        yaw = next.yaw ?? prev.yaw
      }
      deadFor = isAlive ? -1 : Math.max(0, tick - next.tick)
    }
    // If the player died between prev and next, next.isAlive=false — deadFor
    // approximated from next.tick; good enough for the fade.
    out.push({ steamid, x, y, z, health, isAlive, teamNum, yaw, deadFor })
  }
  return out
}

/** Group compact samples into per-player sorted arrays. */
export function groupByPlayer(rows: CompactSample[]): Map<string, Sample[]> {
  const map = new Map<string, Sample[]>()
  for (const c of rows) {
    const s = decompress(c)
    const arr = map.get(s.steamid) ?? []
    arr.push(s)
    map.set(s.steamid, arr)
  }
  for (const arr of map.values()) arr.sort((a, b) => a.tick - b.tick)
  return map
}
